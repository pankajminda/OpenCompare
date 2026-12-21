import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  KeyRound,
  Redo2,
  Save,
  Undo2,
  Upload,
} from 'lucide-react';
import { TableRowDiff, diffTables, parseCsv, serializeCsv } from '../engine/tableDiff';
import { SAMPLE_CSV_LEFT, SAMPLE_CSV_RIGHT } from '../engine/sampleData';
import { downloadTextFile } from '../engine/vfs';
import { isTauriDesktop, writeNativeFileText } from '../engine/tauriAdapter';

interface TableCompareViewProps {
  initialLeftText?: string;
  initialRightText?: string;
  initialLeftName?: string;
  initialRightName?: string;
  initialLeftNativePath?: string;
  initialRightNativePath?: string;
}

const ROW_HEIGHT = 28;
const OVERSCAN_ROWS = 18;
const MAX_HISTORY = 60;

export const TableCompareView: React.FC<TableCompareViewProps> = ({
  initialLeftText,
  initialRightText,
  initialLeftName,
  initialRightName,
  initialLeftNativePath,
  initialRightNativePath,
}) => {
  const startLeft = initialLeftText ?? SAMPLE_CSV_LEFT;
  const startRight = initialRightText ?? SAMPLE_CSV_RIGHT;

  const [leftCsv, setLeftCsv] = useState(startLeft);
  const [rightCsv, setRightCsv] = useState(startRight);
  const [leftSavedCsv, setLeftSavedCsv] = useState(startLeft);
  const [rightSavedCsv, setRightSavedCsv] = useState(startRight);
  const [leftName, setLeftName] = useState(initialLeftName ?? 'release-v2.3/data/pricing.csv');
  const [rightName, setRightName] = useState(initialRightName ?? 'release-v2.4/data/pricing.csv');
  const [leftNativePath, setLeftNativePath] = useState<string | undefined>(initialLeftNativePath);
  const [rightNativePath, setRightNativePath] = useState<string | undefined>(initialRightNativePath);

  const [keyCol, setKeyCol] = useState<number>(0);
  const [ignoredCols, setIgnoredCols] = useState<Set<number>>(new Set());
  const [tolerance, setTolerance] = useState<number>(0);
  const [diffsOnly, setDiffsOnly] = useState(false);

  const [undoStack, setUndoStack] = useState<Array<{ leftCsv: string; rightCsv: string }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ leftCsv: string; rightCsv: string }>>([]);

  const [editingCell, setEditingCell] = useState<{
    rowKey: string;
    rowIndex: number | null;
    side: 'left' | 'right';
    colIdx: number;
    value: string;
  } | null>(null);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(520);

  const leftInputRef = useRef<HTMLInputElement>(null);
  const rightInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const pendingScrollTopRef = useRef(0);

  const leftDirty = leftCsv !== leftSavedCsv;
  const rightDirty = rightCsv !== rightSavedCsv;

  const flashFeedback = useCallback((msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback((prev) => (prev === msg ? null : prev)), 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const update = () => setViewportHeight(el.clientHeight || 520);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    pendingScrollTopRef.current = e.currentTarget.scrollTop;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      setScrollTop(pendingScrollTopRef.current);
    });
  }, []);

  const leftTable = useMemo(() => parseCsv(leftCsv), [leftCsv]);
  const rightTable = useMemo(() => parseCsv(rightCsv), [rightCsv]);

  const { headers, diffs } = useMemo(
    () => diffTables(leftTable, rightTable, keyCol < 0 ? null : keyCol, ignoredCols, tolerance),
    [leftTable, rightTable, keyCol, ignoredCols, tolerance]
  );

  const visibleDiffs = useMemo(
    () => (diffsOnly ? diffs.filter((d) => d.status !== 'same') : diffs),
    [diffs, diffsOnly]
  );

  const stats = useMemo(() => {
    let same = 0;
    let modified = 0;
    let orphans = 0;
    for (let i = 0; i < diffs.length; i++) {
      const s = diffs[i].status;
      if (s === 'same') same++;
      else if (s === 'modified') modified++;
      else orphans++;
    }
    return { same, modified, orphans };
  }, [diffs]);

  const commitCsvChange = useCallback(
    (nextLeft: string, nextRight: string) => {
      if (nextLeft === leftCsv && nextRight === rightCsv) return;
      setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), { leftCsv, rightCsv }]);
      setRedoStack([]);
      setLeftCsv(nextLeft);
      setRightCsv(nextRight);
    },
    [leftCsv, rightCsv]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), { leftCsv, rightCsv }]);
    setLeftCsv(prev.leftCsv);
    setRightCsv(prev.rightCsv);
    setEditingCell(null);
  }, [undoStack, leftCsv, rightCsv]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), { leftCsv, rightCsv }]);
    setLeftCsv(next.leftCsv);
    setRightCsv(next.rightCsv);
    setEditingCell(null);
  }, [redoStack, leftCsv, rightCsv]);

  const toggleIgnoreCol = (colIdx: number) => {
    setIgnoredCols((prev) => {
      const next = new Set(prev);
      if (next.has(colIdx)) next.delete(colIdx);
      else next.add(colIdx);
      return next;
    });
  };

  const handleLoadCsv = async (side: 'left' | 'right', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (side === 'left') {
      setLeftName(file.name);
      setLeftNativePath(undefined);
      setLeftCsv(text);
      setLeftSavedCsv(text);
    } else {
      setRightName(file.name);
      setRightNativePath(undefined);
      setRightCsv(text);
      setRightSavedCsv(text);
    }
    setEditingCell(null);
    e.target.value = '';
  };

  const handleCommitCellEdit = useCallback(() => {
    if (!editingCell) return;
    const { side, rowIndex, colIdx, value } = editingCell;
    setEditingCell(null);

    const targetTable = side === 'left' ? leftTable : rightTable;
    const nextRows = targetTable.rows.map((r) => [...r]);

    if (rowIndex !== null && rowIndex >= 0 && rowIndex < nextRows.length) {
      const row = nextRows[rowIndex];
      while (row.length <= colIdx) row.push('');
      if (row[colIdx] === value) return;
      row[colIdx] = value;
    } else {
      // Editing an empty cell on an orphan side creates a new row with the edited value
      const newRow = headers.map(() => '');
      newRow[colIdx] = value;
      nextRows.push(newRow);
    }

    const serialized = serializeCsv(
      { headers: targetTable.headers.length > 0 ? targetTable.headers : headers, rows: nextRows, delimiter: targetTable.delimiter }
    );
    if (side === 'left') {
      commitCsvChange(serialized, rightCsv);
    } else {
      commitCsvChange(leftCsv, serialized);
    }
  }, [editingCell, leftTable, rightTable, headers, leftCsv, rightCsv, commitCsvChange]);

  const handleCopyRow = useCallback(
    (diffRow: TableRowDiff, direction: 'to-right' | 'to-left') => {
      if (direction === 'to-right') {
        if (!diffRow.leftCells) return;
        const nextRows = rightTable.rows.map((r) => [...r]);
        const copied = headers.map((_, c) => diffRow.leftCells?.[c] ?? '');
        if (diffRow.rightRowIdx !== null && diffRow.rightRowIdx < nextRows.length) {
          nextRows[diffRow.rightRowIdx] = copied;
        } else {
          nextRows.push(copied);
        }
        const serialized = serializeCsv({
          headers: rightTable.headers.length > 0 ? rightTable.headers : headers,
          rows: nextRows,
          delimiter: rightTable.delimiter ?? leftTable.delimiter,
        });
        commitCsvChange(leftCsv, serialized);
        flashFeedback(`Copied row "${diffRow.key}" → Right`);
      } else {
        if (!diffRow.rightCells) return;
        const nextRows = leftTable.rows.map((r) => [...r]);
        const copied = headers.map((_, c) => diffRow.rightCells?.[c] ?? '');
        if (diffRow.leftRowIdx !== null && diffRow.leftRowIdx < nextRows.length) {
          nextRows[diffRow.leftRowIdx] = copied;
        } else {
          nextRows.push(copied);
        }
        const serialized = serializeCsv({
          headers: leftTable.headers.length > 0 ? leftTable.headers : headers,
          rows: nextRows,
          delimiter: leftTable.delimiter ?? rightTable.delimiter,
        });
        commitCsvChange(serialized, rightCsv);
        flashFeedback(`Copied row "${diffRow.key}" ← Left`);
      }
    },
    [leftTable, rightTable, headers, leftCsv, rightCsv, commitCsvChange, flashFeedback]
  );

  const handleSaveOrExportSide = useCallback(
    async (side: 'left' | 'right', forceDownload = false) => {
      const content = side === 'left' ? leftCsv : rightCsv;
      const nativePath = side === 'left' ? leftNativePath : rightNativePath;
      const rawName = side === 'left' ? leftName : rightName;
      const shortName = rawName.split(/[\\/]/).pop() || `${side}.csv`;

      if (!forceDownload && isTauriDesktop() && nativePath) {
        try {
          await writeNativeFileText(nativePath, content);
          if (side === 'left') setLeftSavedCsv(content);
          else setRightSavedCsv(content);
          flashFeedback(`Saved ${shortName} to disk`);
          return;
        } catch (err) {
          flashFeedback(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
      }

      downloadTextFile(shortName, content, 'text/csv;charset=utf-8');
      if (side === 'left') setLeftSavedCsv(content);
      else setRightSavedCsv(content);
      flashFeedback(`Exported ${shortName}`);
    },
    [leftCsv, rightCsv, leftNativePath, rightNativePath, leftName, rightName, flashFeedback]
  );

  // Keyboard shortcuts (Ctrl+Z, Ctrl+Y, Ctrl+S)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      if (mod && k === 's') {
        e.preventDefault();
        if (leftDirty) void handleSaveOrExportSide('left');
        if (rightDirty) void handleSaveOrExportSide('right');
        if (!leftDirty && !rightDirty) flashFeedback('No unsaved CSV changes');
        return;
      }

      if (isTyping) return;

      if (mod && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((mod && k === 'y') || (mod && e.shiftKey && k === 'z')) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, handleSaveOrExportSide, leftDirty, rightDirty, flashFeedback]);

  // Virtualized slice
  const totalVisible = visibleDiffs.length;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN_ROWS);
  const endIdx = Math.min(
    totalVisible,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN_ROWS
  );
  const topSpacer = startIdx * ROW_HEIGHT;
  const bottomSpacer = Math.max(0, (totalVisible - endIdx) * ROW_HEIGHT);
  const renderedRows = visibleDiffs.slice(startIdx, endIdx);
  const totalCols = headers.length * 2 + 1;

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input
        ref={leftInputRef}
        type="file"
        accept=".csv,.tsv,.txt"
        className="hidden"
        onChange={(e) => void handleLoadCsv('left', e)}
      />
      <input
        ref={rightInputRef}
        type="file"
        accept=".csv,.tsv,.txt"
        className="hidden"
        onChange={(e) => void handleLoadCsv('right', e)}
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <KeyRound className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            <span className="font-medium text-slate-600 dark:text-slate-400">Key:</span>
            <select
              value={keyCol}
              onChange={(e) => setKeyCol(Number(e.target.value))}
              className="h-7 rounded border border-slate-300 bg-white px-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value={-1}>Row Index (Positional)</option>
              {headers.map((h, idx) => (
                <option key={h + idx} value={idx}>
                  {h} (Col {idx + 1})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-medium text-slate-600 dark:text-slate-400">Tolerance:</span>
            <input
              type="number"
              step="0.01"
              min="0"
              value={tolerance}
              onChange={(e) => setTolerance(Math.max(0, Number(e.target.value) || 0))}
              className="h-7 w-16 rounded border border-slate-300 bg-white px-2 font-mono text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={diffsOnly}
              onChange={(e) => setDiffsOnly(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            Diffs Only
          </label>

          <span className="h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo table edit"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo table edit"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Ignore:</span>
            {headers.map((h, idx) => (
              <button
                key={h + idx}
                type="button"
                onClick={() => toggleIgnoreCol(idx)}
                className={`rounded border px-1.5 py-0.5 text-[11px] transition-colors ${
                  ignoredCols.has(idx)
                    ? 'border-blue-600 bg-blue-50 text-blue-700 line-through dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {h}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* File Header Bar */}
      <div className="grid grid-cols-2 border-b border-slate-200 bg-white text-xs dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center justify-between gap-2 border-r border-slate-200 px-3 py-1.5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-1.5">
            {leftDirty && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title="Unsaved Left CSV edits" />
            )}
            <span className="truncate font-mono text-slate-800 dark:text-slate-200" title={leftNativePath || leftName}>
              {leftName}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {isTauriDesktop() && leftNativePath && (
              <button
                type="button"
                disabled={!leftDirty}
                onClick={() => void handleSaveOrExportSide('left', false)}
                className={`flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium ${
                  leftDirty
                    ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                    : 'border-slate-200 text-slate-400 dark:border-slate-700'
                }`}
                title="Save Left CSV back to disk (Ctrl+S)"
              >
                <Save className="h-3 w-3" /> Save
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSaveOrExportSide('left', true)}
              className="flex h-6 items-center gap-1 rounded border border-slate-200 px-1.5 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Export Left table as CSV"
            >
              <Download className="h-3 w-3" /> Export
            </button>
            <button
              type="button"
              onClick={() => leftInputRef.current?.click()}
              className="flex h-6 items-center gap-1 rounded border border-slate-200 px-1.5 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Upload className="h-3 w-3" /> Open
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {rightDirty && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title="Unsaved Right CSV edits" />
            )}
            <span className="truncate font-mono text-slate-800 dark:text-slate-200" title={rightNativePath || rightName}>
              {rightName}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {isTauriDesktop() && rightNativePath && (
              <button
                type="button"
                disabled={!rightDirty}
                onClick={() => void handleSaveOrExportSide('right', false)}
                className={`flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium ${
                  rightDirty
                    ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                    : 'border-slate-200 text-slate-400 dark:border-slate-700'
                }`}
                title="Save Right CSV back to disk (Ctrl+S)"
              >
                <Save className="h-3 w-3" /> Save
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSaveOrExportSide('right', true)}
              className="flex h-6 items-center gap-1 rounded border border-slate-200 px-1.5 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Export Right table as CSV"
            >
              <Download className="h-3 w-3" /> Export
            </button>
            <button
              type="button"
              onClick={() => rightInputRef.current?.click()}
              className="flex h-6 items-center gap-1 rounded border border-slate-200 px-1.5 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Upload className="h-3 w-3" /> Open
            </button>
          </div>
        </div>
      </div>

      {/* Virtualized Split Table Grid with Inline Cell Editing & Copy Row */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-auto"
      >
        <table className="w-full border-collapse text-left font-mono text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <tr>
              {headers.map((h, i) => (
                <th
                  key={`l-${i}`}
                  className={`border-r border-slate-200 px-2.5 py-1.5 dark:border-slate-800 ${
                    i === keyCol ? 'text-amber-700 dark:text-amber-400' : ''
                  }`}
                >
                  {i === keyCol ? `🔑 ${h}` : h}
                </th>
              ))}
              <th className="w-16 border-x border-slate-300 bg-slate-200/70 px-1 py-1.5 text-center dark:border-slate-700 dark:bg-slate-800">
                Diff
              </th>
              {headers.map((h, i) => (
                <th
                  key={`r-${i}`}
                  className={`border-r border-slate-200 px-2.5 py-1.5 dark:border-slate-800 ${
                    i === keyCol ? 'text-amber-700 dark:text-amber-400' : ''
                  }`}
                >
                  {i === keyCol ? `🔑 ${h}` : h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {topSpacer > 0 && (
              <tr aria-hidden="true">
                <td colSpan={totalCols} style={{ height: `${topSpacer}px`, padding: 0, border: 0 }} />
              </tr>
            )}
            {renderedRows.map((row, sliceIdx) => {
              const absoluteIdx = startIdx + sliceIdx;
              const rowKey = `${row.key}-${absoluteIdx}`;
              return (
                <tr key={rowKey} className="group h-7 hover:bg-slate-50/70 dark:hover:bg-slate-900/50">
                  {headers.map((_, c) => {
                    const val = row.leftCells ? row.leftCells[c] ?? '' : '';
                    const isDiff = row.status !== 'same' && row.cellDiffs[c];
                    const isEditing =
                      editingCell?.rowKey === rowKey &&
                      editingCell.side === 'left' &&
                      editingCell.colIdx === c;
                    return (
                      <td
                        key={`lc-${c}`}
                        onDoubleClick={() =>
                          setEditingCell({
                            rowKey,
                            rowIndex: row.leftRowIdx,
                            side: 'left',
                            colIdx: c,
                            value: val,
                          })
                        }
                        title={isEditing ? undefined : 'Double-click to edit cell'}
                        className={`cursor-text border-r border-slate-200 px-2.5 py-1 tabular-nums dark:border-slate-800 ${
                          row.status === 'left-only'
                            ? 'bg-violet-50 text-violet-800 dark:bg-violet-950/35 dark:text-violet-300'
                            : row.status === 'right-only'
                              ? 'bg-slate-100/70 text-slate-300 dark:bg-slate-900/60 dark:text-slate-700'
                              : isDiff
                                ? 'bg-red-50 font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300'
                                : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {isEditing ? (
                          <input
                            type="text"
                            autoFocus
                            value={editingCell.value}
                            onChange={(e) =>
                              setEditingCell((prev) => (prev ? { ...prev, value: e.target.value } : null))
                            }
                            onBlur={handleCommitCellEdit}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleCommitCellEdit();
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingCell(null);
                              }
                            }}
                            className="h-5 w-full rounded-xs bg-white px-1 font-mono text-xs text-slate-900 ring-2 ring-blue-500 outline-none dark:bg-slate-950 dark:text-slate-100"
                          />
                        ) : row.leftCells ? (
                          val
                        ) : (
                          '—'
                        )}
                      </td>
                    );
                  })}

                  <td className="border-x border-slate-300 bg-slate-50 px-1 py-0.5 text-center dark:border-slate-700 dark:bg-slate-900">
                    {row.status === 'same' ? (
                      <span className="text-slate-400">=</span>
                    ) : (
                      <div className="flex items-center justify-center gap-0.5">
                        {row.leftCells && (
                          <button
                            type="button"
                            onClick={() => handleCopyRow(row, 'to-right')}
                            title="Copy row Left → Right"
                            className="rounded p-0.5 text-blue-600 hover:bg-blue-100 dark:text-blue-400 dark:hover:bg-blue-900/50"
                          >
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                        <span
                          className={`text-[10px] font-bold ${
                            row.status === 'modified'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-violet-600 dark:text-violet-400'
                          }`}
                        >
                          {row.status === 'modified' ? '≠' : row.status === 'left-only' ? 'L' : 'R'}
                        </span>
                        {row.rightCells && (
                          <button
                            type="button"
                            onClick={() => handleCopyRow(row, 'to-left')}
                            title="Copy row Right → Left"
                            className="rounded p-0.5 text-blue-600 hover:bg-blue-100 dark:text-blue-400 dark:hover:bg-blue-900/50"
                          >
                            <ArrowLeft className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </td>

                  {headers.map((_, c) => {
                    const val = row.rightCells ? row.rightCells[c] ?? '' : '';
                    const isDiff = row.status !== 'same' && row.cellDiffs[c];
                    const isEditing =
                      editingCell?.rowKey === rowKey &&
                      editingCell.side === 'right' &&
                      editingCell.colIdx === c;
                    return (
                      <td
                        key={`rc-${c}`}
                        onDoubleClick={() =>
                          setEditingCell({
                            rowKey,
                            rowIndex: row.rightRowIdx,
                            side: 'right',
                            colIdx: c,
                            value: val,
                          })
                        }
                        title={isEditing ? undefined : 'Double-click to edit cell'}
                        className={`cursor-text border-r border-slate-200 px-2.5 py-1 tabular-nums dark:border-slate-800 ${
                          row.status === 'right-only'
                            ? 'bg-violet-50 text-violet-800 dark:bg-violet-950/35 dark:text-violet-300'
                            : row.status === 'left-only'
                              ? 'bg-slate-100/70 text-slate-300 dark:bg-slate-900/60 dark:text-slate-700'
                              : isDiff
                                ? 'bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {isEditing ? (
                          <input
                            type="text"
                            autoFocus
                            value={editingCell.value}
                            onChange={(e) =>
                              setEditingCell((prev) => (prev ? { ...prev, value: e.target.value } : null))
                            }
                            onBlur={handleCommitCellEdit}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleCommitCellEdit();
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingCell(null);
                              }
                            }}
                            className="h-5 w-full rounded-xs bg-white px-1 font-mono text-xs text-slate-900 ring-2 ring-blue-500 outline-none dark:bg-slate-950 dark:text-slate-100"
                          />
                        ) : row.rightCells ? (
                          val
                        ) : (
                          '—'
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {bottomSpacer > 0 && (
              <tr aria-hidden="true">
                <td colSpan={totalCols} style={{ height: `${bottomSpacer}px`, padding: 0, border: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Status Bar */}
      <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-1 text-[11px] text-slate-500 tabular-nums dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <div className="flex items-center gap-3">
          <span>{diffs.length.toLocaleString()} rows</span>
          <span className="text-red-600 dark:text-red-400">{stats.modified.toLocaleString()} modified</span>
          <span className="text-violet-600 dark:text-violet-400">{stats.orphans.toLocaleString()} orphan</span>
          <span>{stats.same.toLocaleString()} identical</span>
        </div>
        <div className="flex items-center gap-2">
          {feedback ? (
            <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
              <Check className="h-3 w-3" />
              {feedback}
            </span>
          ) : (
            <span>Double-click any cell to edit · Click →/← to copy rows · Ctrl+Z Undo · Ctrl+S Save</span>
          )}
        </div>
      </div>
    </div>
  );
};
