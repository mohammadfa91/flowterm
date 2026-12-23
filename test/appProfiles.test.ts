import { describe, expect, it } from 'vitest';
import {
  filterButtonsForProfile,
  matchAppAutoProfile,
  migrateLegacyButtonVisibility,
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
    expect(
      matchAppAutoProfile(active, 'agy - FlowTerm', 'E:\\Project')?.id
    ).toBe('agy-rule');
    expect(
      matchAppAutoProfile(active, 'C:\\Users\\me\\bin\\agy.cmd', 'E:\\Project')
        ?.id
    ).toBe('agy-rule');
    expect(matchAppAutoProfile(active, 'claude.exe', 'E:\\Project')?.id).toBe(
      'agy-rule'
    );
    expect(matchAppAutoProfile(active, 'powershell', 'E:\\Project')).toBeNull();
    expect(
      matchAppAutoProfile(active, 'Windows PowerShell', 'E:\\Project')
    ).toBeNull();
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

  it('hides exclusive profile buttons when no profile is matched or an unfiltered profile is active', () => {
    const agyExclusive: AppAutoProfile = {
      id: 'agy',
      name: 'Antigravity',
      matchProcess: 'agy',
      visibleButtonIds: ['btn-resume'],
      hideButtonsWhenInactive: true,
    };
    const agyDisabled: AppAutoProfile = {
      id: 'agy-off',
      name: 'Disabled',
      enabled: false,
      matchProcess: 'other',
      visibleButtonIds: ['btn-build'],
      hideButtonsWhenInactive: true,
    };
    const sshUnfiltered: AppAutoProfile = {
      id: 'ssh',
      name: 'SSH',
      matchProcess: 'ssh',
    };
    const profiles = [agyExclusive, agyDisabled, sshUnfiltered];

    // No profile matched -> hides btn-resume (exclusive to agy), keeps btn-build (agy-off is disabled)
    expect(
      filterButtonsForProfile(BASE_SETTINGS.customButtons, null, profiles).map(
        (x) => x.btn.label
      )
    ).toEqual(['Build']);

    // Unfiltered profile matched -> still hides btn-resume from inactive exclusive profile
    expect(
      filterButtonsForProfile(
        BASE_SETTINGS.customButtons,
        sshUnfiltered,
        profiles
      ).map((x) => x.btn.label)
    ).toEqual(['Build']);

    // Exclusive profile itself matched -> shows only its selected buttons
    expect(
      filterButtonsForProfile(
        BASE_SETTINGS.customButtons,
        agyExclusive,
        profiles
      ).map((x) => x.btn.label)
    ).toEqual(['/resume']);

    // sanitizeAppProfiles keeps hideButtonsWhenInactive only when visibleButtonIds is non-empty
    const sanitized = sanitizeAppProfiles([
      {
        id: 'p1',
        name: 'A',
        matchProcess: 'agy',
        visibleButtonIds: ['btn-resume'],
        hideButtonsWhenInactive: true,
      },
      {
        id: 'p2',
        name: 'B',
        matchProcess: 'node',
        hideButtonsWhenInactive: true,
      },
    ]);
    expect(sanitized[0].hideButtonsWhenInactive).toBe(true);
    expect(sanitized[1].hideButtonsWhenInactive).toBeUndefined();
  });

  it('supports button-side visibility (always, defaultOnly, profiles) and migrates legacy rules', () => {
    const agyProfile: AppAutoProfile = {
      id: 'prof-agy',
      name: 'Antigravity CLI (agy)',
      matchProcess: 'agy',
    };
    const pyProfile: AppAutoProfile = {
      id: 'prof-py',
      name: 'Python',
      matchProcess: 'python',
    };
    const buttons = [
      { label: 'Proxy', command: 'proxy', visibility: 'always' as const },
      { label: 'AGY', command: 'agy', visibility: 'defaultOnly' as const },
      {
        label: '/resume',
        command: '/resume',
        visibility: 'profiles' as const,
        profileIds: ['prof-agy'],
      },
      {
        label: 'Run Py',
        command: 'pytest',
        visibility: 'profiles' as const,
        profileIds: ['prof-py'],
      },
    ];

    // Normal shell (no profile matched)
    expect(
      filterButtonsForProfile(buttons, null, [agyProfile, pyProfile]).map(
        (x) => x.btn.label
      )
    ).toEqual(['Proxy', 'AGY']);

    // AGY active
    expect(
      filterButtonsForProfile(buttons, agyProfile, [agyProfile, pyProfile]).map(
        (x) => x.btn.label
      )
    ).toEqual(['Proxy', '/resume']);

    // Python active
    expect(
      filterButtonsForProfile(buttons, pyProfile, [agyProfile, pyProfile]).map(
        (x) => x.btn.label
      )
    ).toEqual(['Proxy', 'Run Py']);

    // Migration from legacy profile-side visibleButtonIds
    const legacySettings: TerminalSettings = {
      ...BASE_SETTINGS,
      customButtons: [
        { label: 'Proxy', command: 'proxy' },
        { label: 'AGY Resume', command: '/resume' },
      ],
      appProfiles: [
        {
          id: 'prof-agy',
          name: 'Antigravity CLI (agy)',
          matchProcess: 'agy',
          visibleButtonIds: ['btn-1-AGY Resume'],
          hideButtonsWhenInactive: true,
        },
      ],
    };
    const { settings: migrated, migrated: didMigrate } =
      migrateLegacyButtonVisibility(legacySettings);
    expect(didMigrate).toBe(true);
    expect(migrated.customButtons[0].visibility).toBeUndefined();
    expect(migrated.customButtons[1].visibility).toBe('profiles');
    expect(migrated.customButtons[1].profileIds).toEqual(['prof-agy']);
    expect(migrated.appProfiles?.[0].visibleButtonIds).toBeUndefined();
    expect(migrated.appProfiles?.[0].hideButtonsWhenInactive).toBeUndefined();
  });
});
