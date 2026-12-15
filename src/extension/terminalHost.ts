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
import { discoverShellProfiles } from './shellProfiles';
import { sanitizeCustomButtons } from '../shared/customButtons';
import {
  formatShellCdCommand,
  isExternalAppExtension,
  listDirectory,
} from './fileExplorer';
import { RunnerManager } from './runnerManager';
import { getInstalledFonts } from './systemFonts';
import { TerminalSession } from './terminalSession';
import { getWebviewHtml } from './webviewHtml';

export interface ActiveSessionSummary {
  sessionId: string;
  label: string;
  shellLabel: string;
  exited: boolean;
  exitCode?: number;
}

interface EditorTabEntry {
  panel: vscode.WebviewPanel;
  sessionIds: string[];
  activeSessionId: string | null;
  webviewReady: boolean;
  disposables: vscode.Disposable[];
}

export function readTerminalSettings(): TerminalSettings {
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
    customButtons: sanitizeCustomButtons(
      cfg.get<unknown>('customButtons', [])
    ),
  };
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

export class TerminalController implements vscode.Disposable {
  private readonly sessions = new Map<string, TerminalSession>();
  private readonly sessionDisposables = new Map<string, vscode.Disposable>();
  private readonly sessionToTab = new Map<string, EditorTabEntry>();
  private readonly tabs = new Set<EditorTabEntry>();
  private lastFocusedTab: EditorTabEntry | null = null;
  private nextSessionNum = 1;

