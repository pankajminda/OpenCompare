import { ImportanceRules } from './types';

export type CodeLanguage =
  | 'plain'
  | 'rust'
  | 'typescript'
  | 'javascript'
  | 'yaml'
  | 'json'
  | 'python'
  | 'toml'
  | 'sql'
  | 'shell'
  | 'html'
  | 'markdown';

export interface LanguageProfile {
  id: CodeLanguage;
  label: string;
  lineComment?: string;
  blockComment?: [string, string];
  indentSensitive: boolean;
  keywords: Set<string>;
}

const C_LIKE_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch', 'case',
  'break', 'continue', 'import', 'export', 'from', 'default', 'class', 'interface', 'type',
  'extends', 'implements', 'async', 'await', 'try', 'catch', 'finally', 'throw', 'new',
  'true', 'false', 'null', 'undefined', 'void', 'public', 'private', 'protected', 'readonly',
]);

const RUST_KEYWORDS = new Set([
  'pub', 'fn', 'let', 'mut', 'const', 'static', 'struct', 'enum', 'impl', 'trait', 'for',
  'in', 'while', 'loop', 'if', 'else', 'match', 'use', 'mod', 'crate', 'super', 'self',
  'Self', 'return', 'break', 'continue', 'async', 'await', 'where', 'type', 'ref', 'move',
  'true', 'false', 'Some', 'None', 'Ok', 'Err', 'Vec', 'String', 'Option', 'Result',
]);

const PYTHON_KEYWORDS = new Set([
  'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'in', 'not', 'and', 'or',
  'import', 'from', 'as', 'with', 'try', 'except', 'finally', 'raise', 'pass', 'break',
  'continue', 'lambda', 'yield', 'async', 'await', 'True', 'False', 'None', 'self',
]);

const YAML_KEYWORDS = new Set(['true', 'false', 'null', 'yes', 'no', 'on', 'off']);

const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE',
  'TABLE', 'ALTER', 'DROP', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ON', 'GROUP', 'BY', 'ORDER',
  'LIMIT', 'AND', 'OR', 'NOT', 'NULL', 'AS', 'DISTINCT', 'PRIMARY', 'KEY',
  'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set', 'delete', 'create',
  'table', 'join', 'on', 'and', 'or', 'not', 'null', 'as',
]);

const SHELL_KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'case', 'esac',
  'function', 'export', 'local', 'return', 'echo', 'exit', 'true', 'false',
]);

export const LANGUAGE_PROFILES: Record<CodeLanguage, LanguageProfile> = {
  plain: { id: 'plain', label: 'Plain Text', indentSensitive: false, keywords: new Set() },
  rust: {
    id: 'rust',
    label: 'Rust',
    lineComment: '//',
    blockComment: ['/*', '*/'],
    indentSensitive: false,
    keywords: RUST_KEYWORDS,
  },
  typescript: {
    id: 'typescript',
    label: 'TypeScript',
    lineComment: '//',
    blockComment: ['/*', '*/'],
    indentSensitive: false,
    keywords: C_LIKE_KEYWORDS,
  },
  javascript: {
    id: 'javascript',
    label: 'JavaScript',
    lineComment: '//',
    blockComment: ['/*', '*/'],
    indentSensitive: false,
    keywords: C_LIKE_KEYWORDS,
  },
  yaml: {
    id: 'yaml',
    label: 'YAML (Indent-Sensitive)',
    lineComment: '#',
    indentSensitive: true,
    keywords: YAML_KEYWORDS,
  },
  json: {
    id: 'json',
    label: 'JSON',
    indentSensitive: false,
    keywords: new Set(['true', 'false', 'null']),
  },
  python: {
    id: 'python',
    label: 'Python (Indent-Sensitive)',
    lineComment: '#',
    indentSensitive: true,
    keywords: PYTHON_KEYWORDS,
  },
  toml: {
    id: 'toml',
    label: 'TOML',
    lineComment: '#',
    indentSensitive: false,
    keywords: new Set(['true', 'false']),
  },
  sql: {
    id: 'sql',
    label: 'SQL',
    lineComment: '--',
    blockComment: ['/*', '*/'],
    indentSensitive: false,
    keywords: SQL_KEYWORDS,
  },
  shell: {
    id: 'shell',
    label: 'Shell / Bash',
    lineComment: '#',
    indentSensitive: false,
    keywords: SHELL_KEYWORDS,
  },
  html: {
    id: 'html',
    label: 'HTML / XML',
    blockComment: ['<!--', '-->'],
    indentSensitive: false,
    keywords: new Set(),
  },
  markdown: {
    id: 'markdown',
    label: 'Markdown',
    blockComment: ['<!--', '-->'],
    indentSensitive: false,
    keywords: new Set(),
  },
};

