import { DirectionMode, ResolvedDirection } from './protocol';

const RTL_CHAR_RE = /[\u0590-\u08FF\uFB1D-\uFEFC]/;
const LATIN_CHAR_RE = /[A-Za-z]/;
const BOX_DRAWING_RE = /[\u2500-\u257F]/;
const CODE_FENCE_RE = /^\s*```/;
const MARKDOWN_TABLE_SEP_RE = /^\s*\|[\s:\-|]+\|\s*$/;
const LEADING_WEAK_PREFIX_RE =
  /^[\s\d.\-)*•●○◦▪▫▸▹►➤➜❯>$#\[\]()_:"'«»؛،؟?!/\\]+/;

// Lines whose structure is inherently LTR even when they contain Persian text:
const FORCED_LTR_SHELL_PROMPT_RE =
  /^\s*(?:PS\s+[A-Za-z]:\\|[A-Za-z]:\\[^>]*>|[\w.-]+@[\w.-]+:[^$#]*[$#]|\$\s)/;
const FORCED_LTR_CLI_STATUS_RE =
  /^\s*[•●○◦▪▫▸▹►➤➜❯L└├│\-*]*\s*(?:Ran|Explored|Thought|Read|Edited|Created|Deleted|Searching|Running|Command|Error|Warning|WARN|INFO|DEBUG)\b/;
const FORCED_LTR_URL_OR_PATH_RE =
  /^\s*(?:https?:\/\/|[A-Za-z]:\\|\/[\w.-]+\/)/;
const FORCED_LTR_CODE_DECL_RE =
  /^\s*(?:(?:export\s+)?(?:const|let|var|function|class|interface|type|import|return|def|fn|pub|struct|enum)\b|"[^"]+"\s*:)/;

export interface LineClassification {
  direction: ResolvedDirection;
  isMonospaceBlock: boolean;
  hasRtl: boolean;
}

/**
 * Classifies a logical terminal line for direction (RTL vs LTR) and whether it
 * represents fixed-width structural output (box drawing, code fences, tables).
 */
export function classifyLine(
  text: string,
  mode: DirectionMode
): LineClassification {
  const hasRtl = RTL_CHAR_RE.test(text);
  const isStructural =
    BOX_DRAWING_RE.test(text) ||
    CODE_FENCE_RE.test(text) ||
    MARKDOWN_TABLE_SEP_RE.test(text);

  if (mode === 'rtl') {
    return {
      direction: isStructural ? 'ltr' : 'rtl',
      isMonospaceBlock: isStructural,
      hasRtl,
    };
  }

  if (mode === 'ltr') {
    return {
      direction: 'ltr',
      isMonospaceBlock: isStructural,
      hasRtl,
    };
  }

  if (isStructural) {
    return {
      direction: 'ltr',
      isMonospaceBlock: true,
      hasRtl,
    };
  }

  if (!hasRtl) {
    return {
      direction: 'ltr',
      isMonospaceBlock: false,
      hasRtl: false,
    };
  }

  if (
    FORCED_LTR_SHELL_PROMPT_RE.test(text) ||
    FORCED_LTR_CLI_STATUS_RE.test(text) ||
    FORCED_LTR_URL_OR_PATH_RE.test(text) ||
    FORCED_LTR_CODE_DECL_RE.test(text)
  ) {
    return {
      direction: 'ltr',
      isMonospaceBlock: false,
      hasRtl: true,
    };
  }

  // Auto mode: Unicode first-strong rule after skipping weak bullets/prompts/numbers.
  const stripped = text.replace(LEADING_WEAK_PREFIX_RE, '');
  const inspect = stripped.length > 0 ? stripped : text;

  for (const ch of inspect) {
    if (RTL_CHAR_RE.test(ch)) {
      return { direction: 'rtl', isMonospaceBlock: false, hasRtl: true };
    }
    if (LATIN_CHAR_RE.test(ch)) {
      return { direction: 'ltr', isMonospaceBlock: false, hasRtl };
    }
  }

  return {
    direction: 'rtl',
    isMonospaceBlock: false,
    hasRtl: true,
  };
}

export type TokenKind = 'text' | 'url' | 'filepath' | 'bidi-ltr';

export interface BidiToken {
  text: string;
  kind: TokenKind;
  /** Optional parsed line/column for clickable file links. */
  filePath?: string;
  line?: number;
  column?: number;
}

// Ordered from most specific to most general so URLs, prompt/quoted paths, and versions take priority.
const TOKEN_PATTERN = new RegExp(
  [
    // 1. URLs
    String.raw`https?:\/\/[^\s<>"'\`)\]]+`,
    // 2. PowerShell / CMD prompt Windows paths (supporting spaces & parentheses before `>`)
    String.raw`(?<=^PS\s)[A-Za-z]:\\[^<>|*?"]+?(?=>)`,
    String.raw`(?<=^)[A-Za-z]:\\[^<>|*?"]+?(?=>)`,
    // 3. Quoted Windows paths (supporting spaces & parentheses)
    String.raw`(?<=["'])[A-Za-z]:\\[^"'\r\n<>|*?]+(?=["'])`,
    // 4. Unquoted Windows paths (allows balanced parentheses, e.g. Sims(Kashaneh))
    String.raw`[A-Za-z]:\\[^\s<>"'|*?` + '`' + String.raw`]+(?::\d+(?::\d+)?)?`,
    // 5. Tilde & POSIX / relative paths containing slashes
    String.raw`~(?:[\/\\][^\s<>"'|*?` + '`' + String.raw`]*)?(?::\d+(?::\d+)?)?`,
    String.raw`(?:\.{1,2})?\/[A-Za-z0-9._\-\/]+(?::\d+(?::\d+)?)?`,
    // 6. Inline backtick code spans
    '`[^`]+`',
    // 7. Version numbers (v3.1.5.1, 1.2.3) and numeric decimals/durations (16.7s)
    String.raw`v?\d+(?:\.\d+)+[A-Za-z]*`,
    // 8. Latin filenames or dotted identifiers (e.g. Executive_Report.docx, foo.bar.ts:10)
    String.raw`[A-Za-z0-9_\-]+\.[A-Za-z0-9_.\-]*[A-Za-z0-9](?::\d+(?::\d+)?)?`,
    // 9. Bare extension attached directly to Persian/Arabic filename (e.g. .docx)
    String.raw`\.[A-Za-z0-9]{1,8}`,
    // 10. Dates (1405/08/13) and general Latin tokens/identifiers
    String.raw`\d{2,4}\/\d{1,2}\/\d{1,2}`,
    String.raw`[A-Za-z][A-Za-z0-9_.:\/\-=]*[A-Za-z0-9]`,
  ].join('|'),
  'g'
);

