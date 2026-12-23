import * as vscode from 'vscode';
import {
  ExtToWebviewMessage,
  RenderedLine,
  SessionMeta,
  ShellProfileId,
  TerminalSettings,
  TerminalSnapshot,
} from '../shared/protocol';
import {
  extractCommandAfterPrompt,
  extractPromptCwd,
  extractSubmittedCommandName,
  formatTabTitle,
  isBareShellPromptLine,
  isShellProcessName,
  normalizeOscTitle,
  shortShellName,
} from '../shared/tabTitle';
import { IPtyHandle, spawnPty } from './ptyManager';
import { resolveRunnerLaunch, resolveShellLaunch } from './shellProfiles';
import { updateSyncOutputState } from './syncOutput';
import { BufferUpdateResult, TerminalBufferEngine } from './terminalBuffer';

export type SessionEventListener = (msg: ExtToWebviewMessage) => void;

function buildViewportSignature(update: BufferUpdateResult): string {
  const rowSig = update.viewportLines
    .map((line: RenderedLine) => {
      const spanSig = line.spans
        .map(
          (s) =>
            `${s.fg ?? ''},${s.bg ?? ''},${s.bold ? 1 : 0},${s.dim ? 1 : 0},${s.inverse ? 1 : 0}:${s.text}`
        )
        .join('|');
      return spanSig;
    })
    .join('\n');

  return `${update.isAlternateScreen ? 1 : 0}:${update.cursorVisible ? 1 : 0}:${update.bracketedPasteMode ? 1 : 0}:${update.cols}x${update.rows}:${update.cursorX},${update.cursorY}\n${rowSig}`;
}

export class TerminalSession {
  public readonly sessionId: string;
  public readonly profileId: ShellProfileId;
  public readonly shellLabel: string;
  public title: string;
  public currentCwd: string;
  public readonly initialCommand?: string;
  public exited = false;
  public exitCode: number | undefined;

  private readonly pty: IPtyHandle;
  private readonly buffer: TerminalBufferEngine;
  private readonly listeners = new Set<SessionEventListener>();
  private batchTimer: NodeJS.Timeout | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private syncSafetyTimer: NodeJS.Timeout | null = null;
  private initialCommandTimer: NodeJS.Timeout | null = null;
  private initialCommandSent = false;
  private disposed = false;
  private pendingRawData = '';
  private syncActive = false;
  private syncCarry = '';
  private pendingWriteChain: Promise<void> = Promise.resolve();
  private lastUpdate: BufferUpdateResult | null = null;
  private pendingCommitted: BufferUpdateResult['newlyCommitted'] = [];
  private pendingSnapshot = false;
  private lastViewportSignature: string | null = null;
  private readonly defaultShellName: string;
  private readonly hasCustomTitle: boolean;
  private oscProcessName: string | null = null;
  private submittedCommand: string | null = null;
  private lastEmittedActiveProc: string | null = null;
  private activeCommandStarted: { command: string; startedAt: number } | null = null;
  private atShellPrompt = true;
  private lastIsAlternateScreen = false;
  private inputLineBuffer = '';

