export interface HexRow {
  offset: number;
  leftBytes: Array<number | null>;
  rightBytes: Array<number | null>;
  diffs: boolean[];
  hasDiff: boolean;
}

export function buildHexDiffRows(
  left: Uint8Array,
  right: Uint8Array,
  bytesPerRow = 16
): { rows: HexRow[]; diffByteCount: number; diffRowIndices: number[] } {
  const maxLen = Math.max(left.length, right.length);
  const rowCount = Math.max(1, Math.ceil(maxLen / bytesPerRow));
  const rows: HexRow[] = [];
  const diffRowIndices: number[] = [];
  let diffByteCount = 0;

  for (let r = 0; r < rowCount; r++) {
    const offset = r * bytesPerRow;
    const leftBytes: Array<number | null> = [];
    const rightBytes: Array<number | null> = [];
    const diffs: boolean[] = [];
    let hasDiff = false;

    for (let c = 0; c < bytesPerRow; c++) {
      const idx = offset + c;
      const lb = idx < left.length ? left[idx] : null;
      const rb = idx < right.length ? right[idx] : null;
      const isDiff = lb !== rb;
      leftBytes.push(lb);
      rightBytes.push(rb);
      diffs.push(isDiff);
      if (isDiff) {
        hasDiff = true;
        diffByteCount++;
      }
    }

    if (hasDiff) diffRowIndices.push(r);
    rows.push({ offset, leftBytes, rightBytes, diffs, hasDiff });
  }

  return { rows, diffByteCount, diffRowIndices };
}

export function byteToHex(b: number | null): string {
  if (b === null) return '..';
  return b.toString(16).toUpperCase().padStart(2, '0');
}

export function byteToAscii(b: number | null): string {
  if (b === null) return ' ';
  return b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
}
