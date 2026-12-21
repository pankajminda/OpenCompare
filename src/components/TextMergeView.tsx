import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Code2,
  Download,
  RotateCcw,
  WrapText,
} from 'lucide-react';
import { MergeHunk } from '../engine/types';
import { computeThreeWayMerge, renderMergedOutput } from '../engine/textDiff';
import {
  CodeLanguage,
  LANGUAGE_PROFILES,
  syntaxTokenClass,
  tokenizeCodeLine,
} from '../engine/syntax';
import { downloadTextFile } from '../engine/vfs';
import {
  SAMPLE_MERGE_BASE,
  SAMPLE_MERGE_LEFT,
  SAMPLE_MERGE_RIGHT,
} from '../engine/sampleData';

interface TextMergeViewProps {
  initialBaseText?: string;
  initialLeftText?: string;
  initialRightText?: string;
}

export const TextMergeView: React.FC<TextMergeViewProps> = ({
  initialBaseText,
  initialLeftText,
  initialRightText,
}) => {
  const [baseText] = useState(initialBaseText ?? SAMPLE_MERGE_BASE);
  const [leftText] = useState(initialLeftText ?? SAMPLE_MERGE_LEFT);
  const [rightText] = useState(initialRightText ?? SAMPLE_MERGE_RIGHT);
  const [language, setLanguage] = useState<CodeLanguage>('json');
  const [wordWrap, setWordWrap] = useState(true);

  const initialHunks = useMemo(
    () => computeThreeWayMerge(baseText, leftText, rightText),
    [baseText, leftText, rightText]
  );

  const [hunks, setHunks] = useState<MergeHunk[]>(initialHunks);
  const [manualOutputOverride, setManualOutputOverride] = useState<string | null>(null);
  const [activeConflictId, setActiveConflictId] = useState<number | null>(
    () => initialHunks.find((h) => h.kind === 'conflict')?.id ?? null
  );

  const hunkRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const outputText = useMemo(
    () => manualOutputOverride ?? renderMergedOutput(hunks),
    [hunks, manualOutputOverride]
  );

  const conflictHunks = useMemo(() => hunks.filter((h) => h.kind === 'conflict'), [hunks]);
  const autoCount = hunks.filter((h) => h.kind === 'auto-left' || h.kind === 'auto-right').length;

  const updateHunkResolution = (id: number, resolution: MergeHunk['resolution']) => {
    setManualOutputOverride(null);
    setHunks((prev) => prev.map((h) => (h.id === id ? { ...h, resolution } : h)));
  };

  const jumpConflict = (dir: 1 | -1) => {
    if (conflictHunks.length === 0) return;
    const ids = conflictHunks.map((h) => h.id);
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
  };

  const resetMerge = () => {
    setHunks(initialHunks);
    setManualOutputOverride(null);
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

      if (e.key === 'F7') {
        e.preventDefault();
        jumpConflict(e.shiftKey ? -1 : 1);
        return;
      }
      if (isTyping) return;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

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
      } else if (mod && key === 's') {
        e.preventDefault();
        downloadTextFile('merged-settings.json', outputText);
      } else if (e.altKey && key === 'z') {
        e.preventDefault();
        setWordWrap((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const renderCodeBlock = (lines: string[]) => {
    if (lines.length === 0) return ' ';
    return lines.map((line, lIdx) => {
      const tokens = tokenizeCodeLine(line, language);
      return (
        <div key={lIdx} className="min-h-[1.25rem]">
          {tokens.length === 0
            ? ' '
            : tokens.map((tok, tIdx) => {
                const cls = syntaxTokenClass(tok.kind);
                return cls ? (
                  <span key={tIdx} className={cls}>
                    {tok.text}
                  </span>
                ) : (
                  <React.Fragment key={tIdx}>{tok.text}</React.Fragment>
                );
              })}
        </div>
      );
    });
  };

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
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
            <strong className="text-red-600 dark:text-red-400">
              {conflictHunks.length} conflicts
            </strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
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
            onClick={() => {
              setManualOutputOverride(null);
              setHunks((prev) =>
                prev.map((h) => (h.kind === 'conflict' ? { ...h, resolution: 'left' } : h))
              );
            }}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Left
          </button>
          <button
            type="button"
            onClick={() => {
              setManualOutputOverride(null);
              setHunks((prev) =>
                prev.map((h) => (h.kind === 'conflict' ? { ...h, resolution: 'right' } : h))
              );
            }}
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
          <button
            type="button"
            onClick={() => downloadTextFile('merged-settings.json', outputText)}
            title="Save merged output (Ctrl+S)"
            className="flex items-center gap-1.5 rounded bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Save Output
          </button>
        </div>
      </div>

      {/* Top 3-Way Pane Headers */}
      <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-100 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <div className="border-r border-slate-200 px-3 py-1.5 dark:border-slate-800">
          Left (Local / Branch A)
        </div>
        <div className="border-r border-slate-200 px-3 py-1.5 dark:border-slate-800">
          Center (Common Base Ancestor)
        </div>
        <div className="px-3 py-1.5">Right (Incoming / Branch B)</div>
      </div>

      {/* Top 3-Way Hunks Grid */}
      <div className="min-h-0 flex-1 overflow-auto divide-y divide-slate-200 dark:divide-slate-800">
        {hunks.map((hunk) => {
          const isConflict = hunk.kind === 'conflict';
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
                  ? 'bg-red-50/60 dark:bg-red-950/25'
                  : isAuto
                    ? 'bg-blue-50/40 dark:bg-blue-950/20'
                    : ''
              } ${isActiveConflict ? 'ring-1 ring-inset ring-blue-500' : ''}`}
            >
              {(isConflict || isAuto) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 bg-slate-100/80 px-3 py-1 text-[11px] dark:border-slate-800 dark:bg-slate-900/80">
                  <div className="flex items-center gap-1.5 font-medium">
                    {isConflict ? (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                        <span className="text-red-700 dark:text-red-400">
                          Conflict Hunk #{hunk.id + 1}
                        </span>
                      </>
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
                  {renderCodeBlock(hunk.leftLines)}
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
                  {renderCodeBlock(hunk.rightLines)}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Live Editable Merged Output Pane */}
      <div className="flex h-52 flex-col border-t-2 border-slate-300 bg-slate-50 dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-1.5 text-xs dark:border-slate-800">
          <span className="font-semibold text-slate-800 dark:text-slate-100">
            Merged Output (Editable)
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {manualOutputOverride !== null
              ? 'Custom manual edits active'
              : 'Synced dynamically with hunk selections above'}
          </span>
        </div>
        <textarea
          value={outputText}
          onChange={(e) => setManualOutputOverride(e.target.value)}
          spellCheck={false}
          aria-label="Merged output editor"
          className="flex-1 resize-none bg-white px-4 py-2 font-mono text-xs leading-5 text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100"
        />
      </div>
    </div>
  );
};
