import React, { useMemo, useState } from 'react';
import {
  Binary,
  Check,
  Clock,
  Copy,
  FileDiff,
  FolderGit2,
  FolderSync,
  GitBranch,
  GitMerge,
  Image,
  Pencil,
  Search,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { SavedSession, SessionType } from '../engine/types';
import { composeMaskExprFromStructured, hasActiveNameFilters } from '../engine/folderDiff';
import { formatTimestamp } from '../engine/vfs';
import { isTauriDesktop } from '../engine/tauriAdapter';

interface HomeViewProps {
  savedSessions: SavedSession[];
  onLaunchSession: (type: SessionType, title?: string) => void;
  onLaunchSavedSession: (session: SavedSession) => void;
  onDeleteSavedSession: (id: string) => void;
  onRenameSavedSession: (id: string, newName: string) => void;
  onDuplicateSavedSession: (session: SavedSession) => void;
  onOpenGitSetup: () => void;
}

const SESSION_CARDS: Array<{
  type: SessionType;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    type: 'folder-compare',
    title: 'Folder Compare',
    subtitle: 'Compare directory trees side by side with metadata, CRC32, binary, and rules-based checks.',
    icon: FolderGit2,
  },
  {
    type: 'folder-sync',
    title: 'Folder Sync',
    subtitle: 'Reconcile directories with Update and Mirror presets, dry-run action preview, and undo.',
    icon: FolderSync,
  },
  {
    type: 'text-compare',
    title: 'Text Compare',
    subtitle: 'Myers and Patience diff with thumbnail minimap, gutter copy arrows, and line details.',
    icon: FileDiff,
  },
  {
    type: 'text-merge',
    title: '3-Way Text Merge',
    subtitle: 'Combine Left and Right branches against a common Base ancestor into a live output editor.',
    icon: GitMerge,
  },
  {
    type: 'table-compare',
    title: 'Table Compare',
    subtitle: 'Compare CSV and TSV spreadsheets cell-by-cell with key-column alignment and tolerances.',
    icon: Table2,
  },
  {
    type: 'hex-compare',
    title: 'Hex Compare',
    subtitle: 'Inspect binary files byte-by-byte with offset mapping, ASCII view, and inline byte patching.',
    icon: Binary,
  },
  {
    type: 'picture-compare',
    title: 'Picture Compare',
    subtitle: 'Compare images pixel-by-pixel with RGB tolerance diff, range heatmap, and curtain blend.',
    icon: Image,
  },
];

