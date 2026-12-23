import { describe, expect, it } from 'vitest';
import {
  buildFontStack,
  BUTTON_COLOR_PRESETS,
  DEFAULT_BUTTON_COLOR,
  detectLocalUrl,
  extractPrimaryFontName,
  formatButtonCommand,
  getButtonId,
  getContrastTextColor,
  reorderCustomButtons,
  sanitizeColor,
  sanitizeCustomButtons,
} from '../src/shared/customButtons';

describe('customButtons helpers', () => {
  it('sanitizes hex colors and normalizes 3-digit hex values', () => {
    expect(sanitizeColor('#abc')).toBe('#aabbcc');
    expect(sanitizeColor('  #16A34A  ')).toBe('#16a34a');
    expect(sanitizeColor('red')).toBe(DEFAULT_BUTTON_COLOR);
    expect(sanitizeColor(undefined)).toBe(DEFAULT_BUTTON_COLOR);
  });

  it('sanitizes custom button entries and drops invalid or blank ones', () => {
    const res = sanitizeCustomButtons([
      { label: '  اجرا  ', command: ' npm test ', color: '#0f0' },
      { label: 'NoEnter', command: '/resume', submit: false, color: 'bad' },
      {
        id: ' dev-1 ',
        label: 'Dev Server',
        command: 'npm run dev',
        mode: 'runner',
        cwd: ' E:\\Project\\App ',
      },
      { label: '   ', command: 'echo hi' },
      { label: 'EmptyCmd', command: '  ' },
      {
        label: 'ShellOnly',
        command: 'agy',
        visibility: 'defaultOnly',
      },
      {
        label: 'AgyOnly',
        command: '/resume',
        visibility: 'profiles',
        profileIds: ['prof-agy', 'prof-agy'],
      },
      {
        label: 'InvalidProfiles',
        command: '/oops',
        visibility: 'profiles',
        profileIds: [],
      },
      null,
    ]);

    expect(res).toEqual([
      {
        label: 'اجرا',
        command: 'npm test',
        color: '#00ff00',
        submit: true,
        mode: 'send',
      },
      {
        label: 'NoEnter',
        command: '/resume',
        color: DEFAULT_BUTTON_COLOR,
        submit: false,
        mode: 'send',
      },
      {
        id: 'dev-1',
        label: 'Dev Server',
        command: 'npm run dev',
        color: DEFAULT_BUTTON_COLOR,
        submit: true,
        mode: 'runner',
        cwd: 'E:\\Project\\App',
      },
      {
        label: 'ShellOnly',
        command: 'agy',
        color: DEFAULT_BUTTON_COLOR,
        submit: true,
        mode: 'send',
        visibility: 'defaultOnly',
      },
      {
        label: 'AgyOnly',
        command: '/resume',
        color: DEFAULT_BUTTON_COLOR,
        submit: true,
        mode: 'send',
        visibility: 'profiles',
        profileIds: ['prof-agy'],
      },
      {
        label: 'InvalidProfiles',
        command: '/oops',
        color: DEFAULT_BUTTON_COLOR,
        submit: true,
        mode: 'send',
      },
    ]);
  });

  it('computes stable button IDs and detects localhost URLs in runner output', () => {
    expect(
      getButtonId({ id: 'srv-1', label: 'Server', command: 'npm dev' }, 2)
    ).toBe('srv-1');
    expect(getButtonId({ label: 'Server', command: 'npm dev' }, 2)).toBe(
      'btn-2-Server'
    );
    expect(detectLocalUrl('  ➜  Local:   http://localhost:5173/app  ')).toBe(
      'http://localhost:5173/app'
    );
    expect(detectLocalUrl('Listening on http://127.0.0.1:3001')).toBe(
      'http://127.0.0.1:3001'
    );
    expect(detectLocalUrl('No local port here https://example.com')).toBeUndefined();
  });

  it('chooses readable contrasting text colors for light and dark backgrounds', () => {
    expect(getContrastTextColor('#2563eb')).toBe('#ffffff');
    expect(getContrastTextColor('#dc2626')).toBe('#ffffff');
    expect(getContrastTextColor('#facc15')).toBe('#111111');
    expect(getContrastTextColor('#ffffff')).toBe('#111111');
  });

  it('formats single-line and multi-line commands with optional Enter submit', () => {
    expect(
      formatButtonCommand({ label: 'agy', command: 'agy', submit: true })
    ).toBe('agy\r');
    expect(
      formatButtonCommand({ label: 'agy', command: 'agy', submit: false })
    ).toBe('agy');
    expect(
      formatButtonCommand({
        label: 'Multi',
        command: 'line1\r\nline2',
        submit: true,
      })
    ).toBe('\x1b[200~line1\nline2\x1b[201~\r');
    expect(
      formatButtonCommand(
        {
          label: 'MultiDraft',
          command: 'line1\nline2',
          submit: false,
        },
        true
      )
    ).toBe('\x1b[200~line1\nline2\x1b[201~');
    expect(
      formatButtonCommand(
        {
          label: 'MultiAgyWin',
          command: 'line1\r\nline2\nline3',
          submit: false,
        },
        true,
        true
      )
    ).toBe('\x1b[200~line1\rline2\rline3\x1b[201~');
    expect(
      formatButtonCommand(
        {
          label: 'MultiPS',
          command: 'cd E:\\Project\r\ndir',
          submit: true,
        },
        false
      )
    ).toBe('cd E:\\Project\rdir\r');
    expect(
      formatButtonCommand(
        {
          label: 'MultiPSNoEnter',
          command: 'echo 1\necho 2',
          submit: false,
        },
        false
      )
    ).toBe('echo 1\recho 2');
  });

  it('provides 16 unique dark theme color presets including dark yellow without gray or bright yellow', () => {
    expect(BUTTON_COLOR_PRESETS).toHaveLength(16);
    expect(new Set(BUTTON_COLOR_PRESETS).size).toBe(16);
    expect(BUTTON_COLOR_PRESETS).toContain('#a16207');
    for (const hex of BUTTON_COLOR_PRESETS) {
      expect(getContrastTextColor(hex)).toBe('#ffffff');
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      // Not neutral gray (channel spread > 20) and not bright yellow
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeGreaterThan(20);
      expect(r > 180 && g > 170 && b < 100).toBe(false);
    }
  });

  it('extracts primary font name and builds clean font stacks', () => {
    expect(extractPrimaryFontName("'Vazir', 'Vazirmatn', sans-serif")).toBe(
      'Vazir'
    );
    expect(extractPrimaryFontName('"Cascadia Code", Consolas')).toBe(
      'Cascadia Code'
    );
    expect(buildFontStack('B Nazanin', 'persian')).toBe(
      "'B Nazanin', 'Vazirmatn', Tahoma, sans-serif"
    );
    expect(buildFontStack('JetBrains Mono', 'mono')).toBe(
      "'JetBrains Mono', 'Cascadia Code', 'JetBrains Mono', Consolas, monospace"
    );
  });

  it('reorders custom buttons cleanly and ignores out-of-range indices', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(reorderCustomButtons(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(reorderCustomButtons(list, 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    expect(reorderCustomButtons(list, 1, 1)).toEqual(['a', 'b', 'c', 'd']);
    expect(reorderCustomButtons(list, -1, 2)).toEqual(['a', 'b', 'c', 'd']);
    expect(reorderCustomButtons(list, 1, 9)).toEqual(['a', 'b', 'c', 'd']);
    expect(list).toEqual(['a', 'b', 'c', 'd']);
  });
});
