/**
 * Translates browser KeyboardEvent into VT/ANSI byte sequences for the PTY.
 * Returns null if the event should be handled by the browser/IME/textarea instead.
 */
export function mapKeyEventToPtySequence(e: KeyboardEvent): string | null {
  if (e.isComposing || e.keyCode === 229) {
    return null;
  }

  const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
  const alt = e.altKey && !e.ctrlKey && !e.metaKey;
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey;

  if (ctrl) {
    // Ctrl+A .. Ctrl+Z (excluding Ctrl+C when user has selection, handled by caller;
    // and excluding Ctrl+V / Ctrl+F / Ctrl+Shift+* handled by caller).
    if (e.key.length === 1) {
      const upper = e.key.toUpperCase();
      const code = upper.charCodeAt(0);
      if (code >= 65 && code <= 90 && !e.shiftKey) {
        return String.fromCharCode(code - 64);
      }
    }
    if (e.key === '[') {
      return '\x1b';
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
      return '\r';
    case 'Backspace':
      return '\x7f';
    case 'Tab':
      return e.shiftKey ? '\x1b[Z' : '\t';
    case 'Escape':
      return '\x1b';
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
