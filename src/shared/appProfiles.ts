import {
  AppAutoProfile,
  CustomCommandButton,
  DirectionMode,
  InputMode,
  TerminalSettings,
} from './protocol';
import { getButtonId } from './customButtons';

export interface PerTabViewOverride {
  directionMode?: DirectionMode;
  inputMode?: InputMode;
  bidiIsolateTokens?: boolean;
  persianFontFamily?: string;
  monoFontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
}

export interface EffectivePaneSettings {
  directionMode: DirectionMode;
  inputMode: InputMode;
  bidiIsolateTokens: boolean;
  persianFontFamily: string;
  monoFontFamily: string;
  fontSize: number;
  lineHeight: number;
  matchedProfile: AppAutoProfile | null;
}

export function createStarterAppProfiles(): AppAutoProfile[] {
  return [
    {
      id: `profile-agy-${Date.now()}`,
      name: 'Antigravity CLI (agy)',
      enabled: true,
      matchProcess: 'agy, agy.cmd',
      direction: 'auto',
      bidiIsolateTokens: true,
      lineHeight: 1.15,
    },
  ];
}

export function createTemplateAppProfile(
  kind: 'agy' | 'python' | 'ssh'
): AppAutoProfile {
  const stamp = Date.now();
  if (kind === 'agy') {
    return {
      id: `profile-agy-${stamp}`,
      name: 'Antigravity CLI (agy)',
      enabled: true,
      matchProcess: 'agy, agy.cmd',
      direction: 'auto',
      inputMode: 'direct',
      bidiIsolateTokens: true,
      lineHeight: 1.15,
    };
  }
  if (kind === 'python') {
    return {
      id: `profile-python-${stamp}`,
      name: 'Python / Logs',
      enabled: true,
      matchProcess: 'python, python3, pytest, uvicorn',
      direction: 'ltr',
      inputMode: 'direct',
      lineHeight: 1.05,
    };
  }
  return {
    id: `profile-ssh-${stamp}`,
    name: 'SSH / Remote Shell',
    enabled: true,
    matchProcess: 'ssh, wsl, bash',
    direction: 'auto',
    bidiIsolateTokens: true,
  };
}

