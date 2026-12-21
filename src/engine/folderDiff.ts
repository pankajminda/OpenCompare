import {
  CompareCriteria,
  CompareStatus,
  ComparedRow,
  FolderDisplayFilter,
  FolderSessionFilters,
  ImportanceRules,
  SyncAction,
  SyncPreset,
  VfsFile,
  VfsFolder,
  VfsNode,
} from './types';
import { normalizeLineForImportance } from './textDiff';
import { detectLanguageFromFilename } from './syntax';
import { formatBytes, formatTimestamp } from './vfs';

const NAME_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export const EMPTY_FOLDER_FILTERS: FolderSessionFilters = {
  includeFiles: '',
  excludeFiles: '',
  includeFolders: '',
  excludeFolders: '',
};

function patternToMatcher(pattern: string): (name: string, relativePath?: string) => boolean {
  const hasWildcard = pattern.includes('*') || pattern.includes('?');
  if (hasWildcard) {
    const escaped = pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.');
    const rx = new RegExp(`^${escaped}$`, 'i');
    return (name: string) => rx.test(name);
  }
  const needle = pattern.toLowerCase();
  return (name: string, relativePath?: string) => {
    if (name.toLowerCase().includes(needle)) return true;
    if (relativePath && relativePath.toLowerCase().includes(needle)) return true;
    return false;
  };
}

