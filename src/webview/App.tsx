import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  filterButtonsForProfile,
  matchAppAutoProfile,
  PerTabViewOverride,
  resolveEffectivePaneSettings,
} from '../shared/appProfiles';
import {
  AppAutoProfile,
  ButtonVisibilityMode,
  CustomButtonMode,
  CustomCommandButton,
  DirectoryListing,
  DirectionMode,
  ExtToWebviewMessage,
  HostSurfaceKind,
  InputMode,
  RunnerStateSummary,
  SessionMeta,
  ShellProfileInfo,
  TerminalSettings,
  ToastLevel,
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
  reorderCustomButtons,
  sanitizeColor,
} from '../shared/customButtons';
import {
  extractPathsFromUriList,
  formatDroppedPaths,
} from '../shared/dragDrop';
import { isShellProcessName } from '../shared/tabTitle';
import { AppProfilesModal } from './AppProfilesModal';
import { ExplorerModal } from './ExplorerModal';
import {
  formatPastePayload,
  mapKeyEventToPtySequence,
  matchesCtrlKeyLetter,
  resolveEscapeSequence,
} from './keyMapper';
import { RunnerBufferState, RunnerModal } from './RunnerModal';
import {
  collectSessionIds,
  containsSessionId,
  countPanes,
  PaneNode,
  reconcileTabsWithSessions,
  SplitDirection,
  TabLayout,
  updateSplitRatio,
} from './splitLayout';
import { SessionViewState, TerminalPaneView } from './TerminalPaneView';
import { getTerminalTransport } from './transport';

const transport = getTerminalTransport();

interface UiToastItem {
  id: number;
  level: ToastLevel;
  title: string;
  body: string;
  url?: string;
  sessionId?: string;
}

