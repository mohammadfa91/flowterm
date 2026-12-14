import { Terminal, IBufferCell, IBufferLine } from '@xterm/headless';
import { RenderedLine, StyledSpan } from '../shared/protocol';
import { parseOsc7Cwd } from '../shared/tabTitle';

const ANSI_16_CSS_VARS = [
  'var(--vscode-terminal-ansiBlack, #000000)',
  'var(--vscode-terminal-ansiRed, #cd3131)',
  'var(--vscode-terminal-ansiGreen, #0dbc79)',
  'var(--vscode-terminal-ansiYellow, #e5e510)',
  'var(--vscode-terminal-ansiBlue, #2472c8)',
  'var(--vscode-terminal-ansiMagenta, #bc3fbc)',
  'var(--vscode-terminal-ansiCyan, #11a8cd)',
  'var(--vscode-terminal-ansiWhite, #e5e5e5)',
  'var(--vscode-terminal-ansiBrightBlack, #666666)',
  'var(--vscode-terminal-ansiBrightRed, #f14c4c)',
  'var(--vscode-terminal-ansiBrightGreen, #23d18b)',
  'var(--vscode-terminal-ansiBrightYellow, #f5f543)',
  'var(--vscode-terminal-ansiBrightBlue, #3b8eea)',
  'var(--vscode-terminal-ansiBrightMagenta, #d670d6)',
  'var(--vscode-terminal-ansiBrightCyan, #29b8db)',
  'var(--vscode-terminal-ansiBrightWhite, #e5e5e5)',
];

function xterm256ToCss(index: number): string {
  if (index >= 0 && index < 16) {
    return ANSI_16_CSS_VARS[index];
  }
  if (index >= 16 && index <= 231) {
    const n = index - 16;
    const b = n % 6;
    const g = Math.floor(n / 6) % 6;
    const r = Math.floor(n / 36);
    const map = [0, 95, 135, 175, 215, 255];
    return `rgb(${map[r]}, ${map[g]}, ${map[b]})`;
  }
  const gray = 8 + (index - 232) * 10;
  return `rgb(${gray}, ${gray}, ${gray})`;
}

function rgbIntToCss(val: number): string {
  const r = (val >> 16) & 0xff;
  const g = (val >> 8) & 0xff;
  const b = val & 0xff;
  return `rgb(${r}, ${g}, ${b})`;
}

function extractFg(cell: IBufferCell): string | undefined {
  if (cell.isFgDefault()) {
    return undefined;
  }
  if (cell.isFgRGB()) {
    return rgbIntToCss(cell.getFgColor());
  }
  if (cell.isFgPalette()) {
    return xterm256ToCss(cell.getFgColor());
  }
  return undefined;
}

function extractBg(cell: IBufferCell): string | undefined {
  if (cell.isBgDefault()) {
    return undefined;
  }
  if (cell.isBgRGB()) {
    return rgbIntToCss(cell.getBgColor());
  }
  if (cell.isBgPalette()) {
    return xterm256ToCss(cell.getBgColor());
  }
  return undefined;
}

function sameStyle(a: StyledSpan, b: StyledSpan): boolean {
  return (
    a.fg === b.fg &&
    a.bg === b.bg &&
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.dim) === Boolean(b.dim) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.strikethrough) === Boolean(b.strikethrough) &&
    Boolean(a.inverse) === Boolean(b.inverse)
  );
}

function mergeSpans(spans: StyledSpan[]): StyledSpan[] {
  const out: StyledSpan[] = [];
  for (const s of spans) {
    if (!s.text) {
      continue;
    }
    const prev = out[out.length - 1];
    if (prev && sameStyle(prev, s)) {
      prev.text += s.text;
    } else {
      out.push({ ...s });
    }
  }
  return out;
}

export interface BufferUpdateResult {
  newlyCommitted: RenderedLine[];
  viewportLines: RenderedLine[];
  cursorX: number;
  cursorY: number;
  cursorVisible: boolean;
  bracketedPasteMode: boolean;
  isAlternateScreen: boolean;
  cols: number;
  rows: number;
  needsSnapshot?: boolean;
}