export function splitMaskTokens(raw: string): string[] {
  return raw
    .split(/[;,\r\n\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function isMatchAllFileToken(token: string): boolean {
  return token === '*' || token === '*.*';
}

function isMatchAllFolderToken(token: string): boolean {
  return token === '*';
}

export function tokensToMultiline(raw: string): string {
  return splitMaskTokens(raw).join('\n');
}

export function multilineToSemicolon(raw: string): string {
  return splitMaskTokens(raw).join('; ');
}

export function parseMaskExprToStructured(expr: string): Pick<
  FolderSessionFilters,
  'includeFiles' | 'excludeFiles' | 'includeFolders' | 'excludeFolders'
> {
  const incFiles: string[] = [];
  const excFiles: string[] = [];
  const incFolders: string[] = [];
  const excFolders: string[] = [];

  for (const token of splitMaskTokens(expr)) {
    const isExclude = token.startsWith('-');
    const clean = isExclude ? token.slice(1).trim() : token;
    if (!clean) continue;

    if (clean.endsWith('/') || clean.endsWith('\\')) {
      const folderName = clean.slice(0, -1).trim();
      if (!folderName) continue;
      if (isExclude) excFolders.push(folderName);
      else if (!isMatchAllFolderToken(folderName)) incFolders.push(folderName);
    } else if (isExclude) {
      excFiles.push(clean);
    } else if (!isMatchAllFileToken(clean)) {
      incFiles.push(clean);
    }
  }

  return {
    includeFiles: incFiles.join('; '),
    excludeFiles: excFiles.join('; '),
    includeFolders: incFolders.join('; '),
    excludeFolders: excFolders.join('; '),
  };
}

export function composeMaskExprFromStructured(
  filters: Pick<
    FolderSessionFilters,
    'includeFiles' | 'excludeFiles' | 'includeFolders' | 'excludeFolders'
  >
): string {
  const parts: string[] = [];
  for (const t of splitMaskTokens(filters.includeFiles)) {
    const clean = t.replace(/^-/, '');
    if (clean && !isMatchAllFileToken(clean)) parts.push(clean);
  }
  for (const t of splitMaskTokens(filters.excludeFiles)) {
    const clean = t.replace(/^-/, '');
    if (clean) parts.push(`-${clean}`);
  }
  for (const t of splitMaskTokens(filters.includeFolders)) {
    const clean = t.replace(/^-/, '').replace(/[\\/]+$/, '');
    if (clean && !isMatchAllFolderToken(clean)) parts.push(`${clean}/`);
  }
  for (const t of splitMaskTokens(filters.excludeFolders)) {
    const clean = t.replace(/^-/, '').replace(/[\\/]+$/, '');
    if (clean) parts.push(`-${clean}/`);
  }
  return parts.join('; ');
}

export function hasActiveNameFilters(
  filters: Pick<
    FolderSessionFilters,
    'includeFiles' | 'excludeFiles' | 'includeFolders' | 'excludeFolders'
  >
): boolean {
  const incFiles = splitMaskTokens(filters.includeFiles).filter((t) => !isMatchAllFileToken(t));
  const excFiles = splitMaskTokens(filters.excludeFiles);
  const incFolders = splitMaskTokens(filters.includeFolders).filter(
    (t) => !isMatchAllFolderToken(t)
  );
  const excFolders = splitMaskTokens(filters.excludeFolders);
  return incFiles.length > 0 || excFiles.length > 0 || incFolders.length > 0 || excFolders.length > 0;
}

export function countActiveNameFilterRules(
  filters: Pick<
    FolderSessionFilters,
    'includeFiles' | 'excludeFiles' | 'includeFolders' | 'excludeFolders'
  >
): number {
  const incFiles = splitMaskTokens(filters.includeFiles).filter((t) => !isMatchAllFileToken(t));
  const excFiles = splitMaskTokens(filters.excludeFiles);
  const incFolders = splitMaskTokens(filters.includeFolders).filter(
    (t) => !isMatchAllFolderToken(t)
  );
  const excFolders = splitMaskTokens(filters.excludeFolders);
  return incFiles.length + excFiles.length + incFolders.length + excFolders.length;
}

export interface ParsedNameFilter {
  includeFiles: Array<(name: string, path?: string) => boolean>;
  excludeFiles: Array<(name: string, path?: string) => boolean>;
  includeFolders: Array<(name: string, path?: string) => boolean>;
  excludeFolders: Array<(name: string, path?: string) => boolean>;
  hasActiveFilter: boolean;
}

export function parseFilterExpression(expr: string): ParsedNameFilter {
  const structured = parseMaskExprToStructured(expr);
  const includeFiles = splitMaskTokens(structured.includeFiles)
    .filter((t) => !isMatchAllFileToken(t))
    .map(patternToMatcher);
  const excludeFiles = splitMaskTokens(structured.excludeFiles).map(patternToMatcher);
  const includeFolders = splitMaskTokens(structured.includeFolders)
    .filter((t) => !isMatchAllFolderToken(t))
    .map(patternToMatcher);
  const excludeFolders = splitMaskTokens(structured.excludeFolders).map(patternToMatcher);

  return {
    includeFiles,
    excludeFiles,
    includeFolders,
    excludeFolders,
    hasActiveFilter:
      includeFiles.length > 0 ||
      excludeFiles.length > 0 ||
      includeFolders.length > 0 ||
      excludeFolders.length > 0,
  };
}

function isFolderExcluded(node: VfsFolder, parsed: ParsedNameFilter): boolean {
  return parsed.excludeFolders.some((fn) => fn(node.name, node.path));
}

function isFolderIncluded(node: VfsFolder, parsed: ParsedNameFilter): boolean {
  if (parsed.includeFolders.length === 0) return true;
  return parsed.includeFolders.some((fn) => fn(node.name, node.path));
}

function matchesFileFilter(file: VfsFile, parsed: ParsedNameFilter): boolean {
  if (parsed.excludeFiles.some((fn) => fn(file.name, file.path))) {
    return false;
  }
  if (parsed.includeFiles.length > 0) {
    return parsed.includeFiles.some((fn) => fn(file.name, file.path));
  }
  return true;
}

export interface ExtensionStat {
  ext: string; // e.g. ".rs"
  mask: string; // e.g. "*.rs"
  count: number;
}

export function collectWorkspaceExtensions(
  leftRoot: VfsFolder,
  rightRoot: VfsFolder
): ExtensionStat[] {
  const seenPaths = new Set<string>();
  const counts = new Map<string, number>();

  const walk = (folder: VfsFolder) => {
    for (const child of folder.children) {
      if (child.kind === 'folder') {
        walk(child);
      } else {
        const key = child.path.toLowerCase();
        if (seenPaths.has(key)) continue;
        seenPaths.add(key);
        const dotIdx = child.name.lastIndexOf('.');
        if (dotIdx > 0 && dotIdx < child.name.length - 1) {
          const ext = child.name.slice(dotIdx).toLowerCase();
          counts.set(ext, (counts.get(ext) ?? 0) + 1);
        }
      }
    }
  };

  walk(leftRoot);
  walk(rightRoot);

  return Array.from(counts.entries())
    .map(([ext, count]) => ({ ext, mask: `*${ext}`, count }))
    .sort((a, b) => b.count - a.count || a.ext.localeCompare(b.ext));
}

export function collectWorkspaceFolderNames(
  leftRoot: VfsFolder,
  rightRoot: VfsFolder
): string[] {
  const names = new Set<string>();
  const walk = (folder: VfsFolder) => {
    for (const child of folder.children) {
      if (child.kind === 'folder') {
        names.add(child.name);
        walk(child);
      }
    }
  };
  walk(leftRoot);
  walk(rightRoot);
  return Array.from(names).sort((a, b) => a.localeCompare(b));
}

export function countAllUniqueFiles(leftRoot: VfsFolder, rightRoot: VfsFolder): number {
  const seen = new Set<string>();
  const walk = (folder: VfsFolder) => {
    for (const child of folder.children) {
      if (child.kind === 'folder') walk(child);
      else seen.add(child.path.toLowerCase());
    }
  };
  walk(leftRoot);
  walk(rightRoot);
  return seen.size;
}

export function compareFilePair(
  left: VfsFile,
  right: VfsFile,
  criteria: CompareCriteria,
  importance: ImportanceRules
): CompareStatus {
  // 1. Rules-based content comparison (language-aware comments + YAML/Python indentation sensitive)
  if (criteria.contentMode === 'rules' && left.textContent !== undefined && right.textContent !== undefined) {
    if (left.textContent === right.textContent) {
      return 'same';
    }
    const lang = detectLanguageFromFilename(left.name);
    const leftNorm = left.textContent
      .split(/\r?\n/)
      .map((l) => normalizeLineForImportance(l, importance, lang))
      .join('\n');
    const rightNorm = right.textContent
      .split(/\r?\n/)
      .map((l) => normalizeLineForImportance(l, importance, lang))
      .join('\n');
    if (leftNorm === rightNorm) {
      return 'unimportant';
    }
    return determineNewerOrDiff(left, right, criteria);
  }

  // 2. Binary byte-by-byte comparison (or streaming CRC32 + exact size when raw buffers aren't retained in RAM)
  if (criteria.contentMode === 'binary') {
    if (left.binaryContent && right.binaryContent) {
      if (left.binaryContent.length === right.binaryContent.length) {
        let equal = true;
        for (let i = 0; i < left.binaryContent.length; i++) {
          if (left.binaryContent[i] !== right.binaryContent[i]) {
            equal = false;
            break;
          }
        }
        if (equal) return 'same';
      }
      return determineNewerOrDiff(left, right, criteria);
    }
    if (left.crcComputed !== false && right.crcComputed !== false) {
      if (left.size === right.size && left.crc32 === right.crc32) {
        return 'same';
      }
      return determineNewerOrDiff(left, right, criteria);
    }
  }

  // 3. CRC32 comparison (only when CRC hashes were actually computed for both sides)
  if (
    criteria.contentMode === 'crc' &&
    left.crcComputed !== false &&
    right.crcComputed !== false
  ) {
    if (left.crc32 === right.crc32 && left.size === right.size) {
      return 'same';
    }
    return determineNewerOrDiff(left, right, criteria);
  }

  // 4. Quick metadata tests
  let different = false;
  if (criteria.compareFilenameCase && left.name !== right.name) {
    different = true;
  }
  if (criteria.compareSize && left.size !== right.size) {
    different = true;
  }
  if (criteria.compareTimestamp) {
    const diffSec = Math.abs(left.modified - right.modified) / 1000;
    const isExactDst = criteria.ignoreDst && Math.abs(diffSec - 3600) <= criteria.timestampToleranceSec;
    if (diffSec > criteria.timestampToleranceSec && !isExactDst) {
      different = true;
    }
  }

  if (!different) return 'same';
  return determineNewerOrDiff(left, right, criteria);
}

function determineNewerOrDiff(
  left: VfsFile,
  right: VfsFile,
  criteria: CompareCriteria
): CompareStatus {
  const diffSec = (left.modified - right.modified) / 1000;
  if (Math.abs(diffSec) > criteria.timestampToleranceSec) {
    return diffSec > 0 ? 'left-newer' : 'right-newer';
  }
  return 'diff';
}

function aggregateFolderInfo(children: ComparedRow[]): {
  status: CompareStatus;
  hasMixedDiffOrphan: boolean;
} {
  if (children.length === 0) return { status: 'same', hasMixedDiffOrphan: false };
  let hasDiff = false;
  let hasLeftNewer = false;
  let hasRightNewer = false;
  let hasLeftOrphan = false;
  let hasRightOrphan = false;
  let hasUnimportant = false;
  let childMixed = false;

  for (const child of children) {
    if (child.hasMixedDiffOrphan) childMixed = true;
    if (child.status === 'diff') hasDiff = true;
    else if (child.status === 'left-newer') hasLeftNewer = true;
    else if (child.status === 'right-newer') hasRightNewer = true;
    else if (child.status === 'left-orphan') hasLeftOrphan = true;
    else if (child.status === 'right-orphan') hasRightOrphan = true;
    else if (child.status === 'unimportant') hasUnimportant = true;
  }

  const anyDiff = hasDiff || hasLeftNewer || hasRightNewer;
  const anyOrphan = hasLeftOrphan || hasRightOrphan;
  const hasMixedDiffOrphan = childMixed || (anyDiff && anyOrphan);

  if (hasDiff || (hasLeftNewer && hasRightNewer)) return { status: 'diff', hasMixedDiffOrphan };
  if (hasLeftNewer) return { status: 'left-newer', hasMixedDiffOrphan };
  if (hasRightNewer) return { status: 'right-newer', hasMixedDiffOrphan };
  if (hasLeftOrphan && hasRightOrphan) return { status: 'diff', hasMixedDiffOrphan };
  if (hasLeftOrphan) return { status: 'left-orphan', hasMixedDiffOrphan };
  if (hasRightOrphan) return { status: 'right-orphan', hasMixedDiffOrphan };
  if (hasUnimportant) return { status: 'unimportant', hasMixedDiffOrphan };
  return { status: 'same', hasMixedDiffOrphan };
}

function collectFlatFiles(
  folder: VfsFolder,
  parsedFilter: ParsedNameFilter,
  inIncludedFolder: boolean
): VfsFile[] {
  const out: VfsFile[] = [];
  for (const child of folder.children) {
    if (child.kind === 'folder') {
      if (isFolderExcluded(child, parsedFilter)) continue;
      const childIncluded = inIncludedFolder || isFolderIncluded(child, parsedFilter);
      out.push(...collectFlatFiles(child, parsedFilter, childIncluded));
    } else {
      if (inIncludedFolder && matchesFileFilter(child, parsedFilter)) {
        out.push(child);
      }
    }
  }
  return out;
}

export function compareFolders(
  leftRoot: VfsFolder,
  rightRoot: VfsFolder,
  criteria: CompareCriteria,
  importance: ImportanceRules,
  filterExpr: string,
  flatten: boolean
): ComparedRow[] {
  const parsedFilter = parseFilterExpression(filterExpr);
  const rootIncluded = parsedFilter.includeFolders.length === 0;

  if (flatten) {
    const leftFiles = collectFlatFiles(leftRoot, parsedFilter, rootIncluded);
    const rightFiles = collectFlatFiles(rightRoot, parsedFilter, rootIncluded);
    const leftMap = new Map<string, VfsFile>();
    const rightMap = new Map<string, VfsFile>();
    const keyOf = (name: string) => (criteria.compareFilenameCase ? name : name.toLowerCase());

    leftFiles.forEach((f) => leftMap.set(keyOf(f.name), f));
    rightFiles.forEach((f) => rightMap.set(keyOf(f.name), f));

    const allKeys = Array.from(new Set([...leftMap.keys(), ...rightMap.keys()])).sort((a, b) =>
      NAME_COLLATOR.compare(a, b)
    );

    return allKeys.map((key) => {
      const l = leftMap.get(key);
      const r = rightMap.get(key);
      const status: CompareStatus =
        l && r
          ? compareFilePair(l, r, criteria, importance)
          : l
            ? 'left-orphan'
            : 'right-orphan';
      return {
        id: l?.path || r?.path || key,
        relativePath: l?.path || r?.path || key,
        name: l?.name || r?.name || key,
        kind: 'file',
        depth: 0,
        left: l,
        right: r,
        status,
        children: [],
      };
    });
  }

  function diffDir(
    lFolder: VfsFolder | undefined,
    rFolder: VfsFolder | undefined,
    depth: number,
    inIncludedFolder: boolean
  ): ComparedRow[] {
    const keyOf = (name: string) => (criteria.compareFilenameCase ? name : name.toLowerCase());
    const lMap = new Map<string, VfsNode>();
    const rMap = new Map<string, VfsNode>();

    const acceptNode = (c: VfsNode): boolean => {
      if (c.kind === 'folder') {
        return !isFolderExcluded(c, parsedFilter);
      }
      return inIncludedFolder && matchesFileFilter(c, parsedFilter);
    };

    if (lFolder) {
      for (const c of lFolder.children) {
        if (acceptNode(c)) {
          lMap.set(keyOf(c.name), c);
        }
      }
    }
    if (rFolder) {
      for (const c of rFolder.children) {
        if (acceptNode(c)) {
          rMap.set(keyOf(c.name), c);
        }
      }
    }

    const keys = Array.from(new Set([...lMap.keys(), ...rMap.keys()]));
    const rows: ComparedRow[] = [];

    for (const key of keys) {
      const l = lMap.get(key);
      const r = rMap.get(key);
      const name = l?.name ?? r?.name ?? key;
      const relativePath = l?.path ?? r?.path ?? name;

      if (
        (l?.kind === 'folder' || !l) &&
        (r?.kind === 'folder' || !r) &&
        (l?.kind === 'folder' || r?.kind === 'folder')
      ) {
        const folderSample = (l?.kind === 'folder' ? l : r) as VfsFolder;
        const childIncluded = inIncludedFolder || isFolderIncluded(folderSample, parsedFilter);
        const children = diffDir(
          l?.kind === 'folder' ? l : undefined,
          r?.kind === 'folder' ? r : undefined,
          depth + 1,
          childIncluded
        );
        // Prune empty folders when any file/folder mask is active
        if (parsedFilter.hasActiveFilter && children.length === 0) {
          continue;
        }
        const agg = aggregateFolderInfo(children);
        const status: CompareStatus =
          l && r ? agg.status : l ? 'left-orphan' : 'right-orphan';
        rows.push({
          id: relativePath,
          relativePath,
          name,
          kind: 'folder',
          depth,
          left: l,
          right: r,
          status,
          children,
          hasMixedDiffOrphan: Boolean(l && r && agg.hasMixedDiffOrphan),
        });
      } else {
        const status: CompareStatus =
          l?.kind === 'file' && r?.kind === 'file'
            ? compareFilePair(l, r, criteria, importance)
            : l
              ? 'left-orphan'
              : 'right-orphan';
        rows.push({
          id: relativePath,
          relativePath,
          name,
          kind: 'file',
          depth,
          left: l,
          right: r,
          status,
          children: [],
        });
      }
    }

    rows.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      return NAME_COLLATOR.compare(a.name, b.name);
    });

    return rows;
  }

  return diffDir(leftRoot, rightRoot, 0, rootIncluded);
}

export function filterComparedRows(
  rows: ComparedRow[],
  filter: FolderDisplayFilter,
  ignoreUnimportant: boolean
): ComparedRow[] {
  function matchesRow(row: ComparedRow): boolean {
    const effectiveStatus: CompareStatus =
      ignoreUnimportant && row.status === 'unimportant' ? 'same' : row.status;

    switch (filter) {
      case 'all':
        return true;
      case 'same':
        return effectiveStatus === 'same';
      case 'diffs':
        return effectiveStatus !== 'same';
      case 'orphans':
        return effectiveStatus === 'left-orphan' || effectiveStatus === 'right-orphan';
      case 'newer':
        return effectiveStatus === 'left-newer' || effectiveStatus === 'right-newer';
    }
  }

  const result: ComparedRow[] = [];
  for (const row of rows) {
    if (row.kind === 'folder') {
      const filteredChildren = filterComparedRows(row.children, filter, ignoreUnimportant);
      if (filteredChildren.length > 0 || (filter === 'all' && row.children.length === 0) || (filter === 'orphans' && (row.status === 'left-orphan' || row.status === 'right-orphan'))) {
        result.push({
          ...row,
          children: filteredChildren,
          hasVisibleChildren: filteredChildren.length > 0,
        });
      }
    } else if (matchesRow(row)) {
      result.push(row);
    }
  }
  return result;
}

export type FolderSortKey = 'name' | 'size' | 'modified' | 'status';
export type FolderSortDir = 'asc' | 'desc';

const STATUS_SORT_RANK: Record<CompareStatus, number> = {
  diff: 0,
  'left-newer': 1,
  'right-newer': 2,
  'left-orphan': 3,
  'right-orphan': 4,
  unimportant: 5,
  same: 6,
};

function rowSizeValue(row: ComparedRow): number {
  const ls = row.left?.kind === 'file' ? row.left.size : -1;
  const rs = row.right?.kind === 'file' ? row.right.size : -1;
  return Math.max(ls, rs);
}

function rowModifiedValue(row: ComparedRow): number {
  const lm = row.left?.modified ?? -1;
  const rm = row.right?.modified ?? -1;
  return Math.max(lm, rm);
}

export function sortComparedRows(
  rows: ComparedRow[],
  sortBy: FolderSortKey = 'name',
  sortDir: FolderSortDir = 'asc'
): ComparedRow[] {
  if (rows.length === 0) return rows;
  const dir = sortDir === 'desc' ? -1 : 1;

  const sorted = rows.map((row) =>
    row.kind === 'folder' && row.children.length > 0
      ? { ...row, children: sortComparedRows(row.children, sortBy, sortDir) }
      : row
  );

  sorted.sort((a, b) => {
    // Keep folders grouped above files inside every directory
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;

    let cmp = 0;
    if (sortBy === 'size') {
      cmp = rowSizeValue(a) - rowSizeValue(b);
    } else if (sortBy === 'modified') {
      cmp = rowModifiedValue(a) - rowModifiedValue(b);
    } else if (sortBy === 'status') {
      cmp = STATUS_SORT_RANK[a.status] - STATUS_SORT_RANK[b.status];
    } else {
      cmp = NAME_COLLATOR.compare(a.name, b.name);
    }

    if (cmp !== 0) return cmp * dir;
    return NAME_COLLATOR.compare(a.name, b.name);
  });

  return sorted;
}

export interface FolderStats {
  totalFiles: number;
  same: number;
  different: number;
  unimportant: number;
  leftOrphans: number;
  rightOrphans: number;
}

export function computeFolderStats(rows: ComparedRow[]): FolderStats {
  const stats: FolderStats = {
    totalFiles: 0,
    same: 0,
    different: 0,
    unimportant: 0,
    leftOrphans: 0,
    rightOrphans: 0,
  };

  function walk(list: ComparedRow[]) {
    for (const r of list) {
      if (r.kind === 'folder') {
        walk(r.children);
      } else {
        stats.totalFiles++;
        if (r.status === 'same') stats.same++;
        else if (r.status === 'unimportant') stats.unimportant++;
        else if (r.status === 'left-orphan') stats.leftOrphans++;
        else if (r.status === 'right-orphan') stats.rightOrphans++;
        else stats.different++;
      }
    }
  }
  walk(rows);
  return stats;
}

export function planSyncActions(rows: ComparedRow[], preset: SyncPreset): SyncAction[] {
  const actions: SyncAction[] = [];

  function walk(list: ComparedRow[]) {
    for (const row of list) {
      if (row.kind === 'folder') {
        walk(row.children);
        continue;
      }

      const leftFile = row.left?.kind === 'file' ? row.left : undefined;
      const rightFile = row.right?.kind === 'file' ? row.right : undefined;

      if (row.status === 'same' || row.status === 'unimportant') continue;

      if (preset === 'update-right') {
        if (row.status === 'left-orphan' && leftFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'copy-right',
            size: leftFile.size,
            reason: 'Left orphan — copy to right',
            enabled: true,
          });
        } else if ((row.status === 'left-newer' || row.status === 'diff') && leftFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'overwrite-right',
            size: leftFile.size,
            reason: 'Left is newer — update right',
            enabled: true,
          });
        }
      } else if (preset === 'update-left') {
        if (row.status === 'right-orphan' && rightFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'copy-left',
            size: rightFile.size,
            reason: 'Right orphan — copy to left',
            enabled: true,
          });
        } else if ((row.status === 'right-newer' || row.status === 'diff') && rightFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'overwrite-left',
            size: rightFile.size,
            reason: 'Right is newer — update left',
            enabled: true,
          });
        }
      } else if (preset === 'update-both') {
        if (row.status === 'left-orphan' && leftFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'copy-right',
            size: leftFile.size,
            reason: 'Copy left orphan to right',
            enabled: true,
          });
        } else if (row.status === 'right-orphan' && rightFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'copy-left',
            size: rightFile.size,
            reason: 'Copy right orphan to left',
            enabled: true,
          });
        } else if (row.status === 'left-newer' && leftFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'overwrite-right',
            size: leftFile.size,
            reason: 'Left is newer — update right',
            enabled: true,
          });
        } else if (row.status === 'right-newer' && rightFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'overwrite-left',
            size: rightFile.size,
            reason: 'Right is newer — update left',
            enabled: true,
          });
        } else if (row.status === 'diff' && leftFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'conflict',
            size: leftFile.size,
            reason: 'Same timestamp with differing content',
            enabled: false,
          });
        }
      } else if (preset === 'mirror-right') {
        if (row.status === 'left-orphan' && leftFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'copy-right',
            size: leftFile.size,
            reason: 'Mirror: copy new file to right',
            enabled: true,
          });
        } else if (row.status === 'right-orphan' && rightFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'delete-right',
            size: rightFile.size,
            reason: 'Mirror: delete extra orphan on right',
            enabled: true,
          });
        } else if (leftFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'overwrite-right',
            size: leftFile.size,
            reason: 'Mirror: overwrite right to match left',
            enabled: true,
          });
        }
      } else if (preset === 'mirror-left') {
        if (row.status === 'right-orphan' && rightFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'copy-left',
            size: rightFile.size,
            reason: 'Mirror: copy new file to left',
            enabled: true,
          });
        } else if (row.status === 'left-orphan' && leftFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'delete-left',
            size: leftFile.size,
            reason: 'Mirror: delete extra orphan on left',
            enabled: true,
          });
        } else if (rightFile) {
          actions.push({
            id: row.relativePath,
            relativePath: row.relativePath,
            name: row.name,
            kind: 'file',
            action: 'overwrite-left',
            size: rightFile.size,
            reason: 'Mirror: overwrite left to match right',
            enabled: true,
          });
        }
      }
    }
  }

  walk(rows);
  return actions;
}

