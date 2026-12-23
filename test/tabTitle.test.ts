import { describe, expect, it } from 'vitest';
import {
  extractCommandAfterPrompt,
  extractPromptCwd,
  extractSubmittedCommandName,
  formatTabTitle,
  isBareShellPromptLine,
  isShellProcessName,
  normalizeOscTitle,
  parseOsc7Cwd,
} from '../src/shared/tabTitle';

describe('tabTitle helpers', () => {
  it('normalizes OSC executable paths and window titles', () => {
    expect(
      normalizeOscTitle(
        'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
      )
    ).toBe('powershell');
    expect(normalizeOscTitle('agy')).toBe('agy');
    expect(normalizeOscTitle('Administrator: Windows PowerShell')).toBe(
      'Windows PowerShell'
    );
    expect(normalizeOscTitle('/usr/bin/zsh')).toBe('zsh');
  });

  it('formats <process> - <projectDir> without duplicating directory names', () => {
    expect(
      formatTabTitle('agy', 'E:\\Project\\EsmFamil\\Application')
    ).toBe('agy - Application');
    expect(
      formatTabTitle('agy - Application', 'E:\\Project\\EsmFamil\\Application')
    ).toBe('agy - Application');
    expect(formatTabTitle('powershell', 'E:\\')).toBe('powershell - E:');
  });

  it('extracts CWD from PowerShell and CMD prompts', () => {
    expect(
      extractPromptCwd('PS E:\\Project\\EsmFamil\\Application> ')
    ).toBe('E:\\Project\\EsmFamil\\Application');
    expect(extractPromptCwd('E:\\Project\\RTL Terminal> dir')).toBe(
      'E:\\Project\\RTL Terminal'
    );
    expect(extractPromptCwd('not a prompt')).toBeNull();
  });

  it('parses OSC 7 file:// CWD URIs', () => {
    expect(parseOsc7Cwd('file://HOST/E:/Project/My%20App')).toBe(
      'E:\\Project\\My App'
    );
    expect(parseOsc7Cwd('file://localhost/home/user/repo')).toBe(
      '/home/user/repo'
    );
  });

  it('extracts foreground command names and ignores shell builtins', () => {
    expect(extractSubmittedCommandName('agy')).toBe('agy');
    expect(extractSubmittedCommandName('.\\build.ps1 --release')).toBe('build');
    expect(extractSubmittedCommandName('& "C:\\Tools\\node.exe" server.js')).toBe(
      'node'
    );
    expect(extractSubmittedCommandName('cd ..')).toBeNull();
    expect(extractSubmittedCommandName('cls')).toBeNull();
  });

  it('recognizes Windows and Unix shell OSC names and prompt command lines', () => {
    expect(isShellProcessName('Windows PowerShell', 'powershell')).toBe(true);
    expect(isShellProcessName('Administrator: Windows PowerShell', 'powershell')).toBe(true);
    expect(isShellProcessName('pwsh - FlowTerm', 'pwsh')).toBe(true);
    expect(isShellProcessName('agy', 'powershell')).toBe(false);
    expect(isShellProcessName('agy - FlowTerm', 'powershell')).toBe(false);

    expect(extractCommandAfterPrompt('PS E:\\Project\\FlowTerm> agy')).toBe('agy');
    expect(extractCommandAfterPrompt('E:\\Project> python app.py')).toBe('python');
    expect(extractCommandAfterPrompt('PS E:\\Project> ')).toBeNull();

    expect(isBareShellPromptLine('PS E:\\Project\\FlowTerm> ')).toBe(true);
    expect(isBareShellPromptLine('PS E:\\Project\\FlowTerm> agy')).toBe(false);
  });
});
