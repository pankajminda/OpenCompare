import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CompareCriteria,
  ComparedRow,
  FolderDisplayFilter,
  ImportanceRules,
  VfsFile,
  VfsFolder,
  VfsNode,
} from './types';
import {
  ExtensionStat,
  FolderSortDir,
  FolderSortKey,
  FolderStats,
  collectWorkspaceExtensions,
  collectWorkspaceFolderNames,
  compareFolders,
  computeFolderStats,
  countAllUniqueFiles,
  filterComparedRows,
  sortComparedRows,
} from './folderDiff';
import type {
  FolderDiffWorkerRequest,
  FolderDiffWorkerResponse,
} from '../workers/folderDiff.worker';

export interface FolderDiffWorkerInput {
  leftRoot: VfsFolder;
  rightRoot: VfsFolder;
  criteria: CompareCriteria;
  importance: ImportanceRules;
  filterExpr: string;
  flatten: boolean;
  displayFilter: FolderDisplayFilter;
  ignoreUnimportant: boolean;
  sortBy?: FolderSortKey;
  sortDir?: FolderSortDir;
}

export interface FolderDiffWorkerResult {
  rawRows: ComparedRow[];
  visibleRows: ComparedRow[];
  stats: FolderStats;
  extensions: ExtensionStat[];
  folderNames: string[];
  totalUnfilteredFiles: number;
  isComputing: boolean;
  lastComputeMs: number | null;
  resolveLeftNode: (relativePath: string) => VfsNode | undefined;
  resolveRightNode: (relativePath: string) => VfsNode | undefined;
  resolveLeftFile: (relativePath: string) => VfsFile | undefined;
  resolveRightFile: (relativePath: string) => VfsFile | undefined;
}

/**
 * Strip non-essential/large browser blobs (File handles, image data URLs) before transferring
 * VfsFolder trees to the Web Worker so structured clone stays fast on 100k+ files.
 */
function stripForWorker(folder: VfsFolder): VfsFolder {
  const children = new Array<VfsNode>(folder.children.length);
  for (let i = 0; i < folder.children.length; i++) {
    const c = folder.children[i];
    if (c.kind === 'folder') {
      children[i] = stripForWorker(c);
    } else {
      children[i] = {
        kind: 'file',
        name: c.name,
        path: c.path,
        size: c.size,
        modified: c.modified,
        crc32: c.crc32,
        crcComputed: c.crcComputed,
        mediaKind: c.mediaKind,
        nativePath: c.nativePath,
        // Preserve in-memory text/binary for small demo/rules files; lazy disk/browser files have these undefined
        textContent: c.textContent,
        binaryContent: c.binaryContent,
      };
    }
  }
  return {
    kind: 'folder',
    name: folder.name,
    path: folder.path,
    modified: folder.modified,
    children,
  };
}

function buildNodeLookupMap(root: VfsFolder): Map<string, VfsNode> {
  const map = new Map<string, VfsNode>();
  const walk = (folder: VfsFolder) => {
    for (let i = 0; i < folder.children.length; i++) {
      const child = folder.children[i];
      map.set(child.path, child);
      if (child.kind === 'folder') {
        walk(child);
      }
    }
  };
  walk(root);
  return map;
}

/**
 * Offloads Folder Compare delta calculation, name-mask filtering, stats aggregation,
 * and workspace indexing to a persistent Web Worker with cached root trees and
 * latest-job-wins cancellation. Falls back cleanly to synchronous computation if
 * Web Workers are unavailable.
 */
