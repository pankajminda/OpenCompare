import { useCallback, useEffect, useState } from 'react';
import {
  Binary,
  Copy,
  FileDiff,
  FolderGit2,
  FolderSync,
  GitBranch,
  GitMerge,
  Home,
  Image,
  Keyboard,
  Moon,
  Pencil,
  Plus,
  Sun,
  Table2,
  X,
} from 'lucide-react';
import { OpenTab, SavedSession, SessionType, VfsFile } from './engine/types';
import { hydrateVfsFile } from './engine/vfs';
import {
  getNativeLaunchArgs,
  isTauriDesktop,
  readNativeFileBytes,
} from './engine/tauriAdapter';
import { ShortcutsModal } from './components/ShortcutsModal';
import { GitSetupModal } from './components/GitSetupModal';
import { HomeView } from './components/HomeView';
import { FolderCompareView } from './components/FolderCompareView';
import { FolderSyncView } from './components/FolderSyncView';
import { TextCompareView } from './components/TextCompareView';
import { TextMergeView } from './components/TextMergeView';
import { TableCompareView } from './components/TableCompareView';
import { HexCompareView } from './components/HexCompareView';
import { PictureCompareView } from './components/PictureCompareView';
import { SaveSessionPayload } from './components/SaveSessionModal';

const SAVED_SESSIONS_KEY = 'opencompare_saved_sessions_v1';
const WORKSPACE_STATE_KEY = 'opencompare_workspace_state_v1';
const THEME_KEY = 'opencompare_theme_v1';

const DEFAULT_SAVED_SESSIONS: SavedSession[] = [
  {
    id: 'preset-release-diff',
    name: 'OpenCompare v2.3 vs v2.4',
    type: 'folder-compare',
    leftLabel: 'release-v2.3',
    rightLabel: 'release-v2.4',
    updatedAt: new Date('2026-12-20T10:15:00Z').getTime(),
  },
  {
    id: 'preset-rust-config-only',
    name: 'Rust & Config Diff (No Assets)',
    type: 'folder-compare',
    leftLabel: 'release-v2.3',
    rightLabel: 'release-v2.4',
    updatedAt: new Date('2026-12-20T08:40:00Z').getTime(),
    filters: {
      includeFiles: '*.rs; *.toml; *.json; *.yaml',
      excludeFiles: '*.bin',
      includeFolders: '',
      excludeFolders: 'assets',
      displayFilter: 'diffs',
      ignoreUnimportant: true,
      flatten: false,
    },
  },
  {
    id: 'preset-mirror-sync',
    name: 'Release Mirror Sync',
    type: 'folder-sync',
    leftLabel: 'release-v2.3',
    rightLabel: 'release-v2.4',
    updatedAt: new Date('2026-12-19T18:30:00Z').getTime(),
    filters: {
      includeFiles: '',
      excludeFiles: '*.tmp; *.log',
      includeFolders: '',
      excludeFolders: 'target; node_modules',
      syncPreset: 'mirror-right',
    },
  },
];

const INITIAL_TABS: OpenTab[] = [
  { id: 'tab-folder-1', title: 'Folder Compare', type: 'folder-compare' },
  { id: 'tab-sync-1', title: 'Folder Sync', type: 'folder-sync' },
  { id: 'tab-text-1', title: 'Text Compare', type: 'text-compare' },
];

const VALID_SESSION_TYPES = new Set<SessionType>([
  'folder-compare',
  'folder-sync',
  'text-compare',
  'text-merge',
  'table-compare',
  'hex-compare',
  'picture-compare',
]);

function loadInitialWorkspace(): { tabs: OpenTab[]; activeTabId: string } {
  try {
    const raw = localStorage.getItem(WORKSPACE_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { tabs?: OpenTab[]; activeTabId?: string };
      if (Array.isArray(parsed.tabs) && parsed.tabs.length > 0) {
        const cleanTabs = parsed.tabs
          .filter(
            (t): t is OpenTab =>
              Boolean(t) &&
              typeof t.id === 'string' &&
              typeof t.title === 'string' &&
              VALID_SESSION_TYPES.has(t.type)
          )
          .slice(0, 16);
        if (cleanTabs.length > 0) {
          const validActive =
            parsed.activeTabId === 'home' || cleanTabs.some((t) => t.id === parsed.activeTabId)
              ? (parsed.activeTabId as string)
              : cleanTabs[0].id;
          return { tabs: cleanTabs, activeTabId: validActive };
        }
      }
    }
  } catch {
    // fallback to defaults
  }
  return { tabs: INITIAL_TABS, activeTabId: 'tab-folder-1' };
}

