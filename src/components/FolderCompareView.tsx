import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  BookmarkPlus,
  Camera,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  EyeOff,
  FileCode2,
  FileDiff,
  FileImage,
  FileInput,
  FileOutput,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderUp,
  Layers,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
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
  collectWorkspaceExtensions,
  collectWorkspaceFolderNames,
  compareFolders,
  composeMaskExprFromStructured,
  computeFolderStats,
  countAllUniqueFiles,
  filterComparedRows,
  generateFolderHtmlReport,
  hasActiveNameFilters,
  splitMaskTokens,
} from '../engine/folderDiff';
import {
  buildVfsFromBinaryScan,
  buildVfsFromFileList,
  deleteNodeAtPath,
  downloadTextFile,
  formatBytes,
  formatCrc32,
  formatTimestamp,
  insertNodeAtPath,
  parseSnapshot,
  pickBrowserDirectoryFast,
  serializeSnapshot,
} from '../engine/vfs';
import {
  copyNativePath,
  deleteNativePath,
  isTauriDesktop,
  joinNativePath,
  pickNativeFolder,
  scanNativeDirectoryBinary,
} from '../engine/tauriAdapter';
import { createSampleFolderPair } from '../engine/sampleData';
import { RulesModal, SessionSettingsTab } from './RulesModal';
import { CompactMaskControl, NameFiltersState, extractNameFilters } from './FolderFilterBar';
import { SaveSessionModal, SaveSessionPayload } from './SaveSessionModal';

