import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EffectivePaneSettings } from '../shared/appProfiles';
import { RenderedLine, SessionMeta } from '../shared/protocol';
import { SplitDirection } from './splitLayout';
import { TerminalLineView } from './TerminalLineView';
import { computeVirtualWindow } from './virtualWindow';

export interface SessionViewState {
  committedLines: RenderedLine[];
  viewportLines: RenderedLine[];
  cursorX: number;
  cursorY: number;
  cursorVisible: boolean;
  bracketedPasteMode: boolean;
  isAlternateScreen: boolean;
  cols: number;
  rows: number;
  exitCode?: number;
}

interface TerminalPaneViewProps {
  sessionId: string;
  meta: SessionMeta | undefined;
  buffer: SessionViewState | undefined;
  effective: EffectivePaneSettings;
  isFocused: boolean;
  showPaneHeader: boolean;
  searchQuery?: string;
  activeMatchIdx: number;
  onFocusPane: (sessionId: string) => void;
  onMouseUpEmpty: (sessionId: string) => void;
  onSplitPane: (sessionId: string, direction: SplitDirection) => void;
  onClosePane: (sessionId: string) => void;
  onRestartSession: (sessionId: string) => void;
  onResizePane: (sessionId: string, cols: number, rows: number) => void;
  onOpenFile: (path: string, line?: number, column?: number) => void;
  onOpenExternal: (url: string) => void;
  onCopyText: (text: string) => void;
  onContextPaste: (sessionId: string) => void;
  onLineCountChange?: (sessionId: string, lineCount: number) => void;
}

