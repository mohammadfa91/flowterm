import * as cp from 'node:child_process';

const FALLBACK_FONTS = [
  'Vazir',
  'Vazirmatn',
  'Tahoma',
  'Cascadia Code',
  'Consolas',
  'JetBrains Mono',
  'Courier New',
  'Segoe UI',
];

let cachedFonts: string[] | null = null;
let pendingPromise: Promise<string[]> | null = null;

function execFileAsync(
  file: string,
  args: string[],
  timeoutMs = 5000
): Promise<string> {
  return new Promise((resolve, reject) => {
    cp.execFile(
      file,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(stdout);
      }
    );
  });
}

async function queryOsFonts(): Promise<string[]> {
  if (process.platform === 'win32') {
    const script =
      '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' +
      'Add-Type -AssemblyName System.Drawing; ' +
      '(New-Object System.Drawing.Text.InstalledFontCollection).Families.Name';
    const stdout = await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      script,
    ]);
    return stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const stdout = await execFileAsync('fc-list', [':', 'family']);
  const names: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    for (const part of line.split(',')) {
      const clean = part.trim();
      if (clean) {
        names.push(clean);
      }
    }
  }
  return names;
}

/**
 * Discovers installed OS font families (cached after the first lookup) and
 * ensures bundled Vazirmatn is always selectable.
 */
export async function getInstalledFonts(): Promise<string[]> {
  if (cachedFonts) {
    return cachedFonts;
  }
  if (pendingPromise) {
    return pendingPromise;
  }

  pendingPromise = (async () => {
    const set = new Set<string>(['Vazirmatn']);
    try {
      const osFonts = await queryOsFonts();
      for (const name of osFonts) {
        set.add(name);
      }
    } catch {
      for (const fb of FALLBACK_FONTS) {
        set.add(fb);
      }
    }

    const sorted = Array.from(set).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' })
    );
    cachedFonts = sorted;
    pendingPromise = null;
    return sorted;
  })();

  return pendingPromise;
}
