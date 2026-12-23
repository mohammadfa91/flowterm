import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  CustomLauncherConfig,
  DirectionMode,
  ExtToWebviewMessage,
  InputMode,
  ShellProfileId,
  TerminalSettings,
  WebviewToExtMessage,
} from '../shared/protocol';
import { discoverShellProfiles, resolveShellLaunch } from './shellProfiles';
import {
  buildScriptRunCommand,
  isRunnableScriptPath,
} from './scriptRunner';
import {
  migrateLegacyButtonVisibility,
  sanitizeAppProfiles,
} from '../shared/appProfiles';
import { sanitizeCustomButtons } from '../shared/customButtons';
import {
  expandTildePath,
  formatShellCdCommand,
  isExternalAppExtension,
  listDirectory,
} from './fileExplorer';
import { RunnerManager } from './runnerManager';
import {
  getSharedConfigPath,
  loadSharedSettings,
  sanitizeTerminalSettings,
  saveSharedSettings,
} from './sharedConfig';
import { getInstalledFonts } from './systemFonts';
import { TerminalSession } from './terminalSession';
import { getWebviewHtml } from './webviewHtml';

export interface ActiveSessionSummary {
  sessionId: string;
  label: string;
  shellLabel: string;
  surfaceKind: 'editor' | 'panel';
  exited: boolean;
  exitCode?: number;
}

interface EditorSurface {
  kind: 'editor';
  panel: vscode.WebviewPanel;
  sessionIds: string[];
  activeSessionId: string | null;
  webviewReady: boolean;
  disposables: vscode.Disposable[];
}

interface BottomPanelSurface {
  kind: 'panel';
  view: vscode.WebviewView | null;
  sessionIds: string[];
  activeSessionId: string | null;
  webviewReady: boolean;
  disposables: vscode.Disposable[];
}

type HostSurface = EditorSurface | BottomPanelSurface;

function getSurfaceWebview(surface: HostSurface): vscode.Webview | null {
  return surface.kind === 'editor' ? surface.panel.webview : surface.view?.webview ?? null;
}

function postToSurface(surface: HostSurface, msg: ExtToWebviewMessage): void {
  if (!surface.webviewReady) {
    return;
  }
  const webview = getSurfaceWebview(surface);
  webview?.postMessage(msg);
}

export function readVsCodeFallbackSettings(): TerminalSettings {
  const cfg = vscode.workspace.getConfiguration('rtlTerminal');
  return {
    defaultShell: cfg.get<ShellProfileId>('defaultShell', 'auto'),
    defaultDirection: cfg.get<DirectionMode>('defaultDirection', 'auto'),
    defaultInputMode: cfg.get<InputMode>('defaultInputMode', 'direct'),
    persianFontFamily: cfg.get<string>(
      'persianFontFamily',
      "'Vazir', 'Vazirmatn', 'Vazirmatn Embedded', Tahoma, sans-serif"
    ),
    monoFontFamily: cfg.get<string>(
      'monoFontFamily',
      "'Bahnschrift Light Condensed', 'Cascadia Code', 'JetBrains Mono', Consolas, monospace"
    ),
    fontSize: cfg.get<number>('fontSize', 14),
    lineHeight: cfg.get<number>('lineHeight', 1.1),
    forceUtf8OnWindows: cfg.get<boolean>('forceUtf8OnWindows', true),
    bidiIsolateTokens: cfg.get<boolean>('bidiIsolateTokens', true),
    scrollbackLines: cfg.get<number>('scrollbackLines', 5000),
    toastOnLongCommandSec: cfg.get<number>('toastOnLongCommandSec', 10),
    toastOnRunnerEvents: cfg.get<boolean>('toastOnRunnerEvents', true),
    customButtons: sanitizeCustomButtons(
      cfg.get<unknown>('customButtons', [])
    ),
    appProfiles: sanitizeAppProfiles(
      cfg.get<unknown>('appProfiles', [])
    ),
  };
}

export function readTerminalSettings(): TerminalSettings {
  return loadSharedSettings(readVsCodeFallbackSettings());
}

export function readCustomLaunchers(): CustomLauncherConfig[] {
  const cfg = vscode.workspace.getConfiguration('rtlTerminal');
  const raw = cfg.get<unknown>('customLaunchers', []);
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: CustomLauncherConfig[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as CustomLauncherConfig).label === 'string' &&
      typeof (item as CustomLauncherConfig).command === 'string'
    ) {
      const entry = item as CustomLauncherConfig;
      const label = entry.label.trim();
      const command = entry.command.trim();
      if (label && command) {
        result.push({
          label,
          command,
          shell: entry.shell,
        });
      }
    }
  }
  return result;
}

