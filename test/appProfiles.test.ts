import { describe, expect, it } from 'vitest';
import {
  filterButtonsForProfile,
  matchAppAutoProfile,
  resolveEffectivePaneSettings,
  sanitizeAppProfiles,
} from '../src/shared/appProfiles';
import { AppAutoProfile, TerminalSettings } from '../src/shared/protocol';

const BASE_SETTINGS: TerminalSettings = {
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
  customButtons: [
    { id: 'btn-resume', label: '/resume', command: '/resume' },
    { id: 'btn-build', label: 'Build', command: 'npm run build' },
  ],
  appProfiles: [],
};

describe('appProfiles helpers', () => {
  it('sanitizes profiles and matches commands case-insensitively with exe/cmd suffix tolerance', () => {
    const cleaned = sanitizeAppProfiles([
      {
        id: 'agy-rule',
        name: 'Antigravity',
        matchProcess: 'agy, claude.cmd',
        direction: 'auto',
        inputMode: 'composer',
        lineHeight: 1.25,
        visibleButtonIds: ['btn-resume'],
      },
      {
        name: 'MissingMatch',
        matchProcess: '',
      },
      {
        id: 'disabled-rule',
        name: 'Disabled',
        enabled: false,
        matchProcess: 'agy',
      },
    ]);

    expect(cleaned).toHaveLength(2);
    const active = [cleaned[1], cleaned[0]]; // disabled first shouldn't block agy-rule
    expect(matchAppAutoProfile(active, 'agy.cmd', 'E:\\Project')?.id).toBe(
      'agy-rule'
    );
    expect(matchAppAutoProfile(active, 'claude.exe', 'E:\\Project')?.id).toBe(
      'agy-rule'
    );
    expect(matchAppAutoProfile(active, 'powershell', 'E:\\Project')).toBeNull();
  });

  it('layers Global -> Matched App Profile -> Manual Per-Tab Override in strict priority', () => {
    const matched: AppAutoProfile = {
      id: 'py',
      name: 'Python',
      matchProcess: 'python',
      direction: 'ltr',
      inputMode: 'composer',
      fontSize: 16,
      lineHeight: 1.3,
    };

    const profileOnly = resolveEffectivePaneSettings(BASE_SETTINGS, matched);
    expect(profileOnly.directionMode).toBe('ltr');
    expect(profileOnly.inputMode).toBe('composer');
    expect(profileOnly.fontSize).toBe(16);
    expect(profileOnly.lineHeight).toBe(1.3);

    const withTabOverride = resolveEffectivePaneSettings(BASE_SETTINGS, matched, {
      directionMode: 'rtl',
      inputMode: 'direct',
    });
    expect(withTabOverride.directionMode).toBe('rtl');
    expect(withTabOverride.inputMode).toBe('direct');
    expect(withTabOverride.fontSize).toBe(16);
  });

  it('filters custom command buttons by visibleButtonIds when profile specifies them', () => {
    const profile: AppAutoProfile = {
      id: 'agy',
      name: 'Antigravity',
      matchProcess: 'agy',
      visibleButtonIds: ['btn-resume'],
    };
    const filtered = filterButtonsForProfile(BASE_SETTINGS.customButtons, profile);
    expect(filtered.map((x) => x.btn.label)).toEqual(['/resume']);

    const unfiltered = filterButtonsForProfile(BASE_SETTINGS.customButtons, null);
    expect(unfiltered.map((x) => x.btn.label)).toEqual(['/resume', 'Build']);
  });
});
