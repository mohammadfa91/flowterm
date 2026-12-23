export type DirectionMode = 'auto' | 'rtl' | 'ltr';
export type ResolvedDirection = 'rtl' | 'ltr';
export type InputMode = 'direct' | 'composer';
export type HostSurfaceKind = 'editor' | 'panel' | 'desktop';

export type ShellProfileId =
  | 'auto'
  | 'pwsh'
  | 'powershell'
  | 'cmd'
  | 'wsl'
  | 'gitbash'
  | 'bash'
  | 'zsh';

export interface ShellProfileInfo {
  id: ShellProfileId;
  label: string;
  executable: string;
  available: boolean;
}

export interface CustomLauncherConfig {
  label: string;
  command: string;
  shell?: ShellProfileId;
}

export type CustomButtonMode = 'send' | 'runner';
export type ButtonVisibilityMode = 'always' | 'defaultOnly' | 'profiles';

export interface CustomCommandButton {
  id?: string;
  label: string;
  command: string;
  color?: string;
  submit?: boolean;
  mode?: CustomButtonMode;
  cwd?: string;
  visibility?: ButtonVisibilityMode;
  profileIds?: string[];
}

export type RunnerStatus = 'idle' | 'running' | 'stopping' | 'exited';
export type ToastLevel = 'info' | 'success' | 'warning' | 'error';

export interface AppAutoProfile {
  id: string;
  name: string;
  enabled?: boolean;
  matchProcess: string;
  matchCwd?: string;
  direction?: DirectionMode;
  inputMode?: InputMode;
  bidiIsolateTokens?: boolean;
  persianFontFamily?: string;
  monoFontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  visibleButtonIds?: string[];
  hideButtonsWhenInactive?: boolean;
}

export interface RunnerStateSummary {
  runnerId: string;
  label: string;
  command: string;
  color: string;
  cwd: string;
  status: RunnerStatus;
  startedAt?: number;
  exitCode?: number;
  detectedUrl?: string;
}

export interface ExplorerEntry {
  name: string;
  fullPath: string;
  isDirectory: boolean;
  size?: number;
  modifiedMs?: number;
}

export interface DirectoryListing {
  dirPath: string;
  parentPath: string | null;
  breadcrumbs: Array<{ label: string; path: string }>;
  entries: ExplorerEntry[];
  error?: string;
}

export interface StyledSpan {
  text: string;
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  inverse?: boolean;
}

export interface RenderedLine {
  id: number;
  text: string;
  spans: StyledSpan[];
  blockId?: number;
  isCommand?: boolean;
  exitCode?: number;
}

export interface SessionMeta {
  sessionId: string;
  title: string;
  shellLabel: string;
  profileId: ShellProfileId;
  activeProcess?: string;
  cwd?: string;
  exited?: boolean;
  exitCode?: number;
}

export interface TerminalSnapshot {
  sessionId: string;
  title: string;
  shellLabel: string;
  activeProcess?: string;
  cwd?: string;
  isAlternateScreen: boolean;
  cols: number;
  rows: number;
  cursorX: number;
  cursorY: number;
  cursorVisible: boolean;
  bracketedPasteMode: boolean;
  committedLines: RenderedLine[];
  viewportLines: RenderedLine[];
  exitCode?: number;
}

export interface TerminalSettings {
  defaultShell: ShellProfileId;
  defaultDirection: DirectionMode;
  defaultInputMode: InputMode;
  persianFontFamily: string;
  monoFontFamily: string;
  fontSize: number;
  lineHeight: number;
  forceUtf8OnWindows: boolean;
  bidiIsolateTokens: boolean;
  scrollbackLines: number;
  toastOnLongCommandSec?: number;
  toastOnRunnerEvents?: boolean;
  customButtons: CustomCommandButton[];
  appProfiles?: AppAutoProfile[];
}