export function generateFolderHtmlReport(
  leftLabel: string,
  rightLabel: string,
  rows: ComparedRow[]
): string {
  const flat: ComparedRow[] = [];
  const walk = (list: ComparedRow[]) => {
    for (const r of list) {
      flat.push(r);
      if (r.kind === 'folder') walk(r.children);
    }
  };
  walk(rows);

  const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const colorFor = (s: CompareStatus) => {
    if (s === 'same') return '#334155';
    if (s === 'unimportant') return '#2563eb';
    if (s === 'left-orphan' || s === 'right-orphan') return '#7c3aed';
    return '#dc2626';
  };

  const bodyRows = flat
    .map((r) => {
      const indent = '&nbsp;'.repeat(r.depth * 4);
      const lName = r.left ? `${indent}${r.kind === 'folder' ? '📁 ' : ''}${escapeHtml(r.left.name)}` : '';
      const rName = r.right ? `${indent}${r.kind === 'folder' ? '📁 ' : ''}${escapeHtml(r.right.name)}` : '';
      const lSize = r.left?.kind === 'file' ? formatBytes(r.left.size) : '';
      const rSize = r.right?.kind === 'file' ? formatBytes(r.right.size) : '';
      const lMod = r.left ? formatTimestamp(r.left.modified) : '';
      const rMod = r.right ? formatTimestamp(r.right.modified) : '';
      return `<tr style="color:${colorFor(r.status)};border-bottom:1px solid #e2e8f0">
        <td style="padding:6px 10px">${lName}</td>
        <td style="padding:6px 10px;text-align:right;font-family:monospace">${lSize}</td>
        <td style="padding:6px 10px;font-family:monospace">${lMod}</td>
        <td style="padding:6px 10px;text-align:center;font-weight:600">${r.status}</td>
        <td style="padding:6px 10px">${rName}</td>
        <td style="padding:6px 10px;text-align:right;font-family:monospace">${rSize}</td>
        <td style="padding:6px 10px;font-family:monospace">${rMod}</td>
      </tr>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>OpenCompare Folder Report — ${escapeHtml(leftLabel)} vs ${escapeHtml(rightLabel)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 24px; background: #f8fafc; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  p { color: #64748b; font-size: 13px; margin: 0 0 16px; }
  table { width: 100%; border-collapse: collapse; background: #fff; font-size: 13px; border: 1px solid #cbd5e1; }
  th { background: #f1f5f9; text-align: left; padding: 8px 10px; border-bottom: 1px solid #cbd5e1; font-weight: 600; }
</style>
</head>
<body>
  <h1>OpenCompare Folder Comparison Report</h1>
  <p>Left: <strong>${escapeHtml(leftLabel)}</strong> &nbsp;|&nbsp; Right: <strong>${escapeHtml(rightLabel)}</strong> &nbsp;|&nbsp; Generated ${new Date().toLocaleString()}</p>
  <table>
    <thead>
      <tr>
        <th>Left Path</th><th style="text-align:right">Size</th><th>Modified</th>
        <th style="text-align:center">Status</th>
        <th>Right Path</th><th style="text-align:right">Size</th><th>Modified</th>
      </tr>
    </thead>
    <tbody>${bodyRows}</tbody>
  </table>
</body>
</html>`;
}
