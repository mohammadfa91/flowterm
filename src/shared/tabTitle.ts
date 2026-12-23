import { ShellProfileId } from './protocol';

const SHELL_BUILTIN_COMMANDS = new Set([
  'cd',
  'sl',
  'set-location',
  'pushd',
  'popd',
  'cls',
  'clear',
  'clear-host',
  'pwd',
  'ls',
  'dir',
  'echo',
  'write-output',
  'write-host',
  'exit',
  'export',
  'set',
  'alias',
  'unset',
  'true',
  'false',
]);

export function shortShellName(
  profileId: ShellProfileId,
  shellLabel?: string
): string {
  switch (profileId) {
    case 'pwsh':
      return 'pwsh';
    case 'powershell':
      return 'powershell';
    case 'cmd':
      return 'cmd';
    case 'wsl':
      return 'wsl';
    case 'gitbash':
    case 'bash':
      return 'bash';
    case 'zsh':
      return 'zsh';
    default:
      return shellLabel?.trim() || 'shell';
  }
}

export function extractFolderName(cwd: string): string {
  const cleaned = cwd.trim().replace(/[\\/]+$/, '');
  if (!cleaned) {
    return '';
  }
  if (/^[A-Za-z]:$/.test(cleaned)) {
    return cleaned;
  }
  const parts = cleaned.split(/[\\/]+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : cleaned;
}

export function normalizeOscTitle(rawTitle: string): string {
  let title = rawTitle
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!title) {
    return '';
  }

  for (const prefix of ['Administrator: ', 'Select ']) {
    if (title.startsWith(prefix)) {
      title = title.slice(prefix.length).trim();
    }
  }

  if (
    /^[A-Za-z]:\\/.test(title) ||
    title.startsWith('/') ||
    /\.(?:exe|cmd|bat|ps1)$/i.test(title)
  ) {
    // Take only the command token if arguments appear after a quoted/unquoted executable path,
    // or take basename directly when the entire string is a path.
    const unquoted = title.replace(/^["']|["']$/g, '');
    const segments = unquoted.split(/[\\/]/).filter(Boolean);
    const lastSeg = segments.length > 0 ? segments[segments.length - 1] : unquoted;
    const stripped = lastSeg.replace(/\.(?:exe|cmd|bat|ps1)$/i, '').trim();
    if (stripped) {
      return stripped;
    }
  }

  return title;
}

export function extractPromptCwd(lineText: string): string | null {
  const psMatch = /^\s*PS\s+([A-Za-z]:\\[^<>|*?"]*)>/.exec(lineText);
  if (psMatch) {
    const dir = psMatch[1].trim().replace(/[\\]+$/, '');
    return /^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir;
  }
  const cmdMatch = /^\s*([A-Za-z]:\\[^<>|*?"]*)>/.exec(lineText);
  if (cmdMatch) {
    const dir = cmdMatch[1].trim().replace(/[\\]+$/, '');
    return /^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir;
  }
  return null;
}

export function parseOsc7Cwd(data: string): string | null {
  const trimmed = data.trim();
  if (!trimmed) {
    return null;
  }
  if (/^file:\/\//i.test(trimmed)) {
    const rest = trimmed.replace(/^file:\/\/[^/]*/i, '');
    let decoded: string;
    try {
      decoded = decodeURIComponent(rest);
    } catch {
      decoded = rest;
    }
    if (/^\/[A-Za-z]:/.test(decoded)) {
      return decoded.slice(1).replace(/\//g, '\\');
    }
    return decoded || null;
  }
  return trimmed;
}

export function extractSubmittedCommandName(rawLine: string): string | null {
  const trimmed = rawLine.trim();
  if (!trimmed) {
    return null;
  }

  // Tokenize respecting single/double quotes and take first executable token.
  const rawTokens = trimmed.match(/"[^"]*"|'[^']*'|\S+/g);
  if (!rawTokens || rawTokens.length === 0) {
    return null;
  }

  let idx = 0;
  while (idx < rawTokens.length) {
    const t = rawTokens[idx];
    const lower = t.toLowerCase();
    if (t === '&' || t === '.' || lower === 'call' || lower === 'start') {
      idx++;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) {
      idx++;
      continue;
    }
    break;
  }

  if (idx >= rawTokens.length) {
    return null;
  }

  let tok = rawTokens[idx].replace(/^["']|["']$/g, '').trim();
  if (!tok || /^[-/]/.test(tok)) {
    return null;
  }

  tok = tok.replace(/^\.[\\/]/, '');
  const segs = tok.split(/[\\/]/).filter(Boolean);
  let name = segs.length > 0 ? segs[segs.length - 1] : tok;
  name = name.replace(/\.(?:exe|cmd|bat|ps1)$/i, '').trim();
  if (!name) {
    return null;
  }

  if (SHELL_BUILTIN_COMMANDS.has(name.toLowerCase())) {
    return null;
  }

  return name;
}

const KNOWN_SHELL_NAMES = new Set([
  'shell',
  'powershell',
  'windows powershell',
  'pwsh',
  'powershell 7',
  'cmd',
  'command prompt',
  'bash',
  'git bash',
  'zsh',
  'wsl',
  'sh',
  'fish',
  'nu',
  'nushell',
]);

export function isShellProcessName(
  procName: string | null | undefined,
  defaultShellName?: string
): boolean {
  if (!procName) {
    return true;
  }
  const normalized = normalizeOscTitle(procName).toLowerCase();
  if (!normalized) {
    return true;
  }
  if (defaultShellName && normalized === defaultShellName.trim().toLowerCase()) {
    return true;
  }
  if (KNOWN_SHELL_NAMES.has(normalized)) {
    return true;
  }
  // Handle titles like "Administrator: Windows PowerShell" or "pwsh - E:\dir"
  const head = normalized.split(/\s+[-–—]\s+/)[0]?.trim() || normalized;
  return KNOWN_SHELL_NAMES.has(head);
}

export function extractCommandAfterPrompt(lineText: string): string | null {
  const psMatch = /^\s*PS\s+[A-Za-z]:\\[^<>|*?"]*>\s*(.+)$/.exec(lineText);
  if (psMatch) {
    return extractSubmittedCommandName(psMatch[1]);
  }
  const cmdMatch = /^\s*[A-Za-z]:\\[^<>|*?"]*>\s*(.+)$/.exec(lineText);
  if (cmdMatch) {
    return extractSubmittedCommandName(cmdMatch[1]);
  }
  return null;
}

export function isBareShellPromptLine(lineText: string): boolean {
  return /^\s*(?:PS\s+)?[A-Za-z]:\\[^<>|*?"]*>\s*$/.test(lineText);
}

export function formatTabTitle(processName: string, cwd: string): string {
  const proc = processName.trim() || 'shell';
  const folder = extractFolderName(cwd);
  if (!folder) {
    return proc;
  }
  const procLower = proc.toLowerCase();
  const folderLower = folder.toLowerCase();
  if (
    procLower === folderLower ||
    procLower.endsWith(` - ${folderLower}`) ||
    procLower.endsWith(`-${folderLower}`)
  ) {
    return proc;
  }
  return `${proc} - ${folder}`;
}
