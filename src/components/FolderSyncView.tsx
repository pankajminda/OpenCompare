import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FilterX,
  Folder,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  CompareCriteria,
  ComparedRow,
  FolderSessionFilters,
  ImportanceRules,
  SyncAction,
  SyncPreset,
  VfsFile,
  VfsFolder,
  VfsRoot,
} from '../engine/types';
import {
  composeMaskExprFromStructured,
  countAllUniqueFiles,
  hasActiveNameFilters,
  planSyncActions,
  splitMaskTokens,
} from '../engine/folderDiff';
import { useFolderDiffWorker } from '../engine/useFolderDiffWorker';
import {
  buildVfsFromBinaryScan,
  buildVfsFromDataTransfer,
  buildVfsFromFileList,
  deleteNodeAtPath,
  formatBytes,
  formatTimestamp,
  insertNodeAtPath,
  pickBrowserDirectoryFast,
} from '../engine/vfs';
import {
  NativeSyncOp,
  getNativePathFingerprint,
  isTauriDesktop,
  joinNativePath,
  pickNativeFolder,
  scanNativeDirectoryBinary,
  syncBatchNative,
} from '../engine/tauriAdapter';
import { recordRecentFolderPath } from '../engine/mruPaths';
import { createSampleFolderPair } from '../engine/sampleData';
import { CompactMaskControl, NameFiltersState, extractNameFilters } from './FolderFilterBar';
import { RulesModal, SessionSettingsTab } from './RulesModal';
import { SaveSessionModal, SaveSessionPayload } from './SaveSessionModal';
import { RecentPathsDropdown } from './RecentPathsDropdown';

interface FolderSyncViewProps {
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

const SYNC_MODES: { id: SyncPreset; label: string; desc: string }[] = [
  {
    id: 'update-right',
    label: 'Update Right',
    desc: 'Copy newer & orphan files from Left → Right. Never deletes.',
  },
  {
    id: 'update-left',
    label: 'Update Left',
    desc: 'Copy newer & orphan files from Right → Left. Never deletes.',
  },
  {
    id: 'update-both',
    label: 'Update Both (Two-Way)',
    desc: 'Propagate newer & orphan files in both directions. Never deletes.',
  },
  {
    id: 'mirror-right',
    label: 'Mirror to Right',
    desc: 'Make Right identical to Left: copy newer/orphans and delete Right-only extras.',
  },
  {
    id: 'mirror-left',
    label: 'Mirror to Left',
    desc: 'Make Left identical to Right: copy newer/orphans and delete Left-only extras.',
  },
];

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

const TREE_ROW_HEIGHT = 28;
const ACTION_ROW_HEIGHT = 26;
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

function actionBadge(item: SyncAction) {
  switch (item.action) {
    case 'copy-right':
    case 'overwrite-right':
      return (
        <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
          <ArrowRight className="h-3 w-3" /> {item.action === 'overwrite-right' ? 'Update → R' : 'Copy → R'}
        </span>
      );
    case 'copy-left':
    case 'overwrite-left':
      return (
        <span className="inline-flex items-center gap-1 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
          <ArrowLeft className="h-3 w-3" /> {item.action === 'overwrite-left' ? 'Update ← L' : 'Copy ← L'}
        </span>
      );
    case 'delete-right':
      return (
        <span className="inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
          <Trash2 className="h-3 w-3" /> Delete R
        </span>
      );
    case 'delete-left':
      return (
        <span className="inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
          <Trash2 className="h-3 w-3" /> Delete L
        </span>
      );
    case 'conflict':
      return (
        <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
          <AlertTriangle className="h-3 w-3" /> Conflict
        </span>
      );
    default:
      return null;
  }
}

export const FolderSyncView: React.FC<FolderSyncViewProps> = ({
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
  const [mode, setMode] = useState<SyncPreset>(initialFilters?.syncPreset ?? 'update-right');
  const [criteria, setCriteria] = useState<CompareCriteria>(
    initialFilters?.criteria ?? DEFAULT_CRITERIA
  );
  const [importance, setImportance] = useState<ImportanceRules>(
    initialFilters?.importance ?? DEFAULT_IMPORTANCE
  );
  const [nameFilters, setNameFilters] = useState<NameFiltersState>(() =>
    extractNameFilters(initialFilters)
  );
  const [filtersSuppressed, setFiltersSuppressed] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesInitialTab, setRulesInitialTab] = useState<SessionSettingsTab>('name-filters');
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [scanningSide, setScanningSide] = useState<'left' | 'right' | null>(null);
  const [dragOverSide, setDragOverSide] = useState<'left' | 'right' | null>(null);
  const [autoReload, setAutoReload] = useState(false);
  const [confirmPending, setConfirmPending] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    processed: number;
    total: number;
    copied: number;
    deleted: number;
    bytes: number;
  } | null>(null);

