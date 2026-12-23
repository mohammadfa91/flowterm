export interface KeyMapOptions {
  isWindowsConpty?: boolean;
  isWindowsPowerShell?: boolean;
  bracketedPasteMode?: boolean;
}

export function matchesCtrlKeyLetter(
  e: { key: string; code?: string },
  letter: string
): boolean {
  const lower = letter.toLowerCase();
  if (e.key.toLowerCase() === lower) {
    return true;
  }
  return e.code === `Key${lower.toUpperCase()}`;
}

export function resolveEscapeSequence(options?: KeyMapOptions): string {
  // On Windows ConPTY, `conpty.dll` emits `\x1b[?9001h` (win32-input-mode).
  // Sending a lone raw `\x1b` byte is ambiguous inside ConPTY's VT input parser:
  // it can be delayed, swallowed inside TUIs like `agy`, or merged with the next
  // keystroke into Alt+<key>. Sending the explicit Win32 VK_ESCAPE keydown+keyup
  // record delivers an immediate, unambiguous Escape key in both console-input
  // apps (PowerShell, CMD, `agy`) and raw VT readers.
  if (options?.isWindowsConpty || options?.isWindowsPowerShell) {
    return '\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_';
  }
  return '\x1b';
}

/**
 * Formats pasted text for PTY submission.
 * On Windows ConPTY, raw LF (`\n`) inside bracketed paste is translated into
 * literal `[13;5u` inside Kitty-keyboard TUIs like `agy` and can leave stray
 * `>> ` continuation lines in PowerShell. Normalizing line endings to `\r`
 * matches xterm.js and keeps multi-line pastes clean.
 */
export function formatPastePayload(
  text: string,
  options?: KeyMapOptions
): string {
  if (!text) {
    return '';
  }
  if (!text.includes('\n') && !text.includes('\r')) {
    return text;
  }
  const isWindows = Boolean(
    options?.isWindowsConpty || options?.isWindowsPowerShell
  );
  if (options?.bracketedPasteMode) {
    const normalized = isWindows
      ? text.replace(/\r?\n/g, '\r')
      : text.replace(/\r\n/g, '\n');
    return `\x1b[200~${normalized}\x1b[201~`;
  }
  return text.replace(/\r?\n/g, '\r');
}

export function resolveShiftEnterSequence(options?: KeyMapOptions): string {
  // On Windows ConPTY (PowerShell, cmd, or CLI apps like `agy` inside ConPTY),
  // bracketed LF (\x1b[200~\n\x1b[201~) gets translated to literal "[13;5u" in
  // Kitty keyboard mode. Win32 Shift+Enter (VK_RETURN=13, SHIFT_PRESSED=16)
  // works natively for both PSReadLine AddLine and multi-line CLI prompts like `agy`.
  if (options?.isWindowsConpty || options?.isWindowsPowerShell) {
    return '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_';
  }
  if (options?.bracketedPasteMode) {
    return '\x1b[200~\n\x1b[201~';
  }
  return '\n';
}

/**
 * Translates browser KeyboardEvent into VT/ANSI byte sequences for the PTY.
 * Returns null if the event should be handled by the browser/IME/textarea instead.
 */
export function mapKeyEventToPtySequence(
  e: KeyboardEvent,
  options?: KeyMapOptions
): string | null {
  if (e.isComposing || e.keyCode === 229) {
    return null;
  }

  const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
  const alt = e.altKey && !e.ctrlKey && !e.metaKey;
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;

  if (ctrl) {
    // Ctrl+A .. Ctrl+Z (supports non-Latin keyboard layouts via e.code fallback).
    if (!e.shiftKey) {
      let asciiLetter: string | null = null;
      if (e.key.length === 1) {
        const upper = e.key.toUpperCase();
        const code = upper.charCodeAt(0);
        if (code >= 65 && code <= 90) {
          asciiLetter = upper;
        }
      }
      if (!asciiLetter && e.code) {
        const m = /^Key([A-Z])$/.exec(e.code);
        if (m) {
          asciiLetter = m[1];
        }
      }
      if (asciiLetter) {
        return String.fromCharCode(asciiLetter.charCodeAt(0) - 64);
      }
    }
    if (e.key === '[') {
      return resolveEscapeSequence(options);
    }
    if (e.key === '\\') {
      return '\x1c';
    }
    if (e.key === ']') {
      return '\x1d';
    }
    if (e.key === 'ArrowLeft') {
      return '\x1b[1;5D';
    }
    if (e.key === 'ArrowRight') {
      return '\x1b[1;5C';
    }
    if (e.key === 'ArrowUp') {
      return '\x1b[1;5A';
    }
    if (e.key === 'ArrowDown') {
      return '\x1b[1;5B';
    }
    if (e.key === 'Backspace') {
      return '\x17';
    }
    if (e.key === 'Delete') {
      return '\x1b[3;5~';
    }
  }

  switch (e.key) {
    case 'Enter':
      if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        return resolveShiftEnterSequence(options);
      }
      if (alt) {
        return '\x1b\r';
      }
      return '\r';
    case 'Backspace':
      return '\x7f';
    case 'Tab':
      return e.shiftKey ? '\x1b[Z' : '\t';
    case 'Escape':
      return resolveEscapeSequence(options);
    case 'ArrowUp':
      return alt ? '\x1b[1;3A' : '\x1b[A';
    case 'ArrowDown':
      return alt ? '\x1b[1;3B' : '\x1b[B';
    case 'ArrowRight':
      return alt ? '\x1b[1;3C' : '\x1b[C';
    case 'ArrowLeft':
      return alt ? '\x1b[1;3D' : '\x1b[D';
    case 'Home':
      return '\x1b[H';
    case 'End':
      return '\x1b[F';
    case 'Insert':
      return '\x1b[2~';
    case 'Delete':
      return '\x1b[3~';
    case 'PageUp':
      return '\x1b[5~';
    case 'PageDown':
      return '\x1b[6~';
    case 'F1':
      return '\x1bOP';
    case 'F2':
      return '\x1bOQ';
    case 'F3':
      return '\x1bOR';
    case 'F4':
      return '\x1bOS';
    case 'F5':
      return '\x1b[15~';
    case 'F6':
      return '\x1b[17~';
    case 'F7':
      return '\x1b[18~';
    case 'F8':
      return '\x1b[19~';
    case 'F9':
      return '\x1b[20~';
    case 'F10':
      return '\x1b[21~';
    case 'F11':
      return '\x1b[23~';
    case 'F12':
      return '\x1b[24~';
  }

  if (alt && e.key.length === 1) {
    return '\x1b' + e.key;
  }

  if (plain && e.key.length === 1) {
    // Let the hidden IME textarea handle regular printable characters so Persian
    // keyboard layout, dead keys, and IME composition work cleanly.
    return null;
  }

  return null;
}
