import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { spawnPty } from '../src/extension/ptyManager';
import { resolveShellLaunch } from '../src/extension/shellProfiles';
import { TerminalBufferEngine } from '../src/extension/terminalBuffer';

describe('Windows PowerShell PTY + UTF-8 Persian smoke test', () => {
  it('spawns resolved shell, preserves UTF-8 Persian output, and exits cleanly', async () => {
    const launch = resolveShellLaunch('auto', true);
    expect(launch.profile.available).toBe(true);

    const engine = new TerminalBufferEngine(100, 24, 500);
    const pty = spawnPty({
      file: launch.profile.executable,
      args: launch.args,
      cwd: process.cwd(),
      cols: 100,
      rows: 24,
      env: { ...process.env, ...launch.envOverrides } as Record<string, string>,
      extensionPath: path.resolve(__dirname, '..'),
    });

    let chain = Promise.resolve();
    let collected = '';

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        pty.kill();
        reject(new Error(`Timed out waiting for shell output. Collected:\n${collected}`));
      }, 15000);

      pty.onData((chunk) => {
        chain = chain.then(async () => {
          const res = await engine.write(chunk);
          collected = res.viewportLines.map((l) => l.text).join('\n');
          if (collected.includes('گزارش پروژه آماده است')) {
            clearTimeout(timer);
            pty.write('exit\r');
            resolve();
          }
        });
      });

      pty.onExit(() => {
        clearTimeout(timer);
        resolve();
      });

      // Emit a Persian UTF-8 string via PowerShell Write-Output
      setTimeout(() => {
        pty.write('Write-Output "گزارش پروژه آماده است"\r');
      }, 400);
    });

    await chain;
    expect(collected).toContain('گزارش پروژه آماده است');
    pty.kill();
    engine.dispose();
  }, 20000);
});
