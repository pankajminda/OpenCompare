import React, { useMemo, useRef, useState } from 'react';
import { EyeOff, Filter, Hash, KeyRound, Upload } from 'lucide-react';
import { diffTables, parseCsv } from '../engine/tableDiff';
import { SAMPLE_CSV_LEFT, SAMPLE_CSV_RIGHT } from '../engine/sampleData';

interface TableCompareViewProps {
  initialLeftText?: string;
  initialRightText?: string;
  initialLeftName?: string;
  initialRightName?: string;
}

export const TableCompareView: React.FC<TableCompareViewProps> = ({
  initialLeftText,
  initialRightText,
  initialLeftName,
  initialRightName,
}) => {
  const [leftName, setLeftName] = useState(initialLeftName ?? 'release-v2.3/config/modules.csv');
  const [rightName, setRightName] = useState(initialRightName ?? 'release-v2.4/config/modules.csv');
  const [leftCsv, setLeftCsv] = useState(initialLeftText ?? SAMPLE_CSV_LEFT);
  const [rightCsv, setRightCsv] = useState(initialRightText ?? SAMPLE_CSV_RIGHT);
  const [keyCol, setKeyCol] = useState<number | null>(0);
  const [ignoredCols, setIgnoredCols] = useState<Set<number>>(new Set());
  const [numericTolerance, setNumericTolerance] = useState(0);
  const [filter, setFilter] = useState<'all' | 'diffs' | 'same'>('all');

  const leftFileRef = useRef<HTMLInputElement>(null);
  const rightFileRef = useRef<HTMLInputElement>(null);

  const leftTable = useMemo(() => parseCsv(leftCsv), [leftCsv]);
  const rightTable = useMemo(() => parseCsv(rightCsv), [rightCsv]);

  const { headers, diffs } = useMemo(
    () => diffTables(leftTable, rightTable, keyCol, ignoredCols, numericTolerance),
    [leftTable, rightTable, keyCol, ignoredCols, numericTolerance]
  );

  const visibleRows = useMemo(() => {
    if (filter === 'all') return diffs;
    if (filter === 'same') return diffs.filter((d) => d.status === 'same');
    return diffs.filter((d) => d.status !== 'same');
  }, [diffs, filter]);

  const diffCount = diffs.filter((d) => d.status !== 'same').length;

  const toggleIgnoreCol = (idx: number) => {
    setIgnoredCols((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleLoadCsv = async (side: 'left' | 'right', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (side === 'left') {
      setLeftName(file.name);
      setLeftCsv(text);
    } else {
      setRightName(file.name);
      setRightCsv(text);
    }
    e.target.value = '';
  };

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input ref={leftFileRef} type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={(e) => handleLoadCsv('left', e)} />
      <input ref={rightFileRef} type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={(e) => handleLoadCsv('right', e)} />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex items-center">
            <Filter className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <select
              aria-label="Row display filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value as 'all' | 'diffs' | 'same')}
              className="rounded border border-slate-300 bg-white py-1 pr-6 pl-7 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">Show: All Rows</option>
              <option value="diffs">Show: Diffs Only</option>
              <option value="same">Show: Same Only</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <KeyRound className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            <label htmlFor="key-col" className="text-slate-600 dark:text-slate-400">
              Key:
            </label>
            <select
              id="key-col"
              value={keyCol === null ? 'none' : String(keyCol)}
              onChange={(e) =>
                setKeyCol(e.target.value === 'none' ? null : Number(e.target.value))
              }
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="none">Row Order (Unsorted)</option>
              {headers.map((h, i) => (
                <option key={i} value={i}>
                  {h}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <Hash className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <label htmlFor="num-tol" className="text-slate-600 dark:text-slate-400">
              Tolerance:
            </label>
            <input
              id="num-tol"
              type="number"
              step="0.1"
              min={0}
              value={numericTolerance}
              onChange={(e) => setNumericTolerance(Math.max(0, Number(e.target.value) || 0))}
              className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <span>
            {diffs.length} rows · <strong className="text-red-600 dark:text-red-400">{diffCount} differing</strong>
          </span>
          <button
            type="button"
            onClick={() => leftFileRef.current?.click()}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Upload className="h-3 w-3" />
            Left CSV
          </button>
          <button
            type="button"
            onClick={() => rightFileRef.current?.click()}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Upload className="h-3 w-3" />
            Right CSV
          </button>
        </div>
      </div>

      {/* Column Ignore Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-1.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-2">
          <span>Ignore columns:</span>
          {headers.map((h, i) => {
            const ignored = ignoredCols.has(i);
            return (
              <button
                key={i}
                type="button"
                onClick={() => toggleIgnoreCol(i)}
                className={`flex items-center gap-1 rounded border px-2 py-0.5 transition-colors whitespace-nowrap ${
                  ignored
                    ? 'border-blue-500 bg-blue-50 text-blue-700 line-through dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                {ignored && <EyeOff className="h-3 w-3" />}
                {h}
              </button>
            );
          })}
        </div>
        <span className="font-mono">
          {leftName} vs {rightName}
        </span>
      </div>

      {/* Split Data Table */}
      <div className="flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <tr>
              <th className="border-r border-slate-200 px-3 py-2 dark:border-slate-800" colSpan={headers.length}>
                Left: {leftName}
              </th>
              <th className="w-10 border-r border-slate-200 px-2 py-2 text-center dark:border-slate-800">
                Diff
              </th>
              <th className="px-3 py-2" colSpan={headers.length}>
                Right: {rightName}
              </th>
            </tr>
            <tr className="border-t border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/70">
              {headers.map((h, i) => (
                <th
                  key={`l-${i}`}
                  className={`px-2.5 py-1.5 font-medium ${
                    ignoredCols.has(i) ? 'opacity-45 line-through' : ''
                  }`}
                >
                  {h}
                  {keyCol === i ? ' *' : ''}
                </th>
              ))}
              <th className="border-x border-slate-200 px-1 py-1.5 text-center dark:border-slate-800">
                =
              </th>
              {headers.map((h, i) => (
                <th
                  key={`r-${i}`}
                  className={`px-2.5 py-1.5 font-medium ${
                    ignoredCols.has(i) ? 'opacity-45 line-through' : ''
                  }`}
                >
                  {h}
                  {keyCol === i ? ' *' : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {visibleRows.map((row) => (
              <tr key={row.key} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                {headers.map((_, cIdx) => {
                  const val = row.leftCells?.[cIdx] ?? '';
                  const isCellDiff = row.status === 'modified' && row.cellDiffs[cIdx];
                  const isOrphan = row.status === 'left-only';
                  return (
                    <td
                      key={`lc-${cIdx}`}
                      className={`px-2.5 py-1.5 font-mono text-[11px] tabular-nums ${
                        isOrphan
                          ? 'bg-violet-50 text-violet-700 dark:bg-violet-950/35 dark:text-violet-300'
                          : isCellDiff
                            ? 'bg-red-50 font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300'
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {row.leftCells ? val : ''}
                    </td>
                  );
                })}
                <td className="border-x border-slate-200 bg-slate-50 px-1 py-1.5 text-center font-mono text-xs dark:border-slate-800 dark:bg-slate-900">
                  {row.status === 'same' ? (
                    <span className="text-slate-400">=</span>
                  ) : row.status === 'modified' ? (
                    <span className="font-bold text-red-600 dark:text-red-400">≠</span>
                  ) : row.status === 'left-only' ? (
                    <span className="font-bold text-violet-600 dark:text-violet-400">L+</span>
                  ) : (
                    <span className="font-bold text-violet-600 dark:text-violet-400">+R</span>
                  )}
                </td>
                {headers.map((_, cIdx) => {
                  const val = row.rightCells?.[cIdx] ?? '';
                  const isCellDiff = row.status === 'modified' && row.cellDiffs[cIdx];
                  const isOrphan = row.status === 'right-only';
                  return (
                    <td
                      key={`rc-${cIdx}`}
                      className={`px-2.5 py-1.5 font-mono text-[11px] tabular-nums ${
                        isOrphan
                          ? 'bg-violet-50 text-violet-700 dark:bg-violet-950/35 dark:text-violet-300'
                          : isCellDiff
                            ? 'bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {row.rightCells ? val : ''}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
