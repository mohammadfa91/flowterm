import { describe, expect, it } from 'vitest';
import {
  mapKeyEventToPtySequence,
  matchesCtrlKeyLetter,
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
});
