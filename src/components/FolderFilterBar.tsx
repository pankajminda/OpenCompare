import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Eye,
  EyeOff,
  Filter,
  FilterX,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { FolderSessionFilters } from '../engine/types';
import {
  ExtensionStat,
  composeMaskExprFromStructured,
  countActiveNameFilterRules,
  hasActiveNameFilters,
  parseMaskExprToStructured,
  splitMaskTokens,
} from '../engine/folderDiff';

export interface NameFiltersState {
  includeFiles: string;
  excludeFiles: string;
  includeFolders: string;
  excludeFolders: string;
}

export interface FilterPresetItem {
  id: string;
  label: string;
  filters: NameFiltersState;
  custom?: boolean;
}

const CUSTOM_PRESETS_KEY = 'opencompare_filter_presets_v1';

export const DEFAULT_FILTER_PRESETS: FilterPresetItem[] = [
  {
    id: 'all',
    label: 'All files (*.*)',
    filters: { includeFiles: '', excludeFiles: '', includeFolders: '', excludeFolders: '' },
  },
  {
    id: 'rust-config',
    label: 'Rust & Config (*.rs; *.toml; *.json)',
    filters: {
      includeFiles: '*.rs; *.toml; *.json',
      excludeFiles: '',
      includeFolders: '',
      excludeFolders: '',
    },
  },
  {
    id: 'code',
    label: 'Source Code (*.rs; *.ts; *.js; *.py)',
    filters: {
      includeFiles: '*.rs; *.ts; *.tsx; *.js; *.py',
      excludeFiles: '',
      includeFolders: '',
      excludeFolders: '',
    },
  },
  {
    id: 'config',
    label: 'Config & Data (*.toml; *.json; *.yaml; *.csv)',
    filters: {
      includeFiles: '*.toml; *.json; *.yaml; *.yml; *.csv',
      excludeFiles: '',
      includeFolders: '',
      excludeFolders: '',
    },
  },
  {
    id: 'no-binaries',
    label: 'Hide Binaries (-*.bin; -*.pdb; -*.svg)',
    filters: {
      includeFiles: '',
      excludeFiles: '*.bin; *.pdb; *.exe; *.svg; *.png',
      includeFolders: '',
      excludeFolders: '',
    },
  },
  {
    id: 'no-build',
    label: 'Exclude Build (-target/; -node_modules/; -dist/)',
    filters: {
      includeFiles: '',
      excludeFiles: '*.tmp; *.log',
      includeFolders: '',
      excludeFolders: 'target; node_modules; dist; .git',
    },
  },
];

export function loadFilterPresets(): FilterPresetItem[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (raw) {
      const custom = JSON.parse(raw) as FilterPresetItem[];
      return [...DEFAULT_FILTER_PRESETS, ...custom];
    }
  } catch {
    // ignore storage read error
  }
  return DEFAULT_FILTER_PRESETS;
}

export function saveCustomFilterPreset(
  label: string,
  filters: NameFiltersState
): FilterPresetItem[] {
  const existing = loadFilterPresets().filter((p) => p.custom);
  const entry: FilterPresetItem = {
    id: `custom-${Date.now()}`,
    label,
    filters: { ...filters },
    custom: true,
  };
  const nextCustom = [entry, ...existing.slice(0, 14)];
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(nextCustom));
  } catch {
    // ignore storage error
  }
  return [...DEFAULT_FILTER_PRESETS, ...nextCustom];
}

export function extractNameFilters(filters?: FolderSessionFilters): NameFiltersState {
  return {
    includeFiles: filters?.includeFiles ?? '',
    excludeFiles: filters?.excludeFiles ?? '',
    includeFolders: filters?.includeFolders ?? '',
    excludeFolders: filters?.excludeFolders ?? '',
  };
}

function toggleTokenInList(raw: string, token: string): string {
  const lower = token.toLowerCase();
  const list = splitMaskTokens(raw).filter((t) => t !== '*' && t !== '*.*');
  const exists = list.some((t) => t.toLowerCase() === lower);
  if (exists) {
    return list.filter((t) => t.toLowerCase() !== lower).join('; ');
  }
  return [...list, token].join('; ');
}

function removeTokenFromList(raw: string, token: string): string {
  const lower = token.toLowerCase();
  return splitMaskTokens(raw)
    .filter((t) => t.toLowerCase() !== lower)
    .join('; ');
}

