import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  GitBranch,
  Loader2,
  RefreshCw,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  GitConfigStatus,
  configureNativeGitTools,
  getNativeGitConfigStatus,
  isTauriDesktop,
  removeNativeGitTools,
} from '../engine/tauriAdapter';

interface GitSetupModalProps {
  open: boolean;
  onClose: () => void;
}

const DEFAULT_WIN_PATH = 'C:/Program Files/OpenCompare/OpenCompare.exe';
const DEFAULT_MAC_PATH = '/Applications/OpenCompare.app/Contents/MacOS/OpenCompare';
const DEFAULT_LINUX_PATH = '/usr/bin/opencompare';

export const GitSetupModal: React.FC<GitSetupModalProps> = ({ open, onClose }) => {
  const isDesktop = isTauriDesktop();
  const [exePath, setExePath] = useState(DEFAULT_WIN_PATH);
  const [setDefaultDiff, setSetDefaultDiff] = useState(true);
  const [setDefaultMerge, setSetDefaultMerge] = useState(true);
  const [activeSnippetTab, setActiveSnippetTab] = useState<'commands' | 'gitconfig'>('commands');
  const [status, setStatus] = useState<GitConfigStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    if (!isDesktop) return;
    setLoading(true);
    try {
      const res = await getNativeGitConfigStatus();
      setStatus(res);
      if (res.exe_path) {
        setExePath(res.exe_path.replace(/\\/g, '/'));
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to inspect Git configuration',
      });
    } finally {
      setLoading(false);
    }
  }, [isDesktop]);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    void refreshStatus();
  }, [open, refreshStatus]);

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

  const normalizedExe = useMemo(
    () => (exePath.trim() || DEFAULT_WIN_PATH).replace(/\\/g, '/'),
    [exePath]
  );

  const cliCommands = useMemo(() => {
    const lines = [
      `git config --global difftool.opencompare.cmd '"${normalizedExe}" "$LOCAL" "$REMOTE"'`,
      `git config --global difftool.prompt false`,
      `git config --global mergetool.opencompare.cmd '"${normalizedExe}" "$LOCAL" "$REMOTE" "$BASE" "$MERGED"'`,
      `git config --global mergetool.opencompare.trustExitCode true`,
      `git config --global mergetool.prompt false`,
    ];
    if (setDefaultDiff) {
      lines.unshift(`git config --global diff.tool opencompare`);
    }
    if (setDefaultMerge) {
      lines.splice(setDefaultDiff ? 1 : 0, 0, `git config --global merge.tool opencompare`);
    }
    return lines.join('\n');
  }, [normalizedExe, setDefaultDiff, setDefaultMerge]);

  const gitconfigSnippet = useMemo(() => {
    const blocks: string[] = [];
    if (setDefaultDiff) {
      blocks.push(`[diff]\n\ttool = opencompare`);
    }
    blocks.push(
      `[difftool]\n\tprompt = false\n[difftool "opencompare"]\n\tcmd = "${normalizedExe}" "$LOCAL" "$REMOTE"`
    );
    if (setDefaultMerge) {
      blocks.push(`[merge]\n\ttool = opencompare`);
    }
    blocks.push(
      `[mergetool]\n\tprompt = false\n[mergetool "opencompare"]\n\tcmd = "${normalizedExe}" "$LOCAL" "$REMOTE" "$BASE" "$MERGED"\n\ttrustExitCode = true`
    );
    return blocks.join('\n\n');
  }, [normalizedExe, setDefaultDiff, setDefaultMerge]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setFeedback({ kind: 'error', text: 'Clipboard copy was blocked by the browser.' });
    }
  };

  const handleApplyNative = async () => {
    if (!isDesktop) {
      await handleCopy('apply-copy', cliCommands);
      setFeedback({
        kind: 'success',
        text: 'Commands copied! Run them in PowerShell, Git Bash, or Terminal, or click Apply inside the Windows desktop app.',
      });
      return;
    }
    setApplying(true);
    setFeedback(null);
    try {
      const updated = await configureNativeGitTools(normalizedExe, setDefaultDiff, setDefaultMerge);
      setStatus(updated);
      setFeedback({
        kind: 'success',
        text: 'Global Git difftool & mergetool configured for OpenCompare.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update global Git config.',
      });
    } finally {
      setApplying(false);
    }
  };

  const handleRemoveNative = async () => {
    if (!isDesktop) return;
    setApplying(true);
    setFeedback(null);
    try {
      const updated = await removeNativeGitTools();
      setStatus(updated);
      setFeedback({
        kind: 'success',
        text: 'Removed OpenCompare entries from global Git configuration.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to remove Git config entries.',
      });
    } finally {
      setApplying(false);
    }
  };

  if (!open) return null;

  const isRegistered = Boolean(status?.difftool_cmd || status?.mergetool_cmd);
  const isDefaultDiff = status?.diff_tool === 'opencompare';
  const isDefaultMerge = status?.merge_tool === 'opencompare';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="git-setup-title"
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <GitBranch className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="git-setup-title"
                className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Git Difftool &amp; Mergetool Setup
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Launch OpenCompare directly from <code className="font-mono">git difftool</code>,{' '}
                <code className="font-mono">git difftool --dir-diff</code>, and{' '}
                <code className="font-mono">git mergetool</code>.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Git setup modal"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {/* Desktop Git Status Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                {isDesktop ? (
                  loading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
                      <span>Checking local Git installation…</span>
                    </>
                  ) : status?.git_available ? (
                    <>
                      <span
                        className={`h-2 w-2 rounded-full ${
                          isDefaultDiff && isDefaultMerge
                            ? 'bg-emerald-500'
                            : isRegistered
                              ? 'bg-blue-500'
                              : 'bg-slate-400'
                        }`}
                      />
                      <span>
                        {isDefaultDiff && isDefaultMerge
                          ? 'Configured as default Git difftool & mergetool'
                          : isRegistered
                            ? 'Registered in ~/.gitconfig'
                            : 'Not yet configured in ~/.gitconfig'}
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="h-3.5 w-3.5 text-amber-500" />
                      <span>Git CLI was not found on PATH</span>
                    </>
                  )
                ) : (
                  <>
                    <Terminal className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Web Preview Mode — copy commands below or apply in Desktop app</span>
                  </>
                )}
              </div>
              {status?.git_version && (
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {status.git_version}
                  {status.diff_tool ? ` · diff.tool=${status.diff_tool}` : ''}
                  {status.merge_tool ? ` · merge.tool=${status.merge_tool}` : ''}
                </div>
              )}
            </div>
            {isDesktop && (
              <button
                type="button"
                onClick={() => void refreshStatus()}
                disabled={loading}
                className="flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
          </div>

          {/* Executable Path & Options */}
          <div className="space-y-2.5">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  htmlFor="git-exe-path"
                  className="font-medium text-slate-700 dark:text-slate-300"
                >
                  OpenCompare Executable Path
                </label>
                <div className="flex items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setExePath(DEFAULT_WIN_PATH)}
                    className="rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  >
                    Windows
                  </button>
                  <button
                    type="button"
                    onClick={() => setExePath(DEFAULT_MAC_PATH)}
                    className="rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  >
                    macOS
                  </button>
                  <button
                    type="button"
                    onClick={() => setExePath(DEFAULT_LINUX_PATH)}
                    className="rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  >
                    Linux
                  </button>
                </div>
              </div>
              <input
                id="git-exe-path"
                type="text"
                value={exePath}
                onChange={(e) => setExePath(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-0.5">
              <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={setDefaultDiff}
                  onChange={(e) => setSetDefaultDiff(e.target.checked)}
                  className="h-3.5 w-3.5 accent-blue-600"
                />
                <span>
                  Set as default <code className="font-mono">diff.tool</code>
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={setDefaultMerge}
                  onChange={(e) => setSetDefaultMerge(e.target.checked)}
                  className="h-3.5 w-3.5 accent-blue-600"
                />
                <span>
                  Set as default <code className="font-mono">merge.tool</code>
                </span>
              </label>
            </div>
          </div>

          {/* Feedback Message */}
          {feedback && (
            <div
              className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${
                feedback.kind === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
              }`}
            >
              {feedback.kind === 'success' ? (
                <Check className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Copyable CLI Commands / .gitconfig Preview */}
          <div className="overflow-hidden rounded-md border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveSnippetTab('commands')}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                    activeSnippetTab === 'commands'
                      ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200 dark:bg-slate-800 dark:text-white dark:ring-slate-700'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Terminal Commands
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSnippetTab('gitconfig')}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                    activeSnippetTab === 'gitconfig'
                      ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200 dark:bg-slate-800 dark:text-white dark:ring-slate-700'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  ~/.gitconfig Snippet
                </button>
              </div>
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    activeSnippetTab,
                    activeSnippetTab === 'commands' ? cliCommands : gitconfigSnippet
                  )
                }
                className="flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {copiedKey === activeSnippetTab ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto bg-slate-900 p-3 font-mono text-[11px] leading-5 text-slate-100">
              {activeSnippetTab === 'commands' ? cliCommands : gitconfigSnippet}
            </pre>
          </div>

          {/* Quick CLI Usage Reference */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[
              { cmd: 'git difftool', desc: 'Diff changed files in Text Compare' },
              { cmd: 'git difftool --dir-diff', desc: 'Compare entire commit tree in Folder Compare' },
              { cmd: 'git mergetool', desc: 'Resolve conflicts in 3-Way Merge' },
            ].map((item) => (
              <div
                key={item.cmd}
                className="rounded border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950"
              >
                <div className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                  {item.cmd}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {item.desc}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950">
          <div>
            {isDesktop && isRegistered && (
              <button
                type="button"
                onClick={() => void handleRemoveNative()}
                disabled={applying}
                className="flex items-center gap-1.5 rounded border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Unregister
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => void handleApplyNative()}
              disabled={applying || (isDesktop && status !== null && !status.git_available)}
              className="flex items-center gap-1.5 rounded bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {applying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : isDesktop ? (
                <GitBranch className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {isDesktop ? 'Configure Git in One Click' : 'Copy Setup Commands'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
