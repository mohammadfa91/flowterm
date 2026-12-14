import { describe, expect, it } from 'vitest';
import { TerminalBufferEngine } from '../src/extension/terminalBuffer';

describe('TerminalBufferEngine', () => {
  it('unwraps soft-wrapped Persian paragraphs into a single logical line', async () => {
    const engine = new TerminalBufferEngine(30, 10, 500);
    const sentence =
      'این یک جمله طولانی فارسی است که باید به صورت یک خط منطقی کامل بازگردانی شود';
    const res = await engine.write(sentence + '\r\n');

    const joined = res.viewportLines.map((l) => l.text).join('\n');
    expect(joined).toContain(sentence);
    engine.dispose();
  });

  it('updates spinner/redraw lines in place via ANSI carriage return', async () => {
    const engine = new TerminalBufferEngine(80, 10, 500);
    await engine.write('Loading 10%');
    const res = await engine.write('\rLoading 100%\r\n');

    const texts = res.viewportLines.map((l) => l.text).filter(Boolean);
    expect(texts).toEqual(['Loading 100%']);
    engine.dispose();
  });

  it('commits scrolled lines above the viewport while keeping active lines in viewport', async () => {
    const engine = new TerminalBufferEngine(80, 4, 500);
    const res = await engine.write('line1\r\nline2\r\nline3\r\nline4\r\nline5\r\n');

    expect(res.newlyCommitted.map((l) => l.text)).toEqual(['line1', 'line2']);
    expect(res.viewportLines.map((l) => l.text)).toEqual([
      'line3',
      'line4',
      'line5',
      '',
    ]);
    engine.dispose();
  });

  it('tracks alternate screen mode transitions cleanly', async () => {
    const engine = new TerminalBufferEngine(40, 6, 500);
    const enter = await engine.write('\x1b[?1049hVim Screen');
    expect(enter.isAlternateScreen).toBe(true);
    expect(enter.viewportLines[0].text).toBe('Vim Screen');

    const exit = await engine.write('\x1b[?1049lBack to shell\r\n');
    expect(exit.isAlternateScreen).toBe(false);
    expect(exit.viewportLines[0].text).toBe('Back to shell');
    engine.dispose();
  });

  it('tracks DECTCEM cursor visibility across CSI ? 25 l and h sequences', async () => {
    const engine = new TerminalBufferEngine(40, 6, 500);
    const initial = await engine.write('PS> ');
    expect(initial.cursorVisible).toBe(true);

    const hidden = await engine.write('\x1b[?1049h\x1b[?25lMenu item 1');
    expect(hidden.cursorVisible).toBe(false);

    const shown = await engine.write('\x1b[?25h\x1b[?1049l');
    expect(shown.cursorVisible).toBe(true);
    engine.dispose();
  });

  it('produces zero duplicate lines across committed and viewport when resizing tall -> short -> tall', async () => {
    const engine = new TerminalBufferEngine(80, 10, 500);
    await engine.write(
      Array.from({ length: 12 }, (_, i) => `row-${i + 1}`).join('\r\n') + '\r\n'
    );
    const shrinkRes = engine.resize(80, 4);
    expect(shrinkRes.needsSnapshot).toBe(true);

    const growRes = engine.resize(80, 12);
    expect(growRes.needsSnapshot).toBe(true);

    const snap = engine.getSnapshot();
    const allTexts = [...snap.committedLines, ...snap.viewportLines]
      .map((l) => l.text)
      .filter(Boolean);
    const uniqueTexts = new Set(allTexts);
    expect(allTexts.length).toBe(uniqueTexts.size);
    engine.dispose();
  });
});