function serializeWorkspaceTabs(tabs: OpenTab[]): OpenTab[] {
  return tabs.slice(0, 16).map((t) => ({
    id: t.id,
    title: t.title,
    type: t.type,
    savedSessionId: t.savedSessionId,
    initialFilters: t.initialFilters,
    initialLeftName: t.initialLeftName,
    initialRightName: t.initialRightName,
    initialBaseName: t.initialBaseName,
    initialLeftNativePath: t.initialLeftNativePath,
    initialRightNativePath: t.initialRightNativePath,
    initialOutputNativePath: t.initialOutputNativePath,
  }));
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(THEME_KEY) === 'dark';
  });

  const [initialWorkspace] = useState(() => loadInitialWorkspace());
  const [tabs, setTabs] = useState<OpenTab[]>(initialWorkspace.tabs);
  const [activeTabId, setActiveTabId] = useState<string>(initialWorkspace.activeTabId); // 'home' or tab id
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [gitSetupOpen, setGitSetupOpen] = useState(false);
  const [tabContextMenu, setTabContextMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renamingTabValue, setRenamingTabValue] = useState('');
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const [savedSessions, setSavedSessions] = useState<SavedSession[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_SESSIONS_KEY);
      if (raw) return JSON.parse(raw) as SavedSession[];
    } catch {
      // fallback to defaults
    }
    return DEFAULT_SAVED_SESSIONS;
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem(THEME_KEY, 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem(THEME_KEY, 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_SESSIONS_KEY, JSON.stringify(savedSessions));
    } catch {
      // ignore storage quota errors
    }
  }, [savedSessions]);

  useEffect(() => {
    try {
      localStorage.setItem(
        WORKSPACE_STATE_KEY,
        JSON.stringify({
          tabs: serializeWorkspaceTabs(tabs),
          activeTabId,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [tabs, activeTabId]);

  // Windows Desktop CLI launch support (Git difftool / mergetool / terminal folder or file compare)
  useEffect(() => {
    if (!isTauriDesktop()) return;
    let canceled = false;

    const readUtf8Safe = async (path: string | null): Promise<string> => {
      if (!path) return '';
      try {
        const bytes = await readNativeFileBytes(path, 25 * 1024 * 1024);
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      } catch {
        return '';
      }
    };

    const baseName = (p: string | null, fallback: string) =>
      p ? p.split(/[\\/]/).filter(Boolean).pop() || p : fallback;

    const bootstrapFromCli = async () => {
      try {
        const args = await getNativeLaunchArgs();
        if (canceled || args.mode === 'none') return;

        if (args.mode === 'folder' && (args.left || args.right)) {
          const title = `${baseName(args.left, 'Left')} vs ${baseName(args.right, 'Right')}`;
          const cliTab: OpenTab = {
            id: `tab-cli-folder-${Date.now()}`,
            title,
            type: 'folder-compare',
            initialLeftNativePath: args.left ?? undefined,
            initialRightNativePath: args.right ?? undefined,
          };
          setTabs((prev) => [cliTab, ...prev]);
          setActiveTabId(cliTab.id);
          return;
        }

        if (args.mode === 'text' && (args.left || args.right)) {
          const [leftText, rightText] = await Promise.all([
            readUtf8Safe(args.left),
            readUtf8Safe(args.right),
          ]);
          if (canceled) return;
          const title = baseName(args.left, baseName(args.right, 'CLI Diff'));
          const cliTab: OpenTab = {
            id: `tab-cli-text-${Date.now()}`,
            title,
            type: 'text-compare',
            initialLeftName: args.left ?? '(Missing)',
            initialRightName: args.right ?? '(Missing)',
            initialLeftNativePath: args.left ?? undefined,
            initialRightNativePath: args.right ?? undefined,
            initialLeftText: leftText,
            initialRightText: rightText,
          };
          setTabs((prev) => [cliTab, ...prev]);
          setActiveTabId(cliTab.id);
          return;
        }

        if (args.mode === 'merge' && args.left && args.right && args.base) {
          const [leftText, rightText, baseText] = await Promise.all([
            readUtf8Safe(args.left),
            readUtf8Safe(args.right),
            readUtf8Safe(args.base),
          ]);
          if (canceled) return;
          const title = `Merge: ${baseName(args.output ?? args.left, 'File')}`;
          const cliTab: OpenTab = {
            id: `tab-cli-merge-${Date.now()}`,
            title,
            type: 'text-merge',
            initialLeftName: args.left,
            initialRightName: args.right,
            initialBaseName: args.base,
            initialOutputNativePath: args.output ?? undefined,
            initialLeftText: leftText,
            initialRightText: rightText,
            initialBaseText: baseText,
          };
          setTabs((prev) => [cliTab, ...prev]);
          setActiveTabId(cliTab.id);
        }
      } catch {
        // Ignore CLI probe errors in non-CLI launches
      }
    };

    void bootstrapFromCli();
    return () => {
      canceled = true;
    };
  }, []);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'F1') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (!isTyping && e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (!isTyping && e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setActiveTabId('home');
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  const openOrFocusSession = (type: SessionType, title?: string, forceNew = false) => {
    if (!forceNew) {
      const existing = tabs.find((t) => t.type === type && !t.initialLeftName);
      if (existing) {
        setActiveTabId(existing.id);
        return;
      }
    }
    const defaultTitles: Record<SessionType, string> = {
      'folder-compare': 'Folder Compare',
      'folder-sync': 'Folder Sync',
      'text-compare': 'Text Compare',
      'text-merge': '3-Way Merge',
      'table-compare': 'Table Compare',
      'hex-compare': 'Hex Compare',
      'picture-compare': 'Picture Compare',
    };
    const newTab: OpenTab = {
      id: `tab-${type}-${Date.now()}`,
      title: title || defaultTitles[type],
      type,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  };

  const handleOpenFilePair = async (
    left: VfsFile | undefined,
    right: VfsFile | undefined,
    relativePath: string
  ) => {
    const [hydratedLeft, hydratedRight] = await Promise.all([
      left ? hydrateVfsFile(left).catch(() => left) : Promise.resolve(undefined),
      right ? hydrateVfsFile(right).catch(() => right) : Promise.resolve(undefined),
    ]);

    const mediaKind = hydratedLeft?.mediaKind ?? hydratedRight?.mediaKind ?? 'text';
    const fileName = relativePath.split('/').pop() || relativePath;
    const typeMap: Record<VfsFile['mediaKind'], SessionType> = {
      text: 'text-compare',
      table: 'table-compare',
      hex: 'hex-compare',
      picture: 'picture-compare',
    };
    const sessionType = typeMap[mediaKind];

    const newTab: OpenTab = {
      id: `tab-file-${Date.now()}`,
      title: fileName,
      type: sessionType,
      initialLeftName: hydratedLeft
        ? hydratedLeft.nativePath || `Left/${relativePath}`
        : `(Missing) ${relativePath}`,
      initialRightName: hydratedRight
        ? hydratedRight.nativePath || `Right/${relativePath}`
        : `(Missing) ${relativePath}`,
      initialLeftNativePath: hydratedLeft?.nativePath,
      initialRightNativePath: hydratedRight?.nativePath,
      initialLeftFileHandle: hydratedLeft?.browserFileHandle,
      initialRightFileHandle: hydratedRight?.browserFileHandle,
      initialLeftText: hydratedLeft?.textContent ?? '',
      initialRightText: hydratedRight?.textContent ?? '',
      initialLeftBinary: hydratedLeft?.binaryContent ?? new Uint8Array(),
      initialRightBinary: hydratedRight?.binaryContent ?? new Uint8Array(),
      initialLeftImage: hydratedLeft?.imageDataUrl,
      initialRightImage: hydratedRight?.imageDataUrl,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      const next = prev.filter((t) => t.id !== id);
      if (activeTabId === id) {
        if (next.length === 0) setActiveTabId('home');
        else setActiveTabId(next[Math.max(0, idx - 1)].id);
      }
      return next;
    });
  };

  const closeOtherTabs = (keepId: string) => {
    setTabs((prev) => prev.filter((t) => t.id === keepId));
    setActiveTabId(keepId);
  };

  const closeTabsToRight = (id: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const next = prev.slice(0, idx + 1);
      if (activeTabId !== 'home' && !next.some((t) => t.id === activeTabId)) {
        setActiveTabId(id);
      }
      return next;
    });
  };

  const duplicateTab = (id: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const src = prev[idx];
      const clone: OpenTab = {
        ...src,
        id: `tab-${src.type}-${Date.now()}`,
        title: `${src.title} (Copy)`,
      };
      const next = [...prev];
      next.splice(idx + 1, 0, clone);
      setActiveTabId(clone.id);
      return next;
    });
  };

  const startRenameTab = (tab: OpenTab) => {
    setRenamingTabId(tab.id);
    setRenamingTabValue(tab.title);
  };

  const commitRenameTab = () => {
    if (!renamingTabId) return;
    const trimmed = renamingTabValue.trim();
    if (trimmed) {
      setTabs((prev) =>
        prev.map((t) => (t.id === renamingTabId ? { ...t, title: trimmed } : t))
      );
    }
    setRenamingTabId(null);
    setRenamingTabValue('');
  };

  const reorderTabs = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    setTabs((prev) => {
      const fromIdx = prev.findIndex((t) => t.id === sourceId);
      const toIdx = prev.findIndex((t) => t.id === targetId);
      if (fromIdx < 0 || toIdx < 0) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  useEffect(() => {
    if (!tabContextMenu) return;
    const closeMenu = () => setTabContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTabContextMenu(null);
    };
    window.addEventListener('click', closeMenu);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabContextMenu]);

  const openSavedSession = (session: SavedSession) => {
    const newTab: OpenTab = {
      id: `tab-saved-${session.id}-${Date.now()}`,
      title: session.name,
      type: session.type,
      savedSessionId: session.id,
      initialFilters: session.filters,
      initialLeftNativePath: session.leftNativePath,
      initialRightNativePath: session.rightNativePath,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  };

  const handleSaveSession = (payload: SaveSessionPayload) => {
    const shortL = payload.leftLabel.split(/[\\/]/).pop() || payload.leftLabel;
    const shortR = payload.rightLabel.split(/[\\/]/).pop() || payload.rightLabel;
    const sessionId = payload.existingId ?? `saved-${Date.now()}`;
    const entry: SavedSession = {
      id: sessionId,
      name: payload.name,
      type: payload.type,
      leftLabel: shortL,
      rightLabel: shortR,
      leftNativePath: payload.leftNativePath,
      rightNativePath: payload.rightNativePath,
      updatedAt: Date.now(),
      notes: payload.notes,
      filters: payload.filters,
    };
    setSavedSessions((prev) => {
      if (payload.existingId) {
        const exists = prev.some((s) => s.id === payload.existingId);
        if (exists) {
          return [entry, ...prev.filter((s) => s.id !== payload.existingId)];
        }
      }
      return [entry, ...prev.slice(0, 19)];
    });
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeTabId
          ? {
              ...tab,
              title: entry.name,
              savedSessionId: sessionId,
              initialFilters: entry.filters,
              initialLeftNativePath: entry.leftNativePath,
              initialRightNativePath: entry.rightNativePath,
            }
          : tab
      )
    );
  };

  const handleDeleteSavedSession = (id: string) => {
    setSavedSessions((prev) => prev.filter((s) => s.id !== id));
  };

  const handleRenameSavedSession = (id: string, newName: string) => {
    setSavedSessions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, name: newName, updatedAt: Date.now() } : s))
    );
  };

  const handleDuplicateSavedSession = (session: SavedSession) => {
    const clone: SavedSession = {
      ...session,
      id: `saved-${Date.now()}`,
      name: `${session.name} (Copy)`,
      updatedAt: Date.now(),
    };
    setSavedSessions((prev) => [clone, ...prev.slice(0, 19)]);
  };

  const handleActiveTabPathsChange = useCallback(
    (
      leftNativePath?: string,
      rightNativePath?: string,
      leftLabel?: string,
      rightLabel?: string
    ) => {
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== activeTabId) return tab;
          const nextLeftPath = leftNativePath ?? tab.initialLeftNativePath;
          const nextRightPath = rightNativePath ?? tab.initialRightNativePath;
          const nextLeftName =
            tab.type === 'text-compare' && leftLabel ? leftLabel : tab.initialLeftName;
          const nextRightName =
            tab.type === 'text-compare' && rightLabel ? rightLabel : tab.initialRightName;
          if (
            nextLeftPath === tab.initialLeftNativePath &&
            nextRightPath === tab.initialRightNativePath &&
            nextLeftName === tab.initialLeftName &&
            nextRightName === tab.initialRightName
          ) {
            return tab;
          }
          return {
            ...tab,
            initialLeftNativePath: nextLeftPath,
            initialRightNativePath: nextRightPath,
            initialLeftName: nextLeftName,
            initialRightName: nextRightName,
          };
        })
      );
    },
    [activeTabId]
  );

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="flex h-10 shrink-0 items-center justify-between gap-8 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => setActiveTabId('home')}
          className="font-display text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-100"
        >
          OpenCompare
        </button>

        {/* Zone 2: 5 concise single-line text nav links */}
        <nav className="hidden items-center gap-6 text-xs font-medium text-slate-600 md:flex dark:text-slate-300">
          <button
            type="button"
            onClick={() => setActiveTabId('home')}
            className={`py-0.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTabId === 'home'
                ? 'text-blue-600 underline underline-offset-4 dark:text-blue-400'
                : 'hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Home
          </button>
          <button
            type="button"
            onClick={() => openOrFocusSession('folder-compare')}
            className={`py-0.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTab?.type === 'folder-compare'
                ? 'text-blue-600 underline underline-offset-4 dark:text-blue-400'
                : 'hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Folders
          </button>
          <button
            type="button"
            onClick={() => openOrFocusSession('folder-sync')}
            className={`py-0.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTab?.type === 'folder-sync'
                ? 'text-blue-600 underline underline-offset-4 dark:text-blue-400'
                : 'hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Sync
          </button>
          <button
            type="button"
            onClick={() => openOrFocusSession('text-compare')}
            className={`py-0.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTab?.type === 'text-compare'
                ? 'text-blue-600 underline underline-offset-4 dark:text-blue-400'
                : 'hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Text Diff
          </button>
          <button
            type="button"
            onClick={() => openOrFocusSession('text-merge')}
            className={`py-0.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTab?.type === 'text-merge'
                ? 'text-blue-600 underline underline-offset-4 dark:text-blue-400'
                : 'hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            3-Way Merge
          </button>
        </nav>

        {/* Zone 3: 1 primary action */}
        <button
          type="button"
          onClick={() => setActiveTabId('home')}
          className="rounded bg-blue-600 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
        >
          New Session
        </button>
      </header>

      {/* Workbench Session Tab Strip + Theme Toggle */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-slate-200 bg-slate-100/90 px-2 dark:border-slate-800 dark:bg-slate-900/90">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTabId('home')}
            className={`flex items-center gap-1.5 rounded-t border-x border-t px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTabId === 'home'
                ? 'border-slate-200 bg-slate-50 text-slate-900 dark:border-slate-800 dark:bg-slate-950 dark:text-white'
                : 'border-transparent text-slate-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            <Home className="h-3.5 w-3.5" />
            Home
          </button>

          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const isRenaming = renamingTabId === tab.id;
            const isDragTarget = dragOverTabId === tab.id && dragTabId !== tab.id;
            const TabIcon =
              tab.type === 'folder-compare'
                ? FolderGit2
                : tab.type === 'folder-sync'
                  ? FolderSync
                  : tab.type === 'text-compare'
                    ? FileDiff
                    : tab.type === 'text-merge'
                      ? GitMerge
                      : tab.type === 'table-compare'
                        ? Table2
                        : tab.type === 'hex-compare'
                          ? Binary
                          : Image;
            return (
              <div
                key={tab.id}
                draggable={!isRenaming}
                onDragStart={(e) => {
                  setDragTabId(tab.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (!dragTabId || dragTabId === tab.id) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  setDragOverTabId(tab.id);
                }}
                onDragLeave={() => {
                  if (dragOverTabId === tab.id) setDragOverTabId(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragTabId && dragTabId !== tab.id) {
                    reorderTabs(dragTabId, tab.id);
                  }
                  setDragTabId(null);
                  setDragOverTabId(null);
                }}
                onDragEnd={() => {
                  setDragTabId(null);
                  setDragOverTabId(null);
                }}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    closeTab(tab.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setTabContextMenu({
                    tabId: tab.id,
                    x: Math.min(e.clientX, window.innerWidth - 200),
                    y: Math.min(e.clientY, window.innerHeight - 190),
                  });
                }}
                title="Right-click for tab options · Drag to reorder · Middle-click to close"
                className={`flex items-center gap-1.5 rounded-t border-x border-t px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isDragTarget
                    ? 'border-blue-500 bg-blue-50/70 text-blue-800 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-200'
                    : isActive
                      ? 'border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-950 dark:text-white'
                      : 'border-transparent text-slate-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                {isRenaming ? (
                  <input
                    type="text"
                    autoFocus
                    value={renamingTabValue}
                    onChange={(e) => setRenamingTabValue(e.target.value)}
                    onBlur={commitRenameTab}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRenameTab();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setRenamingTabId(null);
                      }
                    }}
                    aria-label="Rename tab"
                    className="h-5 w-32 rounded border border-blue-500 bg-white px-1 text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveTabId(tab.id)}
                    onDoubleClick={() => startRenameTab(tab)}
                    className="flex max-w-[160px] items-center gap-1.5 truncate"
                  >
                    <TabIcon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="truncate">{tab.title}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => closeTab(tab.id)}
                  aria-label={`Close ${tab.title} tab`}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => setActiveTabId('home')}
            title="Open new comparison session"
            aria-label="Open new comparison session"
            className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Workspace Quick Viewer Shortcuts + Git Setup + Shortcuts Modal + Light/Dark Switch */}
        <div className="flex items-center gap-1.5 pl-2 shrink-0">
          <div className="hidden items-center gap-1 text-[11px] lg:flex">
            <button
              type="button"
              onClick={() => openOrFocusSession('table-compare')}
              className="flex items-center gap-1 rounded px-2 py-0.5 text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Table2 className="h-3 w-3" />
              Table
            </button>
            <button
              type="button"
              onClick={() => openOrFocusSession('hex-compare')}
              className="flex items-center gap-1 rounded px-2 py-0.5 text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Binary className="h-3 w-3" />
              Hex
            </button>
            <button
              type="button"
              onClick={() => openOrFocusSession('picture-compare')}
              className="flex items-center gap-1 rounded px-2 py-0.5 text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Image className="h-3 w-3" />
              Picture
            </button>
          </div>
          <button
            type="button"
            onClick={() => setGitSetupOpen(true)}
            title="Configure Git difftool & mergetool"
            aria-label="Configure Git difftool and mergetool"
            className="flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <GitBranch className="h-3 w-3 text-blue-600 dark:text-blue-400" />
            Git Setup
          </button>
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            title="Keyboard shortcuts (F1 or ?)"
            aria-label="Open keyboard shortcuts"
            className="flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Keyboard className="h-3 w-3" />
            Shortcuts
          </button>
          <button
            type="button"
            onClick={() => setDarkMode((v) => !v)}
            aria-label="Toggle light and dark theme"
            className="flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            {darkMode ? <Sun className="h-3 w-3" /> : <Moon className="h-3 w-3" />}
            {darkMode ? 'Light' : 'Dark'}
          </button>
        </div>
      </div>

      {/* Main Active Session Viewport */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTabId === 'home' || !activeTab ? (
          <HomeView
            savedSessions={savedSessions}
            onLaunchSession={(type, title) => openOrFocusSession(type, title, true)}
            onLaunchSavedSession={openSavedSession}
            onDeleteSavedSession={handleDeleteSavedSession}
            onRenameSavedSession={handleRenameSavedSession}
            onDuplicateSavedSession={handleDuplicateSavedSession}
            onOpenGitSetup={() => setGitSetupOpen(true)}
          />
        ) : (
          <div key={activeTab.id} className="h-full w-full">
            {activeTab.type === 'folder-compare' && (
              <FolderCompareView
                sessionName={activeTab.title}
                savedSessionId={activeTab.savedSessionId}
                initialFilters={activeTab.initialFilters}
                initialLeftNativePath={activeTab.initialLeftNativePath}
                initialRightNativePath={activeTab.initialRightNativePath}
                onOpenFilePair={handleOpenFilePair}
                onSaveSession={handleSaveSession}
                onPathsChange={handleActiveTabPathsChange}
              />
            )}
            {activeTab.type === 'folder-sync' && (
              <FolderSyncView
                sessionName={activeTab.title}
                savedSessionId={activeTab.savedSessionId}
                initialFilters={activeTab.initialFilters}
                initialLeftNativePath={activeTab.initialLeftNativePath}
                initialRightNativePath={activeTab.initialRightNativePath}
                onOpenFilePair={handleOpenFilePair}
                onSaveSession={handleSaveSession}
                onPathsChange={handleActiveTabPathsChange}
              />
            )}
            {activeTab.type === 'text-compare' && (
              <TextCompareView
                initialLeftName={activeTab.initialLeftName}
                initialRightName={activeTab.initialRightName}
                initialLeftNativePath={activeTab.initialLeftNativePath}
                initialRightNativePath={activeTab.initialRightNativePath}
                initialLeftFileHandle={activeTab.initialLeftFileHandle}
                initialRightFileHandle={activeTab.initialRightFileHandle}
                initialLeftText={activeTab.initialLeftText}
                initialRightText={activeTab.initialRightText}
                onPathsChange={handleActiveTabPathsChange}
              />
            )}
            {activeTab.type === 'text-merge' && (
              <TextMergeView
                initialBaseText={activeTab.initialBaseText}
                initialLeftText={activeTab.initialLeftText}
                initialRightText={activeTab.initialRightText}
                initialBaseName={activeTab.initialBaseName}
                initialLeftName={activeTab.initialLeftName}
                initialRightName={activeTab.initialRightName}
                initialOutputNativePath={activeTab.initialOutputNativePath}
              />
            )}
            {activeTab.type === 'table-compare' && (
              <TableCompareView
                initialLeftName={activeTab.initialLeftName}
                initialRightName={activeTab.initialRightName}
                initialLeftNativePath={activeTab.initialLeftNativePath}
                initialRightNativePath={activeTab.initialRightNativePath}
                initialLeftText={activeTab.initialLeftText}
                initialRightText={activeTab.initialRightText}
              />
            )}
            {activeTab.type === 'hex-compare' && (
              <HexCompareView
                initialLeftName={activeTab.initialLeftName}
                initialRightName={activeTab.initialRightName}
                initialLeftNativePath={activeTab.initialLeftNativePath}
                initialRightNativePath={activeTab.initialRightNativePath}
                initialLeftBinary={activeTab.initialLeftBinary}
                initialRightBinary={activeTab.initialRightBinary}
              />
            )}
            {activeTab.type === 'picture-compare' && (
              <PictureCompareView
                initialLeftName={activeTab.initialLeftName}
                initialRightName={activeTab.initialRightName}
                initialLeftImage={activeTab.initialLeftImage}
                initialRightImage={activeTab.initialRightImage}
              />
            )}
          </div>
        )}
      </div>

      {/* Tab Right-Click Context Menu */}
      {tabContextMenu && (() => {
        const ctxIdx = tabs.findIndex((t) => t.id === tabContextMenu.tabId);
        const ctxTab = ctxIdx >= 0 ? tabs[ctxIdx] : null;
        if (!ctxTab) return null;
        return (
          <div
            style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-48 rounded-md border border-slate-200 bg-white py-1 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900"
            role="menu"
          >
            <button
              type="button"
              onClick={() => {
                startRenameTab(ctxTab);
                setTabContextMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Pencil className="h-3.5 w-3.5 text-slate-400" />
              Rename Tab
            </button>
            <button
              type="button"
              onClick={() => {
                duplicateTab(ctxTab.id);
                setTabContextMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Copy className="h-3.5 w-3.5 text-slate-400" />
              Duplicate Tab
            </button>
            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
            <button
              type="button"
              onClick={() => {
                closeTab(ctxTab.id);
                setTabContextMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5 text-slate-400" />
              Close Tab
            </button>
            <button
              type="button"
              disabled={tabs.length <= 1}
              onClick={() => {
                closeOtherTabs(ctxTab.id);
                setTabContextMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5 text-slate-400" />
              Close Other Tabs
            </button>
            <button
              type="button"
              disabled={ctxIdx >= tabs.length - 1}
              onClick={() => {
                closeTabsToRight(ctxTab.id);
                setTabContextMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5 text-slate-400" />
              Close Tabs to Right
            </button>
          </div>
        );
      })()}

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <GitSetupModal open={gitSetupOpen} onClose={() => setGitSetupOpen(false)} />
    </div>
  );
}