interface FolderCompareViewProps {
  sessionName?: string;
  savedSessionId?: string;
  initialFilters?: FolderSessionFilters;
  onOpenFilePair: (left: VfsFile | undefined, right: VfsFile | undefined, relativePath: string) => void;
  onSaveSession?: (payload: SaveSessionPayload) => void;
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

const FolderStatusIcon: React.FC<{
  status: CompareStatus;
  mixed: boolean;
  ignoreUnimportant: boolean;
}> = ({ status, mixed, ignoreUnimportant }) => {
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
};

export const FolderCompareView: React.FC<FolderCompareViewProps> = ({
  sessionName,
  savedSessionId,
  initialFilters,
  onOpenFilePair,
  onSaveSession,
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
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesInitialTab, setRulesInitialTab] = useState<SessionSettingsTab>('comparison');
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [scanningSide, setScanningSide] = useState<'left' | 'right' | null>(null);
  const [leftPathInput, setLeftPathInput] = useState(initialPair.left.label);
  const [rightPathInput, setRightPathInput] = useState(initialPair.right.label);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  const leftDirInputRef = useRef<HTMLInputElement>(null);
  const rightDirInputRef = useRef<HTMLInputElement>(null);
  const leftSnapInputRef = useRef<HTMLInputElement>(null);
  const rightSnapInputRef = useRef<HTMLInputElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const displayMenuRef = useRef<HTMLDivElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLeftPathInput(leftVfs.label);
  }, [leftVfs.label]);

  useEffect(() => {
    setRightPathInput(rightVfs.label);
  }, [rightVfs.label]);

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

  const activeFilterExpr = useMemo(
    () => (filtersSuppressed ? '' : composeMaskExprFromStructured(nameFilters)),
    [nameFilters, filtersSuppressed]
  );

  const workspaceExtensions = useMemo(
    () => collectWorkspaceExtensions(leftVfs.root, rightVfs.root),
    [leftVfs.root, rightVfs.root]
  );

  const workspaceFolders = useMemo(
    () => collectWorkspaceFolderNames(leftVfs.root, rightVfs.root),
    [leftVfs.root, rightVfs.root]
  );

  const totalUnfilteredFiles = useMemo(
    () => countAllUniqueFiles(leftVfs.root, rightVfs.root),
    [leftVfs.root, rightVfs.root]
  );

  const rawRows = useMemo(
    () =>
      compareFolders(leftVfs.root, rightVfs.root, criteria, importance, activeFilterExpr, flatten),
    [leftVfs, rightVfs, criteria, importance, activeFilterExpr, flatten]
  );

  const stats = useMemo(() => computeFolderStats(rawRows), [rawRows]);

  const visibleRows = useMemo(
    () => filterComparedRows(rawRows, displayFilter, ignoreUnimportant),
    [rawRows, displayFilter, ignoreUnimportant]
  );

  const flattenedDisplayList = useMemo(() => {
    const list: ComparedRow[] = [];
    const walk = (rows: ComparedRow[]) => {
      for (const r of rows) {
        list.push(r);
        if (r.kind === 'folder' && !collapsed.has(r.relativePath)) {
          walk(r.children);
        }
      }
    };
    walk(visibleRows);
    return list;
  }, [visibleRows, collapsed]);

  const selectedRow = useMemo(
    () => flattenedDisplayList.find((r) => r.relativePath === selectedPath) ?? null,
    [flattenedDisplayList, selectedPath]
  );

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

  const jumpFolderDiff = (dir: 1 | -1) => {
    if (diffPaths.length === 0) return;
    const currentIdx = selectedPath ? diffPaths.indexOf(selectedPath) : -1;
    let nextIdx: number;
    if (currentIdx === -1) {
      nextIdx = dir === 1 ? 0 : diffPaths.length - 1;
    } else {
      nextIdx = (currentIdx + dir + diffPaths.length) % diffPaths.length;
    }
    const targetPath = diffPaths[nextIdx];
    setSelectedPath(targetPath);
    const displayIdx = flattenedDisplayList.findIndex((r) => r.relativePath === targetPath);
    if (displayIdx >= 0 && tableScrollRef.current) {
      const targetY = Math.max(0, displayIdx * ROW_HEIGHT - viewportHeight / 3);
      tableScrollRef.current.scrollTop = targetY;
      setScrollTop(targetY);
    }
  };

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3200);
  };

  const toggleCollapse = (path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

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

  const loadNativePath = async (side: 'left' | 'right', dirPath: string) => {
    const trimmed = dirPath.trim();
    if (!trimmed) return;
    setScanningSide(side);
    const t0 = performance.now();
    try {
      const excludeFolders = filtersSuppressed ? [] : splitMaskTokens(nameFilters.excludeFolders);
      const buffer = await scanNativeDirectoryBinary(
        trimmed,
        criteria.contentMode === 'crc',
        excludeFolders
      );
      const { vfs: loaded, count } = buildVfsFromBinaryScan(trimmed, buffer);
      applyLoadedVfs(side, loaded, count, performance.now() - t0);
    } catch (err) {
      flashNotice(`Could not scan folder: ${err instanceof Error ? err.message : String(err)}`);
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
    if (!selectedRow?.left) return;
    if (isTauriDesktop() && leftVfs.nativePath && rightVfs.nativePath) {
      try {
        await copyNativePath(
          joinNativePath(leftVfs.nativePath, selectedRow.relativePath),
          joinNativePath(rightVfs.nativePath, selectedRow.relativePath)
        );
      } catch (err) {
        flashNotice(`Disk copy failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
    setRightVfs((prev) => ({
      ...prev,
      root: insertNodeAtPath(prev.root, selectedRow.relativePath, selectedRow.left!),
    }));
    flashNotice(`Copied ${selectedRow.name} → Right`);
  };

  const handleCopyToLeft = async () => {
    if (!selectedRow?.right) return;
    if (isTauriDesktop() && leftVfs.nativePath && rightVfs.nativePath) {
      try {
        await copyNativePath(
          joinNativePath(rightVfs.nativePath, selectedRow.relativePath),
          joinNativePath(leftVfs.nativePath, selectedRow.relativePath)
        );
      } catch (err) {
        flashNotice(`Disk copy failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
    setLeftVfs((prev) => ({
      ...prev,
      root: insertNodeAtPath(prev.root, selectedRow.relativePath, selectedRow.right!),
    }));
    flashNotice(`Copied ${selectedRow.name} ← Left`);
  };

  const handleDeleteSide = async (side: 'left' | 'right') => {
    if (!selectedRow) return;
    if (side === 'left' && selectedRow.left) {
      if (isTauriDesktop() && leftVfs.nativePath) {
        try {
          await deleteNativePath(joinNativePath(leftVfs.nativePath, selectedRow.relativePath));
        } catch (err) {
          flashNotice(`Disk delete failed: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
      }
      setLeftVfs((prev) => ({
        ...prev,
        root: deleteNodeAtPath(prev.root, selectedRow.relativePath),
      }));
      flashNotice(`Deleted ${selectedRow.name} from Left`);
    } else if (side === 'right' && selectedRow.right) {
      if (isTauriDesktop() && rightVfs.nativePath) {
        try {
          await deleteNativePath(joinNativePath(rightVfs.nativePath, selectedRow.relativePath));
        } catch (err) {
          flashNotice(`Disk delete failed: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
      }
      setRightVfs((prev) => ({
        ...prev,
        root: deleteNodeAtPath(prev.root, selectedRow.relativePath),
      }));
      flashNotice(`Deleted ${selectedRow.name} from Right`);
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
    setSelectedPath(null);
    flashNotice('Restored sample v2.3 vs v2.4 workspace');
  };

  const handleExportHtmlReport = () => {
    const html = generateFolderHtmlReport(leftVfs.label, rightVfs.label, visibleRows);
    downloadTextFile('opencompare-folder-report.html', html, 'text/html;charset=utf-8');
    flashNotice('Exported HTML folder comparison report');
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
        filterInputRef.current?.focus();
        filterInputRef.current?.select();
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
            selectedRow.left?.kind === 'file' ? selectedRow.left : undefined,
            selectedRow.right?.kind === 'file' ? selectedRow.right : undefined,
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
      if (isTyping) return;

      if ((mod && key === 'n') || (e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        jumpFolderDiff(1);
      } else if ((mod && key === 'p') || (e.altKey && e.key === 'ArrowUp')) {
        e.preventDefault();
        jumpFolderDiff(-1);
      } else if ((mod && key === 'r') || (e.altKey && e.key === 'ArrowRight')) {
        e.preventDefault();
        handleCopyToRight();
      } else if ((mod && key === 'l') || (e.altKey && e.key === 'ArrowLeft')) {
        e.preventDefault();
        handleCopyToLeft();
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
            selectedRow.left?.kind === 'file' ? selectedRow.left : undefined,
            selectedRow.right?.kind === 'file' ? selectedRow.right : undefined,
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

  const getFileIcon = (node: VfsFile) => {
    if (node.mediaKind === 'table') return <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 opacity-75" />;
    if (node.mediaKind === 'picture') return <FileImage className="h-3.5 w-3.5 shrink-0 opacity-75" />;
    if (node.mediaKind === 'hex') return <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-75" />;
    return <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />;
  };

  const getSideTextClass = (status: CompareStatus, side: 'left' | 'right'): string => {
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
  };

  const getCenterBadge = (status: CompareStatus) => {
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
  };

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

          {/* Inline File Actions (Consolidated from separate bar) */}
          <button
            type="button"
            disabled={!selectedRow?.left}
            onClick={handleCopyToRight}
            title="Copy selected item to Right (Ctrl+R)"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <span className="hidden xl:inline">Copy</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!selectedRow?.right}
            onClick={handleCopyToLeft}
            title="Copy selected item to Left (Ctrl+L)"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Copy</span>
          </button>
          <button
            type="button"
            disabled={!selectedRow || selectedRow.kind !== 'file'}
            onClick={() => {
              if (selectedRow && selectedRow.kind === 'file') {
                onOpenFilePair(
                  selectedRow.left?.kind === 'file' ? selectedRow.left : undefined,
                  selectedRow.right?.kind === 'file' ? selectedRow.right : undefined,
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
            disabled={!selectedRow?.left}
            onClick={() => handleDeleteSide('left')}
            title="Delete selected item from Left"
            className="flex h-7 items-center gap-0.5 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-600 hover:border-red-300 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 whitespace-nowrap"
          >
            <Trash2 className="h-3 w-3" />
            <span>L</span>
          </button>
          <button
            type="button"
            disabled={!selectedRow?.right}
            onClick={() => handleDeleteSide('right')}
            title="Delete selected item from Right"
            className="flex h-7 items-center gap-0.5 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-600 hover:border-red-300 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 whitespace-nowrap"
          >
            <Trash2 className="h-3 w-3" />
            <span>R</span>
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
              setRulesInitialTab('comparison');
              setRulesOpen(true);
            }}
            title="Session Settings & Comparison Rules"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Rules</span>
          </button>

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
        {/* Left Path */}
        <div className="flex min-w-0 items-center gap-1">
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

        {/* Right Path */}
        <div className="flex min-w-0 items-center gap-1">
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

      {/* Virtualized Synchronized Split Tree Grid (60 FPS on 100k+ rows) */}
      <div
        ref={tableScrollRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-auto"
      >
        <table className="w-full table-fixed border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <tr>
              <th className="w-[31%] px-3 py-1.5">Name</th>
              <th className="w-[8%] px-2 py-1.5 text-right">Size</th>
              <th className="w-[9%] px-2 py-1.5">Modified</th>
              <th className="w-[4%] border-x border-slate-200 px-1 py-1.5 text-center dark:border-slate-800">
                Diff
              </th>
              <th className="w-[31%] px-3 py-1.5">Name</th>
              <th className="w-[8%] px-2 py-1.5 text-right">Size</th>
              <th className="w-[9%] px-2 py-1.5">Modified</th>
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
                    {slice.map((row) => {
                      const isSelected = selectedPath === row.relativePath;
                      const isCollapsed = collapsed.has(row.relativePath);
                      const indentPx = row.depth * 18;
                      const mixedFolder = row.kind === 'folder' && Boolean(row.hasMixedDiffOrphan);

                      return (
                        <tr
                          key={row.id}
                          onClick={() => setSelectedPath(row.relativePath)}
                          onDoubleClick={() => {
                            if (row.kind === 'folder') {
                              toggleCollapse(row.relativePath);
                            } else {
                              onOpenFilePair(
                                row.left?.kind === 'file' ? row.left : undefined,
                                row.right?.kind === 'file' ? row.right : undefined,
                                row.relativePath
                              );
                            }
                          }}
                          className={`h-7 cursor-pointer select-none transition-colors ${
                            isSelected
                              ? 'bg-blue-50/90 dark:bg-blue-950/50'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-900/70'
                          }`}
                        >
                    {/* Left Name */}
                    <td className="px-3 py-1">
                      {row.left ? (
                        <div
                          className={`flex items-center gap-1.5 ${getSideTextClass(row.status, 'left')}`}
                          style={{ paddingLeft: `${indentPx}px` }}
                        >
                          {row.kind === 'folder' ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleCollapse(row.relativePath);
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
                          <span className="truncate">{row.left.name}</span>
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
                      {getCenterBadge(row.status)}
                    </td>

                    {/* Right Name */}
                    <td className="px-3 py-1">
                      {row.right ? (
                        <div
                          className={`flex items-center gap-1.5 ${getSideTextClass(row.status, 'right')}`}
                          style={{ paddingLeft: `${indentPx}px` }}
                        >
                          {row.kind === 'folder' ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleCollapse(row.relativePath);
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
                          <span className="truncate">{row.right.name}</span>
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
                  })}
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

      {/* Compact Beyond Compare-Style Bottom Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-3 py-1 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 tabular-nums">
        <div className="min-w-0 truncate">
          {scanningSide ? (
            <span className="font-medium text-blue-600 dark:text-blue-400">
              Scanning {scanningSide} folder…
            </span>
          ) : notice ? (
            <span className="font-medium text-blue-600 dark:text-blue-400">{notice}</span>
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
            <span>Double-click any file to open its diff viewer · Press F1 for shortcuts</span>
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
