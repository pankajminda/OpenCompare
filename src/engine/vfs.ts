import { FileMediaKind, SnapshotPayload, VfsFile, VfsFolder, VfsNode, VfsRoot } from './types';
import {
  NativeFileEntry,
  joinNativePath,
  readNativeFileBytes,
} from './tauriAdapter';

const NAME_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

// Standard IEEE 802.3 CRC32 lookup table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32Bytes(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function computeCrc32Text(text: string): number {
  const encoder = new TextEncoder();
  return computeCrc32Bytes(encoder.encode(text));
}

export function formatCrc32(crc: number): string {
  return crc.toString(16).toUpperCase().padStart(8, '0');
}

export function detectMediaKind(filename: string): FileMediaKind {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (['csv', 'tsv'].includes(ext)) return 'table';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext)) return 'picture';
  if (
    ['bin', 'exe', 'dll', 'dat', 'wasm', 'so', 'o', 'pdf', 'zip', 'tar', 'gz', 'pdb', 'lib', 'class', 'jar'].includes(
      ext
    )
  ) {
    return 'hex';
  }
  return 'text';
}

export function createTextFile(
  path: string,
  textContent: string,
  modified: number,
  mediaKindOverride?: FileMediaKind
): VfsFile {
  const name = path.split('/').pop() || path;
  const encoder = new TextEncoder();
  const bytes = encoder.encode(textContent);
  return {
    kind: 'file',
    name,
    path,
    size: bytes.length,
    modified,
    crc32: computeCrc32Bytes(bytes),
    crcComputed: true,
    mediaKind: mediaKindOverride ?? detectMediaKind(name),
    textContent,
    binaryContent: bytes,
  };
}

export function createBinaryFile(
  path: string,
  binaryContent: Uint8Array,
  modified: number
): VfsFile {
  const name = path.split('/').pop() || path;
  return {
    kind: 'file',
    name,
    path,
    size: binaryContent.length,
    modified,
    crc32: computeCrc32Bytes(binaryContent),
    crcComputed: true,
    mediaKind: 'hex',
    binaryContent,
  };
}

export function createImageFile(
  path: string,
  imageDataUrl: string,
  modified: number,
  sizeOverride?: number
): VfsFile {
  const name = path.split('/').pop() || path;
  const approxSize = sizeOverride ?? Math.round((imageDataUrl.length * 3) / 4);
  return {
    kind: 'file',
    name,
    path,
    size: approxSize,
    modified,
    crc32: computeCrc32Text(imageDataUrl),
    crcComputed: true,
    mediaKind: 'picture',
    imageDataUrl,
  };
}

export function cloneVfsNode<T extends VfsNode>(node: T): T {
  if (node.kind === 'folder') {
    return {
      ...node,
      children: node.children.map((child) => cloneVfsNode(child)),
    } as T;
  }
  return {
    ...node,
    binaryContent: node.binaryContent ? new Uint8Array(node.binaryContent) : undefined,
  } as T;
}

export function cloneVfsRoot(vfs: VfsRoot): VfsRoot {
  return {
    ...vfs,
    root: cloneVfsNode(vfs.root),
  };
}

export function insertNodeAtPath(root: VfsFolder, relativePath: string, node: VfsNode): VfsFolder {
  const cloned = cloneVfsNode(root);
  const parts = relativePath.split('/').filter(Boolean);
  if (parts.length === 0) return cloned;

  let current = cloned;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    const subPath = parts.slice(0, i + 1).join('/');
    let nextFolder = current.children.find(
      (c): c is VfsFolder => c.kind === 'folder' && c.name === part
    );
    if (!nextFolder) {
      nextFolder = {
        kind: 'folder',
        name: part,
        path: subPath,
        modified: Date.now(),
        children: [],
      };
      current.children.push(nextFolder);
    }
    current = nextFolder;
  }

  const targetName = parts[parts.length - 1];
  const nodeCopy = cloneVfsNode(node);
  nodeCopy.name = targetName;
  nodeCopy.path = relativePath;

  const existingIdx = current.children.findIndex((c) => c.name === targetName);
  if (existingIdx >= 0) {
    current.children[existingIdx] = nodeCopy;
  } else {
    current.children.push(nodeCopy);
  }
  sortFolderChildren(cloned);
  return cloned;
}

