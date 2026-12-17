import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  loadSharedSettings,
  saveSharedSettings,
} from '../src/extension/sharedConfig';
import { TerminalSettings } from '../src/shared/protocol';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

const FALLBACK: TerminalSettings = {
  defaultShell: 'auto',
  defaultDirection: 'auto',
  defaultInputMode: 'direct',
  persianFontFamily: "'Vazir', sans-serif",
  monoFontFamily: "'Bahnschrift Light Condensed', monospace",
  fontSize: 14,
  lineHeight: 1.1,
  forceUtf8OnWindows: true,
  bidiIsolateTokens: true,
  scrollbackLines: 5000,
  toastOnLongCommandSec: 10,
  toastOnRunnerEvents: true,
  customButtons: [],
  appProfiles: [],
};

describe('sharedConfig persistence', () => {
  it('initializes config.json from fallback on first load and reloads shared edits cleanly', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'rtl-cfg-'));
    tempDirs.push(tmp);
    const cfgPath = path.join(tmp, '.flowterm', 'config.json');

    const initial = loadSharedSettings(FALLBACK, cfgPath);
    expect(initial.fontSize).toBe(14);
    expect(fs.existsSync(cfgPath)).toBe(true);

    saveSharedSettings(
      {
        ...initial,
        fontSize: 16,
        toastOnLongCommandSec: 20,
        appProfiles: [
          {
            id: 'p1',
            name: 'Antigravity',
            matchProcess: 'agy',
            direction: 'auto',
          },
        ],
      },
      cfgPath
    );

    const reloaded = loadSharedSettings(FALLBACK, cfgPath);
    expect(reloaded.fontSize).toBe(16);
    expect(reloaded.toastOnLongCommandSec).toBe(20);
    expect(reloaded.appProfiles).toHaveLength(1);
    expect(reloaded.appProfiles?.[0].name).toBe('Antigravity');
  });

  it('migrates legacy .rtl-terminal/config.json to .flowterm/config.json', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'flowterm-mig-'));
    tempDirs.push(tmp);
    const legacyPath = path.join(tmp, '.rtl-terminal', 'config.json');
    const targetPath = path.join(tmp, '.flowterm', 'config.json');

    saveSharedSettings({ ...FALLBACK, fontSize: 19 }, legacyPath);
    const migrated = loadSharedSettings(FALLBACK, targetPath);

    expect(migrated.fontSize).toBe(19);
    expect(fs.existsSync(targetPath)).toBe(true);
  });
});