export const HomeView: React.FC<HomeViewProps> = ({
  savedSessions,
  onLaunchSession,
  onLaunchSavedSession,
  onDeleteSavedSession,
  onRenameSavedSession,
  onDuplicateSavedSession,
  onOpenGitSetup,
}) => {
  const isDesktop = isTauriDesktop();
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'folder-compare' | 'folder-sync'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return savedSessions.filter((sess) => {
      if (typeFilter !== 'all' && sess.type !== typeFilter) return false;
      if (!q) return true;
      const haystack = [
        sess.name,
        sess.leftLabel,
        sess.rightLabel,
        sess.leftNativePath ?? '',
        sess.rightNativePath ?? '',
        sess.notes ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [savedSessions, searchQuery, typeFilter]);

  const startRename = (sess: SavedSession) => {
    setEditingId(sess.id);
    setEditingName(sess.name);
  };

  const commitRename = () => {
    if (!editingId) return;
    const trimmed = editingName.trim();
    if (trimmed) {
      onRenameSavedSession(editingId, trimmed);
    }
    setEditingId(null);
    setEditingName('');
  };

  return (
    <div className="flex h-full flex-col overflow-auto bg-slate-50 dark:bg-slate-950">
      <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-8 px-6 py-8 lg:grid-cols-[320px_1fr]">
        {/* Left Sidebar: Saved Sessions */}
        <aside className="flex flex-col rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-2 border-b border-slate-200 px-3.5 py-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Saved Sessions
              </h2>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {filteredSessions.length}/{savedSessions.length}
              </span>
            </div>
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search sessions or paths…"
                aria-label="Search saved sessions"
                className="h-7 w-full rounded border border-slate-200 bg-slate-50 pr-6 pl-7 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear session search"
                  className="absolute right-1.5 rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-1 text-[11px]">
              {(
                [
                  ['all', 'All'],
                  ['folder-compare', 'Compare'],
                  ['folder-sync', 'Sync'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setTypeFilter(val)}
                  className={`rounded px-2 py-0.5 font-medium transition-colors ${
                    typeFilter === val
                      ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 divide-y divide-slate-100 overflow-auto dark:divide-slate-800">
            {savedSessions.length === 0 ? (
              <div className="p-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                No saved sessions yet. Click <strong>Save</strong> inside Folder Compare or Folder Sync to store sessions with their file &amp; folder filters here.
              </div>
            ) : filteredSessions.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                No sessions match &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              filteredSessions.map((sess) => {
                const maskSummary =
                  sess.filters && hasActiveNameFilters(sess.filters)
                    ? composeMaskExprFromStructured(sess.filters)
                    : '';
                const isEditing = editingId === sess.id;

                return (
                  <div
                    key={sess.id}
                    className="group flex items-start justify-between gap-2 px-3.5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    {isEditing ? (
                      <div className="flex min-w-0 flex-1 items-center gap-1">
                        <input
                          type="text"
                          autoFocus
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitRename();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setEditingId(null);
                            }
                          }}
                          aria-label="Rename saved session"
                          className="h-7 min-w-0 flex-1 rounded border border-blue-500 bg-white px-2 text-xs text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={commitRename}
                          aria-label="Save session name"
                          className="rounded p-1 text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="Cancel rename"
                          className="rounded p-1 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onLaunchSavedSession(sess)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate text-xs font-semibold text-slate-800 group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">
                            {sess.name}
                          </div>
                          <div
                            title={
                              sess.leftNativePath || sess.rightNativePath
                                ? `${sess.leftNativePath ?? sess.leftLabel} ↔ ${sess.rightNativePath ?? sess.rightLabel}`
                                : undefined
                            }
                            className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400"
                          >
                            {sess.leftNativePath || sess.rightNativePath
                              ? `${sess.leftNativePath ?? sess.leftLabel} ↔ ${sess.rightNativePath ?? sess.rightLabel}`
                              : `${sess.leftLabel} ↔ ${sess.rightLabel}`}
                          </div>
                          {maskSummary && (
                            <div className="mt-0.5 truncate font-mono text-[11px] text-blue-600 dark:text-blue-400">
                              Filter: {maskSummary}
                            </div>
                          )}
                          {sess.notes && (
                            <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {sess.notes}
                            </div>
                          )}
                          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                            <Clock className="h-3 w-3 shrink-0" />
                            <span>{formatTimestamp(sess.updatedAt)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{sess.type === 'folder-sync' ? 'Sync' : 'Compare'}</span>
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => startRename(sess)}
                            title="Rename session"
                            aria-label={`Rename saved session ${sess.name}`}
                            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDuplicateSavedSession(sess)}
                            title="Duplicate session"
                            aria-label={`Duplicate saved session ${sess.name}`}
                            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSavedSession(sess.id)}
                            title="Delete session"
                            aria-label={`Delete saved session ${sess.name}`}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Main Area: Session Launchers + Git Setup + Windows Build & License Info */}
        <main className="space-y-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                Start a Comparison Session
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Launch a folder, file, data, binary, or image comparison tab. Double-clicking any file inside Folder Compare opens its matching viewer automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenGitSetup}
              className="flex shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs transition-colors hover:border-blue-500 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500 dark:hover:text-blue-300"
            >
              <GitBranch className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Git Difftool / Mergetool Setup
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {SESSION_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.type}
                  type="button"
                  onClick={() => onLaunchSession(card.type, card.title)}
                  className="group flex flex-col items-start rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-500"
                >
                  <div className="mb-3 rounded-md border border-slate-200 bg-slate-50 p-2 text-slate-700 group-hover:border-blue-200 group-hover:bg-blue-50 group-hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:group-hover:border-blue-800 dark:group-hover:bg-blue-950/60 dark:group-hover:text-blue-300">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {card.title}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    {card.subtitle}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Windows Native Build & License Section */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Windows Binary Pipeline &amp; Licensing
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-6 text-xs leading-relaxed text-slate-600 dark:text-slate-400 md:grid-cols-2">
              <div>
                <div className="font-medium text-slate-800 dark:text-slate-200">
                  Native Windows Build (Tauri v2 + Rust Core)
                </div>
                <p className="mt-1">
                  This repository ships with a Rust backend in <code className="text-slate-800 dark:text-slate-200">src-tauri/</code> and a GitHub Actions workflow in <code className="text-slate-800 dark:text-slate-200">.github/workflows/build-windows.yml</code> that automatically compiles signed-ready Windows <code className="text-slate-800 dark:text-slate-200">.exe</code> and <code className="text-slate-800 dark:text-slate-200">.msi</code> installers on <code className="text-slate-800 dark:text-slate-200">windows-latest</code> runners—zero local Rust installation required.
                </p>
                <div className="mt-2 text-[11px] text-slate-500">
                  Active runtime: {isDesktop ? 'Tauri Windows Desktop (Rust IPC)' : 'Web Workbench (Browser File API)'}
                </div>
              </div>
              <div>
                <div className="font-medium text-slate-800 dark:text-slate-200">
                  PolyForm Noncommercial License 1.0.0
                </div>
                <p className="mt-1">
                  Copyright © 2026 <strong>Pankaj Minda</strong>. Free for personal, educational, and non-commercial use. Commercial resale or commercial distribution is prohibited without written permission, and all clones or enhancements must retain attribution to Pankaj Minda in <code className="text-slate-800 dark:text-slate-200">LICENSE</code> and <code className="text-slate-800 dark:text-slate-200">NOTICE</code>.
                </p>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
};
