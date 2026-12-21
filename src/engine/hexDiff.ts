export interface HexRow {
  offset: number;
  leftBytes: Array<number | null>;
  rightBytes: Array<number | null>;
  diffs: boolean[];
  hasDiff: boolean;
}

/**
 * Fast O(N) scan for virtualized Hex Compare — avoids allocating millions of HexRow objects
 * for multi-megabyte binary files while still computing exact diff counts and diff row indices.
 */
export function scanHexDiffSummary(
  left: Uint8Array,
  right: Uint8Array,
  bytesPerRow = 16
): { rowCount: number; diffByteCount: number; diffRowIndices: number[] } {
  const maxLen = Math.max(left.length, right.length);
  const rowCount = Math.max(1, Math.ceil(maxLen / bytesPerRow));
  const diffRowIndices: number[] = [];
  let diffByteCount = 0;
  const leftLen = left.length;
  const rightLen = right.length;

  for (let r = 0; r < rowCount; r++) {
    const offset = r * bytesPerRow;
    let rowHasDiff = false;
    for (let c = 0; c < bytesPerRow; c++) {
      const idx = offset + c;
      if (idx >= maxLen) break;
      const lb = idx < leftLen ? left[idx] : -1;
      const rb = idx < rightLen ? right[idx] : -1;
      if (lb !== rb) {
        rowHasDiff = true;
        diffByteCount++;
      }
    }
    if (rowHasDiff) diffRowIndices.push(r);
  }

  return { rowCount, diffByteCount, diffRowIndices };
}

/**
 * Materializes a single 16-byte HexRow on demand for the currently visible virtualized window.
 */
export function buildSingleHexRow(
  left: Uint8Array,
  right: Uint8Array,
  rowIndex: number,
  bytesPerRow = 16
): HexRow {
  const offset = rowIndex * bytesPerRow;
  const leftBytes: Array<number | null> = new Array(bytesPerRow);
  const rightBytes: Array<number | null> = new Array(bytesPerRow);
  const diffs: boolean[] = new Array(bytesPerRow);
  let hasDiff = false;

  for (let c = 0; c < bytesPerRow; c++) {
    const idx = offset + c;
    const lb = idx < left.length ? left[idx] : null;
    const rb = idx < right.length ? right[idx] : null;
    const isDiff = lb !== rb;
    leftBytes[c] = lb;
    rightBytes[c] = rb;
    diffs[c] = isDiff;
    if (isDiff) hasDiff = true;
  }

  return { offset, leftBytes, rightBytes, diffs, hasDiff };
}

export function buildHexDiffRows(
  left: Uint8Array,
  right: Uint8Array,
  bytesPerRow = 16
): { rows: HexRow[]; diffByteCount: number; diffRowIndices: number[] } {
  const summary = scanHexDiffSummary(left, right, bytesPerRow);
  const rows: HexRow[] = new Array(summary.rowCount);
  for (let r = 0; r < summary.rowCount; r++) {
    rows[r] = buildSingleHexRow(left, right, r, bytesPerRow);
  }
  return {
    rows,
    diffByteCount: summary.diffByteCount,
    diffRowIndices: summary.diffRowIndices,
  };
}

export function parseHexSearchQuery(
  query: string,
  mode: 'hex' | 'ascii'
): Uint8Array | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  if (mode === 'ascii') {
    return new TextEncoder().encode(trimmed);
  }

  // Strip 0x prefixes and whitespace, parse pairs of hex nibbles
  const compact = trimmed.replace(/0x/gi, '').replace(/[\s,:-]+/g, '');
  if (!compact || !/^[0-9a-fA-F]+$/.test(compact)) return null;
  const padded = compact.length % 2 === 1 ? `0${compact}` : compact;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function findBytePatternOffsets(
  haystack: Uint8Array,
  needle: Uint8Array,
  maxResults = 2000
): number[] {
  const nLen = needle.length;
  const hLen = haystack.length;
  if (nLen === 0 || hLen < nLen) return [];

  const matches: number[] = [];
  const first = needle[0];
  const limit = hLen - nLen;

  for (let i = 0; i <= limit; i++) {
    if (haystack[i] !== first) continue;
    let ok = true;
    for (let j = 1; j < nLen; j++) {
      if (haystack[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      matches.push(i);
      if (matches.length >= maxResults) break;
    }
  }
  return matches;
}

export function byteToHex(b: number | null): string {
  if (b === null) return '..';
  return b.toString(16).toUpperCase().padStart(2, '0');
}

export function byteToAscii(b: number | null): string {
  if (b === null) return ' ';
  return b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
}
