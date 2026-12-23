import * as vscode from 'vscode';
import { CustomLauncherConfig, ShellProfileId } from '../shared/protocol';
import { RtlSidebarProvider, SidebarNode } from './sidebarProvider';
import { TerminalController } from './terminalHost';

export function activate(context: vscode.ExtensionContext): void {
  const controller = new TerminalController(context);
  const sidebarProvider = new RtlSidebarProvider(controller);

  context.subscriptions.push(controller);
  context.subscriptions.push(
    controller.onDidChangeSessions(() => sidebarProvider.refresh())
  );
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('rtlTerminal.sidebarView', sidebarProvider),
    vscode.window.registerWebviewViewProvider('rtlTerminal.bottomView', controller, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('rtlTerminal.openEditor', () => {
      controller.openEditorTerminal();
    }),
    vscode.commands.registerCommand('rtlTerminal.openBottomPanel', () => {
      controller.openBottomTerminal();
    }),
    vscode.commands.registerCommand(
      'rtlTerminal.moveToBottomPanel',
      (node?: SidebarNode) => {
        const sid =
          node && node.kind === 'session' ? node.sessionId : undefined;
        controller.moveSessionSurface(sid, 'panel');
      }
    ),
    vscode.commands.registerCommand(
      'rtlTerminal.moveToMainArea',
      (node?: SidebarNode) => {
        const sid =
          node && node.kind === 'session' ? node.sessionId : undefined;
        controller.moveSessionSurface(sid, 'editor');
      }
    ),
    vscode.commands.registerCommand(
      'rtlTerminal.openShellProfile',
      (profileId?: ShellProfileId) => {
        controller.openEditorTerminal(profileId);
      }
    ),
    vscode.commands.registerCommand(
      'rtlTerminal.runCustomLauncher',
      (launcher?: CustomLauncherConfig) => {
        if (!launcher?.command) {
          return;
        }
        controller.openEditorTerminal(launcher.shell, {
          initialCommand: launcher.command,
          title: launcher.label,
        });
      }
    ),
    vscode.commands.registerCommand(
      'rtlTerminal.focusSession',
      (sessionId: string) => {
        if (sessionId) {
          controller.focusSession(sessionId);
        }
      }
    ),
    vscode.commands.registerCommand(
      'rtlTerminal.closeSessionFromTree',
      (node?: SidebarNode) => {
        if (node && node.kind === 'session') {
          controller.closeSession(node.sessionId);
        }
      }
    ),
    vscode.commands.registerCommand('rtlTerminal.refreshSidebar', () => {
      sidebarProvider.refresh();
    }),
    vscode.commands.registerCommand('rtlTerminal.newSession', () => {
      controller.openEditorTerminal();
    }),
    vscode.commands.registerCommand('rtlTerminal.toggleDirection', () => {
      controller.broadcastCommand({ type: 'cycleDirection' });
    }),
    vscode.commands.registerCommand('rtlTerminal.toggleInputMode', () => {
      controller.broadcastCommand({ type: 'toggleInputMode' });
    }),
    vscode.commands.registerCommand('rtlTerminal.clear', () => {
      controller.clearActiveSession();
    }),
    vscode.commands.registerCommand(
      'rtlTerminal.runFile',
      async (resource?: vscode.Uri) => {
        const targetUri =
          resource instanceof vscode.Uri
            ? resource
            : vscode.window.activeTextEditor?.document.uri;
        if (!targetUri || targetUri.scheme !== 'file') {
          void vscode.window.showWarningMessage(
            'Open or select a local script file to run in FlowTerm.'
          );
          return;
        }
        await controller.runFileInTerminal(targetUri.fsPath);
      }
    )
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('rtlTerminal')) {
        controller.notifySettingsChanged(e);
        sidebarProvider.refresh();
      }
    })
  );
}

export function deactivate(): void {
  // Disposed via context.subscriptions
}
