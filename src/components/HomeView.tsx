import React from 'react';
import {
  Binary,
  Clock,
  FileDiff,
  FolderGit2,
  FolderSync,
  GitMerge,
  Image,
  Table2,
  Trash2,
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
}) => {
  const isDesktop = isTauriDesktop();

  return (
    <div className="flex h-full flex-col overflow-auto bg-slate-50 dark:bg-slate-950">
      <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-8 px-6 py-8 lg:grid-cols-[300px_1fr]">
        {/* Left Sidebar: Saved Sessions */}
        <aside className="flex flex-col border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 rounded-lg">
          <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Saved Sessions
            </h2>
          </div>
          <div className="flex-1 divide-y divide-slate-100 overflow-auto dark:divide-slate-800">
            {savedSessions.length === 0 ? (
              <div className="p-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                No saved sessions yet. Click <strong>Save</strong> inside Folder Compare or Folder Sync to store sessions with their file &amp; folder filters here.
              </div>
            ) : (
              savedSessions.map((sess) => {
                const maskSummary =
                  sess.filters && hasActiveNameFilters(sess.filters)
                    ? composeMaskExprFromStructured(sess.filters)
                    : '';

                return (
                  <div
                    key={sess.id}
                    className="group flex items-start justify-between gap-2 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <button
                      type="button"
                      onClick={() => onLaunchSavedSession(sess)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-xs font-semibold text-slate-800 group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">
                        {sess.name}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {sess.leftLabel} ↔ {sess.rightLabel}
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
                    <button
                      type="button"
                      onClick={() => onDeleteSavedSession(sess.id)}
                      aria-label={`Delete saved session ${sess.name}`}
                      className="rounded p-1 text-slate-400 opacity-0 hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Main Area: Session Launchers + Windows Build & License Info */}
        <main className="space-y-8">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Start a Comparison Session
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              Launch a folder, file, data, binary, or image comparison tab. Double-clicking any file inside Folder Compare opens its matching viewer automatically.
            </p>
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
              Windows Binary Pipeline & Licensing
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
