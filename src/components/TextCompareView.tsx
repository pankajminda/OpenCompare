import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Braces,
  CaseSensitive,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Code2,
  Download,
  Edit3,
  Eye,
  FileOutput,
  Filter,
  GitCompareArrows,
  IndentIncrease,
  Loader2,
  MessageSquareOff,
  Pilcrow,
  Radio,
  Redo2,
  RefreshCw,
  Regex,
  Replace,
  Save,
  Search,
  Space,
  Undo2,
  Upload,
  WrapText,
  X,
} from 'lucide-react';
import {
  BrowserWritableFileHandle,
  DiffAlgorithm,
  ImportanceRules,
  TextDiffRow,
} from '../engine/types';
import {
  diffLineCharacters,
  generateTextHtmlReport,
  generateUnifiedPatch,
} from '../engine/textDiff';
import {
  LineEndingKind,
  StructuredFormatKind,
  convertLineEndings,
  detectLineEnding,
  detectStructuredFormat,
  formatStructuredText,
} from '../engine/structuredFormat';
import { useTextDiffWorker } from '../engine/useTextDiffWorker';
import {
  CodeLanguage,
  LANGUAGE_PROFILES,
  detectLanguageFromFilename,
  syntaxTokenClass,
  tokenizeCodeLine,
} from '../engine/syntax';
import {
  downloadTextFile,
  pickBrowserFileWithHandle,
  saveTextToBrowserHandle,
} from '../engine/vfs';
import {
  getNativePathFingerprint,
  isTauriDesktop,
  pickNativeFile,
  readNativeFileBytes,
  writeNativeFileText,
} from '../engine/tauriAdapter';
import { SAMPLE_TEXT_LEFT, SAMPLE_TEXT_RIGHT } from '../engine/sampleData';

interface TextCompareViewProps {
  initialLeftText?: string;
  initialRightText?: string;
  initialLeftName?: string;
  initialRightName?: string;
  initialLeftNativePath?: string;
  initialRightNativePath?: string;
  initialLeftFileHandle?: BrowserWritableFileHandle;
  initialRightFileHandle?: BrowserWritableFileHandle;
  onPathsChange?: (
    leftNativePath?: string,
    rightNativePath?: string,
    leftName?: string,
    rightName?: string
  ) => void;
}

type DisplayMode = 'all' | 'diffs' | 'context';

const TEXT_ROW_HEIGHT = 22;
const TEXT_OVERSCAN = 24;

const MAX_HISTORY = 100;

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderVisibleWhitespaceText(text: string, showWhitespace: boolean): React.ReactNode {
  if (!showWhitespace || !text) return text;
  if (!text.includes(' ') && !text.includes('\t')) return text;
  const parts: React.ReactNode[] = [];
  let buf = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t') {
      if (buf) {
        parts.push(<React.Fragment key={`c-${i}`}>{buf}</React.Fragment>);
        buf = '';
      }
      if (ch === ' ') {
        parts.push(
          <span key={`s-${i}`} className="text-slate-400/80 dark:text-slate-500/80">
            ·
          </span>
        );
      } else {
        parts.push(
          <span
            key={`t-${i}`}
            className="inline-block min-w-[2ch] text-sky-500/80 dark:text-sky-400/80"
          >
            →
          </span>
        );
      }
    } else {
      buf += ch;
    }
  }
  if (buf) parts.push(<React.Fragment key="c-end">{buf}</React.Fragment>);
  return parts;
}

function renderSyntaxLine(text: string, language: CodeLanguage, showWhitespace = false) {
  const tokens = tokenizeCodeLine(text, language);
  if (tokens.length === 0) return ' ';
  return tokens.map((tok, idx) => {
    const cls = syntaxTokenClass(tok.kind);
    const content = renderVisibleWhitespaceText(tok.text, showWhitespace);
    return cls ? (
      <span key={idx} className={cls}>
        {content}
      </span>
    ) : (
      <React.Fragment key={idx}>{content}</React.Fragment>
    );
  });
}

function renderWithSearchHighlights(
  text: string,
  pattern: RegExp | null,
  language: CodeLanguage,
  isFocusedMatch: boolean,
  showWhitespace = false
): React.ReactNode {
  if (!pattern || !text) return renderSyntaxLine(text, language, showWhitespace);
  const rx = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let safety = 0;

  while ((match = rx.exec(text)) !== null && safety < 200) {
    safety++;
    if (match[0].length === 0) {
      rx.lastIndex++;
      continue;
    }
    if (match.index > lastIndex) {
      parts.push(
        <React.Fragment key={`t-${lastIndex}`}>
          {renderSyntaxLine(text.slice(lastIndex, match.index), language, showWhitespace)}
        </React.Fragment>
      );
    }
    parts.push(
      <mark
        key={`m-${match.index}`}
        className={`rounded-xs px-0.5 ${
          isFocusedMatch
            ? 'bg-amber-400 text-slate-950 ring-1 ring-amber-600 dark:bg-amber-400 dark:text-slate-950'
            : 'bg-amber-200/90 text-slate-950 dark:bg-amber-500/45 dark:text-amber-50'
        }`}
      >
        {renderVisibleWhitespaceText(match[0], showWhitespace)}
      </mark>
    );
    lastIndex = match.index + match[0].length;
  }

  if (parts.length === 0) return renderSyntaxLine(text, language, showWhitespace);
  if (lastIndex < text.length) {
    parts.push(
      <React.Fragment key={`t-${lastIndex}`}>
        {renderSyntaxLine(text.slice(lastIndex), language, showWhitespace)}
      </React.Fragment>
    );
  }
  return parts;
}

/**
 * High-speed <canvas> diff overview minimap (replaces rendering 100k+ DOM buttons).
 */
const DiffOverviewMinimap = React.memo<{
  rows: TextDiffRow[];
  activeRowId: number;
  viewportStartRatio: number;
  viewportHeightRatio: number;
  onJumpToIndex: (index: number) => void;
}>(({ rows, activeRowId, viewportStartRatio, viewportHeightRatio, onJumpToIndex }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(14, Math.round(rect.width));
    const height = Math.max(120, Math.round(rect.height));
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const total = rows.length;
    if (total === 0) return;

    // Draw diff bands directly onto pixel buckets
    for (let i = 0; i < total; i++) {
      const status = rows[i].status;
      if (status === 'equal') continue;
      const y = (i / total) * height;
      const bandH = Math.max(2, height / total);
      if (status === 'unimportant') ctx.fillStyle = '#3b82f6';
      else if (status === 'left-only' || status === 'right-only') ctx.fillStyle = '#8b5cf6';
      else ctx.fillStyle = '#ef4444';
      ctx.fillRect(1, Math.floor(y), width - 2, Math.ceil(bandH));
    }

    // Viewport lens highlight
    const vpY = Math.max(0, Math.min(height - 10, viewportStartRatio * height));
    const vpH = Math.max(10, Math.min(height - vpY, viewportHeightRatio * height));
    ctx.fillStyle = 'rgba(59, 130, 246, 0.18)';
    ctx.fillRect(0, vpY, width, vpH);
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, vpY + 0.5, width - 1, Math.max(2, vpH - 1));

    // Active row hairline
    const activeIdx = rows.findIndex((r) => r.id === activeRowId);
    if (activeIdx >= 0) {
      const ay = Math.round((activeIdx / total) * height);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, ay, width, 2);
    }
  }, [rows, activeRowId, viewportStartRatio, viewportHeightRatio]);

  const handlePointer = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || rows.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    const idx = Math.min(rows.length - 1, Math.floor(ratio * rows.length));
    onJumpToIndex(idx);
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handlePointer}
      onMouseMove={(e) => {
        if (e.buttons === 1) handlePointer(e);
      }}
      title="Diff overview minimap — click or drag to jump"
      className="h-full w-4 shrink-0 cursor-pointer border-r border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-900"
    />
  );
});

interface VirtualizedTextRowProps {
  row: TextDiffRow;
  isActive: boolean;
  isFirstInHunk: boolean;
  wordWrap: boolean;
  showWhitespace: boolean;
  leftEolMarker: string;
  rightEolMarker: string;
  language: CodeLanguage;
  findPattern: RegExp | null;
  highlightLeft: boolean;
  highlightRight: boolean;
  isFocusedMatchLeft: boolean;
  isFocusedMatchRight: boolean;
  editingSide: 'left' | 'right' | null;
  editingValue: string;
  onSelect: (id: number) => void;
  onCopyHunk: (hunkId: number, dir: 'to-right' | 'to-left') => void;
  onCopyLine: (row: TextDiffRow, dir: 'to-right' | 'to-left') => void;
  onStartInlineEdit: (row: TextDiffRow, side: 'left' | 'right') => void;
  onChangeInlineEdit: (value: string) => void;
  onCommitInlineEdit: () => void;
  onCancelInlineEdit: () => void;
}

