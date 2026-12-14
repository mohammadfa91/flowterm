import * as readline from 'node:readline';

// Minimal JSON-line sidecar process wrapping @lydell/node-pty in case Electron's
// Extension Host ABI cannot load the native addon directly.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pty = require('@lydell/node-pty') as typeof import('@lydell/node-pty');

interface SpawnRequest {
  type: 'spawn';
  file: string;
  args: string[];
  cwd: string;
  cols: number;
  rows: number;
  env: Record<string, string>;
}

type HostRequest =
  | SpawnRequest
  | { type: 'write'; data: string }
  | { type: 'resize'; cols: number; rows: number }
  | { type: 'kill' };

let term: import('@lydell/node-pty').IPty | null = null;

function send(msg: unknown): void {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  if (!line.trim()) {
    return;
  }
  let req: HostRequest;
  try {
    req = JSON.parse(line) as HostRequest;
  } catch {
    return;
  }

  if (req.type === 'spawn') {
    try {
      const baseOpts: import('@lydell/node-pty').IWindowsPtyForkOptions = {
        name: 'xterm-256color',
        cols: req.cols,
        rows: req.rows,
        cwd: req.cwd,
        env: req.env,
      };
      if (process.platform === 'win32') {
        try {
          term = pty.spawn(req.file, req.args, {
            ...baseOpts,
            useConptyDll: true,
          });
        } catch {
          term = pty.spawn(req.file, req.args, baseOpts);
        }
      } else {
        term = pty.spawn(req.file, req.args, baseOpts);
      }
      term.onData((data) => send({ type: 'data', data }));
      term.onExit(({ exitCode, signal }) => {
        send({ type: 'exit', exitCode, signal });
        process.exit(0);
      });
      send({ type: 'ready' });
    } catch (err) {
      send({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
      process.exit(1);
    }
  } else if (req.type === 'write' && term) {
    term.write(req.data);
  } else if (req.type === 'resize' && term) {
    try {
      term.resize(req.cols, req.rows);
    } catch {
      // Ignore transient resize errors
    }
  } else if (req.type === 'kill') {
    if (term) {
      try {
        term.kill();
      } catch {
        // Ignore
      }
    }
    process.exit(0);
  }
});

rl.on('close', () => {
  if (term) {
    try {
      term.kill();
    } catch {
      // Ignore
    }
  }
  process.exit(0);
});