export function deleteNodeAtPath(root: VfsFolder, relativePath: string): VfsFolder {
  const cloned = cloneVfsNode(root);
  const parts = relativePath.split('/').filter(Boolean);
  if (parts.length === 0) return cloned;

  function removeRec(folder: VfsFolder, depth: number): void {
    const target = parts[depth];
    if (depth === parts.length - 1) {
      folder.children = folder.children.filter((c) => c.name !== target);
      return;
    }
    const next = folder.children.find(
      (c): c is VfsFolder => c.kind === 'folder' && c.name === target
    );
    if (next) {
      removeRec(next, depth + 1);
    }
  }

  removeRec(cloned, 0);
  return cloned;
}

export function findNodeAtPath(root: VfsFolder, relativePath: string): VfsNode | undefined {
  const parts = relativePath.split('/').filter(Boolean);
  let current: VfsFolder = root;
  for (let i = 0; i < parts.length; i++) {
    const found = current.children.find((c) => c.name === parts[i]);
    if (!found) return undefined;
    if (i === parts.length - 1) return found;
    if (found.kind !== 'folder') return undefined;
    current = found;
  }
  return undefined;
}

export function sortFolderChildren(folder: VfsFolder): void {
  folder.children.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    return NAME_COLLATOR.compare(a.name, b.name);
  });
  for (const child of folder.children) {
    if (child.kind === 'folder') {
      sortFolderChildren(child);
    }
  }
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function formatTimestamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Helper to ensure all ancestor folders exist in an O(N) folder map
function ensureFolderInMap(
  folderMap: Map<string, VfsFolder>,
  root: VfsFolder,
  relFolderPath: string,
  modified: number
): VfsFolder {
  if (!relFolderPath) return root;
  const existing = folderMap.get(relFolderPath);
  if (existing) return existing;

  const slashIdx = relFolderPath.lastIndexOf('/');
  const parentPath = slashIdx >= 0 ? relFolderPath.slice(0, slashIdx) : '';
  const name = slashIdx >= 0 ? relFolderPath.slice(slashIdx + 1) : relFolderPath;
  const parent = ensureFolderInMap(folderMap, root, parentPath, modified);

  const folder: VfsFolder = {
    kind: 'folder',
    name,
    path: relFolderPath,
    modified,
    children: [],
  };
  parent.children.push(folder);
  folderMap.set(relFolderPath, folder);
  return folder;
}

/**
 * O(N) VfsRoot builder from a native Rust Tauri `scan_directory` result.
 * Handles 100,000+ entries in milliseconds without reading file contents upfront.
 */
export function buildVfsFromNativeScan(basePath: string, entries: NativeFileEntry[]): VfsRoot {
  const cleanBase = basePath.replace(/[\\/]+$/, '');
  const segments = cleanBase.split(/[\\/]/).filter(Boolean);
  const topName = segments[segments.length - 1] || cleanBase;

  const root: VfsFolder = {
    kind: 'folder',
    name: topName,
    path: '',
    modified: Date.now(),
    children: [],
  };

  const folderMap = new Map<string, VfsFolder>();
  folderMap.set('', root);

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const relPath = entry.relative_path;
    if (!relPath) continue;

    if (entry.is_dir) {
      const folder = ensureFolderInMap(folderMap, root, relPath, entry.modified_ms);
      folder.modified = entry.modified_ms;
    } else {
      const slashIdx = relPath.lastIndexOf('/');
      const parentPath = slashIdx >= 0 ? relPath.slice(0, slashIdx) : '';
      const parent = ensureFolderInMap(folderMap, root, parentPath, entry.modified_ms);
      const vfsFile: VfsFile = {
        kind: 'file',
        name: entry.name,
        path: relPath,
        size: entry.size,
        modified: entry.modified_ms,
        crc32: entry.crc32 ?? 0,
        crcComputed: entry.crc32 !== null,
        mediaKind: detectMediaKind(entry.name),
        nativePath: joinNativePath(cleanBase, relPath),
      };
      parent.children.push(vfsFile);
    }
  }

  sortFolderChildren(root);

  return {
    label: cleanBase,
    source: 'tauri',
    root,
    nativePath: cleanBase,
  };
}

