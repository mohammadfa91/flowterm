import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  migrateLegacyButtonVisibility,
  sanitizeAppProfiles,
} from '../shared/appProfiles';
import { sanitizeCustomButtons } from '../shared/customButtons';
import {
  DirectionMode,
  InputMode,
  ShellProfileId,
  TerminalSettings,
} from '../shared/protocol';

export function getSharedConfigPath(homeDir: string = os.homedir()): string {
  return path.join(homeDir, '.flowterm', 'config.json');
}

export function getLegacySharedConfigPath(homeDir: string = os.homedir()): string {
  return path.join(homeDir, '.rtl-terminal', 'config.json');
}

export function sanitizeTerminalSettings(
  raw: Partial<TerminalSettings>,
  fallback: TerminalSettings
): TerminalSettings {
  const validShells = new Set<ShellProfileId>([
    'auto',
    'pwsh',
    'powershell',
    'cmd',
    'wsl',
    'gitbash',
    'bash',
    'zsh',
  ]);
  const validDirs = new Set<DirectionMode>(['auto', 'rtl', 'ltr']);
  const validModes = new Set<InputMode>(['direct', 'composer']);

  return {
    defaultShell:
      raw.defaultShell && validShells.has(raw.defaultShell)
        ? raw.defaultShell
        : fallback.defaultShell,
    defaultDirection:
      raw.defaultDirection && validDirs.has(raw.defaultDirection)
        ? raw.defaultDirection
        : fallback.defaultDirection,
    defaultInputMode:
      raw.defaultInputMode && validModes.has(raw.defaultInputMode)
        ? raw.defaultInputMode
        : fallback.defaultInputMode,
    persianFontFamily:
      typeof raw.persianFontFamily === 'string' && raw.persianFontFamily.trim()
        ? raw.persianFontFamily
        : fallback.persianFontFamily,
    monoFontFamily:
      typeof raw.monoFontFamily === 'string' && raw.monoFontFamily.trim()
        ? raw.monoFontFamily
        : fallback.monoFontFamily,
    fontSize:
      typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)
        ? Math.max(10, Math.min(28, raw.fontSize))
        : fallback.fontSize,
    lineHeight:
      typeof raw.lineHeight === 'number' && Number.isFinite(raw.lineHeight)
        ? Math.max(1.0, Math.min(2.5, raw.lineHeight))
        : fallback.lineHeight,
    forceUtf8OnWindows:
      typeof raw.forceUtf8OnWindows === 'boolean'
        ? raw.forceUtf8OnWindows
        : fallback.forceUtf8OnWindows,
    bidiIsolateTokens:
      typeof raw.bidiIsolateTokens === 'boolean'
        ? raw.bidiIsolateTokens
        : fallback.bidiIsolateTokens,
    scrollbackLines:
      typeof raw.scrollbackLines === 'number' && Number.isFinite(raw.scrollbackLines)
        ? Math.max(500, Math.min(50000, Math.round(raw.scrollbackLines)))
        : fallback.scrollbackLines,
    toastOnLongCommandSec:
      typeof raw.toastOnLongCommandSec === 'number' &&
      Number.isFinite(raw.toastOnLongCommandSec)
        ? Math.max(0, Math.min(3600, Math.round(raw.toastOnLongCommandSec)))
        : (fallback.toastOnLongCommandSec ?? 10),
    toastOnRunnerEvents:
      typeof raw.toastOnRunnerEvents === 'boolean'
        ? raw.toastOnRunnerEvents
        : (fallback.toastOnRunnerEvents ?? true),
    customButtons: Array.isArray(raw.customButtons)
      ? sanitizeCustomButtons(raw.customButtons)
      : fallback.customButtons,
    appProfiles: Array.isArray(raw.appProfiles)
      ? sanitizeAppProfiles(raw.appProfiles)
      : (fallback.appProfiles ?? []),
  };
}

/**
 * Loads `~/.flowterm/config.json` merged onto VS Code settings fallback,
 * migrating automatically from legacy `~/.rtl-terminal/config.json` if present.
 * If neither file exists yet, writes the initial fallback so Desktop and VS Code
 * immediately share identical settings.
 */
export function loadSharedSettings(
  fallback: TerminalSettings,
  configPath: string = getSharedConfigPath()
): TerminalSettings {
  try {
    if (fs.existsSync(configPath)) {
      const text = fs.readFileSync(configPath, 'utf8');
      const parsed = JSON.parse(text) as Partial<TerminalSettings>;
      const sanitized = sanitizeTerminalSettings(parsed, fallback);
      const { settings: migrated, migrated: didMigrate } =
        migrateLegacyButtonVisibility(sanitized);
      if (didMigrate) {
        saveSharedSettings(migrated, configPath);
      }
      return migrated;
    }
    const baseDir = path.dirname(configPath);
    const legacyPath =
      path.basename(baseDir) === '.flowterm'
        ? path.join(path.dirname(baseDir), '.rtl-terminal', 'config.json')
        : getLegacySharedConfigPath();
    if (fs.existsSync(legacyPath)) {
      const text = fs.readFileSync(legacyPath, 'utf8');
      const parsed = JSON.parse(text) as Partial<TerminalSettings>;
      const sanitized = sanitizeTerminalSettings(parsed, fallback);
      const { settings: migrated } = migrateLegacyButtonVisibility(sanitized);
      saveSharedSettings(migrated, configPath);
      return migrated;
    }
    saveSharedSettings(fallback, configPath);
  } catch {
    // Fall back to VS Code settings if file is unreadable/corrupt
  }
  return fallback;
}

export function saveSharedSettings(
  settings: TerminalSettings,
  configPath: string = getSharedConfigPath()
): void {
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(settings, null, 2), 'utf8');
  } catch {
    // Ignore disk write errors
  }
}
