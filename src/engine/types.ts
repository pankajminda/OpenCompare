export type SessionType =
  | 'folder-compare'
  | 'folder-sync'
  | 'text-compare'
  | 'text-merge'
  | 'table-compare'
  | 'hex-compare'
  | 'picture-compare';

export type NodeKind = 'file' | 'folder';

export type FileMediaKind = 'text' | 'table' | 'hex' | 'picture';

export interface BrowserWritableFileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable?: () => Promise<{
    write(data: string | Blob | BufferSource): Promise<void>;
    close(): Promise<void>;
  }>;
  requestPermission?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

export interface VfsFile {
  kind: 'file';
  name: string;
  path: string; // relative path using '/'
  size: number;
  modified: number; // epoch ms
  crc32: number;
  mediaKind: FileMediaKind;
  textContent?: string;
  binaryContent?: Uint8Array;
  imageDataUrl?: string;
  nativePath?: string;
  browserFile?: File;
  browserFileHandle?: BrowserWritableFileHandle;
  crcComputed?: boolean;
}

export interface VfsFolder {
  kind: 'folder';
  name: string;
  path: string;
  modified: number;
  children: VfsNode[];
}

export type VfsNode = VfsFile | VfsFolder;

export interface VfsRoot {
  label: string;
  source: 'memory' | 'local' | 'snapshot' | 'tauri';
  root: VfsFolder;
  nativePath?: string;
}

export interface CompareCriteria {
  compareSize: boolean;
  compareTimestamp: boolean;
  timestampToleranceSec: number;
  ignoreDst: boolean;
  compareFilenameCase: boolean;
  contentMode: 'none' | 'crc' | 'binary' | 'rules';
}

export interface ImportanceRules {
  ignoreWhitespace: boolean;
  ignoreCase: boolean;
  ignoreLineEndings: boolean;
  ignoreComments: boolean;
}

export type FolderDisplayFilter =
  | 'all'
  | 'diffs'
  | 'same'
  | 'orphans'
  | 'newer';

export type CompareStatus =
  | 'same'
  | 'unimportant'
  | 'left-newer'
  | 'right-newer'
  | 'diff'
  | 'left-orphan'
  | 'right-orphan';

export interface ComparedRow {
  id: string;
  relativePath: string;
  name: string;
  kind: NodeKind;
  depth: number;
  left?: VfsNode;
  right?: VfsNode;
  status: CompareStatus;
  children: ComparedRow[];
  hasVisibleChildren?: boolean;
  hasMixedDiffOrphan?: boolean;
}

export type SyncPreset =
  | 'update-right'
  | 'update-left'
  | 'update-both'
  | 'mirror-right'
  | 'mirror-left';

export type SyncActionKind =
  | 'copy-right'
  | 'copy-left'
  | 'overwrite-right'
  | 'overwrite-left'
  | 'delete-left'
  | 'delete-right'
  | 'conflict';

export interface SyncAction {
  id: string;
  relativePath: string;
  name: string;
  kind: NodeKind;
  action: SyncActionKind;
  size: number;
  reason: string;
  enabled: boolean;
}

export type DiffAlgorithm = 'myers' | 'patience';

export type TextDiffStatus = 'equal' | 'modified' | 'unimportant' | 'left-only' | 'right-only';

export interface TextDiffRow {
  id: number;
  leftLineNo: number | null;
  rightLineNo: number | null;
  leftText: string;
  rightText: string;
  status: TextDiffStatus;
  hunkId: number | null;
}

export interface CharDiffSegment {
  text: string;
  type: 'equal' | 'added' | 'removed';
}

export interface MergeHunk {
  id: number;
  kind: 'equal' | 'auto-left' | 'auto-right' | 'conflict';
  baseLines: string[];
  leftLines: string[];
  rightLines: string[];
  resolution: 'left' | 'right' | 'base' | 'both-lr' | 'both-rl' | 'custom';
  customText?: string;
}

export interface FolderSessionFilters {
  includeFiles: string;
  excludeFiles: string;
  includeFolders: string;
  excludeFolders: string;
  displayFilter?: FolderDisplayFilter;
  ignoreUnimportant?: boolean;
  flatten?: boolean;
  criteria?: CompareCriteria;
  importance?: ImportanceRules;
  syncPreset?: SyncPreset;
}

export interface SavedSession {
  id: string;
  name: string;
  type: SessionType;
  leftLabel: string;
  rightLabel: string;
  leftNativePath?: string;
  rightNativePath?: string;
  updatedAt: number;
  notes?: string;
  filters?: FolderSessionFilters;
}

export interface OpenTab {
  id: string;
  title: string;
  type: SessionType;
  savedSessionId?: string;
  initialFilters?: FolderSessionFilters;
  initialLeftNativePath?: string;
  initialRightNativePath?: string;
  initialOutputNativePath?: string;
  initialLeftFileHandle?: BrowserWritableFileHandle;
  initialRightFileHandle?: BrowserWritableFileHandle;
  initialLeftText?: string;
  initialRightText?: string;
  initialBaseText?: string;
  initialLeftName?: string;
  initialRightName?: string;
  initialBaseName?: string;
  initialLeftBinary?: Uint8Array;
  initialRightBinary?: Uint8Array;
  initialLeftImage?: string;
  initialRightImage?: string;
}

export interface SnapshotPayload {
  format: 'opencompare-snapshot-v1';
  createdAt: number;
  label: string;
  root: VfsFolder;
}