export class TerminalController
  implements vscode.Disposable, vscode.WebviewViewProvider
{
  private readonly sessions = new Map<string, TerminalSession>();
  private readonly sessionDisposables = new Map<string, vscode.Disposable>();
  private readonly sessionToSurface = new Map<string, HostSurface>();
  private readonly editorSurfaces = new Set<EditorSurface>();
  private readonly bottomSurface: BottomPanelSurface = {
    kind: 'panel',
    view: null,
    sessionIds: [],
    activeSessionId: null,
    webviewReady: false,
    disposables: [],
  };
  private lastFocusedSurface: HostSurface | null = null;
  private nextSessionNum = 1;
  private sharedConfigTimer: NodeJS.Timeout | null = null;
  private lastSharedMtimeMs = 0;
  private lastSharedRaw = '';
  private ignoreConfigChangeUntil = 0;
  private ignoreSharedPollUntil = 0;

  private readonly didChangeSessionsEmitter = new vscode.EventEmitter<void>();
  public readonly onDidChangeSessions: vscode.Event<void> =
    this.didChangeSessionsEmitter.event;
  private readonly runnerManager: RunnerManager;

  constructor(private readonly context: vscode.ExtensionContext) {
    const sharedPath = getSharedConfigPath();
    const loaded = loadSharedSettings(readVsCodeFallbackSettings(), sharedPath);
    try {
      if (fs.existsSync(sharedPath)) {
        this.lastSharedMtimeMs = fs.statSync(sharedPath).mtimeMs;
        this.lastSharedRaw = fs.readFileSync(sharedPath, 'utf8');
      }
    } catch {
      // Ignore stat errors
    }

    // If startup migrated legacy profile-side visibleButtonIds into button-side
    // visibility rules, mirror the migrated arrays to VS Code settings.json too
    // so stale settings.json entries can never overwrite config.json later.
    const cfgProfiles = vscode.workspace
      .getConfiguration('rtlTerminal')
      .get<unknown>('appProfiles', []);
    const hasLegacyInVsCode =
      Array.isArray(cfgProfiles) &&
      cfgProfiles.some(
        (p) =>
          p &&
          typeof p === 'object' &&
          Array.isArray((p as { visibleButtonIds?: unknown }).visibleButtonIds) &&
          ((p as { visibleButtonIds?: unknown[] }).visibleButtonIds?.length ?? 0) > 0
      );
    if (hasLegacyInVsCode) {
      this.ignoreConfigChangeUntil = Date.now() + 2500;
      const cfg = vscode.workspace.getConfiguration('rtlTerminal');
      void Promise.all([
        cfg.update(
          'customButtons',
          loaded.customButtons,
          vscode.ConfigurationTarget.Global
        ),
        cfg.update(
          'appProfiles',
          loaded.appProfiles ?? [],
          vscode.ConfigurationTarget.Global
        ),
      ])
        .catch(() => {})
        .finally(() => {
          this.ignoreConfigChangeUntil = Date.now() + 2500;
        });
    }

    this.sharedConfigTimer = setInterval(() => {
      if (Date.now() < this.ignoreSharedPollUntil) {
        return;
      }
      try {
        if (!fs.existsSync(sharedPath)) {
          return;
        }
        const mtime = fs.statSync(sharedPath).mtimeMs;
        if (mtime === this.lastSharedMtimeMs) {
          return;
        }
        this.lastSharedMtimeMs = mtime;
        const raw = fs.readFileSync(sharedPath, 'utf8');
        if (raw === this.lastSharedRaw) {
          return;
        }
        this.lastSharedRaw = raw;
        const updated = readTerminalSettings();
        for (const surface of this.getAllSurfaces()) {
          postToSurface(surface, { type: 'settingsUpdated', settings: updated });
        }
      } catch {
        // Ignore transient read race
      }
    }, 1200);

    this.runnerManager = new RunnerManager(context.extensionPath, (msg) => {
      if (msg.type === 'toastNotification') {
        const settings = readTerminalSettings();
        if (settings.toastOnRunnerEvents === false) {
          return;
        }
        this.maybeShowVsCodeNotification(msg.level, msg.title, msg.body, msg.url);
      }
      for (const surface of this.getAllSurfaces()) {
        postToSurface(surface, msg);
      }
    });
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    for (const d of this.bottomSurface.disposables) {
      d.dispose();
    }
    this.bottomSurface.disposables = [];
    this.bottomSurface.view = webviewView;
    this.bottomSurface.webviewReady = false;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
        vscode.Uri.joinPath(this.context.extensionUri, 'media'),
      ],
    };

    webviewView.title = 'FlowTerm';
    webviewView.webview.html = getWebviewHtml(
      webviewView.webview,
      this.context.extensionUri
    );

    this.bottomSurface.disposables.push(
      webviewView.webview.onDidReceiveMessage((msg: WebviewToExtMessage) => {
        void this.handleMessage(this.bottomSurface, msg);
      }),
      webviewView.onDidChangeVisibility(() => {
        if (webviewView.visible) {
          this.lastFocusedSurface = this.bottomSurface;
          postToSurface(this.bottomSurface, { type: 'hostFocused' });
        }
      }),
      webviewView.onDidDispose(() => {
        this.disposeBottomView();
      })
    );

    this.lastFocusedSurface = this.bottomSurface;
  }

  public openEditorTerminal(
    profileId?: ShellProfileId,
    options?: {
      initialCommand?: string;
      title?: string;
      cwd?: string;
      existingSessionId?: string;
    }
  ): void {
    const panel = vscode.window.createWebviewPanel(
      'rtlTerminal.editor',
      'FlowTerm',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
          vscode.Uri.joinPath(this.context.extensionUri, 'media'),
        ],
      }
    );

    panel.iconPath = vscode.Uri.joinPath(
      this.context.extensionUri,
      'media',
      'terminal-rtl.svg'
    );

    const entry: EditorSurface = {
      kind: 'editor',
      panel,
      sessionIds: [],
      activeSessionId: null,
      webviewReady: false,
      disposables: [],
    };

    if (options?.existingSessionId && this.sessions.has(options.existingSessionId)) {
      entry.sessionIds.push(options.existingSessionId);
      entry.activeSessionId = options.existingSessionId;
      this.sessionToSurface.set(options.existingSessionId, entry);
    } else {
      this.createSessionInSurface(entry, profileId, options);
    }
    this.updateSurfaceTitle(entry);

    panel.webview.html = getWebviewHtml(
      panel.webview,
      this.context.extensionUri
    );

    entry.disposables.push(
      panel.webview.onDidReceiveMessage((msg: WebviewToExtMessage) => {
        void this.handleMessage(entry, msg);
      }),
      panel.onDidChangeViewState((e) => {
        if (e.webviewPanel.active) {
          this.lastFocusedSurface = entry;
          postToSurface(entry, { type: 'hostFocused' });
        }
      }),
      panel.onDidDispose(() => {
        this.disposeEditorSurface(entry);
      })
    );

    this.editorSurfaces.add(entry);
    this.lastFocusedSurface = entry;
    this.didChangeSessionsEmitter.fire();
  }

  public openBottomTerminal(
    profileId?: ShellProfileId,
    options?: { initialCommand?: string; title?: string; cwd?: string }
  ): void {
    const created = this.createSessionInSurface(
      this.bottomSurface,
      profileId,
      options
    );
    this.updateSurfaceTitle(this.bottomSurface);
    this.lastFocusedSurface = this.bottomSurface;

    if (this.bottomSurface.view) {
      this.bottomSurface.view.show?.(false);
      if (this.bottomSurface.webviewReady) {
        this.sendSurfaceSessions(this.bottomSurface);
        postToSurface(this.bottomSurface, {
          type: 'snapshot',
          snapshot: created.getSnapshot(),
        });
      }
    } else {
      void vscode.commands.executeCommand('rtlTerminal.bottomView.focus');
    }

    this.didChangeSessionsEmitter.fire();
  }

  public moveSessionSurface(
    sessionId: string | undefined,
    target: 'editor' | 'panel',
    extraSessionIds?: string[]
  ): void {
    const requestedIds =
      extraSessionIds && extraSessionIds.length > 0
        ? extraSessionIds.filter((id) => this.sessions.has(id))
        : [];
    const primaryId =
      sessionId || requestedIds[0] || this.getTargetSurface()?.activeSessionId;
    if (!primaryId) {
      if (target === 'panel') {
        this.openBottomTerminal();
      } else {
        this.openEditorTerminal();
      }
      return;
    }

    const idsToMove =
      requestedIds.length > 0
        ? requestedIds
        : [primaryId].filter((id) => this.sessions.has(id));
    if (idsToMove.length === 0) {
      return;
    }

    const src = this.sessionToSurface.get(primaryId);
    const primarySession = this.sessions.get(primaryId);
    if (!src || !primarySession) {
      return;
    }

    if (src.kind === target) {
      this.focusSession(primaryId);
      return;
    }

    const moveSet = new Set(idsToMove);
    // Detach moved sessions from source surface without killing their live PTYs.
    src.sessionIds = src.sessionIds.filter((id) => !moveSet.has(id));
    if (src.kind === 'editor' && src.sessionIds.length === 0) {
      src.activeSessionId = null;
      src.panel.dispose();
    } else {
      if (src.activeSessionId && moveSet.has(src.activeSessionId)) {
        src.activeSessionId = src.sessionIds[src.sessionIds.length - 1] ?? null;
      }
      this.updateSurfaceTitle(src);
      if (src.webviewReady) {
        this.sendSurfaceSessions(src);
        if (src.activeSessionId) {
          const next = this.sessions.get(src.activeSessionId);
          if (next) {
            postToSurface(src, {
              type: 'snapshot',
              snapshot: next.getSnapshot(),
            });
          }
        }
      }
    }

    if (target === 'panel') {
      for (const sid of idsToMove) {
        if (!this.bottomSurface.sessionIds.includes(sid)) {
          this.bottomSurface.sessionIds.push(sid);
        }
        this.sessionToSurface.set(sid, this.bottomSurface);
      }
      this.bottomSurface.activeSessionId = primaryId;
      this.updateSurfaceTitle(this.bottomSurface);
      this.lastFocusedSurface = this.bottomSurface;

      if (this.bottomSurface.view) {
        this.bottomSurface.view.show?.(false);
        if (this.bottomSurface.webviewReady) {
          this.sendSurfaceSessions(this.bottomSurface);
          for (const sid of idsToMove) {
            const s = this.sessions.get(sid);
            if (s) {
              postToSurface(this.bottomSurface, {
                type: 'snapshot',
                snapshot: s.getSnapshot(),
              });
            }
          }
        }
      } else {
        void vscode.commands.executeCommand('rtlTerminal.bottomView.focus');
      }
    } else {
      const firstId = idsToMove[0];
      this.openEditorTerminal(undefined, { existingSessionId: firstId });
      const destSurface = this.sessionToSurface.get(firstId);
      if (destSurface && destSurface.kind === 'editor') {
        for (const sid of idsToMove.slice(1)) {
          destSurface.sessionIds.push(sid);
          this.sessionToSurface.set(sid, destSurface);
        }
        destSurface.activeSessionId = primaryId;
        this.updateSurfaceTitle(destSurface);
        if (destSurface.webviewReady) {
          this.sendSurfaceSessions(destSurface);
          for (const sid of idsToMove) {
            const s = this.sessions.get(sid);
            if (s) {
              postToSurface(destSurface, {
                type: 'snapshot',
                snapshot: s.getSnapshot(),
              });
            }
          }
        }
      }
    }

    this.didChangeSessionsEmitter.fire();
  }

  public focusSession(sessionId: string): void {
    const surface = this.sessionToSurface.get(sessionId);
    if (!surface) {
      return;
    }
    surface.activeSessionId = sessionId;
    this.lastFocusedSurface = surface;
    this.updateSurfaceTitle(surface);
    if (surface.webviewReady) {
      this.sendSurfaceSessions(surface);
      const session = this.sessions.get(sessionId);
      if (session) {
        postToSurface(surface, {
          type: 'snapshot',
          snapshot: session.getSnapshot(),
        });
      }
    }
    if (surface.kind === 'editor') {
      surface.panel.reveal(surface.panel.viewColumn);
    } else if (surface.view) {
      surface.view.show?.(false);
    } else {
      void vscode.commands.executeCommand('rtlTerminal.bottomView.focus');
    }
  }

  public closeSession(sessionId: string): void {
    const surface = this.sessionToSurface.get(sessionId);
    if (!surface) {
      return;
    }

    this.disposeSingleSession(sessionId);
    surface.sessionIds = surface.sessionIds.filter((id) => id !== sessionId);

    if (surface.kind === 'editor' && surface.sessionIds.length === 0) {
      surface.panel.dispose();
      return;
    }

    if (surface.activeSessionId === sessionId) {
      surface.activeSessionId =
        surface.sessionIds[surface.sessionIds.length - 1] ?? null;
    }
    this.updateSurfaceTitle(surface);

    if (surface.webviewReady) {
      this.sendSurfaceSessions(surface);
      if (surface.activeSessionId) {
        const next = this.sessions.get(surface.activeSessionId);
        if (next) {
          postToSurface(surface, {
            type: 'snapshot',
            snapshot: next.getSnapshot(),
          });
        }
      }
    }

    this.didChangeSessionsEmitter.fire();
  }

  public getActiveSessionsInfo(): ActiveSessionSummary[] {
    const result: ActiveSessionSummary[] = [];
    for (const surface of this.getAllSurfaces()) {
      for (const sessionId of surface.sessionIds) {
        const session = this.sessions.get(sessionId);
        if (!session) {
          continue;
        }
        result.push({
          sessionId: session.sessionId,
          label: session.title,
          shellLabel: session.shellLabel,
          surfaceKind: surface.kind,
          exited: session.exited,
          exitCode: session.exitCode,
        });
      }
    }
    return result;
  }

  public clearActiveSession(): void {
    const targetSurface = this.getTargetSurface();
    if (!targetSurface?.activeSessionId) {
      return;
    }
    this.sessions.get(targetSurface.activeSessionId)?.clear();
  }

  public async runFileInTerminal(filePath: string): Promise<void> {
    if (!isRunnableScriptPath(filePath)) {
      void vscode.window.showWarningMessage(
        `FlowTerm cannot run this file type: ${path.basename(filePath)}`
      );
      return;
    }

    const fileUri = vscode.Uri.file(filePath);
    const openDoc = vscode.workspace.textDocuments.find(
      (doc) => doc.uri.fsPath.toLowerCase() === filePath.toLowerCase()
    );
    if (openDoc?.isDirty) {
      await openDoc.save();
    }

    const workspaceRoot = vscode.workspace.getWorkspaceFolder(fileUri)?.uri.fsPath;
    const configuredPython = vscode.workspace
      .getConfiguration('python', fileUri)
      .get<string>('defaultInterpreterPath');
    const pythonPath =
      configuredPython &&
      configuredPython !== 'python' &&
      configuredPython !== 'python3' &&
      fs.existsSync(configuredPython)
        ? configuredPython
        : undefined;

    const target = this.getTargetSurface();
    const existingSession = target?.activeSessionId
      ? this.sessions.get(target.activeSessionId)
      : undefined;

    if (existingSession && !existingSession.exited) {
      const cmd = buildScriptRunCommand(filePath, existingSession.profileId, {
        pythonPath,
        workspaceRoot,
      });
      if (!cmd) {
        return;
      }
      this.focusSession(existingSession.sessionId);
      existingSession.writeInput(`${cmd}\r`);
      return;
    }

    const settings = readTerminalSettings();
    const resolvedProfile = resolveShellLaunch(
      settings.defaultShell,
      settings.forceUtf8OnWindows
    ).profile.id;
    const cmd = buildScriptRunCommand(filePath, resolvedProfile, {
      pythonPath,
      workspaceRoot,
    });
    if (!cmd) {
      return;
    }
    this.openBottomTerminal(resolvedProfile, {
      initialCommand: cmd,
      cwd: path.dirname(filePath),
    });
  }

  public broadcastCommand(msg: ExtToWebviewMessage): void {
    const targetSurface = this.getTargetSurface();
    if (targetSurface) {
      postToSurface(targetSurface, msg);
    }
  }

  public notifySettingsChanged(e?: vscode.ConfigurationChangeEvent): void {
    if (Date.now() < this.ignoreConfigChangeUntil) {
      return;
    }
    const current = readTerminalSettings();
    const vsCodeSettings = readVsCodeFallbackSettings();
    let patch: Partial<TerminalSettings>;
    if (e) {
      patch = {};
      const keys: Array<keyof TerminalSettings> = [
        'defaultShell',
        'defaultDirection',
        'defaultInputMode',
        'persianFontFamily',
        'monoFontFamily',
        'fontSize',
        'lineHeight',
        'forceUtf8OnWindows',
        'bidiIsolateTokens',
        'scrollbackLines',
        'toastOnLongCommandSec',
        'toastOnRunnerEvents',
        'customButtons',
        'appProfiles',
      ];
      for (const k of keys) {
        if (e.affectsConfiguration(`rtlTerminal.${k}`)) {
          (patch as Record<string, unknown>)[k] = vsCodeSettings[k];
        }
      }
      if (Object.keys(patch).length === 0) {
        return;
      }
    } else {
      patch = vsCodeSettings;
    }

    const sanitized = sanitizeTerminalSettings(
      { ...current, ...patch },
      current
    );
    const { settings: merged } = migrateLegacyButtonVisibility(sanitized);
    if (JSON.stringify(merged) === JSON.stringify(current)) {
      return;
    }
    this.persistSharedSettings(merged);
    const msg: ExtToWebviewMessage = {
      type: 'settingsUpdated',
      settings: merged,
    };
    for (const surface of this.getAllSurfaces()) {
      postToSurface(surface, msg);
    }
  }

  public dispose(): void {
    if (this.sharedConfigTimer) {
      clearInterval(this.sharedConfigTimer);
      this.sharedConfigTimer = null;
    }
    this.runnerManager.dispose();
    for (const entry of Array.from(this.editorSurfaces)) {
      entry.panel.dispose();
    }
    this.editorSurfaces.clear();
    this.disposeBottomView();
    for (const sid of Array.from(this.bottomSurface.sessionIds)) {
      this.disposeSingleSession(sid);
    }
    this.bottomSurface.sessionIds = [];
    this.bottomSurface.activeSessionId = null;

    for (const sub of this.sessionDisposables.values()) {
      sub.dispose();
    }
    this.sessionDisposables.clear();
    for (const session of this.sessions.values()) {
      session.dispose();
    }
    this.sessions.clear();
    this.sessionToSurface.clear();
    this.didChangeSessionsEmitter.dispose();
  }

  private getAllSurfaces(): HostSurface[] {
    return [...this.editorSurfaces, this.bottomSurface];
  }

  private createSessionInSurface(
    surface: HostSurface,
    profileId?: ShellProfileId,
    options?: { initialCommand?: string; title?: string; cwd?: string },
    insertAtIndex?: number
  ): TerminalSession {
    const settings = readTerminalSettings();
    const id = `session-${this.nextSessionNum++}`;
    const resolvedCwd = options?.cwd ? expandTildePath(options.cwd) : undefined;
    const workspaceFolder =
      resolvedCwd ||
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ||
      process.env.USERPROFILE ||
      process.env.HOME ||
      process.cwd();

    const session = new TerminalSession(
      id,
      profileId ?? settings.defaultShell,
      settings,
      this.context.extensionPath,
      workspaceFolder,
      100,
      30,
      {
        initialCommand: options?.initialCommand,
        customTitle: options?.title,
      }
    );

    const sub = session.subscribe((msg) => {
      const targetSurface = this.sessionToSurface.get(id);
      if (targetSurface) {
        postToSurface(targetSurface, msg);
      }
      if (msg.type === 'sessionTitleChanged') {
        if (targetSurface && targetSurface.activeSessionId === msg.sessionId) {
          this.updateSurfaceTitle(targetSurface);
        }
        this.didChangeSessionsEmitter.fire();
      } else if (msg.type === 'sessionExited') {
        this.didChangeSessionsEmitter.fire();
      } else if (msg.type === 'commandCompleted') {
        const currentSettings = readTerminalSettings();
        const thresholdSec = currentSettings.toastOnLongCommandSec ?? 10;
        if (thresholdSec > 0 && msg.durationMs >= thresholdSec * 1000) {
          const sec = Math.floor(msg.durationMs / 1000);
          const durText = sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
          const toastTitle = `Command Finished (${durText})`;
          const toastBody = `\`${msg.command}\` completed in FlowTerm`;
          this.maybeShowVsCodeNotification('success', toastTitle, toastBody);
          if (targetSurface) {
            postToSurface(targetSurface, {
              type: 'toastNotification',
              level: 'success',
              title: toastTitle,
              body: toastBody,
              sessionId: msg.sessionId,
            });
          }
        }
      }
    });

    this.sessions.set(id, session);
    this.sessionDisposables.set(id, sub);
    this.sessionToSurface.set(id, surface);
    if (
      insertAtIndex !== undefined &&
      insertAtIndex >= 0 &&
      insertAtIndex <= surface.sessionIds.length
    ) {
      surface.sessionIds.splice(insertAtIndex, 0, id);
    } else {
      surface.sessionIds.push(id);
    }
    surface.activeSessionId = id;

    return session;
  }

  private restartSession(surface: HostSurface, oldSessionId: string): void {
    const oldSession = this.sessions.get(oldSessionId);
    if (!oldSession) {
      return;
    }
    const idx = surface.sessionIds.indexOf(oldSessionId);
    const { profileId, initialCommand, title, currentCwd } = oldSession;

    this.disposeSingleSession(oldSessionId);
    surface.sessionIds = surface.sessionIds.filter((id) => id !== oldSessionId);

    const replacement = this.createSessionInSurface(
      surface,
      profileId,
      {
        initialCommand,
        title: title !== oldSession.shellLabel ? title : undefined,
        cwd: currentCwd,
      },
      idx
    );

    if (surface.webviewReady) {
      this.sendSurfaceSessions(surface);
      postToSurface(surface, {
        type: 'snapshot',
        snapshot: replacement.getSnapshot(),
      });
    }
    this.updateSurfaceTitle(surface);
    this.didChangeSessionsEmitter.fire();
  }

  private updateSurfaceTitle(surface: HostSurface): void {
    const active = surface.activeSessionId
      ? this.sessions.get(surface.activeSessionId)
      : undefined;
    const title = active?.title || 'FlowTerm';
    if (surface.kind === 'editor') {
      surface.panel.title = title;
    } else if (surface.view) {
      surface.view.title = title;
    }
  }

  private disposeSingleSession(sessionId: string): void {
    this.sessionDisposables.get(sessionId)?.dispose();
    this.sessionDisposables.delete(sessionId);
    this.sessions.get(sessionId)?.dispose();
    this.sessions.delete(sessionId);
    this.sessionToSurface.delete(sessionId);
  }

  private disposeBottomView(): void {
    for (const d of this.bottomSurface.disposables) {
      d.dispose();
    }
    this.bottomSurface.disposables = [];
    this.bottomSurface.view = null;
    this.bottomSurface.webviewReady = false;
  }

  private disposeEditorSurface(entry: EditorSurface): void {
    if (!this.editorSurfaces.has(entry)) {
      return;
    }
    this.editorSurfaces.delete(entry);

    for (const d of entry.disposables) {
      d.dispose();
    }
    entry.disposables = [];

    for (const sessionId of entry.sessionIds) {
      this.disposeSingleSession(sessionId);
    }
    entry.sessionIds = [];
    entry.activeSessionId = null;

    if (this.lastFocusedSurface === entry) {
      const remaining = Array.from(this.editorSurfaces);
      this.lastFocusedSurface =
        remaining.length > 0
          ? remaining[remaining.length - 1]
          : this.bottomSurface.view
            ? this.bottomSurface
            : null;
    }

    this.didChangeSessionsEmitter.fire();
  }

  private getTargetSurface(): HostSurface | null {
    if (this.lastFocusedSurface) {
      if (
        this.lastFocusedSurface.kind === 'editor' &&
        this.editorSurfaces.has(this.lastFocusedSurface)
      ) {
        return this.lastFocusedSurface;
      }
      if (
        this.lastFocusedSurface.kind === 'panel' &&
        this.bottomSurface.sessionIds.length > 0
      ) {
        return this.bottomSurface;
      }
    }
    const remaining = Array.from(this.editorSurfaces);
    if (remaining.length > 0) {
      return remaining[remaining.length - 1];
    }
    if (this.bottomSurface.view || this.bottomSurface.sessionIds.length > 0) {
      return this.bottomSurface;
    }
    return null;
  }

  private getSurfaceSessionsMeta(surface: HostSurface) {
    return surface.sessionIds
      .map((id) => this.sessions.get(id)?.getMeta())
      .filter((m): m is NonNullable<typeof m> => Boolean(m));
  }

  private sendSurfaceSessions(surface: HostSurface): void {
    postToSurface(surface, {
      type: 'sessionsChanged',
      surfaceKind: surface.kind,
      sessions: this.getSurfaceSessionsMeta(surface),
      activeSessionId: surface.activeSessionId,
    });
  }

  private async handleMessage(
    surface: HostSurface,
    msg: WebviewToExtMessage
  ): Promise<void> {
    switch (msg.type) {
      case 'ready': {
        surface.webviewReady = true;
        if (surface.sessionIds.length === 0) {
          this.createSessionInSurface(surface);
          this.didChangeSessionsEmitter.fire();
        }
        const settings = readTerminalSettings();
        const profiles = discoverShellProfiles();
        postToSurface(surface, {
          type: 'init',
          surfaceKind: surface.kind,
          settings,
          profiles,
          sessions: this.getSurfaceSessionsMeta(surface),
          activeSessionId: surface.activeSessionId,
        });

        if (surface.activeSessionId) {
          const active = this.sessions.get(surface.activeSessionId);
          if (active) {
            postToSurface(surface, {
              type: 'snapshot',
              snapshot: active.getSnapshot(),
            });
          }
        }
        void getInstalledFonts().then((fonts) => {
          postToSurface(surface, {
            type: 'installedFonts',
            fonts,
          });
        });
        postToSurface(surface, {
          type: 'runnersState',
          runners: this.runnerManager.getStates(),
        });
        break;
      }
      case 'createSession': {
        const session = this.createSessionInSurface(surface, msg.profileId);
        this.updateSurfaceTitle(surface);
        this.sendSurfaceSessions(surface);
        postToSurface(surface, {
          type: 'snapshot',
          snapshot: session.getSnapshot(),
        });
        this.didChangeSessionsEmitter.fire();
        break;
      }
      case 'closeSession':
        if (surface.sessionIds.includes(msg.sessionId)) {
          this.closeSession(msg.sessionId);
        }
        break;
      case 'switchSession': {
        if (
          surface.sessionIds.includes(msg.sessionId) &&
          this.sessions.has(msg.sessionId)
        ) {
          surface.activeSessionId = msg.sessionId;
          this.updateSurfaceTitle(surface);
          this.sendSurfaceSessions(surface);
          const target = this.sessions.get(msg.sessionId);
          if (target) {
            postToSurface(surface, {
              type: 'snapshot',
              snapshot: target.getSnapshot(),
            });
          }
        }
        break;
      }
      case 'moveSessionSurface':
        this.moveSessionSurface(msg.sessionId, msg.target, msg.sessionIds);
        break;
      case 'copyToClipboard':
        if (msg.text) {
          await vscode.env.clipboard.writeText(msg.text);
        }
        break;
      case 'input':
        this.sessions.get(msg.sessionId)?.writeInput(msg.data);
        break;
      case 'resize':
        this.sessions.get(msg.sessionId)?.resize(msg.cols, msg.rows);
        break;
      case 'clear':
        this.sessions.get(msg.sessionId)?.clear();
        break;
      case 'openFile':
        await this.openWorkspaceFile(surface, msg.path, msg.line, msg.column);
        break;
      case 'openExternal':
        await vscode.env.openExternal(vscode.Uri.parse(msg.url));
        break;
      case 'browseDirectory': {
        const active = surface.activeSessionId
          ? this.sessions.get(surface.activeSessionId)
          : undefined;
        const fallbackDir =
          active?.currentCwd ||
          vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ||
          process.env.USERPROFILE ||
          process.env.HOME ||
          process.cwd();
        const listing = await listDirectory(msg.path || fallbackDir);
        postToSurface(surface, {
          type: 'explorerListing',
          listing,
        });
        break;
      }
      case 'openTerminalInDir': {
        const expanded = expandTildePath(msg.path);
        if (surface.kind === 'panel') {
          this.openBottomTerminal(undefined, { cwd: expanded });
        } else {
          this.openEditorTerminal(undefined, { cwd: expanded });
        }
        break;
      }
      case 'cdToDirectory': {
        const expanded = expandTildePath(msg.path);
        const targetSession = this.sessions.get(msg.sessionId);
        if (targetSession) {
          targetSession.writeInput(
            formatShellCdCommand(expanded, targetSession.profileId)
          );
          targetSession.setCwd(expanded);
        }
        break;
      }
      case 'revealInOs': {
        const expanded = expandTildePath(msg.path);
        await vscode.commands.executeCommand(
          'revealFileInOS',
          vscode.Uri.file(expanded)
        );
        break;
      }
      case 'updateSetting': {
        const current = readTerminalSettings();
        const sanitized = sanitizeTerminalSettings(
          { ...current, [msg.key]: msg.value },
          current
        );
        const { settings: next } = migrateLegacyButtonVisibility(sanitized);
        this.persistSharedSettings(next);
        for (const s of this.getAllSurfaces()) {
          postToSurface(s, { type: 'settingsUpdated', settings: next });
        }
        this.ignoreConfigChangeUntil = Date.now() + 2500;
        try {
          const cfg = vscode.workspace.getConfiguration('rtlTerminal');
          await cfg.update(
            msg.key,
            next[msg.key],
            vscode.ConfigurationTarget.Global
          );
          if (msg.key === 'customButtons') {
            await cfg.update(
              'appProfiles',
              next.appProfiles ?? [],
              vscode.ConfigurationTarget.Global
            );
          }
        } catch (err) {
          console.warn('FlowTerm VS Code settings update skipped:', err);
        } finally {
          this.ignoreConfigChangeUntil = Date.now() + 2500;
        }
        break;
      }
      case 'setFocusContext':
        if (msg.focused) {
          this.lastFocusedSurface = surface;
        }
        await vscode.commands.executeCommand(
          'setContext',
          'rtlTerminal.focused',
          msg.focused
        );
        break;
      case 'openInEditor':
        this.openEditorTerminal();
        break;
      case 'restartSession':
        if (surface.sessionIds.includes(msg.sessionId)) {
          this.restartSession(surface, msg.sessionId);
        }
        break;
      case 'runnerStart': {
        const settings = readTerminalSettings();
        const active = surface.activeSessionId
          ? this.sessions.get(surface.activeSessionId)
          : undefined;
        const fallbackCwd =
          active?.currentCwd ||
          vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ||
          process.env.USERPROFILE ||
          process.env.HOME ||
          process.cwd();
        const { runnerId, snapshot } = this.runnerManager.startOrFocus(
          msg.button,
          fallbackCwd,
          settings
        );
        postToSurface(surface, {
          type: 'runnerSnapshot',
          runnerId,
          snapshot,
        });
        postToSurface(surface, {
          type: 'openRunnerModal',
          runnerId,
        });
        break;
      }
      case 'runnerStop':
        this.runnerManager.stop(msg.runnerId, msg.force);
        break;
      case 'runnerRestart': {
        const settings = readTerminalSettings();
        const active = surface.activeSessionId
          ? this.sessions.get(surface.activeSessionId)
          : undefined;
        const fallbackCwd =
          active?.currentCwd ||
          vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ||
          process.env.USERPROFILE ||
          process.env.HOME ||
          process.cwd();
        const { runnerId, snapshot } = this.runnerManager.restart(
          msg.button,
          fallbackCwd,
          settings
        );
        postToSurface(surface, {
          type: 'runnerSnapshot',
          runnerId,
          snapshot,
        });
        break;
      }
      case 'runnerInput':
        this.runnerManager.writeInput(msg.runnerId, msg.data);
        break;
      case 'runnerClear':
        this.runnerManager.clear(msg.runnerId);
        break;
      case 'runnerFocus': {
        const snapshot = this.runnerManager.getSnapshot(msg.runnerId);
        if (snapshot) {
          postToSurface(surface, {
            type: 'runnerSnapshot',
            runnerId: msg.runnerId,
            snapshot,
          });
        }
        postToSurface(surface, {
          type: 'openRunnerModal',
          runnerId: msg.runnerId,
        });
        break;
      }
    }
  }

  private persistSharedSettings(settings: TerminalSettings): void {
    const sharedPath = getSharedConfigPath();
    this.ignoreSharedPollUntil = Date.now() + 2500;
    saveSharedSettings(settings, sharedPath);
    try {
      if (fs.existsSync(sharedPath)) {
        this.lastSharedMtimeMs = fs.statSync(sharedPath).mtimeMs;
        this.lastSharedRaw = fs.readFileSync(sharedPath, 'utf8');
      }
    } catch {
      // Ignore
    }
  }

  private maybeShowVsCodeNotification(
    level: 'info' | 'success' | 'warning' | 'error',
    title: string,
    body: string,
    url?: string
  ): void {
    if (vscode.window.state.focused) {
      return;
    }
    const text = `${title} — ${body}`;
    if (level === 'error' || level === 'warning') {
      void vscode.window.showWarningMessage(text);
    } else if (url) {
      void vscode.window.showInformationMessage(text, 'Open URL').then((choice) => {
        if (choice === 'Open URL') {
          void vscode.env.openExternal(vscode.Uri.parse(url));
        }
      });
    } else {
      void vscode.window.showInformationMessage(text);
    }
  }

  private async openWorkspaceFile(
    surface: HostSurface,
    rawPath: string,
    line?: number,
    column?: number
  ): Promise<void> {
    const expandedPath = expandTildePath(rawPath);
    let resolvedPath: string | undefined;
    if (path.isAbsolute(expandedPath)) {
      resolvedPath = path.resolve(expandedPath);
    } else {
      const activeCwd = surface.activeSessionId
        ? this.sessions.get(surface.activeSessionId)?.currentCwd
        : undefined;
      const root =
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || activeCwd;
      if (activeCwd) {
        const cwdCandidate = path.resolve(activeCwd, expandedPath);
        if (fs.existsSync(cwdCandidate)) {
          resolvedPath = cwdCandidate;
        }
      }
      if (!resolvedPath && root) {
        resolvedPath = path.resolve(root, expandedPath);
      }
    }
    if (!resolvedPath) {
      return;
    }

    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(resolvedPath);
    } catch {
      vscode.window.showWarningMessage(`Path not found: ${rawPath}`);
      return;
    }

    if (stat.isDirectory()) {
      const listing = await listDirectory(resolvedPath);
      postToSurface(surface, {
        type: 'explorerListing',
        listing,
      });
      return;
    }

    const fileUri = vscode.Uri.file(resolvedPath);
    try {
      if (isExternalAppExtension(resolvedPath)) {
        await vscode.env.openExternal(fileUri);
      } else if (line && line > 0) {
        const doc = await vscode.workspace.openTextDocument(fileUri);
        const editor = await vscode.window.showTextDocument(doc, {
          preview: true,
        });
        const pos = new vscode.Position(
          Math.max(0, line - 1),
          Math.max(0, (column ?? 1) - 1)
        );
        editor.selection = new vscode.Selection(pos, pos);
        editor.revealRange(
          new vscode.Range(pos, pos),
          vscode.TextEditorRevealType.InCenter
        );
      } else {
        await vscode.commands.executeCommand('vscode.open', fileUri);
      }
    } catch {
      vscode.window.showWarningMessage(`Could not open file: ${rawPath}`);
    }
  }
}
