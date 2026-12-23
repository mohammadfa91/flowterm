import { describe, expect, it } from 'vitest';
import {
  formatPastePayload,
  mapKeyEventToPtySequence,
  matchesCtrlKeyLetter,
  resolveEscapeSequence,
  resolveShiftEnterSequence,
} from '../src/webview/keyMapper';

function makeKeyEvent(
  partial: Partial<KeyboardEvent> & { key: string }
): KeyboardEvent {
  return {
    key: partial.key,
    code: partial.code ?? '',
    ctrlKey: partial.ctrlKey ?? false,
    shiftKey: partial.shiftKey ?? false,
    altKey: partial.altKey ?? false,
    metaKey: partial.metaKey ?? false,
    isComposing: partial.isComposing ?? false,
    keyCode: partial.keyCode ?? 0,
  } as KeyboardEvent;
}

describe('keyMapper', () => {
  it('submits on plain Enter and inserts newline on Shift+Enter', () => {
    expect(mapKeyEventToPtySequence(makeKeyEvent({ key: 'Enter' }))).toBe('\r');

    expect(
      mapKeyEventToPtySequence(
        makeKeyEvent({ key: 'Enter', shiftKey: true }),
        { isWindowsConpty: true, bracketedPasteMode: false }
      )
    ).toBe('\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_');

    expect(
      mapKeyEventToPtySequence(
        makeKeyEvent({ key: 'Enter', shiftKey: true }),
        { isWindowsConpty: true, bracketedPasteMode: true }
      )
    ).toBe('\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_');

    expect(
      mapKeyEventToPtySequence(
        makeKeyEvent({ key: 'Enter', shiftKey: true }),
        { isWindowsConpty: false, bracketedPasteMode: true }
      )
    ).toBe('\x1b[200~\n\x1b[201~');

    expect(
      mapKeyEventToPtySequence(makeKeyEvent({ key: 'Enter', shiftKey: true }))
    ).toBe('\n');

    expect(resolveShiftEnterSequence({ bracketedPasteMode: false })).toBe('\n');
  });

  it('matches Ctrl shortcuts and maps Ctrl+letters even on Persian keyboard layout', () => {
    expect(
      matchesCtrlKeyLetter({ key: 'c', code: 'KeyC' }, 'c')
    ).toBe(true);
    expect(
      matchesCtrlKeyLetter({ key: 'ز', code: 'KeyC' }, 'c')
    ).toBe(true);
    expect(
      matchesCtrlKeyLetter({ key: 'x', code: 'KeyX' }, 'c')
    ).toBe(false);

    expect(
      mapKeyEventToPtySequence(
        makeKeyEvent({ key: 'ز', code: 'KeyC', ctrlKey: true })
      )
    ).toBe('\x03');
  });

  it('uses win32-input-mode VK_ESCAPE on Windows ConPTY and raw ESC elsewhere', () => {
    expect(resolveEscapeSequence({ isWindowsConpty: true })).toBe(
      '\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_'
    );
    expect(resolveEscapeSequence({ isWindowsPowerShell: true })).toBe(
      '\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_'
    );
    expect(resolveEscapeSequence({ isWindowsConpty: false })).toBe('\x1b');
    expect(
      mapKeyEventToPtySequence(makeKeyEvent({ key: 'Escape' }), {
        isWindowsConpty: true,
      })
    ).toBe('\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_');
    expect(
      mapKeyEventToPtySequence(makeKeyEvent({ key: '[', ctrlKey: true }), {
        isWindowsConpty: true,
      })
    ).toBe('\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_');
    expect(mapKeyEventToPtySequence(makeKeyEvent({ key: 'Escape' }))).toBe(
      '\x1b'
    );
  });

  it('normalizes pasted newlines to CR on Windows ConPTY to prevent [13;5u in agy', () => {
    expect(
      formatPastePayload('hi\r\nbye\r\nwelcome', {
        isWindowsConpty: true,
        bracketedPasteMode: true,
      })
    ).toBe('\x1b[200~hi\rbye\rwelcome\x1b[201~');
    expect(
      formatPastePayload('one\ntwo\nthree', {
        isWindowsConpty: true,
        bracketedPasteMode: true,
      })
    ).toBe('\x1b[200~one\rtwo\rthree\x1b[201~');
    expect(
      formatPastePayload('one\r\ntwo', {
        isWindowsConpty: false,
        bracketedPasteMode: true,
      })
    ).toBe('\x1b[200~one\ntwo\x1b[201~');
    expect(
      formatPastePayload('one\r\ntwo', {
        isWindowsConpty: true,
        bracketedPasteMode: false,
      })
    ).toBe('one\rtwo');
    expect(
      formatPastePayload('single line', {
        isWindowsConpty: true,
        bracketedPasteMode: true,
      })
    ).toBe('single line');
  });
});
