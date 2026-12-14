import React from 'react';
import {
  classifyLine,
  tokenizeBidiSegment,
  BidiToken,
} from '../shared/bidi';
import {
  DirectionMode,
  RenderedLine,
  StyledSpan,
} from '../shared/protocol';
import { splitSpansAtCursor } from './cursorSpan';

interface TerminalLineViewProps {
  line: RenderedLine;
  directionMode: DirectionMode;
  bidiIsolateTokens: boolean;
  isAlternateScreen: boolean;
  isCursorLine?: boolean;
  cursorX?: number;
  searchQuery?: string;
  isActiveSearchMatch?: boolean;
  onOpenFile: (path: string, line?: number, column?: number) => void;
  onOpenExternal: (url: string) => void;
}

function getSpanStyle(span: StyledSpan): React.CSSProperties {
  const fg = span.inverse
    ? span.bg || 'var(--vscode-terminal-background, #1e1e1e)'
    : span.fg;
  const bg = span.inverse
    ? span.fg || 'var(--vscode-terminal-foreground, #cccccc)'
    : span.bg;

  const style: React.CSSProperties = {};
  if (fg) {
    style.color = fg;
  }
  if (bg) {
    style.backgroundColor = bg;
  }
  if (span.bold) {
    style.fontWeight = 700;
  }
  if (span.dim) {
    style.opacity = 0.68;
  }
  if (span.italic) {
    style.fontStyle = 'italic';
  }
  const decorations: string[] = [];
  if (span.underline) {
    decorations.push('underline');
  }
  if (span.strikethrough) {
    decorations.push('line-through');
  }
  if (decorations.length > 0) {
    style.textDecoration = decorations.join(' ');
  }
  return style;
}

function renderWithHighlight(
  text: string,
  searchQuery: string | undefined,
  isActiveMatch: boolean | undefined
): React.ReactNode {
  if (!searchQuery) {
    return text;
  }
  const lower = text.toLowerCase();
  const qLower = searchQuery.toLowerCase();
  if (!qLower || !lower.includes(qLower)) {
    return text;
  }

  const parts: React.ReactNode[] = [];
  let idx = 0;
  let matchPos = lower.indexOf(qLower, idx);
  let keyIdx = 0;
  while (matchPos !== -1) {
    if (matchPos > idx) {
      parts.push(text.slice(idx, matchPos));
    }
    parts.push(
      <mark
        key={keyIdx++}
        className={isActiveMatch ? 'rtl-match rtl-match-active' : 'rtl-match'}
      >
        {text.slice(matchPos, matchPos + searchQuery.length)}
      </mark>
    );
    idx = matchPos + searchQuery.length;
    matchPos = lower.indexOf(qLower, idx);
  }
  if (idx < text.length) {
    parts.push(text.slice(idx));
  }
  return parts;
}

function renderToken(
  token: BidiToken,
  key: number,
  searchQuery: string | undefined,
  isActiveMatch: boolean | undefined,
  onOpenFile: (path: string, line?: number, column?: number) => void,
  onOpenExternal: (url: string) => void
): React.ReactNode {
  const content = renderWithHighlight(token.text, searchQuery, isActiveMatch);

  if (token.kind === 'url') {
    return (
      <bdi key={key} dir="ltr" className="rtl-bdi-ltr">
        <a
          className="rtl-link"
          href={token.text}
          title={`Open ${token.text}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpenExternal(token.text);
          }}
        >
          {content}
        </a>
      </bdi>
    );
  }

  if (token.kind === 'filepath' && token.filePath) {
    return (
      <bdi key={key} dir="ltr" className="rtl-bdi-ltr">
        <button
          type="button"
          className="rtl-file-link"
          title={`Open ${token.filePath}${token.line ? `:${token.line}` : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onOpenFile(token.filePath!, token.line, token.column);
          }}
        >
          {content}
        </button>
      </bdi>
    );
  }

  if (token.kind === 'bidi-ltr') {
    return (
      <bdi key={key} dir="ltr" className="rtl-bdi-ltr">
        {content}
      </bdi>
    );
  }

  return <React.Fragment key={key}>{content}</React.Fragment>;
}

