export interface ParsedTable {
  headers: string[];
  rows: string[][];
  delimiter?: ',' | '\t';
}

export interface TableRowDiff {
  key: string;
  status: 'same' | 'modified' | 'left-only' | 'right-only';
  leftRowIdx: number | null;
  rightRowIdx: number | null;
  leftCells: string[] | null;
  rightCells: string[] | null;
  cellDiffs: boolean[];
}

export function parseCsv(text: string): ParsedTable {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return { headers: [], rows: [], delimiter: ',' };

  const delimiter: ',' | '\t' = lines[0].includes('\t') ? '\t' : ',';

  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  };

  const headers = parseLine(lines[0]);
  const rows = lines.slice(1).map(parseLine);
  return { headers, rows, delimiter };
}

function escapeCsvCell(value: string, delimiter: string): string {
  if (
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r')
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function serializeCsv(table: ParsedTable, delimiter?: string): string {
  const sep = delimiter ?? table.delimiter ?? ',';
  const lines: string[] = [];
  if (table.headers.length > 0) {
    lines.push(table.headers.map((h) => escapeCsvCell(h, sep)).join(sep));
  }
  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    const colLen = Math.max(table.headers.length, row.length);
    const cells: string[] = [];
    for (let c = 0; c < colLen; c++) {
      cells.push(escapeCsvCell(row[c] ?? '', sep));
    }
    lines.push(cells.join(sep));
  }
  return lines.join('\n') + (lines.length > 0 ? '\n' : '');
}

export function diffTables(
  left: ParsedTable,
  right: ParsedTable,
  keyColIndex: number | null,
  ignoredCols: Set<number>,
  numericTolerance: number
): { headers: string[]; diffs: TableRowDiff[] } {
  const colCount = Math.max(left.headers.length, right.headers.length);
  const headers = Array.from(
    { length: colCount },
    (_, i) => left.headers[i] || right.headers[i] || `Col ${i + 1}`
  );

  const cellsMatch = (a: string, b: string, colIdx: number): boolean => {
    if (ignoredCols.has(colIdx)) return true;
    if (a === b) return true;
    if (numericTolerance > 0) {
      const na = Number(a.replace(/[$,]/g, ''));
      const nb = Number(b.replace(/[$,]/g, ''));
      if (!Number.isNaN(na) && !Number.isNaN(nb)) {
        return Math.abs(na - nb) <= numericTolerance;
      }
    }
    return false;
  };

  const diffs: TableRowDiff[] = [];

  if (keyColIndex === null || keyColIndex < 0 || keyColIndex >= colCount) {
    const maxLen = Math.max(left.rows.length, right.rows.length);
    for (let i = 0; i < maxLen; i++) {
      const l = left.rows[i] ?? null;
      const r = right.rows[i] ?? null;
      if (l && r) {
        const cellDiffs = headers.map((_, c) => !cellsMatch(l[c] ?? '', r[c] ?? '', c));
        diffs.push({
          key: `Row ${i + 1}`,
          status: cellDiffs.some(Boolean) ? 'modified' : 'same',
          leftRowIdx: i,
          rightRowIdx: i,
          leftCells: l,
          rightCells: r,
          cellDiffs,
        });
      } else if (l) {
        diffs.push({
          key: `Row ${i + 1}`,
          status: 'left-only',
          leftRowIdx: i,
          rightRowIdx: null,
          leftCells: l,
          rightCells: null,
          cellDiffs: headers.map(() => true),
        });
      } else if (r) {
        diffs.push({
          key: `Row ${i + 1}`,
          status: 'right-only',
          leftRowIdx: null,
          rightRowIdx: i,
          leftCells: null,
          rightCells: r,
          cellDiffs: headers.map(() => true),
        });
      }
    }
    return { headers, diffs };
  }

  // Key-column alignment (Beyond Compare signature Data Compare behavior)
  const leftMap = new Map<string, { idx: number; row: string[] }>();
  const rightMap = new Map<string, { idx: number; row: string[] }>();
  left.rows.forEach((row, idx) => {
    const k = row[keyColIndex] || `__left_${idx}`;
    leftMap.set(k, { idx, row });
  });
  right.rows.forEach((row, idx) => {
    const k = row[keyColIndex] || `__right_${idx}`;
    rightMap.set(k, { idx, row });
  });

  const allKeys = Array.from(new Set([...leftMap.keys(), ...rightMap.keys()])).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );

  for (const key of allKeys) {
    const lEntry = leftMap.get(key) ?? null;
    const rEntry = rightMap.get(key) ?? null;
    if (lEntry && rEntry) {
      const cellDiffs = headers.map((_, c) => !cellsMatch(lEntry.row[c] ?? '', rEntry.row[c] ?? '', c));
      diffs.push({
        key,
        status: cellDiffs.some(Boolean) ? 'modified' : 'same',
        leftRowIdx: lEntry.idx,
        rightRowIdx: rEntry.idx,
        leftCells: lEntry.row,
        rightCells: rEntry.row,
        cellDiffs,
      });
    } else if (lEntry) {
      diffs.push({
        key,
        status: 'left-only',
        leftRowIdx: lEntry.idx,
        rightRowIdx: null,
        leftCells: lEntry.row,
        rightCells: null,
        cellDiffs: headers.map(() => true),
      });
    } else if (rEntry) {
      diffs.push({
        key,
        status: 'right-only',
        leftRowIdx: null,
        rightRowIdx: rEntry.idx,
        leftCells: null,
        rightCells: rEntry.row,
        cellDiffs: headers.map(() => true),
      });
    }
  }

  return { headers, diffs };
}