export function sanitizeAppProfiles(raw: unknown): AppAutoProfile[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: AppAutoProfile[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') {
      continue;
    }
    const candidate = item as Partial<AppAutoProfile>;
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    const matchProcess =
      typeof candidate.matchProcess === 'string'
        ? candidate.matchProcess.trim()
        : '';
    if (!name || (!matchProcess && !candidate.matchCwd?.trim())) {
      continue;
    }
    let id =
      typeof candidate.id === 'string' && candidate.id.trim()
        ? candidate.id.trim()
        : `profile-${i}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    while (seenIds.has(id)) {
      id = `${id}-${i}`;
    }
    seenIds.add(id);

    const visibleButtonIds = Array.isArray(candidate.visibleButtonIds)
      ? candidate.visibleButtonIds
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .map((v) => v.trim())
      : undefined;

    out.push({
      id,
      name,
      enabled: candidate.enabled !== false,
      matchProcess,
      ...(typeof candidate.matchCwd === 'string' && candidate.matchCwd.trim()
        ? { matchCwd: candidate.matchCwd.trim() }
        : {}),
      ...(candidate.direction === 'auto' ||
      candidate.direction === 'rtl' ||
      candidate.direction === 'ltr'
        ? { direction: candidate.direction }
        : {}),
      ...(candidate.inputMode === 'direct' || candidate.inputMode === 'composer'
        ? { inputMode: candidate.inputMode }
        : {}),
      ...(typeof candidate.bidiIsolateTokens === 'boolean'
        ? { bidiIsolateTokens: candidate.bidiIsolateTokens }
        : {}),
      ...(typeof candidate.persianFontFamily === 'string' &&
      candidate.persianFontFamily.trim()
        ? { persianFontFamily: candidate.persianFontFamily.trim() }
        : {}),
      ...(typeof candidate.monoFontFamily === 'string' &&
      candidate.monoFontFamily.trim()
        ? { monoFontFamily: candidate.monoFontFamily.trim() }
        : {}),
      ...(typeof candidate.fontSize === 'number' &&
      Number.isFinite(candidate.fontSize)
        ? { fontSize: Math.max(10, Math.min(28, candidate.fontSize)) }
        : {}),
      ...(typeof candidate.lineHeight === 'number' &&
      Number.isFinite(candidate.lineHeight)
        ? {
            lineHeight: Number(
              Math.max(1.0, Math.min(2.5, candidate.lineHeight)).toFixed(2)
            ),
          }
        : {}),
      ...(visibleButtonIds && visibleButtonIds.length > 0
        ? { visibleButtonIds }
        : {}),
      ...(candidate.hideButtonsWhenInactive === true &&
      visibleButtonIds &&
      visibleButtonIds.length > 0
        ? { hideButtonsWhenInactive: true }
        : {}),
    });
  }
  return out;
}

export function parseProcessPatterns(raw: string): string[] {
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function stripWindowsExeSuffix(name: string): string {
  return name.replace(/\.(?:exe|cmd|bat|ps1)$/i, '');
}

function matchSinglePattern(target: string, pattern: string): boolean {
  const normTarget = target.trim().toLowerCase();
  const normPattern = pattern.trim().toLowerCase();
  if (!normTarget || !normPattern) {
    return false;
  }
  if (normPattern.includes('*')) {
    const escaped = normPattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`, 'i').test(normTarget);
  }
  if (normTarget === normPattern) {
    return true;
  }
  const strippedTarget = stripWindowsExeSuffix(normTarget);
  const strippedPattern = stripWindowsExeSuffix(normPattern);
  if (strippedTarget === strippedPattern) {
    return true;
  }
  // Match compound OSC titles / full paths like "agy - ProjectName" or "C:\bin\agy.cmd"
  const escaped = strippedPattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`, 'i').test(
    strippedTarget
  );
}

/**
 * Finds the highest-priority enabled App Auto-Profile matching the active
 * foreground process name (and optional CWD substring).
 */
export function matchAppAutoProfile(
  profiles: readonly AppAutoProfile[] | undefined,
  activeProcess: string | undefined,
  cwd: string | undefined
): AppAutoProfile | null {
  if (!profiles || profiles.length === 0) {
    return null;
  }
  const proc = (activeProcess ?? '').trim();
  const normCwd = (cwd ?? '').trim().toLowerCase();

  for (const profile of profiles) {
    if (profile.enabled === false) {
      continue;
    }
    const patterns = parseProcessPatterns(profile.matchProcess);
    if (patterns.length > 0) {
      if (!proc || !patterns.some((pat) => matchSinglePattern(proc, pat))) {
        continue;
      }
    }
    const cwdNeedle = profile.matchCwd?.trim().toLowerCase();
    if (cwdNeedle && (!normCwd || !normCwd.includes(cwdNeedle))) {
      continue;
    }
    if (patterns.length === 0 && !cwdNeedle) {
      continue;
    }
    return profile;
  }
  return null;
}

/**
 * Computes effective terminal presentation settings with strict 3-layer priority:
 * Global Defaults -> Matched App Auto Profile -> Manual Per-Tab/Pane Override.
 */
export function resolveEffectivePaneSettings(
  base: TerminalSettings,
  matchedProfile: AppAutoProfile | null,
  tabOverride?: PerTabViewOverride
): EffectivePaneSettings {
  return {
    directionMode:
      tabOverride?.directionMode ??
      matchedProfile?.direction ??
      base.defaultDirection,
    inputMode:
      tabOverride?.inputMode ??
      matchedProfile?.inputMode ??
      base.defaultInputMode,
    bidiIsolateTokens:
      tabOverride?.bidiIsolateTokens ??
      matchedProfile?.bidiIsolateTokens ??
      base.bidiIsolateTokens,
    persianFontFamily:
      tabOverride?.persianFontFamily ??
      matchedProfile?.persianFontFamily ??
      base.persianFontFamily,
    monoFontFamily:
      tabOverride?.monoFontFamily ??
      matchedProfile?.monoFontFamily ??
      base.monoFontFamily,
    fontSize:
      tabOverride?.fontSize ?? matchedProfile?.fontSize ?? base.fontSize,
    lineHeight:
      tabOverride?.lineHeight ??
      matchedProfile?.lineHeight ??
      base.lineHeight,
    matchedProfile,
  };
}

/**
 * Migrates legacy profile-side `visibleButtonIds` / `hideButtonsWhenInactive`
 * into button-side `visibility: 'profiles'` + `profileIds`.
 * Returns `{ settings, migrated }` without mutating inputs.
 */
export function migrateLegacyButtonVisibility(
  settings: TerminalSettings
): { settings: TerminalSettings; migrated: boolean } {
  const profiles = settings.appProfiles ?? [];
  const hasLegacy = profiles.some(
    (p) => Array.isArray(p.visibleButtonIds) && p.visibleButtonIds.length > 0
  );
  if (!hasLegacy) {
    return { settings, migrated: false };
  }

  const buttons = settings.customButtons.map((b) => ({
    ...b,
    ...(b.profileIds ? { profileIds: [...b.profileIds] } : {}),
  }));

  const nextProfiles = profiles.map((profile) => {
    const legacyIds = profile.visibleButtonIds;
    if (!legacyIds || legacyIds.length === 0) {
      return profile;
    }
    const allowed = new Set(legacyIds.map((s) => s.trim().toLowerCase()));
    for (let idx = 0; idx < buttons.length; idx++) {
      const btn = buttons[idx];
      const computedId = getButtonId(btn, idx).toLowerCase();
      const labelKey = btn.label.trim().toLowerCase();
      if (!allowed.has(computedId) && !allowed.has(labelKey)) {
        continue;
      }
      if (btn.visibility === 'always' || btn.visibility === 'defaultOnly') {
        continue;
      }
      const existingIds = new Set(btn.profileIds ?? []);
      existingIds.add(profile.id);
      buttons[idx] = {
        ...btn,
        visibility: 'profiles',
        profileIds: Array.from(existingIds),
      };
    }

    const { visibleButtonIds: _v, hideButtonsWhenInactive: _h, ...rest } = profile;
    return rest;
  });

  return {
    settings: {
      ...settings,
      customButtons: buttons,
      appProfiles: nextProfiles,
    },
    migrated: true,
  };
}

/**
 * Checks whether a single button is visible for the currently matched profile.
 * - Button-side `visibility`:
 *   - `'always'` (or unset): always shown
 *   - `'defaultOnly'`: shown only when no profile is matched
 *   - `'profiles'`: shown only when `matchedProfile` matches one of `profileIds`
 * - Legacy fallback: if a button has no `visibility` set and an active/other
 *   profile still carries `visibleButtonIds`, honor those rules.
 */
export function isButtonVisibleForProfile(
  btn: CustomCommandButton,
  computedId: string,
  matchedProfile: AppAutoProfile | null,
  allProfiles?: readonly AppAutoProfile[]
): boolean {
  if (btn.visibility === 'defaultOnly') {
    return matchedProfile === null;
  }
  if (btn.visibility === 'profiles') {
    if (!matchedProfile || !btn.profileIds || btn.profileIds.length === 0) {
      return false;
    }
    const idLower = matchedProfile.id.toLowerCase();
    const nameLower = matchedProfile.name.trim().toLowerCase();
    return btn.profileIds.some((pid) => {
      const key = pid.trim().toLowerCase();
      return key === idLower || key === nameLower;
    });
  }
  if (btn.visibility === 'always') {
    return true;
  }

  // Legacy fallback for unmigrated profile-side rules
  const filterList = matchedProfile?.visibleButtonIds;
  if (filterList && filterList.length > 0) {
    const allowed = new Set(filterList.map((s) => s.trim().toLowerCase()));
    return (
      allowed.has(computedId.toLowerCase()) ||
      allowed.has(btn.label.trim().toLowerCase())
    );
  }
  if (allProfiles && allProfiles.length > 0) {
    for (const profile of allProfiles) {
      if (
        profile.enabled === false ||
        profile.id === matchedProfile?.id ||
        !profile.hideButtonsWhenInactive ||
        !profile.visibleButtonIds ||
        profile.visibleButtonIds.length === 0
      ) {
        continue;
      }
      const hidden = new Set(
        profile.visibleButtonIds.map((s) => s.trim().toLowerCase())
      );
      if (
        hidden.has(computedId.toLowerCase()) ||
        hidden.has(btn.label.trim().toLowerCase())
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Filters right-dock custom command buttons using button-side visibility rules
 * (with seamless fallback for legacy profile-side `visibleButtonIds`).
 */
export function filterButtonsForProfile(
  buttons: readonly CustomCommandButton[],
  matchedProfile: AppAutoProfile | null,
  allProfiles?: readonly AppAutoProfile[]
): Array<{ btn: CustomCommandButton; idx: number; id: string }> {
  return buttons
    .map((btn, idx) => ({
      btn,
      idx,
      id: getButtonId(btn, idx),
    }))
    .filter(({ btn, id }) =>
      isButtonVisibleForProfile(btn, id, matchedProfile, allProfiles)
    );
}