export const TerminalLineView: React.FC<TerminalLineViewProps> = React.memo(
  ({
    line,
    directionMode,
    bidiIsolateTokens,
    isAlternateScreen,
    isCursorLine,
    cursorX,
    searchQuery,
    isActiveSearchMatch,
    onOpenFile,
    onOpenExternal,
  }) => {
    const showExactCursor = isCursorLine && typeof cursorX === 'number';
    const cursorSplit = showExactCursor
      ? splitSpansAtCursor(line.spans, cursorX)
      : null;

    if (isAlternateScreen) {
      const altSegments = cursorSplit
        ? cursorSplit.segments
        : line.spans.map((span) => ({ span, isCursor: false }));
      return (
        <div
          className={`rtl-line rtl-line-alt ${isCursorLine ? 'rtl-line-cursor' : ''}`}
          dir="ltr"
        >
          {altSegments.length === 0 && !cursorSplit?.trailingCursor
            ? '\u00a0'
            : altSegments.map((seg, i) => (
                <span
                  key={i}
                  className={seg.isCursor ? 'rtl-cursor-char' : undefined}
                  style={seg.isCursor ? undefined : getSpanStyle(seg.span)}
                >
                  {seg.span.text}
                </span>
              ))}
          {cursorSplit?.trailingCursor && (
            <span className="rtl-cursor-caret" aria-hidden="true" />
          )}
        </div>
      );
    }

    const classification = classifyLine(line.text, directionMode);
    const isEmpty = line.text.length === 0;
    const trailingGap =
      cursorSplit?.trailingCursor &&
      typeof cursorX === 'number' &&
      cursorX > line.text.length &&
      !isEmpty
        ? '\u00a0'.repeat(Math.min(cursorX - line.text.length, 4))
        : '';

    if (classification.isMonospaceBlock) {
      const monoSegments = cursorSplit
        ? cursorSplit.segments
        : line.spans.map((span) => ({ span, isCursor: false }));
      return (
        <div
          className={`rtl-line rtl-line-mono ${isEmpty ? 'rtl-line-empty' : ''} ${isCursorLine ? 'rtl-line-cursor' : ''}`}
          dir="ltr"
        >
          {isEmpty && !cursorSplit?.trailingCursor ? (
            '\u00a0'
          ) : (
            monoSegments.map((seg, i) => (
              <span
                key={i}
                className={seg.isCursor ? 'rtl-cursor-char' : undefined}
                style={seg.isCursor ? undefined : getSpanStyle(seg.span)}
              >
                {renderWithHighlight(
                  seg.span.text,
                  searchQuery,
                  isActiveSearchMatch
                )}
              </span>
            ))
          )}
          {cursorSplit?.trailingCursor && (
            <>
              {trailingGap}
              <span className="rtl-cursor-caret" aria-hidden="true" />
            </>
          )}
        </div>
      );
    }

    const dirClass =
      classification.direction === 'rtl' ? 'rtl-line-rtl' : 'rtl-line-ltr';
    const fontClass = classification.hasRtl ? 'rtl-font-persian' : 'rtl-font-mixed';

    const proseSegments = cursorSplit
      ? cursorSplit.segments
      : line.spans.map((span) => ({ span, isCursor: false }));

    return (
      <div
        className={`rtl-line ${dirClass} ${fontClass} ${isEmpty ? 'rtl-line-empty' : ''} ${isCursorLine ? 'rtl-line-cursor' : ''}`}
        dir={classification.direction}
      >
        {isEmpty && !cursorSplit?.trailingCursor ? (
          '\u00a0'
        ) : (
          proseSegments.map((seg, spanIdx) => {
            if (seg.isCursor) {
              return (
                <span key={spanIdx} className="rtl-cursor-char">
                  {seg.span.text}
                </span>
              );
            }
            const tokens = tokenizeBidiSegment(
              seg.span.text,
              bidiIsolateTokens && classification.direction === 'rtl'
            );
            return (
              <span key={spanIdx} style={getSpanStyle(seg.span)}>
                {tokens.map((tok, tokIdx) =>
                  renderToken(
                    tok,
                    tokIdx,
                    searchQuery,
                    isActiveSearchMatch,
                    onOpenFile,
                    onOpenExternal
                  )
                )}
              </span>
            );
          })
        )}
        {cursorSplit?.trailingCursor && (
          <>
            {trailingGap}
            <span className="rtl-cursor-caret" aria-hidden="true" />
          </>
        )}
      </div>
    );
  }
);

TerminalLineView.displayName = 'TerminalLineView';
