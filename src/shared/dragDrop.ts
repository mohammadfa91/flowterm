/**
 * Formats dropped file/folder paths as double-quoted arguments joined by spaces
 * for insertion at the terminal typing position.
 */
export function formatDroppedPaths(paths: string[]): string {
  const quoted: string[] = [];
  for (const raw of paths) {
    let trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
      trimmed = trimmed.slice(1, -1).trim();
    }
    if (!trimmed) {
      continue;
    }
    const escaped = trimmed.replace(/"/g, '\\"');
    quoted.push(`"${escaped}"`);
  }
  return quoted.join(' ');
}

/**
 * Parses `text/uri-list` or `application/vnd.code.uri-list` drag-drop payloads
 * into local filesystem paths.
 */
export function extractPathsFromUriList(uriList: string): string[] {
  if (!uriList) {
    return [];
  }
  const out: string[] = [];
  for (const rawLine of uriList.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    if (/^file:\/\//i.test(line)) {
      const rest = line.replace(/^file:\/\/[^/]*/i, '');
      let decoded: string;
      try {
        decoded = decodeURIComponent(rest);
      } catch {
        decoded = rest;
      }
      if (/^\/[A-Za-z]:/.test(decoded)) {
        out.push(decoded.slice(1).replace(/\//g, '\\'));
      } else if (decoded) {
        out.push(decoded);
      }
    }
  }
  return out;
}