const RECOMMENDED_CODE_FONTS = [
  'Bahnschrift Light Condensed',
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
  monoFontFamily: "'Bahnschrift Light Condensed', 'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
  fontSize: 14,
  lineHeight: 1.1,
  forceUtf8OnWindows: true,
  bidiIsolateTokens: true,
  scrollbackLines: 5000,
  toastOnLongCommandSec: 10,
  toastOnRunnerEvents: true,
  customButtons: [],
  appProfiles: [],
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
  const [tabs, setTabs] = useState<TabLayout[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [surfaceKind, setSurfaceKind] = useState<HostSurfaceKind>(
    transport.hostKind === 'desktop' ? 'desktop' : 'editor'
  );
  const [sessionBuffers, setSessionBuffers] = useState<
    Record<string, SessionViewState>
  >({});

  const [perTabOverrides, setPerTabOverrides] = useState<
    Record<string, PerTabViewOverride>
  >({});
  const [settledProcBySession, setSettledProcBySession] = useState<
    Record<string, { proc?: string; cwd?: string }>
  >({});
  const [composerDir, setComposerDir] = useState<DirectionMode>('auto');
  const [composerText, setComposerText] = useState('');
  const [composerHistory, setComposerHistory] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState(-1);

  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showStyleMenu, setShowStyleMenu] = useState(false);
  const [showAppProfilesModal, setShowAppProfilesModal] = useState(false);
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
  const [newBtnVisibility, setNewBtnVisibility] =
    useState<ButtonVisibilityMode>('always');
  const [newBtnProfileIds, setNewBtnProfileIds] = useState<string[]>([]);
  const [runnerStates, setRunnerStates] = useState<
    Record<string, RunnerStateSummary>
  >({});
  const [runnerBuffers, setRunnerBuffers] = useState<
    Record<string, RunnerBufferState>
  >({});
  const [draggedBtnIdx, setDraggedBtnIdx] = useState<number | null>(null);
  const [dragOverBtnIdx, setDragOverBtnIdx] = useState<number | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [focusedLineCount, setFocusedLineCount] = useState(0);
  const [toasts, setToasts] = useState<UiToastItem[]>([]);
  const [activeRunnerModalId, setActiveRunnerModalId] = useState<string | null>(
    null
  );
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [explorerListing, setExplorerListing] =
    useState<DirectoryListing | null>(null);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [isWindowFocused, setIsWindowFocused] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hasFocus() : true
  );
  const [isShortViewport, setIsShortViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight <= 360 : false
  );
  const [compactOverride, setCompactOverride] = useState<boolean | null>(null);
  const [compactAccordion, setCompactAccordion] = useState<
    'tabs' | 'controls' | 'commands'
  >('tabs');
  const [isDragOver, setIsDragOver] = useState(false);

  const hiddenImeRef = useRef<HTMLTextAreaElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const activeSessionRef = useRef<string | null>(null);
  const effectiveInputModeRef = useRef<InputMode>('direct');
  const isComposingRef = useRef(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSplitRef = useRef<{
    targetSessionId: string;
    direction: SplitDirection;
  } | null>(null);
  const toastSeqRef = useRef(1);
  const insertDroppedPathsRef = useRef<(paths: string[]) => void>(() => {});

  activeSessionRef.current = activeSessionId;

  const activeSessionMeta = useMemo(
    () => sessions.find((s) => s.sessionId === activeSessionId),
    [sessions, activeSessionId]
  );

  const activeBuffer = activeSessionId
    ? sessionBuffers[activeSessionId]
    : undefined;

  // Anti-flicker settle debounce for foreground app auto-profiles
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const s of sessions) {
      const proc = s.activeProcess ?? s.shellLabel;
      const cwd = s.cwd;
      const prev = settledProcBySession[s.sessionId];
      if (!prev) {
        setSettledProcBySession((cur) => ({
          ...cur,
          [s.sessionId]: { proc, cwd },
        }));
      } else if (prev.proc !== proc || prev.cwd !== cwd) {
        const buf = sessionBuffers[s.sessionId];
        const enteringApp = !isShellProcessName(proc, s.shellLabel);
        if (buf?.isAlternateScreen || enteringApp) {
          setSettledProcBySession((cur) => ({
            ...cur,
            [s.sessionId]: { proc, cwd },
          }));
        } else {
          const sid = s.sessionId;
          timers.push(
            setTimeout(() => {
              setSettledProcBySession((cur) => ({
                ...cur,
                [sid]: { proc, cwd },
              }));
            }, 180)
          );
        }
      }
    }
    return () => {
      for (const t of timers) {
        clearTimeout(t);
      }
    };
  }, [sessions, sessionBuffers, settledProcBySession]);

  const getEffectiveForSession = useCallback(
    (sessionId: string | null) => {
      if (!sessionId) {
        return resolveEffectivePaneSettings(settings, null, undefined);
      }
      const meta = sessions.find((s) => s.sessionId === sessionId);
      const settled = settledProcBySession[sessionId];
      const matchedProfile = matchAppAutoProfile(
        settings.appProfiles,
        settled?.proc ?? meta?.activeProcess,
        settled?.cwd ?? meta?.cwd
      );
      return resolveEffectivePaneSettings(
        settings,
        matchedProfile,
        perTabOverrides[sessionId]
      );
    },
    [perTabOverrides, sessions, settledProcBySession, settings]
  );

  const focusedEffective = useMemo(
    () => getEffectiveForSession(activeSessionId),
    [activeSessionId, getEffectiveForSession]
  );

  const directionMode = focusedEffective.directionMode;
  const effectiveInputMode: InputMode = activeBuffer?.isAlternateScreen
    ? 'direct'
    : focusedEffective.inputMode;
  effectiveInputModeRef.current = effectiveInputMode;

  const setFocusedPaneOverride = useCallback(
    (patch: PerTabViewOverride) => {
      const sid = activeSessionRef.current;
      if (!sid) {
        return;
      }
      setPerTabOverrides((prev) => ({
        ...prev,
        [sid]: { ...prev[sid], ...patch },
      }));
    },
    []
  );

  // Apply dynamic unicode-range Persian font + base CSS variables from active effective profile
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty(
      '--rtl-persian-font',
      focusedEffective.persianFontFamily
    );
    root.style.setProperty('--rtl-mono-font', focusedEffective.monoFontFamily);
    root.style.setProperty('--rtl-font-size', `${focusedEffective.fontSize}px`);
    root.style.setProperty(
      '--rtl-line-height',
      String(focusedEffective.lineHeight)
    );

    const primaryPersian = extractPrimaryFontName(
      focusedEffective.persianFontFamily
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
  }, [
    focusedEffective.persianFontFamily,
    focusedEffective.monoFontFamily,
    focusedEffective.fontSize,
    focusedEffective.lineHeight,
  ]);

  // Extension host message bridge
  useEffect(() => {
    const onMessage = (msg: ExtToWebviewMessage) => {
      switch (msg.type) {
        case 'init':
          if (msg.surfaceKind) {
            setSurfaceKind(msg.surfaceKind);
          }
          setSettings(msg.settings);
          setProfiles(msg.profiles);
          setSessions(msg.sessions);
          setTabs((prev) =>
            reconcileTabsWithSessions(
              prev,
              msg.sessions.map((s) => s.sessionId),
              null
            )
          );
          setActiveSessionId(msg.activeSessionId);
          break;
        case 'sessionsChanged':
          if (msg.surfaceKind) {
            setSurfaceKind(msg.surfaceKind);
          }
          setSessions(msg.sessions);
          setTabs((prev) => {
            const split = pendingSplitRef.current;
            pendingSplitRef.current = null;
            return reconcileTabsWithSessions(
              prev,
              msg.sessions.map((s) => s.sessionId),
              split
            );
          });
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
          if (msg.snapshot.activeProcess || msg.snapshot.cwd) {
            setSessions((prev) =>
              prev.map((s) =>
                s.sessionId === msg.snapshot.sessionId
                  ? {
                      ...s,
                      activeProcess:
                        msg.snapshot.activeProcess ?? s.activeProcess,
                      cwd: msg.snapshot.cwd ?? s.cwd,
                    }
                  : s
              )
            );
          }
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
              s.sessionId === msg.sessionId
                ? {
                    ...s,
                    title: msg.title,
                    ...(msg.cwd ? { cwd: msg.cwd } : {}),
                    ...(msg.activeProcess
                      ? { activeProcess: msg.activeProcess }
                      : {}),
                  }
                : s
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
        case 'cycleDirection': {
          const sid = activeSessionRef.current;
          if (sid) {
            setPerTabOverrides((prev) => {
              const cur = prev[sid]?.directionMode ?? 'auto';
              return {
                ...prev,
                [sid]: { ...prev[sid], directionMode: cycleDirection(cur) },
              };
            });
          }
          break;
        }
        case 'toggleInputMode': {
          const sid = activeSessionRef.current;
          if (sid) {
            setPerTabOverrides((prev) => {
              const cur = prev[sid]?.inputMode ?? 'direct';
              return {
                ...prev,
                [sid]: {
                  ...prev[sid],
                  inputMode: cur === 'direct' ? 'composer' : 'direct',
                },
              };
            });
          }
          break;
        }
        case 'toastNotification': {
          const id = toastSeqRef.current++;
          const item: UiToastItem = {
            id,
            level: msg.level,
            title: msg.title,
            body: msg.body,
            url: msg.url,
            sessionId: msg.sessionId,
          };
          setToasts((prev) => [...prev.slice(-3), item]);
          setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== id));
          }, 4500);
          break;
        }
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
        case 'hostFocused':
          isComposingRef.current = false;
          setIsWindowFocused(true);
          requestAnimationFrame(() => {
            if (effectiveInputModeRef.current === 'composer') {
              composerRef.current?.focus();
            } else {
              hiddenImeRef.current?.focus();
            }
          });
          break;
      }
    };

    const unsubscribe = transport.onMessage(onMessage);
    transport.postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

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

  // Re-focus terminal input + track window focus state for cursor styling & notifications
  useEffect(() => {
    const syncFocusOnLoad = () => {
      const hasFocus = document.hasFocus();
      setIsWindowFocused(hasFocus);
      transport.postMessage({ type: 'setFocusContext', focused: hasFocus });
    };
    const onWinFocus = () => {
      isComposingRef.current = false;
      setIsWindowFocused(true);
      transport.postMessage({ type: 'setFocusContext', focused: true });
      if (
        !activeRunnerModalId &&
        !explorerListing &&
        !showSearch &&
        !showButtonsMenu &&
        !showStyleMenu &&
        !showProfileMenu &&
        !showAppProfilesModal
      ) {
        focusTerminalInput();
      }
    };
    const onWinBlur = () => {
      isComposingRef.current = false;
      setIsWindowFocused(false);
      transport.postMessage({ type: 'setFocusContext', focused: false });
    };
    const onVisibility = () => {
      if (document.hidden) {
        isComposingRef.current = false;
        setIsWindowFocused(false);
        return;
      }
      const hasFocus = document.hasFocus();
      setIsWindowFocused(hasFocus);
      if (
        hasFocus &&
        !activeRunnerModalId &&
        !explorerListing &&
        !showSearch &&
        !showButtonsMenu &&
        !showStyleMenu &&
        !showProfileMenu &&
        !showAppProfilesModal
      ) {
        focusTerminalInput();
      }
    };
    syncFocusOnLoad();
    window.addEventListener('focus', onWinFocus);
    window.addEventListener('blur', onWinBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onWinFocus);
      window.removeEventListener('blur', onWinBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    activeRunnerModalId,
    explorerListing,
    showSearch,
    showButtonsMenu,
    showStyleMenu,
    showProfileMenu,
    showAppProfilesModal,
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
      showProfileMenu ||
      showAppProfilesModal
    ) {
      return;
    }

    const onWinKeyDown = (e: KeyboardEvent) => {
      // Never move focus into hiddenImeRef on bare modifier keys (e.g. pressing Ctrl
      // before C) — focusing the textarea clears highlighted terminal text.
      if (
        e.key === 'Control' ||
        e.key === 'Shift' ||
        e.key === 'Alt' ||
        e.key === 'Meta' ||
        e.key === 'AltGraph' ||
        e.key === 'CapsLock' ||
        e.key === 'NumLock' ||
        e.key === 'ScrollLock'
      ) {
        return;
      }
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
        // Escape in Direct PTY mode should always reach the active CLI (e.g. agy cancel)
        // even if focus temporarily lingered on a toolbar button.
        if (e.key === 'Escape') {
          const curMeta = sessions.find((s) => s.sessionId === activeSessionRef.current);
          isComposingRef.current = false;
          e.preventDefault();
          e.stopPropagation();
          hiddenImeRef.current?.focus();
          sendToPty(
            resolveEscapeSequence({
              isWindowsConpty: isSessionWindowsConpty(curMeta),
              bracketedPasteMode: Boolean(activeBuffer?.bracketedPasteMode),
            })
          );
          return;
        }
        if (tag === 'BUTTON' && (e.key === 'Enter' || e.key === ' ' || e.key === 'Tab')) {
          return;
        }
      } else if (e.key === 'Escape') {
        const curMeta = sessions.find((s) => s.sessionId === activeSessionRef.current);
        isComposingRef.current = false;
        e.preventDefault();
        e.stopPropagation();
        hiddenImeRef.current?.focus();
        sendToPty(
          resolveEscapeSequence({
            isWindowsConpty: isSessionWindowsConpty(curMeta),
            bracketedPasteMode: Boolean(activeBuffer?.bracketedPasteMode),
          })
        );
        return;
      }

      if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && matchesCtrlKeyLetter(e, 'f')) {
        e.preventDefault();
        setShowSearch(true);
        setTimeout(() => searchInputRef.current?.focus(), 10);
        return;
      }
      if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && matchesCtrlKeyLetter(e, 'd')) {
        e.preventDefault();
        setFocusedPaneOverride({ directionMode: cycleDirection(directionMode) });
        return;
      }
      if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && matchesCtrlKeyLetter(e, 'i')) {
        e.preventDefault();
        setFocusedPaneOverride({
          inputMode: effectiveInputMode === 'direct' ? 'composer' : 'direct',
        });
        return;
      }

      if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && matchesCtrlKeyLetter(e, 'c')) {
        const selObj = window.getSelection();
        const sel = selObj?.toString() || '';
        if (sel.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          triggerCopyWithToast(sel);
          selObj?.removeAllRanges();
          hiddenImeRef.current?.focus();
        }
        return;
      }

      if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && matchesCtrlKeyLetter(e, 'c')) {
        const selObj = window.getSelection();
        const sel = selObj?.toString() || '';
        if (sel.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          triggerCopyWithToast(sel);
          selObj?.removeAllRanges();
          hiddenImeRef.current?.focus();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        hiddenImeRef.current?.focus();
        sendToPty('\x03');
        return;
      }

      if (
        (e.ctrlKey && !e.altKey && !e.metaKey && matchesCtrlKeyLetter(e, 'v')) ||
        (e.shiftKey && e.key === 'Insert')
      ) {
        hiddenImeRef.current?.focus();
        return;
      }

      hiddenImeRef.current?.focus();
      const curMeta = sessions.find((s) => s.sessionId === activeSessionRef.current);
      const seq = mapKeyEventToPtySequence(e, {
        isWindowsConpty: isSessionWindowsConpty(curMeta),
        bracketedPasteMode: Boolean(activeBuffer?.bracketedPasteMode),
      });
      if (seq !== null) {
        e.preventDefault();
        if (e.key === 'Escape') {
          isComposingRef.current = false;
          e.stopPropagation();
        }
        sendToPty(seq);
      } else if (
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !e.isComposing &&
        e.keyCode !== 229 &&
        e.key !== 'Process' &&
        e.key.length === 1
      ) {
        // Send the first printable character directly when focus wasn't on hiddenImeRef
        // so typing is never silently dropped in VS Code webviews.
        e.preventDefault();
        sendToPty(e.key);
      }
    };

    window.addEventListener('keydown', onWinKeyDown, true);
    return () => window.removeEventListener('keydown', onWinKeyDown, true);
  }, [
    effectiveInputMode,
    activeRunnerModalId,
    explorerListing,
    showSearch,
    showButtonsMenu,
    showStyleMenu,
    showProfileMenu,
    showAppProfilesModal,
    sessions,
    directionMode,
    activeBuffer?.bracketedPasteMode,
    sendToPty,
    setFocusedPaneOverride,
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

  const handleDirectKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Always let Escape cancel active CLI jobs (e.g. agy) and clear any stuck IME state
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      isComposingRef.current = false;
      e.preventDefault();
      e.stopPropagation();
      sendToPty(
        resolveEscapeSequence({
          isWindowsConpty: isSessionWindowsConpty(activeSessionMeta),
          bracketedPasteMode: Boolean(activeBuffer?.bracketedPasteMode),
        })
      );
      return;
    }

    // Global shortcuts inside terminal
    if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && matchesCtrlKeyLetter(e, 'f')) {
      e.preventDefault();
      setShowSearch(true);
      setTimeout(() => searchInputRef.current?.focus(), 10);
      return;
    }
    if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && matchesCtrlKeyLetter(e, 'd')) {
      e.preventDefault();
      setFocusedPaneOverride({ directionMode: cycleDirection(directionMode) });
      return;
    }
    if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && matchesCtrlKeyLetter(e, 'i')) {
      e.preventDefault();
      setFocusedPaneOverride({
        inputMode: effectiveInputMode === 'direct' ? 'composer' : 'direct',
      });
      return;
    }

    // Ctrl+C copies if text is selected; otherwise sends SIGINT (\x03)
    if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && matchesCtrlKeyLetter(e, 'c')) {
      const selObj = window.getSelection();
      const sel = selObj?.toString() || '';
      if (sel.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        triggerCopyWithToast(sel);
        selObj?.removeAllRanges();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      sendToPty('\x03');
      return;
    }

    // Ctrl+Shift+C always copies selection
    if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && matchesCtrlKeyLetter(e, 'c')) {
      const selObj = window.getSelection();
      const sel = selObj?.toString() || '';
      if (sel.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        triggerCopyWithToast(sel);
        selObj?.removeAllRanges();
      }
      return;
    }

    // Let Ctrl+V / Shift+Insert paste trigger onPaste
    if (
      (e.ctrlKey && !e.altKey && !e.metaKey && matchesCtrlKeyLetter(e, 'v')) ||
      (e.shiftKey && e.key === 'Insert')
    ) {
      return;
    }

    const seq = mapKeyEventToPtySequence(e.nativeEvent, {
      isWindowsConpty: isSessionWindowsConpty(activeSessionMeta),
      bracketedPasteMode: Boolean(activeBuffer?.bracketedPasteMode),
    });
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
    sendToPty(
      formatPastePayload(text, {
        isWindowsConpty: isSessionWindowsConpty(activeSessionMeta),
        bracketedPasteMode: Boolean(activeBuffer?.bracketedPasteMode),
      })
    );
  };

  const submitComposer = () => {
    if (!composerText) {
      sendToPty('\r');
      return;
    }
    const payload = formatPastePayload(composerText, {
      isWindowsConpty: isSessionWindowsConpty(activeSessionMeta),
      bracketedPasteMode: Boolean(activeBuffer?.bracketedPasteMode),
    });
    sendToPty(`${payload}\r`);
    setComposerHistory((prev) =>
      prev[0] === composerText ? prev : [composerText, ...prev.slice(0, 99)]
    );
    setHistoryCursor(-1);
    setComposerText('');
  };

  const handleComposerKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>
  ) => {
    if (
      e.ctrlKey &&
      !e.altKey &&
      !e.shiftKey &&
      !e.metaKey &&
      matchesCtrlKeyLetter(e.nativeEvent, 'c')
    ) {
      const ta = e.currentTarget;
      const hasTaSelection =
        (ta.selectionStart ?? 0) !== (ta.selectionEnd ?? 0);
      if (!hasTaSelection) {
        const selObj = window.getSelection();
        const winSel = selObj?.toString() || '';
        if (winSel.length > 0) {
          e.preventDefault();
          triggerCopyWithToast(winSel);
          selObj?.removeAllRanges();
          return;
        }
      }
      return;
    }
    if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && matchesCtrlKeyLetter(e.nativeEvent, 'f')) {
      e.preventDefault();
      setShowSearch(true);
      setTimeout(() => searchInputRef.current?.focus(), 10);
      return;
    }
    if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && matchesCtrlKeyLetter(e.nativeEvent, 'i')) {
      e.preventDefault();
      setFocusedPaneOverride({ inputMode: 'direct' });
      return;
    }
    if (
      e.key === 'Escape' &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !e.shiftKey &&
      !composerText
    ) {
      e.preventDefault();
      e.stopPropagation();
      sendToPty(
        resolveEscapeSequence({
          isWindowsConpty: isSessionWindowsConpty(activeSessionMeta),
          bracketedPasteMode: Boolean(activeBuffer?.bracketedPasteMode),
        })
      );
      return;
    }
    if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && matchesCtrlKeyLetter(e.nativeEvent, 'd')) {
      e.preventDefault();
      setFocusedPaneOverride({ directionMode: cycleDirection(directionMode) });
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

  const triggerCopyWithToast = useCallback((text: string) => {
    void transport.writeClipboard(text);
    setCopiedNotice(true);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedNotice(false);
    }, 1200);
  }, []);

  const isSessionWindowsConpty = useCallback((meta: SessionMeta | undefined) => {
    if (!meta) {
      return navigator.userAgent.includes('Windows');
    }
    if (meta.profileId === 'powershell' || meta.profileId === 'pwsh' || meta.profileId === 'cmd') {
      return true;
    }
    if (meta.profileId === 'auto') {
      return (
        navigator.userAgent.includes('Windows') ||
        meta.shellLabel.toLowerCase().includes('powershell') ||
        meta.shellLabel.toLowerCase().includes('cmd')
      );
    }
    return false;
  }, []);

  const moveButtonOrder = useCallback(
    (fromIdx: number, toIdx: number) => {
      if (
        fromIdx === toIdx ||
        fromIdx < 0 ||
        toIdx < 0 ||
        fromIdx >= settings.customButtons.length ||
        toIdx >= settings.customButtons.length
      ) {
        return;
      }
      const next = reorderCustomButtons(settings.customButtons, fromIdx, toIdx);
      updateSetting('customButtons', next);
      setEditingBtnIdx((cur) => {
        if (cur === null) {
          return null;
        }
        if (cur === fromIdx) {
          return toIdx;
        }
        if (fromIdx < cur && cur <= toIdx) {
          return cur - 1;
        }
        if (toIdx <= cur && cur < fromIdx) {
          return cur + 1;
        }
        return cur;
      });
    },
    [settings.customButtons, updateSetting]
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

  const handleContextPaste = useCallback(
    async (targetSessionId?: string) => {
      try {
        const text = await transport.readClipboard();
        if (!text) {
          return;
        }
        const sid = targetSessionId ?? activeSessionRef.current;
        if (effectiveInputMode === 'composer') {
          const ta = composerRef.current;
          if (ta) {
            const start = ta.selectionStart ?? ta.value.length;
            const end = ta.selectionEnd ?? ta.value.length;
            setComposerText((prev) => {
              const s = Math.min(start, prev.length);
              const e = Math.min(Math.max(end, s), prev.length);
              return prev.slice(0, s) + text + prev.slice(e);
            });
            const nextCaret = start + text.length;
            requestAnimationFrame(() => {
              composerRef.current?.focus();
              composerRef.current?.setSelectionRange(nextCaret, nextCaret);
            });
          } else {
            setComposerText((prev) => prev + text);
            composerRef.current?.focus();
          }
        } else if (sid) {
          const targetBuf = sessionBuffers[sid];
          const targetMeta = sessions.find((s) => s.sessionId === sid);
          const payload = formatPastePayload(text, {
            isWindowsConpty: isSessionWindowsConpty(targetMeta),
            bracketedPasteMode: Boolean(targetBuf?.bracketedPasteMode),
          });
          transport.postMessage({ type: 'input', sessionId: sid, data: payload });
          hiddenImeRef.current?.focus();
        }
      } catch {
        // Clipboard read permission unavailable
      }
    },
    [effectiveInputMode, isSessionWindowsConpty, sessionBuffers, sessions]
  );

  const handleFocusPane = useCallback((sid: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        containsSessionId(t.root, sid) ? { ...t, focusedSessionId: sid } : t
      )
    );
    if (activeSessionRef.current !== sid) {
      setActiveSessionId(sid);
      transport.postMessage({ type: 'switchSession', sessionId: sid });
    }
  }, []);

  const handleResizePane = useCallback(
    (sid: string, cols: number, rows: number) => {
      transport.postMessage({ type: 'resize', sessionId: sid, cols, rows });
    },
    []
  );

  const handleSplitPane = useCallback(
    (targetSid: string, direction: SplitDirection) => {
      const targetMeta = sessions.find((s) => s.sessionId === targetSid);
      pendingSplitRef.current = { targetSessionId: targetSid, direction };
      transport.postMessage({
        type: 'createSession',
        profileId: targetMeta?.profileId,
      });
    },
    [sessions]
  );

  const handleClosePane = useCallback((sid: string) => {
    transport.postMessage({ type: 'closeSession', sessionId: sid });
  }, []);

  const handleRestartSession = useCallback((sid: string) => {
    transport.postMessage({ type: 'restartSession', sessionId: sid });
  }, []);

  const startSplitDrag = useCallback(
    (splitId: string, direction: SplitDirection, e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      const container = e.currentTarget.parentElement;
      if (!container) {
        return;
      }
      const rect = container.getBoundingClientRect();
      const onMove = (ev: MouseEvent) => {
        const nextRatio =
          direction === 'horizontal'
            ? (ev.clientX - rect.left) / Math.max(1, rect.width)
            : (ev.clientY - rect.top) / Math.max(1, rect.height);
        setTabs((prev) =>
          prev.map((tab) => ({
            ...tab,
            root: updateSplitRatio(tab.root, splitId, nextRatio),
          }))
        );
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    []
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
    const hasTauri = Boolean(
      (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    );
    if (transport.hostKind !== 'desktop' || !hasTauri) {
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
    const hasTauri = Boolean(
      (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    );
    if (transport.hostKind !== 'desktop' || !hasTauri) {
      return;
    }
    const label = activeSessionMeta?.title;
    document.title = label ? `${label} — FlowTerm` : 'FlowTerm';
  }, [activeSessionMeta?.title]);

  // Detect short/compressed viewport height for responsive compact accordion sidebar
  useEffect(() => {
    const onResize = () => {
      setIsShortViewport(window.innerHeight <= 360);
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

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

  const isCompactLayout =
    compactOverride ?? (surfaceKind === 'panel' || isShortViewport);
  const hasRunningRunner = useMemo(
    () =>
      Object.values(runnerStates).some(
        (r) => r.status === 'running' || r.status === 'stopping'
      ),
    [runnerStates]
  );

  const selectCompactAccordion = (section: 'tabs' | 'controls' | 'commands') => {
    setCompactAccordion(section);
    setShowProfileMenu(false);
    setShowStyleMenu(false);
    setShowButtonsMenu(false);
  };

  const renderTabItems = (vertical = false) =>
    tabs.map((tab) => {
      const tabSessionIds = collectSessionIds(tab.root);
      const paneCount = tabSessionIds.length;
      const focusSid = tab.focusedSessionId;
      const tabMeta =
        sessions.find((s) => s.sessionId === focusSid) ??
        sessions.find((s) => tabSessionIds.includes(s.sessionId));
      const isTabActive = activeTab?.tabId === tab.tabId;
      const titleBase = tabMeta?.title || tabMeta?.shellLabel || 'Shell';

      return (
        <div
          key={tab.tabId}
          title={titleBase}
          className={`rtl-tab ${vertical ? 'rtl-tab-vertical' : ''} ${
            isTabActive ? 'rtl-tab-active' : ''
          }`}
          onClick={() => {
            transport.postMessage({
              type: 'switchSession',
              sessionId: focusSid,
            });
            focusTerminalInput();
          }}
        >
          <span className="rtl-tab-label">
            {titleBase}
            {paneCount > 1 ? ` [${paneCount}]` : ''}
            {tabMeta?.exited ? ' (exited)' : ''}
          </span>
          {(surfaceKind === 'editor' || surfaceKind === 'panel') && (
            <button
              type="button"
              className="rtl-tab-dock"
              title={
                surfaceKind === 'editor'
                  ? 'Switch terminal to Bottom Panel'
                  : 'Switch terminal to Main Window'
              }
              aria-label={
                surfaceKind === 'editor'
                  ? 'Switch terminal to Bottom Panel'
                  : 'Switch terminal to Main Window'
              }
              onClick={(e) => {
                e.stopPropagation();
                transport.postMessage({
                  type: 'moveSessionSurface',
                  sessionId: focusSid,
                  sessionIds: tabSessionIds,
                  target: surfaceKind === 'editor' ? 'panel' : 'editor',
                });
              }}
            >
              {surfaceKind === 'editor' ? (
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                  <rect
                    x="2"
                    y="2"
                    width="12"
                    height="12"
                    rx="1.5"
                    stroke="currentColor"
                    strokeWidth="1.3"
                  />
                  <path
                    d="M2.5 10.2H13.5"
                    stroke="currentColor"
                    strokeWidth="1.3"
                  />
                  <rect
                    x="3"
                    y="10.8"
                    width="10"
                    height="2.4"
                    fill="currentColor"
                    opacity="0.7"
                  />
                </svg>
              ) : (
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                  <rect
                    x="2"
                    y="2"
                    width="12"
                    height="12"
                    rx="1.5"
                    stroke="currentColor"
                    strokeWidth="1.3"
                  />
                  <rect
                    x="3.4"
                    y="3.4"
                    width="9.2"
                    height="7"
                    rx="0.6"
                    fill="currentColor"
                    opacity="0.6"
                  />
                </svg>
              )}
            </button>
          )}
          {tabs.length > 1 && (
            <span
              className="rtl-tab-close"
              title="Close tab"
              onClick={(e) => {
                e.stopPropagation();
                for (const sid of tabSessionIds) {
                  transport.postMessage({
                    type: 'closeSession',
                    sessionId: sid,
                  });
                }
              }}
            >
              ×
            </span>
          )}
        </div>
      );
    });

  const renderShellDropdown = (label = '+ Shell') => (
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
        {label}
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
  );

  const renderControlsContent = (compact = false) => (
    <>
      {/* Direction mode selector (per-tab / pane override) */}
      <div
        className="rtl-pill-group"
        title="Text Direction for active pane (Ctrl+Shift+D)"
        style={compact ? { width: '100%' } : undefined}
      >
        {(['auto', 'rtl', 'ltr'] as DirectionMode[]).map((mode) => (
          <button
            key={mode}
            type="button"
            className={`rtl-pill ${
              directionMode === mode ? 'rtl-pill-active' : ''
            }`}
            style={compact ? { flex: 1 } : undefined}
            onClick={() => {
              setFocusedPaneOverride({ directionMode: mode });
              focusTerminalInput();
            }}
          >
            {mode.toUpperCase()}
          </button>
        ))}
      </div>

      {/* Input mode toggle (per-tab / pane override) */}
      <button
        type="button"
        className={`rtl-icon-btn ${
          effectiveInputMode === 'composer' ? 'rtl-icon-btn-active' : ''
        }`}
        title="Toggle Input Mode: Direct PTY vs RTL Composer (Ctrl+Shift+I)"
        onClick={() =>
          setFocusedPaneOverride({
            inputMode: effectiveInputMode === 'direct' ? 'composer' : 'direct',
          })
        }
      >
        {effectiveInputMode === 'composer' ? 'Composer' : 'Direct PTY'}
      </button>

      {/* BiDi token isolation toggle */}
      <button
        type="button"
        className={`rtl-icon-btn ${
          focusedEffective.bidiIsolateTokens ? 'rtl-icon-btn-active' : ''
        }`}
        title="Isolate paths, filenames, and code inside RTL text"
        onClick={() => {
          updateSetting('bidiIsolateTokens', !settings.bidiIsolateTokens);
          focusTerminalInput();
        }}
      >
        BiDi
      </button>

      {/* App Auto Profiles & Shared Preferences */}
      <button
        type="button"
        className={`rtl-icon-btn ${
          showAppProfilesModal || focusedEffective.matchedProfile
            ? 'rtl-icon-btn-active'
            : ''
        }`}
        title="Per-App Auto Profiles & Shared Preferences"
        onClick={() => {
          setShowProfileMenu(false);
          setShowStyleMenu(false);
          setShowButtonsMenu(false);
          setShowAppProfilesModal(true);
        }}
      >
        {focusedEffective.matchedProfile
          ? `⚡ ${focusedEffective.matchedProfile.name}`
          : 'Profiles'}
      </button>

      {/* Split Pane Controls */}
      {activeSessionId && (
        <div
          className="rtl-pill-group"
          title="Split active pane"
          style={compact ? { width: '100%' } : undefined}
        >
          <button
            type="button"
            className="rtl-pill"
            style={compact ? { flex: 1 } : undefined}
            title="Split Right (Horizontal)"
            onClick={() => handleSplitPane(activeSessionId, 'horizontal')}
          >
            ◫
          </button>
          <button
            type="button"
            className="rtl-pill"
            style={compact ? { flex: 1 } : undefined}
            title="Split Down (Vertical)"
            onClick={() => handleSplitPane(activeSessionId, 'vertical')}
          >
            ⬓
          </button>
        </div>
      )}

      {/* Font & Spacing Popover */}
      <div className="rtl-dropdown-wrap">
        <button
          type="button"
          className={`rtl-icon-btn ${
            showStyleMenu ? 'rtl-icon-btn-active' : ''
          }`}
          style={compact ? { width: '100%' } : undefined}
          title="Font & Typography Settings"
          onClick={(e) => {
            e.stopPropagation();
            setShowStyleMenu((v) => !v);
            setShowProfileMenu(false);
            setShowButtonsMenu(false);
          }}
        >
          {compact ? 'Aa Fonts' : 'Aa'}
        </button>
        {showStyleMenu &&
          (() => {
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
                        <option value={selectedPersian}>
                          {selectedPersian}
                        </option>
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
        className={`rtl-icon-btn ${
          explorerListing ? 'rtl-icon-btn-active' : ''
        }`}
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

      {!compact && (
        <>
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
          <button
            type="button"
            className="rtl-icon-btn"
            title="Switch to Compact Accordion Sidebar"
            aria-label="Switch to Compact Accordion Sidebar"
            onClick={() => setCompactOverride(true)}
          >
            ▤
          </button>
        </>
      )}

      {compact && (
        <div className="rtl-compact-meta">
          {copiedNotice && <span className="rtl-status-copied">Copied</span>}
          {activeBuffer && (
            <span>
              {activeBuffer.cols}×{activeBuffer.rows}
            </span>
          )}
          <span>{focusedLineCount} lines</span>
          <span>UTF-8</span>
        </div>
      )}
    </>
  );

  const activeTab = useMemo(() => {
    if (activeSessionId) {
      const found = tabs.find((t) => containsSessionId(t.root, activeSessionId));
      if (found) {
        return found;
      }
    }
    return tabs[0] ?? null;
  }, [activeSessionId, tabs]);

  const activeTabPaneCount = activeTab ? countPanes(activeTab.root) : 0;

  const renderPaneNode = (node: PaneNode, showHeader: boolean): React.ReactNode => {
    if (node.kind === 'leaf') {
      const sid = node.sessionId;
      return (
        <TerminalPaneView
          key={sid}
          sessionId={sid}
          meta={sessions.find((s) => s.sessionId === sid)}
          buffer={sessionBuffers[sid]}
          effective={getEffectiveForSession(sid)}
          isFocused={sid === activeSessionId}
          showPaneHeader={showHeader}
          searchQuery={searchQuery}
          activeMatchIdx={activeMatchIdx}
          onFocusPane={handleFocusPane}
          onMouseUpEmpty={() => {
            if (effectiveInputMode === 'direct') {
              hiddenImeRef.current?.focus();
            }
          }}
          onSplitPane={handleSplitPane}
          onClosePane={handleClosePane}
          onRestartSession={handleRestartSession}
          onResizePane={handleResizePane}
          onOpenFile={handleOpenFile}
          onOpenExternal={handleOpenExternal}
          onCopyText={triggerCopyWithToast}
          onContextPaste={(targetSid) => {
            void handleContextPaste(targetSid);
          }}
          onLineCountChange={(_, count) => setFocusedLineCount(count)}
        />
      );
    }

    const isHorizontal = node.direction === 'horizontal';
    return (
      <div
        key={node.id}
        className={`rtl-split-container ${
          isHorizontal ? 'rtl-split-row' : 'rtl-split-col'
        }`}
      >
        <div
          className="rtl-split-child"
          style={{ flex: `0 0 ${(node.ratio * 100).toFixed(2)}%` }}
        >
          {renderPaneNode(node.first, showHeader)}
        </div>
        <div
          className={`rtl-split-sash ${
            isHorizontal ? 'rtl-split-sash-v' : 'rtl-split-sash-h'
          }`}
          title="Drag to resize pane"
          onMouseDown={(e) => startSplitDrag(node.id, node.direction, e)}
        />
        <div className="rtl-split-child rtl-split-child-grow">
          {renderPaneNode(node.second, showHeader)}
        </div>
      </div>
    );
  };

  return (
    <div
      className={`rtl-shell ${
        transport.hostKind === 'desktop' && isWindowMaximized
          ? 'rtl-shell-maximized'
          : ''
      } ${!isWindowFocused ? 'rtl-window-blurred' : ''}`}
      onKeyDownCapture={handleShellKeyDownCapture}
      onFocus={() => {
        setIsWindowFocused(true);
        transport.postMessage({ type: 'setFocusContext', focused: true });
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          isComposingRef.current = false;
          setIsWindowFocused(false);
          transport.postMessage({ type: 'setFocusContext', focused: false });
        }
      }}
      onDragOver={(e) => {
        if (transport.hostKind !== 'vscode') {
          return;
        }
        if (e.dataTransfer.types.includes('application/x-rtl-cmd-btn')) {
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
        if (e.dataTransfer.types.includes('application/x-rtl-cmd-btn')) {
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
            <span className="rtl-titlebar-brand">FlowTerm</span>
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

      {/* Top Toolbar (hidden in compact accordion layout) */}
      {!isCompactLayout && (
        <div className="rtl-toolbar">
          <div className="rtl-tabs-area">
            <div className="rtl-tabs">{renderTabItems(false)}</div>
            {renderShellDropdown('+ Shell')}
          </div>
          <div className="rtl-controls">{renderControlsContent(false)}</div>
        </div>
      )}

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

      {/* Terminal Output Viewport / Split Panes */}
      <div
        className="rtl-viewport-wrap"
        onClick={() => {
          setShowProfileMenu(false);
          setShowStyleMenu(false);
          setShowButtonsMenu(false);
        }}
      >
        {activeTab ? (
          renderPaneNode(activeTab.root, activeTabPaneCount > 1)
        ) : (
          <div className="rtl-viewport">
            <div className="rtl-exit-banner">
              <span>No active terminal in this view.</span>
              <div className="rtl-explorer-btn-group">
                <button
                  type="button"
                  className="rtl-restart-btn"
                  onClick={() => transport.postMessage({ type: 'createSession' })}
                >
                  + New Terminal
                </button>
                {surfaceKind === 'panel' && (
                  <button
                    type="button"
                    className="rtl-icon-btn"
                    onClick={() => transport.postMessage({ type: 'openInEditor' })}
                  >
                    Open in Main Window
                  </button>
                )}
              </div>
            </div>
          </div>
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
            onBlur={() => {
              isComposingRef.current = false;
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

        {/* Right Panel: Normal narrow Command Dock OR Compact 90° Side-by-Side Accordion */}
        <aside
          className={isCompactLayout ? 'rtl-compact-dock' : 'rtl-cmd-dock'}
          aria-label={
            isCompactLayout
              ? 'Compact Workspace Sidebar'
              : 'Custom Command Buttons'
          }
        >
          {isCompactLayout && (
            <>
              {/* Accordion 1: Opened Tabs */}
              <div
                className={`rtl-acc-col ${
                  compactAccordion === 'tabs' ? 'rtl-acc-col-open' : ''
                }`}
              >
                <button
                  type="button"
                  className={`rtl-acc-rail ${
                    compactAccordion === 'tabs' ? 'rtl-acc-rail-active' : ''
                  }`}
                  title="Opened Tabs"
                  onClick={() => selectCompactAccordion('tabs')}
                >
                  <span className="rtl-acc-rail-text">
                    Tabs{tabs.length > 1 ? ` (${tabs.length})` : ''}
                  </span>
                </button>
                {compactAccordion === 'tabs' && (
                  <div className="rtl-acc-body">
                    <div className="rtl-acc-header">
                      {renderShellDropdown('+ Shell')}
                      <button
                        type="button"
                        className="rtl-icon-btn"
                        title="New Tab"
                        onClick={() =>
                          transport.postMessage(
                            transport.hostKind === 'desktop'
                              ? { type: 'createSession' }
                              : { type: 'openInEditor' }
                          )
                        }
                      >
                        +
                      </button>
                      <button
                        type="button"
                        className="rtl-icon-btn"
                        title="Restore Full Toolbar Layout"
                        aria-label="Restore Full Toolbar Layout"
                        onClick={() => setCompactOverride(false)}
                      >
                        ⤢
                      </button>
                    </div>
                    <div className="rtl-acc-list">{renderTabItems(true)}</div>
                  </div>
                )}
              </div>

              {/* Accordion 2: Controls */}
              <div
                className={`rtl-acc-col ${
                  compactAccordion === 'controls' ? 'rtl-acc-col-open' : ''
                }`}
              >
                <button
                  type="button"
                  className={`rtl-acc-rail ${
                    compactAccordion === 'controls' ? 'rtl-acc-rail-active' : ''
                  }`}
                  title="Controls & Settings"
                  onClick={() => selectCompactAccordion('controls')}
                >
                  <span className="rtl-acc-rail-text">Controls</span>
                </button>
                {compactAccordion === 'controls' && (
                  <div className="rtl-acc-body">
                    <div className="rtl-acc-controls">
                      {renderControlsContent(true)}
                    </div>
                  </div>
                )}
              </div>

              {/* Accordion 3: Shortcut Commands & Runners */}
              <div
                className={`rtl-acc-col ${
                  compactAccordion === 'commands' ? 'rtl-acc-col-open' : ''
                }`}
              >
                <button
                  type="button"
                  className={`rtl-acc-rail ${
                    compactAccordion === 'commands' ? 'rtl-acc-rail-active' : ''
                  }`}
                  title="Shortcut Commands & Runners"
                  onClick={() => selectCompactAccordion('commands')}
                >
                  <span className="rtl-acc-rail-text">
                    Commands
                    {hasRunningRunner ? (
                      <span className="rtl-acc-live-dot" aria-hidden="true" />
                    ) : null}
                  </span>
                </button>
                {compactAccordion === 'commands' && (
                  <div className="rtl-acc-body">
                    <div className="rtl-cmd-dock-header">
                      <button
                        type="button"
                        className={`rtl-cmd-add-top ${
                          showButtonsMenu ? 'rtl-icon-btn-active' : ''
                        }`}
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
                    </div>
                    <div className="rtl-cmd-dock-list">
                      {focusedEffective.matchedProfile ? (
                        <div
                          className="rtl-dock-profile-badge"
                          title={`Active App Profile: ${focusedEffective.matchedProfile.name}`}
                        >
                          ⚡ {focusedEffective.matchedProfile.name}
                        </div>
                      ) : null}
                      {settings.customButtons.length === 0 ? (
                        <div className="rtl-cmd-empty">No commands</div>
                      ) : (
                        (() => {
                          const indexed = filterButtonsForProfile(
                            settings.customButtons,
                            focusedEffective.matchedProfile,
                            settings.appProfiles
                          );
                          if (indexed.length === 0) {
                            return (
                              <div className="rtl-cmd-empty">
                                No commands for this mode
                              </div>
                            );
                          }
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
                                    title={`Run: ${btn.command}${
                                      btn.submit !== false ? ' ↵' : ''
                                    }`}
                                    onClick={() => {
                                      sendToPty(
                                        formatButtonCommand(
                                          btn,
                                          activeBuffer?.bracketedPasteMode ??
                                            false,
                                          isSessionWindowsConpty(
                                            activeSessionMeta
                                          )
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
                                  <div className="rtl-dock-section-label">
                                    Runners
                                  </div>
                                  {runnerButtons.map(({ btn, id }) => {
                                    const bg = sanitizeColor(btn.color);
                                    const state = runnerStates[id];
                                    const status = state?.status ?? 'idle';
                                    const isRunning =
                                      status === 'running' ||
                                      status === 'stopping';
                                    const crashed =
                                      status === 'exited' &&
                                      state?.exitCode !== undefined &&
                                      state.exitCode !== 0;
                                    const succeeded =
                                      status === 'exited' &&
                                      state?.exitCode === 0;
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
                                                borderLeftColor: crashed
                                                  ? '#ef4444'
                                                  : bg,
                                              }
                                        }
                                        title={`${
                                          isRunning
                                            ? 'Open running terminal'
                                            : 'Start runner'
                                        }: ${btn.command}`}
                                        onClick={() => {
                                          transport.postMessage({
                                            type: 'runnerStart',
                                            button: { ...btn, id },
                                          });
                                        }}
                                      >
                                        <span className="rtl-runner-dot">
                                          {indicator}
                                        </span>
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
                  </div>
                )}
              </div>
            </>
          )}

          {(!isCompactLayout || showButtonsMenu) && (
          <div
            className={
              isCompactLayout
                ? 'rtl-compact-btn-popover-host'
                : 'rtl-cmd-dock-header'
            }
          >
            {!isCompactLayout && (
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
            )}
            {showButtonsMenu && (
              <div
                className="rtl-popover rtl-buttons-popover"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="rtl-popover-titlebar">
                  <span className="rtl-popover-title">
                    {editingBtnIdx !== null
                      ? 'Edit Custom Button'
                      : 'Custom Command Buttons'}
                  </span>
                  <button
                    type="button"
                    className="rtl-icon-btn"
                    title="Close"
                    aria-label="Close"
                    onClick={() => setShowButtonsMenu(false)}
                  >
                    ×
                  </button>
                </div>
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
                          draggable
                          className={`rtl-btn-list-item ${
                            editingBtnIdx === idx ? 'rtl-btn-list-item-editing' : ''
                          } ${draggedBtnIdx === idx ? 'rtl-btn-list-item-dragging' : ''} ${
                            dragOverBtnIdx === idx && draggedBtnIdx !== idx
                              ? 'rtl-btn-list-item-dragover'
                              : ''
                          }`}
                          onDragStart={(e) => {
                            e.stopPropagation();
                            setDraggedBtnIdx(idx);
                            setDragOverBtnIdx(idx);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('application/x-rtl-cmd-btn', String(idx));
                          }}
                          onDragOver={(e) => {
                            if (draggedBtnIdx === null) {
                              return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverBtnIdx !== idx) {
                              setDragOverBtnIdx(idx);
                            }
                          }}
                          onDrop={(e) => {
                            if (draggedBtnIdx === null) {
                              return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            moveButtonOrder(draggedBtnIdx, idx);
                            setDraggedBtnIdx(null);
                            setDragOverBtnIdx(null);
                          }}
                          onDragEnd={() => {
                            setDraggedBtnIdx(null);
                            setDragOverBtnIdx(null);
                          }}
                        >
                          <span
                            className="rtl-btn-drag-handle"
                            title="Drag to reorder"
                            aria-hidden="true"
                          >
                            ⋮⋮
                          </span>
                          <span
                            className="rtl-btn-swatch"
                            style={{ backgroundColor: bg }}
                          />
                          <div className="rtl-btn-meta">
                            <span className="rtl-btn-name" dir="auto">
                              {btn.mode === 'runner' ? '▶ ' : ''}
                              {btn.label}
                            </span>
                            <span className="rtl-btn-cmd">
                              {cmdPreview}
                              {btn.visibility === 'defaultOnly'
                                ? ' · Shell only'
                                : btn.visibility === 'profiles' &&
                                    btn.profileIds?.length
                                  ? ` · ⚡ ${btn.profileIds
                                      .map(
                                        (pid) =>
                                          settings.appProfiles?.find(
                                            (p) => p.id === pid
                                          )?.name || pid
                                      )
                                      .join(', ')}`
                                  : ''}
                            </span>
                          </div>
                          <div className="rtl-btn-item-actions">
                            <button
                              type="button"
                              className="rtl-icon-btn"
                              title="Move up"
                              disabled={idx === 0}
                              onClick={() => moveButtonOrder(idx, idx - 1)}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="rtl-icon-btn"
                              title="Move down"
                              disabled={idx === settings.customButtons.length - 1}
                              onClick={() => moveButtonOrder(idx, idx + 1)}
                            >
                              ↓
                            </button>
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
                                setNewBtnVisibility(
                                  btn.visibility === 'defaultOnly' ||
                                    btn.visibility === 'profiles'
                                    ? btn.visibility
                                    : 'always'
                                );
                                setNewBtnProfileIds(btn.profileIds ?? []);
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
                                  setNewBtnVisibility('always');
                                  setNewBtnProfileIds([]);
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
                    const validProfileIds =
                      newBtnVisibility === 'profiles'
                        ? newBtnProfileIds.filter(Boolean)
                        : [];
                    const effectiveVisibility: ButtonVisibilityMode | undefined =
                      newBtnVisibility === 'defaultOnly'
                        ? 'defaultOnly'
                        : newBtnVisibility === 'profiles' &&
                            validProfileIds.length > 0
                          ? 'profiles'
                          : undefined;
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
                      ...(effectiveVisibility
                        ? { visibility: effectiveVisibility }
                        : {}),
                      ...(effectiveVisibility === 'profiles'
                        ? { profileIds: validProfileIds }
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
                    setNewBtnVisibility('always');
                    setNewBtnProfileIds([]);
                  }}
                >
                  <div className="rtl-setting-row">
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
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={newBtnSubmit}
                      className="rtl-check-toggle"
                      onClick={(e) => {
                        e.stopPropagation();
                        setNewBtnSubmit((v) => !v);
                      }}
                    >
                      <span
                        className={`rtl-check-box ${
                          newBtnSubmit ? 'rtl-check-box-checked' : ''
                        }`}
                        aria-hidden="true"
                      >
                        {newBtnSubmit ? '✓' : ''}
                      </span>
                      <span>Press Enter automatically</span>
                    </button>
                  )}
                  <div className="rtl-setting-row">
                    <span className="rtl-setting-label">Show In</span>
                    <div className="rtl-pill-group">
                      {(
                        [
                          { id: 'always', label: 'Always' },
                          { id: 'defaultOnly', label: 'Shell Only' },
                          { id: 'profiles', label: 'Profiles' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`rtl-pill ${
                            newBtnVisibility === opt.id ? 'rtl-pill-active' : ''
                          }`}
                          style={{ flex: 1 }}
                          onClick={() => setNewBtnVisibility(opt.id)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    {newBtnVisibility === 'profiles' && (
                      (settings.appProfiles?.length ?? 0) > 0 ? (
                        <div className="rtl-profile-btn-chips">
                          {(settings.appProfiles ?? []).map((prof) => {
                            const checked = newBtnProfileIds.includes(prof.id);
                            return (
                              <button
                                key={prof.id}
                                type="button"
                                role="checkbox"
                                aria-checked={checked}
                                className={`rtl-profile-btn-chip ${
                                  checked ? 'rtl-profile-btn-chip-active' : ''
                                }`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setNewBtnProfileIds((prev) =>
                                    prev.includes(prof.id)
                                      ? prev.filter((id) => id !== prof.id)
                                      : [...prev, prof.id]
                                  );
                                }}
                              >
                                <span
                                  className={`rtl-check-box ${
                                    checked ? 'rtl-check-box-checked' : ''
                                  }`}
                                  aria-hidden="true"
                                >
                                  {checked ? '✓' : ''}
                                </span>
                                <span>{prof.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="rtl-btn-cmd">
                          No profiles yet — add one in Profiles first.
                        </span>
                      )
                    )}
                  </div>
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
                        className="rtl-secondary-btn"
                        onClick={() => {
                          setEditingBtnIdx(null);
                          setNewBtnLabel('');
                          setNewBtnCommand('');
                          setNewBtnColor(DEFAULT_BUTTON_COLOR);
                          setNewBtnSubmit(true);
                          setNewBtnMode('send');
                          setNewBtnCwd('');
                          setNewBtnVisibility('always');
                          setNewBtnProfileIds([]);
                        }}
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      className="rtl-secondary-btn"
                      onClick={() => setShowButtonsMenu(false)}
                    >
                      Close
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
          )}

          {!isCompactLayout && (
          <div className="rtl-cmd-dock-list">
            {focusedEffective.matchedProfile ? (
              <div
                className="rtl-dock-profile-badge"
                title={`Active App Profile: ${focusedEffective.matchedProfile.name}`}
              >
                ⚡ {focusedEffective.matchedProfile.name}
              </div>
            ) : null}
            {settings.customButtons.length === 0 ? (
              <div className="rtl-cmd-empty">No commands</div>
            ) : (
              (() => {
                const indexed = filterButtonsForProfile(
                  settings.customButtons,
                  focusedEffective.matchedProfile,
                  settings.appProfiles
                );
                if (indexed.length === 0) {
                  return (
                    <div className="rtl-cmd-empty">No commands for this mode</div>
                  );
                }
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
                                activeBuffer?.bracketedPasteMode ?? false,
                                isSessionWindowsConpty(activeSessionMeta)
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
          )}
        </aside>
      </div>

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

      {/* App Auto Profiles & Shared Preferences Modal */}
      {showAppProfilesModal && (
        <AppProfilesModal
          settings={settings}
          installedFonts={installedFonts}
          onUpdateSetting={updateSetting}
          onClose={() => {
            setShowAppProfilesModal(false);
            focusTerminalInput();
          }}
        />
      )}

      {/* In-App Toast Notification Stack */}
      {toasts.length > 0 && (
        <div className="rtl-toast-stack" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`rtl-toast rtl-toast-${toast.level}`}
              onClick={() => {
                if (toast.sessionId) {
                  handleFocusPane(toast.sessionId);
                }
                setToasts((prev) => prev.filter((t) => t.id !== toast.id));
              }}
            >
              <div className="rtl-toast-content">
                <div className="rtl-toast-title">{toast.title}</div>
                <div className="rtl-toast-body">{toast.body}</div>
              </div>
              <div className="rtl-toast-actions">
                {toast.url && (
                  <button
                    type="button"
                    className="rtl-url-pill"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenExternal(toast.url!);
                    }}
                  >
                    Open
                  </button>
                )}
                <button
                  type="button"
                  className="rtl-icon-btn"
                  title="Dismiss"
                  onClick={(e) => {
                    e.stopPropagation();
                    setToasts((prev) => prev.filter((t) => t.id !== toast.id));
                  }}
                >
                  ×
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Compact Status Footer Strip (hidden in compact accordion layout) */}
      {!isCompactLayout && (
      <div className="rtl-status-bar">
        <div className="rtl-status-group">
          <span>
            {activeSessionMeta?.title || activeSessionMeta?.shellLabel || 'Shell'}
          </span>
          {focusedEffective.matchedProfile && (
            <span className="rtl-status-profile">
              ⚡ {focusedEffective.matchedProfile.name}
            </span>
          )}
          {activeBuffer && (
            <span>
              {activeBuffer.cols}×{activeBuffer.rows}
            </span>
          )}
          <span>UTF-8</span>
        </div>
        <div className="rtl-status-group">
          {copiedNotice && <span className="rtl-status-copied">Copied</span>}
          <span>Dir: {directionMode.toUpperCase()}</span>
          <span>
            Input: {effectiveInputMode === 'composer' ? 'Composer' : 'Direct'}
          </span>
          <span>{focusedLineCount} lines</span>
        </div>
      </div>
      )}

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
