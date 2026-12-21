/// <reference lib="webworker" />

import {
  CompareCriteria,
  ComparedRow,
  FolderDisplayFilter,
  ImportanceRules,
  VfsFolder,
} from '../engine/types';
import {
  ExtensionStat,
  FolderSortDir,
  FolderSortKey,
  FolderStats,
  compareFolders,
  computeFolderStats,
  filterComparedRows,
  sortComparedRows,
} from '../engine/folderDiff';

export type FolderDiffWorkerRequest =
  | {
      type: 'set-roots';
      rootsVersion: number;
      leftRoot: VfsFolder;
      rightRoot: VfsFolder;
    }
  | {
      type: 'compute';
      jobId: number;
      rootsVersion: number;
      criteria: CompareCriteria;
      importance: ImportanceRules;
      filterExpr: string;
      flatten: boolean;
      displayFilter: FolderDisplayFilter;
      ignoreUnimportant: boolean;
      sortBy?: FolderSortKey;
      sortDir?: FolderSortDir;
    };

export type FolderDiffWorkerResponse =
  | {
      type: 'roots-indexed';
      rootsVersion: number;
      extensions: ExtensionStat[];
      folderNames: string[];
      totalUnfilteredFiles: number;
    }
  | {
      type: 'result';
      jobId: number;
      rootsVersion: number;
      rawRows: ComparedRow[];
      visibleRows: ComparedRow[];
      stats: FolderStats;
      elapsedMs: number;
    };

let cachedVersion = -1;
let cachedLeftRoot: VfsFolder | null = null;
let cachedRightRoot: VfsFolder | null = null;

/**
 * Single-pass workspace metadata indexer (replaces 3 separate full-tree walks).
 */
function indexWorkspaceSinglePass(leftRoot: VfsFolder, rightRoot: VfsFolder): {
  extensions: ExtensionStat[];
  folderNames: string[];
  totalUnfilteredFiles: number;
} {
  const seenFilePaths = new Set<string>();
  const extCounts = new Map<string, number>();
  const folderNameSet = new Set<string>();

  const walk = (folder: VfsFolder) => {
    const children = folder.children;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.kind === 'folder') {
        folderNameSet.add(child.name);
        walk(child);
      } else {
        const key = child.path.toLowerCase();
        if (seenFilePaths.has(key)) continue;
        seenFilePaths.add(key);
        const dotIdx = child.name.lastIndexOf('.');
        if (dotIdx > 0 && dotIdx < child.name.length - 1) {
          const ext = child.name.slice(dotIdx).toLowerCase();
          extCounts.set(ext, (extCounts.get(ext) ?? 0) + 1);
        }
      }
    }
  };

  walk(leftRoot);
  walk(rightRoot);

  const extensions = Array.from(extCounts.entries())
    .map(([ext, count]) => ({ ext, mask: `*${ext}`, count }))
    .sort((a, b) => b.count - a.count || a.ext.localeCompare(b.ext));

  const folderNames = Array.from(folderNameSet).sort((a, b) => a.localeCompare(b));

  return {
    extensions,
    folderNames,
    totalUnfilteredFiles: seenFilePaths.size,
  };
}

/**
 * Strip heavy node children from ComparedRow.left / ComparedRow.right on folder rows
 * before posting back to main thread so structured clone stays tiny & instant.
 */
function compactRowsForTransfer(rows: ComparedRow[]): ComparedRow[] {
  const out = new Array<ComparedRow>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.kind === 'folder') {
      out[i] = {
        id: r.id,
        relativePath: r.relativePath,
        name: r.name,
        kind: 'folder',
        depth: r.depth,
        left: r.left
          ? { kind: 'folder', name: r.left.name, path: r.left.path, modified: r.left.modified, children: [] }
          : undefined,
        right: r.right
          ? { kind: 'folder', name: r.right.name, path: r.right.path, modified: r.right.modified, children: [] }
          : undefined,
        status: r.status,
        hasMixedDiffOrphan: r.hasMixedDiffOrphan,
        children: compactRowsForTransfer(r.children),
      };
    } else {
      out[i] = {
        id: r.id,
        relativePath: r.relativePath,
        name: r.name,
        kind: 'file',
        depth: r.depth,
        left: r.left && r.left.kind === 'file'
          ? {
              kind: 'file',
              name: r.left.name,
              path: r.left.path,
              size: r.left.size,
              modified: r.left.modified,
              crc32: r.left.crc32,
              crcComputed: r.left.crcComputed,
              mediaKind: r.left.mediaKind,
              nativePath: r.left.nativePath,
            }
          : undefined,
        right: r.right && r.right.kind === 'file'
          ? {
              kind: 'file',
              name: r.right.name,
              path: r.right.path,
              size: r.right.size,
              modified: r.right.modified,
              crc32: r.right.crc32,
              crcComputed: r.right.crcComputed,
              mediaKind: r.right.mediaKind,
              nativePath: r.right.nativePath,
            }
          : undefined,
        status: r.status,
        children: [],
      };
    }
  }
  return out;
}

self.onmessage = (event: MessageEvent<FolderDiffWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'set-roots') {
    cachedVersion = msg.rootsVersion;
    cachedLeftRoot = msg.leftRoot;
    cachedRightRoot = msg.rightRoot;

    const indexed = indexWorkspaceSinglePass(msg.leftRoot, msg.rightRoot);
    const resp: FolderDiffWorkerResponse = {
      type: 'roots-indexed',
      rootsVersion: msg.rootsVersion,
      extensions: indexed.extensions,
      folderNames: indexed.folderNames,
      totalUnfilteredFiles: indexed.totalUnfilteredFiles,
    };
    self.postMessage(resp);
    return;
  }

  if (msg.type === 'compute') {
    if (!cachedLeftRoot || !cachedRightRoot || msg.rootsVersion !== cachedVersion) {
      return;
    }
    const t0 = performance.now();
    const rawRows = compareFolders(
      cachedLeftRoot,
      cachedRightRoot,
      msg.criteria,
      msg.importance,
      msg.filterExpr,
      msg.flatten
    );
    const stats = computeFolderStats(rawRows);
    const filteredVisible = filterComparedRows(rawRows, msg.displayFilter, msg.ignoreUnimportant);
    const sortBy = msg.sortBy ?? 'name';
    const sortDir = msg.sortDir ?? 'asc';
    const visibleRows =
      sortBy === 'name' && sortDir === 'asc'
        ? filteredVisible
        : sortComparedRows(filteredVisible, sortBy, sortDir);
    const compactVisible = compactRowsForTransfer(visibleRows);
    const compactRaw =
      msg.displayFilter === 'all' && sortBy === 'name' && sortDir === 'asc'
        ? compactVisible
        : compactRowsForTransfer(rawRows);
    const elapsedMs = performance.now() - t0;

    const resp: FolderDiffWorkerResponse = {
      type: 'result',
      jobId: msg.jobId,
      rootsVersion: msg.rootsVersion,
      rawRows: compactRaw,
      visibleRows: compactVisible,
      stats,
      elapsedMs,
    };
    self.postMessage(resp);
  }
};
