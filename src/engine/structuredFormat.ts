export type LineEndingKind = 'LF' | 'CRLF' | 'CR' | 'Mixed' | 'Empty';
export type StructuredFormatKind = 'json' | 'xml' | 'yaml';

export function detectLineEnding(text: string): LineEndingKind {
  if (!text) return 'Empty';
  let crlf = 0;
  let lf = 0;
  let cr = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 13) {
      if (i + 1 < text.length && text.charCodeAt(i + 1) === 10) {
        crlf++;
        i++;
      } else {
        cr++;
      }
    } else if (ch === 10) {
      lf++;
    }
  }

  const kinds = (crlf > 0 ? 1 : 0) + (lf > 0 ? 1 : 0) + (cr > 0 ? 1 : 0);
  if (kinds === 0) return 'LF';
  if (kinds > 1) return 'Mixed';
  if (crlf > 0) return 'CRLF';
  if (cr > 0) return 'CR';
  return 'LF';
}

export function convertLineEndings(text: string, target: 'LF' | 'CRLF'): string {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return target === 'CRLF' ? normalized.replace(/\n/g, '\r\n') : normalized;
}

export function detectStructuredFormat(
  filename: string,
  text: string
): StructuredFormatKind | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.json') || lower.endsWith('.jsonc')) return 'json';
  if (
    lower.endsWith('.xml') ||
    lower.endsWith('.svg') ||
    lower.endsWith('.xhtml') ||
    lower.endsWith('.csproj') ||
    lower.endsWith('.plist') ||
    lower.endsWith('.xaml')
  ) {
    return 'xml';
  }
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';

  const trimmed = text.trim();
  if (!trimmed) return null;
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // fall through
    }
  }
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    return 'xml';
  }
  if (/^[a-zA-Z0-9_.-]+\s*:/m.test(trimmed)) {
    return 'yaml';
  }
  return null;
}

function sortJsonValueDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValueDeep);
  }
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort((a, b) => a.localeCompare(b))) {
      sorted[key] = sortJsonValueDeep(obj[key]);
    }
    return sorted;
  }
  return value;
}

export function formatJson(
  text: string,
  sortKeys = false,
  indent = 2
): { ok: true; formatted: string } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: true, formatted: '' };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const out = sortKeys ? sortJsonValueDeep(parsed) : parsed;
    return { ok: true, formatted: JSON.stringify(out, null, indent) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid JSON syntax',
    };
  }
}

export function formatXml(
  text: string,
  indentSize = 2
): { ok: true; formatted: string } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: true, formatted: '' };

  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(trimmed, 'application/xml');
      const parseErr = doc.querySelector('parsererror');
      if (parseErr) {
        const msg = parseErr.textContent?.trim().split('\n')[0] || 'Malformed XML';
        return { ok: false, error: msg };
      }
    } catch {
      // fallback to tokenizer below
    }
  }

  // Tokenize XML into tags, comments, CDATA, declarations, and text nodes
  const tokens: string[] = [];
  const tokenRegex = /(<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<[^>]+>|[^<]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(trimmed)) !== null) {
    const raw = match[0];
    if (raw.startsWith('<')) {
      tokens.push(raw.trim());
    } else {
      const cleaned = raw.replace(/\s+/g, ' ').trim();
      if (cleaned) tokens.push(cleaned);
    }
  }

  const unit = ' '.repeat(indentSize);
  const lines: string[] = [];
  let depth = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const next = tokens[i + 1];
    const afterNext = tokens[i + 2];

    const isDeclOrMeta =
      tok.startsWith('<?') || tok.startsWith('<!DOCTYPE') || tok.startsWith('<!--') || tok.startsWith('<![CDATA[');
    const isClosing = /^<\//.test(tok);
    const isSelfClosing = /\/>$/.test(tok);
    const isOpening = tok.startsWith('<') && !isClosing && !isSelfClosing && !isDeclOrMeta;

    // Keep short leaf elements on a single line: <tag>value</tag>
    if (
      isOpening &&
      next &&
      !next.startsWith('<') &&
      afterNext &&
      /^<\//.test(afterNext)
    ) {
      lines.push(`${unit.repeat(depth)}${tok}${next}${afterNext}`);
      i += 2;
      continue;
    }

    if (isClosing) {
      depth = Math.max(0, depth - 1);
      lines.push(`${unit.repeat(depth)}${tok}`);
    } else if (isOpening) {
      lines.push(`${unit.repeat(depth)}${tok}`);
      depth++;
    } else {
      lines.push(`${unit.repeat(depth)}${tok}`);
    }
  }

  return { ok: true, formatted: lines.join('\n') };
}

