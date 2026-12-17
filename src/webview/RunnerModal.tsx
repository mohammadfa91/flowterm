import React, { useEffect, useMemo, useRef, useState } from 'react';
import { sanitizeColor } from '../shared/customButtons';
import {
  CustomCommandButton,
  DirectionMode,
  RenderedLine,
  RunnerStateSummary,
} from '../shared/protocol';
import { matchesCtrlKeyLetter } from './keyMapper';
import { TerminalLineView } from './TerminalLineView';
import { getTerminalTransport } from './transport';

export interface RunnerBufferState {
  committedLines: RenderedLine[];
  viewportLines: RenderedLine[];
  cursorX: number;
  cursorY: number;
  cursorVisible: boolean;
  isAlternateScreen: boolean;
}

interface RunnerModalProps {
  button: CustomCommandButton;
  runner: RunnerStateSummary | undefined;
  buffer: RunnerBufferState | undefined;
  directionMode: DirectionMode;
  bidiIsolateTokens: boolean;
  onStart: () => void;
  onStop: (force?: boolean) => void;
  onRestart: () => void;
  onClear: () => void;
  onSendInput: (data: string) => void;
  onOpenFile: (path: string, line?: number, column?: number) => void;
  onOpenExternal: (url: string) => void;
  onClose: () => void;
}

