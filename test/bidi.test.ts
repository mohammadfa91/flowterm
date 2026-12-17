import { describe, expect, it } from 'vitest';
import { classifyLine, tokenizeBidiSegment } from '../src/shared/bidi';

describe('classifyLine', () => {
  it('detects RTL for Persian prose with bullets, numbers, or prompt markers', () => {
    expect(classifyLine('• فایلهای واقعی پروژه', 'auto')).toEqual({
      direction: 'rtl',
      isMonospaceBlock: false,
      hasRtl: true,
    });
    expect(classifyLine('1. محتوای هر دو فایل یکی است', 'auto')).toEqual({
      direction: 'rtl',
      isMonospaceBlock: false,
      hasRtl: true,
    });
    expect(classifyLine('> یه پروژه از سال 1400 داشتیم', 'auto')).toEqual({
      direction: 'rtl',
      isMonospaceBlock: false,
      hasRtl: true,
    });
  });

  it('detects LTR for English tool output and PowerShell prompts', () => {
    expect(classifyLine('• Ran 2 commands', 'auto')).toEqual({
      direction: 'ltr',
      isMonospaceBlock: false,
      hasRtl: false,
    });
    expect(classifyLine('Thought for 16.7s', 'auto')).toEqual({
      direction: 'ltr',
      isMonospaceBlock: false,
      hasRtl: false,
    });
    expect(classifyLine('PS E:\\Project\\VFE> Get-ChildItem', 'auto')).toEqual({
      direction: 'ltr',
      isMonospaceBlock: false,
      hasRtl: false,
    });
  });

  it('locks box-drawing, code fences, and table dividers to monospace LTR', () => {
    expect(classifyLine('┌────────────────────┐', 'rtl')).toEqual({
      direction: 'ltr',
      isMonospaceBlock: true,
      hasRtl: false,
    });
    expect(classifyLine('```typescript', 'rtl')).toEqual({
      direction: 'ltr',
      isMonospaceBlock: true,
      hasRtl: false,
    });
    expect(classifyLine('|---|---|', 'auto')).toEqual({
      direction: 'ltr',
      isMonospaceBlock: true,
      hasRtl: false,
    });
  });

  it('respects explicit RTL and LTR overrides for prose', () => {
    expect(classifyLine('Hello world', 'rtl').direction).toBe('rtl');
    expect(classifyLine('سلام دنیا', 'ltr').direction).toBe('ltr');
  });

  it('treats lines starting with English characters as LTR even if they contain Persian characters', () => {
    expect(classifyLine('systemd است.', 'auto').direction).toBe('ltr');
    expect(
      classifyLine('1. Telegram Bot API و Webhooks (در ایران فیلتر است)', 'auto')
        .direction
    ).toBe('ltr');
    expect(classifyLine('PostgreSQL در MIGRATION_PLAN.md', 'auto').direction).toBe(
      'ltr'
    );
    expect(classifyLine('Ubuntu 24.04 یا Debian 12 حتماً)', 'auto').direction).toBe(
      'ltr'
    );
    expect(
      classifyLine('• فایلهای پروژه با TypeScript و Node.js', 'auto').direction
    ).toBe('rtl');
  });

  it('keeps shell prompts and CLI tool status lines LTR even with Persian content', () => {
    expect(classifyLine('PS E:\\Project> echo سلام', 'auto').direction).toBe(
      'ltr'
    );
    expect(
      classifyLine('• Explored 3 searches — وب داده', 'auto').direction
    ).toBe('ltr');
  });
});