const URL_TEST_RE = /^https?:\/\//i;
const WIN_PATH_RE = /^([A-Za-z]:\\.+?)(?::(\d+)(?::(\d+))?)?$/;
const TILDE_PATH_RE = /^(~(?:[\/\\][^\s<>"'|*?]*?)?)(?::(\d+)(?::(\d+))?)?$/;
const POSIX_PATH_RE = /^((?:\.{1,2})?\/[A-Za-z0-9._\-\/]+?)(?::(\d+)(?::(\d+))?)?$/;
const FILE_WITH_EXT_RE =
  /^([A-Za-z0-9_\-\/\\]+\.[A-Za-z0-9]{1,8})(?::(\d+)(?::(\d+))?)?$/;

function countChar(str: string, target: string): number {
  let n = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === target) {
      n++;
    }
  }
  return n;
}

function trimUnbalancedTrailingDelimiters(raw: string): {
  cleaned: string;
  suffix: string;
} {
  let cleaned = raw;
  let suffix = '';
  while (cleaned.length > 3) {
    const last = cleaned[cleaned.length - 1];
    if (last === ')' && countChar(cleaned, ')') > countChar(cleaned, '(')) {
      suffix = last + suffix;
      cleaned = cleaned.slice(0, -1);
    } else if (
      last === ']' &&
      countChar(cleaned, ']') > countChar(cleaned, '[')
    ) {
      suffix = last + suffix;
      cleaned = cleaned.slice(0, -1);
    } else if (last === ',' || last === ';') {
      suffix = last + suffix;
      cleaned = cleaned.slice(0, -1);
    } else {
      break;
    }
  }
  return { cleaned, suffix };
}

function parseFileMatch(raw: string): {
  filePath: string;
  line?: number;
  column?: number;
} | null {
  for (const re of [WIN_PATH_RE, TILDE_PATH_RE, POSIX_PATH_RE, FILE_WITH_EXT_RE]) {
    const m = re.exec(raw);
    if (m) {
      return {
        filePath: m[1],
        line: m[2] ? Number(m[2]) : undefined,
        column: m[3] ? Number(m[3]) : undefined,
      };
    }
  }
  return null;
}

function coalesceLtrBidiTokens(tokens: BidiToken[]): BidiToken[] {
  const pass1: BidiToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const cur = tokens[i];
    const prev = pass1[pass1.length - 1];
    const next = tokens[i + 1];
    if (
      prev?.kind === 'bidi-ltr' &&
      cur.kind === 'text' &&
      next?.kind === 'bidi-ltr' &&
      /^(?:\s+|\s*[\/+\-=&]\s*|\s+\d+(?:\.\d+)?\s+)$/.test(cur.text)
    ) {
      prev.text += cur.text + next.text;
      i++;
    } else {
      pass1.push({ ...cur });
    }
  }

  for (let i = 0; i < pass1.length; i++) {
    if (pass1[i].kind !== 'bidi-ltr') {
      continue;
    }
    if (i > 0 && pass1[i - 1].kind === 'text') {
      const m = /(^|[\s(])(\d+(?:\.\d+)?\s+)$/.exec(pass1[i - 1].text);
      if (m) {
        pass1[i - 1].text = pass1[i - 1].text.slice(
          0,
          pass1[i - 1].text.length - m[2].length
        );
        pass1[i].text = m[2] + pass1[i].text;
      }
    }
    if (i + 1 < pass1.length && pass1[i + 1].kind === 'text') {
      const m = /^(\s+\d+(?:\.\d+)?)(?=$|[\s),،؛:!?])/.exec(
        pass1[i + 1].text
      );
      if (m) {
        pass1[i].text += m[1];
        pass1[i + 1].text = pass1[i + 1].text.slice(m[1].length);
      }
    }
  }

  return pass1.filter((t) => !(t.kind === 'text' && t.text === ''));
}

