import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  CheckCircle2,
  Folder,
  FolderSync,
  FolderUp,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  CompareCriteria,
  ComparedRow,
  FolderSessionFilters,
  ImportanceRules,
  SyncAction,
  SyncPreset,
  VfsFile,
  VfsRoot,
} from '../engine/types';
import {
  collectWorkspaceExtensions,
  collectWorkspaceFolderNames,
  compareFolders,
  composeMaskExprFromStructured,
  computeFolderStats,
  countAllUniqueFiles,
  planSyncActions,
} from '../engine/folderDiff';
import {
  buildVfsFromFileList,
  cloneVfsRoot,
  deleteNodeAtPath,
  findNodeAtPath,
  formatBytes,
  formatTimestamp,
  insertNodeAtPath,
} from '../engine/vfs';
import { createSampleFolderPair } from '../engine/sampleData';
import { RulesModal, SessionSettingsTab } from './RulesModal';
import { CompactMaskControl, NameFiltersState, extractNameFilters } from './FolderFilterBar';
import { SaveSessionModal, SaveSessionPayload } from './SaveSessionModal';

interface FolderSyncViewProps {
  sessionName?: string;
  savedSessionId?: string;
  initialFilters?: FolderSessionFilters;
  onOpenFilePair: (left: VfsFile | undefined, right: VfsFile | undefined, relativePath: string) => void;
  onSaveSession?: (payload: SaveSessionPayload) => void;
}

const SYNC_PRESETS: Array<{ id: SyncPreset; label: string; desc: string }> = [
  { id: 'update-right', label: 'Update Right', desc: 'Copy newer & orphan files from Left → Right' },
  { id: 'update-left', label: 'Update Left', desc: 'Copy newer & orphan files from Right → Left' },
  { id: 'update-both', label: 'Update Both', desc: 'Two-way sync copying newer & orphan items both ways' },
  { id: 'mirror-right', label: 'Mirror to Right', desc: 'Make Right an exact clone of Left (deletes right orphans)' },
  { id: 'mirror-left', label: 'Mirror to Left', desc: 'Make Left an exact clone of Right (deletes left orphans)' },
];

