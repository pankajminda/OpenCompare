import React, { useEffect, useMemo, useState } from 'react';
import {
  FileMinus2,
  FilePlus2,
  FolderMinus,
  FolderPlus,
  Plus,
  X,
} from 'lucide-react';
import { CompareCriteria, ImportanceRules } from '../engine/types';
import {
  ExtensionStat,
  multilineToSemicolon,
  splitMaskTokens,
  tokensToMultiline,
} from '../engine/folderDiff';
import {
  FilterPresetItem,
  NameFiltersState,
  loadFilterPresets,
  saveCustomFilterPreset,
} from './FolderFilterBar';

export type SessionSettingsTab = 'comparison' | 'name-filters' | 'importance';

interface RulesModalProps {
  open: boolean;
  sessionTitle?: string;
  initialTab?: SessionSettingsTab;
  criteria: CompareCriteria;
  importance: ImportanceRules;
  nameFilters?: NameFiltersState;
  extensions?: ExtensionStat[];
  folderNames?: string[];
  onChangeCriteria: (next: CompareCriteria) => void;
  onChangeImportance: (next: ImportanceRules) => void;
  onChangeNameFilters?: (next: NameFiltersState) => void;
  onSaveAsDefaults?: (payload: {
    criteria: CompareCriteria;
    importance: ImportanceRules;
    nameFilters?: NameFiltersState;
  }) => void;
  onClose: () => void;
}