/**
 * Zero-JSON O(N) binary decoder for `scan_directory_bin` ArrayBuffer payload.
 * Decodes 100,000+ entries in ~20-30ms without JSON.parse overhead.
 */
export function buildVfsFromBinaryScan(
  basePath: string,
  buffer: ArrayBuffer
): { vfs: VfsRoot; count: number } {
  const cleanBase = basePath.replace(/[\\/]+$/, '');
  const segments = cleanBase.split(/[\\/]/).filter(Boolean);
  const topName = segments[segments.length - 1] || cleanBase;

  const root: VfsFolder = {
    kind: 'folder',
    name: topName,
    path: '',
    modified: Date.now(),
    children: [],
  };

  if (buffer.byteLength < 4) {
    return {
      vfs: { label: cleanBase, source: 'tauri', root, nativePath: cleanBase },
      count: 0,
    };
  }

  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('utf-8');
  const folderMap = new Map<string, VfsFolder>();
  folderMap.set('', root);

  let offset = 4;
  let decodedCount = 0;
  const totalLen = buffer.byteLength;

  while (offset + 23 <= totalLen) {
    const flags = view.getUint8(offset);
    const isDir = (flags & 1) !== 0;
    const hasCrc = (flags & 2) !== 0;

    // Read u64 little-endian as safe JS Number (accurate up to 9 PB / year 287,000)
    const sizeLo = view.getUint32(offset + 1, true);
    const sizeHi = view.getUint32(offset + 5, true);
    const size = sizeHi * 4294967296 + sizeLo;

    const modLo = view.getUint32(offset + 9, true);
    const modHi = view.getUint32(offset + 13, true);
    const modifiedMs = modHi * 4294967296 + modLo;

    const crc32 = view.getUint32(offset + 17, true);
    const pathLen = view.getUint16(offset + 21, true);
    offset += 23;

    if (offset + pathLen > totalLen) break;
    const relPath = decoder.decode(bytes.subarray(offset, offset + pathLen));
    offset += pathLen;
    if (!relPath) continue;

    decodedCount++;
    if (isDir) {
      const folder = ensureFolderInMap(folderMap, root, relPath, modifiedMs);
      folder.modified = modifiedMs;
    } else {
      const slashIdx = relPath.lastIndexOf('/');
      const parentPath = slashIdx >= 0 ? relPath.slice(0, slashIdx) : '';
      const name = slashIdx >= 0 ? relPath.slice(slashIdx + 1) : relPath;
      const parent = ensureFolderInMap(folderMap, root, parentPath, modifiedMs);
      parent.children.push({
        kind: 'file',
        name,
        path: relPath,
        size,
        modified: modifiedMs,
        crc32,
        crcComputed: hasCrc,
        mediaKind: detectMediaKind(name),
        nativePath: joinNativePath(cleanBase, relPath),
      });
    }
  }

  sortFolderChildren(root);

  return {
    vfs: {
      label: cleanBase,
      source: 'tauri',
      root,
      nativePath: cleanBase,
    },
    count: decodedCount,
  };
}

/**
 * O(N) lazy VfsRoot builder from browser FileList (<input webkitdirectory>).
 * Stores File references lazily instead of reading all file contents upfront.
 */
