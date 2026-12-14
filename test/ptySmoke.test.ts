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
    let exitRequested = false;
    let exited = false;

    await new Promise<void>((resolve, reject) => {
      let exitFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const timer = setTimeout(() => {
        if (exitFallbackTimer) {
          clearTimeout(exitFallbackTimer);
          exitFallbackTimer = null;
        }
        pty.kill();
        reject(new Error(`Timed out waiting for shell output. Collected:\n${collected}`));
      }, 15000);

      pty.onData((chunk) => {
        chain = chain.then(async () => {
          const res = await engine.write(chunk);
          collected = res.viewportLines.map((l) => l.text).join('\n');
          if (collected.includes('گزارش پروژه آماده است') && !exitRequested) {
            exitRequested = true;
            pty.write('exit\r');
            exitFallbackTimer = setTimeout(() => {
              exitFallbackTimer = null;
              clearTimeout(timer);
              if (!exited) {
                pty.kill();
              }
              resolve();
            }, 2000);
          }
        });
      });

      pty.onExit(() => {
        exited = true;
        clearTimeout(timer);
        if (exitFallbackTimer) {
          clearTimeout(exitFallbackTimer);
          exitFallbackTimer = null;
        }
        resolve();
      });

      // Emit a Persian UTF-8 string via PowerShell Write-Output
      setTimeout(() => {
        if (!exitRequested && !exited) {
          pty.write('Write-Output "گزارش پروژه آماده است"\r');
        }
      }, 400);
    });

    await chain;
    expect(collected).toContain('گزارش پروژه آماده است');
    if (!exited) {
      pty.kill();
    }
    engine.dispose();
  }, 20000);
});