export const RulesModal: React.FC<RulesModalProps> = ({
  open,
  sessionTitle = 'Folder Compare',
  initialTab = 'comparison',
  criteria,
  importance,
  nameFilters,
  extensions = [],
  folderNames = [],
  onChangeCriteria,
  onChangeImportance,
  onChangeNameFilters,
  onSaveAsDefaults,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SessionSettingsTab>(initialTab);
  const [draftCriteria, setDraftCriteria] = useState<CompareCriteria>(criteria);
  const [draftImportance, setDraftImportance] = useState<ImportanceRules>(importance);
  const [incFilesText, setIncFilesText] = useState('*.*');
  const [excFilesText, setExcFilesText] = useState('');
  const [incFoldersText, setIncFoldersText] = useState('*');
  const [excFoldersText, setExcFoldersText] = useState('');
  const [applyScope, setApplyScope] = useState<'view' | 'defaults'>('view');
  const [presets, setPresets] = useState<FilterPresetItem[]>(() => loadFilterPresets());
  const [addingPreset, setAddingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setDraftCriteria(criteria);
    setDraftImportance(importance);
    setIncFilesText(
      nameFilters?.includeFiles?.trim() ? tokensToMultiline(nameFilters.includeFiles) : '*.*'
    );
    setExcFilesText(
      nameFilters?.excludeFiles?.trim() ? tokensToMultiline(nameFilters.excludeFiles) : ''
    );
    setIncFoldersText(
      nameFilters?.includeFolders?.trim() ? tokensToMultiline(nameFilters.includeFolders) : '*'
    );
    setExcFoldersText(
      nameFilters?.excludeFolders?.trim() ? tokensToMultiline(nameFilters.excludeFolders) : ''
    );
    setApplyScope('view');
    setAddingPreset(false);
    setNewPresetName('');
    setPresets(loadFilterPresets());
  }, [open, initialTab, criteria, importance, nameFilters]);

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

  const normalizedDraftNameFilters = useMemo<NameFiltersState>(() => {
    const cleanIncFiles = splitMaskTokens(incFilesText)
      .filter((t) => t !== '*' && t !== '*.*')
      .join('; ');
    const cleanExcFiles = multilineToSemicolon(excFilesText);
    const cleanIncFolders = splitMaskTokens(incFoldersText)
      .filter((t) => t !== '*')
      .join('; ');
    const cleanExcFolders = multilineToSemicolon(excFoldersText);
    return {
      includeFiles: cleanIncFiles,
      excludeFiles: cleanExcFiles,
      includeFolders: cleanIncFolders,
      excludeFolders: cleanExcFolders,
    };
  }, [incFilesText, excFilesText, incFoldersText, excFoldersText]);

  if (!open) return null;

  const appendMaskToBox = (
    setter: React.Dispatch<React.SetStateAction<string>>,
    token: string,
    stripMatchAll: boolean
  ) => {
    setter((prev) => {
      const current = splitMaskTokens(prev).filter((t) =>
        stripMatchAll ? t !== '*' && t !== '*.*' : true
      );
      const exists = current.some((t) => t.toLowerCase() === token.toLowerCase());
      const next = exists
        ? current.filter((t) => t.toLowerCase() !== token.toLowerCase())
        : [...current, token];
      if (next.length === 0 && stripMatchAll) {
        return token.includes('.') ? '*.*' : '*';
      }
      return next.join('\n');
    });
  };

  const handleClearFilters = () => {
    setIncFilesText('*.*');
    setExcFilesText('');
    setIncFoldersText('*');
    setExcFoldersText('');
  };

  const handleApplyPreset = (presetId: string) => {
    const found = presets.find((p) => p.id === presetId);
    if (!found) return;
    setIncFilesText(
      found.filters.includeFiles.trim() ? tokensToMultiline(found.filters.includeFiles) : '*.*'
    );
    setExcFilesText(
      found.filters.excludeFiles.trim() ? tokensToMultiline(found.filters.excludeFiles) : ''
    );
    setIncFoldersText(
      found.filters.includeFolders.trim() ? tokensToMultiline(found.filters.includeFolders) : '*'
    );
    setExcFoldersText(
      found.filters.excludeFolders.trim() ? tokensToMultiline(found.filters.excludeFolders) : ''
    );
  };

  const handleSavePreset = () => {
    const label = newPresetName.trim();
    if (!label) return;
    const updated = saveCustomFilterPreset(label, normalizedDraftNameFilters);
    setPresets(updated);
    setAddingPreset(false);
    setNewPresetName('');
  };

  const handleOk = () => {
    onChangeCriteria(draftCriteria);
    onChangeImportance(draftImportance);
    if (onChangeNameFilters) {
      onChangeNameFilters(normalizedDraftNameFilters);
    }
    if (applyScope === 'defaults' && onSaveAsDefaults) {
      onSaveAsDefaults({
        criteria: draftCriteria,
        importance: draftImportance,
        nameFilters: onChangeNameFilters ? normalizedDraftNameFilters : undefined,
      });
    }
    onClose();
  };

  const showNameFiltersTab = Boolean(onChangeNameFilters);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Session Settings - ${sessionTitle}`}
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Dialog Title Bar */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Session Settings — {sessionTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Close session settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Beyond Compare-style Tab Strip */}
        <div className="flex items-center gap-1 border-b border-slate-200 bg-slate-50 px-4 pt-2 dark:border-slate-800 dark:bg-slate-950/60">
          <button
            type="button"
            onClick={() => setActiveTab('comparison')}
            className={`rounded-t border-x border-t px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'comparison'
                ? 'border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-white'
                : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            Comparison
          </button>
          {showNameFiltersTab && (
            <button
              type="button"
              onClick={() => setActiveTab('name-filters')}
              className={`rounded-t border-x border-t px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'name-filters'
                  ? 'border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              Name Filters
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('importance')}
            className={`rounded-t border-x border-t px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'importance'
                ? 'border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-white'
                : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            Importance
          </button>
        </div>

        {/* Tab Content */}
        <div className="min-h-0 flex-1 overflow-auto p-4 text-xs">
          {activeTab === 'name-filters' && showNameFiltersTab && (
            <div className="space-y-3">
              {/* 2x2 Beyond Compare Name Filters Grid */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Include Files */}
                <div className="flex flex-col">
                  <label
                    htmlFor="nf-include-files"
                    className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <FilePlus2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Include files:
                  </label>
                  <textarea
                    id="nf-include-files"
                    rows={5}
                    value={incFilesText}
                    onChange={(e) => setIncFilesText(e.target.value)}
                    placeholder="*.*"
                    spellCheck={false}
                    className="w-full resize-none rounded border border-slate-300 bg-white p-2 font-mono text-xs leading-relaxed text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                {/* Exclude Files */}
                <div className="flex flex-col">
                  <label
                    htmlFor="nf-exclude-files"
                    className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <FileMinus2 className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                    Exclude files:
                  </label>
                  <textarea
                    id="nf-exclude-files"
                    rows={5}
                    value={excFilesText}
                    onChange={(e) => setExcFilesText(e.target.value)}
                    placeholder="*.pdb&#10;*.bin"
                    spellCheck={false}
                    className="w-full resize-none rounded border border-slate-300 bg-white p-2 font-mono text-xs leading-relaxed text-slate-900 focus:border-red-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                {/* Include Folders */}
                <div className="flex flex-col">
                  <label
                    htmlFor="nf-include-folders"
                    className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <FolderPlus className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Include folders:
                  </label>
                  <textarea
                    id="nf-include-folders"
                    rows={4}
                    value={incFoldersText}
                    onChange={(e) => setIncFoldersText(e.target.value)}
                    placeholder="*"
                    spellCheck={false}
                    className="w-full resize-none rounded border border-slate-300 bg-white p-2 font-mono text-xs leading-relaxed text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                {/* Exclude Folders */}
                <div className="flex flex-col">
                  <label
                    htmlFor="nf-exclude-folders"
                    className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <FolderMinus className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                    Exclude folders:
                  </label>
                  <textarea
                    id="nf-exclude-folders"
                    rows={4}
                    value={excFoldersText}
                    onChange={(e) => setExcFoldersText(e.target.value)}
                    placeholder="target&#10;node_modules"
                    spellCheck={false}
                    className="w-full resize-none rounded border border-slate-300 bg-white p-2 font-mono text-xs leading-relaxed text-slate-900 focus:border-red-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Quick Workspace Extensions & Folders Helpers */}
              {(extensions.length > 0 || folderNames.length > 0) && (
                <div className="rounded border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950/50">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Quick add from current folders
                    </span>
                    <span>Click to Include · Right-click to Exclude</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {extensions.map((ext) => (
                      <button
                        key={ext.mask}
                        type="button"
                        onClick={() => appendMaskToBox(setIncFilesText, ext.mask, true)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          appendMaskToBox(setExcFilesText, ext.mask, false);
                        }}
                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-700 hover:border-blue-400 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-500 dark:hover:text-blue-300 tabular-nums"
                      >
                        {ext.mask} <span className="opacity-60">{ext.count}</span>
                      </button>
                    ))}
                    {folderNames.map((folder) => (
                      <button
                        key={`fld-${folder}`}
                        type="button"
                        onClick={() => appendMaskToBox(setIncFoldersText, folder, true)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          appendMaskToBox(setExcFoldersText, folder, false);
                        }}
                        className="rounded border border-amber-200/80 bg-amber-50/70 px-1.5 py-0.5 font-mono text-[11px] text-amber-800 hover:border-amber-400 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300"
                      >
                        {folder}/
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Bottom Actions Row: Clear, Add To Presets..., Load Preset */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Clear
                  </button>

                  {addingPreset ? (
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={newPresetName}
                        onChange={(e) => setNewPresetName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSavePreset();
                          }
                        }}
                        placeholder="Preset name..."
                        autoFocus
                        className="w-36 rounded border border-blue-500 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={handleSavePreset}
                        className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddingPreset(false)}
                        className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAddingPreset(true)}
                      className="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <Plus className="h-3 w-3" />
                      Add To Presets...
                    </button>
                  )}
                </div>

                <select
                  aria-label="Load filter preset"
                  value=""
                  onChange={(e) => handleApplyPreset(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <option value="" disabled>
                    Load Preset...
                  </option>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {activeTab === 'comparison' && (
            <div className="space-y-5">
              {/* Quick Tests */}
              <section className="space-y-2.5">
                <h3 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Quick Metadata Tests
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={draftCriteria.compareSize}
                      onChange={(e) =>
                        setDraftCriteria({ ...draftCriteria, compareSize: e.target.checked })
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    Compare file size
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={draftCriteria.compareTimestamp}
                      onChange={(e) =>
                        setDraftCriteria({ ...draftCriteria, compareTimestamp: e.target.checked })
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    Compare timestamps
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={draftCriteria.ignoreDst}
                      onChange={(e) =>
                        setDraftCriteria({ ...draftCriteria, ignoreDst: e.target.checked })
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    Ignore 1-hour DST offset
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={draftCriteria.compareFilenameCase}
                      onChange={(e) =>
                        setDraftCriteria({
                          ...draftCriteria,
                          compareFilenameCase: e.target.checked,
                        })
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    Compare filename case
                  </label>
                </div>
                <div className="flex items-center gap-2.5 pt-1">
                  <label
                    htmlFor="tolerance-sec"
                    className="text-xs text-slate-600 dark:text-slate-400"
                  >
                    Timestamp tolerance (seconds):
                  </label>
                  <input
                    id="tolerance-sec"
                    type="number"
                    min={0}
                    max={3600}
                    value={draftCriteria.timestampToleranceSec}
                    onChange={(e) =>
                      setDraftCriteria({
                        ...draftCriteria,
                        timestampToleranceSec: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </section>

              <hr className="border-slate-200 dark:border-slate-800" />

              {/* Content Comparison */}
              <section className="space-y-2.5">
                <h3 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Compare Contents
                </h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(
                    [
                      { id: 'none', label: 'Metadata Only' },
                      { id: 'crc', label: 'CRC32 Check' },
                      { id: 'binary', label: 'Binary Byte' },
                      { id: 'rules', label: 'Rules-Based' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraftCriteria({ ...draftCriteria, contentMode: opt.id })}
                      className={`rounded border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        draftCriteria.contentMode === opt.id
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </section>
            </div>
          )}

          {activeTab === 'importance' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Choose which text changes are classified as unimportant during Rules-Based comparison. YAML and Python leading indentation is automatically preserved.
              </p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={draftImportance.ignoreWhitespace}
                    onChange={(e) =>
                      setDraftImportance({
                        ...draftImportance,
                        ignoreWhitespace: e.target.checked,
                      })
                    }
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  Ignore whitespace changes
                </label>
                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={draftImportance.ignoreComments}
                    onChange={(e) =>
                      setDraftImportance({
                        ...draftImportance,
                        ignoreComments: e.target.checked,
                      })
                    }
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  Ignore language-aware comments
                </label>
                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={draftImportance.ignoreCase}
                    onChange={(e) =>
                      setDraftImportance({
                        ...draftImportance,
                        ignoreCase: e.target.checked,
                      })
                    }
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  Ignore character case
                </label>
                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={draftImportance.ignoreLineEndings}
                    onChange={(e) =>
                      setDraftImportance({
                        ...draftImportance,
                        ignoreLineEndings: e.target.checked,
                      })
                    }
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  Ignore line endings (CRLF / LF)
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Beyond Compare-style Dialog Footer: Scope selector + OK / Cancel */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
          <select
            aria-label="Apply settings scope"
            value={applyScope}
            onChange={(e) => setApplyScope(e.target.value as 'view' | 'defaults')}
            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <option value="view">Use for this view only</option>
            <option value="defaults">Also update session defaults</option>
          </select>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleOk}
              className="min-w-[76px] rounded bg-blue-600 px-4 py-1 text-xs font-semibold text-white hover:bg-blue-700"
            >
              OK
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-w-[76px] rounded border border-slate-300 bg-white px-4 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
