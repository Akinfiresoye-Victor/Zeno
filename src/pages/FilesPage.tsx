import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { mascotBus } from '../mascot/bus';
import {
  Folder,
  FolderPlus,
  FilePlus,
  FileCode,
  FileText,
  FileSpreadsheet,
  FileArchive,
  Film,
  Music,
  Image as ImageIcon,
  ExternalLink,
  Search,
  Eye,
  RefreshCw,
  Copy,
  Check,
  Trash2,
  Pencil,
  ChevronRight,
  ArrowUp,
  X,
} from 'lucide-react';
import { WorkspaceFile } from '../types';
import { api } from '../services/api';

interface FilesPageProps {
  projectFolder: string;
  projectName: string;
  isActive?: boolean;
  refreshTrigger?: number;
  onOpenFileViewer: (path: string) => void;
}

export const FilesPage: React.FC<FilesPageProps> = ({
  projectFolder,
  projectName,
  isActive = true,
  refreshTrigger = 0,
  onOpenFileViewer,
}) => {
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [currentSubpath, setCurrentSubpath] = useState<string>('');
  const [filterQuery, setFilterQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; all: boolean; singlePath?: string } | null>(null);

  // Inline create / rename modal state
  const [createMode, setCreateMode] = useState<'file' | 'folder' | null>(null);
  const [createName, setCreateName] = useState('');
  const [renameTarget, setRenameTarget] = useState<WorkspaceFile | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [opError, setOpError] = useState('');

  const fetchFiles = useCallback(async () => {
    setIsLoading(true);
    try {
      const result = await api.files.listFiles(projectFolder);
      setFiles(result || []);
      setSelectedPaths(new Set());
    } catch (err) {
      console.error('Failed to list workspace files:', err);
    } finally {
      setIsLoading(false);
    }
  }, [projectFolder]);

  useEffect(() => {
    fetchFiles();
  }, [fetchFiles, refreshTrigger]);

  useEffect(() => {
    if (isActive) {
      fetchFiles();
    }
  }, [isActive, fetchFiles]);

  useEffect(() => {
    const onReady = () => fetchFiles();
    window.addEventListener('pywebviewready', onReady);
    return () => window.removeEventListener('pywebviewready', onReady);
  }, [fetchFiles]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDeleteConfirm(null);
        setCreateMode(null);
        setRenameTarget(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const normalizedFiles = useMemo(() => {
    return files.map((f) => {
      const rel = (f.relative_path || f.name || '').replace(/\\/g, '/');
      const fullPath = f.path || f.absolute_path || rel;
      const sizeStr = f.size || f.size_formatted || (f.is_directory ? 'Folder' : '');
      return { ...f, relative_path: rel, path: fullPath, size: sizeStr };
    });
  }, [files]);

  const visibleItems = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (q) {
      return normalizedFiles.filter(
        (f) =>
          f.name.toLowerCase().includes(q) ||
          (f.relative_path || '').toLowerCase().includes(q)
      );
    }
    const prefix = currentSubpath ? `${currentSubpath}/` : '';
    return normalizedFiles.filter((f) => {
      const rel = f.relative_path || f.name;
      if (prefix) {
        if (!rel.startsWith(prefix)) return false;
        const rest = rel.slice(prefix.length);
        return rest.length > 0 && !rest.includes('/');
      }
      return !rel.includes('/');
    });
  }, [normalizedFiles, currentSubpath, filterQuery]);

  const breadcrumbs = useMemo(() => {
    return currentSubpath ? currentSubpath.split('/').filter(Boolean) : [];
  }, [currentSubpath]);

  const handleReveal = async (filePath: string) => {
    await api.files.revealInExplorer(filePath);
  };

  const handleCopyPath = (path: string) => {
    navigator.clipboard.writeText(path);
    setCopiedPath(path);
    setTimeout(() => setCopiedPath(null), 2000);
  };

  const toggleSelect = (path: string) => {
    const updated = new Set(selectedPaths);
    if (updated.has(path)) updated.delete(path);
    else updated.add(path);
    setSelectedPaths(updated);
  };

  const toggleSelectAll = () => {
    if (selectedPaths.size === visibleItems.length && visibleItems.length > 0) {
      setSelectedPaths(new Set());
    } else {
      setSelectedPaths(new Set(visibleItems.map((f) => f.path)));
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createMode || !createName.trim()) return;
    setOpError('');
    const rel = currentSubpath ? `${currentSubpath}/${createName.trim()}` : createName.trim();
    const res = await api.files.createItem({
      projectFolder,
      relativePath: rel,
      kind: createMode,
      content: '',
    });
    if (!res.ok) {
      setOpError(res.error || 'Could not create item.');
      return;
    }
    const createdKind = createMode;
    const createdPath = res.path;
    setCreateMode(null);
    setCreateName('');
    await fetchFiles();
    if (createdKind === 'file' && createdPath) {
      onOpenFileViewer(createdPath);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    setOpError('');
    const res = await api.files.renameItem({
      projectFolder,
      oldPath: renameTarget.path,
      newName: renameValue.trim(),
    });
    if (!res.ok) {
      setOpError(res.error || 'Could not rename item.');
      return;
    }
    setRenameTarget(null);
    setRenameValue('');
    await fetchFiles();
  };

  const confirmDelete = async () => {
    if (!deleteConfirm) return;
    try {
      if (deleteConfirm.all) {
        await api.delete.files({ all: true, projectFolder });
        setCurrentSubpath('');
      } else if (deleteConfirm.singlePath) {
        await api.delete.files({ paths: [deleteConfirm.singlePath], projectFolder });
      } else {
        await api.delete.files({ paths: Array.from(selectedPaths), projectFolder });
      }
      await fetchFiles();
    } catch (err) {
      console.error('Failed to delete files:', err);
    } finally {
      setDeleteConfirm(null);
    }
  };

  const getItemIcon = (item: WorkspaceFile) => {
    if (item.is_directory || item.mime_type === 'directory') {
      return <Folder size={16} strokeWidth={1.75} className="shrink-0 text-acid-400" />;
    }
    const name = item.name.toLowerCase();
    const mime = item.mime_type || '';
    const cls = 'shrink-0 text-white/55';
    if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/.test(name)) {
      return <ImageIcon size={16} strokeWidth={1.5} className={cls} />;
    }
    if (/\.(csv|tsv|xlsx|xlsm)$/.test(name)) {
      return <FileSpreadsheet size={16} strokeWidth={1.5} className={cls} />;
    }
    if (/\.(zip|tar|gz)$/.test(name)) {
      return <FileArchive size={16} strokeWidth={1.5} className={cls} />;
    }
    if (mime.startsWith('video/') || /\.(mp4|webm|mov)$/.test(name)) {
      return <Film size={16} strokeWidth={1.5} className={cls} />;
    }
    if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a)$/.test(name)) {
      return <Music size={16} strokeWidth={1.5} className={cls} />;
    }
    if (/\.(py|ts|tsx|js|jsx|json|html|css|sql|yaml|yml|toml|sh|bat|ps1)$/.test(name)) {
      return <FileCode size={16} strokeWidth={1.5} className={cls} />;
    }
    return <FileText size={16} strokeWidth={1.5} className={cls} />;
  };

  const handleOpenItem = (item: WorkspaceFile) => {
    if (item.is_directory || item.mime_type === 'directory') {
      setFilterQuery('');
      setCurrentSubpath(item.relative_path || item.name);
    } else {
      mascotBus.emit({ type: 'file_opened', extension: item.name });
      onOpenFileViewer(item.path);
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-transparent text-white">
      {/* Header & Toolbar */}
      <div data-mascot-floor="true" className="border-b border-white/10 px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="text-[18px] font-semibold tracking-tight text-white">File Manager</h2>
              <span className="rounded-control border border-white/15 bg-white/[0.04] px-2 py-0.5 text-[11px] tabular-nums text-white/60">
                {normalizedFiles.length} items
              </span>
            </div>
            <p className="mt-0.5 truncate font-mono text-[12px] text-white/40">{projectFolder}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-white/40" />
              <input
                type="text"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Search all files..."
                aria-label="Search workspace files"
                className="w-full rounded-control border border-white/15 bg-white/[0.04] py-1.5 pl-8 pr-7 text-[13px] text-white outline-none placeholder:text-white/35 focus:border-white/35"
              />
              {filterQuery && (
                <button
                  type="button"
                  onClick={() => setFilterQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setOpError('');
                setCreateName('');
                setCreateMode('file');
              }}
              className="flex h-8 items-center gap-1.5 rounded-control border border-white/15 px-3 text-[12px] font-medium text-white/85 hover:bg-white/[0.08]"
            >
              <FilePlus size={14} />
              <span>New file</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOpError('');
                setCreateName('');
                setCreateMode('folder');
              }}
              className="flex h-8 items-center gap-1.5 rounded-control border border-white/15 px-3 text-[12px] font-medium text-white/85 hover:bg-white/[0.08]"
            >
              <FolderPlus size={14} />
              <span>New folder</span>
            </button>

            <button
              type="button"
              onClick={fetchFiles}
              disabled={isLoading}
              title="Refresh"
              aria-label="Refresh files"
              className="flex size-8 items-center justify-center rounded-control border border-white/15 text-white/70 hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
            >
              <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
            </button>

            {normalizedFiles.length > 0 && (
              <button
                type="button"
                onClick={() => setDeleteConfirm({ open: true, all: true })}
                className="flex h-8 items-center gap-1.5 rounded-control border border-flare-500/30 px-2.5 text-[12px] text-flare-400 hover:bg-flare-950/50"
              >
                <Trash2 size={13} />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Breadcrumbs & selection actions */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 text-[12px] text-white/55">
            {currentSubpath && !filterQuery && (
              <button
                type="button"
                onClick={() => {
                  const parts = breadcrumbs.slice(0, -1);
                  setCurrentSubpath(parts.join('/'));
                }}
                className="mr-1 flex items-center gap-1 rounded border border-white/15 px-2 py-0.5 text-white/75 hover:bg-white/10"
              >
                <ArrowUp size={12} />
                <span>Up</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFilterQuery('');
                setCurrentSubpath('');
              }}
              className={`rounded px-1.5 py-0.5 hover:text-white ${!currentSubpath ? 'font-semibold text-white' : ''}`}
            >
              {projectName || 'Workspace'}
            </button>
            {breadcrumbs.map((seg, idx) => {
              const target = breadcrumbs.slice(0, idx + 1).join('/');
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <React.Fragment key={target}>
                  <ChevronRight size={13} className="text-white/30" />
                  <button
                    type="button"
                    onClick={() => setCurrentSubpath(target)}
                    className={`rounded px-1.5 py-0.5 hover:text-white ${isLast ? 'font-semibold text-white' : ''}`}
                  >
                    {seg}
                  </button>
                </React.Fragment>
              );
            })}
          </div>

          {selectedPaths.size > 0 && (
            <div className="flex items-center gap-2 text-[12px]">
              <span className="text-white/50">{selectedPaths.size} selected</span>
              <button
                type="button"
                onClick={() => setDeleteConfirm({ open: true, all: false })}
                className="flex items-center gap-1 rounded border border-flare-500/40 bg-flare-950/60 px-2.5 py-1 text-flare-300 hover:bg-flare-900/60"
              >
                <Trash2 size={12} />
                <span>Delete selected</span>
              </button>
            </div>
          )}
        </div>

        {/* Inline create bar */}
        {createMode && (
          <form onSubmit={handleCreateSubmit} className="mt-3 flex flex-wrap items-center gap-2 rounded-control border border-white/20 bg-white/[0.04] p-2.5">
            <span className="text-[12px] font-medium text-white/75">
              New {createMode === 'folder' ? 'folder' : 'file'} in /{currentSubpath || 'root'}:
            </span>
            <input
              type="text"
              autoFocus
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder={createMode === 'folder' ? 'folder-name' : 'notes.md or script.py'}
              className="flex-1 rounded border border-white/15 bg-black px-2.5 py-1 text-[13px] text-white outline-none focus:border-white/40"
            />
            <button type="submit" className="rounded bg-white px-3 py-1 text-[12px] font-semibold text-black hover:bg-white/90">
              Create
            </button>
            <button
              type="button"
              onClick={() => setCreateMode(null)}
              className="rounded border border-white/15 px-2.5 py-1 text-[12px] text-white/70 hover:text-white"
            >
              Cancel
            </button>
            {opError && <span className="w-full text-[12px] text-flare-400">{opError}</span>}
          </form>
        )}

        {/* Inline rename bar */}
        {renameTarget && (
          <form onSubmit={handleRenameSubmit} className="mt-3 flex flex-wrap items-center gap-2 rounded-control border border-white/20 bg-white/[0.04] p-2.5">
            <span className="text-[12px] font-medium text-white/75">Rename "{renameTarget.name}" to:</span>
            <input
              type="text"
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="flex-1 rounded border border-white/15 bg-black px-2.5 py-1 text-[13px] text-white outline-none focus:border-white/40"
            />
            <button type="submit" className="rounded bg-white px-3 py-1 text-[12px] font-semibold text-black hover:bg-white/90">
              Rename
            </button>
            <button
              type="button"
              onClick={() => setRenameTarget(null)}
              className="rounded border border-white/15 px-2.5 py-1 text-[12px] text-white/70 hover:text-white"
            >
              Cancel
            </button>
            {opError && <span className="w-full text-[12px] text-flare-400">{opError}</span>}
          </form>
        )}
      </div>

      {/* File Table */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {visibleItems.length === 0 ? (
          <div className="flex h-56 flex-col items-center justify-center gap-2 text-center">
            <Folder size={26} className="text-white/25" />
            <p className="text-[14px] text-white/65">
              {filterQuery ? 'No files match your search.' : 'This folder is empty.'}
            </p>
            <p className="text-[12px] text-white/40">
              Create a file or folder above, or ask Thistle to generate files in chat.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-sheet border border-white/12">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="border-b border-white/10 bg-white/[0.03] text-[11px] uppercase tracking-wider text-white/45">
                <tr>
                  <th className="w-9 px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={selectedPaths.size === visibleItems.length && visibleItems.length > 0}
                      onChange={toggleSelectAll}
                      aria-label="Select all"
                    />
                  </th>
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5 text-right">Size</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((item) => {
                  const isDir = Boolean(item.is_directory || item.mime_type === 'directory');
                  const checked = selectedPaths.has(item.path);
                  return (
                    <tr
                      key={item.path}
                      className="border-b border-white/8 transition-colors hover:bg-white/[0.04]"
                    >
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelect(item.path)}
                          aria-label={`Select ${item.name}`}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          onClick={() => handleOpenItem(item)}
                          className="flex items-center gap-2.5 text-left font-medium text-white hover:text-acid-400"
                        >
                          {getItemIcon(item)}
                          <span className="truncate">{filterQuery ? item.relative_path : item.name}</span>
                        </button>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-white/45">
                        {isDir ? 'folder' : item.mime_type}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-[12px] text-white/55">
                        {item.size}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center justify-end gap-1">
                          {!isDir && (
                            <button
                              type="button"
                              onClick={() => onOpenFileViewer(item.path)}
                              title="Open / Edit"
                              className="rounded p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
                            >
                              <Eye size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setOpError('');
                              setRenameTarget(item);
                              setRenameValue(item.name);
                            }}
                            title="Rename"
                            className="rounded p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyPath(item.path)}
                            title="Copy path"
                            className="rounded p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
                          >
                            {copiedPath === item.path ? <Check size={13} className="text-acid-400" /> : <Copy size={13} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReveal(item.path)}
                            title="Show in Explorer"
                            className="rounded p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
                          >
                            <ExternalLink size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirm({ open: true, all: false, singlePath: item.path })}
                            title="Delete"
                            className="rounded p-1.5 text-white/45 hover:bg-flare-950/60 hover:text-flare-400"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Delete confirmation modal */}
      {deleteConfirm?.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-sheet border border-white/20 bg-black p-5">
            <h3 className="text-[16px] font-semibold text-white">Confirm delete</h3>
            <p className="mt-2 text-[13px] text-white/65">
              {deleteConfirm.all
                ? 'Delete all files and folders in this workspace? This cannot be undone.'
                : deleteConfirm.singlePath
                ? `Delete "${deleteConfirm.singlePath.split(/[/\\]/).pop()}"? This cannot be undone.`
                : `Delete ${selectedPaths.size} selected item(s)? This cannot be undone.`}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirm(null)}
                className="rounded-control border border-white/15 px-3 py-1.5 text-[13px] text-white/75 hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                className="rounded-control bg-flare-500 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-flare-600"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
