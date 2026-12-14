import { describe, expect, it } from 'vitest';
import {
  extractPathsFromUriList,
  formatDroppedPaths,
} from '../src/shared/dragDrop';

describe('dragDrop helpers', () => {
  it('wraps single file or folder paths with spaces inside double quotes', () => {
    expect(
      formatDroppedPaths(['E:\\Project\\AI Assistant\\RTL Terminal\\file.txt'])
    ).toBe('"E:\\Project\\AI Assistant\\RTL Terminal\\file.txt"');

    expect(formatDroppedPaths(['  E:\\My Folder  '])).toBe('"E:\\My Folder"');
  });

  it('joins multiple dropped paths with spaces and escapes embedded quotes', () => {
    expect(
      formatDroppedPaths([
        'C:\\a\\b.txt',
        'C:\\c d\\folder',
        'E:\\odd "name".txt',
      ])
    ).toBe('"C:\\a\\b.txt" "C:\\c d\\folder" "E:\\odd \\"name\\".txt"');
    expect(formatDroppedPaths(['', '   '])).toBe('');
  });

  it('extracts Windows and POSIX paths from uri-list payloads', () => {
    expect(
      extractPathsFromUriList(
        '# comment\r\nfile:///E:/Project/My%20File.ts\r\nfile:///home/user/a%20b.txt'
      )
    ).toEqual(['E:\\Project\\My File.ts', '/home/user/a b.txt']);
  });
});