export class TerminalBufferEngine {
  private readonly term: Terminal;
  private readonly maxScrollback: number;
  private nextLineId = 1;
  private committedLines: RenderedLine[] = [];
  /**
   * Physical row index in `term.buffer.normal` from which uncommitted lines start.
   * Always points to a non-wrapped logical paragraph start (`isWrapped === false`).
   */
  private uncommittedStartRow = 0;
  private cursorVisible = true;
  private reusableCell: IBufferCell;
  private readonly titleListeners = new Set<(title: string) => void>();
  private readonly cwdListeners = new Set<(cwd: string) => void>();
  private readonly dataListeners = new Set<(data: string) => void>();

  constructor(cols = 100, rows = 30, scrollbackLines = 5000) {
    this.maxScrollback = Math.max(500, scrollbackLines);
    this.term = new Terminal({
      cols,
      rows,
      scrollback: this.maxScrollback,
      allowProposedApi: true,
      convertEol: false,
    });
    this.reusableCell = this.term.buffer.active.getNullCell();

    this.term.onTitleChange((title) => {
      for (const cb of this.titleListeners) {
        cb(title);
      }
    });

    this.term.onData((data) => {
      for (const cb of this.dataListeners) {
        cb(data);
      }
    });

    this.term.parser.registerOscHandler(7, (data) => {
      const cwd = parseOsc7Cwd(data);
      if (cwd) {
        for (const cb of this.cwdListeners) {
          cb(cwd);
        }
      }
      return true;
    });

    this.term.parser.registerOscHandler(9, (data) => {
      if (data.startsWith('9;')) {
        const cwd = data.slice(2).trim();
        if (cwd) {
          for (const cb of this.cwdListeners) {
            cb(cwd);
          }
        }
        return true;
      }
      return false;
    });

    this.term.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => {
      for (const p of params) {
        if (p === 25 || (Array.isArray(p) && p[0] === 25)) {
          this.cursorVisible = true;
        }
      }
      return false;
    });
    this.term.parser.registerCsiHandler({ prefix: '?', final: 'l' }, (params) => {
      for (const p of params) {
        if (p === 25 || (Array.isArray(p) && p[0] === 25)) {
          this.cursorVisible = false;
        }
      }
      return false;
    });
  }

  public get cols(): number {
    return this.term.cols;
  }

  public get rows(): number {
    return this.term.rows;
  }

  public onTitleChange(listener: (title: string) => void): () => void {
    this.titleListeners.add(listener);
    return () => {
      this.titleListeners.delete(listener);
    };
  }

  public onCwdChange(listener: (cwd: string) => void): () => void {
    this.cwdListeners.add(listener);
    return () => {
      this.cwdListeners.delete(listener);
    };
  }

  public onData(listener: (data: string) => void): () => void {
    this.dataListeners.add(listener);
    return () => {
      this.dataListeners.delete(listener);
    };
  }

  public write(data: string): Promise<BufferUpdateResult> {
    return new Promise((resolve) => {
      this.term.write(data, () => {
        resolve(this.collectUpdate());
      });
    });
  }

  public resize(cols: number, rows: number): BufferUpdateResult {
    this.term.resize(Math.max(2, cols), Math.max(1, rows));
    this.rebuildCommitted(this.term.buffer.normal);
    return {
      ...this.collectUpdate(),
      needsSnapshot: true,
    };
  }

  private rebuildCommitted(buf: typeof this.term.buffer.normal): void {
    this.committedLines = [];
    let row = 0;
    while (row < buf.baseY) {
      let endRow = row;
      while (endRow + 1 < buf.length && buf.getLine(endRow + 1)?.isWrapped) {
        endRow++;
      }
      if (endRow < buf.baseY) {
        const rendered = this.extractLogicalParagraph(buf, row, endRow, true);
        this.committedLines.push(rendered);
        if (this.committedLines.length > this.maxScrollback) {
          this.committedLines.shift();
        }
        row = endRow + 1;
      } else {
        break;
      }
    }
    this.uncommittedStartRow = row;
  }

  public clear(): void {
    this.term.clear();
    this.committedLines = [];
    this.uncommittedStartRow = 0;
  }

  public dispose(): void {
    this.term.dispose();
  }

  public getSnapshot(): {
    committedLines: RenderedLine[];
    viewportLines: RenderedLine[];
    cursorX: number;
    cursorY: number;
    cursorVisible: boolean;
    bracketedPasteMode: boolean;
    isAlternateScreen: boolean;
    cols: number;
    rows: number;
  } {
    const update = this.collectUpdate();
    return {
      committedLines: [...this.committedLines],
      viewportLines: update.viewportLines,
      cursorX: update.cursorX,
      cursorY: update.cursorY,
      cursorVisible: update.cursorVisible,
      bracketedPasteMode: update.bracketedPasteMode,
      isAlternateScreen: update.isAlternateScreen,
      cols: update.cols,
      rows: update.rows,
    };
  }

  private collectUpdate(): BufferUpdateResult {
    const active = this.term.buffer.active;
    const isAlternateScreen = active.type === 'alternate';

    if (isAlternateScreen) {
      const altRows: RenderedLine[] = [];
      for (let y = 0; y < this.term.rows; y++) {
        const line = active.getLine(active.baseY + y);
        altRows.push(this.extractSingleRow(line, y + 1));
      }
      return {
        newlyCommitted: [],
        viewportLines: altRows,
        cursorX: active.cursorX,
        cursorY: active.cursorY,
        cursorVisible: this.cursorVisible,
        bracketedPasteMode: this.term.modes.bracketedPasteMode,
        isAlternateScreen: true,
        cols: this.term.cols,
        rows: this.term.rows,
      };
    }

    const buf = this.term.buffer.normal;
    let needsSnapshot = false;
    if (
      buf.baseY < this.uncommittedStartRow ||
      (buf.baseY >= this.maxScrollback &&
        this.uncommittedStartRow >= this.maxScrollback)
    ) {
      this.rebuildCommitted(buf);
      needsSnapshot = true;
    }

    const newlyCommitted: RenderedLine[] = [];

    // Commit complete logical paragraphs that have scrolled completely above `buf.baseY`.
    let row = this.uncommittedStartRow;
    while (row < buf.baseY) {
      let endRow = row;
      while (endRow + 1 < buf.length && buf.getLine(endRow + 1)?.isWrapped) {
        endRow++;
      }
      // Only commit this paragraph if its end is also above the active viewport (`buf.baseY`).
      if (endRow < buf.baseY) {
        const rendered = this.extractLogicalParagraph(buf, row, endRow, true);
        newlyCommitted.push(rendered);
        this.committedLines.push(rendered);
        if (this.committedLines.length > this.maxScrollback) {
          this.committedLines.shift();
        }
        row = endRow + 1;
      } else {
        break;
      }
    }
    this.uncommittedStartRow = row;

    // Extract active/uncommitted logical paragraphs (preserving cursorY and cursorX mapping).
    const viewportLines: RenderedLine[] = [];
    let mappedCursorY = 0;
    let mappedCursorX = buf.cursorX;
    const cursorAbsRow = buf.baseY + buf.cursorY;

    // Trim trailing completely-empty rows below the cursor so the DOM stays compact.
    let lastVisibleRow = cursorAbsRow;
    for (let y = buf.length - 1; y > cursorAbsRow; y--) {
      const line = buf.getLine(y);
      if (line && line.translateToString(true).length > 0) {
        lastVisibleRow = y;
        break;
      }
    }

    let vRow = this.uncommittedStartRow;
    let syntheticId = -1;
    while (vRow <= lastVisibleRow && vRow < buf.length) {
      let endRow = vRow;
      while (endRow + 1 < buf.length && buf.getLine(endRow + 1)?.isWrapped) {
        endRow++;
      }
      if (cursorAbsRow >= vRow && cursorAbsRow <= endRow) {
        mappedCursorY = viewportLines.length;
        let offset = 0;
        for (let r = vRow; r < cursorAbsRow; r++) {
          const rowLine = buf.getLine(r);
          if (rowLine) {
            offset += rowLine.length;
          }
        }
        mappedCursorX = offset + buf.cursorX;
      }
      const rendered = this.extractLogicalParagraph(
        buf,
        vRow,
        endRow,
        false,
        syntheticId--
      );
      viewportLines.push(rendered);
      vRow = endRow + 1;
    }

    return {
      newlyCommitted,
      viewportLines,
      cursorX: mappedCursorX,
      cursorY: mappedCursorY,
      cursorVisible: this.cursorVisible,
      bracketedPasteMode: this.term.modes.bracketedPasteMode,
      isAlternateScreen: false,
      cols: this.term.cols,
      rows: this.term.rows,
      ...(needsSnapshot ? { needsSnapshot: true } : {}),
    };
  }

  private extractSingleRow(
    line: IBufferLine | undefined,
    id: number
  ): RenderedLine {
    if (!line) {
      return { id, text: '', spans: [] };
    }
    const spans = this.readLineSpans(line, true);
    const text = spans.map((s) => s.text).join('');
    return { id, text, spans };
  }

  private extractLogicalParagraph(
    buf: typeof this.term.buffer.normal,
    startRow: number,
    endRow: number,
    assignPersistentId: boolean,
    fallbackId = 0
  ): RenderedLine {
    const allSpans: StyledSpan[] = [];
    for (let r = startRow; r <= endRow; r++) {
      const line = buf.getLine(r);
      if (!line) {
        continue;
      }
      const isLastRow = r === endRow;
      // Only trim trailing padding whitespace on the final physical row of the wrapped paragraph;
      // intermediate wrapped rows must keep trailing spaces that belong between wrapped words.
      const rowSpans = this.readLineSpans(line, isLastRow);
      allSpans.push(...rowSpans);
    }

    const merged = mergeSpans(allSpans);
    const text = merged.map((s) => s.text).join('');
    const id = assignPersistentId ? this.nextLineId++ : fallbackId;
    return { id, text, spans: merged };
  }

  private readLineSpans(line: IBufferLine, trimRight: boolean): StyledSpan[] {
    const rawSpans: StyledSpan[] = [];
    const len = line.length;

    // Find last non-space cell if trimming right padding
    let effectiveLen = len;
    if (trimRight) {
      while (effectiveLen > 0) {
        const cell = line.getCell(effectiveLen - 1, this.reusableCell);
        if (!cell) {
          effectiveLen--;
          continue;
        }
        const chars = cell.getChars();
        const hasBg = !cell.isBgDefault() || cell.isInverse();
        if ((chars === '' || chars === ' ') && !hasBg) {
          effectiveLen--;
        } else {
          break;
        }
      }
    }

    for (let x = 0; x < effectiveLen; x++) {
      const cell = line.getCell(x, this.reusableCell);
      if (!cell) {
        continue;
      }
      if (cell.getWidth() === 0) {
        continue;
      }
      let ch = cell.getChars();
      if (ch === '') {
        ch = ' ';
      }

      const span: StyledSpan = {
        text: ch,
        fg: extractFg(cell),
        bg: extractBg(cell),
        bold: cell.isBold() ? true : undefined,
        dim: cell.isDim() ? true : undefined,
        italic: cell.isItalic() ? true : undefined,
        underline: cell.isUnderline() ? true : undefined,
        strikethrough: cell.isStrikethrough() ? true : undefined,
        inverse: cell.isInverse() ? true : undefined,
      };
      rawSpans.push(span);
    }

    return mergeSpans(rawSpans);
  }
}
