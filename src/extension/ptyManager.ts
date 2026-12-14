import * as cp from 'node:child_process';
import * as path from 'node:path';
import * as readline from 'node:readline';

export interface IPtyHandle {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  onData(listener: (data: string) => void): void;
  onExit(listener: (exitCode: number) => void): void;
}

export interface PtySpawnOptions {
  file: string;
  args: string[];
  cwd: string;
  cols: number;
  rows: number;
  env: Record<string, string>;
  extensionPath: string;
}

function tryLoadInProcessPty(): typeof import('@lydell/node-pty') | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@lydell/node-pty') as typeof import('@lydell/node-pty');
  } catch {
    return null;
  }
}

function spawnWithConptyPreference(
  ptyLib: typeof import('@lydell/node-pty'),
  options: PtySpawnOptions
): import('@lydell/node-pty').IPty {
  const baseOpts: import('@lydell/node-pty').IWindowsPtyForkOptions = {
    name: 'xterm-256color',
    cols: options.cols,
    rows: options.rows,
    cwd: options.cwd,
    env: options.env,
  };
  if (process.platform === 'win32') {
    try {
      return ptyLib.spawn(options.file, options.args, {
        ...baseOpts,
        useConptyDll: true,
      });
    } catch {
      // Fallback to default Windows inbox ConPTY if bundled conpty.dll fails to load.
    }
  }
  return ptyLib.spawn(options.file, options.args, baseOpts);
}

export function spawnPty(options: PtySpawnOptions): IPtyHandle {
  const inProcess = tryLoadInProcessPty();
  if (inProcess) {
    try {
      const ptyProcess = spawnWithConptyPreference(inProcess, options);

      return {
        write: (data) => ptyProcess.write(data),
        resize: (cols, rows) => {
          try {
            ptyProcess.resize(Math.max(2, cols), Math.max(1, rows));
          } catch {
            // Ignore resize on exited process
          }
        },
        kill: () => {
          try {
            ptyProcess.kill();
          } catch {
            // Ignore
          }
        },
        onData: (listener) => {
          ptyProcess.onData(listener);
        },
        onExit: (listener) => {
          ptyProcess.onExit(({ exitCode }) => listener(exitCode));
        },
      };
    } catch {
      // Fall through to Node sidecar fallback
    }
  }

  return spawnViaSidecar(options);
}

function spawnViaSidecar(options: PtySpawnOptions): IPtyHandle {
  const hostScript = path.join(options.extensionPath, 'dist', 'ptyHost.cjs');
  const nodeExec = process.platform === 'win32' ? 'node.exe' : 'node';
  const child = cp.spawn(nodeExec, [hostScript], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const dataListeners: Array<(data: string) => void> = [];
  const exitListeners: Array<(exitCode: number) => void> = [];
  let exited = false;

  const emitExit = (code: number) => {
    if (exited) {
      return;
    }
    exited = true;
    for (const fn of exitListeners) {
      fn(code);
    }
  };

  const rl = readline.createInterface({
    input: child.stdout,
    crlfDelay: Infinity,
  });

  rl.on('line', (line) => {
    if (!line.trim()) {
      return;
    }
    try {
      const msg = JSON.parse(line) as
        | { type: 'data'; data: string }
        | { type: 'exit'; exitCode: number }
        | { type: 'error'; message: string };
      if (msg.type === 'data') {
        for (const fn of dataListeners) {
          fn(msg.data);
        }
      } else if (msg.type === 'exit') {
        emitExit(msg.exitCode ?? 0);
      } else if (msg.type === 'error') {
        for (const fn of dataListeners) {
          fn(`\r\n[RTL Terminal PTY Error]: ${msg.message}\r\n`);
        }
        emitExit(1);
      }
    } catch {
      // Ignore malformed line
    }
  });

  child.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    if (text.trim()) {
      for (const fn of dataListeners) {
        fn(`\r\n[PTY Host stderr]: ${text}\r\n`);
      }
    }
  });

  child.on('exit', (code) => {
    emitExit(code ?? 0);
  });

  const send = (payload: unknown) => {
    if (!exited && child.stdin.writable) {
      child.stdin.write(JSON.stringify(payload) + '\n');
    }
  };

  send({
    type: 'spawn',
    file: options.file,
    args: options.args,
    cwd: options.cwd,
    cols: options.cols,
    rows: options.rows,
    env: options.env,
  });

  return {
    write: (data) => send({ type: 'write', data }),
    resize: (cols, rows) =>
      send({
        type: 'resize',
        cols: Math.max(2, cols),
        rows: Math.max(1, rows),
      }),
    kill: () => {
      send({ type: 'kill' });
      setTimeout(() => {
        if (!exited) {
          child.kill();
        }
      }, 300);
    },
    onData: (listener) => dataListeners.push(listener),
    onExit: (listener) => exitListeners.push(listener),
  };
}
