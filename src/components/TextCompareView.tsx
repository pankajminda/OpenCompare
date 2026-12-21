import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CaseSensitive,
  Code2,
  Download,
  Edit3,
  Eye,
  Filter,
  GitCompareArrows,
  IndentIncrease,
  MessageSquareOff,
  Pilcrow,
  Upload,
  WrapText,
} from 'lucide-react';
import { DiffAlgorithm, ImportanceRules, TextDiffRow } from '../engine/types';
import { diffLineCharacters, diffText, generateUnifiedPatch } from '../engine/textDiff';
import {
  CodeLanguage,
  LANGUAGE_PROFILES,
  detectLanguageFromFilename,
  syntaxTokenClass,
  tokenizeCodeLine,
} from '../engine/syntax';
import { downloadTextFile } from '../engine/vfs';
import { SAMPLE_TEXT_LEFT, SAMPLE_TEXT_RIGHT } from '../engine/sampleData';

interface TextCompareViewProps {
  initialLeftText?: string;
  initialRightText?: string;
  initialLeftName?: string;
  initialRightName?: string;
}

type DisplayMode = 'all' | 'diffs' | 'context';

export const TextCompareView: React.FC<TextCompareViewProps> = ({
  initialLeftText,
  initialRightText,
  initialLeftName,
  initialRightName,
}) => {
  const [leftName, setLeftName] = useState(initialLeftName ?? 'release-v2.3/src/sync_engine.rs');
  const [rightName, setRightName] = useState(initialRightName ?? 'release-v2.4/src/sync_engine.rs');
  const [leftText, setLeftText] = useState(initialLeftText ?? SAMPLE_TEXT_LEFT);
  const [rightText, setRightText] = useState(initialRightText ?? SAMPLE_TEXT_RIGHT);
  const [language, setLanguage] = useState<CodeLanguage>(() =>
    detectLanguageFromFilename(initialLeftName ?? initialRightName ?? 'sync_engine.rs')
  );
  const [preserveIndentation, setPreserveIndentation] = useState<boolean>(() => {
    const lang = detectLanguageFromFilename(initialLeftName ?? initialRightName ?? 'sync_engine.rs');
    return LANGUAGE_PROFILES[lang].indentSensitive;
  });
  const [wordWrap, setWordWrap] = useState<boolean>(true);
  const [algorithm, setAlgorithm] = useState<DiffAlgorithm>('myers');
  const [displayMode, setDisplayMode] = useState<DisplayMode>('all');
  const [editMode, setEditMode] = useState(false);
  const [rules, setRules] = useState<ImportanceRules>({
    ignoreWhitespace: false,
    ignoreCase: false,
    ignoreLineEndings: true,
    ignoreComments: false,
  });
  const [activeRowId, setActiveRowId] = useState<number>(0);

  const rowRefs = useRef<Map<number, HTMLTableRowElement>>(new Map());
  const leftFileInputRef = useRef<HTMLInputElement>(null);
  const rightFileInputRef = useRef<HTMLInputElement>(null);

  const handleLanguageChange = (nextLang: CodeLanguage) => {
    setLanguage(nextLang);
    setPreserveIndentation(LANGUAGE_PROFILES[nextLang].indentSensitive);
  };

  const allRows = useMemo(
    () => diffText(leftText, rightText, rules, algorithm, language, preserveIndentation),
    [leftText, rightText, rules, algorithm, language, preserveIndentation]
  );

  const visibleRows = useMemo(() => {
    if (displayMode === 'all') return allRows;
    if (displayMode === 'diffs') return allRows.filter((r) => r.status !== 'equal');
    // Context mode: 2 lines around any diff
    const keep = new Set<number>();
    allRows.forEach((r, idx) => {
      if (r.status !== 'equal') {
        for (let k = Math.max(0, idx - 2); k <= Math.min(allRows.length - 1, idx + 2); k++) {
          keep.add(k);
        }
      }
    });
    return allRows.filter((_, idx) => keep.has(idx));
  }, [allRows, displayMode]);

  const diffRowIds = useMemo(
    () => allRows.filter((r) => r.status !== 'equal').map((r) => r.id),
    [allRows]
  );

  const importantCount = useMemo(
    () =>
      allRows.filter(
        (r) => r.status === 'modified' || r.status === 'left-only' || r.status === 'right-only'
      ).length,
    [allRows]
  );

  const unimportantCount = useMemo(
    () => allRows.filter((r) => r.status === 'unimportant').length,
    [allRows]
  );

  const activeRow: TextDiffRow | undefined =
    allRows.find((r) => r.id === activeRowId) ?? allRows[0];

  const activeCharDiff = useMemo(() => {
    if (!activeRow) return null;
    return diffLineCharacters(activeRow.leftText, activeRow.rightText);
  }, [activeRow]);

  const jumpToRow = (id: number) => {
    setActiveRowId(id);
    const el = rowRefs.current.get(id);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const jumpDiff = (dir: 1 | -1) => {
    if (diffRowIds.length === 0) return;
    if (dir === 1) {
      const next = diffRowIds.find((id) => id > activeRowId) ?? diffRowIds[0];
      jumpToRow(next);
    } else {
      const prev = [...diffRowIds].reverse().find((id) => id < activeRowId) ?? diffRowIds[diffRowIds.length - 1];
      jumpToRow(prev);
    }
  };

  const copyHunk = (hunkId: number, direction: 'to-right' | 'to-left') => {
    const newLeft: string[] = [];
    const newRight: string[] = [];

    for (const row of allRows) {
      if (row.hunkId === hunkId) {
        if (direction === 'to-right') {
          if (row.leftLineNo !== null) {
            newLeft.push(row.leftText);
            newRight.push(row.leftText);
          }
        } else {
          if (row.rightLineNo !== null) {
            newLeft.push(row.rightText);
            newRight.push(row.rightText);
          }
        }
      } else {
        if (row.leftLineNo !== null) newLeft.push(row.leftText);
        if (row.rightLineNo !== null) newRight.push(row.rightText);
      }
    }

    setLeftText(newLeft.join('\n'));
    setRightText(newRight.join('\n'));
  };

  const handleLoadFile = async (side: 'left' | 'right', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const detected = detectLanguageFromFilename(file.name);
    if (detected !== 'plain') {
      handleLanguageChange(detected);
    }
    if (side === 'left') {
      setLeftName(file.name);
      setLeftText(text);
    } else {
      setRightName(file.name);
      setRightText(text);
    }
    e.target.value = '';
  };

  const handleExportPatch = () => {
    const patch = generateUnifiedPatch(leftName, rightName, allRows);
    downloadTextFile('changes.patch', patch, 'text/x-diff;charset=utf-8');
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

      if (e.key === 'F4') {
        e.preventDefault();
        setEditMode((v) => !v);
        return;
      }
      if (e.key === 'Escape' && editMode) {
        e.preventDefault();
        setEditMode(false);
        return;
      }
      if (e.key === 'F7') {
        e.preventDefault();
        jumpDiff(e.shiftKey ? -1 : 1);
        return;
      }
      if (isTyping) return;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if ((mod && key === 'n') || (e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        jumpDiff(1);
      } else if ((mod && key === 'p') || (e.altKey && e.key === 'ArrowUp')) {
        e.preventDefault();
        jumpDiff(-1);
      } else if ((mod && key === 'r') || (e.altKey && e.key === 'ArrowRight')) {
        e.preventDefault();
        if (activeRow?.hunkId !== null && activeRow?.hunkId !== undefined) {
          copyHunk(activeRow.hunkId, 'to-right');
        }
      } else if ((mod && key === 'l') || (e.altKey && e.key === 'ArrowLeft')) {
        e.preventDefault();
        if (activeRow?.hunkId !== null && activeRow?.hunkId !== undefined) {
          copyHunk(activeRow.hunkId, 'to-left');
        }
      } else if (mod && key === '1') {
        e.preventDefault();
        setDisplayMode('all');
      } else if (mod && key === '2') {
        e.preventDefault();
        setDisplayMode('diffs');
      } else if (mod && key === '3') {
        e.preventDefault();
        setDisplayMode('context');
      } else if (mod && key === 'd') {
        e.preventDefault();
        setRules((r) => {
          const nextVal = !(r.ignoreWhitespace && r.ignoreComments);
          return { ...r, ignoreWhitespace: nextVal, ignoreComments: nextVal };
        });
      } else if (mod && key === 's') {
        e.preventDefault();
        handleExportPatch();
      } else if (e.altKey && key === 'z') {
        e.preventDefault();
        setWordWrap((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const renderSyntaxLine = (text: string) => {
    const tokens = tokenizeCodeLine(text, language);
    if (tokens.length === 0) return ' ';
    return tokens.map((tok, idx) => {
      const cls = syntaxTokenClass(tok.kind);
      return cls ? (
        <span key={idx} className={cls}>
          {tok.text}
        </span>
      ) : (
        <React.Fragment key={idx}>{tok.text}</React.Fragment>
      );
    });
  };

  const seenHunks = new Set<number>();

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input ref={leftFileInputRef} type="file" className="hidden" onChange={(e) => handleLoadFile('left', e)} />
      <input ref={rightFileInputRef} type="file" className="hidden" onChange={(e) => handleLoadFile('right', e)} />

      {/* Compact Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-1 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1">
          {/* Compact Display Filter Dropdown */}
          <div className="relative flex items-center">
            <Filter className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <select
              aria-label="Text display filter"
              value={displayMode}
              onChange={(e) => setDisplayMode(e.target.value as DisplayMode)}
              className="h-7 rounded border border-slate-300 bg-white py-0.5 pr-5 pl-6 text-[11px] font-medium text-slate-800 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">All Lines</option>
              <option value="diffs">Diffs Only</option>
              <option value="context">With Context</option>
            </select>
          </div>

          {/* Diff Navigation */}
          <button
            type="button"
            onClick={() => jumpDiff(-1)}
            disabled={diffRowIds.length === 0}
            title="Previous Difference (Shift+F7 / Ctrl+P)"
            aria-label="Previous Difference"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => jumpDiff(1)}
            disabled={diffRowIds.length === 0}
            title="Next Difference (F7 / Ctrl+N)"
            aria-label="Next Difference"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

          {/* Algorithm Selector with Icon */}
          <div className="relative flex items-center">
            <GitCompareArrows className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <select
              aria-label="Alignment algorithm"
              value={algorithm}
              onChange={(e) => setAlgorithm(e.target.value as DiffAlgorithm)}
              className="h-7 rounded border border-slate-300 bg-white py-0.5 pr-5 pl-6 text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="myers">Myers</option>
              <option value="patience">Patience</option>
            </select>
          </div>

          {/* Language & Grammar Selector */}
          <div className="relative flex items-center">
            <Code2 className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <select
              aria-label="Syntax and comment language"
              value={language}
              onChange={(e) => handleLanguageChange(e.target.value as CodeLanguage)}
              className="h-7 rounded border border-slate-300 bg-white py-0.5 pr-5 pl-6 text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {(Object.keys(LANGUAGE_PROFILES) as CodeLanguage[]).map((langId) => (
                <option key={langId} value={langId}>
                  {LANGUAGE_PROFILES[langId].label}
                </option>
              ))}
            </select>
          </div>

          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

          {/* Compact Icon Importance Rule Toggles */}
          <button
            type="button"
            onClick={() => setRules({ ...rules, ignoreWhitespace: !rules.ignoreWhitespace })}
            title={
              preserveIndentation
                ? 'Ignore non-indent whitespace (leading indentation stays sensitive)'
                : 'Ignore whitespace changes'
            }
            className={`flex h-7 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              rules.ignoreWhitespace
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <Pilcrow className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Space</span>
          </button>
          <button
            type="button"
            onClick={() => setPreserveIndentation((v) => !v)}
            title="Keep leading indentation significant (auto-enabled for YAML & Python)"
            className={`flex h-7 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              preserveIndentation
                ? 'border-amber-500 bg-amber-50 text-amber-800 dark:border-amber-500/70 dark:bg-amber-950/50 dark:text-amber-300'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <IndentIncrease className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Indent</span>
          </button>
          <button
            type="button"
            onClick={() => setRules({ ...rules, ignoreComments: !rules.ignoreComments })}
            title={`Ignore ${LANGUAGE_PROFILES[language].label} comments`}
            className={`flex h-7 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              rules.ignoreComments
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <MessageSquareOff className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Comments</span>
          </button>
          <button
            type="button"
            onClick={() => setRules({ ...rules, ignoreCase: !rules.ignoreCase })}
            title="Ignore Character Case"
            className={`flex h-7 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              rules.ignoreCase
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <CaseSensitive className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Case</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setWordWrap((v) => !v)}
            title="Toggle Word Wrap in Diff Mode (Alt+Z)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap ${
              wordWrap
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <WrapText className="h-3.5 w-3.5" />
            Wrap
          </button>
          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            title="Toggle Inline Edit (F4)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap ${
              editMode
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            {editMode ? <Eye className="h-3.5 w-3.5" /> : <Edit3 className="h-3.5 w-3.5" />}
            {editMode ? 'Diff' : 'Edit'}
          </button>
          <button
            type="button"
            onClick={handleExportPatch}
            title="Export unified patch (Ctrl+S)"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Patch
          </button>
        </div>
      </div>

      {/* Slim Dual File Header Bar */}
      <div className="grid grid-cols-2 border-b border-slate-200 bg-white text-xs dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center justify-between gap-2 border-r border-slate-200 px-3 py-1 dark:border-slate-800">
          <span className="truncate font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
            {leftName}
          </span>
          <button
            type="button"
            onClick={() => leftFileInputRef.current?.click()}
            title="Open Left file"
            className="flex h-6 items-center gap-1 rounded border border-slate-200 px-1.5 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Upload className="h-3 w-3" />
            Open
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 px-3 py-1">
          <span className="truncate font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
            {rightName}
          </span>
          <div className="flex items-center gap-2.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
              {importantCount} diff · {unimportantCount} minor
            </span>
            <button
              type="button"
              onClick={() => rightFileInputRef.current?.click()}
              title="Open Right file"
              className="flex h-6 items-center gap-1 rounded border border-slate-200 px-1.5 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="h-3 w-3" />
              Open
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Area: Thumbnail Overview + Diff Grid (or Inline Editors) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left-Edge Thumbnail Overview Minimap (Beyond Compare Signature) */}
        {!editMode && (
          <div
            className="flex w-4 shrink-0 flex-col border-r border-slate-200 bg-slate-100 py-1 dark:border-slate-800 dark:bg-slate-900"
            title="Thumbnail overview — click to jump to line"
          >
            {allRows.map((row) => {
              const color =
                row.status === 'equal'
                  ? 'bg-transparent'
                  : row.status === 'unimportant'
                    ? 'bg-blue-500'
                    : row.status === 'left-only' || row.status === 'right-only'
                      ? 'bg-violet-500'
                      : 'bg-red-500';
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => jumpToRow(row.id)}
                  className={`min-h-[2px] flex-1 w-full ${color} ${
                    row.id === activeRowId ? 'ring-1 ring-slate-900 dark:ring-white' : ''
                  }`}
                  aria-label={`Jump to row ${row.id + 1}`}
                />
              );
            })}
          </div>
        )}

        {editMode ? (
          <div className="grid flex-1 grid-cols-2 divide-x divide-slate-200 dark:divide-slate-800">
            <textarea
              value={leftText}
              onChange={(e) => setLeftText(e.target.value)}
              spellCheck={false}
              aria-label="Left file editor"
              className="h-full w-full resize-none bg-white p-3 font-mono text-xs leading-5 text-slate-800 focus:outline-none dark:bg-slate-950 dark:text-slate-200"
            />
            <textarea
              value={rightText}
              onChange={(e) => setRightText(e.target.value)}
              spellCheck={false}
              aria-label="Right file editor"
              className="h-full w-full resize-none bg-white p-3 font-mono text-xs leading-5 text-slate-800 focus:outline-none dark:bg-slate-950 dark:text-slate-200"
            />
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full table-fixed border-collapse font-mono text-xs leading-5">
              <tbody>
                {visibleRows.map((row) => {
                  const isFirstInHunk =
                    row.hunkId !== null && !seenHunks.has(row.hunkId);
                  if (row.hunkId !== null) seenHunks.add(row.hunkId);

                  const isActive = row.id === activeRowId;
                  const charDiff =
                    row.status === 'modified'
                      ? diffLineCharacters(row.leftText, row.rightText)
                      : null;

                  const leftBg =
                    row.status === 'modified' || row.status === 'left-only'
                      ? 'bg-red-50/85 dark:bg-red-950/35'
                      : row.status === 'unimportant'
                        ? 'bg-blue-50/75 dark:bg-blue-950/30'
                        : row.status === 'right-only'
                          ? 'bg-slate-100/70 dark:bg-slate-900/60'
                          : '';

                  const rightBg =
                    row.status === 'modified' || row.status === 'right-only'
                      ? 'bg-emerald-50/75 dark:bg-emerald-950/30'
                      : row.status === 'unimportant'
                        ? 'bg-blue-50/75 dark:bg-blue-950/30'
                        : row.status === 'left-only'
                          ? 'bg-slate-100/70 dark:bg-slate-900/60'
                          : '';

                  return (
                    <tr
                      key={row.id}
                      ref={(el) => {
                        if (el) rowRefs.current.set(row.id, el);
                      }}
                      onClick={() => setActiveRowId(row.id)}
                      className={`cursor-pointer ${
                        isActive ? 'ring-1 ring-inset ring-blue-500/60' : ''
                      }`}
                    >
                      {/* Left Line No */}
                      <td className="w-11 align-top select-none border-r border-slate-200 bg-slate-50 px-2 text-right text-[11px] text-slate-400 dark:border-slate-800 dark:bg-slate-900 tabular-nums">
                        {row.leftLineNo ?? ''}
                      </td>

                      {/* Left Text */}
                      <td
                        className={`w-[calc(50%-52px)] align-top px-2.5 ${
                          wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto'
                        } ${leftBg} text-slate-800 dark:text-slate-200`}
                      >
                        {charDiff
                          ? charDiff.leftSegments.map((seg, i) => (
                              <span
                                key={i}
                                className={
                                  seg.type === 'removed'
                                    ? 'rounded-xs bg-red-200/90 text-red-950 dark:bg-red-800/70 dark:text-red-50'
                                    : ''
                                }
                              >
                                {seg.type === 'removed' ? seg.text : renderSyntaxLine(seg.text)}
                              </span>
                            ))
                          : renderSyntaxLine(row.leftText)}
                      </td>

                      {/* Center Gutter with One-Click Hunk Copy Arrows */}
                      <td className="w-14 align-top select-none border-x border-slate-200 bg-slate-50 px-0.5 text-center dark:border-slate-800 dark:bg-slate-900">
                        {isFirstInHunk && row.hunkId !== null && (
                          <div className="flex items-center justify-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                copyHunk(row.hunkId!, 'to-right');
                              }}
                              title="Copy block from Left → Right (Ctrl+R)"
                              className="rounded p-0.5 text-slate-600 hover:bg-blue-100 hover:text-blue-700 dark:text-slate-400 dark:hover:bg-blue-900/60 dark:hover:text-blue-300"
                            >
                              <ArrowRight className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                copyHunk(row.hunkId!, 'to-left');
                              }}
                              title="Copy block from Right → Left (Ctrl+L)"
                              className="rounded p-0.5 text-slate-600 hover:bg-blue-100 hover:text-blue-700 dark:text-slate-400 dark:hover:bg-blue-900/60 dark:hover:text-blue-300"
                            >
                              <ArrowLeft className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </td>

                      {/* Right Line No */}
                      <td className="w-11 align-top select-none border-r border-slate-200 bg-slate-50 px-2 text-right text-[11px] text-slate-400 dark:border-slate-800 dark:bg-slate-900 tabular-nums">
                        {row.rightLineNo ?? ''}
                      </td>

                      {/* Right Text */}
                      <td
                        className={`w-[calc(50%-52px)] align-top px-2.5 ${
                          wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto'
                        } ${rightBg} text-slate-800 dark:text-slate-200`}
                      >
                        {charDiff
                          ? charDiff.rightSegments.map((seg, i) => (
                              <span
                                key={i}
                                className={
                                  seg.type === 'added'
                                    ? 'rounded-xs bg-emerald-200/90 text-emerald-950 dark:bg-emerald-800/70 dark:text-emerald-50'
                                    : ''
                                }
                              >
                                {seg.type === 'added' ? seg.text : renderSyntaxLine(seg.text)}
                              </span>
                            ))
                          : renderSyntaxLine(row.rightText)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bottom Line Details Pane (Beyond Compare Stacked Character Inspector) */}
      <div className="border-t-2 border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span>
            Line Details {activeRow ? `(Left #${activeRow.leftLineNo ?? '—'} · Right #${activeRow.rightLineNo ?? '—'})` : ''}
            {preserveIndentation ? ' · Indentation Sensitive' : ''}
          </span>
          <span>Click any row above to inspect character-level differences</span>
        </div>
        <div className="overflow-x-auto rounded border border-slate-200 bg-white font-mono text-xs leading-5 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex border-b border-slate-100 px-2.5 py-1 dark:border-slate-800">
            <span className="w-12 shrink-0 select-none text-[11px] font-semibold text-slate-400">
              Left
            </span>
            <span
              className={`${
                wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
              } text-slate-800 dark:text-slate-200`}
            >
              {activeCharDiff
                ? activeCharDiff.leftSegments.map((s, i) => (
                    <span
                      key={i}
                      className={
                        s.type === 'removed'
                          ? 'bg-red-200 text-red-950 dark:bg-red-800/80 dark:text-red-50'
                          : ''
                      }
                    >
                      {s.text}
                    </span>
                  ))
                : activeRow?.leftText}
            </span>
          </div>
          <div className="flex px-2.5 py-1">
            <span className="w-12 shrink-0 select-none text-[11px] font-semibold text-slate-400">
              Right
            </span>
            <span
              className={`${
                wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
              } text-slate-800 dark:text-slate-200`}
            >
              {activeCharDiff
                ? activeCharDiff.rightSegments.map((s, i) => (
                    <span
                      key={i}
                      className={
                        s.type === 'added'
                          ? 'bg-emerald-200 text-emerald-950 dark:bg-emerald-800/80 dark:text-emerald-50'
                          : ''
                      }
                    >
                      {s.text}
                    </span>
                  ))
                : activeRow?.rightText}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
