import { StyledSpan } from '../shared/protocol';

export interface CursorSpanSegment {
  span: StyledSpan;
  isCursor?: boolean;
}

export interface CursorSplitResult {
  segments: CursorSpanSegment[];
  trailingCursor: boolean;
}

/**
 * Splits styled spans at `cursorX` so the character under the terminal cursor
 * can be highlighted accurately inline, or marks `trailingCursor: true` when
 * the cursor sits at or past the end of the line.
 */
export function splitSpansAtCursor(
  spans: StyledSpan[],
  cursorX: number
): CursorSplitResult {
  if (cursorX < 0 || spans.length === 0) {
    return {
      segments: spans.map((span) => ({ span })),
      trailingCursor: true,
    };
  }

  const segments: CursorSpanSegment[] = [];
  let pos = 0;
  let placed = false;

  for (const span of spans) {
    const len = span.text.length;
    if (!placed && cursorX >= pos && cursorX < pos + len) {
      const localIdx = cursorX - pos;
      if (localIdx > 0) {
        segments.push({
          span: { ...span, text: span.text.slice(0, localIdx) },
        });
      }
      segments.push({
        span: { ...span, text: span.text.slice(localIdx, localIdx + 1) },
        isCursor: true,
      });
      if (localIdx + 1 < len) {
        segments.push({
          span: { ...span, text: span.text.slice(localIdx + 1) },
        });
      }
      placed = true;
    } else {
      segments.push({ span });
    }
    pos += len;
  }

  return {
    segments,
    trailingCursor: !placed,
  };
}