interface CompactMaskControlProps {
  filters: NameFiltersState;
  onChangeFilters: (next: NameFiltersState) => void;
  suppressed?: boolean;
  onToggleSuppressed?: () => void;
  onOpenFilterDialog: () => void;
  extensions: ExtensionStat[];
  matchedFiles: number;
  totalFiles: number;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export const CompactMaskControl: React.FC<CompactMaskControlProps> = ({
  filters,
  onChangeFilters,
  suppressed = false,
  onToggleSuppressed,
  onOpenFilterDialog,
  extensions,
  matchedFiles,
  totalFiles,
  inputRef,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [clickMode, setClickMode] = useState<'show' | 'hide'>('show');
  const containerRef = useRef<HTMLDivElement>(null);

  const maskExpr = useMemo(() => composeMaskExprFromStructured(filters), [filters]);
  const [draftExpr, setDraftExpr] = useState(maskExpr);
  const [isInputFocused, setIsInputFocused] = useState(false);

  useEffect(() => {
    if (!isInputFocused) {
      setDraftExpr(maskExpr);
    }
  }, [maskExpr, isInputFocused]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [popoverOpen]);

  const isFiltered = hasActiveNameFilters(filters);
  const ruleCount = countActiveNameFilterRules(filters);
  const presets = useMemo(() => (popoverOpen ? loadFilterPresets() : DEFAULT_FILTER_PRESETS), [popoverOpen]);

  const incFileSet = useMemo(
    () => new Set(splitMaskTokens(filters.includeFiles).map((t) => t.toLowerCase())),
    [filters.includeFiles]
  );
  const excFileSet = useMemo(
    () => new Set(splitMaskTokens(filters.excludeFiles).map((t) => t.toLowerCase())),
    [filters.excludeFiles]
  );

  const handleToggleExt = (mask: string, forceMode?: 'show' | 'hide') => {
    const mode = forceMode ?? clickMode;
    const next =
      mode === 'show'
        ? {
            ...filters,
            includeFiles: toggleTokenInList(filters.includeFiles, mask),
            excludeFiles: removeTokenFromList(filters.excludeFiles, mask),
          }
        : {
            ...filters,
            excludeFiles: toggleTokenInList(filters.excludeFiles, mask),
            includeFiles: removeTokenFromList(filters.includeFiles, mask),
          };
    onChangeFilters(next);
    setDraftExpr(composeMaskExprFromStructured(next));
  };

  const clearAll = () => {
    onChangeFilters({
      includeFiles: '',
      excludeFiles: '',
      includeFolders: '',
      excludeFolders: '',
    });
    setDraftExpr('');
  };

  return (
    <div ref={containerRef} className="relative flex items-center gap-1">
      {/* Compact Inline Mask Combobox */}
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          value={isInputFocused ? draftExpr : maskExpr}
          onFocus={() => {
            setDraftExpr(maskExpr);
            setIsInputFocused(true);
          }}
          onBlur={() => {
            setIsInputFocused(false);
            setDraftExpr(maskExpr);
          }}
          onChange={(e) => {
            setDraftExpr(e.target.value);
            onChangeFilters(parseMaskExprToStructured(e.target.value));
          }}
          placeholder="*.rs; -*.bin"
          aria-label="File extension and name mask filter"
          title="File & folder mask (Ctrl+F). Example: *.rs; *.toml; -*.bin; -assets/"
          className={`h-7 w-36 rounded-l border bg-white py-0.5 pr-5 pl-2 font-mono text-[11px] focus:border-blue-500 focus:outline-none sm:w-44 dark:bg-slate-950 ${
            suppressed && isFiltered
              ? 'border-amber-400 text-slate-400 line-through dark:border-amber-600'
              : isFiltered
                ? 'border-blue-500 text-slate-900 dark:border-blue-500 dark:text-slate-100'
                : 'border-slate-300 text-slate-800 placeholder:text-slate-400 dark:border-slate-700 dark:text-slate-100'
          }`}
        />
        {(isFiltered || draftExpr.trim().length > 0) && (
          <button
            type="button"
            onClick={clearAll}
            title="Clear mask"
            aria-label="Clear filter mask"
            className="absolute right-6 rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="h-3 w-3" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setPopoverOpen((v) => !v)}
          aria-expanded={popoverOpen}
          title="Quick file extensions & saved filter presets"
          aria-label="Toggle quick extensions and presets menu"
          className="flex h-7 items-center justify-center rounded-r border border-l-0 border-slate-300 bg-slate-100 px-1.5 text-slate-600 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
        >
          <ChevronDown className="h-3 w-3" />
        </button>
      </div>

      {/* Suppress Filters (Beyond Compare temporary bypass) */}
      {isFiltered && onToggleSuppressed && (
        <button
          type="button"
          onClick={onToggleSuppressed}
          title={
            suppressed
              ? 'Filters suppressed — click to re-enable active masks'
              : 'Temporarily suppress filters to inspect hidden files'
          }
          className={`flex h-7 items-center justify-center rounded border px-1.5 text-[11px] transition-colors ${
            suppressed
              ? 'border-amber-500 bg-amber-50 text-amber-800 dark:border-amber-500/70 dark:bg-amber-950/60 dark:text-amber-300'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <FilterX className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Open Beyond Compare-style 2x2 Name Filters Popup */}
      <button
        type="button"
        onClick={onOpenFilterDialog}
        title="Name Filters — Include / Exclude files & folders popup"
        className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
          isFiltered && !suppressed
            ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
        }`}
      >
        <Filter className="h-3.5 w-3.5" />
        <span className="hidden xl:inline">Filters</span>
        {ruleCount > 0 && <span className="font-mono text-[10px] tabular-nums">({ruleCount})</span>}
      </button>

      {/* Compact Floating Popover: Quick Extensions + Presets */}
      {popoverOpen && (
        <div className="absolute top-full right-0 z-30 mt-1 w-80 rounded-lg border border-slate-200 bg-white p-3 shadow-lg dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2 pb-2">
            <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Quick Extension Masks
            </span>
            <div className="flex items-center rounded border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setClickMode('show')}
                className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                  clickMode === 'show'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Eye className="h-2.5 w-2.5" />
                Show
              </button>
              <button
                type="button"
                onClick={() => setClickMode('hide')}
                className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                  clickMode === 'hide'
                    ? 'bg-red-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <EyeOff className="h-2.5 w-2.5" />
                Hide
              </button>
            </div>
          </div>

          {extensions.length > 0 ? (
            <div className="flex flex-wrap gap-1 pb-2.5">
              {extensions.map((item) => {
                const lower = item.mask.toLowerCase();
                const isInc = incFileSet.has(lower);
                const isExc = excFileSet.has(lower);
                return (
                  <button
                    key={item.mask}
                    type="button"
                    onClick={() => handleToggleExt(item.mask)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      handleToggleExt(item.mask, isExc ? 'show' : 'hide');
                    }}
                    className={`flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                      isInc
                        ? 'border-blue-600 bg-blue-50 font-semibold text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                        : isExc
                          ? 'border-red-500/70 bg-red-50 text-red-700 line-through dark:border-red-500/70 dark:bg-red-950/50 dark:text-red-300'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    <span>
                      {isInc ? '+' : isExc ? '−' : ''}
                      {item.mask}
                    </span>
                    <span className="text-[10px] opacity-60">{item.count}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="pb-2 text-[11px] text-slate-400">No file extensions detected.</p>
          )}

          <div className="border-t border-slate-200 pt-2 dark:border-slate-800">
            <div className="mb-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Filter Presets
            </div>
            <div className="max-h-40 space-y-0.5 overflow-auto">
              {presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onChangeFilters(preset.filters);
                    setDraftExpr(composeMaskExprFromStructured(preset.filters));
                    setPopoverOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <span className="truncate">{preset.label}</span>
                  {preset.custom && (
                    <span className="ml-2 shrink-0 text-[10px] text-blue-600 dark:text-blue-400">
                      Saved
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between border-t border-slate-200 pt-2 text-[11px] dark:border-slate-800">
            <span className="text-slate-500 tabular-nums dark:text-slate-400">
              {matchedFiles} / {totalFiles} files
            </span>
            <div className="flex items-center gap-1.5">
              {isFiltered && (
                <button
                  type="button"
                  onClick={clearAll}
                  className="rounded px-2 py-0.5 text-slate-600 hover:bg-slate-100 hover:text-red-600 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  onOpenFilterDialog();
                }}
                className="flex items-center gap-1 rounded bg-slate-900 px-2 py-1 font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
              >
                <SlidersHorizontal className="h-3 w-3" />
                Name Filters...
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