describe('tokenizeBidiSegment', () => {
  it('detects Windows file paths with optional line and column', () => {
    const tokens = tokenizeBidiSegment(
      'فایل E:\\Project\\VFE\\main.c:42:5 را بررسی کردم',
      true
    );
    const fileTok = tokens.find((t) => t.kind === 'filepath');
    expect(fileTok).toBeDefined();
    expect(fileTok?.filePath).toBe('E:\\Project\\VFE\\main.c');
    expect(fileTok?.line).toBe(42);
    expect(fileTok?.column).toBe(5);
  });

  it('isolates extensions attached to Persian filenames and standalone English filenames', () => {
    const tokens = tokenizeBidiSegment(
      'فایل گزارش_مدیریت.docx و Executive_Report_VFE.docx',
      true
    );
    const bareExt = tokens.find((t) => t.text === '.docx');
    expect(bareExt?.kind).toBe('bidi-ltr');

    const engFile = tokens.find(
      (t) => t.text === 'Executive_Report_VFE.docx'
    );
    expect(engFile?.kind).toBe('filepath');
    expect(engFile?.filePath).toBe('Executive_Report_VFE.docx');
  });

  it('detects URLs and keeps version numbers non-clickable while isolated LTR', () => {
    const tokens = tokenizeBidiSegment(
      'نسخه v3.1.5.1 در https://example.com/docs است',
      true
    );
    expect(tokens.find((t) => t.kind === 'bidi-ltr')?.text).toBe('v3.1.5.1');
    expect(tokens.find((t) => t.kind === 'url')?.text).toBe(
      'https://example.com/docs'
    );
  });

  it('detects full PowerShell prompt paths with spaces and parentheses before >', () => {
    const t1 = tokenizeBidiSegment(
      'PS E:\\Project\\AI Assistant\\RTL Terminal> ',
      false
    );
    const p1 = t1.find((t) => t.kind === 'filepath');
    expect(p1?.filePath).toBe('E:\\Project\\AI Assistant\\RTL Terminal');
    expect(t1.map((t) => t.text).join('')).toBe(
      'PS E:\\Project\\AI Assistant\\RTL Terminal> '
    );

    const t2 = tokenizeBidiSegment(
      'PS E:\\Project\\Sims(Kashaneh)\\App>',
      false
    );
    const p2 = t2.find((t) => t.kind === 'filepath');
    expect(p2?.filePath).toBe('E:\\Project\\Sims(Kashaneh)\\App');
  });

  it('detects quoted Windows paths with spaces and trims outer unbalanced parentheses', () => {
    const quoted = tokenizeBidiSegment(
      'cd "E:\\Project\\AI Assistant\\RTL Terminal"',
      false
    );
    expect(quoted.find((t) => t.kind === 'filepath')?.filePath).toBe(
      'E:\\Project\\AI Assistant\\RTL Terminal'
    );

    const wrapped = tokenizeBidiSegment('(E:\\Project\\VFE)', false);
    expect(wrapped.find((t) => t.kind === 'filepath')?.filePath).toBe(
      'E:\\Project\\VFE'
    );
    expect(wrapped.map((t) => t.text).join('')).toBe('(E:\\Project\\VFE)');
  });

  it('coalesces multi-word technical phrases, numbers, and key-value flags into single LTR tokens', () => {
    const t1 = tokenizeBidiSegment(
      'سرور Debian 12 یا Ubuntu 24.04 LTS با 4 GB RAM و 2 vCPU روی Hetzner Cloud و DirectAdmin / cPanel و LimitNOFILE=65536 است',
      true
    );
    const bidiTexts = t1.filter((t) => t.kind === 'bidi-ltr').map((t) => t.text);
    expect(bidiTexts).toContain('Debian 12');
    expect(bidiTexts).toContain('Ubuntu 24.04 LTS');
    expect(bidiTexts).toContain('4 GB RAM');
    expect(bidiTexts).toContain('2 vCPU');
    expect(bidiTexts).toContain('Hetzner Cloud');
    expect(bidiTexts).toContain('DirectAdmin / cPanel');
    expect(bidiTexts).toContain('LimitNOFILE=65536');

    const t2 = tokenizeBidiSegment(
      '1. Telegram Bot API و Webhooks',
      true
    );
    expect(t2[0]).toEqual({ text: '1. ', kind: 'text' });
    expect(t2[1]).toEqual({ text: 'Telegram Bot API', kind: 'bidi-ltr' });
  });

  it('detects tilde-prefixed paths ~/ and ~\\ as clickable filepaths including quoted/backticked paths', () => {
    const t1 = tokenizeBidiSegment('Open ~/Projects/app.ts:12 or ~/', true);
    const files1 = t1.filter((t) => t.kind === 'filepath');
    expect(files1.map((f) => f.filePath)).toContain('~/Projects/app.ts');
    expect(files1.find((f) => f.filePath === '~/Projects/app.ts')?.line).toBe(12);
    expect(files1.map((f) => f.filePath)).toContain('~/');

    const t2 = tokenizeBidiSegment('cd ~\\Docs\\notes.md', true);
    expect(t2.find((t) => t.kind === 'filepath')?.filePath).toBe(
      '~\\Docs\\notes.md'
    );

    const t3 = tokenizeBidiSegment(
      'See (`~/.gemini/antigravity-cli/brain/26e84914-d2e3-40a4-a736-4c2e99df1ac8/screenshots/22_esmfamil_bg_webp.png`)',
      true
    );
    expect(t3.find((t) => t.kind === 'filepath')?.filePath).toBe(
      '~/.gemini/antigravity-cli/brain/26e84914-d2e3-40a4-a736-4c2e99df1ac8/screenshots/22_esmfamil_bg_webp.png'
    );
  });
});
