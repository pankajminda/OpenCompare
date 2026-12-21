import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Binary,
  BookmarkPlus,
  Camera,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Copy,
  EyeOff,
  FileCode2,
  FileDiff,
  FileImage,
  FileInput,
  FileOutput,
  FileSpreadsheet,
  FileText,
  FilterX,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Layers,
  Loader2,
  Pencil,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  CompareCriteria,
  CompareStatus,
  ComparedRow,
  FolderDisplayFilter,
  FolderSessionFilters,
  ImportanceRules,
  VfsFile,
  VfsFolder,
  VfsRoot,
} from '../engine/types';
import {
  FolderSortDir,
  FolderSortKey,
  composeMaskExprFromStructured,
  countAllUniqueFiles,
  generateFolderHtmlReport,
  hasActiveNameFilters,
  splitMaskTokens,
} from '../engine/folderDiff';
import { useFolderDiffWorker } from '../engine/useFolderDiffWorker';
import {
  buildVfsFromBinaryScan,
  buildVfsFromDataTransfer,
  buildVfsFromFileList,
  computeCrc32Bytes,
  createFolderAtPath,
  deleteNodeAtPath,
  downloadTextFile,
  formatBytes,
  formatCrc32,
  formatTimestamp,
  insertNodeAtPath,
  parseSnapshot,
  patchFolderCrcValues,
  pickBrowserDirectoryFast,
  renameNodeAtPath,
  serializeSnapshot,
  touchNodeAtPath,
} from '../engine/vfs';
import {
  NativeSyncOp,
  copyNativePath,
  createNativeDir,
  deleteNativePath,
  getNativePathFingerprint,
  hashNativeFilesBatch,
  isTauriDesktop,
  joinNativePath,
  pickNativeFolder,
  renameNativePath,
  revealNativeInExplorer,
  scanNativeDirectoryBinary,
  syncBatchNative,
  touchNativePath,
} from '../engine/tauriAdapter';
import { recordRecentFolderPath } from '../engine/mruPaths';
import { createSampleFolderPair } from '../engine/sampleData';
import { RulesModal, SessionSettingsTab } from './RulesModal';
import { CompactMaskControl, NameFiltersState, extractNameFilters } from './FolderFilterBar';
import { SaveSessionModal, SaveSessionPayload } from './SaveSessionModal';
import { RecentPathsDropdown } from './RecentPathsDropdown';

interface FolderCompareViewProps {
  sessionName?: string;
  savedSessionId?: string;
  initialFilters?: FolderSessionFilters;
  initialLeftNativePath?: string;
  initialRightNativePath?: string;
  onOpenFilePair: (left: VfsFile | undefined, right: VfsFile | undefined, relativePath: string) => void;
  onSaveSession?: (payload: SaveSessionPayload) => void;
  onPathsChange?: (
    leftNativePath?: string,
    rightNativePath?: string,
    leftLabel?: string,
    rightLabel?: string
  ) => void;
}

const DEFAULT_CRITERIA: CompareCriteria = {
  compareSize: true,
  compareTimestamp: true,
  timestampToleranceSec: 2,
  ignoreDst: true,
  compareFilenameCase: false,
  contentMode: 'rules',
};

const DEFAULT_IMPORTANCE: ImportanceRules = {
  ignoreWhitespace: true,
  ignoreCase: false,
  ignoreLineEndings: true,
  ignoreComments: true,
};

const ROW_HEIGHT = 28;
const OVERSCAN_ROWS = 18;

function collectAllFolderPaths(folder: VfsFolder): Set<string> {
  const paths = new Set<string>();
  const walk = (node: VfsFolder) => {
    for (const child of node.children) {
      if (child.kind === 'folder') {
        paths.add(child.path);
        walk(child);
      }
    }
  };
  walk(folder);
  return paths;
}

const FolderStatusIcon = React.memo<{
  status: CompareStatus;
  mixed: boolean;
  ignoreUnimportant: boolean;
}>(({ status, mixed, ignoreUnimportant }) => {
  const clipId = React.useId();
  const eff = ignoreUnimportant && status === 'unimportant' ? 'same' : status;
  if (mixed && (eff === 'diff' || eff === 'left-newer' || eff === 'right-newer')) {
    return (
      <svg
        viewBox="0 0 16 14"
        className="h-3.5 w-4 shrink-0"
        aria-hidden="true"
      >
        <defs>
          <clipPath id={clipId}>
            <path d="M1 2.5A1.5 1.5 0 0 1 2.5 1h3.6l1.4 1.6h6A1.5 1.5 0 0 1 15 4.1v7.4A1.5 1.5 0 0 1 13.5 13h-11A1.5 1.5 0 0 1 1 11.5v-9Z" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <polygon points="0,0 16,0 0,14" fill="#ef4444" />
          <polygon points="16,0 16,14 0,14" fill="#8b5cf6" />
        </g>
        <path
          d="M1 2.5A1.5 1.5 0 0 1 2.5 1h3.6l1.4 1.6h6A1.5 1.5 0 0 1 15 4.1v7.4A1.5 1.5 0 0 1 13.5 13h-11A1.5 1.5 0 0 1 1 11.5v-9Z"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.45"
          strokeWidth="1"
        />
      </svg>
    );
  }

  const fill =
    eff === 'same'
      ? '#cbd5e1'
      : eff === 'unimportant'
        ? '#60a5fa'
        : eff === 'left-orphan' || eff === 'right-orphan'
          ? '#a78bfa'
          : '#f87171';

  return (
    <svg viewBox="0 0 16 14" className="h-3.5 w-4 shrink-0" aria-hidden="true">
      <path
        d="M1 2.5A1.5 1.5 0 0 1 2.5 1h3.6l1.4 1.6h6A1.5 1.5 0 0 1 15 4.1v7.4A1.5 1.5 0 0 1 13.5 13h-11A1.5 1.5 0 0 1 1 11.5v-9Z"
        fill={fill}
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1"
      />
    </svg>
  );
});

function getFileIcon(node: VfsFile) {
  if (node.mediaKind === 'table') return <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 opacity-75" />;
  if (node.mediaKind === 'picture') return <FileImage className="h-3.5 w-3.5 shrink-0 opacity-75" />;
  if (node.mediaKind === 'hex') return <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-75" />;
  return <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />;
}

function getSideTextClass(
  status: CompareStatus,
  side: 'left' | 'right',
  ignoreUnimportant: boolean
): string {
  const eff = ignoreUnimportant && status === 'unimportant' ? 'same' : status;
  if (eff === 'same') return 'text-slate-700 dark:text-slate-300';
  if (eff === 'unimportant') return 'text-blue-600 dark:text-blue-400';
  if (eff === 'left-orphan') {
    return side === 'left'
      ? 'text-violet-700 dark:text-violet-400 font-medium'
      : 'text-slate-400';
  }
  if (eff === 'right-orphan') {
    return side === 'right'
      ? 'text-violet-700 dark:text-violet-400 font-medium'
      : 'text-slate-400';
  }
  if (eff === 'left-newer') {
    return side === 'left'
      ? 'text-red-600 dark:text-red-400 font-medium'
      : 'text-slate-500 dark:text-slate-500';
  }
  if (eff === 'right-newer') {
    return side === 'right'
      ? 'text-red-600 dark:text-red-400 font-medium'
      : 'text-slate-500 dark:text-slate-500';
  }
  return 'text-red-600 dark:text-red-400 font-medium';
}

function getCenterBadge(status: CompareStatus, ignoreUnimportant: boolean) {
  const eff = ignoreUnimportant && status === 'unimportant' ? 'same' : status;
  switch (eff) {
    case 'same':
      return <span title="Identical" className="font-mono text-xs text-slate-400">=</span>;
    case 'unimportant':
      return <span title="Unimportant difference only" className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">≈</span>;
    case 'left-newer':
      return <span title="Left is newer" className="font-mono text-xs font-bold text-red-600 dark:text-red-400">&gt;</span>;
    case 'right-newer':
      return <span title="Right is newer" className="font-mono text-xs font-bold text-red-600 dark:text-red-400">&lt;</span>;
    case 'left-orphan':
      return <span title="Left orphan" className="font-mono text-xs font-bold text-violet-600 dark:text-violet-400">L+</span>;
    case 'right-orphan':
      return <span title="Right orphan" className="font-mono text-xs font-bold text-violet-600 dark:text-violet-400">+R</span>;
    default:
      return <span title="Different" className="font-mono text-xs font-bold text-red-600 dark:text-red-400">≠</span>;
  }
}

function renderHighlightedFilename(name: string, query: string): React.ReactNode {
  if (!query) return name;
  const idx = name.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return name;
  return (
    <>
      {name.slice(0, idx)}
      <mark className="rounded-xs bg-amber-200 px-0.5 text-slate-900 dark:bg-amber-500/40 dark:text-amber-50">
        {name.slice(idx, idx + query.length)}
      </mark>
      {name.slice(idx + query.length)}
    </>
  );
}

interface VirtualizedFolderRowProps {
  row: ComparedRow;
  isSelected: boolean;
  isSearchMatch: boolean;
  searchQuery: string;
  isCollapsed: boolean;
  ignoreUnimportant: boolean;
  onSelect: (relativePath: string, e: React.MouseEvent) => void;
  onContextMenu: (row: ComparedRow, e: React.MouseEvent) => void;
  onDoubleClick: (row: ComparedRow) => void;
  onToggleCollapse: (relativePath: string) => void;
}

const VirtualizedFolderRow = React.memo<VirtualizedFolderRowProps>(
  ({
    row,
    isSelected,
    isSearchMatch,
    searchQuery,
    isCollapsed,
    ignoreUnimportant,
    onSelect,
    onContextMenu,
    onDoubleClick,
    onToggleCollapse,
  }) => {
    const indentPx = row.depth * 18;
    const mixedFolder = row.kind === 'folder' && Boolean(row.hasMixedDiffOrphan);

    return (
      <tr
        onClick={(e) => onSelect(row.relativePath, e)}
        onContextMenu={(e) => onContextMenu(row, e)}
        onDoubleClick={() => onDoubleClick(row)}
        className={`h-7 cursor-pointer select-none transition-colors ${
          isSelected
            ? 'bg-blue-50/90 dark:bg-blue-950/50'
            : isSearchMatch
              ? 'bg-amber-50/75 dark:bg-amber-950/30'
              : 'hover:bg-slate-50 dark:hover:bg-slate-900/70'
        }`}
      >
        {/* Left Name */}
        <td className="px-3 py-1">
          {row.left ? (
            <div
              className={`flex items-center gap-1.5 ${getSideTextClass(row.status, 'left', ignoreUnimportant)}`}
              style={{ paddingLeft: `${indentPx}px` }}
            >
              {row.kind === 'folder' ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapse(row.relativePath);
                  }}
                  className="rounded p-0.5 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              ) : (
                <span className="inline-block w-4 shrink-0" />
              )}
              {row.kind === 'folder' ? (
                <FolderStatusIcon
                  status={row.status}
                  mixed={mixedFolder}
                  ignoreUnimportant={ignoreUnimportant}
                />
              ) : row.left.kind === 'file' ? (
                getFileIcon(row.left)
              ) : null}
              <span className="truncate">
                {searchQuery ? renderHighlightedFilename(row.left.name, searchQuery) : row.left.name}
              </span>
            </div>
          ) : (
            <span className="text-slate-300 dark:text-slate-700">—</span>
          )}
        </td>

        {/* Left Size */}
        <td className="px-2 py-1 text-right font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          {row.left?.kind === 'file' ? formatBytes(row.left.size) : ''}
        </td>

        {/* Left Modified */}
        <td className="px-2 py-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
          {row.left ? formatTimestamp(row.left.modified) : ''}
        </td>

        {/* Center Diff Status */}
        <td className="border-x border-slate-200 bg-slate-50/70 px-1 py-1 text-center dark:border-slate-800 dark:bg-slate-900/60">
          {getCenterBadge(row.status, ignoreUnimportant)}
        </td>

        {/* Right Name */}
        <td className="px-3 py-1">
          {row.right ? (
            <div
              className={`flex items-center gap-1.5 ${getSideTextClass(row.status, 'right', ignoreUnimportant)}`}
              style={{ paddingLeft: `${indentPx}px` }}
            >
              {row.kind === 'folder' ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapse(row.relativePath);
                  }}
                  className="rounded p-0.5 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              ) : (
                <span className="inline-block w-4 shrink-0" />
              )}
              {row.kind === 'folder' ? (
                <FolderStatusIcon
                  status={row.status}
                  mixed={mixedFolder}
                  ignoreUnimportant={ignoreUnimportant}
                />
              ) : row.right.kind === 'file' ? (
                getFileIcon(row.right)
              ) : null}
              <span className="truncate">
                {searchQuery ? renderHighlightedFilename(row.right.name, searchQuery) : row.right.name}
              </span>
            </div>
          ) : (
            <span className="text-slate-300 dark:text-slate-700">—</span>
          )}
        </td>

        {/* Right Size */}
        <td className="px-2 py-1 text-right font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          {row.right?.kind === 'file' ? formatBytes(row.right.size) : ''}
        </td>

        {/* Right Modified */}
        <td className="px-2 py-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
          {row.right ? formatTimestamp(row.right.modified) : ''}
        </td>
      </tr>
    );
  }
);

