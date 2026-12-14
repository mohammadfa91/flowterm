import * as fs from 'node:fs';
import * as path from 'node:path';
import { ShellProfileId, ShellProfileInfo } from '../shared/protocol';

export interface ResolvedShellLaunch {
  profile: ShellProfileInfo;
  args: string[];
  envOverrides: Record<string, string>;
}

function findExecutableOnPath(names: string[]): string | null {
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // Ignore inaccessible PATH entries
      }
    }
  }
  return null;
}

function firstExistingFile(paths: string[]): string | null {
  for (const p of paths) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        return p;
      }
    } catch {
      // Ignore
    }
  }
  return null;
}

export function discoverShellProfiles(): ShellProfileInfo[] {
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 =
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

    const pwsh =
      findExecutableOnPath(['pwsh.exe']) ||
      firstExistingFile([
        path.join(programFiles, 'PowerShell', '7', 'pwsh.exe'),
        path.join(programFiles, 'PowerShell', '7-preview', 'pwsh.exe'),
      ]);

    const powershell =
      findExecutableOnPath(['powershell.exe']) ||
      firstExistingFile([
        path.join(
          systemRoot,
          'System32',
          'WindowsPowerShell',
          'v1.0',
          'powershell.exe'
        ),
      ]);

    const cmd =
      findExecutableOnPath(['cmd.exe']) ||
      firstExistingFile([path.join(systemRoot, 'System32', 'cmd.exe')]);

    const wsl =
      findExecutableOnPath(['wsl.exe']) ||
      firstExistingFile([path.join(systemRoot, 'System32', 'wsl.exe')]);

    const gitbash = firstExistingFile([
      path.join(programFiles, 'Git', 'bin', 'bash.exe'),
      path.join(programFilesX86, 'Git', 'bin', 'bash.exe'),
    ]);

    const profiles: ShellProfileInfo[] = [
      {
        id: 'pwsh',
        label: 'PowerShell 7',
        executable: pwsh || 'pwsh.exe',
        available: Boolean(pwsh),
      },
      {
        id: 'powershell',
        label: 'Windows PowerShell',
        executable: powershell || 'powershell.exe',
        available: Boolean(powershell),
      },
      {
        id: 'cmd',
        label: 'Command Prompt',
        executable: cmd || 'cmd.exe',
        available: Boolean(cmd),
      },
      {
        id: 'wsl',
        label: 'WSL',
        executable: wsl || 'wsl.exe',
        available: Boolean(wsl),
      },
      {
        id: 'gitbash',
        label: 'Git Bash',
        executable: gitbash || 'bash.exe',
        available: Boolean(gitbash),
      },
    ];
    return profiles;
  }

  // macOS & Linux
  const zsh =
    findExecutableOnPath(['zsh']) ||
    firstExistingFile(['/bin/zsh', '/usr/bin/zsh']);
  const bash =
    findExecutableOnPath(['bash']) ||
    firstExistingFile(['/bin/bash', '/usr/bin/bash']);
  const pwsh =
    findExecutableOnPath(['pwsh']) ||
    firstExistingFile(['/usr/local/bin/pwsh', '/usr/bin/pwsh']);

  const profiles: ShellProfileInfo[] = [
    {
      id: 'zsh',
      label: 'Zsh',
      executable: zsh || '/bin/zsh',
      available: Boolean(zsh),
    },
    {
      id: 'bash',
      label: 'Bash',
      executable: bash || '/bin/bash',
      available: Boolean(bash),
    },
    {
      id: 'pwsh',
      label: 'PowerShell',
      executable: pwsh || 'pwsh',
      available: Boolean(pwsh),
    },
  ];
  return profiles;
}

function selectShellProfile(
  requestedId: ShellProfileId,
  forceUtf8OnWindows: boolean
): {
  chosen: ShellProfileInfo;
  envOverrides: Record<string, string>;
} {
  const profiles = discoverShellProfiles();
  const available = profiles.filter((p) => p.available);

  let chosen: ShellProfileInfo | undefined;
  if (requestedId !== 'auto') {
    chosen = available.find((p) => p.id === requestedId);
  }

  if (!chosen) {
    if (process.platform === 'win32') {
      chosen =
        available.find((p) => p.id === 'pwsh') ||
        available.find((p) => p.id === 'powershell') ||
        available.find((p) => p.id === 'cmd') ||
        profiles[1];
    } else {
      const envShell = process.env.SHELL || '';
      const byEnv = available.find((p) => envShell.endsWith(p.id));
      chosen = byEnv || available[0] || profiles[0];
    }
  }

  const envOverrides: Record<string, string> = {
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
  };

  if (process.platform === 'win32' && forceUtf8OnWindows) {
    envOverrides.PYTHONUTF8 = '1';
    envOverrides.PYTHONIOENCODING = 'utf-8';
    envOverrides.LANG = envOverrides.LANG || 'en_US.UTF-8';
  }

  return { chosen, envOverrides };
}

export function resolveShellLaunch(
  requestedId: ShellProfileId,
  forceUtf8OnWindows: boolean
): ResolvedShellLaunch {
  const { chosen, envOverrides } = selectShellProfile(
    requestedId,
    forceUtf8OnWindows
  );

  const args: string[] = [];
  if (chosen.id === 'pwsh' || chosen.id === 'powershell') {
    args.push('-NoLogo');
    if (process.platform === 'win32' && forceUtf8OnWindows) {
      args.push(
        '-NoExit',
        '-Command',
        '[Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new($false); if (Get-Command chcp.com -ErrorAction SilentlyContinue) { chcp.com 65001 | Out-Null }'
      );
    }
  } else if (chosen.id === 'gitbash' || chosen.id === 'bash' || chosen.id === 'zsh') {
    args.push('-i');
  }

  return { profile: chosen, args, envOverrides };
}

/**
 * Resolves a non-interactive shell launch for background Runner buttons so the
 * PTY runs the command and exits cleanly with its exit code when finished or stopped.
 */
export function resolveRunnerLaunch(
  requestedId: ShellProfileId,
  command: string,
  forceUtf8OnWindows: boolean
): ResolvedShellLaunch {
  const { chosen, envOverrides } = selectShellProfile(
    requestedId,
    forceUtf8OnWindows
  );
  const normalized = command.replace(/\r\n/g, '\n');
  const args: string[] = [];

  if (chosen.id === 'pwsh' || chosen.id === 'powershell') {
    const utf8Prefix =
      process.platform === 'win32' && forceUtf8OnWindows
        ? '[Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new($false); if (Get-Command chcp.com -ErrorAction SilentlyContinue) { chcp.com 65001 | Out-Null }; '
        : '';
    args.push(
      '-NoLogo',
      '-Command',
      `${utf8Prefix}${normalized}\n$rtlExit = if ($null -ne $LASTEXITCODE) { $LASTEXITCODE } elseif ($?) { 0 } else { 1 }\nexit $rtlExit`
    );
  } else if (chosen.id === 'cmd') {
    args.push('/d', '/c', normalized.replace(/\n+/g, ' & '));
  } else {
    args.push('-c', normalized);
  }

  return { profile: chosen, args, envOverrides };
}
