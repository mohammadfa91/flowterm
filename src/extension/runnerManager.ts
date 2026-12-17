import * as vscode from 'vscode';
import { detectLocalUrl, sanitizeColor } from '../shared/customButtons';
import {
  CustomCommandButton,
  ExtToWebviewMessage,
  RunnerStateSummary,
  TerminalSettings,
  TerminalSnapshot,
} from '../shared/protocol';
import { expandTildePath } from './fileExplorer';
import { TerminalSession } from './terminalSession';

interface RunnerRecord {
  summary: RunnerStateSummary;
  session: TerminalSession | null;
  subscription: vscode.Disposable | null;
}

export class RunnerManager implements vscode.Disposable {
  private readonly runners = new Map<string, RunnerRecord>();
  private nextPtyNum = 1;

  constructor(
    private readonly extensionPath: string,
    private readonly onEvent: (msg: ExtToWebviewMessage) => void
  ) {}

  public startOrFocus(
    button: CustomCommandButton,
    fallbackCwd: string,
    settings: TerminalSettings
  ): { runnerId: string; snapshot: TerminalSnapshot } {
    const runnerId = button.id?.trim() || button.label.trim();
    const existing = this.runners.get(runnerId);

    if (
      existing &&
      existing.session &&
      (existing.summary.status === 'running' ||
        existing.summary.status === 'stopping')
    ) {
      return {
        runnerId,
        snapshot: existing.session.getSnapshot(),
      };
    }

    if (existing) {
      existing.subscription?.dispose();
      existing.session?.dispose();
    }

    const cwd = button.cwd?.trim()
      ? expandTildePath(button.cwd.trim())
      : fallbackCwd;
    const color = sanitizeColor(button.color);
    const sessionId = `runner-${this.nextPtyNum++}`;
    const session = new TerminalSession(
      sessionId,
      settings.defaultShell,
      settings,
      this.extensionPath,
      cwd,
      100,
      28,
      {
        runnerCommand: button.command,
        customTitle: button.label,
      }
    );

    const record: RunnerRecord = {
      summary: {
        runnerId,
        label: button.label,
        command: button.command,
        color,
        cwd,
        status: 'running',
        startedAt: Date.now(),
        exitCode: undefined,
        detectedUrl: undefined,
      },
      session,
      subscription: null,
    };

    const scanUrl = (texts: string[]) => {
      if (record.summary.detectedUrl) {
        return;
      }
      for (const text of texts) {
        const found = detectLocalUrl(text);
        if (found) {
          record.summary = { ...record.summary, detectedUrl: found };
          this.broadcastStates();
          this.onEvent({
            type: 'toastNotification',
            level: 'success',
            title: `Runner Ready: ${record.summary.label}`,
            body: `Listening on ${found}`,
            url: found,
          });
          break;
        }
      }
    };

    record.subscription = session.subscribe((msg) => {
      if (msg.type === 'committedAppend') {
        scanUrl(msg.lines.map((l) => l.text));
        scanUrl(msg.viewportLines.map((l) => l.text));
        this.onEvent({
          type: 'runnerCommittedAppend',
          runnerId,
          lines: msg.lines,
          viewportLines: msg.viewportLines,
          cursorX: msg.cursorX,
          cursorY: msg.cursorY,
          cursorVisible: msg.cursorVisible,
          bracketedPasteMode: msg.bracketedPasteMode,
          isAlternateScreen: msg.isAlternateScreen,
          cols: msg.cols,
          rows: msg.rows,
        });
      } else if (msg.type === 'viewportUpdate') {
        scanUrl(msg.viewportLines.map((l) => l.text));
        this.onEvent({
          type: 'runnerViewportUpdate',
          runnerId,
          viewportLines: msg.viewportLines,
          cursorX: msg.cursorX,
          cursorY: msg.cursorY,
          cursorVisible: msg.cursorVisible,
          bracketedPasteMode: msg.bracketedPasteMode,
          isAlternateScreen: msg.isAlternateScreen,
          cols: msg.cols,
          rows: msg.rows,
        });
      } else if (msg.type === 'clearView') {
        this.onEvent({ type: 'runnerClearView', runnerId });
      } else if (msg.type === 'sessionExited') {
        const wasStopping = record.summary.status === 'stopping';
        const elapsedMs = record.summary.startedAt
          ? Math.max(0, Date.now() - record.summary.startedAt)
          : 0;
        record.summary = {
          ...record.summary,
          status: 'exited',
          exitCode: msg.exitCode,
        };
        this.broadcastStates();
        if (!wasStopping && (msg.exitCode !== 0 || elapsedMs >= 5000)) {
          const sec = Math.floor(elapsedMs / 1000);
          const durText = sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
          this.onEvent({
            type: 'toastNotification',
            level: msg.exitCode === 0 ? 'info' : 'error',
            title:
              msg.exitCode === 0
                ? `Runner Exited: ${record.summary.label}`
                : `Runner Failed (${msg.exitCode}): ${record.summary.label}`,
            body: `${record.summary.command} ended after ${durText}`,
          });
        }
      }
    });

    this.runners.set(runnerId, record);
    this.broadcastStates();

    return {
      runnerId,
      snapshot: session.getSnapshot(),
    };
  }

