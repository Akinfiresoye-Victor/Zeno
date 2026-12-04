import React, { useState } from 'react';
import { FolderOpen, FileCode2, FolderPlus, RefreshCw, ChevronRight, FileText } from 'lucide-react';
import { ZenoWorkspaceFileEntry, ZenoWorkspaceFolder } from '../../types';

interface IdeWelcomeViewProps {
  workspaceRoot: string;
  workspaceFolders: ZenoWorkspaceFolder[];
  workspaceFiles: ZenoWorkspaceFileEntry[];
  isLoadingFolders: boolean;
  onRefreshFolders: () => void;
  onOpenFolderDialog: () => void;
  onOpenFileDialog: () => void;
  onSelectFolder: (folderPath: string) => void;
  onSelectWorkspaceFile: (filePath: string, workspaceRoot: string) => void;
  onCreateNewProject: (folderName: string) => Promise<void>;
}

export const IdeWelcomeView: React.FC<IdeWelcomeViewProps> = ({
  workspaceRoot,
  workspaceFolders,
  workspaceFiles,
  isLoadingFolders,
  onRefreshFolders,
  onOpenFolderDialog,
  onOpenFileDialog,
  onSelectFolder,
  onSelectWorkspaceFile,
  onCreateNewProject,
}) => {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    setError('');
    try {
      await onCreateNewProject(trimmed);
      setNewName('');
      setCreating(false);
    } catch (err: any) {
      setError(err?.message || 'Could not create project folder.');
    }
  };

  return (
    <div className="flex h-full w-full flex-col items-center justify-center overflow-y-auto bg-[var(--bg)] px-6 py-8 text-[var(--text)]">
      <div className="w-full max-w-3xl space-y-6">
        {/* Header */}
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface-1)] px-3 py-1 text-[11px] font-medium uppercase tracking-wider text-[var(--text-2)]">
            <span className="h-1.5 w-1.5 rounded-full bg-ember-400" />
            Thistle Editor
          </div>
          <h2 className="font-display text-3xl font-semibold tracking-tight text-[var(--text)]">
            Start coding in Thistle IDE
          </h2>
          <p className="text-[13px] text-[var(--text-2)]">
            Default workspace: <span className="font-mono text-[12px] text-[var(--text)]">{workspaceRoot || 'ZenoWorkspace'}</span>
          </p>
        </div>

        {/* Primary Actions */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <button
            type="button"
            onClick={onOpenFolderDialog}
            className="group flex items-center gap-3 rounded-sheet border border-[var(--line)] bg-[var(--surface-1)] p-4 text-left transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--surface-2)]"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-[var(--line)] bg-[var(--surface-2)] text-ember-400">
              <FolderOpen size={18} />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-[var(--text)]">Open Folder</div>
              <div className="text-[11px] text-[var(--text-2)]">Browse any project</div>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenFileDialog}
            className="group flex items-center gap-3 rounded-sheet border border-[var(--line)] bg-[var(--surface-1)] p-4 text-left transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--surface-2)]"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-[var(--line)] bg-[var(--surface-2)] text-solar-400">
              <FileCode2 size={18} />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-[var(--text)]">Open File</div>
              <div className="text-[11px] text-[var(--text-2)]">Edit a single file</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="group flex items-center gap-3 rounded-sheet border border-[var(--line)] bg-[var(--surface-1)] p-4 text-left transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--surface-2)]"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-[var(--line)] bg-[var(--surface-2)] text-acid-400">
              <FolderPlus size={18} />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-[var(--text)]">New Project</div>
              <div className="text-[11px] text-[var(--text-2)]">Create in ZenoWorkspace</div>
            </div>
          </button>
        </div>

        {creating && (
          <form
            onSubmit={handleCreate}
            className="flex flex-wrap items-center gap-2 rounded-sheet border border-[var(--line-strong)] bg-[var(--surface-1)] p-3"
          >
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Project folder name (e.g. my_app)"
              autoFocus
              className="min-w-[220px] flex-1 rounded-control border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-[13px] text-[var(--text)] outline-none focus:border-ember-400"
            />
            <button
              type="submit"
              className="rounded-control bg-[var(--text)] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--bg)] transition-opacity hover:opacity-90"
            >
              Create &amp; Open
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                setError('');
              }}
              className="rounded-control border border-[var(--line)] px-3 py-1.5 text-[12px] text-[var(--text-2)] hover:text-[var(--text)]"
            >
              Cancel
            </button>
            {error && <p className="w-full text-[12px] text-flare-400">{error}</p>}
          </form>
        )}

        {/* ZenoWorkspace Folders & Files */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Folders */}
          <div className="rounded-sheet border border-[var(--line)] bg-[var(--surface-1)]">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
              <div>
                <h3 className="text-[13px] font-semibold text-[var(--text)]">ZenoWorkspace Folders</h3>
                <p className="text-[11px] text-[var(--text-2)]">Click a folder to open</p>
              </div>
              <button
                type="button"
                onClick={onRefreshFolders}
                disabled={isLoadingFolders}
                title="Refresh ZenoWorkspace"
                className="flex h-7 w-7 items-center justify-center rounded-control border border-[var(--line)] text-[var(--text-2)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40"
              >
                <RefreshCw size={13} className={isLoadingFolders ? 'animate-spin' : ''} />
              </button>
            </div>

            {workspaceFolders.length === 0 ? (
              <div className="px-4 py-6 text-center text-[12px] text-[var(--text-3)]">
                {isLoadingFolders ? 'Scanning...' : 'No folders in ZenoWorkspace yet.'}
              </div>
            ) : (
              <div className="max-h-56 divide-y divide-[var(--line)] overflow-y-auto">
                {workspaceFolders.map((folder) => (
                  <button
                    key={folder.path}
                    type="button"
                    onClick={() => onSelectFolder(folder.path)}
                    className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-[var(--surface-2)]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FolderOpen size={14} className="shrink-0 text-ember-400" />
                      <span className="truncate text-[13px] font-medium text-[var(--text)]">
                        {folder.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--text-2)]">
                      <span>{folder.item_count}</span>
                      <ChevronRight size={13} className="text-[var(--text-3)]" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Openable Files in ZenoWorkspace */}
          <div className="rounded-sheet border border-[var(--line)] bg-[var(--surface-1)]">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
              <div>
                <h3 className="text-[13px] font-semibold text-[var(--text)]">ZenoWorkspace Files</h3>
                <p className="text-[11px] text-[var(--text-2)]">Click a file to open in Editor</p>
              </div>
              <span className="text-[11px] text-[var(--text-3)]">{workspaceFiles.length}</span>
            </div>

            {workspaceFiles.length === 0 ? (
              <div className="px-4 py-6 text-center text-[12px] text-[var(--text-3)]">
                {isLoadingFolders ? 'Scanning...' : 'No loose files in ZenoWorkspace root.'}
              </div>
            ) : (
              <div className="max-h-56 divide-y divide-[var(--line)] overflow-y-auto">
                {workspaceFiles.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => onSelectWorkspaceFile(file.path, workspaceRoot)}
                    className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-[var(--surface-2)]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileText size={14} className="shrink-0 text-sky-400" />
                      <span className="truncate font-mono text-[12px] text-[var(--text)]">
                        {file.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--text-3)]">
                      <span>{file.size_bytes} B</span>
                      <ChevronRight size={13} />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
