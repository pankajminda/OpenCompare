import React, { useEffect, useRef, useState } from 'react';
import { History, Trash2, X, Folder } from 'lucide-react';
import {
  clearRecentFolderPaths,
  getRecentFolderPaths,
  removeRecentFolderPath,
} from '../engine/mruPaths';

interface RecentPathsDropdownProps {
  onSelectPath: (path: string) => void;
  currentPath?: string;
  align?: 'left' | 'right';
  disabled?: boolean;
}

export const RecentPathsDropdown: React.FC<RecentPathsDropdownProps> = ({
  onSelectPath,
  currentPath,
  align = 'left',
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const [paths, setPaths] = useState<string[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setPaths(getRecentFolderPaths());
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handleRemove = (e: React.MouseEvent, target: string) => {
    e.stopPropagation();
    setPaths(removeRecentFolderPath(target));
  };

  const handleClearAll = (e: React.MouseEvent) => {
    e.stopPropagation();
    clearRecentFolderPaths();
    setPaths([]);
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`h-7 w-6 flex items-center justify-center border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors ${
          open ? 'ring-1 ring-blue-500 border-blue-500' : ''
        }`}
        title="Recent folder paths"
        aria-label="Recent folder paths"
      >
        <History className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          className={`absolute top-full mt-1 z-50 w-80 max-w-[85vw] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg overflow-hidden ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-center justify-between px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Recent Folders
            </span>
            {paths.length > 0 && (
              <button
                type="button"
                onClick={handleClearAll}
                className="flex items-center gap-1 text-[10px] text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 transition-colors"
                title="Clear recent folder history"
              >
                <Trash2 className="w-3 h-3" /> Clear
              </button>
            )}
          </div>

          {paths.length === 0 ? (
            <div className="px-3 py-4 text-[11px] text-slate-500 dark:text-slate-400 text-center">
              No recent local folder paths yet. Open a folder on desktop to save it here.
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto py-1">
              {paths.map((p) => {
                const isCurrent =
                  currentPath && currentPath.toLowerCase() === p.toLowerCase();
                return (
                  <div
                    key={p}
                    onClick={() => {
                      setOpen(false);
                      onSelectPath(p);
                    }}
                    className={`group flex items-center gap-2 px-2.5 py-1.5 text-[11px] font-mono cursor-pointer transition-colors ${
                      isCurrent
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title={p}
                  >
                    <Folder className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                    <span className="truncate flex-1">{p}</span>
                    <button
                      type="button"
                      onClick={(e) => handleRemove(e, p)}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-opacity"
                      title="Remove from history"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
