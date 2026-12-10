import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  Check,
  FilePlus2,
  FolderOpen,
  GraduationCap,
  Layers,
  Network,
  NotebookPen,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Timer,
  BarChart3,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { useStudyTools } from '../../context/StudyToolsContext';
import type { AssistantThread, WorkspaceFile } from '../../types';
import { AssistantPage } from '../../pages/AssistantPage';

const ImageViewer = React.lazy(() => import('../common/viewers/ImageViewer'));
const CodeEditorViewer = React.lazy(() => import('../common/viewers/CodeEditorViewer'));
const MarkdownViewer = React.lazy(() => import('../common/viewers/MarkdownViewer'));
const SpreadsheetViewer = React.lazy(() => import('../common/viewers/SpreadsheetViewer'));
const PdfViewer = React.lazy(() => import('../common/viewers/PdfViewer'));
const DocxViewer = React.lazy(() => import('../common/viewers/DocxViewer'));
const MediaViewer = React.lazy(() => import('../common/viewers/MediaViewer'));
const ArchiveViewer = React.lazy(() => import('../common/viewers/ArchiveViewer'));

export type SplitPaneMode = 'notes' | 'reader' | 'chat' | 'study';

interface SplitWorkspacePaneProps {
  workspaceDir: string;
  activeModel: string;
  apiKey: string;
  threads: AssistantThread[];
  onDeleteThread: (threadId: string) => void;
  onUpdateThreads: (threads: AssistantThread[]) => void;
  onFileSaved?: () => void;
  onCloseSplit: () => void;
}

type ViewerFileData = Awaited<ReturnType<typeof api.files.readFileBase64>>;

const STORAGE_KEY = 'zeno-global-split-pane-v1';

interface PersistedSplitState {
  mode: SplitPaneMode;
  notesFilePath: string;
  readerFilePath: string;
  recentPaths: string[];
  threadId: string;
}

function loadPersistedState(): PersistedSplitState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { mode: 'notes', notesFilePath: '', readerFilePath: '', recentPaths: [], threadId: '' };
    const parsed = JSON.parse(raw);
    const mode: SplitPaneMode =
      parsed.mode === 'reader' || parsed.mode === 'chat' || parsed.mode === 'study'
        ? parsed.mode
        : 'notes';
    const legacyPath = typeof parsed.filePath === 'string' ? parsed.filePath : '';
    return {
      mode,
      notesFilePath: typeof parsed.notesFilePath === 'string' ? parsed.notesFilePath : '',
      readerFilePath: typeof parsed.readerFilePath === 'string' ? parsed.readerFilePath : legacyPath,
      recentPaths: Array.isArray(parsed.recentPaths)
        ? parsed.recentPaths.filter((p: unknown): p is string => typeof p === 'string').slice(0, 12)
        : [],
      threadId: typeof parsed.threadId === 'string' ? parsed.threadId : '',
    };
  } catch {
    return { mode: 'notes', notesFilePath: '', readerFilePath: '', recentPaths: [], threadId: '' };
  }
}

function joinWorkspacePath(dir: string, name: string): string {
  const cleanDir = dir.replace(/[\\/]+$/, '');
  const sep = cleanDir.includes('\\') ? '\\' : '/';
  return `${cleanDir}${sep}${name}`;
}

