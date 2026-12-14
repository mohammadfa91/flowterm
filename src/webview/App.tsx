import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  CustomButtonMode,
  CustomCommandButton,
  DirectoryListing,
  DirectionMode,
  ExtToWebviewMessage,
  InputMode,
  RenderedLine,
  RunnerStateSummary,
  SessionMeta,
  ShellProfileInfo,
  TerminalSettings,
  WebviewToExtMessage,
} from '../shared/protocol';
import {
  buildFontStack,
  BUTTON_COLOR_PRESETS,
  DEFAULT_BUTTON_COLOR,
  extractPrimaryFontName,
  formatButtonCommand,
  getButtonId,
  getContrastTextColor,
  sanitizeColor,
} from '../shared/customButtons';
import {
  extractPathsFromUriList,
  formatDroppedPaths,
} from '../shared/dragDrop';
import { ExplorerModal } from './ExplorerModal';
import { mapKeyEventToPtySequence } from './keyMapper';
import { RunnerBufferState, RunnerModal } from './RunnerModal';
import { TerminalLineView } from './TerminalLineView';
import { getTerminalTransport } from './transport';
import { computeVirtualWindow } from './virtualWindow';

const transport = getTerminalTransport();

interface SessionViewState {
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

const RECOMMENDED_CODE_FONTS = [
  'Cascadia Code',
  'Cascadia Mono',
  'JetBrains Mono',
  'Fira Code',
  'Consolas',
  'Courier New',
  'Source Code Pro',
  'Hack',
  'Menlo',
  'Monaco',
  'DejaVu Sans Mono',
  'Ubuntu Mono',
];

const DEFAULT_SETTINGS: TerminalSettings = {
  defaultShell: 'auto',
  defaultDirection: 'auto',
  defaultInputMode: 'direct',
  persianFontFamily: "'Vazir', 'Vazirmatn', 'Vazirmatn Embedded', Tahoma, sans-serif",
  monoFontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, 'Courier New', monospace",
  fontSize: 14,
  lineHeight: 1.3,
  forceUtf8OnWindows: true,
  bidiIsolateTokens: true,
  scrollbackLines: 5000,
  customButtons: [],
};

function cycleDirection(current: DirectionMode): DirectionMode {
  if (current === 'auto') return 'rtl';
  if (current === 'rtl') return 'ltr';
  return 'auto';
}

export const App: React.FC = () => {
  const [settings, setSettings] = useState<TerminalSettings>(DEFAULT_SETTINGS);
  const [profiles, setProfiles] = useState<ShellProfileInfo[]>([]);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessionBuffers, setSessionBuffers] = useState<
    Record<string, SessionViewState>
  >({});