export function detectLanguageFromFilename(filename?: string): CodeLanguage {
  if (!filename) return 'plain';
  const clean = filename.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  const ext = clean.includes('.') ? clean.split('.').pop() ?? '' : '';
  switch (ext) {
    case 'rs':
      return 'rust';
    case 'ts':
    case 'tsx':
      return 'typescript';
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'yml':
    case 'yaml':
      return 'yaml';
    case 'json':
    case 'jsonc':
      return 'json';
    case 'py':
      return 'python';
    case 'toml':
      return 'toml';
    case 'sql':
      return 'sql';
    case 'sh':
    case 'bash':
    case 'zsh':
      return 'shell';
    case 'html':
    case 'htm':
    case 'xml':
    case 'svg':
      return 'html';
    case 'md':
    case 'markdown':
      return 'markdown';
    default:
      return 'plain';
  }
}

/**
 * Quote-safe stripping of language-specific comments from a single line
 * (e.g., ignores // inside "https://example.com" or # inside "color: #fff").
 */
export function stripLanguageComments(line: string, lang: CodeLanguage): string {
  const profile = LANGUAGE_PROFILES[lang];
  if (!profile.lineComment && !profile.blockComment) return line;

  const lineCom = profile.lineComment;
  const blockStart = profile.blockComment?.[0];
  const blockEnd = profile.blockComment?.[1];

  let out = '';
  let i = 0;
  let inQuote: '"' | "'" | '`' | null = null;

  while (i < line.length) {
    const ch = line[i];

    if (inQuote) {
      out += ch;
      if (ch === '\\' && i + 1 < line.length) {
        out += line[i + 1];
        i += 2;
        continue;
      }
      if (ch === inQuote) inQuote = null;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'" || (ch === '`' && (lang === 'javascript' || lang === 'typescript'))) {
      inQuote = ch;
      out += ch;
      i++;
      continue;
    }

    if (lineCom && line.startsWith(lineCom, i)) {
      break;
    }

    if (blockStart && blockEnd && line.startsWith(blockStart, i)) {
      const endIdx = line.indexOf(blockEnd, i + blockStart.length);
      if (endIdx === -1) break;
      i = endIdx + blockEnd.length;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * Normalizes a line for importance comparison with language awareness:
 * - Strips only valid comments for the detected language.
 * - For indentation-sensitive languages (YAML, Python), leading indentation
 *   is PRESERVED even when ignoreWhitespace is active (unless explicitly turned off),
 *   so structural nesting changes in YAML are ALWAYS flagged as important differences!
 */
export function normalizeLineWithLanguage(
  line: string,
  rules: ImportanceRules,
  lang: CodeLanguage,
  preserveIndentation?: boolean
): string {
  const profile = LANGUAGE_PROFILES[lang];
  const keepIndent = preserveIndentation ?? profile.indentSensitive;

  let out = line;
  if (rules.ignoreLineEndings) {
    out = out.replace(/\r$/, '');
  }
  if (rules.ignoreComments) {
    out = stripLanguageComments(out, lang);
  }
  if (rules.ignoreWhitespace) {
    if (keepIndent) {
      const match = out.match(/^([ \t]*)(.*)$/);
      const indent = match ? match[1] : '';
      const rest = match ? match[2].trim().replace(/\s+/g, ' ') : out.trim();
      // If the entire line was a comment/empty after comment stripping, ignore its indent
      out = rest.length === 0 ? '' : `${indent}${rest}`;
    } else {
      out = out.trim().replace(/\s+/g, ' ');
    }
  } else if (rules.ignoreComments) {
    // Trim trailing spaces left right before a stripped inline comment
    out = out.trimEnd();
  }
  if (rules.ignoreCase) {
    out = out.toLowerCase();
  }
  return out;
}

export type SyntaxTokenKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'keyword'
  | 'number'
  | 'property'
  | 'tag';

export interface SyntaxToken {
  text: string;
  kind: SyntaxTokenKind;
}

export function tokenizeCodeLine(line: string, lang: CodeLanguage): SyntaxToken[] {
  if (!line) return [];
  if (lang === 'plain') return [{ text: line, kind: 'plain' }];

  const profile = LANGUAGE_PROFILES[lang];
  const tokens: SyntaxToken[] = [];
  const push = (text: string, kind: SyntaxTokenKind) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) prev.text += text;
    else tokens.push({ text, kind });
  };

  // Special handling for YAML key: value lines
  if (lang === 'yaml') {
    const yamlMatch = line.match(/^([ \t]*(?:-\s+)?)([A-Za-z0-9_.-]+)(\s*:)(.*)$/);
    if (yamlMatch) {
      push(yamlMatch[1], 'plain');
      push(yamlMatch[2], 'property');
      push(yamlMatch[3], 'plain');
      const rest = yamlMatch[4];
      if (rest) {
        tokens.push(...tokenizeGeneral(rest, profile, lang));
      }
      return tokens;
    }
  }

  // Special handling for TOML [section] & key = value
  if (lang === 'toml') {
    const secMatch = line.match(/^([ \t]*)(\[[^\]]+\])(.*)$/);
    if (secMatch) {
      push(secMatch[1], 'plain');
      push(secMatch[2], 'keyword');
      if (secMatch[3]) tokens.push(...tokenizeGeneral(secMatch[3], profile, lang));
      return tokens;
    }
    const kvMatch = line.match(/^([ \t]*)([A-Za-z0-9_.-]+)(\s*=)(.*)$/);
    if (kvMatch) {
      push(kvMatch[1], 'plain');
      push(kvMatch[2], 'property');
      push(kvMatch[3], 'plain');
      if (kvMatch[4]) tokens.push(...tokenizeGeneral(kvMatch[4], profile, lang));
      return tokens;
    }
  }

  // Special handling for Markdown headings
  if (lang === 'markdown' && /^\s*#{1,6}\s/.test(line)) {
    return [{ text: line, kind: 'keyword' }];
  }

  return tokenizeGeneral(line, profile, lang);
}

function tokenizeGeneral(
  segment: string,
  profile: LanguageProfile,
  lang: CodeLanguage
): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const push = (text: string, kind: SyntaxTokenKind) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) prev.text += text;
    else tokens.push({ text, kind });
  };

  let i = 0;
  const n = segment.length;

  while (i < n) {
    // Line comment
    if (profile.lineComment && segment.startsWith(profile.lineComment, i)) {
      push(segment.slice(i), 'comment');
      break;
    }

    // Block comment
    if (profile.blockComment && segment.startsWith(profile.blockComment[0], i)) {
      const end = segment.indexOf(profile.blockComment[1], i + profile.blockComment[0].length);
      if (end === -1) {
        push(segment.slice(i), 'comment');
        break;
      }
      push(segment.slice(i, end + profile.blockComment[1].length), 'comment');
      i = end + profile.blockComment[1].length;
      continue;
    }

    const ch = segment[i];

    // HTML tags
    if (lang === 'html' && ch === '<') {
      const end = segment.indexOf('>', i);
      if (end !== -1) {
        push(segment.slice(i, end + 1), 'tag');
        i = end + 1;
        continue;
      }
    }

    // Strings (and JSON property keys)
    if (ch === '"' || ch === "'" || (ch === '`' && (lang === 'javascript' || lang === 'typescript'))) {
      let j = i + 1;
      while (j < n) {
        if (segment[j] === '\\') {
          j += 2;
          continue;
        }
        if (segment[j] === ch) {
          j++;
          break;
        }
        j++;
      }
      const rawStr = segment.slice(i, j);
      const after = segment.slice(j).trimStart();
      if (lang === 'json' && ch === '"' && after.startsWith(':')) {
        push(rawStr, 'property');
      } else {
        push(rawStr, 'string');
      }
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_]/.test(segment[i - 1]))) {
      let j = i;
      while (j < n && /[0-9a-fA-FxX._]/.test(segment[j])) j++;
      push(segment.slice(i, j), 'number');
      i = j;
      continue;
    }

    // Identifiers & Keywords
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_]/.test(segment[j])) j++;
      const word = segment.slice(i, j);
      if (profile.keywords.has(word)) {
        push(word, 'keyword');
      } else {
        push(word, 'plain');
      }
      i = j;
      continue;
    }

    push(ch, 'plain');
    i++;
  }

  return tokens;
}

export function syntaxTokenClass(kind: SyntaxTokenKind): string {
  switch (kind) {
    case 'comment':
      return 'italic text-slate-400 dark:text-slate-500';
    case 'string':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'keyword':
      return 'font-semibold text-blue-700 dark:text-blue-400';
    case 'number':
      return 'text-amber-700 dark:text-amber-400';
    case 'property':
      return 'font-medium text-violet-700 dark:text-violet-400';
    case 'tag':
      return 'text-sky-700 dark:text-sky-400';
    default:
      return '';
  }
}
