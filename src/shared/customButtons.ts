import { CustomCommandButton } from './protocol';

export const DEFAULT_BUTTON_COLOR = '#1d4ed8';

export const BUTTON_COLOR_PRESETS = [
  '#1d4ed8',
  '#1e3a8a',
  '#0369a1',
  '#0e7490',
  '#0f766e',
  '#047857',
  '#15803d',
  '#3f6212',
  '#3730a3',
  '#5b21b6',
  '#6b21a8',
  '#86198f',
  '#9d174d',
  '#9f1239',
  '#9a3412',
  '#a16207',
];

const HEX_3_RE = /^#([0-9a-fA-F]{3})$/;
const HEX_6_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Normalizes `#RGB` and `#RRGGBB` hex colors, falling back to `DEFAULT_BUTTON_COLOR`.
 */
export function sanitizeColor(raw: unknown): string {
  if (typeof raw !== 'string') {
    return DEFAULT_BUTTON_COLOR;
  }
  const trimmed = raw.trim();
  if (HEX_6_RE.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  const m3 = HEX_3_RE.exec(trimmed);
  if (m3) {
    const [r, g, b] = m3[1].toLowerCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return DEFAULT_BUTTON_COLOR;
}

/**
 * Returns a stable identifier for a custom command or runner button.
 */
export function getButtonId(button: CustomCommandButton, index: number): string {
  const explicit = typeof button.id === 'string' ? button.id.trim() : '';
  return explicit || `btn-${index}-${button.label.trim()}`;
}

/**
 * Extracts the first local dev server URL (localhost / 127.0.0.1 / 0.0.0.0) if present.
 */
export function detectLocalUrl(text: string): string | undefined {
  const match =
    /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d+(?:\/[^\s"'<>)]*)?/i.exec(
      text
    );
  return match?.[0];
}

/**
 * Filters and normalizes custom command button entries from configuration.
 */
export function sanitizeCustomButtons(raw: unknown): CustomCommandButton[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: CustomCommandButton[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const candidate = item as CustomCommandButton;
    if (
      typeof candidate.label !== 'string' ||
      typeof candidate.command !== 'string'
    ) {
      continue;
    }
    const label = candidate.label.trim();
    const command = candidate.command.trim();
    if (!label || !command) {
      continue;
    }
    const id =
      typeof candidate.id === 'string' && candidate.id.trim()
        ? candidate.id.trim()
        : undefined;
    const cwd =
      typeof candidate.cwd === 'string' && candidate.cwd.trim()
        ? candidate.cwd.trim()
        : undefined;
    const rawVis = candidate.visibility;
    const profileIds = Array.isArray(candidate.profileIds)
      ? Array.from(
          new Set(
            candidate.profileIds
              .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
              .map((v) => v.trim())
          )
        )
      : [];
    const visibility =
      rawVis === 'defaultOnly'
        ? 'defaultOnly'
        : rawVis === 'profiles' && profileIds.length > 0
          ? 'profiles'
          : undefined;
    result.push({
      ...(id ? { id } : {}),
      label,
      command,
      color: sanitizeColor(candidate.color),
      submit: candidate.submit !== false,
      mode: candidate.mode === 'runner' ? 'runner' : 'send',
      ...(cwd ? { cwd } : {}),
      ...(visibility ? { visibility } : {}),
      ...(visibility === 'profiles' ? { profileIds } : {}),
    });
  }
  return result;
}

/**
 * Picks dark or white text based on WCAG relative luminance of a hex background.
 */
export function reorderCustomButtons<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number
): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Picks dark or white text based on WCAG relative luminance of a hex background.
 */
export function getContrastTextColor(hexColor: string): '#111111' | '#ffffff' {
  const hex = sanitizeColor(hexColor);
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  const luminance =
    0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.42 ? '#111111' : '#ffffff';
}

/**
 * Formats a button's command for PTY submission.
 * When multi-line:
 * - `useBracketedPaste = true`: wraps in `\x1b[200~...\x1b[201~` (for TUIs / readline)
 * - `useBracketedPaste = false`: joins lines with `\r` so shells like Windows PowerShell
 *   execute each line sequentially in exact order.
 */
export function formatButtonCommand(
  button: CustomCommandButton,
  useBracketedPaste = true,
  isWindowsConpty = false
): string {
  const normalized = button.command.replace(/\r\n/g, '\n');
  const shouldSubmit = button.submit !== false;
  if (!normalized.includes('\n')) {
    return shouldSubmit ? `${normalized}\r` : normalized;
  }
  if (useBracketedPaste) {
    const body = isWindowsConpty ? normalized.replace(/\n/g, '\r') : normalized;
    const payload = `\x1b[200~${body}\x1b[201~`;
    return shouldSubmit ? `${payload}\r` : payload;
  }
  const sequential = normalized.replace(/\n/g, '\r');
  return shouldSubmit ? `${sequential}\r` : sequential;
}

/**
 * Extracts the unquoted first font family name from a CSS font-family stack.
 */
export function extractPrimaryFontName(fontStack: string): string {
  const first = fontStack.split(',')[0]?.trim() || '';
  return first.replace(/^['"]|['"]$/g, '').trim();
}

/**
 * Builds a clean CSS font-family stack from a chosen installed font name.
 */
export function buildFontStack(
  primaryFont: string,
  kind: 'persian' | 'mono'
): string {
  const clean = primaryFont.replace(/["']/g, '').trim();
  const quoted = clean ? `'${clean}'` : '';
  if (kind === 'persian') {
    if (!clean || clean.toLowerCase() === 'vazir') {
      return "'Vazir', 'Vazirmatn', 'Vazirmatn Embedded', Tahoma, sans-serif";
    }
    return `${quoted}, 'Vazirmatn', Tahoma, sans-serif`;
  }
  if (!clean) {
    return "'Bahnschrift Light Condensed', 'Cascadia Code', 'JetBrains Mono', Consolas, monospace";
  }
  return `${quoted}, 'Cascadia Code', 'JetBrains Mono', Consolas, monospace`;
}