export const FolderSyncView: React.FC<FolderSyncViewProps> = ({
  sessionName,
  savedSessionId,
  initialFilters,
  onOpenFilePair,
  onSaveSession,
}) => {
  const initialPair = useMemo(() => createSampleFolderPair(), []);
  const [leftVfs, setLeftVfs] = useState<VfsRoot>(initialPair.left);
  const [rightVfs, setRightVfs] = useState<VfsRoot>(initialPair.right);
  const [undoStack, setUndoStack] = useState<Array<{ left: VfsRoot; right: VfsRoot }>>([]);
  const [preset, setPreset] = useState<SyncPreset>(initialFilters?.syncPreset ?? 'mirror-right');
  const [nameFilters, setNameFilters] = useState<NameFiltersState>(() =>
    extractNameFilters(initialFilters)
  );
  const [filtersSuppressed, setFiltersSuppressed] = useState(false);
  const [disabledActions, setDisabledActions] = useState<Set<string>>(new Set());
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesInitialTab, setRulesInitialTab] = useState<SessionSettingsTab>('comparison');
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [lastSummary, setLastSummary] = useState<string | null>(null);
  const [criteria, setCriteria] = useState<CompareCriteria>(
    initialFilters?.criteria ?? {
      compareSize: true,
      compareTimestamp: true,
      timestampToleranceSec: 2,
      ignoreDst: true,
      compareFilenameCase: false,
      contentMode: 'crc',
    }
  );
  const [importance, setImportance] = useState<ImportanceRules>(
    initialFilters?.importance ?? {
      ignoreWhitespace: true,
      ignoreCase: false,
      ignoreLineEndings: true,
      ignoreComments: false,
    }
  );

  const leftDirInputRef = useRef<HTMLInputElement>(null);
  const rightDirInputRef = useRef<HTMLInputElement>(null);

  const filterExpr = useMemo(
    () => (filtersSuppressed ? '' : composeMaskExprFromStructured(nameFilters)),
    [nameFilters, filtersSuppressed]
  );

  const workspaceExtensions = useMemo(
    () => collectWorkspaceExtensions(leftVfs.root, rightVfs.root),
    [leftVfs.root, rightVfs.root]
  );

  const workspaceFolders = useMemo(
    () => collectWorkspaceFolderNames(leftVfs.root, rightVfs.root),
    [leftVfs.root, rightVfs.root]
  );

  const totalUnfilteredFiles = useMemo(
    () => countAllUniqueFiles(leftVfs.root, rightVfs.root),
    [leftVfs.root, rightVfs.root]
  );

  const comparedRows = useMemo(
    () => compareFolders(leftVfs.root, rightVfs.root, criteria, importance, filterExpr, false),
    [leftVfs, rightVfs, criteria, importance, filterExpr]
  );

  const syncStats = useMemo(() => computeFolderStats(comparedRows), [comparedRows]);

  const plannedActions = useMemo(() => {
    const raw = planSyncActions(comparedRows, preset);
    return raw.map((a) => ({
      ...a,
      enabled: a.action === 'conflict' ? false : !disabledActions.has(a.id),
    }));
  }, [comparedRows, preset, disabledActions]);

  const actionByPath = useMemo(() => {
    const map = new Map<string, SyncAction>();
    plannedActions.forEach((a) => map.set(a.relativePath, a));
    return map;
  }, [plannedActions]);

  const flatRows = useMemo(() => {
    const out: ComparedRow[] = [];
    const walk = (rows: ComparedRow[]) => {
      for (const r of rows) {
        out.push(r);
        if (r.kind === 'folder') walk(r.children);
      }
    };
    walk(comparedRows);
    return out;
  }, [comparedRows]);

  const activeActions = plannedActions.filter((a) => a.enabled);
  const copyCount = activeActions.filter(
    (a) =>
      a.action === 'copy-right' ||
      a.action === 'copy-left' ||
      a.action === 'overwrite-right' ||
      a.action === 'overwrite-left'
  ).length;
  const deleteCount = activeActions.filter(
    (a) => a.action === 'delete-left' || a.action === 'delete-right'
  ).length;
  const conflictCount = plannedActions.filter((a) => a.action === 'conflict').length;
  const totalBytes = activeActions.reduce((acc, a) => acc + a.size, 0);

  const toggleAction = (id: string) => {
    setDisabledActions((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleLoadDirectory = async (
    side: 'left' | 'right',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const loaded = await buildVfsFromFileList(files);
    if (side === 'left') setLeftVfs(loaded);
    else setRightVfs(loaded);
    setDisabledActions(new Set());
    e.target.value = '';
  };

  const executeSync = () => {
    if (activeActions.length === 0) return;
    setUndoStack((prev) => [
      ...prev.slice(-9),
      { left: cloneVfsRoot(leftVfs), right: cloneVfsRoot(rightVfs) },
    ]);

    let nextLeftRoot = leftVfs.root;
    let nextRightRoot = rightVfs.root;

    for (const act of activeActions) {
      if (act.action === 'copy-right' || act.action === 'overwrite-right') {
        const src = findNodeAtPath(nextLeftRoot, act.relativePath);
        if (src) nextRightRoot = insertNodeAtPath(nextRightRoot, act.relativePath, src);
      } else if (act.action === 'copy-left' || act.action === 'overwrite-left') {
        const src = findNodeAtPath(nextRightRoot, act.relativePath);
        if (src) nextLeftRoot = insertNodeAtPath(nextLeftRoot, act.relativePath, src);
      } else if (act.action === 'delete-right') {
        nextRightRoot = deleteNodeAtPath(nextRightRoot, act.relativePath);
      } else if (act.action === 'delete-left') {
        nextLeftRoot = deleteNodeAtPath(nextLeftRoot, act.relativePath);
      }
    }

    setLeftVfs((prev) => ({ ...prev, root: nextLeftRoot }));
    setRightVfs((prev) => ({ ...prev, root: nextRightRoot }));
    setDisabledActions(new Set());
    setLastSummary(
      `Sync completed: ${copyCount} copied/updated, ${deleteCount} deleted (${formatBytes(totalBytes)}).`
    );
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setLeftVfs(prev.left);
    setRightVfs(prev.right);
    setUndoStack((s) => s.slice(0, -1));
    setLastSummary('Reverted last synchronization.');
  };

  const handleReset = () => {
    const fresh = createSampleFolderPair();
    setLeftVfs(fresh.left);
    setRightVfs(fresh.right);
    setUndoStack([]);
    setDisabledActions(new Set());
    setLastSummary(null);
  };

  const renderSyncIcon = (act?: SyncAction) => {
    if (!act) return <span className="font-mono text-xs text-slate-300 dark:text-slate-700">=</span>;
    if (!act.enabled && act.action !== 'conflict') {
      return <span className="font-mono text-xs text-slate-400">skip</span>;
    }
    switch (act.action) {
      case 'copy-right':
      case 'overwrite-right':
        return <ArrowRight className="mx-auto h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
      case 'copy-left':
      case 'overwrite-left':
        return <ArrowLeft className="mx-auto h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />;
      case 'delete-right':
      case 'delete-left':
        return <Trash2 className="mx-auto h-3.5 w-3.5 text-red-600 dark:text-red-400" />;
      case 'conflict':
        return <AlertTriangle className="mx-auto h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />;
    }
  };

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input
        ref={leftDirInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => handleLoadDirectory('left', e)}
      />
      <input
        ref={rightDirInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => handleLoadDirectory('right', e)}
      />

      {/* Compact Sync Controls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <FolderSync className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <select
              id="sync-preset"
              aria-label="Sync method"
              value={preset}
              onChange={(e) => {
                setPreset(e.target.value as SyncPreset);
                setDisabledActions(new Set());
              }}
              className="h-7 rounded border border-slate-300 bg-white py-0.5 pr-6 pl-7 text-xs font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {SYNC_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <span className="hidden text-[11px] text-slate-500 xl:inline dark:text-slate-400">
            {SYNC_PRESETS.find((p) => p.id === preset)?.desc}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <CompactMaskControl
            filters={nameFilters}
            onChangeFilters={setNameFilters}
            suppressed={filtersSuppressed}
            onToggleSuppressed={() => setFiltersSuppressed((v) => !v)}
            onOpenFilterDialog={() => {
              setRulesInitialTab('name-filters');
              setRulesOpen(true);
            }}
            extensions={workspaceExtensions}
            matchedFiles={syncStats.totalFiles}
            totalFiles={totalUnfilteredFiles}
          />
          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
          <button
            type="button"
            onClick={() => {
              setRulesInitialTab('comparison');
              setRulesOpen(true);
            }}
            title="Session Settings & Comparison Rules"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Rules</span>
          </button>
          {onSaveSession && (
            <button
              type="button"
              onClick={() => setSaveModalOpen(true)}
              title="Save sync session including file and folder include/exclude filters"
              className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Save</span>
            </button>
          )}
          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title="Undo last sync"
            className="flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Undo</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            title="Reset sample folders"
            aria-label="Reset sample folders"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={activeActions.length === 0}
            onClick={executeSync}
            className="flex h-7 items-center gap-1.5 rounded bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
          >
            <Play className="h-3 w-3 fill-current" />
            Sync Now ({activeActions.length})
          </button>
        </div>
      </div>

      {/* Slim Base Paths Bar */}
      <div className="grid grid-cols-2 gap-3 border-b border-slate-200 bg-white px-3 py-1 dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center gap-1.5">
          <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 dark:border-slate-800 dark:bg-slate-900">
            <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            <span className="truncate font-mono text-xs text-slate-800 dark:text-slate-200">
              {leftVfs.label}
            </span>
          </div>
          <button
            type="button"
            onClick={() => leftDirInputRef.current?.click()}
            title="Browse Left folder"
            aria-label="Browse Left folder"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <FolderUp className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 dark:border-slate-800 dark:bg-slate-900">
            <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            <span className="truncate font-mono text-xs text-slate-800 dark:text-slate-200">
              {rightVfs.label}
            </span>
          </div>
          <button
            type="button"
            onClick={() => rightDirInputRef.current?.click()}
            title="Browse Right folder"
            aria-label="Browse Right folder"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <FolderUp className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Upper Tree Preview */}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <tr>
              <th className="w-[33%] px-3 py-1.5">Left</th>
              <th className="w-[12%] px-2 py-1.5 text-right">Modified</th>
              <th className="w-[10%] border-x border-slate-200 px-2 py-1.5 text-center dark:border-slate-800">
                Action
              </th>
              <th className="w-[33%] px-3 py-1.5">Right</th>
              <th className="w-[12%] px-2 py-1.5 text-right">Modified</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {flatRows.map((row) => {
              const act = actionByPath.get(row.relativePath);
              const indent = row.depth * 16;
              return (
                <tr
                  key={row.id}
                  onDoubleClick={() => {
                    if (row.kind === 'file') {
                      onOpenFilePair(
                        row.left?.kind === 'file' ? row.left : undefined,
                        row.right?.kind === 'file' ? row.right : undefined,
                        row.relativePath
                      );
                    }
                  }}
                  className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/60"
                >
                  <td className="px-3 py-1.5">
                    {row.left ? (
                      <div
                        className={`flex items-center gap-1.5 ${
                          act?.action === 'delete-left'
                            ? 'text-red-600 line-through dark:text-red-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                        style={{ paddingLeft: `${indent}px` }}
                      >
                        {row.kind === 'folder' && <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />}
                        <span className="truncate">{row.left.name}</span>
                      </div>
                    ) : (
                      <span className="text-slate-300 dark:text-slate-700">—</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-[11px] text-slate-500 tabular-nums">
                    {row.left ? formatTimestamp(row.left.modified) : ''}
                  </td>
                  <td className="border-x border-slate-200 bg-slate-50/70 px-2 py-1.5 text-center dark:border-slate-800 dark:bg-slate-900/50">
                    {renderSyncIcon(act)}
                  </td>
                  <td className="px-3 py-1.5">
                    {row.right ? (
                      <div
                        className={`flex items-center gap-1.5 ${
                          act?.action === 'delete-right'
                            ? 'text-red-600 line-through dark:text-red-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                        style={{ paddingLeft: `${indent}px` }}
                      >
                        {row.kind === 'folder' && <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />}
                        <span className="truncate">{row.right.name}</span>
                      </div>
                    ) : (
                      <span className="text-slate-300 dark:text-slate-700">—</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-[11px] text-slate-500 tabular-nums">
                    {row.right ? formatTimestamp(row.right.modified) : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Bottom Dry-Run Action Preview Pane (Signature Beyond Compare Sync Panel) */}
      <div className="flex h-52 flex-col border-t-2 border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-1.5 text-xs dark:border-slate-800">
          <div className="flex items-center gap-3 font-medium text-slate-700 dark:text-slate-200">
            <span>Action Preview</span>
            <span className="font-normal text-slate-500 dark:text-slate-400 tabular-nums">
              {copyCount} copy/update · {deleteCount} delete · {conflictCount} conflicts ·{' '}
              {formatBytes(totalBytes)}
            </span>
          </div>
          {lastSummary && (
            <div className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {lastSummary}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-auto bg-white dark:bg-slate-950">
          {plannedActions.length === 0 ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Folders are synchronized for the selected sync method.
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {plannedActions.map((act) => (
                  <tr
                    key={act.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-900/60"
                  >
                    <td className="w-8 px-3 py-1.5">
                      <input
                        type="checkbox"
                        checked={act.enabled}
                        disabled={act.action === 'conflict'}
                        onChange={() => toggleAction(act.id)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                      />
                    </td>
                    <td className="w-32 px-2 py-1.5 font-mono text-[11px] font-semibold">
                      <span
                        className={
                          act.action.startsWith('delete')
                            ? 'text-red-600 dark:text-red-400'
                            : act.action === 'conflict'
                              ? 'text-amber-600 dark:text-amber-400'
                              : act.action.endsWith('right')
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-blue-600 dark:text-blue-400'
                        }
                      >
                        {act.action.toUpperCase()}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 font-mono text-slate-800 dark:text-slate-200">
                      {act.relativePath}
                    </td>
                    <td className="px-2 py-1.5 text-slate-500 dark:text-slate-400">
                      {act.reason}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono text-[11px] text-slate-500 tabular-nums">
                      {formatBytes(act.size)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <RulesModal
        open={rulesOpen}
        sessionTitle="Folder Sync"
        initialTab={rulesInitialTab}
        criteria={criteria}
        importance={importance}
        nameFilters={nameFilters}
        extensions={workspaceExtensions}
        folderNames={workspaceFolders}
        onChangeCriteria={setCriteria}
        onChangeImportance={setImportance}
        onChangeNameFilters={(next) => {
          setNameFilters(next);
          setFiltersSuppressed(false);
        }}
        onClose={() => setRulesOpen(false)}
      />

      {onSaveSession && (
        <SaveSessionModal
          open={saveModalOpen}
          sessionType="folder-sync"
          existingSessionId={savedSessionId}
          defaultName={
            sessionName && sessionName !== 'Folder Sync'
              ? sessionName
              : `${leftVfs.label.split(/[\\/]/).pop() || leftVfs.label} → ${rightVfs.label.split(/[\\/]/).pop() || rightVfs.label} (${preset})`
          }
          leftLabel={leftVfs.label}
          rightLabel={rightVfs.label}
          filters={{
            ...nameFilters,
            criteria,
            importance,
            syncPreset: preset,
          }}
          onSave={(payload) => {
            onSaveSession(payload);
            setLastSummary(`Saved sync session "${payload.name}" with active filters.`);
          }}
          onClose={() => setSaveModalOpen(false)}
        />
      )}
    </div>
  );
};