/**
 * Splits a text segment into tokens so URLs, file paths, extensions, and Latin
 * identifiers can be wrapped in `<bdi dir="ltr">` and/or made clickable.
 */
export function tokenizeBidiSegment(
  text: string,
  isolateTokens: boolean
): BidiToken[] {
  if (!text) {
    return [];
  }

  const tokens: BidiToken[] = [];
  let lastIndex = 0;
  TOKEN_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_PATTERN.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];

    if (start > lastIndex) {
      tokens.push({ text: text.slice(lastIndex, start), kind: 'text' });
    }

    if (URL_TEST_RE.test(raw)) {
      tokens.push({ text: raw, kind: 'url' });
    } else if (raw.startsWith('`') && raw.endsWith('`') && raw.length > 2) {
      const inner = raw.slice(1, -1);
      const innerInfo =
        WIN_PATH_RE.test(inner) || TILDE_PATH_RE.test(inner)
          ? parseFileMatch(inner)
          : null;
      if (innerInfo) {
        tokens.push({ text: '`', kind: 'text' });
        tokens.push({
          text: inner,
          kind: 'filepath',
          filePath: innerInfo.filePath,
          line: innerInfo.line,
          column: innerInfo.column,
        });
        tokens.push({ text: '`', kind: 'text' });
      } else {
        tokens.push({ text: raw, kind: isolateTokens ? 'bidi-ltr' : 'text' });
      }
    } else if (WIN_PATH_RE.test(raw) || TILDE_PATH_RE.test(raw)) {
      const { cleaned, suffix } = trimUnbalancedTrailingDelimiters(raw);
      const fileInfo = parseFileMatch(cleaned);
      if (fileInfo) {
        tokens.push({
          text: cleaned,
          kind: 'filepath',
          filePath: fileInfo.filePath,
          line: fileInfo.line,
          column: fileInfo.column,
        });
      } else {
        tokens.push({ text: cleaned, kind: isolateTokens ? 'bidi-ltr' : 'text' });
      }
      if (suffix) {
        tokens.push({ text: suffix, kind: 'text' });
      }
    } else {
      const fileInfo = parseFileMatch(raw);
      if (fileInfo && (TILDE_PATH_RE.test(raw) || POSIX_PATH_RE.test(raw) || raw.includes('.'))) {
        // Avoid treating version numbers like v3.1.5.1 or 16.7s as file paths.
        const looksLikeVersionOrNumber = /^(?:v?\d+(?:\.\d+)+|\d+\.\d+[a-z]*)$/i.test(raw);
        if (looksLikeVersionOrNumber) {
          tokens.push({
            text: raw,
            kind: isolateTokens ? 'bidi-ltr' : 'text',
          });
        } else if (raw.startsWith('.')) {
          // Bare extension like `.docx` following a Persian filename: isolate LTR, not clickable by itself.
          tokens.push({
            text: raw,
            kind: isolateTokens ? 'bidi-ltr' : 'text',
          });
        } else {
          tokens.push({
            text: raw,
            kind: 'filepath',
            filePath: fileInfo.filePath,
            line: fileInfo.line,
            column: fileInfo.column,
          });
        }
      } else {
        tokens.push({
          text: raw,
          kind: isolateTokens ? 'bidi-ltr' : 'text',
        });
      }
    }

    lastIndex = start + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ text: text.slice(lastIndex), kind: 'text' });
  }

  return isolateTokens ? coalesceLtrBidiTokens(tokens) : tokens;
}