  private readonly didChangeSessionsEmitter = new vscode.EventEmitter<void>();
  public readonly onDidChangeSessions: vscode.Event<void> =
    this.didChangeSessionsEmitter.event;
  private readonly runnerManager: RunnerManager;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.runnerManager = new RunnerManager(context.extensionPath, (msg) => {
      for (const entry of this.tabs) {
        if (entry.webviewReady) {
          entry.panel.webview.postMessage(msg);
        }
      }
    });
  }

  public openEditorTerminal(
    profileId?: ShellProfileId,
    options?: { initialCommand?: string; title?: string; cwd?: string }
  ): void {
    const panel = vscode.window.createWebviewPanel(
      'rtlTerminal.editor',
      'RTL Terminal',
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

    const entry: EditorTabEntry = {
      panel,
      sessionIds: [],
      activeSessionId: null,
      webviewReady: false,
      disposables: [],
    };

    this.createSessionInTab(entry, profileId, options);
    this.updatePanelTitle(entry);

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
          this.lastFocusedTab = entry;
        }
      }),
      panel.onDidDispose(() => {
        this.disposeTabEntry(entry);
      })
    );

    this.tabs.add(entry);
    this.lastFocusedTab = entry;
    this.didChangeSessionsEmitter.fire();
  }

  public focusSession(sessionId: string): void {
    const entry = this.sessionToTab.get(sessionId);
    if (!entry) {
      return;
    }
    entry.activeSessionId = sessionId;
    this.lastFocusedTab = entry;
    this.updatePanelTitle(entry);
    if (entry.webviewReady) {
      this.sendTabSessions(entry);
      const session = this.sessions.get(sessionId);
      if (session) {
        entry.panel.webview.postMessage({
          type: 'snapshot',
          snapshot: session.getSnapshot(),
        } satisfies ExtToWebviewMessage);
      }
    }
    entry.panel.reveal(entry.panel.viewColumn);
  }

  public closeSession(sessionId: string): void {
    const entry = this.sessionToTab.get(sessionId);
    if (!entry) {
      return;
    }

    this.disposeSingleSession(sessionId);
    entry.sessionIds = entry.sessionIds.filter((id) => id !== sessionId);

    if (entry.sessionIds.length === 0) {
      entry.panel.dispose();
      return;
    }

    if (entry.activeSessionId === sessionId) {
      entry.activeSessionId = entry.sessionIds[entry.sessionIds.length - 1];
    }
    this.updatePanelTitle(entry);

    if (entry.webviewReady) {
      this.sendTabSessions(entry);
      if (entry.activeSessionId) {
        const next = this.sessions.get(entry.activeSessionId);
        if (next) {
          entry.panel.webview.postMessage({
            type: 'snapshot',
            snapshot: next.getSnapshot(),
          } satisfies ExtToWebviewMessage);
        }
      }
    }

    this.didChangeSessionsEmitter.fire();
  }

  public getActiveSessionsInfo(): ActiveSessionSummary[] {
    const result: ActiveSessionSummary[] = [];
    for (const entry of this.tabs) {
      for (const sessionId of entry.sessionIds) {
        const session = this.sessions.get(sessionId);
        if (!session) {
          continue;
        }
        result.push({
          sessionId: session.sessionId,
          label: session.title,
          shellLabel: session.shellLabel,
          exited: session.exited,
          exitCode: session.exitCode,
        });
      }
    }
    return result;
  }

  public clearActiveSession(): void {
    const targetTab = this.getTargetTab();
    if (!targetTab?.activeSessionId) {
      return;
    }
    this.sessions.get(targetTab.activeSessionId)?.clear();
  }

  public broadcastCommand(msg: ExtToWebviewMessage): void {
    const targetTab = this.getTargetTab();
    if (targetTab?.webviewReady) {
      targetTab.panel.webview.postMessage(msg);
    }
  }

  public notifySettingsChanged(): void {
    const msg: ExtToWebviewMessage = {
      type: 'settingsUpdated',
      settings: readTerminalSettings(),
    };
    for (const entry of this.tabs) {
      if (entry.webviewReady) {
        entry.panel.webview.postMessage(msg);
      }
    }
  }

  public dispose(): void {
    this.runnerManager.dispose();
    for (const entry of Array.from(this.tabs)) {
      entry.panel.dispose();
    }
    this.tabs.clear();
    for (const sub of this.sessionDisposables.values()) {
      sub.dispose();
    }
    this.sessionDisposables.clear();
    for (const session of this.sessions.values()) {
      session.dispose();
    }
    this.sessions.clear();
    this.sessionToTab.clear();
    this.didChangeSessionsEmitter.dispose();
  }

  private createSessionInTab(
    entry: EditorTabEntry,
    profileId?: ShellProfileId,
    options?: { initialCommand?: string; title?: string; cwd?: string },
    insertAtIndex?: number
  ): TerminalSession {
    const settings = readTerminalSettings();
    const id = `session-${this.nextSessionNum++}`;
    const workspaceFolder =
      options?.cwd ||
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
      if (entry.webviewReady) {
        entry.panel.webview.postMessage(msg);
      }
      if (msg.type === 'sessionTitleChanged') {
        if (entry.activeSessionId === msg.sessionId) {
          this.updatePanelTitle(entry);
        }
        this.didChangeSessionsEmitter.fire();
      } else if (msg.type === 'sessionExited') {
        this.didChangeSessionsEmitter.fire();
      }
    });

    this.sessions.set(id, session);
    this.sessionDisposables.set(id, sub);
    this.sessionToTab.set(id, entry);
    if (
      insertAtIndex !== undefined &&
      insertAtIndex >= 0 &&
      insertAtIndex <= entry.sessionIds.length
    ) {
      entry.sessionIds.splice(insertAtIndex, 0, id);
    } else {
      entry.sessionIds.push(id);
    }
    entry.activeSessionId = id;

    return session;
  }

  private restartSession(entry: EditorTabEntry, oldSessionId: string): void {
    const oldSession = this.sessions.get(oldSessionId);
    if (!oldSession) {
      return;
    }
    const idx = entry.sessionIds.indexOf(oldSessionId);
    const { profileId, initialCommand, title, currentCwd } = oldSession;

    this.disposeSingleSession(oldSessionId);
    entry.sessionIds = entry.sessionIds.filter((id) => id !== oldSessionId);

    const replacement = this.createSessionInTab(
      entry,
      profileId,
      {
        initialCommand,
        title: title !== oldSession.shellLabel ? title : undefined,
        cwd: currentCwd,
      },
      idx
    );

    if (entry.webviewReady) {
      this.sendTabSessions(entry);
      entry.panel.webview.postMessage({
        type: 'snapshot',
        snapshot: replacement.getSnapshot(),
      } satisfies ExtToWebviewMessage);
    }
    this.updatePanelTitle(entry);
    this.didChangeSessionsEmitter.fire();
  }

  private updatePanelTitle(entry: EditorTabEntry): void {
    const active = entry.activeSessionId
      ? this.sessions.get(entry.activeSessionId)
      : undefined;
    entry.panel.title = active?.title || 'RTL Terminal';
  }

  private disposeSingleSession(sessionId: string): void {
    this.sessionDisposables.get(sessionId)?.dispose();
    this.sessionDisposables.delete(sessionId);
    this.sessions.get(sessionId)?.dispose();
    this.sessions.delete(sessionId);
    this.sessionToTab.delete(sessionId);
  }

  private disposeTabEntry(entry: EditorTabEntry): void {
    if (!this.tabs.has(entry)) {
      return;
    }
    this.tabs.delete(entry);

    for (const d of entry.disposables) {
      d.dispose();
    }
    entry.disposables = [];

    for (const sessionId of entry.sessionIds) {
      this.disposeSingleSession(sessionId);
    }
    entry.sessionIds = [];
    entry.activeSessionId = null;

    if (this.lastFocusedTab === entry) {
      const remaining = Array.from(this.tabs);
      this.lastFocusedTab =
        remaining.length > 0 ? remaining[remaining.length - 1] : null;
    }

    this.didChangeSessionsEmitter.fire();
  }

  private getTargetTab(): EditorTabEntry | null {
    if (this.lastFocusedTab && this.tabs.has(this.lastFocusedTab)) {
      return this.lastFocusedTab;
    }
    const remaining = Array.from(this.tabs);
    return remaining.length > 0 ? remaining[remaining.length - 1] : null;
  }

  private getTabSessionsMeta(entry: EditorTabEntry) {
    return entry.sessionIds
      .map((id) => this.sessions.get(id)?.getMeta())
      .filter((m): m is NonNullable<typeof m> => Boolean(m));
  }

  private sendTabSessions(entry: EditorTabEntry): void {
    entry.panel.webview.postMessage({
      type: 'sessionsChanged',
      sessions: this.getTabSessionsMeta(entry),
      activeSessionId: entry.activeSessionId,
    } satisfies ExtToWebviewMessage);
  }

  private async handleMessage(
    entry: EditorTabEntry,
    msg: WebviewToExtMessage
  ): Promise<void> {
    switch (msg.type) {
      case 'ready': {
        entry.webviewReady = true;
        if (entry.sessionIds.length === 0) {
          this.createSessionInTab(entry);
          this.didChangeSessionsEmitter.fire();
        }
        const settings = readTerminalSettings();
        const profiles = discoverShellProfiles();
        entry.panel.webview.postMessage({
          type: 'init',
          settings,
          profiles,
          sessions: this.getTabSessionsMeta(entry),
          activeSessionId: entry.activeSessionId,
        } satisfies ExtToWebviewMessage);

        if (entry.activeSessionId) {
          const active = this.sessions.get(entry.activeSessionId);
          if (active) {
            entry.panel.webview.postMessage({
              type: 'snapshot',
              snapshot: active.getSnapshot(),
            } satisfies ExtToWebviewMessage);
          }
        }
        void getInstalledFonts().then((fonts) => {
          if (entry.webviewReady) {
            entry.panel.webview.postMessage({
              type: 'installedFonts',
              fonts,
            } satisfies ExtToWebviewMessage);
          }
        });
        entry.panel.webview.postMessage({
          type: 'runnersState',
          runners: this.runnerManager.getStates(),
        } satisfies ExtToWebviewMessage);
        break;
      }
      case 'createSession': {
        const session = this.createSessionInTab(entry, msg.profileId);
        this.updatePanelTitle(entry);
        this.sendTabSessions(entry);
        entry.panel.webview.postMessage({
          type: 'snapshot',
          snapshot: session.getSnapshot(),
        } satisfies ExtToWebviewMessage);
        this.didChangeSessionsEmitter.fire();
        break;
      }
      case 'closeSession':
        if (entry.sessionIds.includes(msg.sessionId)) {
          this.closeSession(msg.sessionId);
        }
        break;
      case 'switchSession': {
        if (
          entry.sessionIds.includes(msg.sessionId) &&
          this.sessions.has(msg.sessionId)
        ) {
          entry.activeSessionId = msg.sessionId;
          this.updatePanelTitle(entry);
          this.sendTabSessions(entry);
          const target = this.sessions.get(msg.sessionId);
          if (target) {
            entry.panel.webview.postMessage({
              type: 'snapshot',
              snapshot: target.getSnapshot(),
            } satisfies ExtToWebviewMessage);
          }
        }
        break;
      }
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
        await this.openWorkspaceFile(entry, msg.path, msg.line, msg.column);
        break;
      case 'openExternal':
        await vscode.env.openExternal(vscode.Uri.parse(msg.url));
        break;
      case 'browseDirectory': {
        const active = entry.activeSessionId
          ? this.sessions.get(entry.activeSessionId)
          : undefined;
        const fallbackDir =
          active?.currentCwd ||
          vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ||
          process.env.USERPROFILE ||
          process.env.HOME ||
          process.cwd();
        const listing = await listDirectory(msg.path || fallbackDir);
        entry.panel.webview.postMessage({
          type: 'explorerListing',
          listing,
        } satisfies ExtToWebviewMessage);
        break;
      }
      case 'openTerminalInDir':
        this.openEditorTerminal(undefined, {
          cwd: msg.path,
        });
        break;
      case 'cdToDirectory': {
        const targetSession = this.sessions.get(msg.sessionId);
        if (targetSession) {
          targetSession.writeInput(
            formatShellCdCommand(msg.path, targetSession.profileId)
          );
          targetSession.setCwd(msg.path);
        }
        break;
      }
      case 'revealInOs':
        await vscode.commands.executeCommand(
          'revealFileInOS',
          vscode.Uri.file(msg.path)
        );
        break;
      case 'updateSetting': {
        const cfg = vscode.workspace.getConfiguration('rtlTerminal');
        await cfg.update(msg.key, msg.value, vscode.ConfigurationTarget.Global);
        break;
      }
      case 'setFocusContext':
        if (msg.focused) {
          this.lastFocusedTab = entry;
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
        if (entry.sessionIds.includes(msg.sessionId)) {
          this.restartSession(entry, msg.sessionId);
        }
        break;
      case 'runnerStart': {
        const settings = readTerminalSettings();
        const active = entry.activeSessionId
          ? this.sessions.get(entry.activeSessionId)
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
        entry.panel.webview.postMessage({
          type: 'runnerSnapshot',
          runnerId,
          snapshot,
        } satisfies ExtToWebviewMessage);
        entry.panel.webview.postMessage({
          type: 'openRunnerModal',
          runnerId,
        } satisfies ExtToWebviewMessage);
        break;
      }
      case 'runnerStop':
        this.runnerManager.stop(msg.runnerId, msg.force);
        break;
      case 'runnerRestart': {
        const settings = readTerminalSettings();
        const active = entry.activeSessionId
          ? this.sessions.get(entry.activeSessionId)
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
        entry.panel.webview.postMessage({
          type: 'runnerSnapshot',
          runnerId,
          snapshot,
        } satisfies ExtToWebviewMessage);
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
          entry.panel.webview.postMessage({
            type: 'runnerSnapshot',
            runnerId: msg.runnerId,
            snapshot,
          } satisfies ExtToWebviewMessage);
        }
        entry.panel.webview.postMessage({
          type: 'openRunnerModal',
          runnerId: msg.runnerId,
        } satisfies ExtToWebviewMessage);
        break;
      }
    }
  }

  private async openWorkspaceFile(
    entry: EditorTabEntry,
    rawPath: string,
    line?: number,
    column?: number
  ): Promise<void> {
    let resolvedPath: string | undefined;
    if (path.isAbsolute(rawPath)) {
      resolvedPath = path.resolve(rawPath);
    } else {
      const activeCwd = entry.activeSessionId
        ? this.sessions.get(entry.activeSessionId)?.currentCwd
        : undefined;
      const root =
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || activeCwd;
      if (activeCwd) {
        const cwdCandidate = path.resolve(activeCwd, rawPath);
        if (fs.existsSync(cwdCandidate)) {
          resolvedPath = cwdCandidate;
        }
      }
      if (!resolvedPath && root) {
        resolvedPath = path.resolve(root, rawPath);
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
      entry.panel.webview.postMessage({
        type: 'explorerListing',
        listing,
      } satisfies ExtToWebviewMessage);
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