export const FolderCompareView: React.FC<FolderCompareViewProps> = ({
  sessionName,
  savedSessionId,
  initialFilters,
  initialLeftNativePath,
  initialRightNativePath,
  onOpenFilePair,
  onSaveSession,
  onPathsChange,
}) => {
  const initialPair = useMemo(() => createSampleFolderPair(), []);
  const [leftVfs, setLeftVfs] = useState<VfsRoot>(initialPair.left);
  const [rightVfs, setRightVfs] = useState<VfsRoot>(initialPair.right);
  const [criteria, setCriteria] = useState<CompareCriteria>(
    initialFilters?.criteria ?? DEFAULT_CRITERIA
  );
  const [importance, setImportance] = useState<ImportanceRules>(
    initialFilters?.importance ?? DEFAULT_IMPORTANCE
  );
  const [displayFilter, setDisplayFilter] = useState<FolderDisplayFilter>(
    initialFilters?.displayFilter ?? 'all'
  );
  const [ignoreUnimportant, setIgnoreUnimportant] = useState(
    initialFilters?.ignoreUnimportant ?? false
  );
  const [flatten, setFlatten] = useState(initialFilters?.flatten ?? false);
  const [nameFilters, setNameFilters] = useState<NameFiltersState>(() =>
    extractNameFilters(initialFilters)
  );
  const [filtersSuppressed, setFiltersSuppressed] = useState(false);
  const [displayMenuOpen, setDisplayMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [primaryPath, setPrimaryPath] = useState<string | null>(null);
  const [anchorPath, setAnchorPath] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: ComparedRow;
  } | null>(null);
  const [fileActionModal, setFileActionModal] = useState<
    | {
        kind: 'rename';
        row: ComparedRow;
        side: 'left' | 'right' | 'both';
        value: string;
      }
    | {
        kind: 'new-folder';
        parentRelativePath: string;
        side: 'left' | 'right' | 'both';
        value: string;
      }
    | null
  >(null);
  const [dragOverSide, setDragOverSide] = useState<'left' | 'right' | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesInitialTab, setRulesInitialTab] = useState<SessionSettingsTab>('comparison');
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [scanningSide, setScanningSide] = useState<'left' | 'right' | null>(null);
  const [leftPathInput, setLeftPathInput] = useState(
    initialLeftNativePath ?? initialPair.left.label
  );
  const [rightPathInput, setRightPathInput] = useState(
    initialRightNativePath ?? initialPair.right.label
  );
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const [sortBy, setSortBy] = useState<FolderSortKey>('name');
  const [sortDir, setSortDir] = useState<FolderSortDir>('asc');
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [quickSearchQuery, setQuickSearchQuery] = useState('');
  const [quickSearchIdx, setQuickSearchIdx] = useState(0);
  const [crcProgress, setCrcProgress] = useState<{
    running: boolean;
    processed: number;
    total: number;
    mismatches: number;
  } | null>(null);
  const [autoReload, setAutoReload] = useState(false);
  const [splitPercent, setSplitPercent] = useState(50);

  const leftDirInputRef = useRef<HTMLInputElement>(null);
  const rightDirInputRef = useRef<HTMLInputElement>(null);
  const leftSnapInputRef = useRef<HTMLInputElement>(null);
  const rightSnapInputRef = useRef<HTMLInputElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const quickSearchInputRef = useRef<HTMLInputElement>(null);
  const displayMenuRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const pendingScrollTopRef = useRef(0);
  const pendingScrollToPathRef = useRef<string | null>(null);
  const crcAbortRef = useRef(false);
  const didAutoLoadSavedPathsRef = useRef(false);
  const leftFpRef = useRef<string | null>(null);
  const rightFpRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const handleTableScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    pendingScrollTopRef.current = e.currentTarget.scrollTop;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      setScrollTop(pendingScrollTopRef.current);
    });
  }, []);

  useEffect(() => {
    setLeftPathInput(leftVfs.label);
  }, [leftVfs.label]);

  useEffect(() => {
    setRightPathInput(rightVfs.label);
  }, [rightVfs.label]);

  useEffect(() => {
    onPathsChange?.(leftVfs.nativePath, rightVfs.nativePath, leftVfs.label, rightVfs.label);
  }, [leftVfs.nativePath, rightVfs.nativePath, leftVfs.label, rightVfs.label, onPathsChange]);

  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const updateSize = () => setViewportHeight(el.clientHeight || 600);
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!displayMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (displayMenuRef.current && !displayMenuRef.current.contains(e.target as Node)) {
        setDisplayMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [displayMenuOpen]);

  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const onScrollOrResize = () => setContextMenu(null);
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [contextMenu]);

  const activeFilterExpr = useMemo(
    () => (filtersSuppressed ? '' : composeMaskExprFromStructured(nameFilters)),
    [nameFilters, filtersSuppressed]
  );

  const {
    rawRows,
    visibleRows,
    stats,
    extensions: workspaceExtensions,
    folderNames: workspaceFolders,
    totalUnfilteredFiles,
    isComputing: isDiffComputing,
    resolveLeftNode,
    resolveRightNode,
    resolveLeftFile,
    resolveRightFile,
  } = useFolderDiffWorker({
    leftRoot: leftVfs.root,
    rightRoot: rightVfs.root,
    criteria,
    importance,
    filterExpr: activeFilterExpr,
    flatten,
    displayFilter,
    ignoreUnimportant,
    sortBy,
    sortDir,
  });

  const { flattenedDisplayList, rowIndexByPath } = useMemo(() => {
    const list: ComparedRow[] = [];
    const indexMap = new Map<string, number>();
    const walk = (rows: ComparedRow[]) => {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        indexMap.set(r.relativePath, list.length);
        list.push(r);
        if (r.kind === 'folder' && !collapsed.has(r.relativePath)) {
          walk(r.children);
        }
      }
    };
    walk(visibleRows);
    return { flattenedDisplayList: list, rowIndexByPath: indexMap };
  }, [visibleRows, collapsed]);

  const selectedRows = useMemo(() => {
    if (selectedPaths.size === 0) return [] as ComparedRow[];
    const rows: ComparedRow[] = [];
    for (let i = 0; i < flattenedDisplayList.length; i++) {
      const r = flattenedDisplayList[i];
      if (selectedPaths.has(r.relativePath)) {
        rows.push(r);
      }
    }
    return rows;
  }, [flattenedDisplayList, selectedPaths]);

  const selectedLeftRows = useMemo(
    () => selectedRows.filter((r) => Boolean(r.left)),
    [selectedRows]
  );

  const selectedRightRows = useMemo(
    () => selectedRows.filter((r) => Boolean(r.right)),
    [selectedRows]
  );

  const selectedRow = useMemo(() => {
    if (primaryPath) {
      const idx = rowIndexByPath.get(primaryPath);
      if (idx !== undefined) return flattenedDisplayList[idx];
    }
    return selectedRows[0] ?? null;
  }, [flattenedDisplayList, rowIndexByPath, primaryPath, selectedRows]);

  const diffPaths = useMemo(
    () =>
      flattenedDisplayList
        .filter((r) => {
          if (r.kind !== 'file') return false;
          const eff = ignoreUnimportant && r.status === 'unimportant' ? 'same' : r.status;
          return eff !== 'same';
        })
        .map((r) => r.relativePath),
    [flattenedDisplayList, ignoreUnimportant]
  );

  const quickSearchTrimmed = quickSearchQuery.trim();

  // Search across all visible rows (including inside collapsed folders) so jumping expands ancestors automatically
  const { quickSearchMatches, quickSearchMatchSet } = useMemo(() => {
    if (!quickSearchTrimmed) {
      return { quickSearchMatches: [] as string[], quickSearchMatchSet: new Set<string>() };
    }
    const needle = quickSearchTrimmed.toLowerCase();
    const matches: string[] = [];
    const matchSet = new Set<string>();
    const walk = (rows: ComparedRow[]) => {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (
          r.name.toLowerCase().includes(needle) ||
          r.relativePath.toLowerCase().includes(needle)
        ) {
          matches.push(r.relativePath);
          matchSet.add(r.relativePath);
        }
        if (r.kind === 'folder' && r.children.length > 0) {
          walk(r.children);
        }
      }
    };
    walk(visibleRows);
    return { quickSearchMatches: matches, quickSearchMatchSet: matchSet };
  }, [visibleRows, quickSearchTrimmed]);

  useEffect(() => {
    setQuickSearchIdx(0);
  }, [quickSearchTrimmed]);

  // Scroll to a deferred target path once its parent folders finish expanding
  useEffect(() => {
    const target = pendingScrollToPathRef.current;
    if (!target) return;
    const displayIdx = rowIndexByPath.get(target);
    if (displayIdx !== undefined && tableScrollRef.current) {
      pendingScrollToPathRef.current = null;
      const targetY = Math.max(0, displayIdx * ROW_HEIGHT - viewportHeight / 3);
      tableScrollRef.current.scrollTop = targetY;
      setScrollTop(targetY);
    }
  }, [rowIndexByPath, viewportHeight]);

  const scrollToRowPath = useCallback(
    (targetPath: string) => {
      // Expand any collapsed ancestor folders so the row is guaranteed visible
      const parts = targetPath.split('/');
      if (parts.length > 1) {
        const ancestors: string[] = [];
        for (let i = 1; i < parts.length; i++) {
          ancestors.push(parts.slice(0, i).join('/'));
        }
        setCollapsed((prev) => {
          let changed = false;
          for (const a of ancestors) {
            if (prev.has(a)) {
              changed = true;
              break;
            }
          }
          if (!changed) return prev;
          const next = new Set(prev);
          for (const a of ancestors) next.delete(a);
          return next;
        });
      }

      const displayIdx = rowIndexByPath.get(targetPath);
      if (displayIdx !== undefined && tableScrollRef.current) {
        const targetY = Math.max(0, displayIdx * ROW_HEIGHT - viewportHeight / 3);
        tableScrollRef.current.scrollTop = targetY;
        setScrollTop(targetY);
      } else {
        pendingScrollToPathRef.current = targetPath;
      }
    },
    [rowIndexByPath, viewportHeight]
  );

  const selectSinglePath = useCallback((path: string) => {
    setSelectedPaths(new Set([path]));
    setPrimaryPath(path);
    setAnchorPath(path);
  }, []);

  const jumpQuickSearch = useCallback(
    (dir: 1 | -1, explicitIdx?: number) => {
      if (quickSearchMatches.length === 0) return;
      const nextIdx =
        explicitIdx !== undefined
          ? ((explicitIdx % quickSearchMatches.length) + quickSearchMatches.length) %
            quickSearchMatches.length
          : (quickSearchIdx + dir + quickSearchMatches.length) % quickSearchMatches.length;
      setQuickSearchIdx(nextIdx);
      const targetPath = quickSearchMatches[nextIdx];
      selectSinglePath(targetPath);
      scrollToRowPath(targetPath);
    },
    [quickSearchMatches, quickSearchIdx, selectSinglePath, scrollToRowPath]
  );

  const toggleColumnSort = useCallback(
    (key: FolderSortKey) => {
      if (sortBy === key) {
        setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortBy(key);
        setSortDir(key === 'size' || key === 'modified' ? 'desc' : 'asc');
      }
    },
    [sortBy]
  );

  const jumpFolderDiff = (dir: 1 | -1) => {
    if (diffPaths.length === 0) return;
    const currentIdx = primaryPath ? diffPaths.indexOf(primaryPath) : -1;
    let nextIdx: number;
    if (currentIdx === -1) {
      nextIdx = dir === 1 ? 0 : diffPaths.length - 1;
    } else {
      nextIdx = (currentIdx + dir + diffPaths.length) % diffPaths.length;
    }
    const targetPath = diffPaths[nextIdx];
    selectSinglePath(targetPath);
    scrollToRowPath(targetPath);
  };

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3200);
  };

  const toggleCollapse = useCallback((path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const handleSelectRow = useCallback(
    (path: string, e: React.MouseEvent) => {
      setContextMenu(null);
      if (e.shiftKey && anchorPath) {
        const start = rowIndexByPath.get(anchorPath);
        const end = rowIndexByPath.get(path);
        if (start !== undefined && end !== undefined) {
          const lo = Math.min(start, end);
          const hi = Math.max(start, end);
          const next = new Set<string>(e.ctrlKey || e.metaKey ? selectedPaths : []);
          for (let i = lo; i <= hi; i++) {
            next.add(flattenedDisplayList[i].relativePath);
          }
          setSelectedPaths(next);
          setPrimaryPath(path);
          return;
        }
      }
      if (e.ctrlKey || e.metaKey) {
        setSelectedPaths((prev) => {
          const next = new Set(prev);
          if (next.has(path)) next.delete(path);
          else next.add(path);
          return next;
        });
        setPrimaryPath(path);
        setAnchorPath(path);
        return;
      }
      setSelectedPaths(new Set([path]));
      setPrimaryPath(path);
      setAnchorPath(path);
    },
    [anchorPath, flattenedDisplayList, rowIndexByPath, selectedPaths]
  );

  const handleRowContextMenu = useCallback(
    (row: ComparedRow, e: React.MouseEvent) => {
      e.preventDefault();
      if (!selectedPaths.has(row.relativePath)) {
        setSelectedPaths(new Set([row.relativePath]));
        setPrimaryPath(row.relativePath);
        setAnchorPath(row.relativePath);
      } else {
        setPrimaryPath(row.relativePath);
      }
      const menuW = 248;
      const menuH = 440;
      const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuW - 8));
      const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuH - 8));
      setContextMenu({ x, y, row });
    },
    [selectedPaths]
  );

  const handleRowDoubleClick = useCallback(
    (row: ComparedRow) => {
      setContextMenu(null);
      if (row.kind === 'folder') {
        toggleCollapse(row.relativePath);
      } else {
        onOpenFilePair(
          resolveLeftFile(row.relativePath),
          resolveRightFile(row.relativePath),
          row.relativePath
        );
      }
    },
    [onOpenFilePair, resolveLeftFile, resolveRightFile, toggleCollapse]
  );

  const expandAll = () => setCollapsed(new Set());

  const collapseAll = () => {
    const folderPaths = new Set<string>();
    const walk = (rows: ComparedRow[]) => {
      for (const r of rows) {
        if (r.kind === 'folder') {
          folderPaths.add(r.relativePath);
          walk(r.children);
        }
      }
    };
    walk(rawRows);
    setCollapsed(folderPaths);
  };

  const applyLoadedVfs = (
    side: 'left' | 'right',
    loaded: VfsRoot,
    itemCount: number,
    elapsedMs: number
  ) => {
    if (side === 'left') setLeftVfs(loaded);
    else setRightVfs(loaded);
    if (itemCount > 300) {
      setCollapsed((prev) => {
        const next = new Set(prev);
        for (const p of collectAllFolderPaths(loaded.root)) {
          next.add(p);
        }
        return next;
      });
    }
    if (tableScrollRef.current) {
      tableScrollRef.current.scrollTop = 0;
      setScrollTop(0);
    }
    flashNotice(
      `Loaded ${loaded.root.name} (${itemCount.toLocaleString()} items in ${Math.max(1, Math.round(elapsedMs))} ms) on ${side} side`
    );
  };

  const loadNativePath = async (side: 'left' | 'right', dirPath: string, silent = false) => {
    const trimmed = dirPath.trim();
    if (!trimmed) return;
    if (!silent) setScanningSide(side);
    const t0 = performance.now();
    try {
      const excludeFolders = filtersSuppressed ? [] : splitMaskTokens(nameFilters.excludeFolders);
      const buffer = await scanNativeDirectoryBinary(
        trimmed,
        criteria.contentMode === 'crc',
        excludeFolders
      );
      const { vfs: loaded, count } = buildVfsFromBinaryScan(trimmed, buffer);
      recordRecentFolderPath(trimmed);
      if (side === 'left') {
        leftFpRef.current = await getNativePathFingerprint(trimmed).catch(() => null);
      } else {
        rightFpRef.current = await getNativePathFingerprint(trimmed).catch(() => null);
      }
      if (silent) {
        if (side === 'left') setLeftVfs(loaded);
        else setRightVfs(loaded);
      } else {
        applyLoadedVfs(side, loaded, count, performance.now() - t0);
      }
    } catch (err) {
      if (!silent) {
        flashNotice(`Could not scan folder: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      if (!silent) setScanningSide(null);
    }
  };

  // Auto-load real folder paths when opening a Saved Session on desktop
  useEffect(() => {
    if (didAutoLoadSavedPathsRef.current) return;
    if (!isTauriDesktop()) return;
    if (!initialLeftNativePath && !initialRightNativePath) return;
    didAutoLoadSavedPathsRef.current = true;
    const loadSaved = async () => {
      if (initialLeftNativePath) await loadNativePath('left', initialLeftNativePath);
      if (initialRightNativePath) await loadNativePath('right', initialRightNativePath);
    };
    void loadSaved();
    // Intentionally runs once on initial saved-session mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-Reload disk watcher on Tauri desktop
  useEffect(() => {
    if (!autoReload || !isTauriDesktop()) return;
    const leftPath = leftVfs.nativePath;
    const rightPath = rightVfs.nativePath;
    if (!leftPath && !rightPath) return;

    let checking = false;
    const checkChanges = async () => {
      if (checking || scanningSide !== null || crcProgress?.running) return;
      checking = true;
      try {
        if (leftPath) {
          const fp = await getNativePathFingerprint(leftPath).catch(() => null);
          if (fp && leftFpRef.current && fp !== leftFpRef.current) {
            leftFpRef.current = fp;
            await loadNativePath('left', leftPath, true);
            flashNotice('Auto-reloaded Left folder (changes detected on disk)');
          } else if (fp && !leftFpRef.current) {
            leftFpRef.current = fp;
          }
        }
        if (rightPath) {
          const fp = await getNativePathFingerprint(rightPath).catch(() => null);
          if (fp && rightFpRef.current && fp !== rightFpRef.current) {
            rightFpRef.current = fp;
            await loadNativePath('right', rightPath, true);
            flashNotice('Auto-reloaded Right folder (changes detected on disk)');
          } else if (fp && !rightFpRef.current) {
            rightFpRef.current = fp;
          }
        }
      } finally {
        checking = false;
      }
    };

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoReload, leftVfs.nativePath, rightVfs.nativePath, scanningSide, crcProgress?.running]);

  const handleStartSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const container = tableScrollRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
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

  const handleDropFolder = async (side: 'left' | 'right', e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverSide(null);
    setScanningSide(side);
    const t0 = performance.now();
    try {
      const excludeFolders = filtersSuppressed ? [] : splitMaskTokens(nameFilters.excludeFolders);
      const dropped = await buildVfsFromDataTransfer(e.dataTransfer, excludeFolders);
      if (dropped) {
        applyLoadedVfs(side, dropped.vfs, dropped.count, performance.now() - t0);
      } else {
        flashNotice('Drop a folder onto the Left or Right pane to compare.');
      }
    } catch (err) {
      flashNotice(`Could not read dropped folder: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setScanningSide(null);
    }
  };

  const handleBrowseFolder = async (side: 'left' | 'right') => {
    if (isTauriDesktop()) {
      const currentPath = side === 'left' ? leftVfs.nativePath : rightVfs.nativePath;
      const picked = await pickNativeFolder(
        `Select ${side === 'left' ? 'Left' : 'Right'} Folder`,
        currentPath
      );
      if (picked) {
        await loadNativePath(side, picked);
      }
      return;
    }

    // Standalone Chromium browser: try File System Access API (no "Upload X files" prompt)
    setScanningSide(side);
    const t0 = performance.now();
    try {
      const excludeFolders = filtersSuppressed ? [] : splitMaskTokens(nameFilters.excludeFolders);
      const result = await pickBrowserDirectoryFast(excludeFolders);
      if (result === 'fallback') {
        setScanningSide(null);
        if (side === 'left') leftDirInputRef.current?.click();
        else rightDirInputRef.current?.click();
        return;
      }
      if (result) {
        const count = countAllUniqueFiles(result.root, {
          kind: 'folder',
          name: '',
          path: '',
          modified: 0,
          children: [],
        });
        applyLoadedVfs(side, result, count, performance.now() - t0);
      }
    } catch {
      if (side === 'left') leftDirInputRef.current?.click();
      else rightDirInputRef.current?.click();
    } finally {
      setScanningSide(null);
    }
  };

  const handleLoadDirectory = async (
    side: 'left' | 'right',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setScanningSide(side);
    const t0 = performance.now();
    try {
      const loaded = await buildVfsFromFileList(files);
      applyLoadedVfs(side, loaded, files.length, performance.now() - t0);
    } catch {
      flashNotice('Could not read selected folder.');
    } finally {
      setScanningSide(null);
      e.target.value = '';
    }
  };

  const handleLoadSnapshot = async (
    side: 'left' | 'right',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const snap = parseSnapshot(text);
      if (side === 'left') setLeftVfs(snap);
      else setRightVfs(snap);
      flashNotice(`Loaded snapshot ${file.name} on ${side} side`);
    } catch {
      flashNotice('Invalid OpenCompare snapshot (.ocss.json) file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCopyToRight = async () => {
    if (selectedLeftRows.length === 0) return;
    if (isTauriDesktop() && leftVfs.nativePath && rightVfs.nativePath) {
      try {
        if (selectedLeftRows.length === 1) {
          const r = selectedLeftRows[0];
          await copyNativePath(
            joinNativePath(leftVfs.nativePath, r.relativePath),
            joinNativePath(rightVfs.nativePath, r.relativePath)
          );
        } else {
          const ops: NativeSyncOp[] = selectedLeftRows.map((r) => ({
            kind: 'copy',
            src: joinNativePath(leftVfs.nativePath!, r.relativePath),
            dst: joinNativePath(rightVfs.nativePath!, r.relativePath),
          }));
          await syncBatchNative(ops);
        }
      } catch (err) {
        flashNotice(`Disk copy failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
    setRightVfs((prev) => {
      let nextRoot = prev.root;
      for (const r of selectedLeftRows) {
        const sourceNode = resolveLeftNode(r.relativePath) ?? r.left;
        if (sourceNode) {
          nextRoot = insertNodeAtPath(nextRoot, r.relativePath, sourceNode);
        }
      }
      return { ...prev, root: nextRoot };
    });
    flashNotice(
      selectedLeftRows.length === 1
        ? `Copied ${selectedLeftRows[0].name} → Right`
        : `Copied ${selectedLeftRows.length} items → Right`
    );
  };

  const handleCopyToLeft = async () => {
    if (selectedRightRows.length === 0) return;
    if (isTauriDesktop() && leftVfs.nativePath && rightVfs.nativePath) {
      try {
        if (selectedRightRows.length === 1) {
          const r = selectedRightRows[0];
          await copyNativePath(
            joinNativePath(rightVfs.nativePath, r.relativePath),
            joinNativePath(leftVfs.nativePath, r.relativePath)
          );
        } else {
          const ops: NativeSyncOp[] = selectedRightRows.map((r) => ({
            kind: 'copy',
            src: joinNativePath(rightVfs.nativePath!, r.relativePath),
            dst: joinNativePath(leftVfs.nativePath!, r.relativePath),
          }));
          await syncBatchNative(ops);
        }
      } catch (err) {
        flashNotice(`Disk copy failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
    setLeftVfs((prev) => {
      let nextRoot = prev.root;
      for (const r of selectedRightRows) {
        const sourceNode = resolveRightNode(r.relativePath) ?? r.right;
        if (sourceNode) {
          nextRoot = insertNodeAtPath(nextRoot, r.relativePath, sourceNode);
        }
      }
      return { ...prev, root: nextRoot };
    });
    flashNotice(
      selectedRightRows.length === 1
        ? `Copied ${selectedRightRows[0].name} ← Left`
        : `Copied ${selectedRightRows.length} items ← Left`
    );
  };

  const handleDeleteSide = async (side: 'left' | 'right') => {
    const targets = side === 'left' ? selectedLeftRows : selectedRightRows;
    if (targets.length === 0) return;

    const nativeBase = side === 'left' ? leftVfs.nativePath : rightVfs.nativePath;
    if (isTauriDesktop() && nativeBase) {
      try {
        if (targets.length === 1) {
          await deleteNativePath(joinNativePath(nativeBase, targets[0].relativePath));
        } else {
          const ops: NativeSyncOp[] = targets.map((r) => ({
            kind: 'delete',
            dst: joinNativePath(nativeBase, r.relativePath),
          }));
          await syncBatchNative(ops);
        }
      } catch (err) {
        flashNotice(`Disk delete failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }

    const setter = side === 'left' ? setLeftVfs : setRightVfs;
    setter((prev) => {
      let nextRoot = prev.root;
      for (const r of targets) {
        nextRoot = deleteNodeAtPath(nextRoot, r.relativePath);
      }
      return { ...prev, root: nextRoot };
    });
    flashNotice(
      targets.length === 1
        ? `Deleted ${targets[0].name} from ${side === 'left' ? 'Left' : 'Right'}`
        : `Deleted ${targets.length} items from ${side === 'left' ? 'Left' : 'Right'}`
    );
  };

  const handleExcludePattern = (target: 'file' | 'folder', pattern: string) => {
    setNameFilters((prev) => {
      const field = target === 'file' ? 'excludeFiles' : 'excludeFolders';
      const existing = splitMaskTokens(prev[field]);
      if (existing.some((t) => t.toLowerCase() === pattern.toLowerCase())) {
        return prev;
      }
      return {
        ...prev,
        [field]: [...existing, pattern].join('; '),
      };
    });
    setFiltersSuppressed(false);
    flashNotice(`Excluded ${pattern}`);
  };

  const handleCopySelectedPaths = async () => {
    if (selectedRows.length === 0) return;
    const text = selectedRows.map((r) => r.relativePath).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      flashNotice(
        selectedRows.length === 1
          ? `Copied path: ${selectedRows[0].relativePath}`
          : `Copied ${selectedRows.length} paths to clipboard`
      );
    } catch {
      flashNotice('Could not access clipboard');
    }
  };

  const handleCommitFileActionModal = async () => {
    if (!fileActionModal) return;
    const cleanName = fileActionModal.value.trim();
    if (!cleanName || /[\\/]/.test(cleanName)) {
      flashNotice('Enter a valid name without / or \\ characters');
      return;
    }

    if (fileActionModal.kind === 'rename') {
      const { row, side } = fileActionModal;
      const parts = row.relativePath.split('/').filter(Boolean);
      const parentPrefix = parts.slice(0, -1).join('/');
      const newRelPath = parentPrefix ? `${parentPrefix}/${cleanName}` : cleanName;
      if (newRelPath === row.relativePath) {
        setFileActionModal(null);
        return;
      }

      const doLeft = (side === 'left' || side === 'both') && Boolean(row.left);
      const doRight = (side === 'right' || side === 'both') && Boolean(row.right);

      if (isTauriDesktop()) {
        try {
          if (doLeft && leftVfs.nativePath) {
            await renameNativePath(
              joinNativePath(leftVfs.nativePath, row.relativePath),
              joinNativePath(leftVfs.nativePath, newRelPath)
            );
          }
          if (doRight && rightVfs.nativePath) {
            await renameNativePath(
              joinNativePath(rightVfs.nativePath, row.relativePath),
              joinNativePath(rightVfs.nativePath, newRelPath)
            );
          }
        } catch (err) {
          flashNotice(`Rename failed: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
      }

      if (doLeft) {
        setLeftVfs((prev) => ({
          ...prev,
          root: renameNodeAtPath(prev.root, row.relativePath, cleanName, prev.nativePath),
        }));
      }
      if (doRight) {
        setRightVfs((prev) => ({
          ...prev,
          root: renameNodeAtPath(prev.root, row.relativePath, cleanName, prev.nativePath),
        }));
      }
      setSelectedPaths(new Set([newRelPath]));
      setPrimaryPath(newRelPath);
      setFileActionModal(null);
      flashNotice(`Renamed ${row.name} → ${cleanName}`);
      return;
    }

    // Create New Folder
    const { parentRelativePath, side } = fileActionModal;
    const newRelPath = parentRelativePath ? `${parentRelativePath}/${cleanName}` : cleanName;
    const doLeft = side === 'left' || side === 'both';
    const doRight = side === 'right' || side === 'both';

    if (isTauriDesktop()) {
      try {
        if (doLeft && leftVfs.nativePath) {
          await createNativeDir(joinNativePath(leftVfs.nativePath, newRelPath));
        }
        if (doRight && rightVfs.nativePath) {
          await createNativeDir(joinNativePath(rightVfs.nativePath, newRelPath));
        }
      } catch (err) {
        flashNotice(`Create folder failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }

    if (doLeft) {
      setLeftVfs((prev) => ({
        ...prev,
        root: createFolderAtPath(prev.root, newRelPath),
      }));
    }
    if (doRight) {
      setRightVfs((prev) => ({
        ...prev,
        root: createFolderAtPath(prev.root, newRelPath),
      }));
    }
    if (parentRelativePath) {
      setCollapsed((prev) => {
        const next = new Set(prev);
        next.delete(parentRelativePath);
        return next;
      });
    }
    setSelectedPaths(new Set([newRelPath]));
    setPrimaryPath(newRelPath);
    setFileActionModal(null);
    flashNotice(`Created folder ${newRelPath}`);
  };

  const handleTouchTimestamps = async (mode: 'left-to-right' | 'right-to-left' | 'now') => {
    const fileRows = selectedRows.filter((r) => r.kind === 'file');
    if (fileRows.length === 0) {
      flashNotice('Select one or more files to touch timestamps');
      return;
    }

    const nowMs = Date.now();
    const updatesLeft: Array<{ rel: string; ms: number }> = [];
    const updatesRight: Array<{ rel: string; ms: number }> = [];

    for (const r of fileRows) {
      if (mode === 'left-to-right' && r.left && r.right) {
        updatesRight.push({ rel: r.relativePath, ms: r.left.modified });
      } else if (mode === 'right-to-left' && r.left && r.right) {
        updatesLeft.push({ rel: r.relativePath, ms: r.right.modified });
      } else if (mode === 'now') {
        if (r.left) updatesLeft.push({ rel: r.relativePath, ms: nowMs });
        if (r.right) updatesRight.push({ rel: r.relativePath, ms: nowMs });
      }
    }

    if (updatesLeft.length === 0 && updatesRight.length === 0) {
      flashNotice('Select paired files to sync timestamps');
      return;
    }

    if (isTauriDesktop()) {
      try {
        for (const u of updatesLeft) {
          if (leftVfs.nativePath) {
            await touchNativePath(joinNativePath(leftVfs.nativePath, u.rel), u.ms);
          }
        }
        for (const u of updatesRight) {
          if (rightVfs.nativePath) {
            await touchNativePath(joinNativePath(rightVfs.nativePath, u.rel), u.ms);
          }
        }
      } catch (err) {
        flashNotice(`Touch failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }

    if (updatesLeft.length > 0) {
      setLeftVfs((prev) => {
        let nextRoot = prev.root;
        for (const u of updatesLeft) {
          nextRoot = touchNodeAtPath(nextRoot, u.rel, u.ms);
        }
        return { ...prev, root: nextRoot };
      });
    }
    if (updatesRight.length > 0) {
      setRightVfs((prev) => {
        let nextRoot = prev.root;
        for (const u of updatesRight) {
          nextRoot = touchNodeAtPath(nextRoot, u.rel, u.ms);
        }
        return { ...prev, root: nextRoot };
      });
    }

    const total = Math.max(updatesLeft.length, updatesRight.length);
    if (mode === 'left-to-right') {
      flashNotice(`Synced Left timestamp → Right (${total} ${total === 1 ? 'file' : 'files'})`);
    } else if (mode === 'right-to-left') {
      flashNotice(`Synced Right timestamp → Left (${total} ${total === 1 ? 'file' : 'files'})`);
    } else {
      flashNotice(`Touched timestamp to now (${total} ${total === 1 ? 'file' : 'files'})`);
    }
  };

  const handleRevealInExplorer = async (row: ComparedRow, side: 'left' | 'right') => {
    const base = side === 'left' ? leftVfs.nativePath : rightVfs.nativePath;
    const fullPath = base
      ? joinNativePath(base, row.relativePath)
      : `${side === 'left' ? leftVfs.label : rightVfs.label}/${row.relativePath}`;

    if (isTauriDesktop() && base) {
      try {
        await revealNativeInExplorer(fullPath);
        flashNotice(`Opened in Explorer: ${row.name}`);
      } catch (err) {
        flashNotice(`Could not open Explorer: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    try {
      await navigator.clipboard.writeText(fullPath);
      flashNotice(`Desktop app opens Explorer — copied path: ${fullPath}`);
    } catch {
      flashNotice(`Path: ${fullPath}`);
    }
  };

  const handleSwapSides = () => {
    setLeftVfs(rightVfs);
    setRightVfs(leftVfs);
    flashNotice('Swapped Left and Right base folders');
  };

  const handleResetDemo = () => {
    const fresh = createSampleFolderPair();
    setLeftVfs(fresh.left);
    setRightVfs(fresh.right);
    setSelectedPaths(new Set());
    setPrimaryPath(null);
    setAnchorPath(null);
    flashNotice('Restored sample v2.3 vs v2.4 workspace');
  };

  const handleExportHtmlReport = () => {
    const html = generateFolderHtmlReport(leftVfs.label, rightVfs.label, visibleRows);
    downloadTextFile('opencompare-folder-report.html', html, 'text/html;charset=utf-8');
    flashNotice('Exported HTML folder comparison report');
  };

  /**
   * Background CRC32 / Binary content compare in cancelable chunks with live progress bar.
   * Uses parallel Rust rayon hashing on Tauri desktop and chunked async ArrayBuffer CRC32 in browser.
   */
  const runBackgroundContentCompare = async (selectedOnly = false) => {
    if (crcProgress?.running) return;

    const pairs: Array<{ path: string; left: VfsFile; right: VfsFile }> = [];
    const seen = new Set<string>();

    const collectFromRows = (rows: ComparedRow[]) => {
      for (const r of rows) {
        if (r.kind === 'folder') {
          collectFromRows(r.children);
        } else if (!seen.has(r.relativePath)) {
          const lf = resolveLeftFile(r.relativePath);
          const rf = resolveRightFile(r.relativePath);
          if (lf && rf) {
            seen.add(r.relativePath);
            pairs.push({ path: r.relativePath, left: lf, right: rf });
          }
        }
      }
    };

    if (selectedOnly && selectedRows.length > 0) {
      collectFromRows(selectedRows);
    } else {
      collectFromRows(rawRows);
    }

    if (pairs.length === 0) {
      flashNotice('No paired files available for content comparison.');
      return;
    }

    crcAbortRef.current = false;
    setCrcProgress({ running: true, processed: 0, total: pairs.length, mismatches: 0 });
    setCriteria((prev) => (prev.contentMode === 'crc' || prev.contentMode === 'binary' ? prev : { ...prev, contentMode: 'crc' }));

    const pendingLeftCrc = new Map<string, number>();
    const pendingRightCrc = new Map<string, number>();
    let processed = 0;
    let mismatches = 0;

    const flushPatches = () => {
      if (pendingLeftCrc.size > 0) {
        const snapshot = new Map(pendingLeftCrc);
        pendingLeftCrc.clear();
        setLeftVfs((prev) => ({ ...prev, root: patchFolderCrcValues(prev.root, snapshot) }));
      }
      if (pendingRightCrc.size > 0) {
        const snapshot = new Map(pendingRightCrc);
        pendingRightCrc.clear();
        setRightVfs((prev) => ({ ...prev, root: patchFolderCrcValues(prev.root, snapshot) }));
      }
    };

    const isDesktop = isTauriDesktop();
    const chunkSize = isDesktop ? 128 : 12;

    try {
      for (let i = 0; i < pairs.length; i += chunkSize) {
        if (crcAbortRef.current) break;
        const slice = pairs.slice(i, i + chunkSize);

        if (isDesktop) {
          const pathsToHash: string[] = [];
          const targets: Array<{ side: 'left' | 'right'; pairIdx: number }> = [];

          for (let j = 0; j < slice.length; j++) {
            const p = slice[j];
            if (p.left.crcComputed === false && p.left.nativePath) {
              pathsToHash.push(p.left.nativePath);
              targets.push({ side: 'left', pairIdx: j });
            }
            if (p.right.crcComputed === false && p.right.nativePath) {
              pathsToHash.push(p.right.nativePath);
              targets.push({ side: 'right', pairIdx: j });
            }
          }

          const leftCrcs = slice.map((p) => (p.left.crcComputed !== false ? p.left.crc32 : null));
          const rightCrcs = slice.map((p) => (p.right.crcComputed !== false ? p.right.crc32 : null));

          if (pathsToHash.length > 0) {
            const hashes = await hashNativeFilesBatch(pathsToHash);
            for (let k = 0; k < targets.length; k++) {
              const h = hashes[k];
              if (h === null || h === undefined) continue;
              const t = targets[k];
              const pair = slice[t.pairIdx];
              if (t.side === 'left') {
                leftCrcs[t.pairIdx] = h;
                pendingLeftCrc.set(pair.left.path, h);
              } else {
                rightCrcs[t.pairIdx] = h;
                pendingRightCrc.set(pair.right.path, h);
              }
            }
          }

          for (let j = 0; j < slice.length; j++) {
            const lc = leftCrcs[j];
            const rc = rightCrcs[j];
            if (slice[j].left.size !== slice[j].right.size || (lc !== null && rc !== null && lc !== rc)) {
              mismatches++;
            }
          }
        } else {
          // Browser chunked streaming CRC32 calculation without blocking the UI thread
          for (let j = 0; j < slice.length; j++) {
            if (crcAbortRef.current) break;
            const pair = slice[j];
            let lCrc = pair.left.crcComputed !== false ? pair.left.crc32 : null;
            let rCrc = pair.right.crcComputed !== false ? pair.right.crc32 : null;

            if (lCrc === null) {
              if (pair.left.browserFile) {
                const buf = new Uint8Array(await pair.left.browserFile.arrayBuffer());
                lCrc = computeCrc32Bytes(buf);
                pendingLeftCrc.set(pair.left.path, lCrc);
              } else if (pair.left.binaryContent) {
                lCrc = computeCrc32Bytes(pair.left.binaryContent);
                pendingLeftCrc.set(pair.left.path, lCrc);
              }
            }
            if (rCrc === null) {
              if (pair.right.browserFile) {
                const buf = new Uint8Array(await pair.right.browserFile.arrayBuffer());
                rCrc = computeCrc32Bytes(buf);
                pendingRightCrc.set(pair.right.path, rCrc);
              } else if (pair.right.binaryContent) {
                rCrc = computeCrc32Bytes(pair.right.binaryContent);
                pendingRightCrc.set(pair.right.path, rCrc);
              }
            }
            if (pair.left.size !== pair.right.size || (lCrc !== null && rCrc !== null && lCrc !== rCrc)) {
              mismatches++;
            }
          }
        }

        processed = Math.min(pairs.length, i + slice.length);
        setCrcProgress({ running: true, processed, total: pairs.length, mismatches });

        // Flush VFS updates periodically so large folders show live results without thrashing
        if (pendingLeftCrc.size + pendingRightCrc.size >= 400) {
          flushPatches();
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      flushPatches();
      if (crcAbortRef.current) {
        flashNotice(`Content compare canceled (${processed.toLocaleString()} / ${pairs.length.toLocaleString()} checked)`);
      } else {
        flashNotice(
          `CRC32 content compare complete: ${pairs.length.toLocaleString()} pairs checked · ${mismatches.toLocaleString()} differing`
        );
      }
    } catch (err) {
      flushPatches();
      flashNotice(`Content compare failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCrcProgress(null);
    }
  };

  // Beyond Compare compatible keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (rulesOpen || saveModalOpen) return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && !e.shiftKey && key === 'f') {
        e.preventDefault();
        setQuickSearchOpen(true);
        requestAnimationFrame(() => {
          quickSearchInputRef.current?.focus();
          quickSearchInputRef.current?.select();
        });
        return;
      }

      if (e.altKey && key === 'm') {
        e.preventDefault();
        filterInputRef.current?.focus();
        filterInputRef.current?.select();
        return;
      }

      if (e.key === 'F3' && quickSearchOpen && quickSearchMatches.length > 0) {
        e.preventDefault();
        jumpQuickSearch(e.shiftKey ? -1 : 1);
        return;
      }

      if (e.key === 'F7') {
        e.preventDefault();
        jumpFolderDiff(e.shiftKey ? -1 : 1);
        return;
      }
      if (e.key === 'F4') {
        e.preventDefault();
        if (selectedRow?.kind === 'file') {
          onOpenFilePair(
            resolveLeftFile(selectedRow.relativePath),
            resolveRightFile(selectedRow.relativePath),
            selectedRow.relativePath
          );
        } else if (selectedRow?.kind === 'folder') {
          toggleCollapse(selectedRow.relativePath);
        }
        return;
      }
      if (e.key === 'F5') {
        e.preventDefault();
        if (isTauriDesktop() && (leftVfs.nativePath || rightVfs.nativePath)) {
          if (leftVfs.nativePath) void loadNativePath('left', leftVfs.nativePath);
          if (rightVfs.nativePath) void loadNativePath('right', rightVfs.nativePath);
        } else {
          flashNotice('Comparison refreshed');
        }
        return;
      }
      if (e.key === 'Escape') {
        if (contextMenu) {
          e.preventDefault();
          setContextMenu(null);
          return;
        }
        if (quickSearchOpen) {
          e.preventDefault();
          setQuickSearchOpen(false);
          setQuickSearchQuery('');
          return;
        }
        if (selectedPaths.size > 0 && !isTyping) {
          e.preventDefault();
          setSelectedPaths(new Set());
          setPrimaryPath(null);
          setAnchorPath(null);
          return;
        }
      }

      if (isTyping) return;

      if (mod && key === 'a') {
        e.preventDefault();
        setSelectedPaths(new Set(flattenedDisplayList.map((r) => r.relativePath)));
        if (flattenedDisplayList.length > 0) {
          setPrimaryPath(flattenedDisplayList[0].relativePath);
          setAnchorPath(flattenedDisplayList[0].relativePath);
        }
        return;
      }

      if ((mod && key === 'n') || (e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        jumpFolderDiff(1);
      } else if ((mod && key === 'p') || (e.altKey && e.key === 'ArrowUp')) {
        e.preventDefault();
        jumpFolderDiff(-1);
      } else if ((mod && key === 'r') || (e.altKey && e.key === 'ArrowRight')) {
        e.preventDefault();
        void handleCopyToRight();
      } else if ((mod && key === 'l') || (e.altKey && e.key === 'ArrowLeft')) {
        e.preventDefault();
        void handleCopyToLeft();
      } else if (mod && key === '1') {
        e.preventDefault();
        setDisplayFilter('all');
      } else if (mod && key === '2') {
        e.preventDefault();
        setDisplayFilter('diffs');
      } else if (mod && key === '3') {
        e.preventDefault();
        setDisplayFilter('same');
      } else if (mod && key === 'd') {
        e.preventDefault();
        setIgnoreUnimportant((v) => !v);
      } else if (mod && e.shiftKey && key === 'f') {
        e.preventDefault();
        setFlatten((v) => !v);
      } else if (e.key === 'Enter' && selectedRow) {
        e.preventDefault();
        if (selectedRow.kind === 'file') {
          onOpenFilePair(
            resolveLeftFile(selectedRow.relativePath),
            resolveRightFile(selectedRow.relativePath),
            selectedRow.relativePath
          );
        } else {
          toggleCollapse(selectedRow.relativePath);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      {/* Hidden native inputs for real local folders & snapshots */}
      <input
        ref={leftDirInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => handleLoadDirectory('left', e)}
      />
      <input
        ref={rightDirInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => handleLoadDirectory('right', e)}
      />
      <input
        ref={leftSnapInputRef}
        type="file"
        accept=".json,.ocss.json"
        className="hidden"
        onChange={(e) => handleLoadSnapshot('left', e)}
      />
      <input
        ref={rightSnapInputRef}
        type="file"
        accept=".json,.ocss.json"
        className="hidden"
        onChange={(e) => handleLoadSnapshot('right', e)}
      />

      {/* Bar 1: Unified Compact Beyond Compare-Style Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-1 dark:border-slate-800 dark:bg-slate-900">
        {/* Left: Display Filter Split-Buttons + Navigation + View Toggles + File Actions */}
        <div className="flex flex-wrap items-center gap-1">
          {/* Beyond Compare DropDown Display Filter: [ * All ] [ ≠ Diffs ▾ ] */}
          <div ref={displayMenuRef} className="relative flex items-center">
            <button
              type="button"
              onClick={() => setDisplayFilter('all')}
              title={`Show All (${stats.totalFiles}) — Ctrl+1`}
              className={`flex h-7 items-center gap-1 rounded-l border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                displayFilter === 'all'
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <span className="font-mono text-xs font-bold leading-none">*</span>
              <span>All</span>
            </button>
            <button
              type="button"
              onClick={() => setDisplayFilter(displayFilter === 'diffs' ? 'all' : 'diffs')}
              title="Show Differences Only (Ctrl+2)"
              className={`flex h-7 items-center gap-1 border-y border-r px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                displayFilter !== 'all'
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <span className="font-mono text-xs font-bold leading-none text-red-600 dark:text-red-400">
                {displayFilter === 'same' ? '=' : '≠'}
              </span>
              <span>
                {displayFilter === 'same'
                  ? 'Same'
                  : displayFilter === 'orphans'
                    ? 'Orphans'
                    : displayFilter === 'newer'
                      ? 'Newer'
                      : 'Diffs'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDisplayMenuOpen((v) => !v)}
              aria-expanded={displayMenuOpen}
              aria-label="More display filters"
              title="Display filter options (All, Diffs, Same, Orphans, Newer)"
              className={`flex h-7 items-center justify-center rounded-r border-y border-r px-1 text-slate-600 transition-colors ${
                displayFilter !== 'all'
                  ? 'border-blue-600 bg-blue-50/70 text-blue-700 hover:bg-blue-100 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-300 bg-white hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <ChevronDown className="h-3 w-3" />
            </button>

            {displayMenuOpen && (
              <div className="absolute top-full left-0 z-30 mt-1 w-48 rounded-md border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                {(
                  [
                    { id: 'all', symbol: '*', label: 'Show All', count: stats.totalFiles },
                    {
                      id: 'diffs',
                      symbol: '≠',
                      label: 'Show Differences',
                      count: stats.different + stats.leftOrphans + stats.rightOrphans,
                    },
                    { id: 'same', symbol: '=', label: 'Show Same', count: stats.same },
                    {
                      id: 'orphans',
                      symbol: '+',
                      label: 'Show Orphans',
                      count: stats.leftOrphans + stats.rightOrphans,
                    },
                    { id: 'newer', symbol: '>', label: 'Show Newer Only', count: stats.different },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setDisplayFilter(opt.id);
                      setDisplayMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between px-2.5 py-1 text-left text-xs ${
                      displayFilter === opt.id
                        ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="inline-block w-3 text-center font-mono font-bold">
                        {opt.symbol}
                      </span>
                      {opt.label}
                    </span>
                    <span className="font-mono text-[11px] opacity-65 tabular-nums">{opt.count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

          {/* Prev / Next Diff */}
          <button
            type="button"
            onClick={() => jumpFolderDiff(-1)}
            disabled={diffPaths.length === 0}
            title="Previous Difference (Shift+F7 / Ctrl+P)"
            aria-label="Previous Difference"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => jumpFolderDiff(1)}
            disabled={diffPaths.length === 0}
            title="Next Difference (F7 / Ctrl+N)"
            aria-label="Next Difference"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>

          {/* Compact View Toggles */}
          <button
            type="button"
            onClick={() => setIgnoreUnimportant((v) => !v)}
            title="Ignore Unimportant Differences (Ctrl+D)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
              ignoreUnimportant
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <EyeOff className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Minor</span>
          </button>
          <button
            type="button"
            onClick={() => setFlatten((v) => !v)}
            title="Flatten Folders (Ctrl+Shift+F)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
              flatten
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Flatten</span>
          </button>
          <button
            type="button"
            onClick={expandAll}
            title="Expand All Folders"
            aria-label="Expand All Folders"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ChevronsUpDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={collapseAll}
            title="Collapse All Folders"
            aria-label="Collapse All Folders"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ChevronsDownUp className="h-3.5 w-3.5" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

          {/* Inline File Actions (Supports single or multi-select batch ops) */}
          <button
            type="button"
            disabled={selectedLeftRows.length === 0}
            onClick={() => void handleCopyToRight()}
            title="Copy selected item(s) to Right (Ctrl+R)"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap tabular-nums"
          >
            <span className="hidden xl:inline">
              Copy{selectedLeftRows.length > 1 ? ` (${selectedLeftRows.length})` : ''}
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={selectedRightRows.length === 0}
            onClick={() => void handleCopyToLeft()}
            title="Copy selected item(s) to Left (Ctrl+L)"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap tabular-nums"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">
              Copy{selectedRightRows.length > 1 ? ` (${selectedRightRows.length})` : ''}
            </span>
          </button>
          <button
            type="button"
            disabled={!selectedRow || selectedRow.kind !== 'file'}
            onClick={() => {
              if (selectedRow && selectedRow.kind === 'file') {
                onOpenFilePair(
                  resolveLeftFile(selectedRow.relativePath),
                  resolveRightFile(selectedRow.relativePath),
                  selectedRow.relativePath
                );
              }
            }}
            title="Open File Diff (Enter or F4)"
            className="flex h-7 items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 text-[11px] font-medium text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60 whitespace-nowrap"
          >
            <FileDiff className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Diff</span>
          </button>
          <button
            type="button"
            disabled={selectedLeftRows.length === 0}
            onClick={() => void handleDeleteSide('left')}
            title="Delete selected item(s) from Left"
            className="flex h-7 items-center gap-0.5 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-600 hover:border-red-300 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 whitespace-nowrap tabular-nums"
          >
            <Trash2 className="h-3 w-3" />
            <span>L{selectedLeftRows.length > 1 ? ` (${selectedLeftRows.length})` : ''}</span>
          </button>
          <button
            type="button"
            disabled={selectedRightRows.length === 0}
            onClick={() => void handleDeleteSide('right')}
            title="Delete selected item(s) from Right"
            className="flex h-7 items-center gap-0.5 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-600 hover:border-red-300 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 whitespace-nowrap tabular-nums"
          >
            <Trash2 className="h-3 w-3" />
            <span>R{selectedRightRows.length > 1 ? ` (${selectedRightRows.length})` : ''}</span>
          </button>
        </div>

        {/* Right: Compact Inline Mask Combobox + Name Filters Popup + Rules + Report + Save */}
        <div className="flex flex-wrap items-center gap-1">
          <CompactMaskControl
            filters={nameFilters}
            onChangeFilters={setNameFilters}
            suppressed={filtersSuppressed}
            onToggleSuppressed={() => setFiltersSuppressed((v) => !v)}
            onOpenFilterDialog={() => {
              setRulesInitialTab('name-filters');
              setRulesOpen(true);
            }}
            extensions={workspaceExtensions}
            matchedFiles={stats.totalFiles}
            totalFiles={totalUnfilteredFiles}
            inputRef={filterInputRef}
          />

          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

          <button
            type="button"
            onClick={() => {
              setQuickSearchOpen((v) => {
                const next = !v;
                if (next) {
                  requestAnimationFrame(() => {
                    quickSearchInputRef.current?.focus();
                    quickSearchInputRef.current?.select();
                  });
                }
                return next;
              });
            }}
            title="Quick Filename Search (Ctrl+F)"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
              quickSearchOpen
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Find</span>
          </button>

          <button
            type="button"
            disabled={crcProgress?.running}
            onClick={() => void runBackgroundContentCompare(false)}
            title="Run background CRC32 / Binary content compare across paired files"
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
              crcProgress?.running || criteria.contentMode === 'crc' || criteria.contentMode === 'binary'
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {crcProgress?.running ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Binary className="h-3.5 w-3.5" />
            )}
            <span className="hidden xl:inline">CRC</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setRulesInitialTab('comparison');
              setRulesOpen(true);
            }}
            title="Session Settings & Comparison Rules"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Rules</span>
          </button>

          {isTauriDesktop() && (
            <button
              type="button"
              onClick={() => setAutoReload((v) => !v)}
              title="Automatically reload Left/Right folders when files change on disk"
              className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                autoReload
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Radio className={`h-3.5 w-3.5 ${autoReload ? 'animate-pulse text-emerald-600 dark:text-emerald-400' : ''}`} />
              <span className="hidden 2xl:inline">Watch</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportHtmlReport}
            title="Export HTML Comparison Report"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            <FileOutput className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Report</span>
          </button>

          {onSaveSession && (
            <button
              type="button"
              onClick={() => setSaveModalOpen(true)}
              title="Save session including folder and file include/exclude filters"
              className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Save</span>
            </button>
          )}
        </div>
      </div>

      {/* Bar 2: Ultra-Slim Dual Base Folder Path Bar (Editable on Desktop) */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 border-b border-slate-200 bg-white px-3 py-1 dark:border-slate-800 dark:bg-slate-950">
        {/* Left Path (Drop Target) */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setDragOverSide('left');
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setDragOverSide((prev) => (prev === 'left' ? null : prev));
            }
          }}
          onDrop={(e) => void handleDropFolder('left', e)}
          className={`flex min-w-0 items-center gap-1 rounded transition-colors ${
            dragOverSide === 'left' ? 'ring-2 ring-blue-500/70 bg-blue-50/40 dark:bg-blue-950/30' : ''
          }`}
        >
          <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 focus-within:border-blue-500 dark:border-slate-800 dark:bg-slate-900">
            {scanningSide === 'left' ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-500" />
            )}
            <input
              type="text"
              value={leftPathInput}
              readOnly={!isTauriDesktop()}
              onChange={(e) => setLeftPathInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && isTauriDesktop()) {
                  e.preventDefault();
                  void loadNativePath('left', leftPathInput);
                }
              }}
              placeholder="C:\path\to\left-folder"
              title={
                isTauriDesktop()
                  ? 'Type or paste a folder path and press Enter, or click Browse'
                  : leftVfs.label
              }
              className="min-w-0 flex-1 bg-transparent font-mono text-xs text-slate-800 focus:outline-none dark:text-slate-200"
            />
          </div>
          {isTauriDesktop() && (
            <RecentPathsDropdown
              currentPath={leftVfs.nativePath}
              align="left"
              disabled={scanningSide !== null}
              onSelectPath={(p) => void loadNativePath('left', p)}
            />
          )}
          {isTauriDesktop() && leftVfs.nativePath && (
            <button
              type="button"
              onClick={() => void loadNativePath('left', leftVfs.nativePath!)}
              disabled={scanningSide !== null}
              className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Rescan Left folder from disk"
              aria-label="Rescan Left folder"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanningSide === 'left' ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleBrowseFolder('left')}
            disabled={scanningSide !== null}
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Browse a local folder for Left pane"
            aria-label="Browse Left folder"
          >
            <FolderUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              downloadTextFile(
                `${leftVfs.root.name || 'left'}.ocss.json`,
                serializeSnapshot(leftVfs),
                'application/json'
              );
              flashNotice('Saved Left folder snapshot (.ocss.json)');
            }}
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Save Snapshot (.ocss.json) of Left folder"
            aria-label="Save Left snapshot"
          >
            <Camera className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => leftSnapInputRef.current?.click()}
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Load saved Snapshot on Left side"
            aria-label="Load Left snapshot"
          >
            <FileInput className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Center Swap & Reset */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleSwapSides}
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Swap Left and Right sides"
            aria-label="Swap sides"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleResetDemo}
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Reload sample workspace"
            aria-label="Reload sample workspace"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Right Path (Drop Target) */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setDragOverSide('right');
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setDragOverSide((prev) => (prev === 'right' ? null : prev));
            }
          }}
          onDrop={(e) => void handleDropFolder('right', e)}
          className={`flex min-w-0 items-center gap-1 rounded transition-colors ${
            dragOverSide === 'right' ? 'ring-2 ring-blue-500/70 bg-blue-50/40 dark:bg-blue-950/30' : ''
          }`}
        >
          <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 focus-within:border-blue-500 dark:border-slate-800 dark:bg-slate-900">
            {scanningSide === 'right' ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-500" />
            )}
            <input
              type="text"
              value={rightPathInput}
              readOnly={!isTauriDesktop()}
              onChange={(e) => setRightPathInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && isTauriDesktop()) {
                  e.preventDefault();
                  void loadNativePath('right', rightPathInput);
                }
              }}
              placeholder="C:\path\to\right-folder"
              title={
                isTauriDesktop()
                  ? 'Type or paste a folder path and press Enter, or click Browse'
                  : rightVfs.label
              }
              className="min-w-0 flex-1 bg-transparent font-mono text-xs text-slate-800 focus:outline-none dark:text-slate-200"
            />
          </div>
          {isTauriDesktop() && (
            <RecentPathsDropdown
              currentPath={rightVfs.nativePath}
              align="right"
              disabled={scanningSide !== null}
              onSelectPath={(p) => void loadNativePath('right', p)}
            />
          )}
          {isTauriDesktop() && rightVfs.nativePath && (
            <button
              type="button"
              onClick={() => void loadNativePath('right', rightVfs.nativePath!)}
              disabled={scanningSide !== null}
              className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Rescan Right folder from disk"
              aria-label="Rescan Right folder"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanningSide === 'right' ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleBrowseFolder('right')}
            disabled={scanningSide !== null}
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Browse a local folder for Right pane"
            aria-label="Browse Right folder"
          >
            <FolderUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              downloadTextFile(
                `${rightVfs.root.name || 'right'}.ocss.json`,
                serializeSnapshot(rightVfs),
                'application/json'
              );
              flashNotice('Saved Right folder snapshot (.ocss.json)');
            }}
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Save Snapshot (.ocss.json) of Right folder"
            aria-label="Save Right snapshot"
          >
            <Camera className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => rightSnapInputRef.current?.click()}
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Load saved Snapshot on Right side"
            aria-label="Load Right snapshot"
          >
            <FileInput className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Quick Filename Search Bar (Ctrl+F) */}
      {quickSearchOpen && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-amber-50/50 px-3 py-1 text-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
            <input
              ref={quickSearchInputRef}
              type="text"
              value={quickSearchQuery}
              onChange={(e) => {
                const next = e.target.value;
                setQuickSearchQuery(next);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  jumpQuickSearch(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setQuickSearchOpen(false);
                  setQuickSearchQuery('');
                }
              }}
              placeholder="Jump to filename or path… (Enter for next, Shift+Enter for prev)"
              aria-label="Quick filename search"
              className="h-6 min-w-0 max-w-md flex-1 rounded border border-slate-300 bg-white px-2 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <span className="min-w-[68px] text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {quickSearchTrimmed
                ? quickSearchMatches.length > 0
                  ? `${Math.min(quickSearchIdx + 1, quickSearchMatches.length)} / ${quickSearchMatches.length}`
                  : '0 matches'
                : ''}
            </span>
            <button
              type="button"
              disabled={quickSearchMatches.length === 0}
              onClick={() => jumpQuickSearch(-1)}
              title="Previous match (Shift+Enter)"
              aria-label="Previous match"
              className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <ArrowUp className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={quickSearchMatches.length === 0}
              onClick={() => jumpQuickSearch(1)}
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
              setQuickSearchOpen(false);
              setQuickSearchQuery('');
            }}
            title="Close search (Esc)"
            aria-label="Close filename search"
            className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Background CRC / Binary Compare Progress Bar */}
      {crcProgress && (
        <div className="flex items-center gap-3 border-b border-blue-200 bg-blue-50/80 px-3 py-1 text-[11px] text-blue-900 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-blue-200">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
          <span className="shrink-0 font-medium tabular-nums">
            CRC32 content compare: {crcProgress.processed.toLocaleString()} / {crcProgress.total.toLocaleString()} files (
            {Math.round((crcProgress.processed / Math.max(1, crcProgress.total)) * 100)}%)
          </span>
          <div className="h-1.5 min-w-[80px] flex-1 overflow-hidden rounded-full bg-blue-200/80 dark:bg-blue-900/60">
            <div
              className="h-full rounded-full bg-blue-600 transition-all duration-150 dark:bg-blue-400"
              style={{
                width: `${Math.min(100, Math.round((crcProgress.processed / Math.max(1, crcProgress.total)) * 100))}%`,
              }}
            />
          </div>
          <span className="hidden shrink-0 text-blue-700 sm:inline dark:text-blue-300 tabular-nums">
            {crcProgress.mismatches.toLocaleString()} differing
          </span>
          <button
            type="button"
            onClick={() => {
              crcAbortRef.current = true;
            }}
            className="shrink-0 rounded border border-blue-300 bg-white px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-700 dark:bg-slate-900 dark:text-blue-300 dark:hover:bg-blue-900/60"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Virtualized Synchronized Split Tree Grid with Drag-and-Drop & Context Menu */}
      <div
        ref={tableScrollRef}
        onScroll={handleTableScroll}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          const rect = e.currentTarget.getBoundingClientRect();
          const side: 'left' | 'right' = e.clientX < rect.left + rect.width / 2 ? 'left' : 'right';
          if (dragOverSide !== side) setDragOverSide(side);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDragOverSide(null);
          }
        }}
        onDrop={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const side: 'left' | 'right' = e.clientX < rect.left + rect.width / 2 ? 'left' : 'right';
          void handleDropFolder(side, e);
        }}
        className="relative flex-1 overflow-auto"
      >
        {dragOverSide && (
          <div className="pointer-events-none sticky inset-0 z-20 grid h-full w-full grid-cols-2">
            <div
              className={`flex items-center justify-center transition-colors ${
                dragOverSide === 'left'
                  ? 'border-2 border-dashed border-blue-500 bg-blue-500/10'
                  : 'bg-transparent'
              }`}
            >
              {dragOverSide === 'left' && (
                <div className="rounded-md border border-blue-500 bg-white/95 px-4 py-2 text-xs font-semibold text-blue-700 shadow-md dark:bg-slate-900/95 dark:text-blue-300">
                  Drop folder to load Left pane
                </div>
              )}
            </div>
            <div
              className={`flex items-center justify-center transition-colors ${
                dragOverSide === 'right'
                  ? 'border-2 border-dashed border-blue-500 bg-blue-500/10'
                  : 'bg-transparent'
              }`}
            >
              {dragOverSide === 'right' && (
                <div className="rounded-md border border-blue-500 bg-white/95 px-4 py-2 text-xs font-semibold text-blue-700 shadow-md dark:bg-slate-900/95 dark:text-blue-300">
                  Drop folder to load Right pane
                </div>
              )}
            </div>
          </div>
        )}

        <table className="w-full table-fixed border-collapse text-left text-xs">
          <colgroup>
            <col style={{ width: `${(62 * splitPercent) / 100}%` }} />
            <col style={{ width: '8%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '4%' }} />
            <col style={{ width: `${(62 * (100 - splitPercent)) / 100}%` }} />
            <col style={{ width: '8%' }} />
            <col style={{ width: '9%' }} />
          </colgroup>
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <tr>
              <th
                aria-sort={sortBy === 'name' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                className="px-3 py-1.5"
              >
                <button
                  type="button"
                  onClick={() => toggleColumnSort('name')}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Name
                  {sortBy === 'name' &&
                    (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-blue-600 dark:text-blue-400" /> : <ArrowDown className="h-3 w-3 text-blue-600 dark:text-blue-400" />)}
                </button>
              </th>
              <th
                aria-sort={sortBy === 'size' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                className="px-2 py-1.5 text-right"
              >
                <button
                  type="button"
                  onClick={() => toggleColumnSort('size')}
                  className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  {sortBy === 'size' &&
                    (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-blue-600 dark:text-blue-400" /> : <ArrowDown className="h-3 w-3 text-blue-600 dark:text-blue-400" />)}
                  Size
                </button>
              </th>
              <th
                aria-sort={sortBy === 'modified' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                className="px-2 py-1.5"
              >
                <button
                  type="button"
                  onClick={() => toggleColumnSort('modified')}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Modified
                  {sortBy === 'modified' &&
                    (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-blue-600 dark:text-blue-400" /> : <ArrowDown className="h-3 w-3 text-blue-600 dark:text-blue-400" />)}
                </button>
              </th>
              <th
                aria-sort={sortBy === 'status' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                className="relative border-x border-slate-200 px-1 py-1.5 text-center dark:border-slate-800"
              >
                <div
                  onMouseDown={handleStartSplitResize}
                  onDoubleClick={() => setSplitPercent(50)}
                  title="Drag to resize Left / Right panes (double-click to reset 50/50)"
                  className="absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize hover:bg-blue-500/40"
                />
                <button
                  type="button"
                  onClick={() => toggleColumnSort('status')}
                  title="Sort by Diff Status"
                  className="inline-flex items-center justify-center gap-0.5 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Diff
                  {sortBy === 'status' &&
                    (sortDir === 'asc' ? <ArrowUp className="h-2.5 w-2.5 text-blue-600 dark:text-blue-400" /> : <ArrowDown className="h-2.5 w-2.5 text-blue-600 dark:text-blue-400" />)}
                </button>
                <div
                  onMouseDown={handleStartSplitResize}
                  onDoubleClick={() => setSplitPercent(50)}
                  title="Drag to resize Left / Right panes (double-click to reset 50/50)"
                  className="absolute inset-y-0 -right-1 z-20 w-2 cursor-col-resize hover:bg-blue-500/40"
                />
              </th>
              <th className="px-3 py-1.5">
                <button
                  type="button"
                  onClick={() => toggleColumnSort('name')}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Name
                  {sortBy === 'name' &&
                    (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-blue-600 dark:text-blue-400" /> : <ArrowDown className="h-3 w-3 text-blue-600 dark:text-blue-400" />)}
                </button>
              </th>
              <th className="px-2 py-1.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleColumnSort('size')}
                  className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  {sortBy === 'size' &&
                    (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-blue-600 dark:text-blue-400" /> : <ArrowDown className="h-3 w-3 text-blue-600 dark:text-blue-400" />)}
                  Size
                </button>
              </th>
              <th className="px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => toggleColumnSort('modified')}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Modified
                  {sortBy === 'modified' &&
                    (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-blue-600 dark:text-blue-400" /> : <ArrowDown className="h-3 w-3 text-blue-600 dark:text-blue-400" />)}
                </button>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {flattenedDisplayList.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                  <div>No items match the current display filter or file mask.</div>
                  {(hasActiveNameFilters(nameFilters) || displayFilter !== 'all') && (
                    <button
                      type="button"
                      onClick={() => {
                        setNameFilters({
                          includeFiles: '',
                          excludeFiles: '',
                          includeFolders: '',
                          excludeFolders: '',
                        });
                        setDisplayFilter('all');
                      }}
                      className="mt-3 rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      Clear All Filters
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              (() => {
                const total = flattenedDisplayList.length;
                const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN_ROWS);
                const endIdx = Math.min(
                  total,
                  Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN_ROWS
                );
                const topSpacer = startIdx * ROW_HEIGHT;
                const bottomSpacer = Math.max(0, (total - endIdx) * ROW_HEIGHT);
                const slice = flattenedDisplayList.slice(startIdx, endIdx);

                return (
                  <>
                    {topSpacer > 0 && (
                      <tr aria-hidden="true">
                        <td colSpan={7} style={{ height: `${topSpacer}px`, padding: 0, border: 0 }} />
                      </tr>
                    )}
                    {slice.map((row) => (
                      <VirtualizedFolderRow
                        key={row.id}
                        row={row}
                        isSelected={selectedPaths.has(row.relativePath)}
                        isSearchMatch={quickSearchMatchSet.has(row.relativePath)}
                        searchQuery={quickSearchTrimmed}
                        isCollapsed={collapsed.has(row.relativePath)}
                        ignoreUnimportant={ignoreUnimportant}
                        onSelect={handleSelectRow}
                        onContextMenu={handleRowContextMenu}
                        onDoubleClick={handleRowDoubleClick}
                        onToggleCollapse={toggleCollapse}
                      />
                    ))}
                    {bottomSpacer > 0 && (
                      <tr aria-hidden="true">
                        <td colSpan={7} style={{ height: `${bottomSpacer}px`, padding: 0, border: 0 }} />
                      </tr>
                    )}
                  </>
                );
              })()
            )}
          </tbody>
        </table>
      </div>

      {/* Beyond Compare-Style Right-Click Row Context Menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          role="menu"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="fixed z-50 max-h-[82vh] w-60 overflow-y-auto rounded-md border border-slate-200 bg-white py-1 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-900"
        >
          {selectedRows.length === 1 && contextMenu.row.kind === 'file' && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const r = contextMenu.row;
                setContextMenu(null);
                onOpenFilePair(
                  resolveLeftFile(r.relativePath),
                  resolveRightFile(r.relativePath),
                  r.relativePath
                );
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left font-medium text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/60"
            >
              <span className="flex items-center gap-2">
                <FileDiff className="h-3.5 w-3.5" />
                Open Diff
              </span>
              <span className="font-mono text-[10px] opacity-60">Enter</span>
            </button>
          )}
          {selectedRows.length === 1 && contextMenu.row.kind === 'folder' && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                toggleCollapse(contextMenu.row.relativePath);
                setContextMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {collapsed.has(contextMenu.row.relativePath) ? (
                <ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
              {collapsed.has(contextMenu.row.relativePath) ? 'Expand Folder' : 'Collapse Folder'}
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            disabled={selectedLeftRows.length === 0}
            onClick={() => {
              setContextMenu(null);
              void handleCopyToRight();
            }}
            className="flex w-full items-center justify-between px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <span className="flex items-center gap-2">
              <ArrowRight className="h-3.5 w-3.5" />
              Copy to Right{selectedLeftRows.length > 1 ? ` (${selectedLeftRows.length})` : ''}
            </span>
            <span className="font-mono text-[10px] opacity-60">Ctrl+R</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={selectedRightRows.length === 0}
            onClick={() => {
              setContextMenu(null);
              void handleCopyToLeft();
            }}
            className="flex w-full items-center justify-between px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <span className="flex items-center gap-2">
              <ArrowLeft className="h-3.5 w-3.5" />
              Copy to Left{selectedRightRows.length > 1 ? ` (${selectedRightRows.length})` : ''}
            </span>
            <span className="font-mono text-[10px] opacity-60">Ctrl+L</span>
          </button>

          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

          {/* Rename, New Folder & Touch Timestamps */}
          {selectedRows.length === 1 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const r = contextMenu.row;
                setContextMenu(null);
                setFileActionModal({
                  kind: 'rename',
                  row: r,
                  side: r.left && r.right ? 'both' : r.left ? 'left' : 'right',
                  value: r.name,
                });
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Pencil className="h-3.5 w-3.5" />
              Rename…
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const r = contextMenu.row;
              const parentRel =
                r.kind === 'folder'
                  ? r.relativePath
                  : r.relativePath.split('/').slice(0, -1).join('/');
              setContextMenu(null);
              setFileActionModal({
                kind: 'new-folder',
                parentRelativePath: parentRel,
                side: r.left && r.right ? 'both' : r.left ? 'left' : 'right',
                value: 'new-folder',
              });
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New Folder…
          </button>

          {selectedRows.some((r) => r.kind === 'file' && r.left && r.right) && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setContextMenu(null);
                  void handleTouchTimestamps('left-to-right');
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Clock className="h-3.5 w-3.5" />
                Touch: Copy Left Time → Right
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setContextMenu(null);
                  void handleTouchTimestamps('right-to-left');
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Clock className="h-3.5 w-3.5" />
                Touch: Copy Right Time → Left
              </button>
            </>
          )}

          {selectedRows.some((r) => r.kind === 'file') && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                void handleTouchTimestamps('now');
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Clock className="h-3.5 w-3.5" />
              Touch: Set Modified to Now
            </button>
          )}

          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

          <button
            type="button"
            role="menuitem"
            disabled={selectedLeftRows.length === 0}
            onClick={() => {
              setContextMenu(null);
              void handleDeleteSide('left');
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-red-600 hover:bg-red-50 disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-950/50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete from Left{selectedLeftRows.length > 1 ? ` (${selectedLeftRows.length})` : ''}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={selectedRightRows.length === 0}
            onClick={() => {
              setContextMenu(null);
              void handleDeleteSide('right');
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-red-600 hover:bg-red-50 disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-950/50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete from Right{selectedRightRows.length > 1 ? ` (${selectedRightRows.length})` : ''}
          </button>

          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const r = contextMenu.row;
              setContextMenu(null);
              handleExcludePattern(r.kind === 'folder' ? 'folder' : 'file', r.name);
            }}
            className="flex w-full items-center gap-2 truncate px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FilterX className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              Exclude {contextMenu.row.kind === 'folder' ? `${contextMenu.row.name}/` : contextMenu.row.name}
            </span>
          </button>

          {contextMenu.row.kind === 'file' && contextMenu.row.name.includes('.') && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const ext = contextMenu.row.name.slice(contextMenu.row.name.lastIndexOf('.'));
                setContextMenu(null);
                handleExcludePattern('file', `*${ext}`);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <FilterX className="h-3.5 w-3.5 shrink-0" />
              <span>
                Exclude *{contextMenu.row.name.slice(contextMenu.row.name.lastIndexOf('.'))}
              </span>
            </button>
          )}

          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

          {selectedRows.length === 1 && contextMenu.row.left && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const r = contextMenu.row;
                setContextMenu(null);
                void handleRevealInExplorer(r, 'left');
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Open Left in Explorer
            </button>
          )}
          {selectedRows.length === 1 && contextMenu.row.right && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const r = contextMenu.row;
                setContextMenu(null);
                void handleRevealInExplorer(r, 'right');
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Open Right in Explorer
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            disabled={crcProgress?.running}
            onClick={() => {
              setContextMenu(null);
              void runBackgroundContentCompare(true);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Binary className="h-3.5 w-3.5" />
            Compare Contents (CRC)
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              void handleCopySelectedPaths();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy {selectedRows.length > 1 ? `${selectedRows.length} Relative Paths` : 'Relative Path'}
          </button>
        </div>
      )}

      {/* Compact Rename / New Folder Modal */}
      {fileActionModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          onClick={() => setFileActionModal(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-4 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                {fileActionModal.kind === 'rename'
                  ? `Rename "${fileActionModal.row.name}"`
                  : 'Create New Folder'}
              </h3>
              <button
                type="button"
                onClick={() => setFileActionModal(null)}
                className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {fileActionModal.kind === 'new-folder' && fileActionModal.parentRelativePath && (
              <div className="mb-2 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Inside: {fileActionModal.parentRelativePath}/
              </div>
            )}

            <input
              type="text"
              autoFocus
              value={fileActionModal.value}
              onChange={(e) =>
                setFileActionModal((prev) => (prev ? { ...prev, value: e.target.value } : null))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCommitFileActionModal();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setFileActionModal(null);
                }
              }}
              aria-label={fileActionModal.kind === 'rename' ? 'New name' : 'Folder name'}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />

            <div className="mt-3 flex items-center gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Apply to:</span>
              {(['left', 'right', 'both'] as const).map((s) => {
                const disabled =
                  fileActionModal.kind === 'rename' &&
                  ((s === 'left' && !fileActionModal.row.left) ||
                    (s === 'right' && !fileActionModal.row.right) ||
                    (s === 'both' && (!fileActionModal.row.left || !fileActionModal.row.right)));
                return (
                  <button
                    key={s}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      setFileActionModal((prev) => (prev ? { ...prev, side: s } : null))
                    }
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium capitalize disabled:opacity-35 ${
                      fileActionModal.side === s
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {s}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFileActionModal(null)}
                className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleCommitFileActionModal()}
                className="rounded bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700"
              >
                {fileActionModal.kind === 'rename' ? 'Rename' : 'Create'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Beyond Compare-Style Bottom Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-3 py-1 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 tabular-nums">
        <div className="flex min-w-0 items-center gap-2 truncate">
          {scanningSide ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-blue-600 dark:text-blue-400">
              <Loader2 className="h-3 w-3 animate-spin" />
              Scanning {scanningSide} folder…
            </span>
          ) : isDiffComputing ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-blue-600 dark:text-blue-400">
              <Loader2 className="h-3 w-3 animate-spin" />
              Updating diff…
            </span>
          ) : notice ? (
            <span className="font-medium text-blue-600 dark:text-blue-400">{notice}</span>
          ) : selectedRows.length > 1 ? (
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {selectedRows.length.toLocaleString()} items selected · Right-click for batch actions
            </span>
          ) : selectedRow ? (
            <span className="font-mono">
              {selectedRow.relativePath}
              {selectedRow.left?.kind === 'file' &&
                selectedRow.left.crcComputed !== false &&
                ` · Left CRC ${formatCrc32(selectedRow.left.crc32)}`}
              {selectedRow.right?.kind === 'file' &&
                selectedRow.right.crcComputed !== false &&
                ` · Right CRC ${formatCrc32(selectedRow.right.crc32)}`}
            </span>
          ) : (
            <span>Drop folders onto either pane · Right-click rows or Ctrl/Shift-click for batch actions</span>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {filtersSuppressed && hasActiveNameFilters(nameFilters) && (
            <>
              <span className="font-medium text-amber-700 dark:text-amber-400">
                Filters suppressed
              </span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span>
            {stats.totalFiles}
            {stats.totalFiles !== totalUnfilteredFiles ? ` / ${totalUnfilteredFiles}` : ''} files
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-red-600 dark:text-red-400">{stats.different} diff</span>
          <span aria-hidden="true">·</span>
          <span className="text-violet-600 dark:text-violet-400">
            {stats.leftOrphans + stats.rightOrphans} orphan
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-blue-600 dark:text-blue-400">{stats.unimportant} minor</span>
          <span aria-hidden="true">·</span>
          <span>{stats.same} same</span>
        </div>
      </div>

      <RulesModal
        open={rulesOpen}
        sessionTitle="Folder Compare"
        initialTab={rulesInitialTab}
        criteria={criteria}
        importance={importance}
        nameFilters={nameFilters}
        extensions={workspaceExtensions}
        folderNames={workspaceFolders}
        onChangeCriteria={setCriteria}
        onChangeImportance={setImportance}
        onChangeNameFilters={(next) => {
          setNameFilters(next);
          setFiltersSuppressed(false);
        }}
        onSaveAsDefaults={({ criteria: nextC, importance: nextI, nameFilters: nextF }) => {
          if (onSaveSession && savedSessionId) {
            onSaveSession({
              existingId: savedSessionId,
              name: sessionName || 'Folder Compare',
              type: 'folder-compare',
              leftLabel: leftVfs.label,
              rightLabel: rightVfs.label,
              leftNativePath: leftVfs.nativePath,
              rightNativePath: rightVfs.nativePath,
              filters: {
                ...(nextF ?? nameFilters),
                displayFilter,
                ignoreUnimportant,
                flatten,
                criteria: nextC,
                importance: nextI,
              },
            });
            flashNotice('Updated saved session filters & defaults');
          } else {
            flashNotice('Applied session settings');
          }
        }}
        onClose={() => setRulesOpen(false)}
      />

      {onSaveSession && (
        <SaveSessionModal
          open={saveModalOpen}
          sessionType="folder-compare"
          existingSessionId={savedSessionId}
          defaultName={
            sessionName && sessionName !== 'Folder Compare'
              ? sessionName
              : `${leftVfs.label.split(/[\\/]/).pop() || leftVfs.label} vs ${rightVfs.label.split(/[\\/]/).pop() || rightVfs.label}`
          }
          leftLabel={leftVfs.label}
          rightLabel={rightVfs.label}
          leftNativePath={leftVfs.nativePath}
          rightNativePath={rightVfs.nativePath}
          filters={{
            ...nameFilters,
            displayFilter,
            ignoreUnimportant,
            flatten,
            criteria,
            importance,
          }}
          onSave={(payload) => {
            onSaveSession(payload);
            flashNotice(`Saved "${payload.name}" with active filters`);
          }}
          onClose={() => setSaveModalOpen(false)}
        />
      )}
    </div>
  );
};
