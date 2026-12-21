/**
 * Tauri v2 IPC Bridge
 *
 * When running inside the compiled Windows desktop binary (Tauri v2),
 * OpenCompare delegates native folder scanning, CRC32 hashing, binary I/O,
 * and sync operations to the multi-threaded Rust core (`src-tauri/src/main.rs`).
 * In the browser preview, it gracefully falls back to the Web VFS engine.
 */

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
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