const VirtualizedTextRow = React.memo<VirtualizedTextRowProps>(
  ({
    row,
    isActive,
    isFirstInHunk,
    wordWrap,
    showWhitespace,
    leftEolMarker,
    rightEolMarker,
    language,
    findPattern,
    highlightLeft,
    highlightRight,
    isFocusedMatchLeft,
    isFocusedMatchRight,
    editingSide,
    editingValue,
    onSelect,
    onCopyHunk,
    onCopyLine,
    onStartInlineEdit,
    onChangeInlineEdit,
    onCommitInlineEdit,
    onCancelInlineEdit,
  }) => {
    const charDiff = useMemo(
      () => (row.status === 'modified' ? diffLineCharacters(row.leftText, row.rightText) : null),
      [row.status, row.leftText, row.rightText]
    );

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
        onClick={() => onSelect(row.id)}
        className={`group cursor-pointer ${wordWrap ? '' : 'h-[22px]'} ${
          isActive ? 'ring-1 ring-inset ring-blue-500/60' : ''
        }`}
      >
        {/* Left Line No */}
        <td className="w-11 align-top select-none border-r border-slate-200 bg-slate-50 px-2 text-right text-[11px] leading-[22px] text-slate-400 dark:border-slate-800 dark:bg-slate-900 tabular-nums">
          {row.leftLineNo ?? ''}
        </td>

        {/* Left Text (Double-click for inline single-line edit) */}
        <td
          onDoubleClick={(e) => {
            e.stopPropagation();
            onStartInlineEdit(row, 'left');
          }}
          title={editingSide === 'left' ? undefined : 'Double-click to edit this line inline'}
          className={`align-top px-2.5 leading-[22px] ${
            wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-hidden text-ellipsis'
          } ${leftBg} text-slate-800 dark:text-slate-200`}
        >
          {editingSide === 'left' ? (
            <input
              type="text"
              autoFocus
              value={editingValue}
              onChange={(e) => onChangeInlineEdit(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onBlur={onCommitInlineEdit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onCommitInlineEdit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  onCancelInlineEdit();
                }
              }}
              aria-label="Edit left line"
              className="h-[20px] w-full rounded-xs bg-white px-1 font-mono text-xs leading-[20px] text-slate-900 ring-2 ring-blue-500 outline-none dark:bg-slate-900 dark:text-slate-100"
            />
          ) : highlightLeft && findPattern ? (
            renderWithSearchHighlights(
              row.leftText,
              findPattern,
              language,
              isFocusedMatchLeft,
              showWhitespace
            )
          ) : charDiff ? (
            charDiff.leftSegments.map((seg, i) => (
              <span
                key={i}
                className={
                  seg.type === 'removed'
                    ? 'rounded-xs bg-red-200/90 text-red-950 dark:bg-red-800/70 dark:text-red-50'
                    : ''
                }
              >
                {seg.type === 'removed'
                  ? renderVisibleWhitespaceText(seg.text, showWhitespace)
                  : renderSyntaxLine(seg.text, language, showWhitespace)}
              </span>
            ))
          ) : (
            renderSyntaxLine(row.leftText, language, showWhitespace)
          )}
          {showWhitespace && editingSide !== 'left' && row.leftLineNo !== null && (
            <span className="ml-0.5 select-none text-[10px] text-slate-400/70 dark:text-slate-500/70">
              {leftEolMarker}
            </span>
          )}
        </td>

        {/* Center Gutter: Copy Whole Hunk (») + Copy Single Line (›) */}
        <td className="w-[76px] align-top select-none border-x border-slate-200 bg-slate-50 px-0.5 text-center leading-[22px] dark:border-slate-800 dark:bg-slate-900">
          {row.status !== 'equal' && (
            <div className="flex h-[22px] items-center justify-center gap-0.5">
              {isFirstInHunk && row.hunkId !== null && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCopyHunk(row.hunkId!, 'to-right');
                  }}
                  title="Copy whole block Left → Right (Ctrl+R)"
                  aria-label="Copy whole block to right"
                  className="rounded p-0.5 text-blue-600 hover:bg-blue-100 hover:text-blue-800 dark:text-blue-400 dark:hover:bg-blue-900/60 dark:hover:text-blue-200"
                >
                  <ChevronsRight className="h-3 w-3" />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCopyLine(row, 'to-right');
                }}
                title="Copy single line Left → Right"
                aria-label="Copy single line to right"
                className={`rounded p-0.5 text-slate-500 transition-opacity hover:bg-emerald-100 hover:text-emerald-700 dark:text-slate-400 dark:hover:bg-emerald-900/60 dark:hover:text-emerald-300 ${
                  isActive || isFirstInHunk ? 'opacity-90' : 'opacity-45 group-hover:opacity-100'
                }`}
              >
                <ChevronRight className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCopyLine(row, 'to-left');
                }}
                title="Copy single line Right → Left"
                aria-label="Copy single line to left"
                className={`rounded p-0.5 text-slate-500 transition-opacity hover:bg-emerald-100 hover:text-emerald-700 dark:text-slate-400 dark:hover:bg-emerald-900/60 dark:hover:text-emerald-300 ${
                  isActive || isFirstInHunk ? 'opacity-90' : 'opacity-45 group-hover:opacity-100'
                }`}
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              {isFirstInHunk && row.hunkId !== null && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCopyHunk(row.hunkId!, 'to-left');
                  }}
                  title="Copy whole block Right → Left (Ctrl+L)"
                  aria-label="Copy whole block to left"
                  className="rounded p-0.5 text-blue-600 hover:bg-blue-100 hover:text-blue-800 dark:text-blue-400 dark:hover:bg-blue-900/60 dark:hover:text-blue-200"
                >
                  <ChevronsLeft className="h-3 w-3" />
                </button>
              )}
            </div>
          )}
        </td>

        {/* Right Line No */}
        <td className="w-11 align-top select-none border-r border-slate-200 bg-slate-50 px-2 text-right text-[11px] leading-[22px] text-slate-400 dark:border-slate-800 dark:bg-slate-900 tabular-nums">
          {row.rightLineNo ?? ''}
        </td>

        {/* Right Text (Double-click for inline single-line edit) */}
        <td
          onDoubleClick={(e) => {
            e.stopPropagation();
            onStartInlineEdit(row, 'right');
          }}
          title={editingSide === 'right' ? undefined : 'Double-click to edit this line inline'}
          className={`align-top px-2.5 leading-[22px] ${
            wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-hidden text-ellipsis'
          } ${rightBg} text-slate-800 dark:text-slate-200`}
        >
          {editingSide === 'right' ? (
            <input
              type="text"
              autoFocus
              value={editingValue}
              onChange={(e) => onChangeInlineEdit(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onBlur={onCommitInlineEdit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onCommitInlineEdit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  onCancelInlineEdit();
                }
              }}
              aria-label="Edit right line"
              className="h-[20px] w-full rounded-xs bg-white px-1 font-mono text-xs leading-[20px] text-slate-900 ring-2 ring-blue-500 outline-none dark:bg-slate-900 dark:text-slate-100"
            />
          ) : highlightRight && findPattern ? (
            renderWithSearchHighlights(
              row.rightText,
              findPattern,
              language,
              isFocusedMatchRight,
              showWhitespace
            )
          ) : charDiff ? (
            charDiff.rightSegments.map((seg, i) => (
              <span
                key={i}
                className={
                  seg.type === 'added'
                    ? 'rounded-xs bg-emerald-200/90 text-emerald-950 dark:bg-emerald-800/70 dark:text-emerald-50'
                    : ''
                }
              >
                {seg.type === 'added'
                  ? renderVisibleWhitespaceText(seg.text, showWhitespace)
                  : renderSyntaxLine(seg.text, language, showWhitespace)}
              </span>
            ))
          ) : (
            renderSyntaxLine(row.rightText, language, showWhitespace)
          )}
          {showWhitespace && editingSide !== 'right' && row.rightLineNo !== null && (
            <span className="ml-0.5 select-none text-[10px] text-slate-400/70 dark:text-slate-500/70">
              {rightEolMarker}
            </span>
          )}
        </td>
      </tr>
    );
  }
);

