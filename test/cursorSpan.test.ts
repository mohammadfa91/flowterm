import { describe, expect, it } from 'vitest';
import { splitSpansAtCursor } from '../src/webview/cursorSpan';

describe('splitSpansAtCursor', () => {
  it('returns trailingCursor for empty spans or negative cursor', () => {
    expect(splitSpansAtCursor([], 0)).toEqual({
      segments: [],
      trailingCursor: true,
    });
    expect(splitSpansAtCursor([{ text: 'abc' }], -1)).toEqual({
      segments: [{ span: { text: 'abc' } }],
      trailingCursor: true,
    });
  });

  it('splits inside a span at exact cursorX', () => {
    const res = splitSpansAtCursor([{ text: 'hello', bold: true }], 2);
    expect(res.trailingCursor).toBe(false);
    expect(res.segments).toEqual([
      { span: { text: 'he', bold: true } },
      { span: { text: 'l', bold: true }, isCursor: true },
      { span: { text: 'lo', bold: true } },
    ]);
  });

  it('places cursor at span start and across span boundaries', () => {
    const res = splitSpansAtCursor(
      [{ text: 'PS ' }, { text: 'dir', fg: '#0f0' }],
      3
    );
    expect(res.trailingCursor).toBe(false);
    expect(res.segments).toEqual([
      { span: { text: 'PS ' } },
      { span: { text: 'd', fg: '#0f0' }, isCursor: true },
      { span: { text: 'ir', fg: '#0f0' } },
    ]);
  });

  it('sets trailingCursor when cursorX is at or past line end', () => {
    const res = splitSpansAtCursor([{ text: 'سلام' }], 4);
    expect(res.trailingCursor).toBe(true);
    expect(res.segments).toEqual([{ span: { text: 'سلام' } }]);
  });
});
