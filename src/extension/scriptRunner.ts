import * as fs from 'node:fs';
import * as path from 'node:path';
import { ShellProfileId } from '../shared/protocol';

export const RUNNABLE_SCRIPT_EXTENSIONS = new Set([
  '.py',
  '.pyw',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.ps1',
  '.sh',
  '.bat',
  '.cmd',
  '.rb',
  '.go',
  '.php',
]);

export function isRunnableScriptPath(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return RUNNABLE_SCRIPT_EXTENSIONS.has(ext);
}

function isPowerShell(profileId: ShellProfileId): boolean {
  return profileId === 'powershell' || profileId === 'pwsh' || profileId === 'auto';
}

function isPosixShell(profileId: ShellProfileId): boolean {
  return (
    profileId === 'bash' ||
    profileId === 'zsh' ||
    profileId === 'gitbash' ||
    profileId === 'wsl'
  );
}

function toWslPath(winPath: string): string {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(winPath);
  if (!m) {
    return winPath.replace(/\\/g, '/');
  }
  const drive = m[1].toLowerCase();
  const rest = m[2].replace(/\\/g, '/');
  return `/mnt/${drive}/${rest}`;
}

function quoteForShell(value: string, profileId: ShellProfileId): string {
  if (isPowerShell(profileId)) {
    return `'${value.replace(/'/g, "''")}'`;
  }
  if (profileId === 'cmd') {
    return `"${value.replace(/"/g, '""')}"`;
  }
  // bash / zsh / gitbash / wsl
  const adjusted = profileId === 'wsl' ? toWslPath(value) : value;
  return `'${adjusted.replace(/'/g, "'\\''")}'`;
}

function needsPowerShellCallPrefix(executable: string): boolean {
  return /[\\/\s]/.test(executable) || executable.startsWith("'");
}

/**
 * Walks parent directories from `filePath` up to `workspaceRoot` (or 4 levels)
 * looking for a Python virtual environment (`.venv`, `venv`, `env`).
 */
export function findNearestPythonVenv(
  filePath: string,
  workspaceRoot?: string,
  platform: NodeJS.Platform = process.platform
): string | null {
  let dir = path.resolve(path.dirname(filePath));
  const stopDir = workspaceRoot ? path.resolve(workspaceRoot) : null;
  const venvNames = ['.venv', 'venv', 'env'];
  const relExec =
    platform === 'win32'
      ? path.join('Scripts', 'python.exe')
      : path.join('bin', 'python');

  for (let depth = 0; depth < 6; depth++) {
    for (const venv of venvNames) {
      const candidate = path.join(dir, venv, relExec);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    if (stopDir && dir.toLowerCase() === stopDir.toLowerCase()) {
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }

  return null;
}

export interface ScriptCommandOptions {
  pythonPath?: string;
  workspaceRoot?: string;
  platform?: NodeJS.Platform;
}

/**
 * Builds the shell command string (without trailing CR/LF) to run a script file
 * inside a FlowTerm session using the given shell profile.
 */
export function buildScriptRunCommand(
  filePath: string,
  profileId: ShellProfileId,
  options?: ScriptCommandOptions
): string | null {
  const ext = path.extname(filePath).toLowerCase();
  if (!RUNNABLE_SCRIPT_EXTENSIONS.has(ext)) {
    return null;
  }
  const platform = options?.platform ?? process.platform;
  const qFile = quoteForShell(filePath, profileId);

  if (ext === '.py' || ext === '.pyw') {
    const customPy = options?.pythonPath?.trim();
    const detectedVenv =
      customPy && customPy !== 'python' && customPy !== 'python3'
        ? customPy
        : findNearestPythonVenv(filePath, options?.workspaceRoot, platform);
    const pyExec = detectedVenv || (platform === 'win32' ? 'python' : 'python3');
    const qPy = detectedVenv ? quoteForShell(pyExec, profileId) : pyExec;
    const prefix =
      isPowerShell(profileId) && needsPowerShellCallPrefix(qPy) ? '& ' : '';
    return `${prefix}${qPy} ${qFile}`;
  }

  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return `node ${qFile}`;
  }
  if (ext === '.ts' || ext === '.mts' || ext === '.cts') {
    return `npx tsx ${qFile}`;
  }
  if (ext === '.rb') {
    return `ruby ${qFile}`;
  }
  if (ext === '.go') {
    return `go run ${qFile}`;
  }
  if (ext === '.php') {
    return `php ${qFile}`;
  }

  if (ext === '.ps1') {
    if (isPowerShell(profileId)) {
      return `& ${qFile}`;
    }
    if (profileId === 'cmd') {
      return `powershell -NoProfile -ExecutionPolicy Bypass -File ${qFile}`;
    }
    return `pwsh -NoProfile -File ${qFile}`;
  }

  if (ext === '.sh') {
    return `bash ${qFile}`;
  }

  if (ext === '.bat' || ext === '.cmd') {
    if (isPowerShell(profileId)) {
      return `& ${qFile}`;
    }
    if (isPosixShell(profileId)) {
      return `cmd.exe /c ${quoteForShell(filePath, 'cmd')}`;
    }
    return qFile;
  }

  return null;
}
