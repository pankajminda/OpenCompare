import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Compass,
  Filter,
  Redo2,
  Save,
  Search,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  buildSingleHexRow,
  byteToAscii,
  byteToHex,
  findBytePatternOffsets,
  parseHexSearchQuery,
  scanHexDiffSummary,
} from '../engine/hexDiff';
import { computeCrc32Bytes, formatBytes, formatCrc32 } from '../engine/vfs';
import {
  isTauriDesktop,
  pickNativeFile,
  readNativeFileBytes,
  writeNativeFileBytes,
} from '../engine/tauriAdapter';
import { SAMPLE_HEX_LEFT, SAMPLE_HEX_RIGHT } from '../engine/sampleData';

interface HexCompareViewProps {
  initialLeftBinary?: Uint8Array;
  initialRightBinary?: Uint8Array;
  initialLeftName?: string;
  initialRightName?: string;
  initialLeftNativePath?: string;
  initialRightNativePath?: string;
}

const BYTES_PER_ROW = 16;
const HEX_ROW_HEIGHT = 26;
const HEX_OVERSCAN = 16;
const MAX_HEX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_HEX_HISTORY = 50;

function readUint16LE(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 1 >= bytes.length) return null;
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 3 >= bytes.length) return null;
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

export const HexCompareView: React.FC<HexCompareViewProps> = ({
  initialLeftBinary,
  initialRightBinary,
  initialLeftName,
  initialRightName,
  initialLeftNativePath,
  initialRightNativePath,
}) => {
  const [leftName, setLeftName] = useState(initialLeftName ?? 'release-v2.3/config/header.bin');
  const [rightName, setRightName] = useState(initialRightName ?? 'release-v2.4/config/header.bin');
  const [leftNativePath, setLeftNativePath] = useState<string | undefined>(initialLeftNativePath);
  const [rightNativePath, setRightNativePath] = useState<string | undefined>(initialRightNativePath);
  const [leftBytes, setLeftBytes] = useState<Uint8Array>(
    () => new Uint8Array(initialLeftBinary ?? SAMPLE_HEX_LEFT)
  );
  const [rightBytes, setRightBytes] = useState<Uint8Array>(
    () => new Uint8Array(initialRightBinary ?? SAMPLE_HEX_RIGHT)
  );
  const [leftDirty, setLeftDirty] = useState(false);
  const [rightDirty, setRightDirty] = useState(false);
  const [diffsOnly, setDiffsOnly] = useState(false);
  const [selectedByteIdx, setSelectedByteIdx] = useState<number | null>(null);
  const [editHexInput, setEditHexInput] = useState('');
  const [editSide, setEditSide] = useState<'left' | 'right'>('right');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Undo / Redo byte patch history
  const [undoStack, setUndoStack] = useState<Array<{ left: Uint8Array; right: Uint8Array }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ left: Uint8Array; right: Uint8Array }>>([]);

  // Search (Ctrl+F) & Go-To-Offset (Ctrl+G)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'hex' | 'ascii'>('hex');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [gotoOpen, setGotoOpen] = useState(false);
  const [gotoInput, setGotoInput] = useState('');

  // Virtualized scroll viewport
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(520);
  const [dragOverSide, setDragOverSide] = useState<'left' | 'right' | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const pendingScrollTopRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const gotoInputRef = useRef<HTMLInputElement>(null);
  const leftInputRef = useRef<HTMLInputElement>(null);
  const rightInputRef = useRef<HTMLInputElement>(null);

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

  const { rowCount, diffByteCount, diffRowIndices } = useMemo(
    () => scanHexDiffSummary(leftBytes, rightBytes, BYTES_PER_ROW),
    [leftBytes, rightBytes]
  );

  // Visible row index mapping (maps visual index -> actual 16-byte rowIndex)
  const visibleRowCount = diffsOnly ? diffRowIndices.length : rowCount;
  const getActualRowIndex = useCallback(
    (visIdx: number) => (diffsOnly ? diffRowIndices[visIdx] : visIdx),
    [diffsOnly, diffRowIndices]
  );

  const scrollToActualRow = useCallback(
    (actualRow: number) => {
      let targetVis = actualRow;
      if (diffsOnly) {
        const found = diffRowIndices.indexOf(actualRow);
        if (found < 0) return;
        targetVis = found;
      }
      if (scrollContainerRef.current) {
        const targetY = Math.max(0, targetVis * HEX_ROW_HEIGHT - viewportHeight / 3);
        scrollContainerRef.current.scrollTop = targetY;
        setScrollTop(targetY);
      }
    },
    [diffsOnly, diffRowIndices, viewportHeight]
  );

  const leftCrc = useMemo(() => formatCrc32(computeCrc32Bytes(leftBytes)), [leftBytes]);
  const rightCrc = useMemo(() => formatCrc32(computeCrc32Bytes(rightBytes)), [rightBytes]);

  // Byte search matches
  const searchNeedle = useMemo(
    () => (searchOpen && searchQuery.trim() ? parseHexSearchQuery(searchQuery, searchMode) : null),
    [searchOpen, searchQuery, searchMode]
  );

  const searchMatches = useMemo(() => {
    if (!searchNeedle) return [] as Array<{ offset: number; side: 'left' | 'right' }>;
    const lHits = findBytePatternOffsets(leftBytes, searchNeedle, 1000).map((offset) => ({
      offset,
      side: 'left' as const,
    }));
    const rHits = findBytePatternOffsets(rightBytes, searchNeedle, 1000).map((offset) => ({
      offset,
      side: 'right' as const,
    }));
    return [...lHits, ...rHits].sort((a, b) => a.offset - b.offset);
  }, [searchNeedle, leftBytes, rightBytes]);

  const { matchedLeftByteSet, matchedRightByteSet } = useMemo(() => {
    const lSet = new Set<number>();
    const rSet = new Set<number>();
    const needleLen = searchNeedle?.length ?? 0;
    if (needleLen > 0) {
      for (const m of searchMatches) {
        const target = m.side === 'left' ? lSet : rSet;
        for (let k = 0; k < needleLen; k++) target.add(m.offset + k);
      }
    }
    return { matchedLeftByteSet: lSet, matchedRightByteSet: rSet };
  }, [searchMatches, searchNeedle]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [searchQuery, searchMode]);

  const jumpSearchMatch = useCallback(
    (dir: 1 | -1) => {
      if (searchMatches.length === 0) return;
      const nextIdx = (activeMatchIdx + dir + searchMatches.length) % searchMatches.length;
      setActiveMatchIdx(nextIdx);
      const hit = searchMatches[nextIdx];
      setSelectedByteIdx(hit.offset);
      setEditSide(hit.side);
      const val = hit.side === 'left' ? leftBytes[hit.offset] : rightBytes[hit.offset];
      setEditHexInput(val !== undefined ? byteToHex(val) : '00');
      if (diffsOnly) setDiffsOnly(false);
      scrollToActualRow(Math.floor(hit.offset / BYTES_PER_ROW));
    },
    [searchMatches, activeMatchIdx, leftBytes, rightBytes, diffsOnly, scrollToActualRow]
  );

  const jumpDiffRow = useCallback(
    (dir: 1 | -1) => {
      if (diffRowIndices.length === 0) return;
      const curRow = selectedByteIdx !== null ? Math.floor(selectedByteIdx / BYTES_PER_ROW) : -1;
      let targetRow = diffRowIndices[0];
      if (dir === 1) {
        targetRow = diffRowIndices.find((r) => r > curRow) ?? diffRowIndices[0];
      } else {
        targetRow = diffRowIndices[diffRowIndices.length - 1];
        for (let i = diffRowIndices.length - 1; i >= 0; i--) {
          if (diffRowIndices[i] < curRow) {
            targetRow = diffRowIndices[i];
            break;
          }
        }
      }
      const byteOffset = targetRow * BYTES_PER_ROW;
      setSelectedByteIdx(byteOffset);
      const val = editSide === 'left' ? leftBytes[byteOffset] : rightBytes[byteOffset];
      setEditHexInput(val !== undefined ? byteToHex(val) : '00');
      scrollToActualRow(targetRow);
    },
    [diffRowIndices, selectedByteIdx, editSide, leftBytes, rightBytes, scrollToActualRow]
  );

  const handleGoToOffset = () => {
    const raw = gotoInput.trim();
    if (!raw) return;
    const isHex = raw.toLowerCase().startsWith('0x') || /[a-f]/i.test(raw);
    const parsed = parseInt(raw.replace(/^0x/i, ''), isHex ? 16 : 10);
    if (Number.isNaN(parsed) || parsed < 0) {
      flashFeedback('Invalid offset');
      return;
    }
    const maxOffset = Math.max(0, Math.max(leftBytes.length, rightBytes.length) - 1);
    const clamped = Math.min(parsed, maxOffset);
    setSelectedByteIdx(clamped);
    const val = editSide === 'left' ? leftBytes[clamped] : rightBytes[clamped];
    setEditHexInput(val !== undefined ? byteToHex(val) : '00');
    if (diffsOnly) setDiffsOnly(false);
    scrollToActualRow(Math.floor(clamped / BYTES_PER_ROW));
    setGotoOpen(false);
    flashFeedback(`Jumped to 0x${clamped.toString(16).toUpperCase().padStart(8, '0')}`);
  };

  const commitByteBuffers = useCallback(
    (nextLeft: Uint8Array, nextRight: Uint8Array, markLeft: boolean, markRight: boolean) => {
      setUndoStack((prev) => [
        ...prev.slice(-(MAX_HEX_HISTORY - 1)),
        { left: new Uint8Array(leftBytes), right: new Uint8Array(rightBytes) },
      ]);
      setRedoStack([]);
      setLeftBytes(nextLeft);
      setRightBytes(nextRight);
      if (markLeft) setLeftDirty(true);
      if (markRight) setRightDirty(true);
    },
    [leftBytes, rightBytes]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const snap = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [
      ...prev.slice(-(MAX_HEX_HISTORY - 1)),
      { left: new Uint8Array(leftBytes), right: new Uint8Array(rightBytes) },
    ]);
    setLeftBytes(snap.left);
    setRightBytes(snap.right);
  }, [undoStack, leftBytes, rightBytes]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const snap = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [
      ...prev.slice(-(MAX_HEX_HISTORY - 1)),
      { left: new Uint8Array(leftBytes), right: new Uint8Array(rightBytes) },
    ]);
    setLeftBytes(snap.left);
    setRightBytes(snap.right);
  }, [redoStack, leftBytes, rightBytes]);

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
      commitByteBuffers(next, rightBytes, true, false);
    } else {
      const next = new Uint8Array(Math.max(rightBytes.length, selectedByteIdx + 1));
      next.set(rightBytes);
      next[selectedByteIdx] = parsed;
      commitByteBuffers(leftBytes, next, false, true);
    }
    flashFeedback(
      `Patched ${editSide} @0x${selectedByteIdx.toString(16).toUpperCase().padStart(4, '0')} = ${byteToHex(parsed)}`
    );
  };

  const handleCopySelectedRow = (dir: 'to-right' | 'to-left') => {
    if (selectedByteIdx === null) return;
    const rowStart = Math.floor(selectedByteIdx / BYTES_PER_ROW) * BYTES_PER_ROW;
    const src = dir === 'to-right' ? leftBytes : rightBytes;
    const dst = dir === 'to-right' ? rightBytes : leftBytes;

    const copyEnd = Math.min(src.length, rowStart + BYTES_PER_ROW);
    if (rowStart >= src.length) return;
    const nextDst = new Uint8Array(Math.max(dst.length, copyEnd));
    nextDst.set(dst);
    for (let i = rowStart; i < copyEnd; i++) {
      nextDst[i] = src[i];
    }

    if (dir === 'to-right') {
      commitByteBuffers(leftBytes, nextDst, false, true);
      flashFeedback(`Copied 16-byte row 0x${rowStart.toString(16).toUpperCase()} Left → Right`);
    } else {
      commitByteBuffers(nextDst, rightBytes, true, false);
      flashFeedback(`Copied 16-byte row 0x${rowStart.toString(16).toUpperCase()} Right → Left`);
    }
  };

  const loadBufferIntoSide = (
    side: 'left' | 'right',
    name: string,
    buf: Uint8Array,
    nativePath?: string
  ) => {
    const truncated = buf.length > MAX_HEX_FILE_BYTES;
    const slice = truncated ? buf.slice(0, MAX_HEX_FILE_BYTES) : buf;
    if (side === 'left') {
      setLeftName(name);
      setLeftNativePath(nativePath);
      setLeftBytes(slice);
      setLeftDirty(false);
    } else {
      setRightName(name);
      setRightNativePath(nativePath);
      setRightBytes(slice);
      setRightDirty(false);
    }
    setUndoStack([]);
    setRedoStack([]);
    if (truncated) {
      flashFeedback(`Loaded first ${formatBytes(MAX_HEX_FILE_BYTES)} of ${name}`);
    }
  };

  const handleOpenBinary = async (side: 'left' | 'right') => {
    if (isTauriDesktop()) {
      const picked = await pickNativeFile(`Open ${side === 'left' ? 'Left' : 'Right'} Binary`);
      if (!picked) return;
      try {
        const bytes = await readNativeFileBytes(picked, MAX_HEX_FILE_BYTES);
        loadBufferIntoSide(side, picked, bytes, picked);
      } catch (err) {
        flashFeedback(`Read failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }
    if (side === 'left') leftInputRef.current?.click();
    else rightInputRef.current?.click();
  };

  const handleLoadBinaryInput = async (
    side: 'left' | 'right',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    loadBufferIntoSide(side, file.name, buf, undefined);
    e.target.value = '';
  };

  const handleDropBinary = async (side: 'left' | 'right', e: React.DragEvent) => {
    e.preventDefault();
    setDragOverSide(null);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    loadBufferIntoSide(side, file.name, buf, undefined);
  };

  const handleSaveBinary = useCallback(
    async (side: 'left' | 'right') => {
      const bytes = side === 'left' ? leftBytes : rightBytes;
      const name = side === 'left' ? leftName : rightName;
      const nativePath = side === 'left' ? leftNativePath : rightNativePath;
      const shortName = name.split(/[\\/]/).pop() || `${side}.bin`;

      try {
        if (isTauriDesktop() && nativePath) {
          await writeNativeFileBytes(nativePath, bytes);
          if (side === 'left') setLeftDirty(false);
          else setRightDirty(false);
          flashFeedback(`Saved ${shortName} (${formatBytes(bytes.length)}) to disk`);
          return;
        }

        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = shortName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        if (side === 'left') setLeftDirty(false);
        else setRightDirty(false);
        flashFeedback(`Downloaded ${shortName} (${formatBytes(bytes.length)})`);
      } catch (err) {
        flashFeedback(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [leftBytes, rightBytes, leftName, rightName, leftNativePath, rightNativePath, flashFeedback]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return;
      }

      if (mod && key === 'g') {
        e.preventDefault();
        setGotoOpen(true);
        requestAnimationFrame(() => {
          gotoInputRef.current?.focus();
          gotoInputRef.current?.select();
        });
        return;
      }

      if (mod && key === 's') {
        e.preventDefault();
        if (leftDirty) void handleSaveBinary('left');
        if (rightDirty) void handleSaveBinary('right');
        if (!leftDirty && !rightDirty) void handleSaveBinary(editSide);
        return;
      }

      if (e.key === 'Escape') {
        if (searchOpen) setSearchOpen(false);
        if (gotoOpen) setGotoOpen(false);
        return;
      }

      if (e.key === 'F7') {
        e.preventDefault();
        jumpDiffRow(e.shiftKey ? -1 : 1);
        return;
      }
      if (isTyping) return;

      if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((mod && key === 'y') || (mod && e.shiftKey && key === 'z')) {
        e.preventDefault();
        handleRedo();
      } else if ((mod && key === 'n') || (e.altKey && e.key === 'ArrowDown')) {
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
  }, [
    jumpDiffRow,
    handleUndo,
    handleRedo,
    handleSaveBinary,
    leftDirty,
    rightDirty,
    editSide,
    searchOpen,
    gotoOpen,
  ]);

  // Virtualized visible window slice
  const startVisIdx = Math.max(0, Math.floor(scrollTop / HEX_ROW_HEIGHT) - HEX_OVERSCAN);
  const endVisIdx = Math.min(
    visibleRowCount,
    Math.ceil((scrollTop + viewportHeight) / HEX_ROW_HEIGHT) + HEX_OVERSCAN
  );
  const topSpacer = startVisIdx * HEX_ROW_HEIGHT;
  const bottomSpacer = Math.max(0, (visibleRowCount - endVisIdx) * HEX_ROW_HEIGHT);

  const renderedRows = useMemo(() => {
    const list = [];
    for (let vis = startVisIdx; vis < endVisIdx; vis++) {
      const actualIdx = getActualRowIndex(vis);
      list.push(buildSingleHexRow(leftBytes, rightBytes, actualIdx, BYTES_PER_ROW));
    }
    return list;
  }, [startVisIdx, endVisIdx, getActualRowIndex, leftBytes, rightBytes]);

  const selLeftVal =
    selectedByteIdx !== null && selectedByteIdx < leftBytes.length
      ? leftBytes[selectedByteIdx]
      : null;
  const selRightVal =
    selectedByteIdx !== null && selectedByteIdx < rightBytes.length
      ? rightBytes[selectedByteIdx]
      : null;

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input
        ref={leftInputRef}
        type="file"
        className="hidden"
        onChange={(e) => void handleLoadBinaryInput('left', e)}
      />
      <input
        ref={rightInputRef}
        type="file"
        className="hidden"
        onChange={(e) => void handleLoadBinaryInput('right', e)}
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative flex items-center">
            <Filter className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <select
              aria-label="Hex row filter"
              value={diffsOnly ? 'diffs' : 'all'}
              onChange={(e) => {
                setDiffsOnly(e.target.value === 'diffs');
                if (scrollContainerRef.current) {
                  scrollContainerRef.current.scrollTop = 0;
                  setScrollTop(0);
                }
              }}
              className="h-7 rounded border border-slate-300 bg-white py-0.5 pr-5 pl-6 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">All Rows ({rowCount.toLocaleString()})</option>
              <option value="diffs">Diff Rows ({diffRowIndices.length.toLocaleString()})</option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => jumpDiffRow(-1)}
            disabled={diffRowIndices.length === 0}
            title="Previous Difference (Shift+F7)"
            className="flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            Prev
          </button>
          <button
            type="button"
            onClick={() => jumpDiffRow(1)}
            disabled={diffRowIndices.length === 0}
            title="Next Difference (F7)"
            className="flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            Next
          </button>

          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title="Undo patch (Ctrl+Z)"
            aria-label="Undo"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            title="Redo patch (Ctrl+Y)"
            aria-label="Redo"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              requestAnimationFrame(() => searchInputRef.current?.focus());
            }}
            title="Search Hex or ASCII bytes (Ctrl+F)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium whitespace-nowrap ${
              searchOpen
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            Find
          </button>
          <button
            type="button"
            onClick={() => {
              setGotoOpen((v) => !v);
              requestAnimationFrame(() => gotoInputRef.current?.focus());
            }}
            title="Go to byte offset (Ctrl+G)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium whitespace-nowrap ${
              gotoOpen
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <Compass className="h-3.5 w-3.5" />
            Offset
          </button>

          {selectedByteIdx !== null && (
            <div className="flex items-center gap-1 border-l border-slate-300 pl-2 text-xs dark:border-slate-700">
              <span className="font-mono text-[11px] text-slate-500">
                {editSide} @0x{selectedByteIdx.toString(16).toUpperCase().padStart(4, '0')}:
              </span>
              <input
                type="text"
                maxLength={2}
                value={editHexInput}
                onChange={(e) => setEditHexInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyBytePatch();
                  }
                }}
                aria-label="Patch hex byte"
                className="h-6 w-9 rounded border border-slate-300 bg-white px-1 text-center font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={applyBytePatch}
                className="flex h-6 items-center gap-1 rounded bg-blue-600 px-2 text-[11px] font-medium text-white hover:bg-blue-700"
              >
                <Check className="h-3 w-3" />
                Set
              </button>
              <button
                type="button"
                onClick={() => handleCopySelectedRow('to-right')}
                title="Copy selected 16-byte row Left → Right"
                className="flex h-6 items-center gap-0.5 rounded border border-slate-300 bg-white px-1.5 text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Row <ArrowRight className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => handleCopySelectedRow('to-left')}
                title="Copy selected 16-byte row Right → Left"
                className="flex h-6 items-center gap-0.5 rounded border border-slate-300 bg-white px-1.5 text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <ArrowLeft className="h-3 w-3" /> Row
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <span className="font-medium text-red-600 dark:text-red-400">
            {diffByteCount.toLocaleString()} diff bytes
          </span>
          {feedback && (
            <span className="font-medium text-emerald-700 dark:text-emerald-400">{feedback}</span>
          )}
        </div>
      </div>

      {/* Search & Go-To-Offset Strip */}
      {(searchOpen || gotoOpen) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-amber-50/40 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-2">
            {searchOpen && (
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Search type"
                  value={searchMode}
                  onChange={(e) => setSearchMode(e.target.value as 'hex' | 'ascii')}
                  className="h-6 rounded border border-slate-300 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <option value="hex">Hex Bytes</option>
                  <option value="ascii">ASCII Text</option>
                </select>
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      jumpSearchMatch(e.shiftKey ? -1 : 1);
                    }
                  }}
                  placeholder={searchMode === 'hex' ? 'e.g. 4D 5A 90 00' : 'Search ASCII…'}
                  className="h-6 w-48 rounded border border-slate-300 bg-white px-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <span className="min-w-[58px] font-mono text-[11px] text-slate-500 tabular-nums">
                  {searchQuery.trim()
                    ? searchMatches.length > 0
                      ? `${(activeMatchIdx % searchMatches.length) + 1}/${searchMatches.length}`
                      : '0 hits'
                    : ''}
                </span>
                <button
                  type="button"
                  disabled={searchMatches.length === 0}
                  onClick={() => jumpSearchMatch(-1)}
                  className="flex h-6 w-6 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={searchMatches.length === 0}
                  onClick={() => jumpSearchMatch(1)}
                  className="flex h-6 w-6 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
              </div>
            )}

            {gotoOpen && (
              <div className="flex items-center gap-1.5 border-l border-slate-300 pl-2 dark:border-slate-700">
                <span className="text-[11px] text-slate-600 dark:text-slate-400">Go to offset:</span>
                <input
                  ref={gotoInputRef}
                  type="text"
                  value={gotoInput}
                  onChange={(e) => setGotoInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleGoToOffset();
                    }
                  }}
                  placeholder="0x0100 or 256"
                  className="h-6 w-32 rounded border border-slate-300 bg-white px-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleGoToOffset}
                  className="h-6 rounded bg-blue-600 px-2 text-[11px] font-medium text-white hover:bg-blue-700"
                >
                  Go
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setGotoOpen(false);
            }}
            aria-label="Close bar"
            className="rounded p-0.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* File Info Strip with Save, Open, and Drag & Drop */}
      <div className="grid grid-cols-2 border-b border-slate-200 bg-white text-[11px] font-mono text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverSide('left');
          }}
          onDragLeave={() => setDragOverSide((s) => (s === 'left' ? null : s))}
          onDrop={(e) => void handleDropBinary('left', e)}
          className={`flex items-center justify-between gap-2 border-r border-slate-200 px-3 py-1.5 transition-colors dark:border-slate-800 ${
            dragOverSide === 'left' ? 'bg-blue-50 dark:bg-blue-950/50' : ''
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {leftDirty && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title="Unsaved patches" />
            )}
            <span className="truncate font-semibold text-slate-800 dark:text-slate-200" title={leftName}>
              {leftName}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden sm:inline tabular-nums">
              {formatBytes(leftBytes.length)} · CRC {leftCrc}
            </span>
            <button
              type="button"
              onClick={() => void handleSaveBinary('left')}
              title={leftNativePath ? `Save directly to ${leftNativePath}` : 'Download Left binary'}
              className={`flex h-6 items-center gap-1 rounded border px-1.5 font-sans text-[11px] font-medium ${
                leftDirty
                  ? 'border-blue-600 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              <Save className="h-3 w-3" />
              Save
            </button>
            <button
              type="button"
              onClick={() => void handleOpenBinary('left')}
              className="flex h-6 items-center gap-1 rounded border border-slate-200 bg-white px-1.5 font-sans text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <Upload className="h-3 w-3" />
              Open
            </button>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverSide('right');
          }}
          onDragLeave={() => setDragOverSide((s) => (s === 'right' ? null : s))}
          onDrop={(e) => void handleDropBinary('right', e)}
          className={`flex items-center justify-between gap-2 px-3 py-1.5 transition-colors ${
            dragOverSide === 'right' ? 'bg-blue-50 dark:bg-blue-950/50' : ''
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {rightDirty && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title="Unsaved patches" />
            )}
            <span className="truncate font-semibold text-slate-800 dark:text-slate-200" title={rightName}>
              {rightName}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden sm:inline tabular-nums">
              {formatBytes(rightBytes.length)} · CRC {rightCrc}
            </span>
            <button
              type="button"
              onClick={() => void handleSaveBinary('right')}
              title={rightNativePath ? `Save directly to ${rightNativePath}` : 'Download Right binary'}
              className={`flex h-6 items-center gap-1 rounded border px-1.5 font-sans text-[11px] font-medium ${
                rightDirty
                  ? 'border-blue-600 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              <Save className="h-3 w-3" />
              Save
            </button>
            <button
              type="button"
              onClick={() => void handleOpenBinary('right')}
              className="flex h-6 items-center gap-1 rounded border border-slate-200 bg-white px-1.5 font-sans text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <Upload className="h-3 w-3" />
              Open
            </button>
          </div>
        </div>
      </div>

      {/* Virtualized Side-by-Side Hex + ASCII Dump */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-auto font-mono text-xs"
      >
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
            {topSpacer > 0 && (
              <tr aria-hidden="true">
                <td colSpan={5} style={{ height: `${topSpacer}px`, padding: 0, border: 0 }} />
              </tr>
            )}
            {renderedRows.map((row) => (
              <tr
                key={row.offset}
                className={`h-[26px] ${row.hasDiff ? 'bg-red-50/35 dark:bg-red-950/15' : ''}`}
              >
                <td className="border-r border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900 tabular-nums">
                  {row.offset.toString(16).toUpperCase().padStart(8, '0')}
                </td>

                {/* Left Hex Bytes */}
                <td className="whitespace-nowrap px-2 py-0.5">
                  <div className="flex items-center gap-1">
                    {row.leftBytes.map((b, c) => {
                      const byteIdx = row.offset + c;
                      const isDiff = row.diffs[c];
                      const isSel = selectedByteIdx === byteIdx && editSide === 'left';
                      const isMatch = matchedLeftByteSet.has(byteIdx);
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => handleByteClick(byteIdx, 'left', b)}
                          className={`rounded px-0.5 text-[11px] ${c === 8 ? 'ml-1.5' : ''} ${
                            isSel
                              ? 'bg-blue-600 text-white'
                              : isMatch
                                ? 'bg-amber-300 font-semibold text-slate-950 dark:bg-amber-500/80'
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
                <td className="border-r border-slate-200 px-2 py-0.5 tracking-wider text-slate-600 dark:border-slate-800 dark:text-slate-400">
                  {row.leftBytes.map((b, c) => (
                    <span
                      key={c}
                      className={
                        matchedLeftByteSet.has(row.offset + c)
                          ? 'bg-amber-300 text-slate-950'
                          : row.diffs[c]
                            ? 'font-bold text-red-600 dark:text-red-400'
                            : ''
                      }
                    >
                      {byteToAscii(b)}
                    </span>
                  ))}
                </td>

                {/* Right Hex Bytes */}
                <td className="whitespace-nowrap px-2 py-0.5">
                  <div className="flex items-center gap-1">
                    {row.rightBytes.map((b, c) => {
                      const byteIdx = row.offset + c;
                      const isDiff = row.diffs[c];
                      const isSel = selectedByteIdx === byteIdx && editSide === 'right';
                      const isMatch = matchedRightByteSet.has(byteIdx);
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => handleByteClick(byteIdx, 'right', b)}
                          className={`rounded px-0.5 text-[11px] ${c === 8 ? 'ml-1.5' : ''} ${
                            isSel
                              ? 'bg-blue-600 text-white'
                              : isMatch
                                ? 'bg-amber-300 font-semibold text-slate-950 dark:bg-amber-500/80'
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
                <td className="px-2 py-0.5 tracking-wider text-slate-600 dark:text-slate-400">
                  {row.rightBytes.map((b, c) => (
                    <span
                      key={c}
                      className={
                        matchedRightByteSet.has(row.offset + c)
                          ? 'bg-amber-300 text-slate-950'
                          : row.diffs[c]
                            ? 'font-bold text-red-600 dark:text-red-400'
                            : ''
                      }
                    >
                      {byteToAscii(b)}
                    </span>
                  ))}
                </td>
              </tr>
            ))}
            {bottomSpacer > 0 && (
              <tr aria-hidden="true">
                <td colSpan={5} style={{ height: `${bottomSpacer}px`, padding: 0, border: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Bottom Data Inspector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 tabular-nums">
        {selectedByteIdx !== null ? (
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Offset 0x{selectedByteIdx.toString(16).toUpperCase().padStart(8, '0')} ({selectedByteIdx})
            </span>
            <span>
              Left: <strong>{selLeftVal !== null ? `0x${byteToHex(selLeftVal)}` : '—'}</strong>
              {selLeftVal !== null &&
                ` (u8=${selLeftVal}, bin=${selLeftVal.toString(2).padStart(8, '0')}, u16=${
                  readUint16LE(leftBytes, selectedByteIdx) ?? '—'
                }, u32=${readUint32LE(leftBytes, selectedByteIdx) ?? '—'})`}
            </span>
            <span>
              Right: <strong>{selRightVal !== null ? `0x${byteToHex(selRightVal)}` : '—'}</strong>
              {selRightVal !== null &&
                ` (u8=${selRightVal}, bin=${selRightVal.toString(2).padStart(8, '0')}, u16=${
                  readUint16LE(rightBytes, selectedByteIdx) ?? '—'
                }, u32=${readUint32LE(rightBytes, selectedByteIdx) ?? '—'})`}
            </span>
          </div>
        ) : (
          <span>
            Click any byte to inspect/patch · Ctrl+F Find Hex/ASCII · Ctrl+G Go to Offset · Ctrl+S Save
          </span>
        )}
        <span className="text-slate-400">
          Virtualized · {rowCount.toLocaleString()} rows
        </span>
      </div>
    </div>
  );
};
