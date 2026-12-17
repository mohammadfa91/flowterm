import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { ExtToWebviewMessage, WebviewToExtMessage } from '../shared/protocol';

export type HostKind = 'vscode' | 'desktop';

export interface ITerminalTransport {
  readonly hostKind: HostKind;
  postMessage(msg: WebviewToExtMessage): void;
  onMessage(listener: (msg: ExtToWebviewMessage) => void): () => void;
  readClipboard(): Promise<string>;
  writeClipboard(text: string): Promise<void>;
}

function fallbackCopyExecCommand(): void {
  try {
    document.execCommand('copy');
  } catch {
    // Ignore
  }
}

interface VsCodeApi {
  postMessage(msg: WebviewToExtMessage): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let cachedTransport: ITerminalTransport | null = null;

export function getTerminalTransport(): ITerminalTransport {
  if (cachedTransport) {
    return cachedTransport;
  }

  const mockTransport = (window as unknown as { __FLOWTERM_MOCK__?: ITerminalTransport }).__FLOWTERM_MOCK__;
  if (mockTransport) {
    document.documentElement.dataset.host = mockTransport.hostKind;
    cachedTransport = mockTransport;
    return cachedTransport;
  }

  if (typeof acquireVsCodeApi === 'function') {
    document.documentElement.dataset.host = 'vscode';
    const vscode = acquireVsCodeApi();
    cachedTransport = {
      hostKind: 'vscode',
      postMessage(msg) {
        vscode.postMessage(msg);
      },
      onMessage(listener) {
        const handler = (event: MessageEvent<ExtToWebviewMessage>) => {
          listener(event.data);
        };
        window.addEventListener('message', handler);
        return () => window.removeEventListener('message', handler);
      },
      async readClipboard() {
        try {
          return (await navigator.clipboard?.readText()) ?? '';
        } catch {
          return '';
        }
      },
      async writeClipboard(text) {
        if (navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(text);
            return;
          } catch {
            // Fall through to execCommand and extension-host fallback
          }
        }
        fallbackCopyExecCommand();
        vscode.postMessage({ type: 'copyToClipboard', text });
      },
    };
    return cachedTransport;
  }

  document.documentElement.dataset.host = 'desktop';
  const listeners = new Set<(msg: ExtToWebviewMessage) => void>();
  const outboundQueue: WebviewToExtMessage[] = [];
  let listenerReady = false;

  const dispatchInvoke = (msg: WebviewToExtMessage) => {
    void invoke('terminal_message', { msg }).catch((err) => {
      console.error('Tauri terminal_message error:', err);
    });
  };

  void listen<ExtToWebviewMessage>('terminal-event', (event) => {
    for (const fn of listeners) {
      fn(event.payload);
    }
  }).then(() => {
    listenerReady = true;
    while (outboundQueue.length > 0) {
      const queued = outboundQueue.shift()!;
      dispatchInvoke(queued);
    }
  }).catch((err) => {
    console.error('Tauri listen error:', err);
  });

  cachedTransport = {
    hostKind: 'desktop',
    postMessage(msg) {
      if (!listenerReady) {
        outboundQueue.push(msg);
      } else {
        dispatchInvoke(msg);
      }
    },
    onMessage(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async readClipboard() {
      // Never fall back to navigator.clipboard.readText() on Desktop:
      // calling it from http://tauri.localhost triggers the WebView2 permission popup.
      try {
        return await invoke<string>('read_clipboard_text');
      } catch {
        return '';
      }
    },
    async writeClipboard(text) {
      try {
        await invoke<void>('write_clipboard_text', { text });
      } catch {
        fallbackCopyExecCommand();
      }
    },
  };
  return cachedTransport;
}