  const [leftPathInput, setLeftPathInput] = useState(
    initialLeftNativePath ?? initialPair.left.label
  );
  const [rightPathInput, setRightPathInput] = useState(
    initialRightNativePath ?? initialPair.right.label
  );
  const [actionPaneHeight, setActionPaneHeight] = useState(208);

  const [treeScrollTop, setTreeScrollTop] = useState(0);
  const [treeViewportHeight, setTreeViewportHeight] = useState(420);
  const [actionScrollTop, setActionScrollTop] = useState(0);
  const [actionViewportHeight, setActionViewportHeight] = useState(170);

  const leftDirInputRef = useRef<HTMLInputElement>(null);
  const rightDirInputRef = useRef<HTMLInputElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const treeScrollRef = useRef<HTMLDivElement>(null);
  const actionScrollRef = useRef<HTMLDivElement>(null);
  const treeScrollRafRef = useRef<number | null>(null);
  const pendingTreeScrollRef = useRef(0);
  const actionScrollRafRef = useRef<number | null>(null);
  const pendingActionScrollRef = useRef(0);
  const syncAbortRef = useRef(false);
  const didAutoLoadRef = useRef(false);
  const leftFpRef = useRef<string | null>(null);
  const rightFpRef = useRef<string | null>(null);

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
    return () => {
      if (treeScrollRafRef.current !== null) cancelAnimationFrame(treeScrollRafRef.current);
      if (actionScrollRafRef.current !== null) cancelAnimationFrame(actionScrollRafRef.current);
    };
  }, []);

  useEffect(() => {
    const el = treeScrollRef.current;
    if (!el) return;
    const update = () => setTreeViewportHeight(el.clientHeight || 420);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = actionScrollRef.current;
    if (!el) return;
    const update = () => setActionViewportHeight(el.clientHeight || 170);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleTreeScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    pendingTreeScrollRef.current = e.currentTarget.scrollTop;
    if (treeScrollRafRef.current !== null) return;
    treeScrollRafRef.current = requestAnimationFrame(() => {
      treeScrollRafRef.current = null;
      setTreeScrollTop(pendingTreeScrollRef.current);
    });
  }, []);

  const handleActionScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    pendingActionScrollRef.current = e.currentTarget.scrollTop;
    if (actionScrollRafRef.current !== null) return;
    actionScrollRafRef.current = requestAnimationFrame(() => {
      actionScrollRafRef.current = null;
      setActionScrollTop(pendingActionScrollRef.current);
    });
  }, []);

  const activeFilterExpr = useMemo(
    () => (filtersSuppressed ? '' : composeMaskExprFromStructured(nameFilters)),
    [nameFilters, filtersSuppressed]
  );

  // Off-main-thread Web Worker folder diff & stats (RustyFiles-class UI responsiveness)
  const {
    rawRows,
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
    flatten: false,
    displayFilter: 'all',
    ignoreUnimportant: false,
    sortBy: 'name',
    sortDir: 'asc',
  });

  const plan = useMemo(() => planSyncActions(rawRows, mode), [rawRows, mode]);

  const actionByPath = useMemo(() => {
    const m = new Map<string, SyncAction>();
    for (let i = 0; i < plan.length; i++) {
      m.set(plan[i].relativePath, plan[i]);
    }
    return m;
  }, [plan]);

  const flattenedTree = useMemo(() => {
    const list: ComparedRow[] = [];
    const walk = (rows: ComparedRow[]) => {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        list.push(r);
        if (r.kind === 'folder' && !collapsed.has(r.relativePath)) {
          walk(r.children);
        }
      }
    };
    walk(rawRows);
    return list;
  }, [rawRows, collapsed]);

  const copyRightCount = plan.filter(
    (p) => p.action === 'copy-right' || p.action === 'overwrite-right'
  ).length;
  const copyLeftCount = plan.filter(
    (p) => p.action === 'copy-left' || p.action === 'overwrite-left'
  ).length;
  const deleteCount = plan.filter(
    (p) => p.action === 'delete-right' || p.action === 'delete-left'
  ).length;
  const conflictCount = plan.filter((p) => p.action === 'conflict').length;
  const actionablePlan = useMemo(() => plan.filter((p) => p.action !== 'conflict'), [plan]);

  // Cancel confirmation banner if mode or plan changes
  useEffect(() => {
    setConfirmPending(false);
  }, [mode, plan.length]);

  const filtersActive = !filtersSuppressed && hasActiveNameFilters(nameFilters);
  const hiddenByFilterCount = Math.max(0, totalUnfilteredFiles - stats.totalFiles);

  const flashFeedback = useCallback((msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback((prev) => (prev === msg ? null : prev)), 3600);
  }, []);

  const applyLoadedVfs = useCallback(
    (side: 'left' | 'right', loaded: VfsRoot, itemCount: number, elapsedMs: number) => {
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
      if (treeScrollRef.current) {
        treeScrollRef.current.scrollTop = 0;
        setTreeScrollTop(0);
      }
      flashFeedback(
        `Loaded ${loaded.root.name} (${itemCount.toLocaleString()} items in ${Math.max(1, Math.round(elapsedMs))} ms) on ${side} side`
      );
    },
    [flashFeedback]
  );

  const loadNativePath = useCallback(
    async (side: 'left' | 'right', dirPath: string, silent = false) => {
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
          flashFeedback(`Could not scan folder: ${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        if (!silent) setScanningSide(null);
      }
    },
    [applyLoadedVfs, criteria.contentMode, filtersSuppressed, flashFeedback, nameFilters.excludeFolders]
  );

  // Auto-load real folder paths when opening a saved/restored session on desktop
  useEffect(() => {
    if (didAutoLoadRef.current) return;
    if (!isTauriDesktop()) return;
    if (!initialLeftNativePath && !initialRightNativePath) return;
    didAutoLoadRef.current = true;
    const run = async () => {
      if (initialLeftNativePath) await loadNativePath('left', initialLeftNativePath);
      if (initialRightNativePath) await loadNativePath('right', initialRightNativePath);
    };
    void run();
  }, [initialLeftNativePath, initialRightNativePath, loadNativePath]);

  // Auto-Reload disk watcher (Tauri desktop)
  useEffect(() => {
    if (!autoReload || !isTauriDesktop()) return;
    const leftPath = leftVfs.nativePath;
    const rightPath = rightVfs.nativePath;
    if (!leftPath && !rightPath) return;

    let checking = false;
    const checkChanges = async () => {
      if (checking || syncProgress !== null || scanningSide !== null) return;
      checking = true;
      try {
        if (leftPath) {
          const fp = await getNativePathFingerprint(leftPath).catch(() => null);
          if (fp && leftFpRef.current && fp !== leftFpRef.current) {
            leftFpRef.current = fp;
            await loadNativePath('left', leftPath, true);
            flashFeedback('Auto-reloaded Left folder (changes detected on disk)');
          } else if (fp && !leftFpRef.current) {
            leftFpRef.current = fp;
          }
        }
        if (rightPath) {
          const fp = await getNativePathFingerprint(rightPath).catch(() => null);
          if (fp && rightFpRef.current && fp !== rightFpRef.current) {
            rightFpRef.current = fp;
            await loadNativePath('right', rightPath, true);
            flashFeedback('Auto-reloaded Right folder (changes detected on disk)');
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
  }, [autoReload, leftVfs.nativePath, rightVfs.nativePath, syncProgress, scanningSide, loadNativePath, flashFeedback]);

  const handleBrowseFolder = async (side: 'left' | 'right') => {
    if (isTauriDesktop()) {
      const currentPath = side === 'left' ? leftVfs.nativePath : rightVfs.nativePath;
      const picked = await pickNativeFolder(
        `Select ${side === 'left' ? 'Left' : 'Right'} Sync Folder`,
        currentPath
      );
      if (picked) {
        await loadNativePath(side, picked);
      }
      return;
    }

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
        flashFeedback('Drop a folder onto the Left or Right pane to sync.');
      }
    } catch (err) {
      flashFeedback(`Could not read dropped folder: ${err instanceof Error ? err.message : String(err)}`);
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
    } finally {
      setScanningSide(null);
      e.target.value = '';
    }
  };

  const executeSyncNow = async () => {
    if (actionablePlan.length === 0 || syncProgress !== null) return;
    setConfirmPending(false);
    syncAbortRef.current = false;

    const total = actionablePlan.length;
    let processed = 0;
    let copied = 0;
    let deleted = 0;
    let totalBytes = 0;
    let nextLeftRoot = leftVfs.root;
    let nextRightRoot = rightVfs.root;

    setSyncProgress({ processed: 0, total, copied: 0, deleted: 0, bytes: 0 });

    const isNativeBoth = Boolean(isTauriDesktop() && leftVfs.nativePath && rightVfs.nativePath);
    const chunkSize = isNativeBoth ? 64 : 200;

    try {
      for (let i = 0; i < total; i += chunkSize) {
        if (syncAbortRef.current) break;
        const slice = actionablePlan.slice(i, i + chunkSize);

        if (isNativeBoth) {
          const nativeOps: NativeSyncOp[] = [];
          for (let j = 0; j < slice.length; j++) {
            const item = slice[j];
            if (item.action === 'copy-right' || item.action === 'overwrite-right') {
              nativeOps.push({
                kind: 'copy',
                src: joinNativePath(leftVfs.nativePath!, item.relativePath),
                dst: joinNativePath(rightVfs.nativePath!, item.relativePath),
              });
            } else if (item.action === 'copy-left' || item.action === 'overwrite-left') {
              nativeOps.push({
                kind: 'copy',
                src: joinNativePath(rightVfs.nativePath!, item.relativePath),
                dst: joinNativePath(leftVfs.nativePath!, item.relativePath),
              });
            } else if (item.action === 'delete-right') {
              nativeOps.push({
                kind: 'delete',
                dst: joinNativePath(rightVfs.nativePath!, item.relativePath),
              });
            } else if (item.action === 'delete-left') {
              nativeOps.push({
                kind: 'delete',
                dst: joinNativePath(leftVfs.nativePath!, item.relativePath),
              });
            }
          }

          if (nativeOps.length > 0) {
            const chunkBytes = await syncBatchNative(nativeOps);
            totalBytes += chunkBytes;
          }
        }

        // Mirror completed chunk in VFS state so partial progress stays accurate even on Cancel
        for (let j = 0; j < slice.length; j++) {
          const item = slice[j];
          if (item.action === 'copy-right' || item.action === 'overwrite-right') {
            const srcNode = resolveLeftNode(item.relativePath);
            if (srcNode) {
              nextRightRoot = insertNodeAtPath(nextRightRoot, item.relativePath, srcNode);
              copied++;
              if (!isNativeBoth) totalBytes += item.size;
            }
          } else if (item.action === 'copy-left' || item.action === 'overwrite-left') {
            const srcNode = resolveRightNode(item.relativePath);
            if (srcNode) {
              nextLeftRoot = insertNodeAtPath(nextLeftRoot, item.relativePath, srcNode);
              copied++;
              if (!isNativeBoth) totalBytes += item.size;
            }
          } else if (item.action === 'delete-right') {
            nextRightRoot = deleteNodeAtPath(nextRightRoot, item.relativePath);
            deleted++;
          } else if (item.action === 'delete-left') {
            nextLeftRoot = deleteNodeAtPath(nextLeftRoot, item.relativePath);
            deleted++;
          }
        }

        processed = Math.min(total, i + slice.length);
        setSyncProgress({ processed, total, copied, deleted, bytes: totalBytes });

        // Yield to browser paint loop so progress bar & Cancel button remain responsive
        await new Promise((r) => window.setTimeout(r, 0));
      }

      setLeftVfs((prev) => ({ ...prev, root: nextLeftRoot }));
      setRightVfs((prev) => ({ ...prev, root: nextRightRoot }));

      if (isNativeBoth) {
        if (leftVfs.nativePath) {
          leftFpRef.current = await getNativePathFingerprint(leftVfs.nativePath).catch(() => null);
        }
        if (rightVfs.nativePath) {
          rightFpRef.current = await getNativePathFingerprint(rightVfs.nativePath).catch(() => null);
        }
      }

      if (syncAbortRef.current) {
        flashFeedback(
          `Sync canceled at ${processed.toLocaleString()}/${total.toLocaleString()} (${copied} copied, ${deleted} deleted)`
        );
      } else {
        flashFeedback(
          `Sync complete: ${copied.toLocaleString()} copied (${formatBytes(totalBytes)}), ${deleted.toLocaleString()} deleted${
            conflictCount ? `, ${conflictCount} conflicts skipped` : ''
          }`
        );
      }
    } catch (err) {
      setLeftVfs((prev) => ({ ...prev, root: nextLeftRoot }));
      setRightVfs((prev) => ({ ...prev, root: nextRightRoot }));
      flashFeedback(`Sync stopped on error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSyncProgress(null);
    }
  };

  const handleSyncButtonClick = () => {
    if (actionablePlan.length === 0 || syncProgress !== null) return;
    if (deleteCount > 0 && !confirmPending) {
      setConfirmPending(true);
      return;
    }
    void executeSyncNow();
  };

  const handleResetDemo = () => {
    const fresh = createSampleFolderPair();
    setLeftVfs(fresh.left);
    setRightVfs(fresh.right);
    setConfirmPending(false);
    flashFeedback('Restored sample folders for sync preview');
  };

  const toggleCollapse = (path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  // Draggable horizontal divider between Tree Preview and Action Preview
  const handleStartHorizontalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = actionPaneHeight;
    const onMove = (ev: MouseEvent) => {
      const delta = startY - ev.clientY;
      setActionPaneHeight(Math.max(110, Math.min(520, startH + delta)));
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

  const activeModeObj = SYNC_MODES.find((m) => m.id === mode)!;

  // Virtualized upper tree window
  const treeTotal = flattenedTree.length;
  const treeStartIdx = Math.max(0, Math.floor(treeScrollTop / TREE_ROW_HEIGHT) - OVERSCAN_ROWS);
  const treeEndIdx = Math.min(
    treeTotal,
    Math.ceil((treeScrollTop + treeViewportHeight) / TREE_ROW_HEIGHT) + OVERSCAN_ROWS
  );
  const treeVisibleSlice = flattenedTree.slice(treeStartIdx, treeEndIdx);
  const treeTopSpacer = treeStartIdx * TREE_ROW_HEIGHT;
  const treeBottomSpacer = Math.max(0, (treeTotal - treeEndIdx) * TREE_ROW_HEIGHT);

  // Virtualized lower action preview window
  const actionTotal = plan.length;
  const actionStartIdx = Math.max(0, Math.floor(actionScrollTop / ACTION_ROW_HEIGHT) - OVERSCAN_ROWS);
  const actionEndIdx = Math.min(
    actionTotal,
    Math.ceil((actionScrollTop + actionViewportHeight) / ACTION_ROW_HEIGHT) + OVERSCAN_ROWS
  );
  const actionVisibleSlice = plan.slice(actionStartIdx, actionEndIdx);
  const actionTopSpacer = actionStartIdx * ACTION_ROW_HEIGHT;
  const actionBottomSpacer = Math.max(0, (actionTotal - actionEndIdx) * ACTION_ROW_HEIGHT);

  const syncPct =
    syncProgress && syncProgress.total > 0
      ? Math.round((syncProgress.processed / syncProgress.total) * 100)
      : 0;

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input
        ref={leftDirInputRef}
        type="file"
        multiple
        className="hidden"
        webkitdirectory=""
        onChange={(e) => handleLoadDirectory('left', e)}
      />
      <input
        ref={rightDirInputRef}
        type="file"
        multiple
        className="hidden"
        webkitdirectory=""
        onChange={(e) => handleLoadDirectory('right', e)}
      />

      {/* Compact Single-Row Sync Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-slate-600 dark:text-slate-400">Sync Preset:</span>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as SyncPreset)}
            disabled={syncProgress !== null}
            className="h-7 rounded border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            {SYNC_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={handleSyncButtonClick}
          disabled={actionablePlan.length === 0 || syncProgress !== null}
          className={`flex h-7 items-center gap-1.5 rounded px-3 font-semibold text-white transition-colors disabled:opacity-40 ${
            deleteCount > 0
              ? 'bg-amber-600 hover:bg-amber-700'
              : 'bg-blue-600 hover:bg-blue-700'
          }`}
          title={
            deleteCount > 0
              ? 'Mirror sync includes deletions — click to review and confirm'
              : 'Execute planned sync actions'
          }
        >
          {syncProgress !== null ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
          Sync Now ({actionablePlan.length.toLocaleString()})
        </button>

        <div className="h-4 w-px bg-slate-300 dark:bg-slate-700" />

        <CompactMaskControl
          filters={nameFilters}
          onChangeFilters={(next) => {
            setNameFilters(next);
            if (filtersSuppressed) setFiltersSuppressed(false);
          }}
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

        <div className="h-4 w-px bg-slate-300 dark:bg-slate-700" />

        <button
          type="button"
          onClick={() => {
            setRulesInitialTab('comparison');
            setRulesOpen(true);
          }}
          className="flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          title="Session comparison & filter settings"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Rules
        </button>

        {isTauriDesktop() && (
          <button
            type="button"
            onClick={() => setAutoReload((v) => !v)}
            className={`flex h-7 items-center gap-1 rounded border px-2 font-medium transition-colors ${
              autoReload
                ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:border-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
            title="Automatically reload Left/Right folders when files change on disk"
          >
            <Radio className={`h-3.5 w-3.5 ${autoReload ? 'animate-pulse text-emerald-600 dark:text-emerald-400' : ''}`} />
            Watch
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setLeftVfs(rightVfs);
            setRightVfs(leftVfs);
          }}
          className="flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          title="Swap Left and Right folders"
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
        </button>

        {onSaveSession && (
          <button
            type="button"
            onClick={() => setSaveModalOpen(true)}
            className="flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            title="Save Folder Sync session preset"
          >
            <BookmarkPlus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            Save
          </button>
        )}

        <button
          type="button"
          onClick={handleResetDemo}
          className="flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          title="Reset sample folders"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>

        <div className="ml-auto flex items-center gap-2">
          {isDiffComputing && (
            <span className="flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400">
              <Loader2 className="h-3 w-3 animate-spin" />
              Comparing…
            </span>
          )}
          <span className="hidden text-[11px] text-slate-500 dark:text-slate-400 xl:inline">
            {activeModeObj.desc}
          </span>
        </div>
      </div>

      {/* Destructive Mirror Safety Confirmation Banner */}
      {confirmPending && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-100">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>Confirm destructive {activeModeObj.label}:</strong> This will permanently delete{' '}
              <strong className="text-red-700 dark:text-red-400 tabular-nums">
                {deleteCount.toLocaleString()} {deleteCount === 1 ? 'item' : 'items'}
              </strong>{' '}
              and copy/overwrite{' '}
              <strong className="tabular-nums">
                {(copyRightCount + copyLeftCount).toLocaleString()}
              </strong>{' '}
              items
              {isTauriDesktop() && leftVfs.nativePath && rightVfs.nativePath
                ? ' directly on disk.'
                : ' in this workspace.'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void executeSyncNow()}
              className="flex h-7 items-center gap-1.5 rounded bg-red-600 px-3 font-semibold text-white hover:bg-red-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Confirm &amp; Execute Sync
            </button>
            <button
              type="button"
              onClick={() => setConfirmPending(false)}
              className="flex h-7 items-center gap-1 rounded border border-amber-400 bg-white px-2.5 font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5" />
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Live Chunked Sync Execution Progress Bar */}
      {syncProgress && (
        <div className="flex items-center gap-3 border-b border-blue-200 bg-blue-50/90 px-3 py-1.5 text-xs text-blue-900 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-blue-200">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
          <span className="font-medium tabular-nums">
            Syncing {syncProgress.processed.toLocaleString()} / {syncProgress.total.toLocaleString()} ({syncPct}%)
          </span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-blue-200/80 dark:bg-blue-900/70">
            <div
              className="h-full bg-blue-600 transition-all duration-150 dark:bg-blue-400"
              style={{ width: `${syncPct}%` }}
            />
          </div>
          <span className="hidden text-[11px] tabular-nums text-blue-700 dark:text-blue-300 sm:inline">
            {syncProgress.copied.toLocaleString()} copied · {syncProgress.deleted.toLocaleString()} deleted · {formatBytes(syncProgress.bytes)}
          </span>
          <button
            type="button"
            onClick={() => {
              syncAbortRef.current = true;
            }}
            className="flex h-6 items-center gap-1 rounded border border-blue-300 bg-white px-2 text-[11px] font-medium text-blue-800 hover:bg-blue-100 dark:border-blue-700 dark:bg-slate-900 dark:text-blue-200 dark:hover:bg-slate-800"
          >
            <X className="h-3 w-3" /> Cancel
          </button>
        </div>
      )}

      {/* Left & Right Path Bars with MRU Dropdown & Drag-and-Drop */}
      <div className="grid grid-cols-2 gap-px border-b border-slate-200 bg-slate-200 dark:border-slate-800 dark:bg-slate-800">
        {(['left', 'right'] as const).map((side) => {
          const vfs = side === 'left' ? leftVfs : rightVfs;
          const pathVal = side === 'left' ? leftPathInput : rightPathInput;
          const setPathVal = side === 'left' ? setLeftPathInput : setRightPathInput;
          const isScanning = scanningSide === side;
          const isDragOver = dragOverSide === side;
          return (
            <div
              key={side}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOverSide !== side) setDragOverSide(side);
              }}
              onDragLeave={() => setDragOverSide((prev) => (prev === side ? null : prev))}
              onDrop={(e) => void handleDropFolder(side, e)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 transition-colors ${
                isDragOver
                  ? 'bg-blue-50 ring-2 ring-inset ring-blue-500 dark:bg-blue-950/60'
                  : 'bg-slate-50 dark:bg-slate-900'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {side === 'left' ? 'Left' : 'Right'}
              </span>
              <input
                type="text"
                value={pathVal}
                onChange={(e) => setPathVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && isTauriDesktop()) {
                    void loadNativePath(side, pathVal);
                  }
                }}
                readOnly={!isTauriDesktop()}
                placeholder={
                  isTauriDesktop()
                    ? 'Enter local folder path (C:\\...) and press Enter'
                    : 'Click Open or drop a folder here...'
                }
                className="h-7 min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 font-mono text-xs text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
              {isTauriDesktop() && (
                <RecentPathsDropdown
                  currentPath={vfs.nativePath}
                  align={side === 'right' ? 'right' : 'left'}
                  disabled={isScanning || syncProgress !== null}
                  onSelectPath={(p) => void loadNativePath(side, p)}
                />
              )}
              {isTauriDesktop() && vfs.nativePath && (
                <button
                  type="button"
                  disabled={isScanning || syncProgress !== null}
                  onClick={() => void loadNativePath(side, vfs.nativePath!)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  title="Rescan folder from disk"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                </button>
              )}
              <button
                type="button"
                disabled={isScanning || syncProgress !== null}
                onClick={() => void handleBrowseFolder(side)}
                className="flex h-7 shrink-0 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {isScanning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" />
                ) : (
                  <Folder className="h-3.5 w-3.5 text-amber-500" />
                )}
                {isScanning ? 'Scanning…' : 'Open…'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Upper Virtualized Folder Tree Preview */}
      <div
        ref={treeScrollRef}
        onScroll={handleTreeScroll}
        className="min-h-0 flex-1 overflow-auto border-b border-slate-200 dark:border-slate-800"
      >
        <table className="w-full table-fixed border-collapse text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <tr>
              <th className="w-[30%] px-3 py-1.5 text-left">Left Item</th>
              <th className="w-[12%] px-2 py-1.5 text-right">Modified</th>
              <th className="w-[16%] border-x border-slate-200 px-2 py-1.5 text-center dark:border-slate-800">
                Planned Action
              </th>
              <th className="w-[30%] px-3 py-1.5 text-left">Right Item</th>
              <th className="w-[12%] px-2 py-1.5 text-right">Modified</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
            {treeTopSpacer > 0 && (
              <tr aria-hidden="true">
                <td colSpan={5} style={{ height: `${treeTopSpacer}px`, padding: 0 }} />
              </tr>
            )}
            {treeVisibleSlice.map((row) => {
              const planned = actionByPath.get(row.relativePath);
              const isCollapsed = collapsed.has(row.relativePath);
              return (
                <tr
                  key={row.relativePath}
                  onDoubleClick={() => {
                    if (row.kind === 'folder') {
                      toggleCollapse(row.relativePath);
                    } else {
                      onOpenFilePair(
                        resolveLeftFile(row.relativePath),
                        resolveRightFile(row.relativePath),
                        row.relativePath
                      );
                    }
                  }}
                  className="h-7 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/60"
                >
                  <td className="px-3 py-1">
                    {row.left ? (
                      <div
                        className="flex items-center gap-1.5 text-slate-800 dark:text-slate-200"
                        style={{ paddingLeft: `${row.depth * 16}px` }}
                      >
                        {row.kind === 'folder' && (
                          <button
                            type="button"
                            onClick={() => toggleCollapse(row.relativePath)}
                            className="rounded p-0.5 hover:bg-slate-200 dark:hover:bg-slate-700"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>
                        )}
                        <span className="truncate">{row.left.name}</span>
                      </div>
                    ) : (
                      <span className="text-slate-300 dark:text-slate-700">—</span>
                    )}
                  </td>
                  <td className="px-2 py-1 text-right font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {row.left ? formatTimestamp(row.left.modified) : ''}
                  </td>
                  <td className="border-x border-slate-200 bg-slate-50/70 px-2 py-1 text-center dark:border-slate-800 dark:bg-slate-900/50">
                    {planned ? (
                      actionBadge(planned)
                    ) : (
                      <span className="text-[11px] text-slate-400">No change</span>
                    )}
                  </td>
                  <td className="px-3 py-1">
                    {row.right ? (
                      <div
                        className="flex items-center gap-1.5 text-slate-800 dark:text-slate-200"
                        style={{ paddingLeft: `${row.depth * 16}px` }}
                      >
                        {row.kind === 'folder' && <span className="inline-block w-4 shrink-0" />}
                        <span className="truncate">{row.right.name}</span>
                      </div>
                    ) : (
                      <span className="text-slate-300 dark:text-slate-700">—</span>
                    )}
                  </td>
                  <td className="px-2 py-1 text-right font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {row.right ? formatTimestamp(row.right.modified) : ''}
                  </td>
                </tr>
              );
            })}
            {treeBottomSpacer > 0 && (
              <tr aria-hidden="true">
                <td colSpan={5} style={{ height: `${treeBottomSpacer}px`, padding: 0 }} />
              </tr>
            )}
          </tbody>
        </table>

        {flattenedTree.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-xs text-slate-500 dark:text-slate-400">
            <p>
              {filtersActive
                ? 'No files match the active Sync name filters.'
                : 'No items in comparison.'}
            </p>
            {filtersActive && (
              <button
                type="button"
                onClick={() => setFiltersSuppressed(true)}
                className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <FilterX className="h-3.5 w-3.5" />
                Temporarily Disable Filters
              </button>
            )}
          </div>
        )}
      </div>

      {/* Draggable Horizontal Split Divider */}
      <div
        onMouseDown={handleStartHorizontalResize}
        onDoubleClick={() => setActionPaneHeight(208)}
        title="Drag to resize Sync Action Preview (double-click to reset)"
        className="group flex h-1.5 shrink-0 cursor-row-resize items-center justify-center bg-slate-100 hover:bg-blue-200/80 dark:bg-slate-900 dark:hover:bg-blue-900/60"
      >
        <div className="h-0.5 w-10 rounded-full bg-slate-300 group-hover:bg-blue-500 dark:bg-slate-700 dark:group-hover:bg-blue-400" />
      </div>

      {/* Lower Virtualized Sync Action Preview Pane */}
      <div
        style={{ height: `${actionPaneHeight}px` }}
        className="flex shrink-0 flex-col bg-slate-50/70 dark:bg-slate-900/70"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <span>Sync Action Preview ({plan.length.toLocaleString()} items)</span>
          <div className="flex items-center gap-3 font-normal normal-case tabular-nums">
            <span className="text-emerald-700 dark:text-emerald-400">
              → Right: {copyRightCount.toLocaleString()}
            </span>
            <span className="text-blue-700 dark:text-blue-400">
              ← Left: {copyLeftCount.toLocaleString()}
            </span>
            <span className="text-red-600 dark:text-red-400">
              Delete: {deleteCount.toLocaleString()}
            </span>
            {conflictCount > 0 && (
              <span className="text-amber-600 dark:text-amber-400">
                Conflicts: {conflictCount.toLocaleString()}
              </span>
            )}
          </div>
        </div>

        <div ref={actionScrollRef} onScroll={handleActionScroll} className="min-h-0 flex-1 overflow-auto">
          {plan.length === 0 ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              Both folders are already synchronized under &ldquo;{activeModeObj.label}&rdquo;
              {filtersActive ? ' (within active filters)' : ''}.
            </div>
          ) : (
            <table className="w-full table-fixed border-collapse text-xs">
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {actionTopSpacer > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={4} style={{ height: `${actionTopSpacer}px`, padding: 0 }} />
                  </tr>
                )}
                {actionVisibleSlice.map((item) => (
                  <tr
                    key={`${item.action}:${item.relativePath}`}
                    className="h-[26px] hover:bg-white dark:hover:bg-slate-800/50"
                  >
                    <td className="w-32 px-3 py-1">{actionBadge(item)}</td>
                    <td className="truncate px-2 py-1 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                      {item.relativePath}
                    </td>
                    <td className="w-48 truncate px-2 py-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {item.reason}
                    </td>
                    <td className="w-24 px-3 py-1 text-right font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      {formatBytes(item.size)}
                    </td>
                  </tr>
                ))}
                {actionBottomSpacer > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={4} style={{ height: `${actionBottomSpacer}px`, padding: 0 }} />
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Status Bar */}
      <div className="flex items-center justify-between border-t border-slate-200 bg-slate-100 px-3 py-1 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <div className="flex items-center gap-3 tabular-nums">
          <span>
            Showing <strong>{stats.totalFiles.toLocaleString()}</strong>
            {hiddenByFilterCount > 0 ? ` / ${totalUnfilteredFiles.toLocaleString()}` : ''} files
          </span>
          {filtersActive && (
            <span className="font-medium text-blue-700 dark:text-blue-400">
              Filters active ({hiddenByFilterCount.toLocaleString()} hidden)
            </span>
          )}
          {autoReload && isTauriDesktop() && (
            <span className="font-medium text-emerald-700 dark:text-emerald-400">
              Auto-reload active
            </span>
          )}
        </div>
        <div className="truncate text-right font-medium text-blue-700 dark:text-blue-400">
          {feedback ??
            (isTauriDesktop() && leftVfs.nativePath && rightVfs.nativePath
              ? 'Native parallel disk sync ready'
              : 'Preview & execute sync directly on your workspace')}
        </div>
      </div>

      <RulesModal
        open={rulesOpen}
        sessionTitle="Folder Sync"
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
        onClose={() => setRulesOpen(false)}
      />

      {onSaveSession && (
        <SaveSessionModal
          open={saveModalOpen}
          onClose={() => setSaveModalOpen(false)}
          sessionType="folder-sync"
          existingSessionId={savedSessionId}
          defaultName={sessionName || `${leftVfs.root.name} ⇄ ${rightVfs.root.name}`}
          leftLabel={leftVfs.label}
          rightLabel={rightVfs.label}
          leftNativePath={leftVfs.nativePath}
          rightNativePath={rightVfs.nativePath}
          filters={{
            ...nameFilters,
            criteria,
            importance,
            syncPreset: mode,
          }}
          onSave={(payload) => {
            onSaveSession(payload);
            setSaveModalOpen(false);
            flashFeedback(`Saved sync session "${payload.name}"`);
          }}
        />
      )}
    </div>
  );
};