  public stop(runnerId: string, force = false): void {
    const record = this.runners.get(runnerId);
    if (!record || !record.session) {
      return;
    }

    if (!force && record.summary.status === 'running') {
      record.summary = { ...record.summary, status: 'stopping' };
      record.session.writeInput('\x03');
      this.broadcastStates();
      return;
    }

    if (
      record.summary.status === 'running' ||
      record.summary.status === 'stopping'
    ) {
      record.subscription?.dispose();
      record.subscription = null;
      record.session.dispose();
      record.session = null;
      record.summary = {
        ...record.summary,
        status: 'exited',
        exitCode: record.summary.exitCode ?? 130,
      };
      this.broadcastStates();
    }
  }

  public restart(
    button: CustomCommandButton,
    fallbackCwd: string,
    settings: TerminalSettings
  ): { runnerId: string; snapshot: TerminalSnapshot } {
    const runnerId = button.id?.trim() || button.label.trim();
    const existing = this.runners.get(runnerId);
    if (existing) {
      existing.subscription?.dispose();
      existing.subscription = null;
      existing.session?.dispose();
      existing.session = null;
      this.runners.delete(runnerId);
    }
    return this.startOrFocus(button, fallbackCwd, settings);
  }

  public writeInput(runnerId: string, data: string): void {
    const record = this.runners.get(runnerId);
    if (
      record?.session &&
      (record.summary.status === 'running' ||
        record.summary.status === 'stopping')
    ) {
      record.session.writeInput(data);
    }
  }

  public clear(runnerId: string): void {
    const record = this.runners.get(runnerId);
    if (record?.session) {
      record.session.clear();
      this.onEvent({ type: 'runnerClearView', runnerId });
      this.onEvent({
        type: 'runnerSnapshot',
        runnerId,
        snapshot: record.session.getSnapshot(),
      });
    }
  }

  public getSnapshot(runnerId: string): TerminalSnapshot | null {
    const record = this.runners.get(runnerId);
    return record?.session ? record.session.getSnapshot() : null;
  }

  public getStates(): Record<string, RunnerStateSummary> {
    const out: Record<string, RunnerStateSummary> = {};
    for (const [id, record] of this.runners.entries()) {
      out[id] = record.summary;
    }
    return out;
  }

  public dispose(): void {
    for (const record of this.runners.values()) {
      record.subscription?.dispose();
      record.session?.dispose();
    }
    this.runners.clear();
  }

  private broadcastStates(): void {
    this.onEvent({
      type: 'runnersState',
      runners: this.getStates(),
    });
  }
}