  constructor(
    sessionId: string,
    requestedProfile: ShellProfileId,
    settings: TerminalSettings,
    extensionPath: string,
    cwd: string,
    cols = 100,
    rows = 30,
    options?: {
      initialCommand?: string;
      customTitle?: string;
      runnerCommand?: string;
    }
  ) {
    this.sessionId = sessionId;
    const launch = options?.runnerCommand
      ? resolveRunnerLaunch(
          requestedProfile,
          options.runnerCommand,
          settings.forceUtf8OnWindows
        )
      : resolveShellLaunch(requestedProfile, settings.forceUtf8OnWindows);
    this.profileId = launch.profile.id;
    this.shellLabel = launch.profile.label;
    this.currentCwd = cwd;
    this.initialCommand = options?.runnerCommand
      ? undefined
      : options?.initialCommand;
    this.defaultShellName = shortShellName(this.profileId, this.shellLabel);
    this.hasCustomTitle = Boolean(options?.customTitle);
    this.title =
      options?.customTitle || formatTabTitle(this.defaultShellName, cwd);

    this.buffer = new TerminalBufferEngine(
      cols,
      rows,
      settings.scrollbackLines
    );

    this.buffer.onTitleChange((rawTitle) => {
      if (this.hasCustomTitle) {
        return;
      }
      const normalized = normalizeOscTitle(rawTitle);
      if (!normalized) {
        return;
      }
      this.oscProcessName = normalized;
      if (isShellProcessName(normalized, this.defaultShellName)) {
        this.submittedCommand = null;
        this.emitCompletedCommandIfAny();
      }
      this.refreshTitle();
    });

    this.buffer.onCwdChange((cwdPath) => {
      if (cwdPath && cwdPath !== this.currentCwd) {
        this.currentCwd = cwdPath;
        this.refreshTitle();
      }
    });

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === 'string') {
        env[k] = v;
      }
    }
    Object.assign(env, launch.envOverrides);

    this.pty = spawnPty({
      file: launch.profile.executable,
      args: launch.args,
      cwd,
      cols,
      rows,
      env,
      extensionPath,
    });

    this.buffer.onData((reply) => {
      if (!this.exited && !this.disposed) {
        this.pty.write(reply);
      }
    });

    this.pty.onData((chunk) => {
      if (this.initialCommand && !this.initialCommandSent) {
        this.initialCommandSent = true;
        const cmdToRun = this.initialCommand
          .replace(/\r\n/g, '\n')
          .replace(/\n/g, '\r');
        this.initialCommandTimer = setTimeout(() => {
          this.initialCommandTimer = null;
          if (!this.disposed && !this.exited) {
            this.writeInput(cmdToRun + '\r');
          }
        }, 350);
      }
      const nextSync = updateSyncOutputState(
        this.syncActive,
        chunk,
        this.syncCarry
      );
      this.syncActive = nextSync.active;
      this.syncCarry = nextSync.carry;
      this.pendingRawData += chunk;

      if (nextSync.sawEnd) {
        this.clearTimer('batch');
        this.drainPendingRawData(true);
      } else {
        this.scheduleBatchDrain();
      }
    });

    this.pty.onExit((code) => {
      this.exited = true;
      this.exitCode = code;
      this.clearTimer('batch');
      this.clearTimer('syncSafety');
      this.syncActive = false;
      this.drainPendingRawData(true);
      this.pendingWriteChain = this.pendingWriteChain.then(() => {
        this.flushNow();
        this.broadcast({
          type: 'sessionExited',
          sessionId: this.sessionId,
          exitCode: code,
        });
      });
    });
  }

  public getActiveProcessName(): string {
    if (this.hasCustomTitle) {
      return this.title;
    }
    const oscIsShell = isShellProcessName(
      this.oscProcessName,
      this.defaultShellName
    );
    return this.oscProcessName && !oscIsShell
      ? this.oscProcessName
      : this.submittedCommand || this.oscProcessName || this.defaultShellName;
  }

  public getMeta(): SessionMeta {
    return {
      sessionId: this.sessionId,
      title: this.title,
      shellLabel: this.shellLabel,
      profileId: this.profileId,
      activeProcess: this.getActiveProcessName(),
      cwd: this.currentCwd,
      exited: this.exited,
      exitCode: this.exitCode,
    };
  }

  public getSnapshot(): TerminalSnapshot {
    const snap = this.buffer.getSnapshot();
    return {
      sessionId: this.sessionId,
      title: this.title,
      shellLabel: this.shellLabel,
      activeProcess: this.getActiveProcessName(),
      cwd: this.currentCwd,
      isAlternateScreen: snap.isAlternateScreen,
      cols: snap.cols,
      rows: snap.rows,
      cursorX: snap.cursorX,
      cursorY: snap.cursorY,
      cursorVisible: snap.cursorVisible,
      bracketedPasteMode: snap.bracketedPasteMode,
      committedLines: snap.committedLines,
      viewportLines: snap.viewportLines,
      exitCode: this.exitCode,
    };
  }

  public subscribe(listener: SessionEventListener): vscode.Disposable {
    this.listeners.add(listener);
    return new vscode.Disposable(() => {
      this.listeners.delete(listener);
    });
  }

  public setCwd(cwd: string): void {
    const trimmed = cwd.trim();
    if (!trimmed) {
      return;
    }
    this.currentCwd = trimmed;
    this.refreshTitle();
  }

  public writeInput(data: string): void {
    if (!this.exited) {
      this.trackInputForTitle(data);
      this.pty.write(data);
    }
  }

  public resize(cols: number, rows: number): void {
    const safeCols = Math.max(20, Math.min(500, Math.floor(cols)));
    const safeRows = Math.max(5, Math.min(200, Math.floor(rows)));
    this.pendingWriteChain = this.pendingWriteChain.then(() => {
      if (safeCols === this.buffer.cols && safeRows === this.buffer.rows) {
        return;
      }
      this.pty.resize(safeCols, safeRows);
      const res = this.buffer.resize(safeCols, safeRows);
      this.pendingCommitted = [];
      this.pendingSnapshot = true;
      this.lastUpdate = res;
      this.flushNow();
    });
  }

  public clear(): void {
    this.buffer.clear();
    this.pendingCommitted = [];
    this.pendingSnapshot = false;
    this.lastUpdate = null;
    this.lastViewportSignature = null;
    this.broadcast({ type: 'clearView', sessionId: this.sessionId });
    this.broadcast({ type: 'snapshot', snapshot: this.getSnapshot() });
  }

  public dispose(): void {
    this.disposed = true;
    if (this.initialCommandTimer) {
      clearTimeout(this.initialCommandTimer);
      this.initialCommandTimer = null;
    }
    this.clearTimer('batch');
    this.clearTimer('flush');
    this.clearTimer('syncSafety');
    this.listeners.clear();
    this.pty.kill();
    this.buffer.dispose();
  }

  private clearTimer(kind: 'batch' | 'flush' | 'syncSafety'): void {
    if (kind === 'batch' && this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    } else if (kind === 'flush' && this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    } else if (kind === 'syncSafety' && this.syncSafetyTimer) {
      clearTimeout(this.syncSafetyTimer);
      this.syncSafetyTimer = null;
    }
  }

  private scheduleBatchDrain(): void {
    if (this.batchTimer) {
      return;
    }
    this.batchTimer = setTimeout(() => {
      this.batchTimer = null;
      this.drainPendingRawData(false);
    }, 8);
  }

  private drainPendingRawData(flushImmediately: boolean): void {
    if (!this.pendingRawData) {
      if (flushImmediately && !this.syncActive) {
        this.clearTimer('syncSafety');
        this.clearTimer('flush');
        this.flushNow();
      }
      return;
    }

    const batch = this.pendingRawData;
    this.pendingRawData = '';

    this.pendingWriteChain = this.pendingWriteChain.then(async () => {
      const res = await this.buffer.write(batch);
      this.lastIsAlternateScreen = res.isAlternateScreen;
      if (!res.isAlternateScreen && !this.hasCustomTitle) {
        const cursorText = res.viewportLines[res.cursorY]?.text ?? '';
        const promptCwd = extractPromptCwd(cursorText);
        if (promptCwd && isBareShellPromptLine(cursorText)) {
          this.currentCwd = promptCwd;
          this.atShellPrompt = true;
          this.submittedCommand = null;
          this.emitCompletedCommandIfAny();
          if (
            this.oscProcessName &&
            !isShellProcessName(this.oscProcessName, this.defaultShellName)
          ) {
            this.oscProcessName = null;
          }
          this.refreshTitle();
        } else if (promptCwd && !this.submittedCommand) {
          this.currentCwd = promptCwd;
          this.refreshTitle();
        }
      }
      if (res.needsSnapshot) {
        this.pendingCommitted = [];
        this.pendingSnapshot = true;
      } else if (res.newlyCommitted.length > 0 && !this.pendingSnapshot) {
        this.pendingCommitted.push(...res.newlyCommitted);
      }
      this.lastUpdate = res;

      if (this.syncActive) {
        this.armSyncSafetyTimer();
        return;
      }

      this.clearTimer('syncSafety');
      if (flushImmediately) {
        this.clearTimer('flush');
        this.flushNow();
      } else {
        this.scheduleFlush();
      }
    });
  }

  private armSyncSafetyTimer(): void {
    if (this.syncSafetyTimer) {
      return;
    }
    this.syncSafetyTimer = setTimeout(() => {
      this.syncSafetyTimer = null;
      this.syncActive = false;
      this.flushNow();
    }, 150);
  }

  private scheduleFlush(): void {
    if (this.flushTimer) {
      return;
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushNow();
    }, 16);
  }

  private flushNow(): void {
    const update = this.lastUpdate;
    if (!update && this.pendingCommitted.length === 0 && !this.pendingSnapshot) {
      return;
    }
    const committed = this.pendingCommitted;
    const sendSnapshot = this.pendingSnapshot || Boolean(update?.needsSnapshot);
    this.pendingCommitted = [];
    this.pendingSnapshot = false;
    this.lastUpdate = null;

    if (!update) {
      return;
    }

    const signature = buildViewportSignature(update);
    if (sendSnapshot) {
      this.lastViewportSignature = signature;
      this.broadcast({
        type: 'snapshot',
        snapshot: this.getSnapshot(),
      });
    } else if (committed.length > 0) {
      this.lastViewportSignature = signature;
      this.broadcast({
        type: 'committedAppend',
        sessionId: this.sessionId,
        lines: committed,
        viewportLines: update.viewportLines,
        cursorX: update.cursorX,
        cursorY: update.cursorY,
        cursorVisible: update.cursorVisible,
        bracketedPasteMode: update.bracketedPasteMode,
        isAlternateScreen: update.isAlternateScreen,
        cols: update.cols,
        rows: update.rows,
      });
    } else if (signature !== this.lastViewportSignature) {
      this.lastViewportSignature = signature;
      this.broadcast({
        type: 'viewportUpdate',
        sessionId: this.sessionId,
        viewportLines: update.viewportLines,
        cursorX: update.cursorX,
        cursorY: update.cursorY,
        cursorVisible: update.cursorVisible,
        bracketedPasteMode: update.bracketedPasteMode,
        isAlternateScreen: update.isAlternateScreen,
        cols: update.cols,
        rows: update.rows,
      });
    }
  }

  private trackInputForTitle(data: string): void {
    if (this.hasCustomTitle) {
      return;
    }
    // Strip ANSI CSI / OSC sequences before tracking printable typed commands.
    const cleaned = data
      .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
      .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
      .replace(/\x1b./g, '');

    for (const ch of cleaned) {
      if (ch === '\r' || ch === '\n') {
        if (this.atShellPrompt && !this.lastIsAlternateScreen) {
          let cmd = extractSubmittedCommandName(this.inputLineBuffer);
          if (!cmd) {
            // Support Up-Arrow / shell history execution or pasted commands where
            // raw keystrokes did not contain the command text.
            const snap = this.buffer.getSnapshot();
            const curLine = snap.viewportLines[snap.cursorY]?.text ?? '';
            cmd = extractCommandAfterPrompt(curLine);
          }
          if (cmd) {
            this.submittedCommand = cmd;
            this.activeCommandStarted = { command: cmd, startedAt: Date.now() };
            this.atShellPrompt = false;
            this.refreshTitle();
          }
        }
        this.inputLineBuffer = '';
      } else if (ch === '\x7f' || ch === '\x08') {
        this.inputLineBuffer = this.inputLineBuffer.slice(0, -1);
      } else if (ch === '\x03' || ch === '\x15') {
        this.inputLineBuffer = '';
      } else if (ch >= ' ') {
        this.inputLineBuffer += ch;
      }
    }
  }

  private emitCompletedCommandIfAny(): void {
    const pending = this.activeCommandStarted;
    if (!pending) {
      return;
    }
    this.activeCommandStarted = null;
    this.broadcast({
      type: 'commandCompleted',
      sessionId: this.sessionId,
      command: pending.command,
      durationMs: Math.max(0, Date.now() - pending.startedAt),
      title: this.title,
    });
  }

  private refreshTitle(): void {
    if (this.hasCustomTitle) {
      return;
    }
    const activeProc = this.getActiveProcessName();

    const nextTitle = formatTabTitle(activeProc, this.currentCwd);
    if (nextTitle !== this.title || activeProc !== this.lastEmittedActiveProc) {
      this.title = nextTitle;
      this.lastEmittedActiveProc = activeProc;
      this.broadcast({
        type: 'sessionTitleChanged',
        sessionId: this.sessionId,
        title: nextTitle,
        cwd: this.currentCwd,
        activeProcess: activeProc,
      });
    }
  }

  private broadcast(msg: ExtToWebviewMessage): void {
    for (const listener of this.listeners) {
      listener(msg);
    }
  }
}
