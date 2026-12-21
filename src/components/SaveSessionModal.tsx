import React, { useEffect, useState } from 'react';
import { BookmarkPlus, X } from 'lucide-react';
import { FolderSessionFilters, SessionType } from '../engine/types';
import { composeMaskExprFromStructured, hasActiveNameFilters } from '../engine/folderDiff';

export interface SaveSessionPayload {
  existingId?: string;
  name: string;
  type: SessionType;
  leftLabel: string;
  rightLabel: string;
  leftNativePath?: string;
  rightNativePath?: string;
  notes?: string;
  filters: FolderSessionFilters;
}

interface SaveSessionModalProps {
  open: boolean;
  sessionType: 'folder-compare' | 'folder-sync';
  existingSessionId?: string;
  defaultName: string;
  leftLabel: string;
  rightLabel: string;
  leftNativePath?: string;
  rightNativePath?: string;
  filters: FolderSessionFilters;
  onSave: (payload: SaveSessionPayload) => void;
  onClose: () => void;
}

export const SaveSessionModal: React.FC<SaveSessionModalProps> = ({
  open,
  sessionType,
  existingSessionId,
  defaultName,
  leftLabel,
  rightLabel,
  leftNativePath,
  rightNativePath,
  filters,
  onSave,
  onClose,
}) => {
  const [name, setName] = useState(defaultName);
  const [notes, setNotes] = useState('');
  const [includeFilters, setIncludeFilters] = useState(true);

  useEffect(() => {
    if (open) {
      setName(defaultName);
      setIncludeFilters(true);
    }
  }, [open, defaultName]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const hasFilters = hasActiveNameFilters(filters);
  const combinedExpr = composeMaskExprFromStructured(filters);

  const submit = (overwriteExisting: boolean) => {
    const trimmed = name.trim() || defaultName;
    const savedFilters: FolderSessionFilters = includeFilters
      ? { ...filters }
      : {
          includeFiles: '',
          excludeFiles: '',
          includeFolders: '',
          excludeFolders: '',
          displayFilter: filters.displayFilter,
          ignoreUnimportant: filters.ignoreUnimportant,
          flatten: filters.flatten,
          criteria: filters.criteria,
          importance: filters.importance,
          syncPreset: filters.syncPreset,
        };

    onSave({
      existingId: overwriteExisting ? existingSessionId : undefined,
      name: trimmed,
      type: sessionType,
      leftLabel,
      rightLabel,
      leftNativePath,
      rightNativePath,
      notes: notes.trim() || undefined,
      filters: savedFilters,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Save Comparison Session"
      onClick={onClose}
    >
      <div
        className="flex w-full max-w-lg flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <BookmarkPlus className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Save Session
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close save session dialog"
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 px-5 py-4">
          <div>
            <label
              htmlFor="session-name-input"
              className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Session Name
            </label>
            <input
              id="session-name-input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submit(Boolean(existingSessionId));
                }
              }}
              autoFocus
              className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {(leftNativePath || rightNativePath) && (
            <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-950/60">
              <div className="font-semibold text-slate-700 dark:text-slate-200">
                Saved Base Folder Paths (auto-loaded on desktop)
              </div>
              <div className="mt-1 space-y-0.5 font-mono text-slate-600 dark:text-slate-400">
                <div className="truncate" title={leftNativePath || leftLabel}>
                  L: {leftNativePath || leftLabel}
                </div>
                <div className="truncate" title={rightNativePath || rightLabel}>
                  R: {rightNativePath || rightLabel}
                </div>
              </div>
            </div>
          )}

          <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Session Filters Included
              </span>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={includeFilters}
                  onChange={(e) => setIncludeFilters(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                Save file &amp; folder filters
              </label>
            </div>

            {includeFilters ? (
              <dl className="mt-2.5 grid grid-cols-[110px_1fr] gap-x-2 gap-y-1.5 text-[11px]">
                <dt className="text-slate-500 dark:text-slate-400">Include Files</dt>
                <dd className="truncate font-mono text-slate-800 dark:text-slate-200">
                  {filters.includeFiles.trim() || '* (all files)'}
                </dd>

                <dt className="text-slate-500 dark:text-slate-400">Exclude Files</dt>
                <dd className="truncate font-mono text-slate-800 dark:text-slate-200">
                  {filters.excludeFiles.trim() || 'None'}
                </dd>

                <dt className="text-slate-500 dark:text-slate-400">Include Folders</dt>
                <dd className="truncate font-mono text-slate-800 dark:text-slate-200">
                  {filters.includeFolders.trim() || '* (all folders)'}
                </dd>

                <dt className="text-slate-500 dark:text-slate-400">Exclude Folders</dt>
                <dd className="truncate font-mono text-slate-800 dark:text-slate-200">
                  {filters.excludeFolders.trim() || 'None'}
                </dd>

                {sessionType === 'folder-compare' && filters.displayFilter && (
                  <>
                    <dt className="text-slate-500 dark:text-slate-400">Display Mode</dt>
                    <dd className="text-slate-800 dark:text-slate-200">
                      Show {filters.displayFilter}
                      {filters.ignoreUnimportant ? ' · Ignore unimportant' : ''}
                      {filters.flatten ? ' · Flattened' : ''}
                    </dd>
                  </>
                )}

                {sessionType === 'folder-sync' && filters.syncPreset && (
                  <>
                    <dt className="text-slate-500 dark:text-slate-400">Sync Method</dt>
                    <dd className="font-mono text-slate-800 dark:text-slate-200">
                      {filters.syncPreset}
                    </dd>
                  </>
                )}
              </dl>
            ) : (
              <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                File and folder masks will not be stored; session will open with all files visible.
              </p>
            )}

            {includeFilters && hasFilters && (
              <div className="mt-2.5 border-t border-slate-200 pt-2 font-mono text-[11px] text-blue-700 dark:border-slate-800 dark:text-blue-400">
                Mask: {combinedExpr}
              </div>
            )}
          </div>

          <div>
            <label
              htmlFor="session-notes-input"
              className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Notes (optional)
            </label>
            <input
              id="session-notes-input"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Compare Rust sources and YAML configs without binaries"
              className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/60">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          {existingSessionId && (
            <button
              type="button"
              onClick={() => submit(false)}
              className="rounded border border-blue-600 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-500 dark:bg-slate-900 dark:text-blue-300 dark:hover:bg-blue-950/50"
            >
              Save as New
            </button>
          )}
          <button
            type="button"
            onClick={() => submit(Boolean(existingSessionId))}
            className="rounded bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
          >
            {existingSessionId ? 'Update Session' : 'Save Session'}
          </button>
        </div>
      </div>
    </div>
  );
};