export async function buildVfsFromFileList(files: FileList): Promise<VfsRoot> {
  const firstRel = (files[0] as File & { webkitRelativePath?: string })?.webkitRelativePath || '';
  const topName = firstRel.split('/')[0] || 'Local Folder';

  const root: VfsFolder = {
    kind: 'folder',
    name: topName,
    path: '',
    modified: Date.now(),
    children: [],
  };

  const folderMap = new Map<string, VfsFolder>();
  folderMap.set('', root);

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const relFull = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const firstSlash = relFull.indexOf('/');
    const relPath = firstSlash >= 0 ? relFull.slice(firstSlash + 1) : file.name;
    if (!relPath) continue;

    const lastSlash = relPath.lastIndexOf('/');
    const parentPath = lastSlash >= 0 ? relPath.slice(0, lastSlash) : '';
    const parent = ensureFolderInMap(folderMap, root, parentPath, file.lastModified);

    const vfsFile: VfsFile = {
      kind: 'file',
      name: file.name,
      path: relPath,
      size: file.size,
      modified: file.lastModified,
      crc32: 0,
      crcComputed: false,
      mediaKind: detectMediaKind(file.name),
      browserFile: file,
    };
    parent.children.push(vfsFile);
  }

  sortFolderChildren(root);

  return {
    label: topName,
    source: 'local',
    root,
  };
}

interface FsDirectoryHandleLike {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FsDirectoryHandleLike | FsFileHandleLike>;
}

interface FsFileHandleLike {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
}

function matchesSimpleExclude(nameLower: string, excludes: string[]): boolean {
  for (const pat of excludes) {
    if (pat.includes('*')) {
      const escaped = pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      if (new RegExp(`^${escaped}$`, 'i').test(nameLower)) return true;
    } else if (nameLower === pat) {
      return true;
    }
  }
  return false;
}

/**
 * Browser File System Access API picker (`window.showDirectoryPicker`).
 * Avoids the "Upload X files to this site?" dialog in standalone Chromium browsers.
 * Returns:
 * - VfsRoot if user picked a folder
 * - null if user cancelled
 * - 'fallback' if unsupported or blocked (e.g. cross-origin iframe)
 */
export async function pickBrowserDirectoryFast(
  excludeFolders: string[] = []
): Promise<VfsRoot | null | 'fallback'> {
  const win = window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FsDirectoryHandleLike>;
  };
  if (typeof win.showDirectoryPicker !== 'function') {
    return 'fallback';
  }

  let dirHandle: FsDirectoryHandleLike;
  try {
    dirHandle = await win.showDirectoryPicker({ mode: 'read' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    // SecurityError (cross-origin iframe) or unsupported environment -> fallback
    return 'fallback';
  }

  const cleanExcludes = excludeFolders
    .map((s) => s.trim().replace(/[\\/]+$/, '').toLowerCase())
    .filter((s) => s && s !== '*');

  const root: VfsFolder = {
    kind: 'folder',
    name: dirHandle.name,
    path: '',
    modified: Date.now(),
    children: [],
  };

  async function walkDir(handle: FsDirectoryHandleLike, target: VfsFolder, prefix: string): Promise<void> {
    const subTasks: Promise<void>[] = [];
    for await (const entry of handle.values()) {
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        if (cleanExcludes.length > 0 && matchesSimpleExclude(entry.name.toLowerCase(), cleanExcludes)) {
          continue;
        }
        const subFolder: VfsFolder = {
          kind: 'folder',
          name: entry.name,
          path: relPath,
          modified: Date.now(),
          children: [],
        };
        target.children.push(subFolder);
        subTasks.push(walkDir(entry, subFolder, relPath));
      } else {
        const file = await entry.getFile();
        target.children.push({
          kind: 'file',
          name: file.name,
          path: relPath,
          size: file.size,
          modified: file.lastModified,
          crc32: 0,
          crcComputed: false,
          mediaKind: detectMediaKind(file.name),
          browserFile: file,
        });
      }
    }
    if (subTasks.length > 0) {
      await Promise.all(subTasks);
    }
  }

  await walkDir(dirHandle, root, '');
  sortFolderChildren(root);

  return {
    label: dirHandle.name,
    source: 'local',
    root,
  };
}