export const TerminalPaneView: React.FC<TerminalPaneViewProps> = React.memo(
  ({
    sessionId,
    meta,
    buffer,
    effective,
    isFocused,
    showPaneHeader,
    searchQuery,
    activeMatchIdx,
    onFocusPane,
    onMouseUpEmpty,
    onSplitPane,
    onClosePane,
    onRestartSession,
    onResizePane,
    onOpenFile,
    onOpenExternal,
    onCopyText,
    onContextPaste,
    onLineCountChange,
  }) => {
    const [isAutoScroll, setIsAutoScroll] = useState(true);
    const [scrollTop, setScrollTop] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(600);

    const viewportRef = useRef<HTMLDivElement | null>(null);
    const lastSentSizeRef = useRef<{ cols: number; rows: number } | null>(null);
    const scrollRafRef = useRef<number | null>(null);

    const allLines = useMemo(() => {
      if (!buffer) {
        return [];
      }
      if (buffer.isAlternateScreen) {
        return buffer.viewportLines;
      }
      return [...buffer.committedLines, ...buffer.viewportLines];
    }, [buffer]);

    useEffect(() => {
      if (isFocused && onLineCountChange) {
        onLineCountChange(sessionId, allLines.length);
      }
    }, [allLines.length, isFocused, onLineCountChange, sessionId]);

    const matchingLineIndices = useMemo(() => {
      const q = (searchQuery ?? '').trim().toLowerCase();
      if (!q) {
        return [];
      }
      const indices: number[] = [];
      allLines.forEach((line, idx) => {
        if (line.text.toLowerCase().includes(q)) {
          indices.push(idx);
        }
      });
      return indices;
    }, [allLines, searchQuery]);

    const activeMatchLineIndex =
      isFocused && matchingLineIndices.length > 0
        ? matchingLineIndices[
            ((activeMatchIdx % matchingLineIndices.length) +
              matchingLineIndices.length) %
              matchingLineIndices.length
          ]
        : -1;

    const estimatedRowHeight = Math.max(
      14,
      Math.ceil(effective.fontSize * Math.max(1.1, effective.lineHeight))
    );

    const virtualRange = useMemo(
      () =>
        computeVirtualWindow({
          totalCount: allLines.length,
          scrollTop,
          viewportHeight,
          estimatedRowHeight,
          isPinnedBottom: isAutoScroll,
        }),
      [
        allLines.length,
        scrollTop,
        viewportHeight,
        estimatedRowHeight,
        isAutoScroll,
      ]
    );

    const visibleSlice = useMemo(() => {
      if (virtualRange.endIdx < virtualRange.startIdx) {
        return [];
      }
      return allLines.slice(virtualRange.startIdx, virtualRange.endIdx + 1);
    }, [allLines, virtualRange.startIdx, virtualRange.endIdx]);

    const committedCount = buffer?.isAlternateScreen
      ? 0
      : buffer?.committedLines.length ?? 0;

    // Auto-stick viewport to bottom when new output arrives
    useEffect(() => {
      const el = viewportRef.current;
      if (el && isAutoScroll) {
        el.scrollTop = el.scrollHeight;
      }
    }, [isAutoScroll, allLines.length, buffer?.viewportLines]);

    // Jump to active search match when searching inside the focused pane
    useEffect(() => {
      const el = viewportRef.current;
      if (activeMatchLineIndex < 0 || !el) {
        return;
      }
      const node = el.querySelector(`[data-line-idx="${activeMatchLineIndex}"]`);
      if (node instanceof HTMLElement) {
        node.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      const approxTop = Math.max(
        0,
        activeMatchLineIndex * estimatedRowHeight - viewportHeight / 2
      );
      setIsAutoScroll(false);
      el.scrollTop = approxTop;
      setScrollTop(approxTop);
    }, [activeMatchLineIndex, estimatedRowHeight, viewportHeight]);

    // Measure this pane's viewport and notify its PTY dimensions
    useEffect(() => {
      const el = viewportRef.current;
      if (!el || !sessionId) {
        return;
      }
      lastSentSizeRef.current = null;
      let resizeTimer: ReturnType<typeof setTimeout> | null = null;

      const sendResize = () => {
        if (document.hidden || el.clientWidth < 80 || el.clientHeight < 60) {
          return;
        }
        const width = Math.max(160, el.clientWidth - 28);
        const height = Math.max(100, el.clientHeight - 28);
        setViewportHeight(el.clientHeight || 600);
        const charWidth = Math.max(7, effective.fontSize * 0.6);
        const rowHeight = Math.max(
          14,
          Math.ceil(effective.fontSize * Math.max(1.05, effective.lineHeight))
        );
        const cols = Math.floor(width / charWidth);
        const rows = Math.floor(height / rowHeight);
        const prev = lastSentSizeRef.current;
        if (prev && prev.cols === cols && prev.rows === rows) {
          return;
        }
        lastSentSizeRef.current = { cols, rows };
        onResizePane(sessionId, cols, rows);
      };

      const onVisibilityChange = () => {
        if (!document.hidden) {
          sendResize();
        }
      };

      sendResize();
      document.addEventListener('visibilitychange', onVisibilityChange);
      const ro = new ResizeObserver(() => {
        if (resizeTimer) {
          clearTimeout(resizeTimer);
        }
        resizeTimer = setTimeout(() => {
          resizeTimer = null;
          sendResize();
        }, 120);
      });
      ro.observe(el);
      return () => {
        if (resizeTimer) {
          clearTimeout(resizeTimer);
        }
        document.removeEventListener('visibilitychange', onVisibilityChange);
        ro.disconnect();
      };
    }, [effective.fontSize, effective.lineHeight, onResizePane, sessionId]);

    const paneStyle = {
      '--rtl-persian-font': effective.persianFontFamily,
      '--rtl-mono-font': effective.monoFontFamily,
      '--rtl-font-size': `${effective.fontSize}px`,
      '--rtl-line-height': String(effective.lineHeight),
    } as React.CSSProperties;

    return (
      <div
        className={`rtl-pane ${isFocused ? 'rtl-pane-focused' : ''}`}
        style={paneStyle}
        onMouseDown={() => {
          if (!isFocused) {
            onFocusPane(sessionId);
          }
        }}
      >
        {showPaneHeader && (
          <div className="rtl-pane-header">
            <div className="rtl-pane-title-group">
              <span
                className={`rtl-pane-dot ${
                  isFocused ? 'rtl-pane-dot-active' : ''
                }`}
              />
              <span className="rtl-pane-title" title={meta?.title || sessionId}>
                {meta?.title || meta?.shellLabel || sessionId}
              </span>
              {effective.matchedProfile && (
                <span className="rtl-pane-profile-pill">
                  ⚡ {effective.matchedProfile.name}
                </span>
              )}
            </div>
            <div className="rtl-pane-actions">
              <button
                type="button"
                className="rtl-icon-btn rtl-pane-btn"
                title="Split Right"
                onClick={(e) => {
                  e.stopPropagation();
                  onSplitPane(sessionId, 'horizontal');
                }}
              >
                ◫
              </button>
              <button
                type="button"
                className="rtl-icon-btn rtl-pane-btn"
                title="Split Down"
                onClick={(e) => {
                  e.stopPropagation();
                  onSplitPane(sessionId, 'vertical');
                }}
              >
                ⬓
              </button>
              <button
                type="button"
                className="rtl-icon-btn rtl-pane-btn"
                title="Close Pane"
                onClick={(e) => {
                  e.stopPropagation();
                  onClosePane(sessionId);
                }}
              >
                ×
              </button>
            </div>
          </div>
        )}

        <div className="rtl-viewport-wrap">
          <div
            ref={viewportRef}
            className="rtl-viewport"
            onMouseUp={() => {
              onFocusPane(sessionId);
              const sel = window.getSelection();
              if (!sel || sel.isCollapsed) {
                onMouseUpEmpty(sessionId);
              }
            }}
            onScroll={() => {
              const el = viewportRef.current;
              if (!el) {
                return;
              }
              const distFromBottom =
                el.scrollHeight - el.scrollTop - el.clientHeight;
              setIsAutoScroll(distFromBottom < 28);
              if (scrollRafRef.current === null) {
                scrollRafRef.current = requestAnimationFrame(() => {
                  scrollRafRef.current = null;
                  if (viewportRef.current) {
                    setScrollTop(viewportRef.current.scrollTop);
                  }
                });
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              onFocusPane(sessionId);
              const sel = window.getSelection();
              const selected = sel?.toString() || '';
              if (selected.length > 0) {
                onCopyText(selected);
                sel?.removeAllRanges();
                onMouseUpEmpty(sessionId);
              } else {
                onContextPaste(sessionId);
              }
            }}
          >
            {virtualRange.topSpacerPx > 0 && (
              <div
                style={{ height: virtualRange.topSpacerPx }}
                aria-hidden="true"
              />
            )}

            {visibleSlice.map((line, sliceOffset) => {
              const idx = virtualRange.startIdx + sliceOffset;
              const isViewportLine = idx >= committedCount;
              const viewportOffset = idx - committedCount;
              const isCursorLine =
                isViewportLine &&
                buffer !== undefined &&
                buffer.cursorVisible &&
                viewportOffset === buffer.cursorY &&
                buffer.exitCode === undefined;

              return (
                <div
                  key={isViewportLine ? `v-${viewportOffset}` : `c-${line.id}`}
                  data-line-idx={idx}
                >
                  <TerminalLineView
                    line={line}
                    directionMode={effective.directionMode}
                    bidiIsolateTokens={effective.bidiIsolateTokens}
                    isAlternateScreen={Boolean(buffer?.isAlternateScreen)}
                    isCursorLine={isCursorLine}
                    cursorX={isCursorLine ? buffer?.cursorX : undefined}
                    searchQuery={(searchQuery ?? '').trim() || undefined}
                    isActiveSearchMatch={idx === activeMatchLineIndex}
                    onOpenFile={onOpenFile}
                    onOpenExternal={onOpenExternal}
                  />
                </div>
              );
            })}

            {virtualRange.bottomSpacerPx > 0 && (
              <div
                style={{ height: virtualRange.bottomSpacerPx }}
                aria-hidden="true"
              />
            )}

            {buffer?.exitCode !== undefined && (
              <div className="rtl-exit-banner">
                <span>Session exited with code {buffer.exitCode}.</span>
                <button
                  type="button"
                  className="rtl-restart-btn"
                  onClick={() => onRestartSession(sessionId)}
                >
                  Restart Shell
                </button>
              </div>
            )}
          </div>

          {!isAutoScroll && (
            <button
              type="button"
              className="rtl-jump-bottom"
              onClick={() => {
                setIsAutoScroll(true);
                if (viewportRef.current) {
                  viewportRef.current.scrollTop =
                    viewportRef.current.scrollHeight;
                }
              }}
            >
              Jump to Bottom
            </button>
          )}
        </div>
      </div>
    );
  }
);

TerminalPaneView.displayName = 'TerminalPaneView';
