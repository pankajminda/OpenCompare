import React, { useEffect, useMemo, useState } from 'react';
import { Keyboard, Search, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

type ShortcutCategory = 'navigation' | 'copy-edit' | 'view' | 'workspace';

interface ShortcutItem {
  id: string;
  category: ShortcutCategory;
  action: string;
  description: string;
  keys: string[][]; // multiple alternative key combos, e.g. [['F7'], ['Ctrl', 'N']]
  scope: string;
}

const CATEGORY_LABELS: Record<'all' | ShortcutCategory, string> = {
  all: 'All',
  navigation: 'Navigation',
  'copy-edit': 'Copy & Edit',
  view: 'View & Filters',
  workspace: 'Workspace',
};

const SHORTCUTS: ShortcutItem[] = [
  // Difference Navigation
  {
    id: 'next-diff',
    category: 'navigation',
    action: 'Next Difference',
    description: 'Jump to the next differing file, line hunk, byte row, or merge conflict.',
    keys: [['F7'], ['Ctrl', 'N'], ['Alt', '↓']],
    scope: 'Folder · Text · Merge · Hex',
  },
  {
    id: 'prev-diff',
    category: 'navigation',
    action: 'Previous Difference',
    description: 'Jump back to the previous differing file, line hunk, byte row, or conflict.',
    keys: [['Shift', 'F7'], ['Ctrl', 'P'], ['Alt', '↑']],
    scope: 'Folder · Text · Merge · Hex',
  },
  {
    id: 'open-selected',
    category: 'navigation',
    action: 'Open Selected File Diff',
    description: 'Open the highlighted file pair in its matching viewer (Text, Table, Hex, Picture).',
    keys: [['Enter']],
    scope: 'Folder Compare',
  },

  // Copy, Merge & Edit
  {
    id: 'toggle-edit',
    category: 'copy-edit',
    action: 'Edit Inline / Open File',
    description: 'Toggle live inline text editing in Text Compare, or open the selected file in Folder Compare.',
    keys: [['F4']],
    scope: 'Text · Folder',
  },
  {
    id: 'copy-right',
    category: 'copy-edit',
    action: 'Copy to Right',
    description: 'Copy the selected file/folder or active diff hunk from Left to Right (or Take Right in Merge).',
    keys: [['Ctrl', 'R'], ['Alt', '→']],
    scope: 'Folder · Text · Merge',
  },
  {
    id: 'copy-left',
    category: 'copy-edit',
    action: 'Copy to Left',
    description: 'Copy the selected file/folder or active diff hunk from Right to Left (or Take Left in Merge).',
    keys: [['Ctrl', 'L'], ['Alt', '←']],
    scope: 'Folder · Text · Merge',
  },
  {
    id: 'save-export',
    category: 'copy-edit',
    action: 'Save Changes to Disk',
    description: 'Save modified files back to disk in Text Compare or save the merged output in 3-Way Merge.',
    keys: [['Ctrl', 'S']],
    scope: 'Text · 3-Way Merge',
  },
  {
    id: 'undo-edit',
    category: 'copy-edit',
    action: 'Undo Edit or Hunk Copy',
    description: 'Step backward through hunk copies, single-line copies, inline line edits, and replacements.',
    keys: [['Ctrl', 'Z']],
    scope: 'Text Compare',
  },
  {
    id: 'redo-edit',
    category: 'copy-edit',
    action: 'Redo Edit or Hunk Copy',
    description: 'Re-apply an undone edit or copy operation in Text Compare.',
    keys: [['Ctrl', 'Y'], ['Ctrl', 'Shift', 'Z']],
    scope: 'Text Compare',
  },
  {
    id: 'find-replace',
    category: 'copy-edit',
    action: 'Find & Replace',
    description: 'Open Find & Replace with case-sensitive, regex, and pane scope controls.',
    keys: [['Ctrl', 'H']],
    scope: 'Text Compare',
  },

  // View & Filters
  {
    id: 'show-all',
    category: 'view',
    action: 'Show All',
    description: 'Display all files or lines regardless of comparison status.',
    keys: [['Ctrl', '1']],
    scope: 'Folder · Text',
  },
  {
    id: 'show-diffs',
    category: 'view',
    action: 'Show Differences Only',
    description: 'Hide identical files, lines, or hex rows to focus strictly on changes.',
    keys: [['Ctrl', '2']],
    scope: 'Folder · Text · Hex',
  },
  {
    id: 'show-same-context',
    category: 'view',
    action: 'Show Same / Diffs with Context',
    description: 'Show identical files in Folder Compare or diffs with surrounding context in Text Compare.',
    keys: [['Ctrl', '3']],
    scope: 'Folder · Text',
  },
  {
    id: 'ignore-unimportant',
    category: 'view',
    action: 'Toggle Ignore Unimportant Differences',
    description: 'Treat unimportant differences (whitespace, comments) as matching.',
    keys: [['Ctrl', 'D']],
    scope: 'Folder · Text',
  },
  {
    id: 'word-wrap',
    category: 'view',
    action: 'Toggle Word Wrap',
    description: 'Wrap long code and YAML lines across both side-by-side panes without horizontal scrolling.',
    keys: [['Alt', 'Z']],
    scope: 'Text · 3-Way Merge',
  },
  {
    id: 'quick-search',
    category: 'view',
    action: 'Quick Filename Search / Find in Diff',
    description: 'Jump to matching filenames in Folder Compare or search & highlight text matches in Text Compare.',
    keys: [['Ctrl', 'F']],
    scope: 'Folder · Text',
  },
  {
    id: 'focus-mask-filter',
    category: 'view',
    action: 'Focus File Extension / Name Mask Filter',
    description: 'Jump directly to the Folder Compare mask bar to filter by extension (*.rs, *.toml) or folder.',
    keys: [['Alt', 'M']],
    scope: 'Folder Compare',
  },
  {
    id: 'flatten-folders',
    category: 'view',
    action: 'Toggle Flatten Folders',
    description: 'Ignore directory hierarchy and align files across subfolders by filename.',
    keys: [['Ctrl', 'Shift', 'F']],
    scope: 'Folder Compare',
  },

  // Workspace
  {
    id: 'refresh',
    category: 'workspace',
    action: 'Refresh / Recompare',
    description: 'Re-run comparison rules across the active folder session.',
    keys: [['F5']],
    scope: 'Folder Compare',
  },
  {
    id: 'new-session',
    category: 'workspace',
    action: 'Home / Session Launcher',
    description: 'Switch to the Home view to open or manage saved sessions.',
    keys: [['Alt', 'H']],
    scope: 'Global',
  },
  {
    id: 'open-shortcuts',
    category: 'workspace',
    action: 'Keyboard Shortcuts',
    description: 'Open or close this Beyond Compare-compatible shortcut reference.',
    keys: [['F1'], ['?']],
    scope: 'Global',
  },
  {
    id: 'escape',
    category: 'workspace',
    action: 'Close Dialog / Exit Inline Edit',
    description: 'Dismiss open dialogs or return from inline editing to side-by-side diff view.',
    keys: [['Esc']],
    scope: 'Global',
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | ShortcutCategory>('all');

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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SHORTCUTS.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.action.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.scope.toLowerCase().includes(q) ||
        item.keys.some((combo) => combo.join('+').toLowerCase().includes(q))
      );
    });
  }, [query, category]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Keyboard className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search & Category Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-white p-0.5 dark:border-slate-800 dark:bg-slate-900">
            {(Object.keys(CATEGORY_LABELS) as Array<'all' | ShortcutCategory>).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  category === cat
                    ? 'bg-slate-900 text-white dark:bg-blue-600'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search shortcuts or keys..."
              aria-label="Search keyboard shortcuts"
              className="w-full rounded border border-slate-300 bg-white py-1 pr-2.5 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        {/* Shortcut List */}
        <div className="min-h-0 flex-1 overflow-auto divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              No keyboard shortcuts match &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map((item) => (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-2 px-5 py-3 hover:bg-slate-50 sm:flex-row sm:items-center dark:hover:bg-slate-800/40"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {item.action}
                    </span>
                    <span className="text-xs text-slate-400 dark:text-slate-500">
                      · {item.scope}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {item.description}
                  </p>
                </div>

                {/* Keycap Combos */}
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {item.keys.map((combo, idx) => (
                    <React.Fragment key={idx}>
                      {idx > 0 && (
                        <span className="text-[11px] text-slate-400 dark:text-slate-500">or</span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        {combo.map((key, kIdx) => (
                          <React.Fragment key={kIdx}>
                            {kIdx > 0 && (
                              <span className="text-[10px] text-slate-400">+</span>
                            )}
                            <kbd className="inline-flex min-w-[24px] items-center justify-center rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800 shadow-[0_1px_0_rgba(15,23,42,0.12)] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                              {key}
                            </kbd>
                          </React.Fragment>
                        ))}
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
          <span>
            Compatible with Beyond Compare Windows defaults (<kbd className="font-mono font-semibold text-slate-700 dark:text-slate-300">F7</kbd>, <kbd className="font-mono font-semibold text-slate-700 dark:text-slate-300">Ctrl+N/P</kbd>, <kbd className="font-mono font-semibold text-slate-700 dark:text-slate-300">Ctrl+L/R</kbd>, <kbd className="font-mono font-semibold text-slate-700 dark:text-slate-300">F4</kbd>).
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
