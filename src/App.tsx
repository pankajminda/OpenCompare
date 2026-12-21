import { useEffect, useState } from 'react';
import {
  Binary,
  FileDiff,
  FolderGit2,
  FolderSync,
  GitMerge,
  Home,
  Image,
  Keyboard,
  Moon,
  Plus,
  Sun,
  Table2,
  X,
} from 'lucide-react';
import { OpenTab, SavedSession, SessionType, VfsFile } from './engine/types';
import { hydrateVfsFile } from './engine/vfs';
import { ShortcutsModal } from './components/ShortcutsModal';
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

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(THEME_KEY) === 'dark';
  });

  const [tabs, setTabs] = useState<OpenTab[]>(INITIAL_TABS);
  const [activeTabId, setActiveTabId] = useState<string>('tab-folder-1'); // 'home' or tab id
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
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

  const openSavedSession = (session: SavedSession) => {
    const newTab: OpenTab = {
      id: `tab-saved-${session.id}-${Date.now()}`,
      title: session.name,
      type: session.type,
      savedSessionId: session.id,
      initialFilters: session.filters,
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
          ? { ...tab, title: entry.name, savedSessionId: sessionId, initialFilters: entry.filters }
          : tab
      )
    );
  };

  const handleDeleteSavedSession = (id: string) => {
    setSavedSessions((prev) => prev.filter((s) => s.id !== id));
  };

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
                className={`flex items-center gap-1.5 rounded-t border-x border-t px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-950 dark:text-white'
                    : 'border-transparent text-slate-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabId(tab.id)}
                  className="flex max-w-[160px] items-center gap-1.5 truncate"
                >
                  <TabIcon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  <span className="truncate">{tab.title}</span>
                </button>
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

        {/* Workspace Quick Viewer Shortcuts + Shortcuts Modal + Light/Dark Switch */}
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
          />
        ) : (
          <div key={activeTab.id} className="h-full w-full">
            {activeTab.type === 'folder-compare' && (
              <FolderCompareView
                sessionName={activeTab.title}
                savedSessionId={activeTab.savedSessionId}
                initialFilters={activeTab.initialFilters}
                onOpenFilePair={handleOpenFilePair}
                onSaveSession={handleSaveSession}
              />
            )}
            {activeTab.type === 'folder-sync' && (
              <FolderSyncView
                sessionName={activeTab.title}
                savedSessionId={activeTab.savedSessionId}
                initialFilters={activeTab.initialFilters}
                onOpenFilePair={handleOpenFilePair}
                onSaveSession={handleSaveSession}
              />
            )}
            {activeTab.type === 'text-compare' && (
              <TextCompareView
                initialLeftName={activeTab.initialLeftName}
                initialRightName={activeTab.initialRightName}
                initialLeftText={activeTab.initialLeftText}
                initialRightText={activeTab.initialRightText}
              />
            )}
            {activeTab.type === 'text-merge' && (
              <TextMergeView
                initialBaseText={activeTab.initialBaseText}
                initialLeftText={activeTab.initialLeftText}
                initialRightText={activeTab.initialRightText}
              />
            )}
            {activeTab.type === 'table-compare' && (
              <TableCompareView
                initialLeftName={activeTab.initialLeftName}
                initialRightName={activeTab.initialRightName}
                initialLeftText={activeTab.initialLeftText}
                initialRightText={activeTab.initialRightText}
              />
            )}
            {activeTab.type === 'hex-compare' && (
              <HexCompareView
                initialLeftName={activeTab.initialLeftName}
                initialRightName={activeTab.initialRightName}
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

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
