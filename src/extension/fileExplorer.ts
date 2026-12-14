import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  DirectoryListing,
  ExplorerEntry,
  ShellProfileId,
} from '../shared/protocol';

const EXTERNAL_APP_EXTENSIONS = new Set([
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.pptx',
  '.ppt',
  '.pdf',
  '.zip',
  '.rar',
  '.7z',
  '.tar',
  '.gz',
  '.exe',
  '.msi',
  '.mp4',
  '.mp3',
  '.wav',
  '.avi',
  '.mkv',
]);

export function isExternalAppExtension(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return EXTERNAL_APP_EXTENSIONS.has(ext);
}

export function formatQuotedPath(targetPath: string): string {
  return `"${targetPath}"`;
}

export function formatShellCdCommand(
  dirPath: string,
  profileId: ShellProfileId,
  platform: NodeJS.Platform = process.platform
): string {
  if (
    profileId === 'pwsh' ||
    profileId === 'powershell' ||
    (profileId === 'auto' && platform === 'win32')
  ) {
    const escaped = dirPath.replace(/'/g, "''");
    return `Set-Location -LiteralPath '${escaped}'\r`;
  }
  if (profileId === 'cmd') {
    return `cd /d "${dirPath}"\r`;
  }
  const escaped = dirPath.replace(/'/g, "'\\''");
  return `cd '${escaped}'\r`;
}

export function buildBreadcrumbs(
  dirPath: string
): Array<{ label: string; path: string }> {
  const resolved = path.resolve(dirPath);
  const parsed = path.parse(resolved);
  const root = parsed.root;
  const rest = resolved.slice(root.length);
  const crumbs: Array<{ label: string; path: string }> = [];

  if (root) {
    const rootLabel = root.endsWith('\\') ? root.slice(0, -1) : root;
    crumbs.push({ label: rootLabel || root, path: root });
  }

  const parts = rest.split(/[\\/]+/).filter(Boolean);
  let acc = root;
  for (const part of parts) {
    acc = path.join(acc, part);
    crumbs.push({ label: part, path: acc });
  }

  return crumbs;
}

export async function listDirectory(dirPath: string): Promise<DirectoryListing> {
  const resolved = path.resolve(dirPath);
  const parsed = path.parse(resolved);
  const parent = path.dirname(resolved);
  const parentPath =
    resolved === parsed.root || parent === resolved ? null : parent;
  const breadcrumbs = buildBreadcrumbs(resolved);

  try {
    const dirents = await fs.promises.readdir(resolved, {
      withFileTypes: true,
    });

    const entries: ExplorerEntry[] = await Promise.all(
      dirents.map(async (dirent) => {
        const fullPath = path.join(resolved, dirent.name);
        let isDirectory = dirent.isDirectory();
        let size: number | undefined;
        let modifiedMs: number | undefined;

        try {
          const stat = await fs.promises.stat(fullPath);
          isDirectory = stat.isDirectory();
          size = isDirectory ? undefined : stat.size;
          modifiedMs = stat.mtimeMs;
        } catch {
          // Keep readdir type info if entry stat fails (e.g., locked symlink)
        }

        return {
          name: dirent.name,
          fullPath,
          isDirectory,
          size,
          modifiedMs,
        };
      })
    );

    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) {
        return a.isDirectory ? -1 : 1;
      }
      return a.name.localeCompare(b.name, undefined, {
        sensitivity: 'base',
        numeric: true,
      });
    });

    return {
      dirPath: resolved,
      parentPath,
      breadcrumbs,
      entries,
    };
  } catch (err) {
    return {
      dirPath: resolved,
      parentPath,
      breadcrumbs,
      entries: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
