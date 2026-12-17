import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  expandTildePath,
  formatQuotedPath,
  formatShellCdCommand,
  isExternalAppExtension,
  listDirectory,
} from '../src/extension/fileExplorer';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

describe('fileExplorer helpers', () => {
  it('lists directories first then files, builds breadcrumbs and parentPath', async () => {
    const tmp = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'rtl-term-explorer-')
    );
    tempDirs.push(tmp);

    await fs.promises.mkdir(path.join(tmp, 'zeta-dir'));
    await fs.promises.mkdir(path.join(tmp, 'Alpha Dir'));
    await fs.promises.writeFile(path.join(tmp, 'گزارش.docx'), 'hello');
    await fs.promises.writeFile(path.join(tmp, 'app.ts'), 'export {};');

    const listing = await listDirectory(tmp);
    expect(listing.error).toBeUndefined();
    expect(listing.dirPath).toBe(path.resolve(tmp));
    expect(listing.parentPath).toBe(path.dirname(path.resolve(tmp)));
    expect(listing.breadcrumbs.length).toBeGreaterThan(1);
    expect(listing.breadcrumbs[listing.breadcrumbs.length - 1].path).toBe(
      path.resolve(tmp)
    );

    expect(listing.entries.map((e) => [e.name, e.isDirectory])).toEqual([
      ['Alpha Dir', true],
      ['zeta-dir', true],
      ['app.ts', false],
      ['گزارش.docx', false],
    ]);
    expect(listing.entries[2].size).toBe(10);
  });

  it('returns an error message gracefully when directory does not exist', async () => {
    const missing = path.join(os.tmpdir(), 'non-existent-rtl-dir-xyz-9999');
    const listing = await listDirectory(missing);
    expect(listing.entries).toEqual([]);
    expect(listing.error).toBeTruthy();
  });

  it('detects Office, PDF, and archive extensions for OS external open', () => {
    expect(isExternalAppExtension('E:\\docs\\گزارش.DOCX')).toBe(true);
    expect(isExternalAppExtension('manual.pdf')).toBe(true);
    expect(isExternalAppExtension('archive.rar')).toBe(true);
    expect(isExternalAppExtension('main.c')).toBe(false);
    expect(isExternalAppExtension('App.tsx')).toBe(false);
  });

  it('formats shell-safe cd commands and quoted paths', () => {
    expect(
      formatShellCdCommand("E:\\Project\\O'Neil (v1)", 'powershell', 'win32')
    ).toBe("Set-Location -LiteralPath 'E:\\Project\\O''Neil (v1)'\r");
    expect(formatShellCdCommand('E:\\Project\\My App', 'cmd', 'win32')).toBe(
      'cd /d "E:\\Project\\My App"\r'
    );
    expect(formatShellCdCommand('/tmp/a b', 'bash', 'linux')).toBe(
      "cd '/tmp/a b'\r"
    );
    expect(formatQuotedPath('E:\\Project\\AI Assistant')).toBe(
      '"E:\\Project\\AI Assistant"'
    );
  });

  it('expands ~/ to Home (and falls back to Windows Documents when subpath only exists there)', async () => {
    const tmp = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'rtl-term-tilde-')
    );
    tempDirs.push(tmp);
    const fakeHome = path.join(tmp, 'home');
    const fakeDocs = path.join(tmp, 'Documents');
    await fs.promises.mkdir(path.join(fakeHome, '.gemini', 'brain'), {
      recursive: true,
    });
    await fs.promises.mkdir(path.join(fakeDocs, 'MyDocsFolder'), {
      recursive: true,
    });

    expect(
      expandTildePath('~/.gemini/brain', {
        platform: 'win32',
        homeDir: fakeHome,
        windowsDocumentsDir: fakeDocs,
      })
    ).toBe(path.join(fakeHome, '.gemini', 'brain'));

    expect(
      expandTildePath('~/MyDocsFolder', {
        platform: 'win32',
        homeDir: fakeHome,
        windowsDocumentsDir: fakeDocs,
      })
    ).toBe(path.join(fakeDocs, 'MyDocsFolder'));

    expect(
      expandTildePath('~\\notes', {
        platform: 'win32',
        homeDir: fakeHome,
        windowsDocumentsDir: fakeDocs,
      })
    ).toBe(path.join(fakeHome, 'notes'));

    expect(
      expandTildePath('~/', {
        platform: 'linux',
        homeDir: '/home/alice',
      })
    ).toBe('/home/alice');

    expect(
      expandTildePath('~/projects/rtl', {
        platform: 'linux',
        homeDir: '/home/alice',
      })
    ).toBe(path.join('/home/alice', 'projects', 'rtl'));

    expect(expandTildePath('~other/dir', { platform: 'linux', homeDir: '/home/alice' })).toBe(
      '~other/dir'
    );
  });
});
