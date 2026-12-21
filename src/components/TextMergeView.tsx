import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  Code2,
  Download,
  Redo2,
  RotateCcw,
  Undo2,
  Upload,
  WrapText,
} from 'lucide-react';
import { MergeHunk } from '../engine/types';
import {
  computeThreeWayMerge,
  diffLineCharacters,
  renderMergedOutput,
} from '../engine/textDiff';
import {
  CodeLanguage,
  LANGUAGE_PROFILES,
  detectLanguageFromFilename,
  syntaxTokenClass,
  tokenizeCodeLine,
} from '../engine/syntax';
import { downloadTextFile } from '../engine/vfs';
import {
  isTauriDesktop,
  pickNativeFile,
  readNativeFileBytes,
  writeNativeFileText,
} from '../engine/tauriAdapter';
import {
  SAMPLE_MERGE_BASE,
  SAMPLE_MERGE_LEFT,
  SAMPLE_MERGE_RIGHT,
} from '../engine/sampleData';

interface TextMergeViewProps {
  initialBaseText?: string;
  initialLeftText?: string;
  initialRightText?: string;
  initialBaseName?: string;
  initialLeftName?: string;
  initialRightName?: string;
  initialOutputNativePath?: string;
}

interface MergeHistorySnapshot {
  hunks: MergeHunk[];
  manualOutputOverride: string | null;
  resolvedIds: number[];
}

const MAX_MERGE_HISTORY = 80;

