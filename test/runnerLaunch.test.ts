import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { spawnPty } from '../src/extension/ptyManager';
import { resolveRunnerLaunch } from '../src/extension/shellProfiles';
import { TerminalBufferEngine } from '../src/extension/terminalBuffer';

describe('resolveRunnerLaunch and PTY runner execution', () => {
  it('builds non-interactive runner launch arguments for configured shells', () => {
    const pwshLaunch = resolveRunnerLaunch('powershell', 'Write-Output "hi"', true);
    expect(pwshLaunch.args).toContain('-Command');
    expect(pwshLaunch.args.join(' ')).toContain('Write-Output "hi"');

    const cmdLaunch = resolveRunnerLaunch('cmd', 'echo 1\necho 2', true);
    expect(cmdLaunch.args).toEqual(['/d', '/c', 'echo 1 & echo 2']);
  });

  it('runs a runner command in a dedicated PTY and exits with code 0', async () => {
    const launch = resolveRunnerLaunch(
      'auto',
      'Write-Output "RUNNER_OK_Persian_تست"',
      true
    );
    const engine = new TerminalBufferEngine(100, 20, 500);
    const pty = spawnPty({
      file: launch.profile.executable,
      args: launch.args,
      cwd: process.cwd(),
      cols: 100,
      rows: 20,
      env: { ...process.env, ...launch.envOverrides } as Record<string, string>,
      extensionPath: path.resolve(__dirname, '..'),
    });

    let chain = Promise.resolve();
    let output = '';

    const exitCode = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        pty.kill();
        reject(new Error(`Runner timed out. Output:\n${output}`));
      }, 15000);

      pty.onData((chunk) => {
        chain = chain.then(async () => {
          const res = await engine.write(chunk);
          output = res.viewportLines.map((l) => l.text).join('\n');
        });
      });

      pty.onExit((code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });

    await chain;
    expect(exitCode).toBe(0);
    expect(output).toContain('RUNNER_OK_Persian_تست');
    engine.dispose();
  }, 20000);
});
