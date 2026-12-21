import {
  CharDiffSegment,
  DiffAlgorithm,
  ImportanceRules,
  MergeHunk,
  TextDiffRow,
} from './types';
import { CodeLanguage, normalizeLineWithLanguage } from './syntax';

export function normalizeLineForImportance(
  line: string,
  rules: ImportanceRules,
  lang: CodeLanguage = 'plain',
  preserveIndentation?: boolean
): string {
  return normalizeLineWithLanguage(line, rules, lang, preserveIndentation);
}

interface RawOp {
  type: 'equal' | 'delete' | 'insert';
  leftIdx?: number;
  rightIdx?: number;
}

// LCS-based Myers / Patience line alignment
function computeLcsOps(a: string[], b: string[]): RawOp[] {
  const n = a.length;
  const m = b.length;

  // Trim common prefix and suffix for speed
  let start = 0;
  while (start < n && start < m && a[start] === b[start]) start++;
  let endA = n - 1;
  let endB = m - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const ops: RawOp[] = [];
  for (let i = 0; i < start; i++) {
    ops.push({ type: 'equal', leftIdx: i, rightIdx: i });
  }

  const midN = endA - start + 1;
  const midM = endB - start + 1;

  if (midN > 0 && midM > 0) {
    const dp: Int32Array[] = Array.from({ length: midN + 1 }, () => new Int32Array(midM + 1));
    for (let i = midN - 1; i >= 0; i--) {
      for (let j = midM - 1; j >= 0; j--) {
        if (a[start + i] === b[start + j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < midN && j < midM) {
      if (a[start + i] === b[start + j]) {
        ops.push({ type: 'equal', leftIdx: start + i, rightIdx: start + j });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: 'delete', leftIdx: start + i });
        i++;
      } else {
        ops.push({ type: 'insert', rightIdx: start + j });
        j++;
      }
    }
    while (i < midN) {
      ops.push({ type: 'delete', leftIdx: start + i });
      i++;
    }
    while (j < midM) {
      ops.push({ type: 'insert', rightIdx: start + j });
      j++;
    }
  } else {
    for (let i = 0; i < midN; i++) ops.push({ type: 'delete', leftIdx: start + i });
    for (let j = 0; j < midM; j++) ops.push({ type: 'insert', rightIdx: start + j });
  }

  for (let i = endA + 1, j = endB + 1; i < n && j < m; i++, j++) {
    ops.push({ type: 'equal', leftIdx: i, rightIdx: j });
  }

  return ops;
}

// Patience diff anchors unique matching lines first, then diffs between anchors
function computePatienceOps(a: string[], b: string[], offsetA = 0, offsetB = 0): RawOp[] {
  const countA = new Map<string, number>();
  const countB = new Map<string, number>();
  const posA = new Map<string, number>();
  const posB = new Map<string, number>();

  a.forEach((line, idx) => {
    countA.set(line, (countA.get(line) ?? 0) + 1);
    posA.set(line, idx);
  });
  b.forEach((line, idx) => {
    countB.set(line, (countB.get(line) ?? 0) + 1);
    posB.set(line, idx);
  });

  const uniqueMatches: Array<{ aIdx: number; bIdx: number }> = [];
  for (let i = 0; i < a.length; i++) {
    const line = a[i];
    if (countA.get(line) === 1 && countB.get(line) === 1) {
      uniqueMatches.push({ aIdx: i, bIdx: posB.get(line)! });
    }
  }

  if (uniqueMatches.length === 0) {
    return computeLcsOps(a, b).map((op) => ({
      type: op.type,
      leftIdx: op.leftIdx !== undefined ? op.leftIdx + offsetA : undefined,
      rightIdx: op.rightIdx !== undefined ? op.rightIdx + offsetB : undefined,
    }));
  }

  // LIS on bIdx
  const tails: number[] = [];
  const prev = new Int32Array(uniqueMatches.length).fill(-1);
  for (let i = 0; i < uniqueMatches.length; i++) {
    const bVal = uniqueMatches[i].bIdx;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (uniqueMatches[tails[mid]].bIdx < bVal) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }

  const anchors: Array<{ aIdx: number; bIdx: number }> = [];
  let cur = tails[tails.length - 1];
  while (cur !== -1) {
    anchors.push(uniqueMatches[cur]);
    cur = prev[cur];
  }
  anchors.reverse();

  const result: RawOp[] = [];
  let lastA = 0;
  let lastB = 0;
  for (const anchor of anchors) {
    if (anchor.aIdx > lastA || anchor.bIdx > lastB) {
      const sub = computeLcsOps(a.slice(lastA, anchor.aIdx), b.slice(lastB, anchor.bIdx));
      for (const op of sub) {
        result.push({
          type: op.type,
          leftIdx: op.leftIdx !== undefined ? op.leftIdx + offsetA + lastA : undefined,
          rightIdx: op.rightIdx !== undefined ? op.rightIdx + offsetB + lastB : undefined,
        });
      }
    }
    result.push({
      type: 'equal',
      leftIdx: anchor.aIdx + offsetA,
      rightIdx: anchor.bIdx + offsetB,
    });
    lastA = anchor.aIdx + 1;
    lastB = anchor.bIdx + 1;
  }

  if (lastA < a.length || lastB < b.length) {
    const sub = computeLcsOps(a.slice(lastA), b.slice(lastB));
    for (const op of sub) {
      result.push({
        type: op.type,
        leftIdx: op.leftIdx !== undefined ? op.leftIdx + offsetA + lastA : undefined,
        rightIdx: op.rightIdx !== undefined ? op.rightIdx + offsetB + lastB : undefined,
      });
    }
  }
  return result;
}

export function diffText(
  leftText: string,
  rightText: string,
  rules: ImportanceRules,
  algorithm: DiffAlgorithm = 'myers',
  lang: CodeLanguage = 'plain',
  preserveIndentation?: boolean
): TextDiffRow[] {
  const leftLines = leftText.split(/\n/);
  const rightLines = rightText.split(/\n/);

  const leftNorm = leftLines.map((l) =>
    normalizeLineWithLanguage(l, rules, lang, preserveIndentation)
  );
  const rightNorm = rightLines.map((l) =>
    normalizeLineWithLanguage(l, rules, lang, preserveIndentation)
  );

  const ops =
    algorithm === 'patience'
      ? computePatienceOps(leftNorm, rightNorm)
      : computeLcsOps(leftNorm, rightNorm);

  // Pair adjacent deletes + inserts into side-by-side modified rows
  const rows: TextDiffRow[] = [];
  let rowId = 0;
  let hunkId = 0;
  let i = 0;

  while (i < ops.length) {
    if (ops[i].type === 'equal') {
      const lIdx = ops[i].leftIdx!;
      const rIdx = ops[i].rightIdx!;
      const rawLeft = leftLines[lIdx];
      const rawRight = rightLines[rIdx];
      const exactEqual = rawLeft === rawRight;
      rows.push({
        id: rowId++,
        leftLineNo: lIdx + 1,
        rightLineNo: rIdx + 1,
        leftText: rawLeft,
        rightText: rawRight,
        status: exactEqual ? 'equal' : 'unimportant',
        hunkId: exactEqual ? null : hunkId++,
      });
      i++;
      continue;
    }

    const delGroup: number[] = [];
    const insGroup: number[] = [];
    while (i < ops.length && ops[i].type !== 'equal') {
      if (ops[i].type === 'delete' && ops[i].leftIdx !== undefined) {
        delGroup.push(ops[i].leftIdx!);
      } else if (ops[i].type === 'insert' && ops[i].rightIdx !== undefined) {
        insGroup.push(ops[i].rightIdx!);
      }
      i++;
    }

    const currentHunk = hunkId++;
    const pairLen = Math.max(delGroup.length, insGroup.length);
    for (let k = 0; k < pairLen; k++) {
      const lIdx = delGroup[k];
      const rIdx = insGroup[k];
      if (lIdx !== undefined && rIdx !== undefined) {
        rows.push({
          id: rowId++,
          leftLineNo: lIdx + 1,
          rightLineNo: rIdx + 1,
          leftText: leftLines[lIdx],
          rightText: rightLines[rIdx],
          status: 'modified',
          hunkId: currentHunk,
        });
      } else if (lIdx !== undefined) {
        rows.push({
          id: rowId++,
          leftLineNo: lIdx + 1,
          rightLineNo: null,
          leftText: leftLines[lIdx],
          rightText: '',
          status: 'left-only',
          hunkId: currentHunk,
        });
      } else if (rIdx !== undefined) {
        rows.push({
          id: rowId++,
          leftLineNo: null,
          rightLineNo: rIdx + 1,
          leftText: '',
          rightText: rightLines[rIdx],
          status: 'right-only',
          hunkId: currentHunk,
        });
      }
    }
  }

  return rows;
}

export function diffLineCharacters(
  left: string,
  right: string
): { leftSegments: CharDiffSegment[]; rightSegments: CharDiffSegment[] } {
  if (left === right) {
    return {
      leftSegments: [{ text: left, type: 'equal' }],
      rightSegments: [{ text: right, type: 'equal' }],
    };
  }
  // Tokenize by word/symbol for fast, readable intra-line diffs
  const tokenize = (s: string) => s.match(/\w+|\s+|[^\w\s]/g) ?? [];
  const a = tokenize(left);
  const b = tokenize(right);
  const ops = computeLcsOps(a, b);

  const leftSegments: CharDiffSegment[] = [];
  const rightSegments: CharDiffSegment[] = [];

  const pushSeg = (arr: CharDiffSegment[], text: string, type: CharDiffSegment['type']) => {
    if (!text) return;
    const prev = arr[arr.length - 1];
    if (prev && prev.type === type) prev.text += text;
    else arr.push({ text, type });
  };

  for (const op of ops) {
    if (op.type === 'equal') {
      pushSeg(leftSegments, a[op.leftIdx!], 'equal');
      pushSeg(rightSegments, b[op.rightIdx!], 'equal');
    } else if (op.type === 'delete') {
      pushSeg(leftSegments, a[op.leftIdx!], 'removed');
    } else if (op.type === 'insert') {
      pushSeg(rightSegments, b[op.rightIdx!], 'added');
    }
  }

  return { leftSegments, rightSegments };
}

export function generateUnifiedPatch(
  leftName: string,
  rightName: string,
  rows: TextDiffRow[]
): string {
  const lines: string[] = [`--- a/${leftName}`, `+++ b/${rightName}`];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].status === 'equal') {
      i++;
      continue;
    }
    const start = Math.max(0, i - 3);
    let end = i;
    while (end < rows.length) {
      if (rows[end].status !== 'equal') {
        end++;
      } else {
        let eqRun = 0;
        while (end + eqRun < rows.length && rows[end + eqRun].status === 'equal') eqRun++;
        if (eqRun > 6 || end + eqRun >= rows.length) {
          end = Math.min(rows.length, end + 3);
          break;
        }
        end += eqRun;
      }
    }

    const slice = rows.slice(start, end);
    const lStart = slice.find((r) => r.leftLineNo !== null)?.leftLineNo ?? 1;
    const rStart = slice.find((r) => r.rightLineNo !== null)?.rightLineNo ?? 1;
    const lCount = slice.filter((r) => r.leftLineNo !== null).length;
    const rCount = slice.filter((r) => r.rightLineNo !== null).length;
    lines.push(`@@ -${lStart},${lCount} +${rStart},${rCount} @@`);

    for (const r of slice) {
      if (r.status === 'equal') {
        lines.push(` ${r.leftText}`);
      } else if (r.status === 'left-only') {
        lines.push(`-${r.leftText}`);
      } else if (r.status === 'right-only') {
        lines.push(`+${r.rightText}`);
      } else {
        lines.push(`-${r.leftText}`);
        lines.push(`+${r.rightText}`);
      }
    }
    i = end;
  }
  return lines.join('\n') + '\n';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateTextHtmlReport(
  leftName: string,
  rightName: string,
  rows: TextDiffRow[]
): string {
  let modifiedCount = 0;
  let leftOnlyCount = 0;
  let rightOnlyCount = 0;
  let minorCount = 0;
  let equalCount = 0;

  const rowHtml: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.status === 'modified') modifiedCount++;
    else if (r.status === 'left-only') leftOnlyCount++;
    else if (r.status === 'right-only') rightOnlyCount++;
    else if (r.status === 'unimportant') minorCount++;
    else equalCount++;

    let leftContent = escapeHtml(r.leftText);
    let rightContent = escapeHtml(r.rightText);
    if (r.status === 'modified') {
      const cd = diffLineCharacters(r.leftText, r.rightText);
      leftContent = cd.leftSegments
        .map((s) =>
          s.type === 'removed' ? `<mark class="del">${escapeHtml(s.text)}</mark>` : escapeHtml(s.text)
        )
        .join('');
      rightContent = cd.rightSegments
        .map((s) =>
          s.type === 'added' ? `<mark class="ins">${escapeHtml(s.text)}</mark>` : escapeHtml(s.text)
        )
        .join('');
    }

    const rowCls =
      r.status === 'modified'
        ? 'mod'
        : r.status === 'left-only'
          ? 'lonly'
          : r.status === 'right-only'
            ? 'ronly'
            : r.status === 'unimportant'
              ? 'minor'
              : 'eq';

    rowHtml.push(
      `<tr class="${rowCls}"><td class="ln">${r.leftLineNo ?? ''}</td><td class="code l">${leftContent || '&nbsp;'}</td><td class="ln">${r.rightLineNo ?? ''}</td><td class="code r">${rightContent || '&nbsp;'}</td></tr>`
    );
  }

  const generatedAt = new Date().toLocaleString();
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Text Diff Report — ${escapeHtml(leftName)} vs ${escapeHtml(rightName)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #0f172a; background: #f8fafc; }
  header { padding: 16px 20px; background: #fff; border-bottom: 1px solid #e2e8f0; }
  h1 { margin: 0 0 6px; font-size: 16px; font-weight: 700; }
  .meta { font-size: 12px; color: #475569; display: flex; flex-wrap: wrap; gap: 14px; }
  .stats { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 12px; font-size: 12px; font-variant-numeric: tabular-nums; }
  .badge { padding: 2px 8px; border-radius: 4px; font-weight: 600; }
  .b-mod { background: #fee2e2; color: #b91c1c; }
  .b-add { background: #dcfce7; color: #15803d; }
  .b-del { background: #ede9fe; color: #6d28d9; }
  .b-min { background: #dbeafe; color: #1d4ed8; }
  .b-eq { background: #f1f5f9; color: #475569; }
  main { padding: 16px 20px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; background: #fff; border: 1px solid #cbd5e1; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; line-height: 1.5; }
  thead th { text-align: left; padding: 8px 10px; background: #f1f5f9; border-bottom: 1px solid #cbd5e1; font-size: 11px; color: #334155; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  td { vertical-align: top; border-bottom: 1px solid #f1f5f9; }
  td.ln { width: 48px; text-align: right; padding: 1px 8px; color: #94a3b8; background: #f8fafc; border-right: 1px solid #e2e8f0; user-select: none; }
  td.code { padding: 1px 10px; white-space: pre-wrap; word-break: break-word; }
  td.code.l { border-right: 1px solid #cbd5e1; }
  tr.mod td.l, tr.lonly td.l { background: #fef2f2; }
  tr.mod td.r, tr.ronly td.r { background: #f0fdf4; }
  tr.lonly td.r, tr.ronly td.l { background: #f8fafc; }
  tr.minor td.l, tr.minor td.r { background: #eff6ff; }
  mark.del { background: #fecaca; color: #7f1d1d; border-radius: 2px; }
  mark.ins { background: #bbf7d0; color: #14532d; border-radius: 2px; }
  @media print { body { background: #fff; } main { padding: 8px 0; } }
</style>
</head>
<body>
  <header>
    <h1>OpenCompare — Side-by-Side Text Diff Report</h1>
    <div class="meta">
      <span><strong>Left:</strong> ${escapeHtml(leftName)}</span>
      <span><strong>Right:</strong> ${escapeHtml(rightName)}</span>
      <span><strong>Generated:</strong> ${escapeHtml(generatedAt)}</span>
    </div>
    <div class="stats">
      <span class="badge b-mod">${modifiedCount} modified</span>
      <span class="badge b-del">${leftOnlyCount} left-only</span>
      <span class="badge b-add">${rightOnlyCount} right-only</span>
      <span class="badge b-min">${minorCount} minor</span>
      <span class="badge b-eq">${equalCount} identical (${rows.length} total rows)</span>
    </div>
  </header>
  <main>
    <table>
      <thead>
        <tr>
          <th style="width:48px">#</th>
          <th>${escapeHtml(leftName)}</th>
          <th style="width:48px">#</th>
          <th>${escapeHtml(rightName)}</th>
        </tr>
      </thead>
      <tbody>
        ${rowHtml.join('\n')}
      </tbody>
    </table>
  </main>
</body>
</html>`;
}

// 3-Way Merge Engine (Base vs Left & Base vs Right)
export function computeThreeWayMerge(
  baseText: string,
  leftText: string,
  rightText: string
): MergeHunk[] {
  const baseLines = baseText.split(/\n/);
  const leftLines = leftText.split(/\n/);
  const rightLines = rightText.split(/\n/);

  const leftOps = computeLcsOps(baseLines, leftLines);
  const rightOps = computeLcsOps(baseLines, rightLines);

  // Map each base line index (0..baseLines.length) to edits on each side
  type EditMap = Map<number, { replaceBase: boolean; replacement: string[]; before: string[] }>;

  function buildEditMap(ops: RawOp[], targetLines: string[]): EditMap {
    const map: EditMap = new Map();
    const ensure = (idx: number) => {
      if (!map.has(idx)) {
        map.set(idx, { replaceBase: false, replacement: [], before: [] });
      }
      return map.get(idx)!;
    };

    let i = 0;
    while (i < ops.length) {
      if (ops[i].type === 'equal') {
        i++;
        continue;
      }
      const deletedBase: number[] = [];
      const insertedTarget: string[] = [];
      while (i < ops.length && ops[i].type !== 'equal') {
        if (ops[i].type === 'delete' && ops[i].leftIdx !== undefined) {
          deletedBase.push(ops[i].leftIdx!);
        } else if (ops[i].type === 'insert' && ops[i].rightIdx !== undefined) {
          insertedTarget.push(targetLines[ops[i].rightIdx!]);
        }
        i++;
      }

      if (deletedBase.length > 0) {
        const first = deletedBase[0];
        const entry = ensure(first);
        entry.replaceBase = true;
        entry.replacement = insertedTarget;
        for (let k = 1; k < deletedBase.length; k++) {
          const rest = ensure(deletedBase[k]);
          rest.replaceBase = true;
          rest.replacement = [];
        }
      } else {
        // Pure insertion before next equal base index (or end of file)
        const nextBase = i < ops.length && ops[i].leftIdx !== undefined ? ops[i].leftIdx! : baseLines.length;
        const entry = ensure(nextBase);
        entry.before.push(...insertedTarget);
      }
    }
    return map;
  }

  const leftEdits = buildEditMap(leftOps, leftLines);
  const rightEdits = buildEditMap(rightOps, rightLines);

  const hunks: MergeHunk[] = [];
  let nextId = 0;

  const pushHunk = (
    kind: MergeHunk['kind'],
    b: string[],
    l: string[],
    r: string[]
  ) => {
    const prev = hunks[hunks.length - 1];
    if (prev && prev.kind === kind && kind === 'equal') {
      prev.baseLines.push(...b);
      prev.leftLines.push(...l);
      prev.rightLines.push(...r);
      return;
    }
    hunks.push({
      id: nextId++,
      kind,
      baseLines: b,
      leftLines: l,
      rightLines: r,
      resolution: kind === 'auto-right' ? 'right' : 'left',
    });
  };

  for (let bIdx = 0; bIdx <= baseLines.length; bIdx++) {
    const lEdit = leftEdits.get(bIdx);
    const rEdit = rightEdits.get(bIdx);

    // Handle pure insertions before bIdx
    const lIns = lEdit?.before ?? [];
    const rIns = rEdit?.before ?? [];
    if (lIns.length > 0 || rIns.length > 0) {
      if (lIns.join('\n') === rIns.join('\n')) {
        pushHunk('equal', [], lIns, rIns);
      } else if (lIns.length > 0 && rIns.length === 0) {
        pushHunk('auto-left', [], lIns, []);
      } else if (rIns.length > 0 && lIns.length === 0) {
        pushHunk('auto-right', [], [], rIns);
      } else {
        pushHunk('conflict', [], lIns, rIns);
      }
    }

    if (bIdx === baseLines.length) break;

    const baseLine = baseLines[bIdx];
    const lChanged = lEdit?.replaceBase ?? false;
    const rChanged = rEdit?.replaceBase ?? false;
    const lOut = lChanged ? lEdit!.replacement : [baseLine];
    const rOut = rChanged ? rEdit!.replacement : [baseLine];

    if (!lChanged && !rChanged) {
      pushHunk('equal', [baseLine], [baseLine], [baseLine]);
    } else if (lOut.join('\n') === rOut.join('\n')) {
      pushHunk('equal', [baseLine], lOut, rOut);
    } else if (lChanged && !rChanged) {
      pushHunk('auto-left', [baseLine], lOut, [baseLine]);
    } else if (!lChanged && rChanged) {
      pushHunk('auto-right', [baseLine], [baseLine], rOut);
    } else {
      pushHunk('conflict', [baseLine], lOut, rOut);
    }
  }

  return hunks;
}

export function renderMergedOutput(hunks: MergeHunk[]): string {
  const out: string[] = [];
  for (const h of hunks) {
    if (h.kind === 'equal') {
      out.push(...h.leftLines);
    } else if (h.resolution === 'custom' && h.customText !== undefined) {
      out.push(h.customText);
    } else if (h.resolution === 'left') {
      out.push(...h.leftLines);
    } else if (h.resolution === 'right') {
      out.push(...h.rightLines);
    } else if (h.resolution === 'base') {
      out.push(...h.baseLines);
    } else if (h.resolution === 'both-lr') {
      out.push(...h.leftLines, ...h.rightLines);
    } else if (h.resolution === 'both-rl') {
      out.push(...h.rightLines, ...h.leftLines);
    }
  }
  return out.join('\n');
}