export type WebviewToExtMessage =
  | { type: 'ready' }
  | { type: 'createSession'; profileId?: ShellProfileId }
  | { type: 'closeSession'; sessionId: string }
  | { type: 'switchSession'; sessionId: string }
  | { type: 'input'; sessionId: string; data: string }
  | { type: 'resize'; sessionId: string; cols: number; rows: number }
  | { type: 'clear'; sessionId: string }
  | { type: 'openFile'; path: string; line?: number; column?: number }
  | { type: 'openExternal'; url: string }
  | { type: 'updateSetting'; key: keyof TerminalSettings; value: unknown }
  | { type: 'setFocusContext'; focused: boolean }
  | { type: 'openInEditor' }
  | {
      type: 'moveSessionSurface';
      sessionId: string;
      sessionIds?: string[];
      target: 'editor' | 'panel';
    }
  | { type: 'copyToClipboard'; text: string }
  | { type: 'restartSession'; sessionId: string }
  | { type: 'browseDirectory'; path?: string }
  | { type: 'openTerminalInDir'; path: string }
  | { type: 'cdToDirectory'; sessionId: string; path: string }
  | { type: 'revealInOs'; path: string }
  | { type: 'runnerStart'; button: CustomCommandButton }
  | { type: 'runnerStop'; runnerId: string; force?: boolean }
  | { type: 'runnerRestart'; button: CustomCommandButton }
  | { type: 'runnerInput'; runnerId: string; data: string }
  | { type: 'runnerClear'; runnerId: string }
  | { type: 'runnerFocus'; runnerId: string };

export type ExtToWebviewMessage =
  | {
      type: 'init';
      surfaceKind?: HostSurfaceKind;
      settings: TerminalSettings;
      profiles: ShellProfileInfo[];
      sessions: SessionMeta[];
      activeSessionId: string | null;
    }
  | {
      type: 'sessionsChanged';
      surfaceKind?: HostSurfaceKind;
      sessions: SessionMeta[];
      activeSessionId: string | null;
    }
  | {
      type: 'snapshot';
      snapshot: TerminalSnapshot;
    }
  | {
      type: 'committedAppend';
      sessionId: string;
      lines: RenderedLine[];
      viewportLines: RenderedLine[];
      cursorX: number;
      cursorY: number;
      cursorVisible: boolean;
      bracketedPasteMode: boolean;
      isAlternateScreen: boolean;
      cols: number;
      rows: number;
    }
  | {
      type: 'viewportUpdate';
      sessionId: string;
      viewportLines: RenderedLine[];
      cursorX: number;
      cursorY: number;
      cursorVisible: boolean;
      bracketedPasteMode: boolean;
      isAlternateScreen: boolean;
      cols: number;
      rows: number;
    }
  | {
      type: 'sessionExited';
      sessionId: string;
      exitCode: number;
    }
  | {
      type: 'sessionTitleChanged';
      sessionId: string;
      title: string;
      cwd?: string;
      activeProcess?: string;
    }
  | {
      type: 'commandCompleted';
      sessionId: string;
      command: string;
      durationMs: number;
      title: string;
    }
  | {
      type: 'toastNotification';
      level: ToastLevel;
      title: string;
      body: string;
      url?: string;
      sessionId?: string;
    }
  | {
      type: 'settingsUpdated';
      settings: TerminalSettings;
    }
  | { type: 'cycleDirection' }
  | { type: 'toggleInputMode' }
  | { type: 'clearView'; sessionId: string }
  | { type: 'explorerListing'; listing: DirectoryListing }
  | { type: 'installedFonts'; fonts: string[] }
  | { type: 'runnersState'; runners: Record<string, RunnerStateSummary> }
  | { type: 'runnerSnapshot'; runnerId: string; snapshot: TerminalSnapshot }
  | {
      type: 'runnerCommittedAppend';
      runnerId: string;
      lines: RenderedLine[];
      viewportLines: RenderedLine[];
      cursorX: number;
      cursorY: number;
      cursorVisible: boolean;
      bracketedPasteMode: boolean;
      isAlternateScreen: boolean;
      cols: number;
      rows: number;
    }
  | {
      type: 'runnerViewportUpdate';
      runnerId: string;
      viewportLines: RenderedLine[];
      cursorX: number;
      cursorY: number;
      cursorVisible: boolean;
      bracketedPasteMode: boolean;
      isAlternateScreen: boolean;
      cols: number;
      rows: number;
    }
  | { type: 'runnerClearView'; runnerId: string }
  | { type: 'openRunnerModal'; runnerId: string }
  | { type: 'hostFocused' };
