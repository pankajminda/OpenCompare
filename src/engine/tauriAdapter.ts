/**
 * Tauri v2 IPC Bridge
 *
 * When running inside the compiled Windows desktop binary (Tauri v2),
 * OpenCompare delegates native folder picking, Win32 FindFirstFileExW parallel
 * NTFS scanning (via zero-JSON raw binary IPC), parallel CRC32 hashing,
 * lazy binary file I/O, and multi-threaded batch sync to Rust (`src-tauri/src/main.rs`).
 */

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export interface NativeFileEntry {
  relative_path: string;
  name: string;
  is_dir: boolean;
  size: number;
  modified_ms: number;
  crc32: number | null;
}

export interface NativeSyncOp {
  kind: 'copy' | 'delete';
  src?: string;
  dst: string;
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && typeof window.__TAURI_INTERNALS__?.invoke === 'function';
}

export async function invokeRustCommand<T>(
  command: string,
  args?: Record<string, unknown>
): Promise<T> {
  if (!isTauriDesktop() || !window.__TAURI_INTERNALS__) {
    throw new Error(`Tauri desktop runtime is not active for command "${command}"`);
  }
  return window.__TAURI_INTERNALS__.invoke<T>(command, args);
}

export async function pickNativeFolder(
  title?: string,
  initialDir?: string
): Promise<string | null> {
  return invokeRustCommand<string | null>('pick_folder', {
    title: title ?? 'Select Folder',
    initialDir: initialDir ?? null,
  });
}

/**
 * Zero-JSON binary scan over Tauri v2 raw IPC (ArrayBuffer).
 * Eliminates JSON serialization & JSON.parse overhead on 100,000+ file folders.
 */
export async function scanNativeDirectoryBinary(
  basePath: string,
  includeCrc = false,
  excludeFolders: string[] = []
): Promise<ArrayBuffer> {
  const res = await invokeRustCommand<ArrayBuffer | Uint8Array | number[]>('scan_directory_bin', {
    basePath,
    includeCrc,
    excludeFolders,
  });
  if (res instanceof ArrayBuffer) return res;
  if (ArrayBuffer.isView(res)) {
    const copy = new Uint8Array(res.byteLength);
    copy.set(new Uint8Array(res.buffer, res.byteOffset, res.byteLength));
    return copy.buffer;
  }
  return new Uint8Array(res).buffer;
}

export async function scanNativeDirectory(
  basePath: string,
  includeCrc = false,
  excludeFolders: string[] = []
): Promise<NativeFileEntry[]> {
  return invokeRustCommand<NativeFileEntry[]>('scan_directory', {
    basePath,
    includeCrc,
    excludeFolders,
  });
}

export async function readNativeFileBytes(
  path: string,
  maxBytes?: number
): Promise<Uint8Array> {
  const res = await invokeRustCommand<ArrayBuffer | Uint8Array | number[]>('read_file_bytes', {
    path,
    maxBytes: maxBytes ?? null,
  });
  if (res instanceof ArrayBuffer) return new Uint8Array(res);
  if (ArrayBuffer.isView(res)) {
    return new Uint8Array(res.buffer, res.byteOffset, res.byteLength);
  }
  return new Uint8Array(res);
}

export async function writeNativeFileText(path: string, content: string): Promise<void> {
  await invokeRustCommand<void>('write_file_text', { path, content });
}

export async function copyNativePath(src: string, dst: string): Promise<number> {
  return invokeRustCommand<number>('sync_copy_file', { src, dst });
}

export async function deleteNativePath(target: string): Promise<void> {
  await invokeRustCommand<void>('sync_delete_path', { target });
}

export async function syncBatchNative(ops: NativeSyncOp[]): Promise<number> {
  return invokeRustCommand<number>('sync_batch_native', { ops });
}

export function joinNativePath(basePath: string, relativePath: string): string {
  const sep = basePath.includes('\\') ? '\\' : '/';
  const cleanBase = basePath.replace(/[\\/]+$/, '');
  const cleanRel = relativePath.replace(/^[\\/]+/, '').split('/').join(sep);
  return cleanRel ? `${cleanBase}${sep}${cleanRel}` : cleanBase;
}