function bytesToDataUrl(bytes: Uint8Array, filename: string): Promise<string> {
  const ext = filename.split('.').pop()?.toLowerCase() ?? 'png';
  const mimeMap: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    svg: 'image/svg+xml',
  };
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeMap[ext] ?? 'application/octet-stream' });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Lazily loads a single file's content on demand (from native Rust disk path or browser File)
 * when opening it in Text / Table / Hex / Picture Compare.
 */
export async function hydrateVfsFile(file: VfsFile): Promise<VfsFile> {
  if (
    (file.mediaKind === 'picture' && file.imageDataUrl) ||
    (file.mediaKind === 'hex' && file.binaryContent) ||
    ((file.mediaKind === 'text' || file.mediaKind === 'table') && file.textContent !== undefined)
  ) {
    return file;
  }

  if (file.nativePath) {
    const maxBytes = file.mediaKind === 'hex' ? 4 * 1024 * 1024 : 15 * 1024 * 1024;
    const bytes = await readNativeFileBytes(file.nativePath, maxBytes);
    const crc32 = file.crcComputed ? file.crc32 : computeCrc32Bytes(bytes);

    if (file.mediaKind === 'picture') {
      const imageDataUrl = await bytesToDataUrl(bytes, file.name);
      return { ...file, crc32, crcComputed: true, imageDataUrl, binaryContent: bytes };
    }
    if (file.mediaKind === 'hex') {
      return { ...file, crc32, crcComputed: true, binaryContent: bytes };
    }
    const textContent = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return { ...file, crc32, crcComputed: true, textContent, binaryContent: bytes };
  }

  if (file.browserFile) {
    const f = file.browserFile;
    if (file.mediaKind === 'picture') {
      const imageDataUrl = await readFileAsDataUrl(f);
      return { ...file, imageDataUrl };
    }
    if (file.mediaKind === 'hex') {
      const slice = f.slice(0, 4 * 1024 * 1024);
      const buf = new Uint8Array(await slice.arrayBuffer());
      return { ...file, crc32: computeCrc32Bytes(buf), crcComputed: true, binaryContent: buf };
    }
    const textContent = await f.text();
    const bytes = new TextEncoder().encode(textContent);
    return {
      ...file,
      crc32: computeCrc32Bytes(bytes),
      crcComputed: true,
      textContent,
      binaryContent: bytes,
    };
  }

  return file;
}

// OpenCompare Snapshot (.ocss.json) serializer (strips bulky content, keeps metadata + CRC32)
export function serializeSnapshot(vfs: VfsRoot): string {
  function stripFolder(folder: VfsFolder): VfsFolder {
    return {
      kind: 'folder',
      name: folder.name,
      path: folder.path,
      modified: folder.modified,
      children: folder.children.map((child) => {
        if (child.kind === 'folder') return stripFolder(child);
        return {
          kind: 'file',
          name: child.name,
          path: child.path,
          size: child.size,
          modified: child.modified,
          crc32: child.crc32,
          crcComputed: child.crcComputed,
          mediaKind: child.mediaKind,
        };
      }),
    };
  }

  const payload: SnapshotPayload = {
    format: 'opencompare-snapshot-v1',
    createdAt: Date.now(),
    label: vfs.label,
    root: stripFolder(vfs.root),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseSnapshot(json: string): VfsRoot {
  const parsed = JSON.parse(json) as SnapshotPayload;
  if (parsed.format !== 'opencompare-snapshot-v1' || !parsed.root) {
    throw new Error('Invalid OpenCompare snapshot file');
  }
  return {
    label: `${parsed.label} (Snapshot)`,
    source: 'snapshot',
    root: parsed.root,
  };
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
