import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Filter, Upload } from 'lucide-react';
import { buildHexDiffRows, byteToAscii, byteToHex } from '../engine/hexDiff';
import { computeCrc32Bytes, formatBytes, formatCrc32 } from '../engine/vfs';
import { SAMPLE_HEX_LEFT, SAMPLE_HEX_RIGHT } from '../engine/sampleData';

interface HexCompareViewProps {
  initialLeftBinary?: Uint8Array;
  initialRightBinary?: Uint8Array;
  initialLeftName?: string;
  initialRightName?: string;
}

export const HexCompareView: React.FC<HexCompareViewProps> = ({
  initialLeftBinary,
  initialRightBinary,
  initialLeftName,
  initialRightName,
}) => {
  const [leftName, setLeftName] = useState(initialLeftName ?? 'release-v2.3/config/header.bin');
  const [rightName, setRightName] = useState(initialRightName ?? 'release-v2.4/config/header.bin');
  const [leftBytes, setLeftBytes] = useState<Uint8Array>(
    () => new Uint8Array(initialLeftBinary ?? SAMPLE_HEX_LEFT)
  );
  const [rightBytes, setRightBytes] = useState<Uint8Array>(
    () => new Uint8Array(initialRightBinary ?? SAMPLE_HEX_RIGHT)
  );
  const [diffsOnly, setDiffsOnly] = useState(false);
  const [selectedByteIdx, setSelectedByteIdx] = useState<number | null>(null);
  const [editHexInput, setEditHexInput] = useState('');
  const [editSide, setEditSide] = useState<'left' | 'right'>('right');

  const rowRefs = useRef<Map<number, HTMLTableRowElement>>(new Map());
  const leftInputRef = useRef<HTMLInputElement>(null);
  const rightInputRef = useRef<HTMLInputElement>(null);

  const { rows, diffByteCount, diffRowIndices } = useMemo(
    () => buildHexDiffRows(leftBytes, rightBytes, 16),
    [leftBytes, rightBytes]
  );

  const visibleRows = useMemo(
    () => (diffsOnly ? rows.filter((r) => r.hasDiff) : rows),
    [rows, diffsOnly]
  );

  const leftCrc = useMemo(() => formatCrc32(computeCrc32Bytes(leftBytes)), [leftBytes]);
  const rightCrc = useMemo(() => formatCrc32(computeCrc32Bytes(rightBytes)), [rightBytes]);

  const jumpDiffRow = (dir: 1 | -1) => {
    if (diffRowIndices.length === 0) return;
    const curRow = selectedByteIdx !== null ? Math.floor(selectedByteIdx / 16) : -1;
    const targetRow =
      dir === 1
        ? diffRowIndices.find((r) => r > curRow) ?? diffRowIndices[0]
        : [...diffRowIndices].reverse().find((r) => r < curRow) ?? diffRowIndices[diffRowIndices.length - 1];
    setSelectedByteIdx(targetRow * 16);
    rowRefs.current.get(targetRow)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleByteClick = (byteIdx: number, side: 'left' | 'right', val: number | null) => {
    setSelectedByteIdx(byteIdx);
    setEditSide(side);
    setEditHexInput(val !== null ? byteToHex(val) : '00');
  };

  const applyBytePatch = () => {
    if (selectedByteIdx === null) return;
    const parsed = parseInt(editHexInput.trim(), 16);
    if (Number.isNaN(parsed) || parsed < 0 || parsed > 255) return;
    if (editSide === 'left') {
      const next = new Uint8Array(Math.max(leftBytes.length, selectedByteIdx + 1));
      next.set(leftBytes);
      next[selectedByteIdx] = parsed;
      setLeftBytes(next);
    } else {
      const next = new Uint8Array(Math.max(rightBytes.length, selectedByteIdx + 1));
      next.set(rightBytes);
      next[selectedByteIdx] = parsed;
      setRightBytes(next);
    }
  };

  const handleLoadBinary = async (
    side: 'left' | 'right',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer()).slice(0, 65536);
    if (side === 'left') {
      setLeftName(file.name);
      setLeftBytes(buf);
    } else {
      setRightName(file.name);
      setRightBytes(buf);
    }
    e.target.value = '';
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      if (e.key === 'F7') {
        e.preventDefault();
        jumpDiffRow(e.shiftKey ? -1 : 1);
        return;
      }
      if (isTyping) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if ((mod && key === 'n') || (e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        jumpDiffRow(1);
      } else if ((mod && key === 'p') || (e.altKey && e.key === 'ArrowUp')) {
        e.preventDefault();
        jumpDiffRow(-1);
      } else if (mod && key === '2') {
        e.preventDefault();
        setDiffsOnly((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input ref={leftInputRef} type="file" className="hidden" onChange={(e) => handleLoadBinary('left', e)} />
      <input ref={rightInputRef} type="file" className="hidden" onChange={(e) => handleLoadBinary('right', e)} />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative flex items-center">
            <Filter className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <select
              aria-label="Hex row filter"
              value={diffsOnly ? 'diffs' : 'all'}
              onChange={(e) => setDiffsOnly(e.target.value === 'diffs')}
              className="rounded border border-slate-300 bg-white py-1 pr-6 pl-7 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">Show: All Rows</option>
              <option value="diffs">Show: Diff Rows Only</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => jumpDiffRow(-1)}
            disabled={diffRowIndices.length === 0}
            title="Previous Difference (Shift+F7)"
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            Prev
          </button>
          <button
            type="button"
            onClick={() => jumpDiffRow(1)}
            disabled={diffRowIndices.length === 0}
            title="Next Difference (F7)"
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            Next
          </button>

          {selectedByteIdx !== null && (
            <div className="flex items-center gap-1.5 border-l border-slate-300 pl-3 text-xs dark:border-slate-700">
              <span className="font-mono text-slate-500">
                Patch {editSide} @0x{selectedByteIdx.toString(16).toUpperCase().padStart(4, '0')}:
              </span>
              <input
                type="text"
                maxLength={2}
                value={editHexInput}
                onChange={(e) => setEditHexInput(e.target.value.toUpperCase())}
                className="w-10 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-center font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={applyBytePatch}
                className="flex items-center gap-1 rounded bg-blue-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                <Check className="h-3 w-3" />
                Apply
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <span className="text-red-600 dark:text-red-400 font-medium">{diffByteCount} differing bytes</span>
          <button
            type="button"
            onClick={() => leftInputRef.current?.click()}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Upload className="h-3 w-3" />
            Left Binary
          </button>
          <button
            type="button"
            onClick={() => rightInputRef.current?.click()}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Upload className="h-3 w-3" />
            Right Binary
          </button>
        </div>
      </div>

      {/* File Info Strip */}
      <div className="grid grid-cols-2 border-b border-slate-200 bg-white text-[11px] font-mono text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
        <div className="flex items-center justify-between border-r border-slate-200 px-3 py-1.5 dark:border-slate-800">
          <span className="truncate font-semibold text-slate-800 dark:text-slate-200">{leftName}</span>
          <span>
            {formatBytes(leftBytes.length)} · CRC32 {leftCrc}
          </span>
        </div>
        <div className="flex items-center justify-between px-3 py-1.5">
          <span className="truncate font-semibold text-slate-800 dark:text-slate-200">{rightName}</span>
          <span>
            {formatBytes(rightBytes.length)} · CRC32 {rightCrc}
          </span>
        </div>
      </div>

      {/* Side-by-Side Hex + ASCII Dump */}
      <div className="flex-1 overflow-auto font-mono text-xs">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <tr>
              <th className="w-20 border-r border-slate-200 px-2 py-1.5 text-left dark:border-slate-800">
                Offset
              </th>
              <th className="px-2 py-1.5 text-left">Left Hex (00–0F)</th>
              <th className="w-36 border-r border-slate-200 px-2 py-1.5 text-left dark:border-slate-800">
                Left ASCII
              </th>
              <th className="px-2 py-1.5 text-left">Right Hex (00–0F)</th>
              <th className="w-36 px-2 py-1.5 text-left">Right ASCII</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {visibleRows.map((row, idx) => (
              <tr
                key={row.offset}
                ref={(el) => {
                  if (el) rowRefs.current.set(idx, el);
                }}
                className={row.hasDiff ? 'bg-red-50/35 dark:bg-red-950/15' : ''}
              >
                <td className="border-r border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900 tabular-nums">
                  {row.offset.toString(16).toUpperCase().padStart(8, '0')}
                </td>

                {/* Left Hex Bytes */}
                <td className="whitespace-nowrap px-2 py-1">
                  <div className="flex items-center gap-1">
                    {row.leftBytes.map((b, c) => {
                      const byteIdx = row.offset + c;
                      const isDiff = row.diffs[c];
                      const isSel = selectedByteIdx === byteIdx && editSide === 'left';
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => handleByteClick(byteIdx, 'left', b)}
                          className={`rounded px-0.5 text-[11px] ${c === 8 ? 'ml-1.5' : ''} ${
                            isSel
                              ? 'bg-blue-600 text-white'
                              : isDiff
                                ? 'bg-red-100 font-semibold text-red-700 dark:bg-red-900/60 dark:text-red-200'
                                : 'text-slate-700 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {byteToHex(b)}
                        </button>
                      );
                    })}
                  </div>
                </td>

                {/* Left ASCII */}
                <td className="border-r border-slate-200 px-2 py-1 tracking-wider text-slate-600 dark:border-slate-800 dark:text-slate-400">
                  {row.leftBytes.map((b, c) => (
                    <span
                      key={c}
                      className={row.diffs[c] ? 'font-bold text-red-600 dark:text-red-400' : ''}
                    >
                      {byteToAscii(b)}
                    </span>
                  ))}
                </td>

                {/* Right Hex Bytes */}
                <td className="whitespace-nowrap px-2 py-1">
                  <div className="flex items-center gap-1">
                    {row.rightBytes.map((b, c) => {
                      const byteIdx = row.offset + c;
                      const isDiff = row.diffs[c];
                      const isSel = selectedByteIdx === byteIdx && editSide === 'right';
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => handleByteClick(byteIdx, 'right', b)}
                          className={`rounded px-0.5 text-[11px] ${c === 8 ? 'ml-1.5' : ''} ${
                            isSel
                              ? 'bg-blue-600 text-white'
                              : isDiff
                                ? 'bg-red-100 font-semibold text-red-700 dark:bg-red-900/60 dark:text-red-200'
                                : 'text-slate-700 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {byteToHex(b)}
                        </button>
                      );
                    })}
                  </div>
                </td>

                {/* Right ASCII */}
                <td className="px-2 py-1 tracking-wider text-slate-600 dark:text-slate-400">
                  {row.rightBytes.map((b, c) => (
                    <span
                      key={c}
                      className={row.diffs[c] ? 'font-bold text-red-600 dark:text-red-400' : ''}
                    >
                      {byteToAscii(b)}
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