export const TextCompareView: React.FC<TextCompareViewProps> = ({
  initialLeftText,
  initialRightText,
  initialLeftName,
  initialRightName,
  initialLeftNativePath,
  initialRightNativePath,
  initialLeftFileHandle,
  initialRightFileHandle,
  onPathsChange,
}) => {
  const startLeftText = initialLeftText ?? SAMPLE_TEXT_LEFT;
  const startRightText = initialRightText ?? SAMPLE_TEXT_RIGHT;

  const [leftName, setLeftName] = useState(initialLeftName ?? 'release-v2.3/src/sync_engine.rs');
  const [rightName, setRightName] = useState(initialRightName ?? 'release-v2.4/src/sync_engine.rs');
  const [leftText, setLeftText] = useState(startLeftText);
  const [rightText, setRightText] = useState(startRightText);
  const [leftSavedText, setLeftSavedText] = useState(startLeftText);
  const [rightSavedText, setRightSavedText] = useState(startRightText);
  const [leftNativePath, setLeftNativePath] = useState<string | undefined>(initialLeftNativePath);
  const [rightNativePath, setRightNativePath] = useState<string | undefined>(initialRightNativePath);
  const [leftFileHandle, setLeftFileHandle] = useState<BrowserWritableFileHandle | undefined>(
    initialLeftFileHandle
  );
  const [rightFileHandle, setRightFileHandle] = useState<BrowserWritableFileHandle | undefined>(
    initialRightFileHandle
  );
  const [savingSide, setSavingSide] = useState<'left' | 'right' | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const [language, setLanguage] = useState<CodeLanguage>(() =>
    detectLanguageFromFilename(initialLeftName ?? initialRightName ?? 'sync_engine.rs')
  );
  const [preserveIndentation, setPreserveIndentation] = useState<boolean>(() => {
    const lang = detectLanguageFromFilename(initialLeftName ?? initialRightName ?? 'sync_engine.rs');
    return LANGUAGE_PROFILES[lang].indentSensitive;
  });
  const [wordWrap, setWordWrap] = useState<boolean>(false);
  const [showWhitespace, setShowWhitespace] = useState<boolean>(false);
  const [formatMenuOpen, setFormatMenuOpen] = useState<boolean>(false);
  const [sortFormattedKeys, setSortFormattedKeys] = useState<boolean>(false);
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
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(540);

  // Undo / Redo history stack
  const [undoStack, setUndoStack] = useState<Array<{ leftText: string; rightText: string }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ leftText: string; rightText: string }>>([]);

  // Inline single-line editing state inside the diff grid
  const [editingCell, setEditingCell] = useState<{
    rowId: number;
    side: 'left' | 'right';
    value: string;
  } | null>(null);

  // Find & Replace bar state
  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findRegex, setFindRegex] = useState(false);
  const [findScope, setFindScope] = useState<'both' | 'left' | 'right'>('both');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  // Auto-reload watcher + draggable split pane layout
  const [autoReload, setAutoReload] = useState(false);
  const [externalChanged, setExternalChanged] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const [splitPercent, setSplitPercent] = useState(50);
  const [detailsHeight, setDetailsHeight] = useState(96);

  const formatMenuRef = useRef<HTMLDivElement>(null);
  const leftFileInputRef = useRef<HTMLInputElement>(null);
  const rightFileInputRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const splitHostRef = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const pendingScrollTopRef = useRef(0);
  const lastTextareaSnapshotAtRef = useRef(0);
  const leftFpRef = useRef<string | null>(null);
  const rightFpRef = useRef<string | null>(null);
  const didAutoHydratePathsRef = useRef(false);

  const leftDirty = leftText !== leftSavedText;
  const rightDirty = rightText !== rightSavedText;
  const leftEol: LineEndingKind = useMemo(() => detectLineEnding(leftText), [leftText]);
  const rightEol: LineEndingKind = useMemo(() => detectLineEnding(rightText), [rightText]);
  const eolMismatch = leftEol !== 'Empty' && rightEol !== 'Empty' && leftEol !== rightEol;
  const leftEolMarker = leftEol === 'CRLF' ? 'CRLF↵' : '↵';
  const rightEolMarker = rightEol === 'CRLF' ? 'CRLF↵' : '↵';
  const detectedFormat = useMemo(
    () =>
      detectStructuredFormat(leftName, leftText) ??
      detectStructuredFormat(rightName, rightText),
    [leftName, leftText, rightName, rightText]
  );

  const flashSaveFeedback = useCallback((msg: string) => {
    setSaveFeedback(msg);
    setTimeout(() => setSaveFeedback((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  useEffect(() => {
    if (!formatMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (formatMenuRef.current && !formatMenuRef.current.contains(e.target as Node)) {
        setFormatMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [formatMenuOpen]);

  useEffect(() => {
    onPathsChange?.(leftNativePath, rightNativePath, leftName, rightName);
  }, [leftNativePath, rightNativePath, leftName, rightName, onPathsChange]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const update = () => setViewportHeight(el.clientHeight || 540);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [editMode]);

  const handleGridScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    pendingScrollTopRef.current = e.currentTarget.scrollTop;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      setScrollTop(pendingScrollTopRef.current);
    });
  }, []);

  const handleLanguageChange = (nextLang: CodeLanguage) => {
    setLanguage(nextLang);
    setPreserveIndentation(LANGUAGE_PROFILES[nextLang].indentSensitive);
  };

  // Off-main-thread Web Worker diff calculation
  const {
    allRows,
    diffRowIds,
    importantCount,
    unimportantCount,
    isComputing: isDiffComputing,
  } = useTextDiffWorker({
    leftText,
    rightText,
    rules,
    algorithm,
    language,
    preserveIndentation,
  });

  const visibleRows = useMemo(() => {
    if (displayMode === 'all') return allRows;
    if (displayMode === 'diffs') return allRows.filter((r) => r.status !== 'equal');
    const keep = new Set<number>();
    for (let idx = 0; idx < allRows.length; idx++) {
      if (allRows[idx].status !== 'equal') {
        const start = Math.max(0, idx - 2);
        const end = Math.min(allRows.length - 1, idx + 2);
        for (let k = start; k <= end; k++) keep.add(k);
      }
    }
    return allRows.filter((_, idx) => keep.has(idx));
  }, [allRows, displayMode]);

  // Precompute first row ID per hunk + O(1) index lookup for instant virtualized scrolling
  const { firstRowInHunkIds, visibleIndexById, rowById } = useMemo(() => {
    const seen = new Set<number>();
    const firsts = new Set<number>();
    const visIdxMap = new Map<number, number>();
    for (let i = 0; i < visibleRows.length; i++) {
      const r = visibleRows[i];
      visIdxMap.set(r.id, i);
      if (r.hunkId !== null && !seen.has(r.hunkId)) {
        seen.add(r.hunkId);
        firsts.add(r.id);
      }
    }
    const allMap = new Map<number, TextDiffRow>();
    for (let i = 0; i < allRows.length; i++) {
      allMap.set(allRows[i].id, allRows[i]);
    }
    return { firstRowInHunkIds: firsts, visibleIndexById: visIdxMap, rowById: allMap };
  }, [allRows, visibleRows]);

  const activeRow: TextDiffRow | undefined = rowById.get(activeRowId) ?? allRows[0];

  const activeCharDiff = useMemo(() => {
    if (!activeRow) return null;
    return diffLineCharacters(activeRow.leftText, activeRow.rightText);
  }, [activeRow]);

  const jumpToVisibleIndex = useCallback(
    (visibleIdx: number) => {
      if (visibleRows.length === 0) return;
      const clamped = Math.max(0, Math.min(visibleRows.length - 1, visibleIdx));
      const row = visibleRows[clamped];
      setActiveRowId(row.id);
      if (scrollContainerRef.current) {
        const targetY = Math.max(0, clamped * TEXT_ROW_HEIGHT - viewportHeight / 3);
        scrollContainerRef.current.scrollTop = targetY;
        setScrollTop(targetY);
      }
    },
    [visibleRows, viewportHeight]
  );

  const jumpToRow = useCallback(
    (id: number) => {
      setActiveRowId(id);
      const idx = visibleIndexById.get(id);
      if (idx !== undefined && scrollContainerRef.current) {
        const targetY = Math.max(0, idx * TEXT_ROW_HEIGHT - viewportHeight / 3);
        scrollContainerRef.current.scrollTop = targetY;
        setScrollTop(targetY);
      }
    },
    [visibleIndexById, viewportHeight]
  );

  const jumpDiff = useCallback(
    (dir: 1 | -1) => {
      if (diffRowIds.length === 0) return;
      if (dir === 1) {
        const next = diffRowIds.find((id) => id > activeRowId) ?? diffRowIds[0];
        jumpToRow(next);
      } else {
        let prev = diffRowIds[diffRowIds.length - 1];
        for (let i = diffRowIds.length - 1; i >= 0; i--) {
          if (diffRowIds[i] < activeRowId) {
            prev = diffRowIds[i];
            break;
          }
        }
        jumpToRow(prev);
      }
    },
    [diffRowIds, activeRowId, jumpToRow]
  );

  // Undo / Redo helpers
  const commitTextChange = useCallback(
    (nextLeft: string, nextRight: string) => {
      if (nextLeft === leftText && nextRight === rightText) return;
      setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), { leftText, rightText }]);
      setRedoStack([]);
      setLeftText(nextLeft);
      setRightText(nextRight);
    },
    [leftText, rightText]
  );

  const handleToggleLineEndings = useCallback(
    (side: 'left' | 'right') => {
      const currentKind = side === 'left' ? leftEol : rightEol;
      const target: 'LF' | 'CRLF' = currentKind === 'CRLF' ? 'LF' : 'CRLF';
      if (side === 'left') {
        const next = convertLineEndings(leftText, target);
        commitTextChange(next, rightText);
        flashSaveFeedback(`Converted Left line endings to ${target} (Ctrl+Z to undo)`);
      } else {
        const next = convertLineEndings(rightText, target);
        commitTextChange(leftText, next);
        flashSaveFeedback(`Converted Right line endings to ${target} (Ctrl+Z to undo)`);
      }
    },
    [leftEol, rightEol, leftText, rightText, commitTextChange, flashSaveFeedback]
  );

  const handleFormatStructured = useCallback(
    (kindOrAuto: StructuredFormatKind | 'auto', targetSide: 'both' | 'left' | 'right') => {
      const resolvedKind = kindOrAuto === 'auto' ? detectedFormat : kindOrAuto;
      if (!resolvedKind) {
        flashSaveFeedback('Could not auto-detect JSON, XML, or YAML — pick a format explicitly');
        return;
      }

      let nextLeft = leftText;
      let nextRight = rightText;
      const errors: string[] = [];

      if (targetSide !== 'right' && leftText.trim()) {
        const resL = formatStructuredText(leftText, resolvedKind, sortFormattedKeys);
        if (resL.ok) nextLeft = resL.formatted;
        else errors.push(`Left: ${resL.error}`);
      }

      if (targetSide !== 'left' && rightText.trim()) {
        const resR = formatStructuredText(rightText, resolvedKind, sortFormattedKeys);
        if (resR.ok) nextRight = resR.formatted;
        else errors.push(`Right: ${resR.error}`);
      }

      if (errors.length > 0 && nextLeft === leftText && nextRight === rightText) {
        flashSaveFeedback(`Format failed — ${errors[0]}`);
        return;
      }

      commitTextChange(nextLeft, nextRight);
      if (language === 'plain') {
        handleLanguageChange(resolvedKind === 'xml' ? 'html' : resolvedKind);
      }
      setFormatMenuOpen(false);
      const label = resolvedKind.toUpperCase();
      if (errors.length > 0) {
        flashSaveFeedback(`Formatted ${label} with warning (${errors[0]})`);
      } else {
        flashSaveFeedback(
          `Formatted ${targetSide === 'both' ? 'both sides' : targetSide} as ${label}${
            sortFormattedKeys && resolvedKind !== 'xml' ? ' (sorted keys)' : ''
          } — Ctrl+Z to undo`
        );
      }
    },
    [
      detectedFormat,
      leftText,
      rightText,
      sortFormattedKeys,
      language,
      commitTextChange,
      flashSaveFeedback,
    ]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prevSnap = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), { leftText, rightText }]);
    setLeftText(prevSnap.leftText);
    setRightText(prevSnap.rightText);
    setEditingCell(null);
  }, [undoStack, leftText, rightText]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const nextSnap = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), { leftText, rightText }]);
    setLeftText(nextSnap.leftText);
    setRightText(nextSnap.rightText);
    setEditingCell(null);
  }, [redoStack, leftText, rightText]);

  const handleTextareaChange = useCallback(
    (side: 'left' | 'right', value: string) => {
      const now = Date.now();
      if (now - lastTextareaSnapshotAtRef.current > 800) {
        setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), { leftText, rightText }]);
        setRedoStack([]);
        lastTextareaSnapshotAtRef.current = now;
      }
      if (side === 'left') setLeftText(value);
      else setRightText(value);
    },
    [leftText, rightText]
  );

  // Find & Replace compiled pattern and match locations across visibleRows
  const { findPattern, findRegexError } = useMemo(() => {
    if (!findQuery) return { findPattern: null as RegExp | null, findRegexError: null as string | null };
    try {
      const src = findRegex ? findQuery : escapeRegexLiteral(findQuery);
      const flags = findCaseSensitive ? 'g' : 'gi';
      return { findPattern: new RegExp(src, flags), findRegexError: null };
    } catch (err) {
      return {
        findPattern: null,
        findRegexError: err instanceof Error ? err.message : 'Invalid regular expression',
      };
    }
  }, [findQuery, findRegex, findCaseSensitive]);

  const findMatches = useMemo(() => {
    if (!findPattern) return [] as Array<{ rowId: number; visibleIdx: number; side: 'left' | 'right' }>;
    const list: Array<{ rowId: number; visibleIdx: number; side: 'left' | 'right' }> = [];
    const testRx = new RegExp(findPattern.source, findCaseSensitive ? '' : 'i');
    for (let i = 0; i < visibleRows.length; i++) {
      const r = visibleRows[i];
      if (findScope !== 'right' && r.leftLineNo !== null && testRx.test(r.leftText)) {
        list.push({ rowId: r.id, visibleIdx: i, side: 'left' });
      }
      if (findScope !== 'left' && r.rightLineNo !== null && testRx.test(r.rightText)) {
        list.push({ rowId: r.id, visibleIdx: i, side: 'right' });
      }
    }
    return list;
  }, [visibleRows, findPattern, findScope, findCaseSensitive]);

  const { matchedLeftRowIds, matchedRightRowIds } = useMemo(() => {
    const lSet = new Set<number>();
    const rSet = new Set<number>();
    for (let i = 0; i < findMatches.length; i++) {
      const m = findMatches[i];
      if (m.side === 'left') lSet.add(m.rowId);
      else rSet.add(m.rowId);
    }
    return { matchedLeftRowIds: lSet, matchedRightRowIds: rSet };
  }, [findMatches]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [findQuery, findRegex, findCaseSensitive, findScope]);

  const focusedMatch = findMatches.length > 0 ? findMatches[activeMatchIdx % findMatches.length] : null;

  const jumpFindMatch = useCallback(
    (dir: 1 | -1) => {
      if (findMatches.length === 0) return;
      const nextIdx = (activeMatchIdx + dir + findMatches.length) % findMatches.length;
      setActiveMatchIdx(nextIdx);
      const target = findMatches[nextIdx];
      jumpToVisibleIndex(target.visibleIdx);
    },
    [findMatches, activeMatchIdx, jumpToVisibleIndex]
  );

  const handleReplaceCurrent = useCallback(() => {
    if (!findPattern || !focusedMatch) return;
    const singleRx = new RegExp(findPattern.source, findCaseSensitive ? '' : 'i');
    const newLeft: string[] = [];
    const newRight: string[] = [];
    let replaced = false;

    for (let i = 0; i < allRows.length; i++) {
      const r = allRows[i];
      if (r.id === focusedMatch.rowId) {
        if (focusedMatch.side === 'left' && r.leftLineNo !== null) {
          const updated = r.leftText.replace(singleRx, replaceQuery);
          if (updated !== r.leftText) replaced = true;
          newLeft.push(updated);
          if (r.rightLineNo !== null) newRight.push(r.rightText);
        } else if (focusedMatch.side === 'right' && r.rightLineNo !== null) {
          if (r.leftLineNo !== null) newLeft.push(r.leftText);
          const updated = r.rightText.replace(singleRx, replaceQuery);
          if (updated !== r.rightText) replaced = true;
          newRight.push(updated);
        } else {
          if (r.leftLineNo !== null) newLeft.push(r.leftText);
          if (r.rightLineNo !== null) newRight.push(r.rightText);
        }
      } else {
        if (r.leftLineNo !== null) newLeft.push(r.leftText);
        if (r.rightLineNo !== null) newRight.push(r.rightText);
      }
    }

    if (replaced) {
      commitTextChange(newLeft.join('\n'), newRight.join('\n'));
      flashSaveFeedback(`Replaced 1 match on ${focusedMatch.side}`);
    }
  }, [findPattern, focusedMatch, findCaseSensitive, allRows, replaceQuery, commitTextChange, flashSaveFeedback]);

  const handleReplaceAll = useCallback(() => {
    if (!findPattern) return;
    const globalRx = new RegExp(findPattern.source, findCaseSensitive ? 'g' : 'gi');
    let count = 0;
    const countAndReplace = (src: string) =>
      src.replace(globalRx, (...args) => {
        count++;
        if (findRegex) {
          // Support $1, $2 capture groups in regex mode via single-match replace
          const matched = String(args[0]);
          return matched.replace(new RegExp(findPattern.source, findCaseSensitive ? '' : 'i'), replaceQuery);
        }
        return replaceQuery;
      });

    const nextLeft = findScope !== 'right' ? countAndReplace(leftText) : leftText;
    const nextRight = findScope !== 'left' ? countAndReplace(rightText) : rightText;

    if (count > 0) {
      commitTextChange(nextLeft, nextRight);
      flashSaveFeedback(`Replaced ${count.toLocaleString()} ${count === 1 ? 'match' : 'matches'}`);
    } else {
      flashSaveFeedback('No matches to replace');
    }
  }, [findPattern, findCaseSensitive, findRegex, findScope, leftText, rightText, replaceQuery, commitTextChange, flashSaveFeedback]);

  const copyHunk = useCallback(
    (hunkId: number, direction: 'to-right' | 'to-left') => {
      const newLeft: string[] = [];
      const newRight: string[] = [];

      for (let i = 0; i < allRows.length; i++) {
        const row = allRows[i];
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

      commitTextChange(newLeft.join('\n'), newRight.join('\n'));
    },
    [allRows, commitTextChange]
  );

  const copySingleLine = useCallback(
    (targetRow: TextDiffRow, direction: 'to-right' | 'to-left') => {
      const newLeft: string[] = [];
      const newRight: string[] = [];

      for (let i = 0; i < allRows.length; i++) {
        const r = allRows[i];
        if (r.id === targetRow.id) {
          if (direction === 'to-right') {
            if (r.leftLineNo !== null) {
              newLeft.push(r.leftText);
              newRight.push(r.leftText);
            }
          } else {
            if (r.rightLineNo !== null) {
              newLeft.push(r.rightText);
              newRight.push(r.rightText);
            }
          }
        } else {
          if (r.leftLineNo !== null) newLeft.push(r.leftText);
          if (r.rightLineNo !== null) newRight.push(r.rightText);
        }
      }

      commitTextChange(newLeft.join('\n'), newRight.join('\n'));
    },
    [allRows, commitTextChange]
  );

  const handleStartInlineEdit = useCallback((row: TextDiffRow, side: 'left' | 'right') => {
    setActiveRowId(row.id);
    setEditingCell({
      rowId: row.id,
      side,
      value: side === 'left' ? row.leftText : row.rightText,
    });
  }, []);

  const handleChangeInlineEdit = useCallback((value: string) => {
    setEditingCell((prev) => (prev ? { ...prev, value } : null));
  }, []);

  const handleCommitInlineEdit = useCallback(() => {
    if (!editingCell) return;
    const { rowId, side, value } = editingCell;
    const newLeft: string[] = [];
    const newRight: string[] = [];

    for (let i = 0; i < allRows.length; i++) {
      const r = allRows[i];
      if (r.id === rowId) {
        if (side === 'left') {
          if (r.leftLineNo !== null || value.length > 0) {
            newLeft.push(value);
          }
          if (r.rightLineNo !== null) newRight.push(r.rightText);
        } else {
          if (r.leftLineNo !== null) newLeft.push(r.leftText);
          if (r.rightLineNo !== null || value.length > 0) {
            newRight.push(value);
          }
        }
      } else {
        if (r.leftLineNo !== null) newLeft.push(r.leftText);
        if (r.rightLineNo !== null) newRight.push(r.rightText);
      }
    }

    setEditingCell(null);
    commitTextChange(newLeft.join('\n'), newRight.join('\n'));
  }, [editingCell, allRows, commitTextChange]);

  const handleCancelInlineEdit = useCallback(() => {
    setEditingCell(null);
  }, []);

  const handleSelectRow = useCallback((id: number) => {
    setActiveRowId(id);
  }, []);

  const handleOpenFile = async (side: 'left' | 'right') => {
    if (isTauriDesktop()) {
      const currentPath = side === 'left' ? leftNativePath : rightNativePath;
      const picked = await pickNativeFile(
        `Open ${side === 'left' ? 'Left' : 'Right'} File`,
        currentPath
      );
      if (!picked) return;
      try {
        const bytes = await readNativeFileBytes(picked, 25 * 1024 * 1024);
        const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        const fileName = picked.split(/[\\/]/).pop() || picked;
        const detected = detectLanguageFromFilename(fileName);
        if (detected !== 'plain') handleLanguageChange(detected);
        if (side === 'left') {
          setLeftName(picked);
          setLeftNativePath(picked);
          setLeftFileHandle(undefined);
          setLeftText(text);
          setLeftSavedText(text);
        } else {
          setRightName(picked);
          setRightNativePath(picked);
          setRightFileHandle(undefined);
          setRightText(text);
          setRightSavedText(text);
        }
      } catch (err) {
        flashSaveFeedback(`Could not read file: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    // Chromium File System Access API (preserves writable handle for direct Save back to disk)
    const picked = await pickBrowserFileWithHandle();
    if (picked === 'fallback') {
      if (side === 'left') leftFileInputRef.current?.click();
      else rightFileInputRef.current?.click();
      return;
    }
    if (!picked) return;
    const detected = detectLanguageFromFilename(picked.name);
    if (detected !== 'plain') handleLanguageChange(detected);
    if (side === 'left') {
      setLeftName(picked.name);
      setLeftNativePath(undefined);
      setLeftFileHandle(picked.handle);
      setLeftText(picked.text);
      setLeftSavedText(picked.text);
    } else {
      setRightName(picked.name);
      setRightNativePath(undefined);
      setRightFileHandle(picked.handle);
      setRightText(picked.text);
      setRightSavedText(picked.text);
    }
  };

  const handleLoadFileInput = async (
    side: 'left' | 'right',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const detected = detectLanguageFromFilename(file.name);
    if (detected !== 'plain') {
      handleLanguageChange(detected);
    }
    if (side === 'left') {
      setLeftName(file.name);
      setLeftNativePath(undefined);
      setLeftFileHandle(undefined);
      setLeftText(text);
      setLeftSavedText(text);
    } else {
      setRightName(file.name);
      setRightNativePath(undefined);
      setRightFileHandle(undefined);
      setRightText(text);
      setRightSavedText(text);
    }
    e.target.value = '';
  };

  const handleSaveSide = useCallback(
    async (side: 'left' | 'right') => {
      const content = side === 'left' ? leftText : rightText;
      const name = side === 'left' ? leftName : rightName;
      const nativePath = side === 'left' ? leftNativePath : rightNativePath;
      const handle = side === 'left' ? leftFileHandle : rightFileHandle;
      const shortName = name.split(/[\\/]/).pop() || `${side}.txt`;

      setSavingSide(side);
      try {
        // 1. Tauri Windows Desktop: write directly back to real disk path
        if (isTauriDesktop() && nativePath) {
          await writeNativeFileText(nativePath, content);
          if (side === 'left') setLeftSavedText(content);
          else setRightSavedText(content);
          flashSaveFeedback(`Saved ${shortName} to disk`);
          return;
        }

        // 2. Standalone Chromium: write directly via FileSystemFileHandle
        if (handle && handle.createWritable) {
          await saveTextToBrowserHandle(handle, content);
          if (side === 'left') setLeftSavedText(content);
          else setRightSavedText(content);
          flashSaveFeedback(`Saved ${shortName} to disk`);
          return;
        }

        // 3. Standalone Chromium without existing handle: try showSaveFilePicker
        const win = window as unknown as {
          showSaveFilePicker?: (opts?: { suggestedName?: string }) => Promise<BrowserWritableFileHandle>;
        };
        if (typeof win.showSaveFilePicker === 'function') {
          try {
            const newHandle = await win.showSaveFilePicker({ suggestedName: shortName });
            await saveTextToBrowserHandle(newHandle, content);
            if (side === 'left') {
              setLeftFileHandle(newHandle);
              setLeftName(newHandle.name);
              setLeftSavedText(content);
            } else {
              setRightFileHandle(newHandle);
              setRightName(newHandle.name);
              setRightSavedText(content);
            }
            flashSaveFeedback(`Saved ${newHandle.name} to disk`);
            return;
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') return;
          }
        }

        // 4. Universal browser fallback: download edited file
        downloadTextFile(shortName, content, 'text/plain;charset=utf-8');
        if (side === 'left') setLeftSavedText(content);
        else setRightSavedText(content);
        flashSaveFeedback(`Downloaded ${shortName}`);
      } catch (err) {
        flashSaveFeedback(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setSavingSide(null);
      }
    },
    [
      leftText,
      rightText,
      leftName,
      rightName,
      leftNativePath,
      rightNativePath,
      leftFileHandle,
      rightFileHandle,
      flashSaveFeedback,
    ]
  );

  const handleSaveDirtySides = useCallback(async () => {
    if (leftDirty) await handleSaveSide('left');
    if (rightDirty) await handleSaveSide('right');
    if (!leftDirty && !rightDirty) {
      flashSaveFeedback('No unsaved changes');
    }
  }, [leftDirty, rightDirty, handleSaveSide, flashSaveFeedback]);

  const reloadSideFromDisk = useCallback(
    async (side: 'left' | 'right', silent = false) => {
      const nativePath = side === 'left' ? leftNativePath : rightNativePath;
      const handle = side === 'left' ? leftFileHandle : rightFileHandle;
      try {
        if (isTauriDesktop() && nativePath) {
          const bytes = await readNativeFileBytes(nativePath, 25 * 1024 * 1024);
          const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          const fp = await getNativePathFingerprint(nativePath).catch(() => null);
          if (side === 'left') {
            leftFpRef.current = fp;
            setLeftText(text);
            setLeftSavedText(text);
            setExternalChanged((prev) => ({ ...prev, left: false }));
          } else {
            rightFpRef.current = fp;
            setRightText(text);
            setRightSavedText(text);
            setExternalChanged((prev) => ({ ...prev, right: false }));
          }
          if (!silent) flashSaveFeedback(`Reloaded ${side === 'left' ? 'Left' : 'Right'} from disk`);
          return;
        }
        if (handle && typeof handle.getFile === 'function') {
          const file = await handle.getFile();
          const text = await file.text();
          const fp = `b:${file.lastModified}:${file.size}`;
          if (side === 'left') {
            leftFpRef.current = fp;
            setLeftText(text);
            setLeftSavedText(text);
            setExternalChanged((prev) => ({ ...prev, left: false }));
          } else {
            rightFpRef.current = fp;
            setRightText(text);
            setRightSavedText(text);
            setExternalChanged((prev) => ({ ...prev, right: false }));
          }
          if (!silent) flashSaveFeedback(`Reloaded ${side === 'left' ? 'Left' : 'Right'} from disk`);
        }
      } catch (err) {
        if (!silent) {
          flashSaveFeedback(`Reload failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    },
    [leftNativePath, rightNativePath, leftFileHandle, rightFileHandle, flashSaveFeedback]
  );

  // Auto-load real native files on mount when tab was restored from startup workspace persistence
  useEffect(() => {
    if (didAutoHydratePathsRef.current) return;
    if (!isTauriDesktop()) return;
    if (initialLeftText !== undefined || initialRightText !== undefined) return;
    if (!initialLeftNativePath && !initialRightNativePath) return;
    didAutoHydratePathsRef.current = true;
    const hydrate = async () => {
      if (initialLeftNativePath) await reloadSideFromDisk('left', true);
      if (initialRightNativePath) await reloadSideFromDisk('right', true);
    };
    void hydrate();
  }, [initialLeftText, initialRightText, initialLeftNativePath, initialRightNativePath, reloadSideFromDisk]);

  // Auto-Reload disk/handle watcher (respects unsaved dirty edits)
  useEffect(() => {
    if (!autoReload) return;
    const canWatchLeft = Boolean((isTauriDesktop() && leftNativePath) || leftFileHandle);
    const canWatchRight = Boolean((isTauriDesktop() && rightNativePath) || rightFileHandle);
    if (!canWatchLeft && !canWatchRight) return;

    let checking = false;
    const readFp = async (side: 'left' | 'right'): Promise<string | null> => {
      const nativePath = side === 'left' ? leftNativePath : rightNativePath;
      const handle = side === 'left' ? leftFileHandle : rightFileHandle;
      if (isTauriDesktop() && nativePath) {
        return getNativePathFingerprint(nativePath).catch(() => null);
      }
      if (handle && typeof handle.getFile === 'function') {
        try {
          const f = await handle.getFile();
          return `b:${f.lastModified}:${f.size}`;
        } catch {
          return null;
        }
      }
      return null;
    };

    const checkChanges = async () => {
      if (checking || savingSide !== null) return;
      checking = true;
      try {
        if (canWatchLeft) {
          const fp = await readFp('left');
          if (fp && leftFpRef.current && fp !== leftFpRef.current) {
            leftFpRef.current = fp;
            if (!leftDirty) {
              await reloadSideFromDisk('left', true);
              flashSaveFeedback('Auto-reloaded Left file (changed on disk)');
            } else {
              setExternalChanged((prev) => ({ ...prev, left: true }));
            }
          } else if (fp && !leftFpRef.current) {
            leftFpRef.current = fp;
          }
        }
        if (canWatchRight) {
          const fp = await readFp('right');
          if (fp && rightFpRef.current && fp !== rightFpRef.current) {
            rightFpRef.current = fp;
            if (!rightDirty) {
              await reloadSideFromDisk('right', true);
              flashSaveFeedback('Auto-reloaded Right file (changed on disk)');
            } else {
              setExternalChanged((prev) => ({ ...prev, right: true }));
            }
          } else if (fp && !rightFpRef.current) {
            rightFpRef.current = fp;
          }
        }
      } finally {
        checking = false;
      }
    };

    void checkChanges();
    const timer = window.setInterval(() => {
      void checkChanges();
    }, 2500);
    const onFocus = () => {
      void checkChanges();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [
    autoReload,
    leftNativePath,
    rightNativePath,
    leftFileHandle,
    rightFileHandle,
    leftDirty,
    rightDirty,
    savingSide,
    reloadSideFromDisk,
    flashSaveFeedback,
  ]);

  const handleExportPatch = () => {
    const patch = generateUnifiedPatch(leftName, rightName, allRows);
    downloadTextFile('changes.patch', patch, 'text/x-diff;charset=utf-8');
  };

  const handleExportHtmlReport = () => {
    const html = generateTextHtmlReport(leftName, rightName, allRows);
    const base = (leftName.split(/[\\/]/).pop() || 'diff').replace(/\.[^.]+$/, '');
    downloadTextFile(`${base}-diff-report.html`, html, 'text/html;charset=utf-8');
    flashSaveFeedback('Exported side-by-side HTML diff report');
  };

  const handleStartVerticalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const host = splitHostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100;
      setSplitPercent(Math.max(25, Math.min(75, pct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleStartDetailsResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = detailsHeight;
    const onMove = (ev: MouseEvent) => {
      setDetailsHeight(Math.max(76, Math.min(320, startH + (startY - ev.clientY))));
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

  // Beyond Compare compatible keyboard shortcuts (Ctrl+S saves directly to disk even while editing!)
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
        void handleSaveDirtySides();
        return;
      }

      if (mod && key === 'f') {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        });
        return;
      }

      if (mod && key === 'h') {
        e.preventDefault();
        setFindOpen(true);
        setReplaceOpen(true);
        requestAnimationFrame(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        });
        return;
      }

      if (e.key === 'F3' && findOpen && findMatches.length > 0) {
        e.preventDefault();
        jumpFindMatch(e.shiftKey ? -1 : 1);
        return;
      }

      if (e.key === 'F4') {
        e.preventDefault();
        setEditingCell(null);
        setEditMode((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (editingCell) {
          e.preventDefault();
          setEditingCell(null);
          return;
        }
        if (findOpen) {
          e.preventDefault();
          setFindOpen(false);
          setReplaceOpen(false);
          return;
        }
        if (editMode) {
          e.preventDefault();
          setEditMode(false);
          return;
        }
      }
      if (e.key === 'F7') {
        e.preventDefault();
        jumpDiff(e.shiftKey ? -1 : 1);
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
      } else if (e.altKey && key === 'z') {
        e.preventDefault();
        setWordWrap((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Virtualized slice calculation
  const totalVisible = visibleRows.length;
  const useVirtualization = !wordWrap || totalVisible > 800;
  const startIdx = useVirtualization
    ? Math.max(0, Math.floor(scrollTop / TEXT_ROW_HEIGHT) - TEXT_OVERSCAN)
    : 0;
  const endIdx = useVirtualization
    ? Math.min(totalVisible, Math.ceil((scrollTop + viewportHeight) / TEXT_ROW_HEIGHT) + TEXT_OVERSCAN)
    : totalVisible;
  const topSpacer = startIdx * TEXT_ROW_HEIGHT;
  const bottomSpacer = Math.max(0, (totalVisible - endIdx) * TEXT_ROW_HEIGHT);
  const renderedRows = useVirtualization ? visibleRows.slice(startIdx, endIdx) : visibleRows;

  const totalScrollHeight = Math.max(1, totalVisible * TEXT_ROW_HEIGHT);
  const viewportStartRatio = Math.min(1, scrollTop / totalScrollHeight);
  const viewportHeightRatio = Math.min(1, viewportHeight / totalScrollHeight);

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input ref={leftFileInputRef} type="file" className="hidden" onChange={(e) => handleLoadFileInput('left', e)} />
      <input ref={rightFileInputRef} type="file" className="hidden" onChange={(e) => handleLoadFileInput('right', e)} />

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

          {/* Algorithm Selector */}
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
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
            aria-label="Redo"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setFindOpen((v) => {
                const next = !v;
                if (next) {
                  requestAnimationFrame(() => {
                    findInputRef.current?.focus();
                    findInputRef.current?.select();
                  });
                }
                return next;
              });
            }}
            title="Find & Replace (Ctrl+F / Ctrl+H)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap ${
              findOpen
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Find</span>
          </button>
          {/* Pre-diff Structured Formatter (JSON / XML / YAML) */}
          <div ref={formatMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setFormatMenuOpen((v) => !v)}
              title="Format JSON, XML, or YAML before diffing (Undoable with Ctrl+Z)"
              className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap ${
                formatMenuOpen
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              <Braces className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Format</span>
            </button>
            {formatMenuOpen && (
              <div className="absolute right-0 top-8 z-40 w-60 rounded-md border border-slate-200 bg-white p-2.5 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    Pre-Diff Formatter
                  </span>
                  {detectedFormat && (
                    <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                      {detectedFormat}
                    </span>
                  )}
                </div>
                <label className="mb-2.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={sortFormattedKeys}
                    onChange={(e) => setSortFormattedKeys(e.target.checked)}
                    className="h-3.5 w-3.5 accent-blue-600"
                  />
                  <span>Sort keys alphabetically (JSON / YAML)</span>
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleFormatStructured('auto', 'both')}
                    className="col-span-2 rounded bg-blue-600 px-2 py-1.5 text-center text-[11px] font-semibold text-white hover:bg-blue-700"
                  >
                    Auto-Format Both{detectedFormat ? ` (${detectedFormat.toUpperCase()})` : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFormatStructured('json', 'both')}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Format JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFormatStructured('xml', 'both')}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Format XML
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFormatStructured('yaml', 'both')}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Format YAML
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFormatStructured('auto', 'left')}
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Left Only
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFormatStructured('auto', 'right')}
                    className="col-span-2 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Format Right Only
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowWhitespace((v) => !v)}
            title="Show visible whitespace symbols (· spaces, → tabs, ↵ line endings)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap ${
              showWhitespace
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <Space className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Symbols</span>
          </button>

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
            onClick={() => {
              setEditingCell(null);
              setEditMode((v) => !v);
            }}
            title="Toggle Full-File Editor (F4) — or double-click any line in Diff mode"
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
            onClick={() => void handleSaveDirtySides()}
            disabled={(!leftDirty && !rightDirty) || savingSide !== null}
            title="Save all modified files back to disk (Ctrl+S)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              leftDirty || rightDirty
                ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                : 'border-slate-200 bg-white text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500'
            }`}
          >
            {savingSide ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save
          </button>
          <button
            type="button"
            onClick={() => setAutoReload((v) => !v)}
            disabled={!((isTauriDesktop() && (leftNativePath || rightNativePath)) || leftFileHandle || rightFileHandle)}
            title="Auto-reload files when modified on disk (preserves unsaved edits)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-40 ${
              autoReload
                ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <Radio className={`h-3.5 w-3.5 ${autoReload ? 'animate-pulse text-emerald-600 dark:text-emerald-400' : ''}`} />
            <span className="hidden 2xl:inline">Watch</span>
          </button>
          <button
            type="button"
            onClick={handleExportPatch}
            title="Export unified patch (.patch)"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Patch
          </button>
          <button
            type="button"
            onClick={handleExportHtmlReport}
            title="Export standalone side-by-side HTML diff report"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <FileOutput className="h-3.5 w-3.5" />
            HTML
          </button>
        </div>
      </div>

      {/* Find & Replace Bar (Ctrl+F / Ctrl+H) */}
      {findOpen && (
        <div className="flex flex-col gap-1 border-b border-slate-200 bg-amber-50/50 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setReplaceOpen((v) => !v)}
                title="Toggle Replace input (Ctrl+H)"
                aria-label="Toggle Replace"
                className={`flex h-6 w-6 items-center justify-center rounded border text-slate-600 dark:text-slate-300 ${
                  replaceOpen
                    ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-white hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800'
                }`}
              >
                <Replace className="h-3 w-3" />
              </button>
              <div className="relative flex min-w-[200px] max-w-sm flex-1 items-center">
                <Search className="pointer-events-none absolute left-2 h-3 w-3 text-slate-400" />
                <input
                  ref={findInputRef}
                  type="text"
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      jumpFindMatch(e.shiftKey ? -1 : 1);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setFindOpen(false);
                      setReplaceOpen(false);
                    }
                  }}
                  placeholder="Find in diff…"
                  aria-label="Find text"
                  className="h-6 w-full rounded border border-slate-300 bg-white pr-2 pl-6 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <button
                type="button"
                onClick={() => setFindCaseSensitive((v) => !v)}
                title="Match Case"
                className={`flex h-6 items-center justify-center rounded border px-1.5 font-mono text-[11px] font-semibold ${
                  findCaseSensitive
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                Aa
              </button>
              <button
                type="button"
                onClick={() => setFindRegex((v) => !v)}
                title="Use Regular Expression"
                className={`flex h-6 items-center justify-center rounded border px-1.5 text-[11px] ${
                  findRegex
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                <Regex className="h-3.5 w-3.5" />
              </button>
              <select
                aria-label="Search scope"
                value={findScope}
                onChange={(e) => setFindScope(e.target.value as 'both' | 'left' | 'right')}
                className="h-6 rounded border border-slate-300 bg-white px-1.5 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="both">Both Panes</option>
                <option value="left">Left Only</option>
                <option value="right">Right Only</option>
              </select>
              <span className="min-w-[68px] text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {findRegexError ? (
                  <span className="text-red-600 dark:text-red-400">Invalid regex</span>
                ) : findQuery ? (
                  findMatches.length > 0 ? (
                    `${(activeMatchIdx % findMatches.length) + 1} / ${findMatches.length}`
                  ) : (
                    '0 matches'
                  )
                ) : (
                  ''
                )}
              </span>
              <button
                type="button"
                disabled={findMatches.length === 0}
                onClick={() => jumpFindMatch(-1)}
                title="Previous match (Shift+Enter)"
                aria-label="Previous match"
                className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <ArrowUp className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={findMatches.length === 0}
                onClick={() => jumpFindMatch(1)}
                title="Next match (Enter)"
                aria-label="Next match"
                className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <ArrowDown className="h-3 w-3" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setFindOpen(false);
                setReplaceOpen(false);
              }}
              title="Close Find bar (Esc)"
              aria-label="Close Find bar"
              className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {replaceOpen && (
            <div className="flex flex-wrap items-center gap-1.5 pl-7">
              <input
                type="text"
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleReplaceCurrent();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setReplaceOpen(false);
                  }
                }}
                placeholder="Replace with…"
                aria-label="Replace text"
                className="h-6 min-w-[200px] max-w-sm flex-1 rounded border border-slate-300 bg-white px-2 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={!focusedMatch}
                onClick={handleReplaceCurrent}
                className="h-6 rounded border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Replace
              </button>
              <button
                type="button"
                disabled={findMatches.length === 0}
                onClick={handleReplaceAll}
                className="h-6 rounded border border-blue-600 bg-blue-600 px-2 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                Replace All ({findMatches.length})
              </button>
            </div>
          )}
        </div>
      )}

      {/* Non-destructive External Disk Change Notice (when dirty side changed on disk) */}
      {(externalChanged.left || externalChanged.right) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
          <div className="flex items-center gap-2">
            <RefreshCw className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>File changed on disk:</strong>{' '}
              {externalChanged.left && externalChanged.right
                ? 'Both Left and Right files have external changes.'
                : externalChanged.left
                  ? 'Left file has external changes (unsaved edits preserved).'
                  : 'Right file has external changes (unsaved edits preserved).'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {externalChanged.left && (
              <button
                type="button"
                onClick={() => void reloadSideFromDisk('left')}
                className="rounded bg-amber-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-700"
              >
                Reload Left
              </button>
            )}
            {externalChanged.right && (
              <button
                type="button"
                onClick={() => void reloadSideFromDisk('right')}
                className="rounded bg-amber-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-700"
              >
                Reload Right
              </button>
            )}
            <button
              type="button"
              onClick={() => setExternalChanged({ left: false, right: false })}
              className="rounded border border-amber-400 bg-white px-2 py-0.5 text-[11px] text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200"
            >
              Keep My Edits
            </button>
          </div>
        </div>
      )}

      {/* Slim Dual File Header Bar with Direct Save Buttons & Draggable Split Handle */}
      <div
        style={{ gridTemplateColumns: `${splitPercent}% ${100 - splitPercent}%` }}
        className="relative grid border-b border-slate-200 bg-white text-xs dark:border-slate-800 dark:bg-slate-950"
      >
        <div
          onMouseDown={handleStartVerticalResize}
          onDoubleClick={() => setSplitPercent(50)}
          style={{ left: `${splitPercent}%` }}
          title="Drag to resize Left / Right panes (double-click to reset 50/50)"
          className="absolute inset-y-0 z-20 -ml-1 w-2 cursor-col-resize hover:bg-blue-500/40"
        />
        <div className="flex items-center justify-between gap-2 border-r border-slate-200 px-3 py-1 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-1.5">
            {leftDirty && (
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
                title="Unsaved changes on Left"
              />
            )}
            <span
              title={leftNativePath || leftName}
              className="truncate font-mono text-xs font-medium text-slate-800 dark:text-slate-200"
            >
              {leftName}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => handleToggleLineEndings('left')}
              title={`Left line endings: ${leftEol}${
                eolMismatch ? ' (differs from Right)' : ''
              } — click to convert to ${leftEol === 'CRLF' ? 'LF' : 'CRLF'}`}
              className={`h-6 rounded border px-1.5 font-mono text-[10px] font-semibold transition-colors whitespace-nowrap ${
                eolMismatch || leftEol === 'Mixed'
                  ? 'border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {leftEol}
            </button>
            <button
              type="button"
              disabled={!leftDirty || savingSide === 'left'}
              onClick={() => void handleSaveSide('left')}
              title={
                leftNativePath
                  ? `Save directly to ${leftNativePath} (Ctrl+S)`
                  : leftFileHandle
                    ? 'Save directly back to local file (Ctrl+S)'
                    : 'Save Left file (Ctrl+S)'
              }
              className={`flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                leftDirty
                  ? 'border-blue-600 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-200 text-slate-400 disabled:opacity-50 dark:border-slate-800 dark:text-slate-600'
              }`}
            >
              <Save className="h-3 w-3" />
              Save
            </button>
            <button
              type="button"
              onClick={() => void handleOpenFile('left')}
              title="Open Left file"
              className="flex h-6 items-center gap-1 rounded border border-slate-200 px-1.5 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="h-3 w-3" />
              Open
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-3 py-1">
          <div className="flex min-w-0 items-center gap-1.5">
            {rightDirty && (
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
                title="Unsaved changes on Right"
              />
            )}
            <span
              title={rightNativePath || rightName}
              className="truncate font-mono text-xs font-medium text-slate-800 dark:text-slate-200"
            >
              {rightName}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden text-[11px] text-slate-500 sm:inline dark:text-slate-400 tabular-nums whitespace-nowrap">
              {importantCount} diff · {unimportantCount} minor
            </span>
            <button
              type="button"
              onClick={() => handleToggleLineEndings('right')}
              title={`Right line endings: ${rightEol}${
                eolMismatch ? ' (differs from Left)' : ''
              } — click to convert to ${rightEol === 'CRLF' ? 'LF' : 'CRLF'}`}
              className={`h-6 rounded border px-1.5 font-mono text-[10px] font-semibold transition-colors whitespace-nowrap ${
                eolMismatch || rightEol === 'Mixed'
                  ? 'border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {rightEol}
            </button>
            <button
              type="button"
              disabled={!rightDirty || savingSide === 'right'}
              onClick={() => void handleSaveSide('right')}
              title={
                rightNativePath
                  ? `Save directly to ${rightNativePath} (Ctrl+S)`
                  : rightFileHandle
                    ? 'Save directly back to local file (Ctrl+S)'
                    : 'Save Right file (Ctrl+S)'
              }
              className={`flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                rightDirty
                  ? 'border-blue-600 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-200 text-slate-400 disabled:opacity-50 dark:border-slate-800 dark:text-slate-600'
              }`}
            >
              <Save className="h-3 w-3" />
              Save
            </button>
            <button
              type="button"
              onClick={() => void handleOpenFile('right')}
              title="Open Right file"
              className="flex h-6 items-center gap-1 rounded border border-slate-200 px-1.5 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="h-3 w-3" />
              Open
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Area: Canvas Overview Minimap + Virtualized Diff Grid (or Inline Editors) */}
      <div ref={splitHostRef} className="relative flex min-h-0 flex-1 overflow-hidden">
        {!editMode && (
          <DiffOverviewMinimap
            rows={visibleRows}
            activeRowId={activeRowId}
            viewportStartRatio={viewportStartRatio}
            viewportHeightRatio={viewportHeightRatio}
            onJumpToIndex={jumpToVisibleIndex}
          />
        )}

        {editMode ? (
          <div
            style={{ gridTemplateColumns: `${splitPercent}% ${100 - splitPercent}%` }}
            className="relative grid flex-1 divide-x divide-slate-200 dark:divide-slate-800"
          >
            <div
              onMouseDown={handleStartVerticalResize}
              onDoubleClick={() => setSplitPercent(50)}
              style={{ left: `${splitPercent}%` }}
              title="Drag to resize Left / Right editors (double-click to reset 50/50)"
              className="absolute inset-y-0 z-20 -ml-1 w-2 cursor-col-resize hover:bg-blue-500/40"
            />
            <textarea
              value={leftText}
              onChange={(e) => handleTextareaChange('left', e.target.value)}
              spellCheck={false}
              aria-label="Left file editor"
              className="h-full w-full resize-none bg-white p-3 font-mono text-xs leading-5 text-slate-800 focus:outline-none dark:bg-slate-950 dark:text-slate-200"
            />
            <textarea
              value={rightText}
              onChange={(e) => handleTextareaChange('right', e.target.value)}
              spellCheck={false}
              aria-label="Right file editor"
              className="h-full w-full resize-none bg-white p-3 font-mono text-xs leading-5 text-slate-800 focus:outline-none dark:bg-slate-950 dark:text-slate-200"
            />
          </div>
        ) : (
          <div
            ref={scrollContainerRef}
            onScroll={handleGridScroll}
            className="flex-1 overflow-auto"
          >
            <table className="w-full table-fixed border-collapse font-mono text-xs">
              <colgroup>
                <col style={{ width: '44px' }} />
                <col style={{ width: `calc((100% - 164px) * ${splitPercent / 100})` }} />
                <col style={{ width: '76px' }} />
                <col style={{ width: '44px' }} />
                <col style={{ width: `calc((100% - 164px) * ${(100 - splitPercent) / 100})` }} />
              </colgroup>
              <tbody>
                {topSpacer > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={5} style={{ height: `${topSpacer}px`, padding: 0, border: 0 }} />
                  </tr>
                )}
                {renderedRows.map((row) => (
                  <VirtualizedTextRow
                    key={row.id}
                    row={row}
                    isActive={row.id === activeRowId}
                    isFirstInHunk={firstRowInHunkIds.has(row.id)}
                    wordWrap={wordWrap}
                    showWhitespace={showWhitespace}
                    leftEolMarker={leftEolMarker}
                    rightEolMarker={rightEolMarker}
                    language={language}
                    findPattern={findOpen ? findPattern : null}
                    highlightLeft={findOpen && matchedLeftRowIds.has(row.id)}
                    highlightRight={findOpen && matchedRightRowIds.has(row.id)}
                    isFocusedMatchLeft={
                      findOpen && focusedMatch?.rowId === row.id && focusedMatch.side === 'left'
                    }
                    isFocusedMatchRight={
                      findOpen && focusedMatch?.rowId === row.id && focusedMatch.side === 'right'
                    }
                    editingSide={editingCell?.rowId === row.id ? editingCell.side : null}
                    editingValue={editingCell?.rowId === row.id ? editingCell.value : ''}
                    onSelect={handleSelectRow}
                    onCopyHunk={copyHunk}
                    onCopyLine={copySingleLine}
                    onStartInlineEdit={handleStartInlineEdit}
                    onChangeInlineEdit={handleChangeInlineEdit}
                    onCommitInlineEdit={handleCommitInlineEdit}
                    onCancelInlineEdit={handleCancelInlineEdit}
                  />
                ))}
                {bottomSpacer > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={5} style={{ height: `${bottomSpacer}px`, padding: 0, border: 0 }} />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Draggable Horizontal Divider above Line Details */}
      <div
        onMouseDown={handleStartDetailsResize}
        onDoubleClick={() => setDetailsHeight(96)}
        title="Drag to resize Line Details pane (double-click to reset)"
        className="group flex h-1.5 shrink-0 cursor-row-resize items-center justify-center border-t border-slate-200 bg-slate-100 hover:bg-blue-200/80 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-blue-900/60"
      >
        <div className="h-0.5 w-10 rounded-full bg-slate-300 group-hover:bg-blue-500 dark:bg-slate-700 dark:group-hover:bg-blue-400" />
      </div>

      {/* Bottom Line Details Pane (Beyond Compare Stacked Character Inspector) */}
      <div
        style={{ height: `${detailsHeight}px` }}
        className="flex shrink-0 flex-col overflow-hidden bg-slate-50 px-4 py-1.5 dark:bg-slate-900"
      >
        <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span className="truncate">
            Line Details{' '}
            {activeRow
              ? `(Left #${activeRow.leftLineNo ?? '—'} · Right #${activeRow.rightLineNo ?? '—'})`
              : ''}
            {preserveIndentation ? ' · Indentation Sensitive' : ''}
            {' · '}
            {allRows.length.toLocaleString()} lines
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {isDiffComputing && (
              <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400">
                <Loader2 className="h-3 w-3 animate-spin" />
                Updating diff…
              </span>
            )}
            {saveFeedback && (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                <Check className="h-3 w-3" />
                {saveFeedback}
              </span>
            )}
            {!isDiffComputing && !saveFeedback && (
              <span>Double-click any line to edit · Ctrl+F Find · Ctrl+Z Undo · Ctrl+S Save</span>
            )}
          </span>
        </div>
        <div className="overflow-x-auto rounded border border-slate-200 bg-white font-mono text-xs leading-5 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex border-b border-slate-100 px-2.5 py-0.5 dark:border-slate-800">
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
                      {renderVisibleWhitespaceText(s.text, showWhitespace)}
                    </span>
                  ))
                : renderVisibleWhitespaceText(activeRow?.leftText ?? '', showWhitespace)}
              {showWhitespace && activeRow?.leftLineNo !== null && activeRow?.leftLineNo !== undefined && (
                <span className="ml-0.5 select-none text-[10px] text-slate-400/70 dark:text-slate-500/70">
                  {leftEolMarker}
                </span>
              )}
            </span>
          </div>
          <div className="flex px-2.5 py-0.5">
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
                      {renderVisibleWhitespaceText(s.text, showWhitespace)}
                    </span>
                  ))
                : renderVisibleWhitespaceText(activeRow?.rightText ?? '', showWhitespace)}
              {showWhitespace && activeRow?.rightLineNo !== null && activeRow?.rightLineNo !== undefined && (
                <span className="ml-0.5 select-none text-[10px] text-slate-400/70 dark:text-slate-500/70">
                  {rightEolMarker}
                </span>
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
