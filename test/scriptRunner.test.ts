import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildScriptRunCommand,
  findNearestPythonVenv,
  isRunnableScriptPath,
} from '../src/extension/scriptRunner';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('scriptRunner', () => {
  it('detects supported script extensions case-insensitively', () => {
    expect(isRunnableScriptPath('E:\\app\\main.py')).toBe(true);
    expect(isRunnableScriptPath('E:\\app\\script.PS1')).toBe(true);
    expect(isRunnableScriptPath('E:\\app\\index.ts')).toBe(true);
    expect(isRunnableScriptPath('E:\\app\\run.sh')).toBe(true);
    expect(isRunnableScriptPath('E:\\app\\readme.md')).toBe(false);
    expect(isRunnableScriptPath('E:\\app\\data.json')).toBe(false);
  });

  it('builds shell-appropriate commands for Python, JS, TS, PS1, SH, and BAT', () => {
    expect(
      buildScriptRunCommand("E:\\My App\\it's.py", 'powershell', {
        platform: 'win32',
      })
    ).toBe("python 'E:\\My App\\it''s.py'");

    expect(
      buildScriptRunCommand('E:\\My App\\main.py', 'cmd', {
        platform: 'win32',
      })
    ).toBe('python "E:\\My App\\main.py"');

    expect(
      buildScriptRunCommand('E:\\My App\\main.py', 'wsl', {
        platform: 'win32',
      })
    ).toBe("python '/mnt/e/My App/main.py'");

    expect(
      buildScriptRunCommand('E:\\My App\\main.py', 'powershell', {
        platform: 'win32',
        pythonPath: 'E:\\My App\\.venv\\Scripts\\python.exe',
      })
    ).toBe("& 'E:\\My App\\.venv\\Scripts\\python.exe' 'E:\\My App\\main.py'");

    expect(buildScriptRunCommand('E:\\app\\index.js', 'pwsh')).toBe(
      "node 'E:\\app\\index.js'"
    );
    expect(buildScriptRunCommand('E:\\app\\index.ts', 'cmd')).toBe(
      'npx tsx "E:\\app\\index.ts"'
    );
    expect(buildScriptRunCommand('E:\\app\\setup.ps1', 'pwsh')).toBe(
      "& 'E:\\app\\setup.ps1'"
    );
    expect(buildScriptRunCommand('E:\\app\\setup.ps1', 'cmd')).toBe(
      'powershell -NoProfile -ExecutionPolicy Bypass -File "E:\\app\\setup.ps1"'
    );
    expect(buildScriptRunCommand('E:\\app\\build.sh', 'gitbash')).toBe(
      "bash 'E:\\app\\build.sh'"
    );
    expect(buildScriptRunCommand('E:\\app\\run.bat', 'cmd')).toBe(
      '"E:\\app\\run.bat"'
    );
    expect(buildScriptRunCommand('E:\\app\\notes.txt', 'pwsh')).toBeNull();
  });

  it('finds the nearest virtual environment up to the workspace root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-venv-'));
    tempDirs.push(root);
    const sub = path.join(root, 'src', 'tools');
    fs.mkdirSync(sub, { recursive: true });
    const script = path.join(sub, 'demo.py');
    fs.writeFileSync(script, 'print("ok")\n', 'utf8');

    const pyRel =
      process.platform === 'win32'
        ? path.join('.venv', 'Scripts', 'python.exe')
        : path.join('.venv', 'bin', 'python');
    const venvPy = path.join(root, pyRel);
    fs.mkdirSync(path.dirname(venvPy), { recursive: true });
    fs.writeFileSync(venvPy, '', 'utf8');

    expect(findNearestPythonVenv(script, root)).toBe(venvPy);
    expect(buildScriptRunCommand(script, 'powershell')).toContain(venvPy);
  });
});