function normalizeYamlLine(line: string, indentSize: number): string {
  // Replace leading tabs with spaces and strip trailing whitespace
  const expanded = line.replace(/^\t+/, (tabs) => ' '.repeat(tabs.length * indentSize)).trimEnd();
  if (!expanded.trim()) return '';

  const leadingMatch = expanded.match(/^(\s*)(.*)$/);
  if (!leadingMatch) return expanded;
  const [, rawIndent, body] = leadingMatch;
  if (body.startsWith('#') || body === '---' || body === '...') {
    return `${rawIndent}${body}`;
  }

  // Normalize "key:value" -> "key: value" (avoiding URLs like http:// or quoted strings)
  const keyValMatch = body.match(/^(- )?([a-zA-Z0-9_.-]+):(\S.*)$/);
  if (keyValMatch) {
    const [, dash = '', key, val] = keyValMatch;
    if (!val.startsWith('//')) {
      return `${rawIndent}${dash}${key}: ${val}`;
    }
  }

  return `${rawIndent}${body}`;
}

export function formatYaml(
  text: string,
  sortKeys = false,
  indentSize = 2
): { ok: true; formatted: string } | { ok: false; error: string } {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized.trim()) return { ok: true, formatted: '' };

  const rawLines = normalized.split('\n').map((l) => normalizeYamlLine(l, indentSize));

  // Collapse multiple consecutive blank lines to a single blank line
  const cleanedLines: string[] = [];
  let prevBlank = false;
  for (const line of rawLines) {
    const isBlank = line.length === 0;
    if (isBlank && prevBlank) continue;
    cleanedLines.push(line);
    prevBlank = isBlank;
  }

  while (cleanedLines.length > 0 && cleanedLines[0] === '') cleanedLines.shift();
  while (cleanedLines.length > 0 && cleanedLines[cleanedLines.length - 1] === '') {
    cleanedLines.pop();
  }

  if (!sortKeys) {
    return { ok: true, formatted: cleanedLines.join('\n') };
  }

  // Sort top-level YAML mapping blocks while preserving attached leading comments
  const hasMultiDoc = cleanedLines.some((l, idx) => idx > 0 && l === '---');
  if (hasMultiDoc) {
    return { ok: true, formatted: cleanedLines.join('\n') };
  }

  const preamble: string[] = [];
  const blocks: Array<{ key: string; lines: string[] }> = [];
  let pendingComments: string[] = [];
  let currentBlock: { key: string; lines: string[] } | null = null;

  for (const line of cleanedLines) {
    if (line === '---' && blocks.length === 0 && !currentBlock) {
      preamble.push(line);
      continue;
    }
    const topKeyMatch = line.match(/^([a-zA-Z0-9_."'/-]+)\s*:/);
    if (topKeyMatch) {
      if (currentBlock) blocks.push(currentBlock);
      currentBlock = {
        key: topKeyMatch[1].replace(/^["']|["']$/g, '').toLowerCase(),
        lines: [...pendingComments, line],
      };
      pendingComments = [];
    } else if (line.startsWith('#') && !currentBlock) {
      pendingComments.push(line);
    } else if (currentBlock) {
      currentBlock.lines.push(line);
    } else {
      preamble.push(line);
    }
  }
  if (currentBlock) blocks.push(currentBlock);

  if (blocks.length <= 1) {
    return { ok: true, formatted: cleanedLines.join('\n') };
  }

  blocks.sort((a, b) => a.key.localeCompare(b.key));
  const out: string[] = [];
  if (preamble.length > 0) out.push(...preamble);
  for (const blk of blocks) {
    while (blk.lines.length > 0 && blk.lines[blk.lines.length - 1] === '') {
      blk.lines.pop();
    }
    out.push(...blk.lines);
  }
  if (pendingComments.length > 0) out.push(...pendingComments);

  return { ok: true, formatted: out.join('\n') };
}

export function formatStructuredText(
  text: string,
  kind: StructuredFormatKind,
  sortKeys = false
): { ok: true; formatted: string } | { ok: false; error: string } {
  const eol = detectLineEnding(text);
  const res =
    kind === 'json'
      ? formatJson(text, sortKeys)
      : kind === 'xml'
        ? formatXml(text)
        : formatYaml(text, sortKeys);

  if (!res.ok) return res;
  if (eol === 'CRLF') {
    return { ok: true, formatted: convertLineEndings(res.formatted, 'CRLF') };
  }
  return res;
}