export const SplitWorkspacePane: React.FC<SplitWorkspacePaneProps> = ({
  workspaceDir,
  activeModel,
  apiKey,
  threads,
  onDeleteThread,
  onUpdateThreads,
  onFileSaved,
  onCloseSplit,
}) => {
  const initial = useMemo(loadPersistedState, []);
  const [mode, setMode] = useState<SplitPaneMode>(initial.mode);
  const [notesFilePath, setNotesFilePath] = useState<string>(initial.notesFilePath);
  const [readerFilePath, setReaderFilePath] = useState<string>(initial.readerFilePath);
  const [recentPaths, setRecentPaths] = useState<string[]>(initial.recentPaths);
  const [threadId, setThreadId] = useState<string>(initial.threadId);

  const filePath = mode === 'notes' ? notesFilePath : readerFilePath;
  const setFilePath = useCallback(
    (next: string) => {
      if (mode === 'notes') setNotesFilePath(next);
      else setReaderFilePath(next);
    },
    [mode],
  );

  // File loading state (shared by Scratchpad + Reader)
  const [fileData, setFileData] = useState<ViewerFileData | null>(null);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [fileError, setFileError] = useState('');
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFile[]>([]);
  const [scratchFiles, setScratchFiles] = useState<WorkspaceFile[]>([]);

  const scratchfilesDir = useMemo(
    () => joinWorkspacePath(workspaceDir || '~/Documents/ZenoWorkspace', 'scratchfiles'),
    [workspaceDir],
  );
  const defaultScratchpadFile = useMemo(
    () => joinWorkspacePath(scratchfilesDir, 'scratchpad.md'),
    [scratchfilesDir],
  );

  // New note inline creator
  const [creatingNote, setCreatingNote] = useState(false);
  const [newNoteName, setNewNoteName] = useState('');
  const [noteCreateError, setNoteCreateError] = useState('');

  // Quick scratchpad fallback when no file is open in Scratchpad mode
  const [scratchText, setScratchText] = useState('');
  const [scratchStatus, setScratchStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const scratchLoadedRef = useRef(false);

  const {
    studyMaterial,
    setStudyMaterial,
    openTool,
    timer,
    setTimerVisible,
    startOrPauseTimer,
    focusSession,
    startManualFocus,
    stopFocusMode,
  } = useStudyTools();

  // Persist pane state
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          mode,
          notesFilePath,
          readerFilePath,
          recentPaths: recentPaths.slice(0, 12),
          threadId,
        }),
      );
    } catch {}
  }, [mode, notesFilePath, readerFilePath, recentPaths, threadId]);

  const refreshScratchFiles = useCallback(async () => {
    try {
      const list = await api.files.listFiles(scratchfilesDir);
      if (Array.isArray(list)) {
        setScratchFiles(list.filter((f) => !f.is_directory));
      }
    } catch {}
  }, [scratchfilesDir]);

  // Load scratchfiles folder contents (auto-creates scratchfiles folder if missing)
  useEffect(() => {
    void refreshScratchFiles();
  }, [refreshScratchFiles]);

  // Load workspace files list for Reader quick picking
  useEffect(() => {
    if (!workspaceDir) return;
    api.files
      .listFiles(workspaceDir)
      .then((list) => {
        if (Array.isArray(list)) setWorkspaceFiles(list);
      })
      .catch(() => {});
  }, [workspaceDir]);

  // Load scratchpad from ZenoWorkspace/scratchfiles/scratchpad.md when no specific scratchfile is selected
  useEffect(() => {
    if (mode !== 'notes' || notesFilePath) return;
    scratchLoadedRef.current = false;
    api.files
      .readFileBase64(defaultScratchpadFile)
      .then(async (res) => {
        if (res && res.ok !== false && typeof res.text === 'string') {
          setScratchText(res.text);
          scratchLoadedRef.current = true;
          return;
        }
        const legacy = await api.studyTools.getScratchpad('split-notes').catch(() => null);
        setScratchText(legacy?.content || '');
        scratchLoadedRef.current = true;
      })
      .catch(() => {
        scratchLoadedRef.current = true;
      });
  }, [mode, notesFilePath, defaultScratchpadFile]);

  // Autosave Quick Scratchpad into ZenoWorkspace/scratchfiles/scratchpad.md (auto-creating folder if needed)
  useEffect(() => {
    if (mode !== 'notes' || notesFilePath || !scratchLoadedRef.current) return;
    setScratchStatus('saving');
    const t = window.setTimeout(() => {
      Promise.all([
        api.files.saveFile(defaultScratchpadFile, scratchText),
        api.studyTools.saveScratchpad('split-notes', scratchText).catch(() => null),
      ])
        .then(([fileRes]) => {
          if (fileRes && fileRes.ok !== false) {
            setScratchStatus('saved');
            void refreshScratchFiles();
            onFileSaved?.();
          } else {
            setScratchStatus('idle');
          }
        })
        .catch(() => setScratchStatus('idle'));
    }, 500);
    return () => window.clearTimeout(t);
  }, [scratchText, mode, notesFilePath, defaultScratchpadFile, refreshScratchFiles, onFileSaved]);

  const loadFile = useCallback(async (targetPath: string) => {
    if (!targetPath) {
      setFileData(null);
      setFileError('');
      return;
    }
    setIsLoadingFile(true);
    setFileError('');
    try {
      const res = await api.files.readFileBase64(targetPath);
      if (res && res.ok !== false) {
        setFileData(res);
        setRecentPaths((prev) => [targetPath, ...prev.filter((p) => p !== targetPath)].slice(0, 12));
        // Auto-sync readable files in Reader mode to Study Tools so users don't have to manually link them
        if (mode === 'reader' && typeof res.text === 'string' && res.text.trim().length > 0) {
          const shortName = res.name || targetPath.split(/[\\/]/).pop() || 'Open file';
          setStudyMaterial({ name: shortName, path: targetPath, content: res.text });
        }
      } else {
        setFileData(null);
        setFileError(res?.error || 'Could not open file.');
      }
    } catch (err: any) {
      setFileData(null);
      setFileError(err?.message || 'Failed to read file.');
    } finally {
      setIsLoadingFile(false);
    }
  }, [mode, setStudyMaterial]);

  useEffect(() => {
    if (filePath) {
      void loadFile(filePath);
    } else {
      setFileData(null);
      setFileError('');
    }
  }, [filePath, loadFile]);

  const handlePickFile = async () => {
    const startDir = mode === 'notes' ? scratchfilesDir : workspaceDir || undefined;
    const picked = await api.ide.pickFile(startDir);
    if (picked.ok && picked.path) {
      if (mode === 'study') {
        setReaderFilePath(picked.path);
        try {
          const res = await api.files.readFileBase64(picked.path);
          if (res && res.ok !== false && typeof res.text === 'string' && res.text.trim()) {
            const shortName = res.name || picked.path.split(/[\\/]/).pop() || 'Study file';
            setStudyMaterial({ name: shortName, path: picked.path, content: res.text });
          }
        } catch {}
      } else {
        setFilePath(picked.path);
      }
    }
  };

  const handleSaveFile = async (newText: string) => {
    if (!filePath) return;
    const res = await api.files.saveFile(fileData?.path || filePath, newText);
    if (!res.ok) throw new Error(res.error || 'Could not save file.');
    setFileData((prev) => (prev ? { ...prev, text: newText } : prev));
    if (mode === 'notes') void refreshScratchFiles();
    onFileSaved?.();
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newNoteName.trim();
    if (!raw) return;
    const fileName = /\.[a-z0-9]+$/i.test(raw) ? raw : `${raw}.md`;
    const targetPath = joinWorkspacePath(scratchfilesDir, fileName);
    setNoteCreateError('');
    try {
      const initialContent = fileName.endsWith('.md') ? `# ${fileName.replace(/\.[^.]+$/, '')}\n\n` : '';
      const res = await api.files.saveFile(targetPath, initialContent);
      if (!res.ok) {
        setNoteCreateError(res.error || 'Could not create note.');
        return;
      }
      const createdPath = res.path || targetPath;
      setCreatingNote(false);
      setNewNoteName('');
      setNotesFilePath(createdPath);
      await refreshScratchFiles();
      onFileSaved?.();
    } catch (err: any) {
      setNoteCreateError(err?.message || 'Could not create note.');
    }
  };

  const renderFileViewer = (preferEdit: boolean) => {
    if (isLoadingFile) {
      return <div className="flex h-full items-center justify-center text-sm text-[var(--text-3)]">Loading file...</div>;
    }
    if (fileError) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-flare-300">
          <p>{fileError}</p>
          <button
            type="button"
            onClick={handlePickFile}
            className="rounded-control border border-[var(--line-strong)] px-3 py-1.5 text-xs text-[var(--text)] hover:bg-[var(--surface-2)]"
          >
            Choose another file
          </button>
        </div>
      );
    }
    if (!fileData) return null;

    const kind = fileData.viewer_kind;
    const name = fileData.name || filePath.split(/[\\/]/).pop() || 'File';

    if (kind === 'markdown' && typeof fileData.text === 'string') {
      return (
        <Suspense fallback={<div className="p-4 text-xs text-[var(--text-3)]">Loading editor...</div>}>
          <MarkdownViewer key={filePath} initialText={fileData.text} fileName={name} onSave={handleSaveFile} />
        </Suspense>
      );
    }
    if ((kind === 'code' || fileData.editable || preferEdit) && typeof fileData.text === 'string') {
      return (
        <Suspense fallback={<div className="p-4 text-xs text-[var(--text-3)]">Loading editor...</div>}>
          <CodeEditorViewer
            key={filePath}
            initialText={fileData.text}
            fileName={name}
            onSave={handleSaveFile}
            readOnly={fileData.editable === false && !preferEdit}
          />
        </Suspense>
      );
    }
    if (kind === 'pdf' && fileData.base64) {
      return (
        <Suspense fallback={<div className="p-4 text-xs text-[var(--text-3)]">Loading PDF...</div>}>
          <PdfViewer
            key={filePath}
            base64={fileData.base64}
            extractedText={fileData.text}
            pageCount={fileData.page_count}
          />
        </Suspense>
      );
    }
    if (kind === 'image' && fileData.base64) {
      return (
        <Suspense fallback={<div className="p-4 text-xs text-[var(--text-3)]">Loading image...</div>}>
          <ImageViewer base64={fileData.base64} mimeType={fileData.mime_type || 'image/png'} name={name} />
        </Suspense>
      );
    }
    if (kind === 'docx') {
      return (
        <Suspense fallback={<div className="p-4 text-xs text-[var(--text-3)]">Loading document...</div>}>
          <DocxViewer paragraphs={fileData.paragraphs || []} tables={fileData.tables || []} />
        </Suspense>
      );
    }
    if (kind === 'spreadsheet') {
      return (
        <Suspense fallback={<div className="p-4 text-xs text-[var(--text-3)]">Loading spreadsheet...</div>}>
          <SpreadsheetViewer sheets={fileData.sheets || []} fileName={name} />
        </Suspense>
      );
    }
    if (kind === 'audio' || kind === 'video') {
      return (
        <Suspense fallback={<div className="p-4 text-xs text-[var(--text-3)]">Loading media...</div>}>
          <MediaViewer
            kind={kind}
            base64={fileData.base64 || ''}
            mimeType={fileData.mime_type || (kind === 'audio' ? 'audio/mpeg' : 'video/mp4')}
          />
        </Suspense>
      );
    }
    if (kind === 'archive') {
      return (
        <Suspense fallback={<div className="p-4 text-xs text-[var(--text-3)]">Loading archive...</div>}>
          <ArchiveViewer entries={fileData.entries || []} />
        </Suspense>
      );
    }
    if (typeof fileData.text === 'string') {
      return <pre className="h-full overflow-auto whitespace-pre-wrap p-3 font-mono text-xs text-[var(--text)]">{fileData.text}</pre>;
    }
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-[var(--text-3)]">
        Preview is not available for {name}.
      </div>
    );
  };

  const fileNameShort = filePath ? filePath.split(/[\\/]/).pop() || filePath : '';
  const quickFiles = useMemo(() => {
    const seen = new Set<string>();
    const combined: { path: string; name: string }[] = [];
    for (const p of recentPaths) {
      if (!seen.has(p)) {
        seen.add(p);
        combined.push({ path: p, name: p.split(/[\\/]/).pop() || p });
      }
    }
    for (const f of workspaceFiles) {
      if (!f.is_directory && !seen.has(f.path)) {
        seen.add(f.path);
        combined.push({ path: f.path, name: f.name });
      }
    }
    return combined.slice(0, 20);
  }, [recentPaths, workspaceFiles]);

  return (
    <section
      aria-label="Split companion pane"
      style={{ background: 'var(--bg)', borderColor: 'var(--line)' }}
      className="flex h-full min-w-0 flex-1 flex-col overflow-hidden"
    >
      {/* Pane Header */}
      <div
        style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
        className="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3"
      >
        <div
          role="tablist"
          aria-label="Split pane mode"
          style={{ background: 'var(--bg)', borderColor: 'var(--line)' }}
          className="flex items-center gap-0.5 rounded-control border p-0.5"
        >
          {(
            [
              { id: 'notes', label: 'Scratchpad', icon: NotebookPen },
              { id: 'reader', label: 'Reader', icon: BookOpen },
              { id: 'chat', label: 'AI', icon: Bot },
              { id: 'study', label: 'Study', icon: GraduationCap },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = mode === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMode(id)}
                className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  active
                    ? 'bg-[var(--text)] text-[var(--bg)]'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                <Icon size={13} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex min-w-0 items-center gap-1.5">
          {mode === 'notes' && (
            <>
              <select
                aria-label="Scratchpad files in ZenoWorkspace/scratchfiles"
                value={notesFilePath}
                onChange={(e) => setNotesFilePath(e.target.value)}
                style={{ borderColor: 'var(--line)', background: 'var(--bg)', color: 'var(--text)' }}
                className="max-w-[170px] truncate rounded-control border px-2 py-1 text-[11px] outline-none"
              >
                <option value="">Quick Scratchpad (scratchpad.md)</option>
                {scratchFiles
                  .filter((f) => f.name.toLowerCase() !== 'scratchpad.md')
                  .map((f) => (
                    <option key={f.path} value={f.path}>
                      {f.name}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setCreatingNote((v) => !v);
                  setNoteCreateError('');
                }}
                title="Create a new note in ZenoWorkspace/scratchfiles"
                aria-label="Create new note file"
                className="rounded-control p-1.5 text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <FilePlus2 size={14} />
              </button>
              <button
                type="button"
                onClick={handlePickFile}
                title="Open note file from disk"
                aria-label="Open file from disk"
                className="rounded-control p-1.5 text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <FolderOpen size={14} />
              </button>
              {notesFilePath && (
                <button
                  type="button"
                  onClick={() => void loadFile(notesFilePath)}
                  title="Reload file"
                  aria-label="Reload file"
                  className="rounded-control p-1.5 text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                >
                  <RefreshCw size={13} />
                </button>
              )}
            </>
          )}
          {mode === 'reader' && (
            <>
              {quickFiles.length > 0 && (
                <select
                  aria-label="Recent or workspace files"
                  value={readerFilePath}
                  onChange={(e) => setReaderFilePath(e.target.value)}
                  style={{ borderColor: 'var(--line)', background: 'var(--bg)', color: 'var(--text)' }}
                  className="max-w-[160px] truncate rounded-control border px-2 py-1 text-[11px] outline-none"
                >
                  <option value="">Select a file...</option>
                  {quickFiles.map((f) => (
                    <option key={f.path} value={f.path}>
                      {f.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={handlePickFile}
                title="Open file from disk"
                aria-label="Open file from disk"
                className="rounded-control p-1.5 text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <FolderOpen size={14} />
              </button>
              {readerFilePath && (
                <button
                  type="button"
                  onClick={() => void loadFile(readerFilePath)}
                  title="Reload file"
                  aria-label="Reload file"
                  className="rounded-control p-1.5 text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                >
                  <RefreshCw size={13} />
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={onCloseSplit}
            title="Close split view"
            aria-label="Close split view"
            className="rounded-control p-1.5 text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Inline New Note Bar */}
      {mode === 'notes' && creatingNote && (
        <form
          onSubmit={handleCreateNote}
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="flex items-center gap-2 border-b px-3 py-2"
        >
          <input
            type="text"
            value={newNoteName}
            onChange={(e) => setNewNoteName(e.target.value)}
            placeholder="Note filename (e.g. notes.md or ideas.txt)"
            autoFocus
            style={{ borderColor: 'var(--line-strong)', background: 'var(--bg)', color: 'var(--text)' }}
            className="min-w-0 flex-1 rounded-control border px-2.5 py-1 text-xs outline-none"
          />
          <button
            type="submit"
            className="rounded-control bg-[var(--text)] px-2.5 py-1 text-xs font-medium text-[var(--bg)] hover:opacity-90"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setCreatingNote(false)}
            className="rounded-control px-2 py-1 text-xs text-[var(--text-2)] hover:text-[var(--text)]"
          >
            Cancel
          </button>
          {noteCreateError && <span className="text-[11px] text-flare-300">{noteCreateError}</span>}
        </form>
      )}

      {/* Mode Body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {mode === 'notes' && (
          filePath ? (
            <div className="flex h-full flex-col overflow-hidden p-3">
              {renderFileViewer(true)}
            </div>
          ) : (
            <div className="flex h-full flex-col overflow-hidden">
              <div
                style={{ borderColor: 'var(--line)' }}
                className="flex items-center justify-between border-b px-3 py-1.5 text-[11px] text-[var(--text-3)]"
              >
                <span>Auto-saved to ZenoWorkspace/scratchfiles/scratchpad.md</span>
                <span className="flex items-center gap-1">
                  {scratchStatus === 'saved' && (
                    <>
                      <Check size={11} className="text-acid-400" /> Saved
                    </>
                  )}
                  {scratchStatus === 'saving' && 'Saving...'}
                </span>
              </div>
              <textarea
                value={scratchText}
                onChange={(e) => setScratchText(e.target.value)}
                placeholder="Write notes here while reading or chatting with AI..."
                aria-label="Split pane quick notes"
                style={{ background: 'var(--bg)', color: 'var(--text)' }}
                className="min-h-0 flex-1 resize-none p-4 text-sm leading-relaxed outline-none"
              />
            </div>
          )
        )}

        {mode === 'reader' && (
          filePath ? (
            <div className="flex h-full flex-col overflow-hidden p-3">
              <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-[var(--text-3)]">
                <span className="truncate font-mono" title={filePath}>
                  {fileNameShort}
                </span>
                {fileData?.text && (
                  <span className="shrink-0 rounded border border-[var(--line)] px-2 py-0.5 text-[10px] text-[var(--text-3)]">
                    Ready in Study Tools
                  </span>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">{renderFileViewer(false)}</div>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <BookOpen size={28} className="text-[var(--text-3)]" />
              <div>
                <h3 className="text-sm font-semibold text-[var(--text)]">Open a source to read</h3>
                <p className="mt-1 max-w-xs text-xs text-[var(--text-3)]">
                  View PDFs, Markdown, text files, DOCX, spreadsheets, code, or images side-by-side with your main workspace.
                </p>
              </div>
              <button
                type="button"
                onClick={handlePickFile}
                className="rounded-control bg-[var(--text)] px-3 py-1.5 text-xs font-medium text-[var(--bg)] hover:opacity-90"
              >
                Open file
              </button>
            </div>
          )
        )}

        {mode === 'chat' && (
          <div className="flex h-full min-w-0 flex-1 overflow-hidden">
            <AssistantPage
              compact
              threads={threads}
              activeThreadId={threadId}
              onSelectThread={setThreadId}
              onCreateThread={() => setThreadId('')}
              onDeleteThread={onDeleteThread}
              onUpdateThreads={onUpdateThreads}
              activeModel={activeModel}
              apiKey={apiKey}
            />
          </div>
        )}

        {mode === 'study' && (
          <div className="h-full space-y-4 overflow-y-auto p-4">
            <div className="rounded-control border border-[var(--line)] bg-[var(--surface-1)] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[var(--text)]">What are you studying?</div>
                <button
                  type="button"
                  onClick={handlePickFile}
                  className="rounded-control border border-[var(--line-strong)] px-2 py-1 text-[11px] text-[var(--text)] hover:bg-[var(--surface-2)]"
                >
                  Choose File
                </button>
              </div>
              <p className="mt-1.5 text-xs text-[var(--text-3)]">
                {studyMaterial?.name
                  ? `Loaded: ${studyMaterial.name} — ready for Quizzes, Flashcards, Summaries, and Mind Maps.`
                  : 'Pick a file above (or open one in Reader). You can also generate Quizzes by typing any topic.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setTimerVisible(true);
                  startOrPauseTimer();
                }}
                className="flex items-center gap-2 rounded-control border border-[var(--line)] bg-[var(--surface-1)] p-3 text-left text-xs hover:bg-[var(--surface-2)]"
              >
                <Timer size={15} className="text-acid-400" />
                <div>
                  <div className="font-medium text-[var(--text)]">{timer.running ? 'Pause Timer' : 'Start Timer'}</div>
                  <div className="text-[11px] text-[var(--text-3)]">Pomodoro / Stopwatch</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (focusSession.active) void stopFocusMode();
                  else void startManualFocus(25);
                }}
                className="flex items-center gap-2 rounded-control border border-[var(--line)] bg-[var(--surface-1)] p-3 text-left text-xs hover:bg-[var(--surface-2)]"
              >
                {focusSession.active ? <Square size={15} className="text-flare-400" /> : <Play size={15} className="text-acid-400" />}
                <div>
                  <div className="font-medium text-[var(--text)]">{focusSession.active ? 'Stop Focus' : 'Focus (25m)'}</div>
                  <div className="text-[11px] text-[var(--text-3)]">Lock AI distractions</div>
                </div>
              </button>

              {(
                [
                  { id: 'test', label: 'Quiz / Test', sub: 'Generate practice questions', icon: GraduationCap },
                  { id: 'flashcards', label: 'Flashcards', sub: 'Active recall deck', icon: Layers },
                  { id: 'summary', label: 'Summary', sub: 'Key points & outline', icon: Sparkles },
                  { id: 'mermaid', label: 'Mind Maps', sub: 'Visual diagrams', icon: Network },
                  { id: 'scratchpad', label: 'Scratchpad', sub: 'Quick study notes', icon: NotebookPen },
                  { id: 'stats', label: 'Study Stats', sub: 'History & streaks', icon: BarChart3 },
                ] as const
              ).map(({ id, label, sub, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => openTool(id)}
                  className="flex items-center gap-2 rounded-control border border-[var(--line)] bg-[var(--surface-1)] p-3 text-left text-xs hover:bg-[var(--surface-2)]"
                >
                  <Icon size={15} className="shrink-0 text-[var(--text-2)]" />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text)]">{label}</div>
                    <div className="truncate text-[11px] text-[var(--text-3)]">{sub}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

export default SplitWorkspacePane;