function formatDuration(startedAt: number, now: number): string {
  const totalSec = Math.max(0, Math.floor((now - startedAt) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export const RunnerModal: React.FC<RunnerModalProps> = ({
  button,
  runner,
  buffer,
  directionMode,
  bidiIsolateTokens,
  onStart,
  onStop,
  onRestart,
  onClear,
  onSendInput,
  onOpenFile,
  onOpenExternal,
  onClose,
}) => {
  const [inputText, setInputText] = useState('');
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [pinnedBottom, setPinnedBottom] = useState(true);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const status = runner?.status ?? 'idle';
  const isActive = status === 'running' || status === 'stopping';
  const accentColor = sanitizeColor(button.color);

  useEffect(() => {
    if (!isActive || !runner?.startedAt) {
      return;
    }
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isActive, runner?.startedAt]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (
        e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        !e.metaKey &&
        matchesCtrlKeyLetter(e, 'c')
      ) {
        const activeEl = document.activeElement;
        if (
          activeEl instanceof HTMLInputElement &&
          (activeEl.selectionStart ?? 0) !== (activeEl.selectionEnd ?? 0)
        ) {
          return;
        }
        const sel = window.getSelection();
        const selected = sel?.toString() || '';
        if (selected.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          void getTerminalTransport().writeClipboard(selected);
          sel?.removeAllRanges();
          return;
        }
        if (
          isActive &&
          (!(activeEl instanceof HTMLInputElement) || activeEl.value.length === 0)
        ) {
          e.preventDefault();
          e.stopPropagation();
          onSendInput('\x03');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isActive, onClose, onSendInput]);

  const allLines = useMemo(() => {
    if (!buffer) {
      return [];
    }
    if (buffer.isAlternateScreen) {
      return buffer.viewportLines;
    }
    return [...buffer.committedLines, ...buffer.viewportLines];
  }, [buffer]);

  const committedCount = buffer?.isAlternateScreen
    ? 0
    : buffer?.committedLines.length ?? 0;

  useEffect(() => {
    const el = viewportRef.current;
    if (el && pinnedBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }, [pinnedBottom, allLines.length, buffer?.viewportLines]);

  const handleCopyLogs = () => {
    const text = allLines.map((l) => l.text).join('\n');
    void getTerminalTransport().writeClipboard(text);
    setCopiedLogs(true);
    setTimeout(() => setCopiedLogs(false), 1200);
  };

  const handleSubmitInput = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isActive) {
      return;
    }
    onSendInput(inputText + '\r');
    setInputText('');
  };

  const statusLabel = (() => {
    if (status === 'running') {
      const elapsed = runner?.startedAt
        ? formatDuration(runner.startedAt, now)
        : '00:00';
      return `● Running ${elapsed}`;
    }
    if (status === 'stopping') {
      return 'Stopping...';
    }
    if (status === 'exited') {
      return runner?.exitCode === 0
        ? '✓ Exited (0)'
        : `✗ Exited (${runner?.exitCode ?? 1})`;
    }
    return 'Idle';
  })();

  const statusClass =
    status === 'running'
      ? 'rtl-runner-status-running'
      : status === 'stopping'
        ? 'rtl-runner-status-stopping'
        : status === 'exited' && runner?.exitCode !== 0
          ? 'rtl-runner-status-error'
          : 'rtl-runner-status-idle';

  return (
    <div
      className="rtl-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Runner: ${button.label}`}
    >
      <div
        className="rtl-runner-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Runner Header */}
        <div className="rtl-runner-header">
          <div className="rtl-runner-title-group">
            <span
              className="rtl-btn-swatch"
              style={{ backgroundColor: accentColor }}
            />
            <span className="rtl-runner-title" dir="auto">
              {button.label}
            </span>
            <span className={`rtl-runner-status ${statusClass}`}>
              {statusLabel}
            </span>
            {(runner?.cwd || button.cwd) && (
              <span className="rtl-runner-cwd" title={runner?.cwd || button.cwd}>
                {runner?.cwd || button.cwd}
              </span>
            )}
          </div>

          <div className="rtl-runner-controls">
            {runner?.detectedUrl && (
              <button
                type="button"
                className="rtl-url-pill"
                title={`Open ${runner.detectedUrl}`}
                onClick={() => onOpenExternal(runner.detectedUrl!)}
              >
                Open URL
              </button>
            )}

            {status === 'running' ? (
              <button
                type="button"
                className="rtl-danger-btn"
                title="Send Ctrl+C to stop process"
                onClick={() => onStop(false)}
              >
                ■ Stop
              </button>
            ) : status === 'stopping' ? (
              <button
                type="button"
                className="rtl-danger-btn"
                title="Force kill process immediately"
                onClick={() => onStop(true)}
              >
                Force Kill
              </button>
            ) : (
              <button
                type="button"
                className="rtl-send-btn rtl-explorer-primary-btn"
                onClick={onStart}
              >
                ▶ Start
              </button>
            )}

            <button
              type="button"
              className="rtl-icon-btn"
              title="Restart runner"
              onClick={onRestart}
            >
              ↻ Restart
            </button>
            <button
              type="button"
              className="rtl-icon-btn"
              title="Copy runner logs"
              onClick={handleCopyLogs}
            >
              {copiedLogs ? 'Copied' : 'Copy Logs'}
            </button>
            <button
              type="button"
              className="rtl-icon-btn"
              title="Clear runner output"
              onClick={onClear}
            >
              Clear
            </button>
            <button
              type="button"
              className="rtl-icon-btn"
              title="Close popup (keeps runner active in background)"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </div>

        {/* Runner Output Viewport */}
        <div
          ref={viewportRef}
          className="rtl-runner-viewport"
          onContextMenu={(e) => {
            e.preventDefault();
            const sel = window.getSelection();
            const selected = sel?.toString() || '';
            if (selected.length > 0) {
              void getTerminalTransport().writeClipboard(selected);
              sel?.removeAllRanges();
            } else {
              void getTerminalTransport()
                .readClipboard()
                .then((text) => {
                  if (!text) return;
                  if (isActive) {
                    onSendInput(text.replace(/\r?\n/g, '\r'));
                  } else {
                    setInputText((prev) => prev + text);
                  }
                });
            }
          }}
          onScroll={() => {
            const el = viewportRef.current;
            if (!el) return;
            const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
            setPinnedBottom(dist < 24);
          }}
        >
          {allLines.length === 0 ? (
            <div className="rtl-explorer-empty">
              Waiting for output from <code>{button.command}</code>...
            </div>
          ) : (
            allLines.map((line, idx) => {
              const isViewportLine = idx >= committedCount;
              const viewportOffset = idx - committedCount;
              const isCursorLine =
                isViewportLine &&
                buffer !== undefined &&
                buffer.cursorVisible &&
                viewportOffset === buffer.cursorY &&
                isActive;

              return (
                <div key={isViewportLine ? `rv-${viewportOffset}` : `rc-${line.id}`}>
                  <TerminalLineView
                    line={line}
                    directionMode={directionMode}
                    bidiIsolateTokens={bidiIsolateTokens}
                    isAlternateScreen={Boolean(buffer?.isAlternateScreen)}
                    isCursorLine={isCursorLine}
                    cursorX={isCursorLine ? buffer?.cursorX : undefined}
                    onOpenFile={onOpenFile}
                    onOpenExternal={onOpenExternal}
                  />
                </div>
              );
            })
          )}
        </div>

        {/* Interactive Input Bar */}
        <form className="rtl-runner-input-bar" onSubmit={handleSubmitInput}>
          <input
            className="rtl-text-input"
            dir="auto"
            disabled={!isActive}
            placeholder={
              isActive
                ? 'Send input to running process (e.g. y, n, r)...'
                : 'Process is not running'
            }
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
          />
          <button
            type="submit"
            className="rtl-send-btn rtl-explorer-primary-btn"
            disabled={!isActive}
          >
            Send ↵
          </button>
          <button
            type="button"
            className="rtl-icon-btn"
            disabled={!isActive}
            title="Send Ctrl+C"
            onClick={() => onSendInput('\x03')}
          >
            Ctrl+C
          </button>
        </form>
      </div>
    </div>
  );
};
