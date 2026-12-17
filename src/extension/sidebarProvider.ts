import * as vscode from 'vscode';
import { CustomLauncherConfig, ShellProfileInfo } from '../shared/protocol';
import { discoverShellProfiles } from './shellProfiles';
import {
  ActiveSessionSummary,
  readCustomLaunchers,
  TerminalController,
} from './terminalHost';

export type SidebarNode =
  | { kind: 'openAction' }
  | { kind: 'openBottomAction' }
  | { kind: 'section'; id: 'active' | 'launchers' | 'shells'; label: string }
  | { kind: 'emptyActive' }
  | { kind: 'session'; sessionId: string; summary: ActiveSessionSummary }
  | { kind: 'customLauncher'; launcher: CustomLauncherConfig }
  | { kind: 'shellProfile'; profile: ShellProfileInfo };

export class RtlSidebarProvider implements vscode.TreeDataProvider<SidebarNode> {
  private readonly didChangeTreeDataEmitter = new vscode.EventEmitter<
    SidebarNode | undefined | void
  >();
  public readonly onDidChangeTreeData = this.didChangeTreeDataEmitter.event;

  constructor(private readonly controller: TerminalController) {}

  public refresh(): void {
    this.didChangeTreeDataEmitter.fire();
  }

  public getTreeItem(element: SidebarNode): vscode.TreeItem {
    switch (element.kind) {
      case 'openAction': {
        const item = new vscode.TreeItem(
          'Open New Terminal (Main Window)',
          vscode.TreeItemCollapsibleState.None
        );
        item.iconPath = new vscode.ThemeIcon('terminal');
        item.tooltip = 'Open a new FlowTerm tab in the main editor window';
        item.command = {
          command: 'rtlTerminal.openEditor',
          title: 'Open New Terminal (Main Window)',
        };
        return item;
      }

      case 'openBottomAction': {
        const item = new vscode.TreeItem(
          'Open New Terminal (Bottom Panel)',
          vscode.TreeItemCollapsibleState.None
        );
        item.iconPath = new vscode.ThemeIcon('layout-panel');
        item.tooltip = 'Open a new FlowTerm tab in the bottom panel';
        item.command = {
          command: 'rtlTerminal.openBottomPanel',
          title: 'Open New Terminal (Bottom Panel)',
        };
        return item;
      }

      case 'section': {
        return new vscode.TreeItem(
          element.label,
          vscode.TreeItemCollapsibleState.Expanded
        );
      }

      case 'emptyActive': {
        const item = new vscode.TreeItem(
          'No running terminals',
          vscode.TreeItemCollapsibleState.None
        );
        item.description = 'Click above to launch';
        return item;
      }

      case 'session': {
        const { summary } = element;
        const displayLabel = summary.label || summary.shellLabel;
        const item = new vscode.TreeItem(
          displayLabel,
          vscode.TreeItemCollapsibleState.None
        );
        item.contextValue =
          summary.surfaceKind === 'panel'
            ? 'activeSessionPanel'
            : 'activeSessionEditor';
        item.iconPath = new vscode.ThemeIcon(
          summary.shellLabel.toLowerCase().includes('powershell')
            ? 'terminal-powershell'
            : 'terminal'
        );
        const whereTag = summary.surfaceKind === 'panel' ? 'Bottom Panel' : 'Main Window';
        item.description = summary.exited
          ? `${whereTag} • exited${summary.exitCode !== undefined ? `: ${summary.exitCode}` : ''}`
          : `${whereTag} • ${summary.sessionId}`;
        item.tooltip = `Focus ${displayLabel} (${whereTag})`;
        item.command = {
          command: 'rtlTerminal.focusSession',
          title: 'Focus Terminal Tab',
          arguments: [summary.sessionId],
        };
        return item;
      }

      case 'customLauncher': {
        const { launcher } = element;
        const item = new vscode.TreeItem(
          launcher.label,
          vscode.TreeItemCollapsibleState.None
        );
        item.iconPath = new vscode.ThemeIcon('rocket');
        item.description = launcher.command;
        item.tooltip = `Run "${launcher.command}" in a new FlowTerm editor tab`;
        item.command = {
          command: 'rtlTerminal.runCustomLauncher',
          title: launcher.label,
          arguments: [launcher],
        };
        return item;
      }

      case 'shellProfile': {
        const { profile } = element;
        const item = new vscode.TreeItem(
          profile.label,
          vscode.TreeItemCollapsibleState.None
        );
        item.iconPath = new vscode.ThemeIcon(
          profile.id === 'pwsh' || profile.id === 'powershell'
            ? 'terminal-powershell'
            : 'terminal-bash'
        );
        item.description = 'New Tab';
        item.tooltip = `Launch ${profile.label} (${profile.executable}) in a new editor tab`;
        item.command = {
          command: 'rtlTerminal.openShellProfile',
          title: `Launch ${profile.label}`,
          arguments: [profile.id],
        };
        return item;
      }
    }
  }

  public getChildren(element?: SidebarNode): SidebarNode[] {
    if (!element) {
      const nodes: SidebarNode[] = [
        { kind: 'openAction' },
        { kind: 'openBottomAction' },
        { kind: 'section', id: 'active', label: 'Active Terminals' },
      ];
      if (readCustomLaunchers().length > 0) {
        nodes.push({ kind: 'section', id: 'launchers', label: 'Quick Launch' });
      }
      nodes.push({ kind: 'section', id: 'shells', label: 'Launch Shell' });
      return nodes;
    }

    if (element.kind === 'section' && element.id === 'active') {
      const sessions = this.controller.getActiveSessionsInfo();
      if (sessions.length === 0) {
        return [{ kind: 'emptyActive' }];
      }
      return sessions.map((summary) => ({
        kind: 'session',
        sessionId: summary.sessionId,
        summary,
      }));
    }

    if (element.kind === 'section' && element.id === 'launchers') {
      return readCustomLaunchers().map((launcher) => ({
        kind: 'customLauncher',
        launcher,
      }));
    }

    if (element.kind === 'section' && element.id === 'shells') {
      return discoverShellProfiles()
        .filter((p) => p.available)
        .map((profile) => ({ kind: 'shellProfile', profile }));
    }

    return [];
  }
}