  const [directionMode, setDirectionMode] = useState<DirectionMode>('auto');
  const [inputMode, setInputMode] = useState<InputMode>('direct');
  const [composerDir, setComposerDir] = useState<DirectionMode>('auto');
  const [composerText, setComposerText] = useState('');
  const [composerHistory, setComposerHistory] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState(-1);

  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showStyleMenu, setShowStyleMenu] = useState(false);
  const [installedFonts, setInstalledFonts] = useState<string[]>([
    'Vazirmatn',
    'Cascadia Code',
    'Consolas',
    'Tahoma',
  ]);
  const [showButtonsMenu, setShowButtonsMenu] = useState(false);
  const [editingBtnIdx, setEditingBtnIdx] = useState<number | null>(null);
  const [newBtnLabel, setNewBtnLabel] = useState('');
  const [newBtnCommand, setNewBtnCommand] = useState('');
  const [newBtnColor, setNewBtnColor] = useState(DEFAULT_BUTTON_COLOR);
  const [newBtnSubmit, setNewBtnSubmit] = useState(true);
  const [newBtnMode, setNewBtnMode] = useState<CustomButtonMode>('send');
  const [newBtnCwd, setNewBtnCwd] = useState('');
  const [runnerStates, setRunnerStates] = useState<
    Record<string, RunnerStateSummary>
  >({});
  const [runnerBuffers, setRunnerBuffers] = useState<
    Record<string, RunnerBufferState>
  >({});
  const [activeRunnerModalId, setActiveRunnerModalId] = useState<string | null>(
    null
  );
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [isAutoScroll, setIsAutoScroll] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    selection: string;
  } | null>(null);
  const [explorerListing, setExplorerListing] =
    useState<DirectoryListing | null>(null);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const hiddenImeRef = useRef<HTMLTextAreaElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const activeSessionRef = useRef<string | null>(null);
  const isComposingRef = useRef(false);
  const lastSentSizeRef = useRef<{ cols: number; rows: number } | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const insertDroppedPathsRef = useRef<(paths: string[]) => void>(() => {});

  activeSessionRef.current = activeSessionId;

  const activeBuffer = activeSessionId
    ? sessionBuffers[activeSessionId]
    : undefined;

  const effectiveInputMode: InputMode = activeBuffer?.isAlternateScreen
    ? 'direct'
    : inputMode;

  // Apply typography CSS variables + dynamic unicode-range Persian font dynamically
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--rtl-persian-font', settings.persianFontFamily);
    root.style.setProperty('--rtl-mono-font', settings.monoFontFamily);
    root.style.setProperty('--rtl-font-size', `${settings.fontSize}px`);
    root.style.setProperty('--rtl-line-height', String(settings.lineHeight));

    const primaryPersian = extractPrimaryFontName(
      settings.persianFontFamily
    ).replace(/["\\]/g, '');
    let styleEl = document.getElementById(
      'rtl-dynamic-persian-font'
    ) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'rtl-dynamic-persian-font';
      document.head.appendChild(styleEl);
    }
    const localSources = primaryPersian
      ? `local("${primaryPersian}"), local("Vazir"), local("Vazirmatn")`
      : `local("Vazir"), local("Vazirmatn")`;
    const range =
      'U+0600-06FF, U+0750-077F, U+08A0-08FF, U+200C-200F, U+FB50-FDFF, U+FE70-FEFF';
    styleEl.textContent = [400, 500, 700]
      .map(
        (w) =>
          `@font-face { font-family: "RTL User Persian"; font-style: normal; font-weight: ${w}; src: ${localSources}; unicode-range: ${range}; }`
      )
      .join('\n');
  }, [settings]);

  // Close context menu on global click or Escape
  useEffect(() => {
    if (!contextMenu) {
      return;
    }
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
      }
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  // Extension host message bridge
  useEffect(() => {
    const onMessage = (msg: ExtToWebviewMessage) => {
      switch (msg.type) {
        case 'init':
          setSettings(msg.settings);
          setDirectionMode(msg.settings.defaultDirection);
          setInputMode(msg.settings.defaultInputMode);
          setProfiles(msg.profiles);
          setSessions(msg.sessions);
          setActiveSessionId(msg.activeSessionId);
          break;
        case 'sessionsChanged':
          setSessions(msg.sessions);
          setActiveSessionId(msg.activeSessionId);
          break;
        case 'settingsUpdated':
          setSettings(msg.settings);
          break;
        case 'snapshot':
          setSessionBuffers((prev) => ({
            ...prev,
            [msg.snapshot.sessionId]: {
              committedLines: msg.snapshot.committedLines,
              viewportLines: msg.snapshot.viewportLines,
              cursorX: msg.snapshot.cursorX,
              cursorY: msg.snapshot.cursorY,
              cursorVisible: msg.snapshot.cursorVisible,
              bracketedPasteMode: msg.snapshot.bracketedPasteMode,
              isAlternateScreen: msg.snapshot.isAlternateScreen,
              cols: msg.snapshot.cols,
              rows: msg.snapshot.rows,
              exitCode: msg.snapshot.exitCode,
            },
          }));
          break;
        case 'committedAppend':
          setSessionBuffers((prev) => {
            const cur = prev[msg.sessionId];
            const prevCommitted = cur ? cur.committedLines : [];
            const nextCommitted = [...prevCommitted, ...msg.lines];
            return {
              ...prev,
              [msg.sessionId]: {
                committedLines:
                  nextCommitted.length > 5000
                    ? nextCommitted.slice(nextCommitted.length - 5000)
                    : nextCommitted,
                viewportLines: msg.viewportLines,
                cursorX: msg.cursorX,
                cursorY: msg.cursorY,
                cursorVisible: msg.cursorVisible,
                bracketedPasteMode: msg.bracketedPasteMode,
                isAlternateScreen: msg.isAlternateScreen,
                cols: msg.cols,
                rows: msg.rows,
                exitCode: cur?.exitCode,
              },
            };
          });
          break;
        case 'viewportUpdate':
          setSessionBuffers((prev) => {
            const cur = prev[msg.sessionId];
            return {
              ...prev,
              [msg.sessionId]: {
                committedLines: cur ? cur.committedLines : [],
                viewportLines: msg.viewportLines,
                cursorX: msg.cursorX,
                cursorY: msg.cursorY,
                cursorVisible: msg.cursorVisible,
                bracketedPasteMode: msg.bracketedPasteMode,
                isAlternateScreen: msg.isAlternateScreen,
                cols: msg.cols,
                rows: msg.rows,
                exitCode: cur?.exitCode,
              },
            };
          });
          break;
        case 'sessionExited':
          setSessionBuffers((prev) => {
            const cur = prev[msg.sessionId];
            if (!cur) return prev;
            return {
              ...prev,
              [msg.sessionId]: { ...cur, exitCode: msg.exitCode },
            };
          });
          break;
        case 'sessionTitleChanged':
          setSessions((prev) =>
            prev.map((s) =>
              s.sessionId === msg.sessionId ? { ...s, title: msg.title } : s
            )
          );
          break;
        case 'clearView':
          setSessionBuffers((prev) => {
            const cur = prev[msg.sessionId];
            if (!cur) return prev;
            return {
              ...prev,
              [msg.sessionId]: {
                ...cur,
                committedLines: [],
                viewportLines: [],
              },
            };
          });
          break;
        case 'cycleDirection':
          setDirectionMode((d) => cycleDirection(d));
          break;
        case 'toggleInputMode':
          setInputMode((m) => (m === 'direct' ? 'composer' : 'direct'));
          break;
        case 'explorerListing':
          setExplorerListing(msg.listing);
          break;
        case 'installedFonts':
          setInstalledFonts(msg.fonts);
          break;
        case 'runnersState':
          setRunnerStates(msg.runners);
          break;
        case 'runnerSnapshot':
          setRunnerBuffers((prev) => ({
            ...prev,
            [msg.runnerId]: {
              committedLines: msg.snapshot.committedLines,
              viewportLines: msg.snapshot.viewportLines,
              cursorX: msg.snapshot.cursorX,
              cursorY: msg.snapshot.cursorY,
              cursorVisible: msg.snapshot.cursorVisible,
              isAlternateScreen: msg.snapshot.isAlternateScreen,
            },
          }));
          break;
        case 'runnerCommittedAppend':
          setRunnerBuffers((prev) => {
            const cur = prev[msg.runnerId];
            const prevCommitted = cur ? cur.committedLines : [];
            const nextCommitted = [...prevCommitted, ...msg.lines];
            return {
              ...prev,
              [msg.runnerId]: {
                committedLines:
                  nextCommitted.length > 5000
                    ? nextCommitted.slice(nextCommitted.length - 5000)
                    : nextCommitted,
                viewportLines: msg.viewportLines,
                cursorX: msg.cursorX,
                cursorY: msg.cursorY,
                cursorVisible: msg.cursorVisible,
                isAlternateScreen: msg.isAlternateScreen,
              },
            };
          });
          break;
        case 'runnerViewportUpdate':
          setRunnerBuffers((prev) => {
            const cur = prev[msg.runnerId];
            return {
              ...prev,
              [msg.runnerId]: {
                committedLines: cur ? cur.committedLines : [],
                viewportLines: msg.viewportLines,
                cursorX: msg.cursorX,
                cursorY: msg.cursorY,
                cursorVisible: msg.cursorVisible,
                isAlternateScreen: msg.isAlternateScreen,
              },
            };
          });
          break;
        case 'runnerClearView':
          setRunnerBuffers((prev) => ({
            ...prev,
            [msg.runnerId]: {
              committedLines: [],
              viewportLines: [],
              cursorX: 0,
              cursorY: 0,
              cursorVisible: true,
              isAlternateScreen: false,
            },
          }));
          break;
        case 'openRunnerModal':
          setActiveRunnerModalId(msg.runnerId);
          break;
      }
    };

    const unsubscribe = transport.onMessage(onMessage);
    transport.postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  // Measure viewport and notify PTY resize (debounced to avoid scrollbar/TUI loops)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !activeSessionId) {
      return;
    }

    lastSentSizeRef.current = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;

    const sendResize = () => {
      if (document.hidden || el.clientWidth < 80 || el.clientHeight < 60) {
        return;
      }
      const width = Math.max(200, el.clientWidth - 28);
      const height = Math.max(120, el.clientHeight - 28);
      setViewportHeight(el.clientHeight || 600);
      const charWidth = Math.max(7, settings.fontSize * 0.6);
      const rowHeight = Math.max(
        14,
        Math.ceil(settings.fontSize * Math.max(1.15, settings.lineHeight))
      );
      const cols = Math.floor(width / charWidth);
      const rows = Math.floor(height / rowHeight);
      const prev = lastSentSizeRef.current;
      if (prev && prev.cols === cols && prev.rows === rows) {
        return;
      }
      if (activeSessionRef.current) {
        lastSentSizeRef.current = { cols, rows };
        transport.postMessage({
          type: 'resize',
          sessionId: activeSessionRef.current,
          cols,
          rows,
        });
      }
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
  }, [activeSessionId, settings.fontSize, settings.lineHeight]);

  // Auto-scroll to bottom on new output when pinned
  useEffect(() => {
    const el = viewportRef.current;
    if (el && isAutoScroll) {
      el.scrollTop = el.scrollHeight;
    }
  }, [
    isAutoScroll,
    activeBuffer?.committedLines.length,
    activeBuffer?.viewportLines,
  ]);

  const focusTerminalInput = useCallback(() => {
    if (effectiveInputMode === 'composer') {
      composerRef.current?.focus();
    } else {
      hiddenImeRef.current?.focus();
    }
  }, [effectiveInputMode]);

  // Focus appropriate input target when switching mode or session
  useEffect(() => {
    focusTerminalInput();
  }, [focusTerminalInput, activeSessionId]);

  const sendToPty = useCallback((data: string) => {
    if (!activeSessionRef.current || !data) {
      return;
    }
    transport.postMessage({
      type: 'input',
      sessionId: activeSessionRef.current,
      data,
    });
  }, []);

  // Re-focus terminal input when window regains focus (helps WebView2 on Windows)
  useEffect(() => {
    const onWinFocus = () => {
      if (
        !activeRunnerModalId &&
        !explorerListing &&
        !showSearch &&
        !showButtonsMenu &&
        !showStyleMenu &&
        !showProfileMenu
      ) {
        focusTerminalInput();
      }
    };
    window.addEventListener('focus', onWinFocus);
    return () => window.removeEventListener('focus', onWinFocus);
  }, [
    activeRunnerModalId,
    explorerListing,
    showSearch,
    showButtonsMenu,
    showStyleMenu,
    showProfileMenu,
    focusTerminalInput,
  ]);

  // Fallback keydown listener in Direct mode if focus sits on body, viewport, or a toolbar button
  useEffect(() => {
    if (
      effectiveInputMode !== 'direct' ||
      activeRunnerModalId ||
      explorerListing ||
      showSearch ||
      showButtonsMenu ||
      showStyleMenu ||
      showProfileMenu
    ) {
      return;
    }

    const onWinKeyDown = (e: KeyboardEvent) => {
      if (e.target === hiddenImeRef.current) {
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      if (active) {
        const tag = active.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          active.isContentEditable
        ) {
          return;
        }
        if (tag === 'BUTTON' && (e.key === 'Enter' || e.key === ' ' || e.key === 'Tab')) {
          return;
        }
      }

      if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowSearch(true);
        setTimeout(() => searchInputRef.current?.focus(), 10);
        return;
      }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setDirectionMode((d) => cycleDirection(d));
        return;
      }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setInputMode((m) => (m === 'direct' ? 'composer' : 'direct'));
        return;
      }

      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
        const sel = window.getSelection()?.toString() || '';
        if (sel.length > 0) {
          e.preventDefault();
          void navigator.clipboard?.writeText(sel);
          return;
        }
        e.preventDefault();
        hiddenImeRef.current?.focus();
        sendToPty('\x03');
        return;
      }

      if (
        (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'v') ||
        (e.shiftKey && e.key === 'Insert')
      ) {
        hiddenImeRef.current?.focus();
        return;
      }

      hiddenImeRef.current?.focus();
      const seq = mapKeyEventToPtySequence(e);
      if (seq !== null) {
        e.preventDefault();
        sendToPty(seq);
      }
    };

    window.addEventListener('keydown', onWinKeyDown);
    return () => window.removeEventListener('keydown', onWinKeyDown);
  }, [
    effectiveInputMode,
    activeRunnerModalId,
    explorerListing,
    showSearch,
    showButtonsMenu,
    showStyleMenu,
    showProfileMenu,
    sendToPty,
  ]);

  const handleOpenFile = useCallback(
    (filePath: string, lineNum?: number, col?: number) => {
      transport.postMessage({
        type: 'openFile',
        path: filePath,
        line: lineNum,
        column: col,
      });
    },
    []
  );

  const handleOpenExternal = useCallback((url: string) => {
    transport.postMessage({ type: 'openExternal', url });
  }, []);

  const allLines = useMemo(() => {
    if (!activeBuffer) {
      return [];
    }
    if (activeBuffer.isAlternateScreen) {
      return activeBuffer.viewportLines;
    }
    return [...activeBuffer.committedLines, ...activeBuffer.viewportLines];
  }, [activeBuffer]);

  const matchingLineIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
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
    matchingLineIndices.length > 0
      ? matchingLineIndices[
          ((activeMatchIdx % matchingLineIndices.length) +
            matchingLineIndices.length) %
            matchingLineIndices.length
        ]
      : -1;

  const estimatedRowHeight = Math.max(
    14,
    Math.ceil(settings.fontSize * Math.max(1.1, settings.lineHeight))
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
    // Match sits outside the virtualized slice: jump near it first so it mounts.
    const approxTop = Math.max(
      0,
      activeMatchLineIndex * estimatedRowHeight - viewportHeight / 2
    );
    setIsAutoScroll(false);
    el.scrollTop = approxTop;
    setScrollTop(approxTop);
  }, [activeMatchLineIndex, estimatedRowHeight, viewportHeight]);

  const handleViewportMouseUp = () => {
    if (effectiveInputMode !== 'direct') {
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      hiddenImeRef.current?.focus();
    }
  };

  const handleViewportScroll = () => {
    const el = viewportRef.current;
    if (!el) {
      return;
    }
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsAutoScroll(distFromBottom < 28);
    if (scrollRafRef.current === null) {
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        if (viewportRef.current) {
          setScrollTop(viewportRef.current.scrollTop);
        }
      });
    }
  };

  const handleDirectKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Global shortcuts inside terminal
    if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setShowSearch(true);
      setTimeout(() => searchInputRef.current?.focus(), 10);
      return;
    }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      setDirectionMode((d) => cycleDirection(d));
      return;
    }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      setInputMode((m) => (m === 'direct' ? 'composer' : 'direct'));
      return;
    }

    // Ctrl+C copies if text is selected; otherwise sends SIGINT (\x03)
    if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
      const sel = window.getSelection()?.toString() || '';
      if (sel.length > 0) {
        e.preventDefault();
        void navigator.clipboard?.writeText(sel);
        return;
      }
      e.preventDefault();
      sendToPty('\x03');
      return;
    }

    // Ctrl+Shift+C always copies selection
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'c') {
      const sel = window.getSelection()?.toString() || '';
      if (sel.length > 0) {
        e.preventDefault();
        void navigator.clipboard?.writeText(sel);
      }
      return;
    }

    // Let Ctrl+V / Shift+Insert paste trigger onPaste
    if (
      (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'v') ||
      (e.shiftKey && e.key === 'Insert')
    ) {
      return;
    }

    const seq = mapKeyEventToPtySequence(e.nativeEvent);
    if (seq !== null) {
      e.preventDefault();
      sendToPty(seq);
    }
  };

  const handleDirectInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    if (isComposingRef.current) {
      return;
    }
    const ta = e.currentTarget;
    if (ta.value) {
      sendToPty(ta.value);
      ta.value = '';
    }
  };

  const handleDirectPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text');
    if (!text) {
      return;
    }
    if (text.includes('\n')) {
      sendToPty(`\x1b[200~${text}\x1b[201~`);
    } else {
      sendToPty(text);
    }
  };

  const submitComposer = () => {
    if (!composerText) {
      sendToPty('\r');
      return;
    }
    const normalized = composerText.replace(/\r\n/g, '\n');
    if (normalized.includes('\n')) {
      sendToPty(`\x1b[200~${normalized}\x1b[201~\r`);
    } else {
      sendToPty(`${normalized}\r`);
    }
    setComposerHistory((prev) =>
      prev[0] === composerText ? prev : [composerText, ...prev.slice(0, 99)]
    );
    setHistoryCursor(-1);
    setComposerText('');
  };

  const handleComposerKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>
  ) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setShowSearch(true);
      setTimeout(() => searchInputRef.current?.focus(), 10);
      return;
    }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      setInputMode('direct');
      return;
    }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      setDirectionMode((d) => cycleDirection(d));
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitComposer();
      return;
    }
    if (e.altKey && e.key === 'ArrowUp') {
      e.preventDefault();
      const nextIdx = Math.min(composerHistory.length - 1, historyCursor + 1);
      if (nextIdx >= 0 && composerHistory[nextIdx] !== undefined) {
        setHistoryCursor(nextIdx);
        setComposerText(composerHistory[nextIdx]);
      }
      return;
    }
    if (e.altKey && e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = historyCursor - 1;
      if (nextIdx < 0) {
        setHistoryCursor(-1);
        setComposerText('');
      } else if (composerHistory[nextIdx] !== undefined) {
        setHistoryCursor(nextIdx);
        setComposerText(composerHistory[nextIdx]);
      }
    }
  };

  const updateSetting = useCallback(
    <K extends keyof TerminalSettings>(
      key: K,
      value: TerminalSettings[K]
    ) => {
      setSettings((prev) => ({ ...prev, [key]: value }));
      transport.postMessage({ type: 'updateSetting', key, value });
    },
    []
  );

  const handleShellKeyDownCapture = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        updateSetting('fontSize', Math.min(28, settings.fontSize + 1));
      } else if (e.key === '-') {
        e.preventDefault();
        updateSetting('fontSize', Math.max(10, settings.fontSize - 1));
      } else if (e.key === '0') {
        e.preventDefault();
        updateSetting('fontSize', 14);
      }
    }
  };

  const handleContextPaste = async () => {
    try {
      const text = await navigator.clipboard?.readText();
      if (!text) {
        return;
      }
      if (effectiveInputMode === 'composer') {
        setComposerText((prev) => prev + text);
        composerRef.current?.focus();
      } else if (text.includes('\n')) {
        sendToPty(`\x1b[200~${text}\x1b[201~`);
      } else {
        sendToPty(text);
      }
    } catch {
      // Clipboard read permission unavailable
    }
  };

  const activeSessionMeta = sessions.find(
    (s) => s.sessionId === activeSessionId
  );

  const insertDroppedPaths = useCallback(
    (paths: string[]) => {
      const formatted = formatDroppedPaths(paths);
      if (!formatted) {
        return;
      }

      if (activeRunnerModalId) {
        transport.postMessage({
          type: 'runnerInput',
          runnerId: activeRunnerModalId,
          data: formatted,
        });
        return;
      }

      if (effectiveInputMode === 'composer') {
        const ta = composerRef.current;
        if (ta) {
          const start = ta.selectionStart ?? ta.value.length;
          const end = ta.selectionEnd ?? ta.value.length;
          setComposerText((prev) => {
            const s = Math.min(start, prev.length);
            const e = Math.min(Math.max(end, s), prev.length);
            return prev.slice(0, s) + formatted + prev.slice(e);
          });
          const nextCaret = start + formatted.length;
          requestAnimationFrame(() => {
            composerRef.current?.focus();
            composerRef.current?.setSelectionRange(nextCaret, nextCaret);
          });
        } else {
          setComposerText((prev) => prev + formatted);
        }
        return;
      }

      sendToPty(formatted);
      hiddenImeRef.current?.focus();
    },
    [activeRunnerModalId, effectiveInputMode, sendToPty]
  );

  insertDroppedPathsRef.current = insertDroppedPaths;

  // Desktop window state + native file/folder drag-and-drop bridge
  useEffect(() => {
    if (transport.hostKind !== 'desktop') {
      return;
    }

    let cancelled = false;
    let unlistenResize: (() => void) | null = null;
    let unlistenDrop: (() => void) | null = null;

    const appWindow = getCurrentWindow();
    void appWindow
      .isMaximized()
      .then((max) => {
        if (!cancelled) {
          setIsWindowMaximized(max);
        }
      })
      .catch(() => {});

    void appWindow
      .onResized(() => {
        void appWindow
          .isMaximized()
          .then((max) => {
            if (!cancelled) {
              setIsWindowMaximized(max);
            }
          })
          .catch(() => {});
      })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlistenResize = fn;
        }
      })
      .catch(() => {});

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (cancelled) {
          return;
        }
        if (event.payload.type === 'enter' || event.payload.type === 'over') {
          setIsDragOver(true);
        } else if (event.payload.type === 'leave') {
          setIsDragOver(false);
        } else if (event.payload.type === 'drop') {
          setIsDragOver(false);
          insertDroppedPathsRef.current(event.payload.paths);
        }
      })
      .then((fn) => {
        if (cancelled) {
          void fn();
        } else {
          unlistenDrop = () => {
            void fn();
          };
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unlistenResize?.();
      unlistenDrop?.();
    };
  }, []);

  // Sync browser/WebView document title in desktop mode
  useEffect(() => {
    if (transport.hostKind !== 'desktop') {
      return;
    }
    const label = activeSessionMeta?.title;
    document.title = label ? `${label} — RTL Terminal` : 'RTL Terminal';
  }, [activeSessionMeta?.title]);

  // Close open toolbar/dock popovers on outside click or Escape
  useEffect(() => {
    if (!showProfileMenu && !showStyleMenu && !showButtonsMenu) {
      return;
    }
    const closeAll = () => {
      setShowProfileMenu(false);
      setShowStyleMenu(false);
      setShowButtonsMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeAll();
      }
    };
    window.addEventListener('click', closeAll);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', closeAll);
      window.removeEventListener('keydown', onKey);
    };
  }, [showProfileMenu, showStyleMenu, showButtonsMenu]);

  const committedCount = activeBuffer?.isAlternateScreen
    ? 0
    : activeBuffer?.committedLines.length ?? 0;

  return (
    <div
      className={`rtl-shell ${
        transport.hostKind === 'desktop' && isWindowMaximized
          ? 'rtl-shell-maximized'
          : ''
      }`}
      onKeyDownCapture={handleShellKeyDownCapture}
      onFocus={() => transport.postMessage({ type: 'setFocusContext', focused: true })}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          transport.postMessage({ type: 'setFocusContext', focused: false });
          setContextMenu(null);
        }
      }}
      onDragOver={(e) => {
        if (transport.hostKind !== 'vscode') {
          return;
        }
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (transport.hostKind !== 'vscode') {
          return;
        }
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => {
        if (transport.hostKind !== 'vscode') {
          return;
        }
        e.preventDefault();
        setIsDragOver(false);
        const dt = e.dataTransfer;
        const paths: string[] = [];
        if (dt.files && dt.files.length > 0) {
          for (let i = 0; i < dt.files.length; i++) {
            const f = dt.files[i] as File & { path?: string };
            if (f.path) {
              paths.push(f.path);
            }
          }
        }
        if (paths.length === 0) {
          const uriData =
            dt.getData('application/vnd.code.uri-list') ||
            dt.getData('text/uri-list');
          if (uriData) {
            paths.push(...extractPathsFromUriList(uriData));
          }
        }
        if (paths.length > 0) {
          insertDroppedPaths(paths);
        }
      }}
    >
      {/* Custom Frameless Titlebar (Desktop Mode) */}
      {transport.hostKind === 'desktop' && (
        <div className="rtl-titlebar">
          <div
            className="rtl-titlebar-drag"
            data-tauri-drag-region
            onMouseDown={(e) => {
              if (e.button === 0 && e.detail === 1) {
                void getCurrentWindow().startDragging().catch(() => {});
              }
            }}
            onDoubleClick={() => {
              void getCurrentWindow().toggleMaximize().catch(() => {});
            }}
          >
            <span className="rtl-titlebar-icon" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <rect
                  x="1.5"
                  y="2.5"
                  width="13"
                  height="11"
                  rx="2.2"
                  stroke="currentColor"
                  strokeWidth="1.4"
                />
                <path
                  d="M11 6.2L8.4 8.2L11 10.2M5 10.2H7.6"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="rtl-titlebar-brand">RTL Terminal</span>
            {activeSessionMeta?.title && (
              <>
                <span className="rtl-titlebar-sep">—</span>
                <span className="rtl-titlebar-sub">
                  {activeSessionMeta.title}
                </span>
              </>
            )}
          </div>
          <div className="rtl-titlebar-controls">
            <button
              type="button"
              className="rtl-win-btn"
              title="Minimize"
              aria-label="Minimize"
              onClick={() => {
                void getCurrentWindow().minimize().catch(() => {});
              }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10">
                <path d="M1 5h8" stroke="currentColor" strokeWidth="1.1" />
              </svg>
            </button>
            <button
              type="button"
              className="rtl-win-btn"
              title={isWindowMaximized ? 'Restore' : 'Maximize'}
              aria-label={isWindowMaximized ? 'Restore' : 'Maximize'}
              onClick={() => {
                void getCurrentWindow().toggleMaximize().catch(() => {});
              }}
            >
              {isWindowMaximized ? (
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <rect
                    x="1.5"
                    y="3"
                    width="5.5"
                    height="5.5"
                    stroke="currentColor"
                    strokeWidth="1.1"
                  />
                  <path
                    d="M3.2 3V1.5H8.5V6.8H7"
                    stroke="currentColor"
                    strokeWidth="1.1"
                  />
                </svg>
              ) : (
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <rect
                    x="1.5"
                    y="1.5"
                    width="7"
                    height="7"
                    stroke="currentColor"
                    strokeWidth="1.1"
                  />
                </svg>
              )}
            </button>
            <button
              type="button"
              className="rtl-win-btn rtl-win-btn-close"
              title="Close"
              aria-label="Close"
              onClick={() => {
                void getCurrentWindow().close().catch(() => {});
              }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10">
                <path
                  d="M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Top Toolbar */}
      <div className="rtl-toolbar">
        <div className="rtl-tabs-area">
          <div className="rtl-tabs">
            {sessions.map((s) => (
              <div
                key={s.sessionId}
                title={s.title || s.shellLabel}
                className={`rtl-tab ${
                  s.sessionId === activeSessionId ? 'rtl-tab-active' : ''
                }`}
                onClick={() => {
                  transport.postMessage({
                    type: 'switchSession',
                    sessionId: s.sessionId,
                  });
                  focusTerminalInput();
                }}
              >
                <span className="rtl-tab-label">
                  {s.title || s.shellLabel}
                  {s.exited ? ' (exited)' : ''}
                </span>
                {sessions.length > 1 && (
                  <span
                    className="rtl-tab-close"
                    title="Close session"
                    onClick={(e) => {
                      e.stopPropagation();
                      transport.postMessage({
                        type: 'closeSession',
                        sessionId: s.sessionId,
                      });
                    }}
                  >
                    ×
                  </span>
                )}
              </div>
            ))}
          </div>

          <div className="rtl-dropdown-wrap rtl-shell-dropdown">
            <button
              type="button"
              className={`rtl-icon-btn ${
                showProfileMenu ? 'rtl-icon-btn-active' : ''
              }`}
              title="Launch New Shell Session"
              onClick={(e) => {
                e.stopPropagation();
                setShowProfileMenu((v) => !v);
                setShowStyleMenu(false);
                setShowButtonsMenu(false);
              }}
            >
              + Shell
            </button>
            {showProfileMenu && (
              <div
                className="rtl-popover rtl-popover-left rtl-shell-popover"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="rtl-popover-header">Launch Shell</div>
                {profiles.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="rtl-menu-item"
                    disabled={!p.available}
                    onClick={() => {
                      setShowProfileMenu(false);
                      transport.postMessage({
                        type: 'createSession',
                        profileId: p.id,
                      });
                      focusTerminalInput();
                    }}
                  >
                    <span>{p.label}</span>
                    <span className="rtl-shell-badge">
                      {p.available ? 'Launch' : 'Missing'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="rtl-controls">
          {/* Direction mode selector */}
          <div className="rtl-pill-group" title="Text Direction (Ctrl+Shift+D)">
            {(['auto', 'rtl', 'ltr'] as DirectionMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`rtl-pill ${
                  directionMode === mode ? 'rtl-pill-active' : ''
                }`}
                onClick={() => {
                  setDirectionMode(mode);
                  focusTerminalInput();
                }}
              >
                {mode.toUpperCase()}
              </button>
            ))}
          </div>

          {/* Input mode toggle */}
          <button
            type="button"
            className={`rtl-icon-btn ${
              effectiveInputMode === 'composer' ? 'rtl-icon-btn-active' : ''
            }`}
            title="Toggle Input Mode: Direct PTY vs RTL Composer (Ctrl+Shift+I)"
            onClick={() =>
              setInputMode((m) => (m === 'direct' ? 'composer' : 'direct'))
            }
          >
            {effectiveInputMode === 'composer' ? 'Composer' : 'Direct PTY'}
          </button>

          {/* BiDi token isolation toggle */}
          <button
            type="button"
            className={`rtl-icon-btn ${
              settings.bidiIsolateTokens ? 'rtl-icon-btn-active' : ''
            }`}
            title="Isolate paths, filenames, and code inside RTL text"
            onClick={() => {
              updateSetting('bidiIsolateTokens', !settings.bidiIsolateTokens);
              focusTerminalInput();
            }}
          >
            BiDi
          </button>

          {/* Font & Spacing Popover */}
          <div className="rtl-dropdown-wrap">
            <button
              type="button"
              className={`rtl-icon-btn ${
                showStyleMenu ? 'rtl-icon-btn-active' : ''
              }`}
              title="Font & Typography Settings"
              onClick={(e) => {
                e.stopPropagation();
                setShowStyleMenu((v) => !v);
                setShowProfileMenu(false);
                setShowButtonsMenu(false);
              }}
            >
              Aa
            </button>
            {showStyleMenu && (() => {
              const selectedPersian =
                extractPrimaryFontName(settings.persianFontFamily) || 'Vazir';
              const selectedMono = extractPrimaryFontName(
                settings.monoFontFamily
              );
              const installedSet = new Set(installedFonts);
              const recommendedInstalled = RECOMMENDED_CODE_FONTS.filter((f) =>
                installedSet.has(f)
              );

              return (
                <div
                  className="rtl-popover"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="rtl-setting-row">
                    <label>
                      <span>Persian Font</span>
                    </label>
                    <select
                      className="rtl-select"
                      value={selectedPersian}
                      onChange={(e) =>
                        updateSetting(
                          'persianFontFamily',
                          buildFontStack(e.target.value, 'persian')
                        )
                      }
                    >
                      <option value="Vazir">Vazir (Default)</option>
                      {selectedPersian !== 'Vazir' &&
                        !installedSet.has(selectedPersian) && (
                          <option value={selectedPersian}>{selectedPersian}</option>
                        )}
                      {installedFonts
                        .filter((f) => f !== 'Vazir')
                        .map((font) => (
                          <option key={font} value={font}>
                            {font}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="rtl-setting-row">
                    <label>
                      <span>English / Code Font</span>
                    </label>
                    <select
                      className="rtl-select"
                      value={selectedMono}
                      onChange={(e) =>
                        updateSetting(
                          'monoFontFamily',
                          buildFontStack(e.target.value, 'mono')
                        )
                      }
                    >
                      <option value="">Default Monospace</option>
                      {selectedMono && !installedSet.has(selectedMono) && (
                        <option value={selectedMono}>{selectedMono}</option>
                      )}
                      {recommendedInstalled.length > 0 && (
                        <optgroup label="Recommended Code Fonts">
                          {recommendedInstalled.map((font) => (
                            <option key={`rec-${font}`} value={font}>
                              {font}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="All Installed Fonts">
                        {installedFonts.map((font) => (
                          <option key={`all-${font}`} value={font}>
                            {font}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </div>
                  <div className="rtl-setting-row">
                    <label>
                      <span>Font Size</span>
                      <span>{settings.fontSize}px</span>
                    </label>
                    <input
                      type="range"
                      min={11}
                      max={24}
                      step={1}
                      value={settings.fontSize}
                      onChange={(e) =>
                        updateSetting('fontSize', Number(e.target.value))
                      }
                    />
                  </div>
                  <div className="rtl-setting-row">
                    <label>
                      <span>Line Height</span>
                      <span>{settings.lineHeight.toFixed(2)}</span>
                    </label>
                    <input
                      type="range"
                      min={1.0}
                      max={2.0}
                      step={0.05}
                      value={settings.lineHeight}
                      onChange={(e) =>
                        updateSetting('lineHeight', Number(e.target.value))
                      }
                    />
                  </div>
                </div>
              );
            })()}
          </div>

          <button
            type="button"
            className={`rtl-icon-btn ${showSearch ? 'rtl-icon-btn-active' : ''}`}
            title="Search (Ctrl+F)"
            onClick={() => {
              setShowSearch((v) => !v);
              setTimeout(() => searchInputRef.current?.focus(), 10);
            }}
          >
            Find
          </button>

          <button
            type="button"
            className={`rtl-icon-btn ${explorerListing ? 'rtl-icon-btn-active' : ''}`}
            title="Browse Folder & Files"
            onClick={() => transport.postMessage({ type: 'browseDirectory' })}
          >
            Folder
          </button>

          <button
            type="button"
            className="rtl-icon-btn"
            title="Clear Terminal"
            onClick={() => {
              if (activeSessionId) {
                transport.postMessage({ type: 'clear', sessionId: activeSessionId });
              }
              focusTerminalInput();
            }}
          >
            Clear
          </button>

          <button
            type="button"
            className="rtl-icon-btn"
            title={
              transport.hostKind === 'desktop'
                ? 'Open New Shell Tab'
                : 'Open New Terminal Tab in Main Area'
            }
            onClick={() =>
              transport.postMessage(
                transport.hostKind === 'desktop'
                  ? { type: 'createSession' }
                  : { type: 'openInEditor' }
              )
            }
          >
            + Tab
          </button>
        </div>
      </div>

      {/* Main Body: Terminal Column + Narrow Scrollable Right Command Panel */}
      <div className="rtl-main-body">
        <div className="rtl-terminal-column">
          {/* Search Bar */}
      {showSearch && (
        <div className="rtl-search-bar">
          <input
            ref={searchInputRef}
            className="rtl-search-input"
            dir="auto"
            placeholder="Search Persian or English text..."
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setActiveMatchIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setShowSearch(false);
                setSearchQuery('');
              } else if (e.key === 'Enter') {
                setActiveMatchIdx((i) => (e.shiftKey ? i - 1 : i + 1));
              }
            }}
          />
          <span className="rtl-search-count">
            {matchingLineIndices.length === 0
              ? '0 matches'
              : `${
                  (((activeMatchIdx % matchingLineIndices.length) +
                    matchingLineIndices.length) %
                    matchingLineIndices.length) +
                  1
                } / ${matchingLineIndices.length}`}
          </span>
          <button
            type="button"
            className="rtl-icon-btn"
            onClick={() => setActiveMatchIdx((i) => i - 1)}
          >
            Prev
          </button>
          <button
            type="button"
            className="rtl-icon-btn"
            onClick={() => setActiveMatchIdx((i) => i + 1)}
          >
            Next
          </button>
          <button
            type="button"
            className="rtl-icon-btn"
            onClick={() => {
              setShowSearch(false);
              setSearchQuery('');
            }}
          >
            Close
          </button>
        </div>
      )}

      {/* Terminal Output Viewport */}
      <div
        className="rtl-viewport-wrap"
        onClick={() => {
          setShowProfileMenu(false);
          setShowStyleMenu(false);
          setShowButtonsMenu(false);
        }}
      >
        <div
          ref={viewportRef}
          className="rtl-viewport"
          onMouseUp={handleViewportMouseUp}
          onScroll={handleViewportScroll}
          onContextMenu={(e) => {
            e.preventDefault();
            const selection = window.getSelection()?.toString() || '';
            const menuWidth = 200;
            const menuHeight = 250;
            const x = Math.min(e.clientX, window.innerWidth - menuWidth);
            const y = Math.min(e.clientY, window.innerHeight - menuHeight);
            setContextMenu({ x: Math.max(4, x), y: Math.max(4, y), selection });
          }}
        >
          {virtualRange.topSpacerPx > 0 && (
            <div style={{ height: virtualRange.topSpacerPx }} aria-hidden="true" />
          )}

          {visibleSlice.map((line, sliceOffset) => {
            const idx = virtualRange.startIdx + sliceOffset;
            const isViewportLine = idx >= committedCount;
            const viewportOffset = idx - committedCount;
            const isCursorLine =
              isViewportLine &&
              activeBuffer !== undefined &&
              activeBuffer.cursorVisible &&
              viewportOffset === activeBuffer.cursorY &&
              activeBuffer.exitCode === undefined;

            return (
              <div
                key={isViewportLine ? `v-${viewportOffset}` : `c-${line.id}`}
                data-line-idx={idx}
              >
                <TerminalLineView
                  line={line}
                  directionMode={directionMode}
                  bidiIsolateTokens={settings.bidiIsolateTokens}
                  isAlternateScreen={Boolean(activeBuffer?.isAlternateScreen)}
                  isCursorLine={isCursorLine}
                  cursorX={isCursorLine ? activeBuffer?.cursorX : undefined}
                  searchQuery={searchQuery.trim() || undefined}
                  isActiveSearchMatch={idx === activeMatchLineIndex}
                  onOpenFile={handleOpenFile}
                  onOpenExternal={handleOpenExternal}
                />
              </div>
            );
          })}

          {virtualRange.bottomSpacerPx > 0 && (
            <div style={{ height: virtualRange.bottomSpacerPx }} aria-hidden="true" />
          )}

          {activeBuffer?.exitCode !== undefined && (
            <div className="rtl-exit-banner">
              <span>Session exited with code {activeBuffer.exitCode}.</span>
              {activeSessionId && (
                <button
                  type="button"
                  className="rtl-restart-btn"
                  onClick={() =>
                    transport.postMessage({
                      type: 'restartSession',
                      sessionId: activeSessionId,
                    })
                  }
                >
                  Restart Shell
                </button>
              )}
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
                viewportRef.current.scrollTop = viewportRef.current.scrollHeight;
              }
            }}
          >
            Jump to Bottom
          </button>
        )}

        {/* Hidden IME-friendly textarea for Direct PTY input */}
        {effectiveInputMode === 'direct' && (
          <textarea
            ref={hiddenImeRef}
            className="rtl-hidden-ime"
            aria-label="Terminal Direct Input"
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            onKeyDown={handleDirectKeyDown}
            onInput={handleDirectInput}
            onPaste={handleDirectPaste}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={(e) => {
              isComposingRef.current = false;
              const ta = e.currentTarget;
              if (ta.value) {
                sendToPty(ta.value);
                ta.value = '';
              }
            }}
          />
        )}
      </div>

      {/* Optional RTL/LTR Composer Bar */}
      {effectiveInputMode === 'composer' && (
        <div className="rtl-composer">
          <div className="rtl-composer-header">
            <span>
              RTL/LTR Composer (Enter: Send • Shift+Enter: Newline • Alt+↑/↓: History)
            </span>
            <div className="rtl-pill-group">
              {(['auto', 'rtl', 'ltr'] as DirectionMode[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`rtl-pill ${
                    composerDir === d ? 'rtl-pill-active' : ''
                  }`}
                  onClick={() => setComposerDir(d)}
                >
                  {d.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <div className="rtl-composer-row">
            <textarea
              ref={composerRef}
              className="rtl-composer-input"
              dir={composerDir}
              placeholder="Write Persian or English command/prompt here..."
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              onKeyDown={handleComposerKeyDown}
            />
            <div className="rtl-composer-actions">
              <button
                type="button"
                className="rtl-send-btn"
                onClick={submitComposer}
              >
                Send ↵
              </button>
              <button
                type="button"
                className="rtl-icon-btn"
                title="Send Ctrl+C Interrupt"
                onClick={() => sendToPty('\x03')}
              >
                Ctrl+C
              </button>
            </div>
          </div>
        </div>
      )}
        </div>

        {/* Narrow Right Panel for Custom Command Buttons */}
        <aside className="rtl-cmd-dock" aria-label="Custom Command Buttons">
          <div className="rtl-cmd-dock-header">
            <button
              type="button"
              className={`rtl-cmd-add-top ${showButtonsMenu ? 'rtl-icon-btn-active' : ''}`}
              title="Add or manage custom command buttons"
              onClick={(e) => {
                e.stopPropagation();
                setShowButtonsMenu((v) => !v);
                setShowProfileMenu(false);
                setShowStyleMenu(false);
              }}
            >
              + Add CMD
            </button>
            {showButtonsMenu && (
              <div
                className="rtl-popover rtl-buttons-popover"
                onClick={(e) => e.stopPropagation()}
              >
                {settings.customButtons.length > 0 && (
                  <div className="rtl-btn-list">
                    {settings.customButtons.map((btn, idx) => {
                      const bg = sanitizeColor(btn.color);
                      const cmdLines = btn.command.split(/\r?\n/);
                      const cmdPreview =
                        cmdLines.length > 1
                          ? `${cmdLines[0]} (+${cmdLines.length - 1} lines)`
                          : btn.command;
                      return (
                        <div
                          key={`${btn.label}-${idx}`}
                          className={`rtl-btn-list-item ${
                            editingBtnIdx === idx ? 'rtl-btn-list-item-editing' : ''
                          }`}
                        >
                          <span
                            className="rtl-btn-swatch"
                            style={{ backgroundColor: bg }}
                          />
                          <div className="rtl-btn-meta">
                            <span className="rtl-btn-name" dir="auto">
                              {btn.mode === 'runner' ? '▶ ' : ''}
                              {btn.label}
                            </span>
                            <span className="rtl-btn-cmd">{cmdPreview}</span>
                          </div>
                          <div className="rtl-btn-item-actions">
                            <button
                              type="button"
                              className="rtl-icon-btn"
                              title="Edit button"
                              onClick={() => {
                                setEditingBtnIdx(idx);
                                setNewBtnLabel(btn.label);
                                setNewBtnCommand(btn.command);
                                setNewBtnColor(sanitizeColor(btn.color));
                                setNewBtnSubmit(btn.submit !== false);
                                setNewBtnMode(
                                  btn.mode === 'runner' ? 'runner' : 'send'
                                );
                                setNewBtnCwd(btn.cwd || '');
                              }}
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              className="rtl-icon-btn"
                              title="Remove button"
                              onClick={() => {
                                const next = settings.customButtons.filter(
                                  (_, i) => i !== idx
                                );
                                updateSetting('customButtons', next);
                                if (editingBtnIdx === idx) {
                                  setEditingBtnIdx(null);
                                  setNewBtnLabel('');
                                  setNewBtnCommand('');
                                  setNewBtnColor(DEFAULT_BUTTON_COLOR);
                                  setNewBtnSubmit(true);
                                  setNewBtnMode('send');
                                  setNewBtnCwd('');
                                } else if (
                                  editingBtnIdx !== null &&
                                  editingBtnIdx > idx
                                ) {
                                  setEditingBtnIdx(editingBtnIdx - 1);
                                }
                              }}
                            >
                              ×
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <form
                  className="rtl-btn-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const label = newBtnLabel.trim();
                    const command = newBtnCommand.trim();
                    if (!label || !command) {
                      return;
                    }
                    const existingId =
                      editingBtnIdx !== null
                        ? settings.customButtons[editingBtnIdx]?.id
                        : undefined;
                    const generatedId =
                      existingId ||
                      (newBtnMode === 'runner'
                        ? `runner-${Date.now()}`
                        : undefined);
                    const nextBtn: CustomCommandButton = {
                      ...(generatedId ? { id: generatedId } : {}),
                      label,
                      command,
                      color: sanitizeColor(newBtnColor),
                      submit: newBtnSubmit,
                      mode: newBtnMode,
                      ...(newBtnMode === 'runner' && newBtnCwd.trim()
                        ? { cwd: newBtnCwd.trim() }
                        : {}),
                    };
                    if (
                      editingBtnIdx !== null &&
                      editingBtnIdx >= 0 &&
                      editingBtnIdx < settings.customButtons.length
                    ) {
                      const next = settings.customButtons.map((item, i) =>
                        i === editingBtnIdx ? nextBtn : item
                      );
                      updateSetting('customButtons', next);
                      setEditingBtnIdx(null);
                    } else {
                      updateSetting('customButtons', [
                        ...settings.customButtons,
                        nextBtn,
                      ]);
                    }
                    setNewBtnLabel('');
                    setNewBtnCommand('');
                    setNewBtnColor(DEFAULT_BUTTON_COLOR);
                    setNewBtnSubmit(true);
                    setNewBtnMode('send');
                    setNewBtnCwd('');
                  }}
                >
                  <div className="rtl-setting-row">
                    <label>
                      <span>
                        {editingBtnIdx !== null
                          ? 'Edit Custom Button'
                          : 'Add Custom Button'}
                      </span>
                    </label>
                    <div className="rtl-pill-group">
                      <button
                        type="button"
                        className={`rtl-pill ${
                          newBtnMode === 'send' ? 'rtl-pill-active' : ''
                        }`}
                        style={{ flex: 1 }}
                        onClick={() => setNewBtnMode('send')}
                      >
                        Send CMD
                      </button>
                      <button
                        type="button"
                        className={`rtl-pill ${
                          newBtnMode === 'runner' ? 'rtl-pill-active' : ''
                        }`}
                        style={{ flex: 1 }}
                        onClick={() => setNewBtnMode('runner')}
                      >
                        Runner (Popup)
                      </button>
                    </div>
                    <input
                      className="rtl-text-input"
                      dir="auto"
                      placeholder="Button name (e.g. Dev Server / اجرا)"
                      value={newBtnLabel}
                      onChange={(e) => setNewBtnLabel(e.target.value)}
                    />
                  </div>
                  <div className="rtl-setting-row">
                    <textarea
                      rows={3}
                      className="rtl-text-input rtl-cmd-textarea"
                      dir="ltr"
                      placeholder="Command (supports multiple lines)"
                      value={newBtnCommand}
                      onChange={(e) => setNewBtnCommand(e.target.value)}
                    />
                  </div>
                  <div className="rtl-color-row">
                    <input
                      type="color"
                      className="rtl-color-picker"
                      title="Pick custom color"
                      value={sanitizeColor(newBtnColor)}
                      onChange={(e) => setNewBtnColor(e.target.value)}
                    />
                    {BUTTON_COLOR_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`rtl-color-chip ${
                          sanitizeColor(newBtnColor) === preset
                            ? 'rtl-color-chip-active'
                            : ''
                        }`}
                        style={{ backgroundColor: preset }}
                        title={preset}
                        onClick={() => setNewBtnColor(preset)}
                      />
                    ))}
                  </div>
                  {newBtnMode === 'runner' ? (
                    <div className="rtl-setting-row">
                      <input
                        className="rtl-text-input"
                        dir="ltr"
                        placeholder="Optional working folder (defaults to workspace)"
                        value={newBtnCwd}
                        onChange={(e) => setNewBtnCwd(e.target.value)}
                      />
                    </div>
                  ) : (
                    <label className="rtl-checkbox-row">
                      <input
                        type="checkbox"
                        checked={newBtnSubmit}
                        onChange={(e) => setNewBtnSubmit(e.target.checked)}
                      />
                      <span>Press Enter automatically</span>
                    </label>
                  )}
                  <div className="rtl-form-actions">
                    <button
                      type="submit"
                      className="rtl-send-btn"
                      style={{ flex: 1 }}
                      disabled={!newBtnLabel.trim() || !newBtnCommand.trim()}
                    >
                      {editingBtnIdx !== null ? 'Save Changes' : 'Add Button'}
                    </button>
                    {editingBtnIdx !== null && (
                      <button
                        type="button"
                        className="rtl-icon-btn"
                        onClick={() => {
                          setEditingBtnIdx(null);
                          setNewBtnLabel('');
                          setNewBtnCommand('');
                          setNewBtnColor(DEFAULT_BUTTON_COLOR);
                          setNewBtnSubmit(true);
                          setNewBtnMode('send');
                          setNewBtnCwd('');
                        }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              </div>
            )}
          </div>

          <div className="rtl-cmd-dock-list">
            {settings.customButtons.length === 0 ? (
              <div className="rtl-cmd-empty">No commands</div>
            ) : (
              (() => {
                const indexed = settings.customButtons.map((btn, idx) => ({
                  btn,
                  idx,
                  id: getButtonId(btn, idx),
                }));
                const sendButtons = indexed.filter(
                  (item) => item.btn.mode !== 'runner'
                );
                const runnerButtons = indexed.filter(
                  (item) => item.btn.mode === 'runner'
                );

                return (
                  <>
                    {sendButtons.map(({ btn, id }) => {
                      const bg = sanitizeColor(btn.color);
                      const fg = getContrastTextColor(bg);
                      return (
                        <button
                          key={id}
                          type="button"
                          className="rtl-cmd-btn"
                          dir="auto"
                          style={{ backgroundColor: bg, color: fg }}
                          title={`Run: ${btn.command}${btn.submit !== false ? ' ↵' : ''}`}
                          onClick={() => {
                            sendToPty(
                              formatButtonCommand(
                                btn,
                                activeBuffer?.bracketedPasteMode ?? false
                              )
                            );
                            if (effectiveInputMode === 'direct') {
                              hiddenImeRef.current?.focus();
                            }
                          }}
                        >
                          {btn.label}
                        </button>
                      );
                    })}

                    {runnerButtons.length > 0 && (
                      <>
                        <div className="rtl-dock-section-label">Runners</div>
                        {runnerButtons.map(({ btn, id }) => {
                          const bg = sanitizeColor(btn.color);
                          const state = runnerStates[id];
                          const status = state?.status ?? 'idle';
                          const isRunning =
                            status === 'running' || status === 'stopping';
                          const crashed =
                            status === 'exited' &&
                            state?.exitCode !== undefined &&
                            state.exitCode !== 0;
                          const succeeded =
                            status === 'exited' && state?.exitCode === 0;
                          const indicator = isRunning
                            ? '●'
                            : crashed
                              ? '!'
                              : succeeded
                                ? '✓'
                                : '▶';

                          return (
                            <button
                              key={id}
                              type="button"
                              className={`rtl-runner-btn ${
                                isRunning
                                  ? 'rtl-runner-btn-running'
                                  : crashed
                                    ? 'rtl-runner-btn-idle rtl-runner-btn-error'
                                    : 'rtl-runner-btn-idle'
                              }`}
                              dir="auto"
                              style={
                                isRunning
                                  ? ({
                                      backgroundColor: bg,
                                      color: getContrastTextColor(bg),
                                      '--runner-color': bg,
                                    } as React.CSSProperties)
                                  : {
                                      borderLeftColor: crashed ? '#ef4444' : bg,
                                    }
                              }
                              title={`${
                                isRunning ? 'Open running terminal' : 'Start runner'
                              }: ${btn.command}`}
                              onClick={() => {
                                transport.postMessage({
                                  type: 'runnerStart',
                                  button: { ...btn, id },
                                });
                              }}
                            >
                              <span className="rtl-runner-dot">{indicator}</span>
                              <span className="rtl-runner-label">
                                {btn.label}
                              </span>
                            </button>
                          );
                        })}
                      </>
                    )}
                  </>
                );
              })()
            )}
          </div>
        </aside>
      </div>

      {/* Right-click Context Menu */}
      {contextMenu && (
        <div
          className="rtl-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="rtl-context-item"
            disabled={!contextMenu.selection}
            onClick={() => {
              if (contextMenu.selection) {
                void navigator.clipboard?.writeText(contextMenu.selection);
              }
              setContextMenu(null);
            }}
          >
            <span>Copy</span>
            <span className="rtl-context-shortcut">Ctrl+C</span>
          </button>
          <button
            type="button"
            className="rtl-context-item"
            onClick={() => {
              setContextMenu(null);
              void handleContextPaste();
            }}
          >
            <span>Paste</span>
            <span className="rtl-context-shortcut">Ctrl+V</span>
          </button>
          <button
            type="button"
            className="rtl-context-item"
            disabled={!contextMenu.selection}
            onClick={() => {
              setSearchQuery(contextMenu.selection);
              setShowSearch(true);
              setActiveMatchIdx(0);
              setContextMenu(null);
              setTimeout(() => searchInputRef.current?.focus(), 10);
            }}
          >
            <span>Find Selected</span>
            <span className="rtl-context-shortcut">Ctrl+F</span>
          </button>
          <div className="rtl-context-sep" />
          <button
            type="button"
            className="rtl-context-item"
            onClick={() => {
              setDirectionMode((d) => cycleDirection(d));
              setContextMenu(null);
            }}
          >
            <span>Cycle Direction ({directionMode.toUpperCase()})</span>
            <span className="rtl-context-shortcut">Ctrl+Shift+D</span>
          </button>
          <button
            type="button"
            className="rtl-context-item"
            onClick={() => {
              setInputMode((m) => (m === 'direct' ? 'composer' : 'direct'));
              setContextMenu(null);
            }}
          >
            <span>
              Switch to {effectiveInputMode === 'direct' ? 'Composer' : 'Direct PTY'}
            </span>
            <span className="rtl-context-shortcut">Ctrl+Shift+I</span>
          </button>
          <div className="rtl-context-sep" />
          <button
            type="button"
            className="rtl-context-item"
            onClick={() => {
              if (activeSessionId) {
                transport.postMessage({ type: 'clear', sessionId: activeSessionId });
              }
              setContextMenu(null);
            }}
          >
            <span>Clear Terminal</span>
          </button>
          {activeSessionId && (
            <button
              type="button"
              className="rtl-context-item"
              onClick={() => {
                transport.postMessage({
                  type: 'restartSession',
                  sessionId: activeSessionId,
                });
                setContextMenu(null);
              }}
            >
              <span>Restart Shell</span>
            </button>
          )}
        </div>
      )}

      {/* In-Terminal Folder & File Explorer Popup */}
      {explorerListing && (
        <ExplorerModal
          listing={explorerListing}
          onNavigate={(dirPath) =>
            transport.postMessage({ type: 'browseDirectory', path: dirPath })
          }
          onOpenFile={(filePath) =>
            transport.postMessage({ type: 'openFile', path: filePath })
          }
          onCdHere={(dirPath) => {
            if (activeSessionId) {
              transport.postMessage({
                type: 'cdToDirectory',
                sessionId: activeSessionId,
                path: dirPath,
              });
            }
            setExplorerListing(null);
            if (effectiveInputMode === 'direct') {
              hiddenImeRef.current?.focus();
            } else {
              composerRef.current?.focus();
            }
          }}
          onNewTabHere={(dirPath) => {
            transport.postMessage({ type: 'openTerminalInDir', path: dirPath });
            setExplorerListing(null);
          }}
          onInsertPath={(fullPath) => {
            const quoted = `"${fullPath}"`;
            if (effectiveInputMode === 'composer') {
              setComposerText((prev) =>
                prev && !/\s$/.test(prev) ? `${prev} ${quoted}` : `${prev}${quoted}`
              );
              setExplorerListing(null);
              setTimeout(() => composerRef.current?.focus(), 10);
            } else {
              sendToPty(quoted);
              setExplorerListing(null);
              setTimeout(() => hiddenImeRef.current?.focus(), 10);
            }
          }}
          onRevealInOs={(fullPath) =>
            transport.postMessage({ type: 'revealInOs', path: fullPath })
          }
          onClose={() => {
            setExplorerListing(null);
            if (effectiveInputMode === 'direct') {
              hiddenImeRef.current?.focus();
            } else {
              composerRef.current?.focus();
            }
          }}
        />
      )}

      {/* Runner Terminal Popup */}
      {activeRunnerModalId && (() => {
        const idx = settings.customButtons.findIndex(
          (b, i) => getButtonId(b, i) === activeRunnerModalId
        );
        const rawBtn = idx >= 0 ? settings.customButtons[idx] : undefined;
        const summary = runnerStates[activeRunnerModalId];
        const modalButton: CustomCommandButton | undefined = rawBtn
          ? { ...rawBtn, id: activeRunnerModalId }
          : summary
            ? {
                id: summary.runnerId,
                label: summary.label,
                command: summary.command,
                color: summary.color,
                mode: 'runner',
                cwd: summary.cwd,
              }
            : undefined;

        if (!modalButton) {
          return null;
        }

        return (
          <RunnerModal
            button={modalButton}
            runner={summary}
            buffer={runnerBuffers[activeRunnerModalId]}
            directionMode={directionMode}
            bidiIsolateTokens={settings.bidiIsolateTokens}
            onStart={() =>
              transport.postMessage({ type: 'runnerStart', button: modalButton })
            }
            onStop={(force) =>
              transport.postMessage({
                type: 'runnerStop',
                runnerId: activeRunnerModalId,
                force,
              })
            }
            onRestart={() =>
              transport.postMessage({ type: 'runnerRestart', button: modalButton })
            }
            onClear={() =>
              transport.postMessage({
                type: 'runnerClear',
                runnerId: activeRunnerModalId,
              })
            }
            onSendInput={(data) =>
              transport.postMessage({
                type: 'runnerInput',
                runnerId: activeRunnerModalId,
                data,
              })
            }
            onOpenFile={handleOpenFile}
            onOpenExternal={handleOpenExternal}
            onClose={() => {
              setActiveRunnerModalId(null);
              if (effectiveInputMode === 'direct') {
                hiddenImeRef.current?.focus();
              } else {
                composerRef.current?.focus();
              }
            }}
          />
        );
      })()}

      {/* Compact Status Footer Strip */}
      <div className="rtl-status-bar">
        <div className="rtl-status-group">
          <span>
            {activeSessionMeta?.title || activeSessionMeta?.shellLabel || 'Shell'}
          </span>
          {activeBuffer && (
            <span>
              {activeBuffer.cols}×{activeBuffer.rows}
            </span>
          )}
          <span>UTF-8</span>
        </div>
        <div className="rtl-status-group">
          <span>Dir: {directionMode.toUpperCase()}</span>
          <span>
            Input: {effectiveInputMode === 'composer' ? 'Composer' : 'Direct'}
          </span>
          <span>{allLines.length} lines</span>
        </div>
      </div>

      {isDragOver && (
        <div className="rtl-drop-overlay" aria-hidden="true">
          <div className="rtl-drop-badge">
            Drop file or folder to insert quoted path
          </div>
        </div>
      )}
    </div>
  );
};