export function useFolderDiffWorker(input: FolderDiffWorkerInput): FolderDiffWorkerResult {
  const {
    leftRoot,
    rightRoot,
    criteria,
    importance,
    filterExpr,
    flatten,
    displayFilter,
    ignoreUnimportant,
    sortBy = 'name',
    sortDir = 'asc',
  } = input;

  // O(1) main-thread maps to resolve full live VfsNodes (including File handles & content)
  const leftNodeMap = useMemo(() => buildNodeLookupMap(leftRoot), [leftRoot]);
  const rightNodeMap = useMemo(() => buildNodeLookupMap(rightRoot), [rightRoot]);

  // Compute initial state synchronously once for instant first paint on small default workspace
  const initialState = useMemo(() => {
    const raw = compareFolders(leftRoot, rightRoot, criteria, importance, filterExpr, flatten);
    const st = computeFolderStats(raw);
    const vis = filterComparedRows(raw, displayFilter, ignoreUnimportant);
    return {
      rawRows: raw,
      visibleRows: vis,
      stats: st,
      extensions: collectWorkspaceExtensions(leftRoot, rightRoot),
      folderNames: collectWorkspaceFolderNames(leftRoot, rightRoot),
      totalUnfilteredFiles: countAllUniqueFiles(leftRoot, rightRoot),
    };
    // Intentionally run once for initial mount snapshot; worker handles all updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [rawRows, setRawRows] = useState<ComparedRow[]>(initialState.rawRows);
  const [visibleRows, setVisibleRows] = useState<ComparedRow[]>(initialState.visibleRows);
  const [stats, setStats] = useState<FolderStats>(initialState.stats);
  const [extensions, setExtensions] = useState<ExtensionStat[]>(initialState.extensions);
  const [folderNames, setFolderNames] = useState<string[]>(initialState.folderNames);
  const [totalUnfilteredFiles, setTotalUnfilteredFiles] = useState<number>(
    initialState.totalUnfilteredFiles
  );
  const [isComputing, setIsComputing] = useState(false);
  const [lastComputeMs, setLastComputeMs] = useState<number | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const workerFailedRef = useRef(false);
  const rootsVersionRef = useRef(0);
  const jobIdRef = useRef(0);

  // Initialize persistent Web Worker once
  useEffect(() => {
    if (typeof Worker === 'undefined') {
      workerFailedRef.current = true;
      return;
    }

    try {
      const worker = new Worker(
        new URL('../workers/folderDiff.worker.ts', import.meta.url),
        { type: 'module' }
      );
      worker.onmessage = (event: MessageEvent<FolderDiffWorkerResponse>) => {
        const msg = event.data;
        if (msg.type === 'roots-indexed') {
          if (msg.rootsVersion !== rootsVersionRef.current) return;
          setExtensions(msg.extensions);
          setFolderNames(msg.folderNames);
          setTotalUnfilteredFiles(msg.totalUnfilteredFiles);
          return;
        }
        if (msg.type === 'result') {
          if (msg.jobId !== jobIdRef.current) return;
          setRawRows(msg.rawRows);
          setVisibleRows(msg.visibleRows);
          setStats(msg.stats);
          setLastComputeMs(msg.elapsedMs);
          setIsComputing(false);
        }
      };
      worker.onerror = () => {
        workerFailedRef.current = true;
        setIsComputing(false);
      };
      workerRef.current = worker;

      return () => {
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      workerFailedRef.current = true;
      return;
    }
  }, []);

  // Push root trees to worker ONLY when leftRoot or rightRoot actually changes
  useEffect(() => {
    const nextVersion = ++rootsVersionRef.current;
    const worker = workerRef.current;

    if (!worker || workerFailedRef.current) {
      setExtensions(collectWorkspaceExtensions(leftRoot, rightRoot));
      setFolderNames(collectWorkspaceFolderNames(leftRoot, rightRoot));
      setTotalUnfilteredFiles(countAllUniqueFiles(leftRoot, rightRoot));
      return;
    }

    const req: FolderDiffWorkerRequest = {
      type: 'set-roots',
      rootsVersion: nextVersion,
      leftRoot: stripForWorker(leftRoot),
      rightRoot: stripForWorker(rightRoot),
    };
    worker.postMessage(req);
  }, [leftRoot, rightRoot]);

  // Trigger off-main-thread delta calculation whenever roots, criteria, filters, or view options change
  useEffect(() => {
    const nextJobId = ++jobIdRef.current;
    const currentVersion = rootsVersionRef.current;
    const worker = workerRef.current;

    if (!worker || workerFailedRef.current) {
      const t0 = performance.now();
      const raw = compareFolders(leftRoot, rightRoot, criteria, importance, filterExpr, flatten);
      const st = computeFolderStats(raw);
      const filteredVis = filterComparedRows(raw, displayFilter, ignoreUnimportant);
      const vis =
        sortBy === 'name' && sortDir === 'asc'
          ? filteredVis
          : sortComparedRows(filteredVis, sortBy, sortDir);
      setRawRows(raw);
      setVisibleRows(vis);
      setStats(st);
      setLastComputeMs(performance.now() - t0);
      setIsComputing(false);
      return;
    }

    setIsComputing(true);
    const req: FolderDiffWorkerRequest = {
      type: 'compute',
      jobId: nextJobId,
      rootsVersion: currentVersion,
      criteria,
      importance,
      filterExpr,
      flatten,
      displayFilter,
      ignoreUnimportant,
      sortBy,
      sortDir,
    };
    worker.postMessage(req);
  }, [
    leftRoot,
    rightRoot,
    criteria,
    importance,
    filterExpr,
    flatten,
    displayFilter,
    ignoreUnimportant,
    sortBy,
    sortDir,
  ]);

  const resolveLeftNode = useMemo(
    () => (relativePath: string) => leftNodeMap.get(relativePath),
    [leftNodeMap]
  );
  const resolveRightNode = useMemo(
    () => (relativePath: string) => rightNodeMap.get(relativePath),
    [rightNodeMap]
  );
  const resolveLeftFile = useMemo(
    () => (relativePath: string) => {
      const n = leftNodeMap.get(relativePath);
      return n?.kind === 'file' ? n : undefined;
    },
    [leftNodeMap]
  );
  const resolveRightFile = useMemo(
    () => (relativePath: string) => {
      const n = rightNodeMap.get(relativePath);
      return n?.kind === 'file' ? n : undefined;
    },
    [rightNodeMap]
  );

  return {
    rawRows,
    visibleRows,
    stats,
    extensions,
    folderNames,
    totalUnfilteredFiles,
    isComputing,
    lastComputeMs,
    resolveLeftNode,
    resolveRightNode,
    resolveLeftFile,
    resolveRightFile,
  };
}