export const TextMergeView: React.FC<TextMergeViewProps> = ({
  initialBaseText,
  initialLeftText,
  initialRightText,
  initialBaseName,
  initialLeftName,
  initialRightName,
  initialOutputNativePath,
}) => {
  const [leftName, setLeftName] = useState(initialLeftName ?? 'Left (Local / Branch A)');
  const [baseName, setBaseName] = useState(initialBaseName ?? 'Center (Common Base Ancestor)');
  const [rightName, setRightName] = useState(initialRightName ?? 'Right (Incoming / Branch B)');
  const [baseText, setBaseText] = useState(initialBaseText ?? SAMPLE_MERGE_BASE);
  const [leftText, setLeftText] = useState(initialLeftText ?? SAMPLE_MERGE_LEFT);
  const [rightText, setRightText] = useState(initialRightText ?? SAMPLE_MERGE_RIGHT);
  const [language, setLanguage] = useState<CodeLanguage>(() =>
    detectLanguageFromFilename(initialOutputNativePath ?? initialLeftName ?? 'settings.json')
  );
  const [wordWrap, setWordWrap] = useState(true);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [outputHeight, setOutputHeight] = useState(210);
  const [showUnresolvedWarning, setShowUnresolvedWarning] = useState(false);
  const [dragSide, setDragSide] = useState<'left' | 'base' | 'right' | null>(null);

  const initialHunks = useMemo(
    () => computeThreeWayMerge(baseText, leftText, rightText),
    [baseText, leftText, rightText]
  );

  const [hunks, setHunks] = useState<MergeHunk[]>(initialHunks);
  const [manualOutputOverride, setManualOutputOverride] = useState<string | null>(null);
  const [resolvedConflictIds, setResolvedConflictIds] = useState<Set<number>>(() => new Set());
  const [activeConflictId, setActiveConflictId] = useState<number | null>(
    () => initialHunks.find((h) => h.kind === 'conflict')?.id ?? null
  );
  const [undoStack, setUndoStack] = useState<MergeHistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<MergeHistorySnapshot[]>([]);

  const hunkRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const leftFileInputRef = useRef<HTMLInputElement>(null);
  const baseFileInputRef = useRef<HTMLInputElement>(null);
  const rightFileInputRef = useRef<HTMLInputElement>(null);
  const lastManualSnapshotAtRef = useRef(0);

  // Sync computed hunks whenever source files change (via Open or Drag & Drop)
  useEffect(() => {
    setHunks(initialHunks);
    setManualOutputOverride(null);
    setResolvedConflictIds(new Set());
    setActiveConflictId(initialHunks.find((h) => h.kind === 'conflict')?.id ?? null);
    setUndoStack([]);
    setRedoStack([]);
    setShowUnresolvedWarning(false);
  }, [initialHunks]);

  const outputText = useMemo(
    () => manualOutputOverride ?? renderMergedOutput(hunks),
    [hunks, manualOutputOverride]
  );

  const conflictHunks = useMemo(() => hunks.filter((h) => h.kind === 'conflict'), [hunks]);
  const unresolvedConflicts = useMemo(
    () => conflictHunks.filter((h) => !resolvedConflictIds.has(h.id)),
    [conflictHunks, resolvedConflictIds]
  );
  const autoCount = hunks.filter((h) => h.kind === 'auto-left' || h.kind === 'auto-right').length;

  const flashMessage = useCallback((msg: string) => {
    setSaveMessage(msg);
    setTimeout(() => setSaveMessage((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const pushHistory = useCallback(() => {
    setUndoStack((prev) => [
      ...prev.slice(-(MAX_MERGE_HISTORY - 1)),
      {
        hunks: hunks.map((h) => ({ ...h })),
        manualOutputOverride,
        resolvedIds: Array.from(resolvedConflictIds),
      },
    ]);
    setRedoStack([]);
  }, [hunks, manualOutputOverride, resolvedConflictIds]);

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const snap = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [
      ...prev.slice(-(MAX_MERGE_HISTORY - 1)),
      {
        hunks: hunks.map((h) => ({ ...h })),
        manualOutputOverride,
        resolvedIds: Array.from(resolvedConflictIds),
      },
    ]);
    setHunks(snap.hunks);
    setManualOutputOverride(snap.manualOutputOverride);
    setResolvedConflictIds(new Set(snap.resolvedIds));
  }, [undoStack, hunks, manualOutputOverride, resolvedConflictIds]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const snap = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [
      ...prev.slice(-(MAX_MERGE_HISTORY - 1)),
      {
        hunks: hunks.map((h) => ({ ...h })),
        manualOutputOverride,
        resolvedIds: Array.from(resolvedConflictIds),
      },
    ]);
    setHunks(snap.hunks);
    setManualOutputOverride(snap.manualOutputOverride);
    setResolvedConflictIds(new Set(snap.resolvedIds));
  }, [redoStack, hunks, manualOutputOverride, resolvedConflictIds]);

  const updateHunkResolution = useCallback(
    (id: number, resolution: MergeHunk['resolution']) => {
      pushHistory();
      setManualOutputOverride(null);
      setHunks((prev) => prev.map((h) => (h.id === id ? { ...h, resolution } : h)));
      setResolvedConflictIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      setShowUnresolvedWarning(false);
    },
    [pushHistory]
  );

  const resolveAllConflicts = useCallback(
    (side: 'left' | 'right') => {
      pushHistory();
      setManualOutputOverride(null);
      setHunks((prev) =>
        prev.map((h) => (h.kind === 'conflict' ? { ...h, resolution: side } : h))
      );
      setResolvedConflictIds(new Set(conflictHunks.map((h) => h.id)));
      setShowUnresolvedWarning(false);
    },
    [pushHistory, conflictHunks]
  );

  const jumpConflict = useCallback(
    (dir: 1 | -1, onlyUnresolved = false) => {
      const pool = onlyUnresolved && unresolvedConflicts.length > 0 ? unresolvedConflicts : conflictHunks;
      if (pool.length === 0) return;
      const ids = pool.map((h) => h.id);
      const curIdx = activeConflictId !== null ? ids.indexOf(activeConflictId) : -1;
      const nextIdx =
        curIdx === -1
          ? dir === 1
            ? 0
            : ids.length - 1
          : (curIdx + dir + ids.length) % ids.length;
      const targetId = ids[nextIdx];
      setActiveConflictId(targetId);
      hunkRefs.current.get(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
    [conflictHunks, unresolvedConflicts, activeConflictId]
  );

  const resetMerge = () => {
    pushHistory();
    setHunks(initialHunks);
    setManualOutputOverride(null);
    setResolvedConflictIds(new Set());
    setShowUnresolvedWarning(false);
  };

  const applyLoadedFile = (side: 'left' | 'base' | 'right', name: string, text: string) => {
    const detected = detectLanguageFromFilename(name);
    if (detected !== 'plain') setLanguage(detected);
    if (side === 'left') {
      setLeftName(name);
      setLeftText(text);
    } else if (side === 'base') {
      setBaseName(name);
      setBaseText(text);
    } else {
      setRightName(name);
      setRightText(text);
    }
    const shortName = name.split(/[\\/]/).pop() || name;
    flashMessage(`Loaded ${side}: ${shortName}`);
  };

  const handleOpenPaneFile = async (side: 'left' | 'base' | 'right') => {
    if (isTauriDesktop()) {
      const picked = await pickNativeFile(`Select ${side.toUpperCase()} File`);
      if (!picked) return;
      try {
        const bytes = await readNativeFileBytes(picked, 20 * 1024 * 1024);
        const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        applyLoadedFile(side, picked, text);
      } catch (err) {
        flashMessage(`Failed to read file: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    if (side === 'left') leftFileInputRef.current?.click();
    else if (side === 'base') baseFileInputRef.current?.click();
    else rightFileInputRef.current?.click();
  };

  const handleFileInputChange = async (
    side: 'left' | 'base' | 'right',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    applyLoadedFile(side, file.name, text);
    e.target.value = '';
  };

  const handleDropOnPane = async (side: 'left' | 'base' | 'right', e: React.DragEvent) => {
    e.preventDefault();
    setDragSide(null);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const text = await file.text();
    applyLoadedFile(side, file.name, text);
  };

  const executeSaveOutput = useCallback(async () => {
    setShowUnresolvedWarning(false);
    if (isTauriDesktop() && initialOutputNativePath) {
      try {
        await writeNativeFileText(initialOutputNativePath, outputText);
        const shortName = initialOutputNativePath.split(/[\\/]/).pop() || initialOutputNativePath;
        flashMessage(`Saved ${shortName}`);
        return;
      } catch (err) {
        flashMessage(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
    const fallbackName =
      (initialOutputNativePath ?? leftName ?? 'merged-output.txt').split(/[\\/]/).pop() ||
      'merged-output.txt';
    downloadTextFile(fallbackName, outputText);
    flashMessage(`Saved ${fallbackName}`);
  }, [initialOutputNativePath, leftName, outputText, flashMessage]);

  const handleSaveOutput = useCallback(async () => {
    if (unresolvedConflicts.length > 0 && manualOutputOverride === null) {
      setShowUnresolvedWarning(true);
      return;
    }
    await executeSaveOutput();
  }, [unresolvedConflicts.length, manualOutputOverride, executeSaveOutput]);

  const handleStartOutputResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = outputHeight;
    const onMove = (ev: MouseEvent) => {
      setOutputHeight(Math.max(110, Math.min(520, startH + (startY - ev.clientY))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = 'row-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleManualOutputChange = (value: string) => {
    const now = Date.now();
    if (now - lastManualSnapshotAtRef.current > 800) {
      pushHistory();
      lastManualSnapshotAtRef.current = now;
    }
    setManualOutputOverride(value);
  };

  // Beyond Compare compatible keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 's') {
        e.preventDefault();
        void handleSaveOutput();
        return;
      }

      if (e.key === 'F7') {
        e.preventDefault();
        jumpConflict(e.shiftKey ? -1 : 1);
        return;
      }
      if (isTyping) return;

      if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((mod && key === 'y') || (mod && e.shiftKey && key === 'z')) {
        e.preventDefault();
        handleRedo();
        return;
      }

      if ((mod && key === 'n') || (e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        jumpConflict(1);
      } else if ((mod && key === 'p') || (e.altKey && e.key === 'ArrowUp')) {
        e.preventDefault();
        jumpConflict(-1);
      } else if ((mod && key === 'l') || (e.altKey && e.key === 'ArrowLeft')) {
        e.preventDefault();
        if (activeConflictId !== null) updateHunkResolution(activeConflictId, 'left');
      } else if ((mod && key === 'r') || (e.altKey && e.key === 'ArrowRight')) {
        e.preventDefault();
        if (activeConflictId !== null) updateHunkResolution(activeConflictId, 'right');
      } else if (e.altKey && key === 'z') {
        e.preventDefault();
        setWordWrap((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveOutput, jumpConflict, handleUndo, handleRedo, activeConflictId, updateHunkResolution]);

  const renderSyntaxTokens = (line: string) => {
    const tokens = tokenizeCodeLine(line, language);
    if (tokens.length === 0) return ' ';
    return tokens.map((tok, tIdx) => {
      const cls = syntaxTokenClass(tok.kind);
      return cls ? (
        <span key={tIdx} className={cls}>
          {tok.text}
        </span>
      ) : (
        <React.Fragment key={tIdx}>{tok.text}</React.Fragment>
      );
    });
  };

  const renderCodeBlock = (
    lines: string[],
    compareAgainstBase?: string[],
    highlightTone?: 'left' | 'right'
  ) => {
    if (lines.length === 0) return ' ';
    return lines.map((line, lIdx) => {
      const baseLine = compareAgainstBase?.[lIdx];
      if (highlightTone && baseLine !== undefined && baseLine !== line) {
        const diff = diffLineCharacters(baseLine, line);
        return (
          <div key={lIdx} className="min-h-[1.25rem]">
            {diff.rightSegments.map((seg, sIdx) => (
              <span
                key={sIdx}
                className={
                  seg.type === 'added'
                    ? highlightTone === 'left'
                      ? 'rounded-xs bg-amber-200/90 text-amber-950 dark:bg-amber-700/60 dark:text-amber-50'
                      : 'rounded-xs bg-emerald-200/90 text-emerald-950 dark:bg-emerald-800/70 dark:text-emerald-50'
                    : ''
                }
              >
                {seg.type === 'added' ? seg.text : renderSyntaxTokens(seg.text)}
              </span>
            ))}
          </div>
        );
      }
      return (
        <div key={lIdx} className="min-h-[1.25rem]">
          {renderSyntaxTokens(line)}
        </div>
      );
    });
  };

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input
        ref={leftFileInputRef}
        type="file"
        className="hidden"
        onChange={(e) => void handleFileInputChange('left', e)}
      />
      <input
        ref={baseFileInputRef}
        type="file"
        className="hidden"
        onChange={(e) => void handleFileInputChange('base', e)}
      />
      <input
        ref={rightFileInputRef}
        type="file"
        className="hidden"
        onChange={(e) => void handleFileInputChange('right', e)}
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => jumpConflict(-1)}
              disabled={conflictHunks.length === 0}
              title="Previous Conflict (Shift+F7)"
              className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <ArrowUp className="h-3.5 w-3.5" />
              Prev
            </button>
            <button
              type="button"
              onClick={() => jumpConflict(1)}
              disabled={conflictHunks.length === 0}
              title="Next Conflict (F7)"
              className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <ArrowDown className="h-3.5 w-3.5" />
              Next
            </button>
          </div>

          <div className="relative flex items-center">
            <Code2 className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <select
              aria-label="Merge syntax language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as CodeLanguage)}
              className="rounded border border-slate-300 bg-white py-1 pr-6 pl-7 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {(Object.keys(LANGUAGE_PROFILES) as CodeLanguage[]).map((langId) => (
                <option key={langId} value={langId}>
                  {LANGUAGE_PROFILES[langId].label}
                </option>
              ))}
            </select>
          </div>

          <span className="text-slate-500 dark:text-slate-400 tabular-nums">
            {autoCount} auto-merged ·{' '}
            {unresolvedConflicts.length > 0 ? (
              <strong className="text-red-600 dark:text-red-400">
                {unresolvedConflicts.length} unresolved / {conflictHunks.length} conflicts
              </strong>
            ) : (
              <strong className="text-emerald-600 dark:text-emerald-400">
                All {conflictHunks.length} conflicts resolved
              </strong>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title="Undo merge action (Ctrl+Z)"
            aria-label="Undo"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            title="Redo merge action (Ctrl+Y)"
            aria-label="Redo"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setWordWrap((v) => !v)}
            title="Toggle Word Wrap (Alt+Z)"
            className={`flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium whitespace-nowrap ${
              wordWrap
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <WrapText className="h-3.5 w-3.5" />
            Wrap
          </button>
          <button
            type="button"
            onClick={() => resolveAllConflicts('left')}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Left
          </button>
          <button
            type="button"
            onClick={() => resolveAllConflicts('right')}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            All Right
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={resetMerge}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
          {saveMessage && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <Check className="h-3.5 w-3.5" />
              {saveMessage}
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleSaveOutput()}
            title={
              initialOutputNativePath
                ? `Save directly to ${initialOutputNativePath} (Ctrl+S)`
                : 'Save merged output (Ctrl+S)'
            }
            className="flex items-center gap-1.5 rounded bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Save Output
          </button>
        </div>
      </div>

      {/* Unresolved Conflict Save Guard Banner */}
      {showUnresolvedWarning && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>
                {unresolvedConflicts.length}{' '}
                {unresolvedConflicts.length === 1 ? 'conflict has' : 'conflicts have'} not been
                explicitly reviewed.
              </strong>{' '}
              Review them first or save using the current default selections.
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowUnresolvedWarning(false);
                jumpConflict(1, true);
              }}
              className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200"
            >
              Jump to Unresolved
            </button>
            <button
              type="button"
              onClick={() => void executeSaveOutput()}
              className="rounded bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
            >
              Save Anyway
            </button>
            <button
              type="button"
              onClick={() => setShowUnresolvedWarning(false)}
              className="rounded px-2 py-1 text-[11px] text-amber-800 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Top 3-Way Pane Headers with File Pickers & Drag-and-Drop */}
      <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-100 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        {(
          [
            { side: 'left', name: leftName, border: true },
            { side: 'base', name: baseName, border: true },
            { side: 'right', name: rightName, border: false },
          ] as const
        ).map((pane) => (
          <div
            key={pane.side}
            onDragOver={(e) => {
              e.preventDefault();
              setDragSide(pane.side);
            }}
            onDragLeave={() => setDragSide((s) => (s === pane.side ? null : s))}
            onDrop={(e) => void handleDropOnPane(pane.side, e)}
            className={`flex items-center justify-between gap-2 px-3 py-1.5 transition-colors ${
              pane.border ? 'border-r border-slate-200 dark:border-slate-800' : ''
            } ${
              dragSide === pane.side
                ? 'bg-blue-100/70 text-blue-800 dark:bg-blue-950/70 dark:text-blue-200'
                : ''
            }`}
          >
            <span className="truncate font-mono text-[11px]" title={pane.name}>
              {pane.name}
            </span>
            <button
              type="button"
              onClick={() => void handleOpenPaneFile(pane.side)}
              title={`Open ${pane.side} file (or drop file here)`}
              className="flex shrink-0 items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Upload className="h-3 w-3" />
              Open
            </button>
          </div>
        ))}
      </div>

      {/* Top 3-Way Hunks Grid */}
      <div className="min-h-0 flex-1 overflow-auto divide-y divide-slate-200 dark:divide-slate-800">
        {hunks.map((hunk) => {
          const isConflict = hunk.kind === 'conflict';
          const isResolved = resolvedConflictIds.has(hunk.id);
          const isAuto = hunk.kind === 'auto-left' || hunk.kind === 'auto-right';
          const isActiveConflict = activeConflictId === hunk.id;
          return (
            <div
              key={hunk.id}
              ref={(el) => {
                if (el) hunkRefs.current.set(hunk.id, el);
              }}
              onClick={() => {
                if (isConflict) setActiveConflictId(hunk.id);
              }}
              className={`${
                isConflict
                  ? isResolved
                    ? 'bg-emerald-50/40 dark:bg-emerald-950/15'
                    : 'bg-red-50/60 dark:bg-red-950/25'
                  : isAuto
                    ? 'bg-blue-50/40 dark:bg-blue-950/20'
                    : ''
              } ${isActiveConflict ? 'ring-1 ring-inset ring-blue-500' : ''}`}
            >
              {(isConflict || isAuto) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 bg-slate-100/80 px-3 py-1 text-[11px] dark:border-slate-800 dark:bg-slate-900/80">
                  <div className="flex items-center gap-1.5 font-medium">
                    {isConflict ? (
                      isResolved ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span className="text-emerald-700 dark:text-emerald-300">
                            Resolved Hunk #{hunk.id + 1}
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                          <span className="text-red-700 dark:text-red-400">
                            Conflict Hunk #{hunk.id + 1}
                          </span>
                        </>
                      )
                    ) : (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                        <span className="text-blue-700 dark:text-blue-300">
                          Auto-merged ({hunk.kind === 'auto-left' ? 'Left change' : 'Right change'})
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'left', label: 'Take Left' },
                        { id: 'right', label: 'Take Right' },
                        { id: 'base', label: 'Take Base' },
                        { id: 'both-lr', label: 'Both L+R' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateHunkResolution(hunk.id, opt.id)}
                        className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                          hunk.resolution === opt.id
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 divide-x divide-slate-200 font-mono text-xs leading-5 dark:divide-slate-800">
                <div
                  className={`px-3 py-1.5 text-slate-800 dark:text-slate-200 ${
                    wordWrap ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto whitespace-pre'
                  }`}
                >
                  {renderCodeBlock(
                    hunk.leftLines,
                    isConflict || hunk.kind === 'auto-left' ? hunk.baseLines : undefined,
                    isConflict || hunk.kind === 'auto-left' ? 'left' : undefined
                  )}
                </div>
                <div
                  className={`px-3 py-1.5 text-slate-500 dark:text-slate-400 ${
                    wordWrap ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto whitespace-pre'
                  }`}
                >
                  {renderCodeBlock(hunk.baseLines)}
                </div>
                <div
                  className={`px-3 py-1.5 text-slate-800 dark:text-slate-200 ${
                    wordWrap ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto whitespace-pre'
                  }`}
                >
                  {renderCodeBlock(
                    hunk.rightLines,
                    isConflict || hunk.kind === 'auto-right' ? hunk.baseLines : undefined,
                    isConflict || hunk.kind === 'auto-right' ? 'right' : undefined
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Draggable Horizontal Splitter above Merged Output */}
      <div
        onMouseDown={handleStartOutputResize}
        onDoubleClick={() => setOutputHeight(210)}
        title="Drag to resize Merged Output pane (double-click to reset)"
        className="group flex h-1.5 shrink-0 cursor-row-resize items-center justify-center border-t border-slate-300 bg-slate-100 hover:bg-blue-200/80 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-blue-900/60"
      >
        <div className="h-0.5 w-12 rounded-full bg-slate-300 group-hover:bg-blue-500 dark:bg-slate-700 dark:group-hover:bg-blue-400" />
      </div>

      {/* Bottom Live Editable Merged Output Pane */}
      <div
        style={{ height: `${outputHeight}px` }}
        className="flex shrink-0 flex-col bg-slate-50 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-1.5 text-xs dark:border-slate-800">
          <span className="font-semibold text-slate-800 dark:text-slate-100">
            Merged Output (Editable)
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {manualOutputOverride !== null
              ? 'Custom manual edits active · Ctrl+Z to undo'
              : 'Synced dynamically with hunk selections above · Ctrl+Z to undo'}
          </span>
        </div>
        <textarea
          value={outputText}
          onChange={(e) => handleManualOutputChange(e.target.value)}
          spellCheck={false}
          aria-label="Merged output editor"
          className="flex-1 resize-none bg-white px-4 py-2 font-mono text-xs leading-5 text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100"
        />
      </div>
    </div>
  );
};
