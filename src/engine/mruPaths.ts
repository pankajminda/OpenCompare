const STORAGE_KEY = 'opencompare_mru_folder_paths_v1';
const MAX_RECENT_PATHS = 15;

export function getRecentFolderPaths(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
  } catch {
    return [];
  }
}

export function recordRecentFolderPath(path: string): string[] {
  const trimmed = path.trim();
  if (!trimmed) return getRecentFolderPaths();
  const normalizedLower = trimmed.toLowerCase();
  const existing = getRecentFolderPaths().filter((p) => p.toLowerCase() !== normalizedLower);
  const next = [trimmed, ...existing].slice(0, MAX_RECENT_PATHS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function removeRecentFolderPath(path: string): string[] {
  const normalizedLower = path.trim().toLowerCase();
  const next = getRecentFolderPaths().filter((p) => p.toLowerCase() !== normalizedLower);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function clearRecentFolderPaths(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}
