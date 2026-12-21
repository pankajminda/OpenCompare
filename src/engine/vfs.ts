import { FileMediaKind, SnapshotPayload, VfsFile, VfsFolder, VfsNode, VfsRoot } from './types';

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
  if (['bin', 'exe', 'dll', 'dat', 'wasm', 'so', 'o', 'pdf', 'zip', 'tar', 'gz'].includes(ext)) {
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
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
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

// Convert browser FileList (from <input webkitdirectory>) into a VfsRoot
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

  let currentRoot = root;
  const maxFiles = Math.min(files.length, 400);

  for (let i = 0; i < maxFiles; i++) {
    const file = files[i];
    const relFull = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = relFull.split('/').filter(Boolean);
    const relPath = parts.length > 1 ? parts.slice(1).join('/') : file.name;
    const mediaKind = detectMediaKind(file.name);

    let vfsFile: VfsFile;
    if (mediaKind === 'picture') {
      const dataUrl = await readFileAsDataUrl(file);
      vfsFile = createImageFile(relPath, dataUrl, file.lastModified, file.size);
    } else if (mediaKind === 'hex' || file.size > 512 * 1024) {
      const buf = new Uint8Array(await file.arrayBuffer());
      vfsFile = {
        kind: 'file',
        name: file.name,
        path: relPath,
        size: file.size,
        modified: file.lastModified,
        crc32: computeCrc32Bytes(buf),
        mediaKind: mediaKind === 'hex' ? 'hex' : 'text',
        binaryContent: buf.slice(0, 65536),
      };
    } else {
      const text = await file.text();
      vfsFile = createTextFile(relPath, text, file.lastModified, mediaKind);
    }
    currentRoot = insertNodeAtPath(currentRoot, relPath, vfsFile);
  }

  return {
    label: topName,
    source: 'local',
    root: currentRoot,
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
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
