import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import {
  FolderOpen,
  FileCode2,
  FolderPlus,
  FilePlus,
  RefreshCw,
  Play,
  ShieldCheck,
  Terminal as TerminalIcon,
  Sparkles,
  Save,
  X,
  ChevronRight,
  ChevronDown,
  Folder,
  FileText,
  Trash2,
  LogOut,
  Check,
} from 'lucide-react';
import { IdeTreeNode, ZenoWorkspaceFileEntry, ZenoWorkspaceFolder } from '../types';
import { api } from '../services/api';
import { mascotBus } from '../mascot/bus';
import { useTheme } from '../ui/theme';
import { IdeWelcomeView } from '../components/ide/IdeWelcomeView';
import { IdeTerminalPanel, TerminalBlock, TerminalPaneState, RunOutputState } from '../components/ide/IdeTerminalPanel';
import { IdeAgentPanel, IdeAgentMessage } from '../components/ide/IdeAgentPanel';
import { highlightCodeLine } from '../components/ide/syntaxHighlight';

const IDE_SESSION_KEY = 'zeno-thistle-ide-session-v1';

interface OpenEditorTab {
  path: string;
  name: string;
  ext: string;
  content: string;
  savedContent: string;
  readOnly?: boolean;
}

interface ThistleIdePageProps {
  isActive: boolean;
  activeModel: string;
  apiKey: string;
  workspaceDir: string;
}

function detectLanguageLabel(ext: string): string {
  const map: Record<string, string> = {
    '.py': 'Python',
    '.ts': 'TypeScript',
    '.tsx': 'TypeScript React',
    '.js': 'JavaScript',
    '.jsx': 'JavaScript React',
    '.mjs': 'JavaScript ESM',
    '.cjs': 'JavaScript CJS',
    '.json': 'JSON',
    '.html': 'HTML',
    '.htm': 'HTML',
    '.css': 'CSS',
    '.scss': 'SCSS',
    '.md': 'Markdown',
    '.rs': 'Rust',
    '.go': 'Go',
    '.java': 'Java',
    '.c': 'C',
    '.cpp': 'C++',
    '.h': 'C/C++ Header',
    '.ps1': 'PowerShell',
    '.sh': 'Shell',
    '.bat': 'Batch',
    '.cmd': 'Batch',
    '.yaml': 'YAML',
    '.yml': 'YAML',
    '.toml': 'TOML',
    '.sql': 'SQL',
    '.txt': 'Plain Text',
  };
  return map[ext.toLowerCase()] || (ext ? ext.slice(1).toUpperCase() : 'Text');
}

export const ThistleIdePage: React.FC<ThistleIdePageProps> = ({
  isActive,
  activeModel,
  apiKey,
  workspaceDir,
}) => {
  const theme = useTheme();
  const isLightTheme = theme === 'light';

  // Session state: null means blank/welcome screen
  const [projectFolder, setProjectFolder] = useState<string | null>(() => {
    try {
      const raw = localStorage.getItem(IDE_SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.projectFolder === 'string' && parsed.projectFolder.trim()) {
          return parsed.projectFolder;
        }
      }
    } catch {}
    return null;
  });

  // Welcome view state
  const [workspaceRoot, setWorkspaceRoot] = useState<string>('');
  const [workspaceFolders, setWorkspaceFolders] = useState<ZenoWorkspaceFolder[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<ZenoWorkspaceFileEntry[]>([]);
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);

  // Explorer state
  const [treeNodes, setTreeNodes] = useState<IdeTreeNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [isLoadingTree, setIsLoadingTree] = useState(false);
  const [createKind, setCreateKind] = useState<'file' | 'folder' | null>(null);
  const [createName, setCreateName] = useState('');
  const [explorerError, setExplorerError] = useState('');

  // Editor tabs state
  const [openTabs, setOpenTabs] = useState<OpenEditorTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [isSaving, setIsSaving] = useState(false);
  const [justSavedPath, setJustSavedPath] = useState<string | null>(null);
  const [ideNotice, setIdeNotice] = useState<string>('');

  // Bottom Terminal & Output panel (supports split terminal 1 & 2)
  const [showBottomPanel, setShowBottomPanel] = useState(false);
  const [bottomSubTab, setBottomSubTab] = useState<'terminal' | 'output'>('terminal');
  const [terminalCwd, setTerminalCwd] = useState<string>(projectFolder || workspaceDir);
  const [terminalBlocks, setTerminalBlocks] = useState<TerminalBlock[]>([]);
  const [activeTermSessionId, setActiveTermSessionId] = useState<string | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);
  const [terminalCwd2, setTerminalCwd2] = useState<string>(projectFolder || workspaceDir);
  const [terminalBlocks2, setTerminalBlocks2] = useState<TerminalBlock[]>([]);
  const [activeTermSessionId2, setActiveTermSessionId2] = useState<string | null>(null);
  const [runOutput, setRunOutput] = useState<RunOutputState | null>(null);
  const [isRunningGladiolus, setIsRunningGladiolus] = useState(false);

  // Right ZenoThistle Coding Agent panel
  const [showAgentPanel, setShowAgentPanel] = useState(true);
  const [agentMessages, setAgentMessages] = useState<IdeAgentMessage[]>([]);
  const [isAgentSending, setIsAgentSending] = useState(false);
  const [agentLiveEvents, setAgentLiveEvents] = useState<string[]>([]);

  // Resizable panel dimensions
  const [explorerWidth, setExplorerWidth] = useState(240);
  const [agentWidth, setAgentWidth] = useState(340);
  const [terminalHeight, setTerminalHeight] = useState(240);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingEditorSelectionRef = useRef<{ path: string; start: number; end: number } | null>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const restoredTabsRef = useRef(false);

  const startResize = (
    axis: 'x' | 'y',
    initialClient: number,
    initialSize: number,
    min: number,
    max: number,
    invert: boolean,
    setter: (v: number) => void,
  ) => {
    const onMove = (ev: MouseEvent) => {
      const current = axis === 'x' ? ev.clientX : ev.clientY;
      const delta = invert ? initialClient - current : current - initialClient;
      setter(Math.max(min, Math.min(max, initialSize + delta)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const activeTab = openTabs.find((t) => t.path === activeTabPath) || null;
  useLayoutEffect(() => {
    const pending = pendingEditorSelectionRef.current;
    if (!pending) return;
    pendingEditorSelectionRef.current = null;
    if (pending.path !== activeTabPath) return;
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (document.activeElement !== textarea) textarea.focus();
    textarea.setSelectionRange(pending.start, pending.end);
  }, [openTabs, activeTabPath]);

  const activeIsDirty = activeTab ? activeTab.content !== activeTab.savedContent : false;
  const activeIsRunnable = activeTab
    ? ['.py', '.js', '.mjs', '.cjs', '.ts', '.ps1', '.bat', '.cmd', '.sh'].includes(activeTab.ext.toLowerCase())
    : false;

  // Persist session to localStorage
  useEffect(() => {
    try {
      if (!projectFolder) {
        localStorage.removeItem(IDE_SESSION_KEY);
      } else {
        localStorage.setItem(
          IDE_SESSION_KEY,
          JSON.stringify({
            projectFolder,
            openTabPaths: openTabs.map((t) => t.path),
            activeTabPath,
          }),
        );
      }
    } catch {}
  }, [projectFolder, openTabs, activeTabPath]);

  const fetchZenoWorkspaceFolders = useCallback(async () => {
    setIsLoadingFolders(true);
    try {
      const entries = await api.ide.listZenoWorkspaceEntries();
      if (entries.root) setWorkspaceRoot(entries.root);
      setWorkspaceFolders(entries.folders || []);
      setWorkspaceFiles(entries.files || []);
    } catch (err) {
      console.error('Failed to list ZenoWorkspace entries:', err);
    } finally {
      setIsLoadingFolders(false);
    }
  }, []);

  const fetchTree = useCallback(async (folder: string) => {
    setIsLoadingTree(true);
    setExplorerError('');
    try {
      const res = await api.ide.listTree(folder);
      if (res.ok && Array.isArray(res.nodes)) {
        setTreeNodes(res.nodes);
      } else {
        setTreeNodes([]);
        if (res.error) setExplorerError(res.error);
      }
    } catch (err: any) {
      setExplorerError(err?.message || 'Could not load folder tree.');
    } finally {
      setIsLoadingTree(false);
    }
  }, []);

  // Poll active interactive terminal session(s) for live streaming stdout/stderr
  useEffect(() => {
    if (!activeTermSessionId && !activeTermSessionId2) return;
    let cancelled = false;
    const pollOne = async (
      sid: string,
      setSid: React.Dispatch<React.SetStateAction<string | null>>,
      setBlocks: React.Dispatch<React.SetStateAction<TerminalBlock[]>>,
    ) => {
      try {
        const res = await api.ide.terminalPoll(sid);
        if (cancelled) return;
        if (res.output) {
          setBlocks((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.kind === 'output') {
              return [...prev.slice(0, -1), { ...last, text: (last.text || '') + res.output }];
            }
            return [
              ...prev,
              {
                id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                kind: 'output',
                text: res.output,
              },
            ];
          });
        }
        if (!res.running) {
          setSid(null);
          setBlocks((prev) => [
            ...prev,
            { id: `exit-${Date.now()}`, kind: 'exit', exitCode: res.exit_code },
          ]);
          mascotBus.emit({ type: 'chat_finished' });
          if (projectFolder) fetchTree(projectFolder);
        }
      } catch {}
    };

    const timer = setInterval(() => {
      if (cancelled) return;
      if (activeTermSessionId) pollOne(activeTermSessionId, setActiveTermSessionId, setTerminalBlocks);
      if (activeTermSessionId2) pollOne(activeTermSessionId2, setActiveTermSessionId2, setTerminalBlocks2);
    }, 80);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeTermSessionId, activeTermSessionId2, projectFolder, fetchTree]);

  // Live agent progress polling: show created folders/files and live edits in the editor
  useEffect(() => {
    if (!isAgentSending || !projectFolder) return;
    let cancelled = false;
    let lastTouchedCount = 0;
    const timer = setInterval(async () => {
      if (cancelled) return;
      try {
        const prog = await api.ide.getAgentProgress();
        if (cancelled) return;
        if (Array.isArray(prog.events)) {
          setAgentLiveEvents(prog.events);
        }
        const touched = Array.isArray(prog.touched_files) ? prog.touched_files : [];
        if (touched.length > 0 && touched.length !== lastTouchedCount) {
          lastTouchedCount = touched.length;
          await fetchTree(projectFolder);
          // Auto-expand parent folders of newly created/edited files
          setExpandedDirs((prev) => {
            const next = new Set(prev);
            for (const fp of touched) {
              const sep = fp.includes('\\') ? '\\' : '/';
              const parts = fp.split(sep);
              for (let i = 2; i < parts.length; i++) {
                next.add(parts.slice(0, i).join(sep));
              }
            }
            return next;
          });
          // Open/reload the latest touched file so user sees edits live
          const latest = touched[touched.length - 1];
          if (latest) {
            const refreshed = await api.files.readFileBase64(latest);
            if (!cancelled && refreshed.ok && typeof refreshed.text === 'string') {
              const name = refreshed.name || latest.split(/[\\/]/).pop() || 'file';
              const dot = name.lastIndexOf('.');
              const ext = refreshed.ext || (dot >= 0 ? name.slice(dot).toLowerCase() : '');
              setOpenTabs((prev) => {
                const exists = prev.some((t) => t.path === latest);
                if (exists) {
                  return prev.map((t) =>
                    t.path === latest ? { ...t, content: refreshed.text!, savedContent: refreshed.text! } : t,
                  );
                }
                return [
                  ...prev,
                  {
                    path: refreshed.path || latest,
                    name,
                    ext,
                    content: refreshed.text!,
                    savedContent: refreshed.text!,
                  },
                ];
              });
              setActiveTabPath(refreshed.path || latest);
            }
          }
        }
      } catch {}
    }, 450);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isAgentSending, projectFolder, fetchTree]);

  // Load workspace folders when on welcome screen
  useEffect(() => {
    if (isActive && !projectFolder) {
      fetchZenoWorkspaceFolders();
    }
  }, [isActive, projectFolder, fetchZenoWorkspaceFolders]);

  // Load tree & sync terminal cwd when projectFolder changes
  useEffect(() => {
    if (projectFolder) {
      fetchTree(projectFolder);
      setTerminalCwd(projectFolder);
      setTerminalCwd2(projectFolder);
    }
  }, [projectFolder, fetchTree]);

  // Open a file in an editor tab
  const openFileInEditor = useCallback(async (filePath: string) => {
    const existing = openTabs.find((t) => t.path === filePath);
    if (existing) {
      setActiveTabPath(filePath);
      return;
    }

    try {
      const res = await api.files.readFileBase64(filePath);
      if (!res.ok) {
        setIdeNotice(res.error || `Could not open ${filePath}`);
        return;
      }
      if (typeof res.text !== 'string') {
        setIdeNotice(`Binary or non-text file (${res.viewer_kind || res.mime_type || 'unknown'}) cannot be edited in Thistle Editor.`);
        return;
      }
      const name = res.name || filePath.split(/[\\/]/).pop() || 'untitled';
      const dotIdx = name.lastIndexOf('.');
      const ext = res.ext || (dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '');
      const newTab: OpenEditorTab = {
        path: res.path || filePath,
        name,
        ext,
        content: res.text,
        savedContent: res.text,
        readOnly: res.editable === false,
      };
      setOpenTabs((prev) => {
        if (prev.some((t) => t.path === newTab.path)) return prev;
        return [...prev, newTab];
      });
      setActiveTabPath(newTab.path);
    } catch (err: any) {
      setIdeNotice(err?.message || 'Failed to read file.');
    }
  }, [openTabs]);

  // Restore previously open tabs once on mount if projectFolder was restored
  useEffect(() => {
    if (restoredTabsRef.current || !projectFolder) return;
    restoredTabsRef.current = true;
    try {
      const raw = localStorage.getItem(IDE_SESSION_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const paths: string[] = Array.isArray(parsed?.openTabPaths) ? parsed.openTabPaths : [];
      const lastActive: string | null = parsed?.activeTabPath || null;
      (async () => {
        for (const p of paths.slice(0, 8)) {
          await openFileInEditor(p);
        }
        if (lastActive) setActiveTabPath(lastActive);
      })();
    } catch {}
  }, [projectFolder, openFileInEditor]);

  const handleOpenFolderDialog = async () => {
    const res = await api.ide.pickFolder(projectFolder || workspaceDir);
    if (res.ok && res.path) {
      setOpenTabs([]);
      setActiveTabPath(null);
      setProjectFolder(res.path);
      setExpandedDirs(new Set());
      setIdeNotice('');
    } else if (res.error && !res.cancelled) {
      setIdeNotice(res.error);
    }
  };

  const handleOpenFileDialog = async () => {
    const res = await api.ide.pickFile(projectFolder || workspaceDir);
    if (res.ok && res.path) {
      if (!projectFolder && res.parent) {
        setProjectFolder(res.parent);
      }
      await openFileInEditor(res.path);
      setIdeNotice('');
    } else if (res.error && !res.cancelled) {
      setIdeNotice(res.error);
    }
  };

  const handleSelectWorkspaceFolder = (folderPath: string) => {
    setOpenTabs([]);
    setActiveTabPath(null);
    setExpandedDirs(new Set());
    setProjectFolder(folderPath);
    setIdeNotice('');
  };

  const handleCreateNewProject = async (folderName: string) => {
    const clean = folderName.replace(/[<>:"/\\|?*]/g, '').trim();
    if (!clean) throw new Error('Enter a valid folder name.');
    const res = await api.files.createItem({
      relativePath: clean,
      kind: 'folder',
    });
    if (!res.ok || !res.path) {
      throw new Error(res.error || 'Could not create project folder.');
    }
    setOpenTabs([]);
    setActiveTabPath(null);
    setExpandedDirs(new Set());
    setProjectFolder(res.path);
  };

  const handleCloseProject = () => {
    setProjectFolder(null);
    setOpenTabs([]);
    setActiveTabPath(null);
    setTreeNodes([]);
    setRunOutput(null);
    setTerminalBlocks([]);
    setActiveTermSessionId(null);
    setAgentMessages([]);
    setIdeNotice('');
  };

  const handleSaveActive = async () => {
    if (!activeTab || activeTab.readOnly || activeTab.content === activeTab.savedContent || isSaving) return;
    setIsSaving(true);
    try {
      const res = await api.files.saveFile(activeTab.path, activeTab.content);
      if (!res.ok) {
        setIdeNotice(res.error || 'Failed to save file.');
        return;
      }
      const savedPath = activeTab.path;
      setOpenTabs((prev) =>
        prev.map((t) => (t.path === savedPath ? { ...t, savedContent: t.content } : t)),
      );
      setJustSavedPath(savedPath);
      setTimeout(() => setJustSavedPath((curr) => (curr === savedPath ? null : curr)), 1600);
      mascotBus.emit({ type: 'file_opened', extension: activeTab.ext });
    } catch (err: any) {
      setIdeNotice(err?.message || 'Save failed.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCloseTab = (path: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t.path !== path);
      if (activeTabPath === path) {
        setActiveTabPath(next.length > 0 ? next[next.length - 1].path : null);
      }
      return next;
    });
  };

  const handleRunFile = async (filePath: string) => {
    if (!projectFolder) return;
    // Interrupt any currently running terminal process first
    if (activeTermSessionId) {
      await api.ide.terminalInterrupt(activeTermSessionId);
      setActiveTermSessionId(null);
    }
    // Auto-save if the file is open and dirty
    const openMatch = openTabs.find((t) => t.path === filePath);
    if (openMatch && openMatch.content !== openMatch.savedContent) {
      await api.files.saveFile(openMatch.path, openMatch.content);
      setOpenTabs((prev) =>
        prev.map((t) => (t.path === openMatch.path ? { ...t, savedContent: t.content } : t)),
      );
    }

    setShowBottomPanel(true);
    setBottomSubTab('terminal');
    mascotBus.emit({ type: 'chat_streaming' });

    const res = await api.ide.runFileInteractive(filePath, projectFolder);
    const displayCmd = res.command || filePath.split(/[\\/]/).pop() || filePath;
    setTerminalBlocks((prev) => [
      ...prev,
      {
        id: `prompt-${Date.now()}`,
        kind: 'prompt',
        cwd: res.cwd || projectFolder,
        command: displayCmd,
      },
    ]);

    if (res.ok && res.session_id) {
      setActiveTermSessionId(res.session_id);
    } else {
      setTerminalBlocks((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          kind: 'output',
          text: (res.error || 'Could not start file.') + '\n',
        },
      ]);
      mascotBus.emit({ type: 'chat_finished' });
    }
  };

  const handleRunTerminalCommand = async (paneIndex: 0 | 1, cmd: string) => {
    const activeSid = paneIndex === 0 ? activeTermSessionId : activeTermSessionId2;
    if (activeSid) return;
    const cwd = paneIndex === 0 ? terminalCwd : terminalCwd2;
    const setBlocks = paneIndex === 0 ? setTerminalBlocks : setTerminalBlocks2;
    const setCwd = paneIndex === 0 ? setTerminalCwd : setTerminalCwd2;
    const setSid = paneIndex === 0 ? setActiveTermSessionId : setActiveTermSessionId2;

    setBlocks((prev) => [
      ...prev,
      {
        id: `prompt-${Date.now()}`,
        kind: 'prompt',
        cwd,
        command: cmd,
      },
    ]);

    const res = await api.ide.terminalStart(cmd, cwd);
    if (res.cwd) setCwd(res.cwd);

    if (res.immediate) {
      if (res.output) {
        setBlocks((prev) => [
          ...prev,
          { id: `out-${Date.now()}`, kind: 'output', text: res.output },
        ]);
      }
      if (projectFolder) fetchTree(projectFolder);
      return;
    }

    if (res.ok && res.session_id) {
      setSid(res.session_id);
    } else if (res.output || res.error) {
      setBlocks((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          kind: 'output',
          text: res.output || (res.error + '\n'),
        },
      ]);
    }
  };

  const handleSendTerminalInput = async (paneIndex: 0 | 1, text: string) => {
    const sid = paneIndex === 0 ? activeTermSessionId : activeTermSessionId2;
    const setBlocks = paneIndex === 0 ? setTerminalBlocks : setTerminalBlocks2;
    if (!sid) return;
    setBlocks((prev) => [
      ...prev,
      { id: `in-${Date.now()}`, kind: 'output', text: text + '\n' },
    ]);
    await api.ide.terminalInput(sid, text);
  };

  const handleInterruptTerminal = async (paneIndex: 0 | 1) => {
    const sid = paneIndex === 0 ? activeTermSessionId : activeTermSessionId2;
    if (!sid) return;
    await api.ide.terminalInterrupt(sid);
  };

  const handleGladiolusTest = async () => {
    if (!projectFolder || isRunningGladiolus) return;
    // Save active file before testing
    if (activeTab && activeTab.content !== activeTab.savedContent) {
      await api.files.saveFile(activeTab.path, activeTab.content);
      setOpenTabs((prev) =>
        prev.map((t) => (t.path === activeTab.path ? { ...t, savedContent: t.content } : t)),
      );
    }

    setIsRunningGladiolus(true);
    setShowBottomPanel(true);
    setBottomSubTab('output');
    setRunOutput({
      title: 'ZenoGladiolus is writing and running tests...',
      stdout: 'Generating test suite and executing verification...',
      stderr: '',
      exitCode: 0,
      isGladiolus: true,
      passed: true,
    });
    mascotBus.emit({ type: 'chat_streaming' });

    try {
      const res = await api.ide.gladiolusTest({
        projectFolder,
        filePath: activeTab?.path,
        model: activeModel,
        customApiKey: apiKey,
      });
      setRunOutput({
        title: res.summary || (res.passed ? 'ZenoGladiolus: Tests Passed' : 'ZenoGladiolus: Tests Failed'),
        stdout: res.output || '',
        stderr: res.error || '',
        exitCode: typeof res.exit_code === 'number' ? res.exit_code : res.passed ? 0 : 1,
        durationMs: res.duration_ms,
        isGladiolus: true,
        passed: res.passed,
        testFilePath: res.test_file_path,
        testFileName: res.test_file_name,
        issues: res.issues,
      });
      fetchTree(projectFolder);
      mascotBus.emit({ type: 'zenobud_completed' });
    } catch (err: any) {
      setRunOutput({
        title: 'ZenoGladiolus Error',
        stdout: '',
        stderr: err?.message || 'Failed to run Gladiolus tests.',
        exitCode: 1,
        isGladiolus: true,
        passed: false,
      });
    } finally {
      setIsRunningGladiolus(false);
    }
  };

  const handleAgentSend = async (message: string, includeActiveFile: boolean) => {
    if (!projectFolder || isAgentSending) return;
    const userMsg: IdeAgentMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: message,
    };
    const nextHistory = [...agentMessages, userMsg];
    setAgentMessages(nextHistory);
    setAgentLiveEvents([]);
    setIsAgentSending(true);
    mascotBus.emit({ type: 'chat_streaming' });

    try {
      const res = await api.ide.aiEdit({
        message,
        history: agentMessages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
        projectFolder,
        activeFile: includeActiveFile ? activeTab?.path : undefined,
        activeContent: includeActiveFile ? activeTab?.content : undefined,
        model: activeModel,
        customApiKey: apiKey,
      });

      const assistantMsg: IdeAgentMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.reply || 'Done.',
        toolsUsed: res.toolsUsed,
        touchedFiles: res.touchedFiles,
        undoSnapshots: res.undoSnapshots,
        actionStatus: res.touchedFiles && res.touchedFiles.length > 0 ? 'pending' : undefined,
        orchidChecked: res.orchidChecked ?? true,
        verified: res.verified,
        verificationSummary: res.verificationSummary,
      };
      setAgentMessages((prev) => [...prev, assistantMsg]);

      if (/orchid|veto|blocked/i.test(res.reply || '')) {
        mascotBus.emit({ type: 'orchid_block' });
      } else {
        mascotBus.emit({ type: 'chat_finished' });
      }

      // Refresh explorer & reload any open tabs modified by ZenoThistle
      await fetchTree(projectFolder);
      if (Array.isArray(res.touchedFiles) && res.touchedFiles.length > 0) {
        for (const fp of res.touchedFiles) {
          if (openTabs.some((t) => t.path === fp)) {
            const refreshed = await api.files.readFileBase64(fp);
            if (refreshed.ok && typeof refreshed.text === 'string') {
              setOpenTabs((prev) =>
                prev.map((t) =>
                  t.path === fp ? { ...t, content: refreshed.text!, savedContent: refreshed.text! } : t,
                ),
              );
            }
          }
        }
      }
    } catch (err: any) {
      setAgentMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: err?.message || 'ZenoThistle encountered an error.',
          orchidChecked: true,
        },
      ]);
    } finally {
      setIsAgentSending(false);
    }
  };

  const handleSaveAiEdit = async (messageId: string) => {
    const msg = agentMessages.find((m) => m.id === messageId);
    if (!msg) return;
    // Ensure any dirty open tabs touched by this edit are written to disk
    const touchedSet = new Set(msg.touchedFiles || []);
    for (const tab of openTabs) {
      if ((touchedSet.size === 0 || touchedSet.has(tab.path)) && tab.content !== tab.savedContent) {
        await api.files.saveFile(tab.path, tab.content);
        setOpenTabs((prev) =>
          prev.map((t) => (t.path === tab.path ? { ...t, savedContent: t.content } : t)),
        );
      }
    }
    setAgentMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, actionStatus: 'saved' } : m)),
    );
    mascotBus.emit({ type: 'file_opened', extension: activeTab?.ext || '.py' });
  };

  const handleUndoAiEdit = async (messageId: string) => {
    if (!projectFolder) return;
    const msg = agentMessages.find((m) => m.id === messageId);
    if (!msg || !msg.undoSnapshots || msg.undoSnapshots.length === 0) return;

    const res = await api.ide.undoEdit(msg.undoSnapshots, projectFolder);
    if (!res.ok) {
      setIdeNotice(res.error || (res.errors && res.errors.join('; ')) || 'Could not undo AI changes.');
      return;
    }

    // Close tabs for deleted files and reload restored files
    const deletedSet = new Set(res.deleted || []);
    for (const delPath of deletedSet) {
      handleCloseTab(delPath);
    }
    for (const restoredPath of res.restored || []) {
      if (openTabs.some((t) => t.path === restoredPath)) {
        const refreshed = await api.files.readFileBase64(restoredPath);
        if (refreshed.ok && typeof refreshed.text === 'string') {
          setOpenTabs((prev) =>
            prev.map((t) =>
              t.path === restoredPath
                ? { ...t, content: refreshed.text!, savedContent: refreshed.text! }
                : t,
            ),
          );
        }
      }
    }

    await fetchTree(projectFolder);
    setAgentMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, actionStatus: 'undone' } : m)),
    );
  };

  const handleCreateExplorerItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectFolder || !createKind || !createName.trim()) return;
    setExplorerError('');
    const res = await api.files.createItem({
      projectFolder,
      relativePath: createName.trim(),
      kind: createKind,
      content: '',
    });
    if (!res.ok) {
      setExplorerError(res.error || 'Could not create item.');
      return;
    }
    const createdPath = res.path;
    const kind = createKind;
    setCreateKind(null);
    setCreateName('');
    await fetchTree(projectFolder);
    if (kind === 'file' && createdPath) {
      await openFileInEditor(createdPath);
    }
  };

  const handleDeleteNode = async (node: IdeTreeNode, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!projectFolder) return;
    const ok = await api.delete.files({ paths: [node.path], projectFolder });
    if (ok) {
      handleCloseTab(node.path);
      fetchTree(projectFolder);
    }
  };

  const updateCursorPos = (ta: HTMLTextAreaElement) => {
    const pos = ta.selectionStart || 0;
    const before = ta.value.slice(0, pos);
    const lines = before.split('\n');
    setCursorPos({ line: lines.length, col: lines[lines.length - 1].length + 1 });
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!activeTab) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      handleSaveActive();
      return;
    }
    if (e.key === 'Tab' && !activeTab.readOnly) {
      e.preventDefault();
      const ta = e.currentTarget;
      const indent = activeTab.ext === '.py' ? '    ' : '  ';
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = activeTab.content.slice(0, start) + indent + activeTab.content.slice(end);
      setOpenTabs((prev) =>
        prev.map((t) => (t.path === activeTab.path ? { ...t, content: next } : t)),
      );
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + indent.length;
        updateCursorPos(ta);
      });
    }
  };

  const toggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const renderTree = (nodes: IdeTreeNode[], depth = 0): React.ReactNode => {
    return nodes.map((node) => {
      const isExpanded = expandedDirs.has(node.path);
      const isSelected = activeTabPath === node.path;
      return (
        <div key={node.path}>
          <div
            onClick={() => (node.is_directory ? toggleDir(node.path) : openFileInEditor(node.path))}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            className={`group flex cursor-pointer items-center justify-between gap-1.5 pr-2 py-1 text-[12px] transition-colors ${
              isSelected
                ? 'bg-[var(--surface-3)] text-[var(--text)]'
                : 'text-[var(--text-2)] hover:bg-[var(--surface-1)] hover:text-[var(--text)]'
            }`}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {node.is_directory ? (
                <>
                  {isExpanded ? <ChevronDown size={13} className="shrink-0" /> : <ChevronRight size={13} className="shrink-0" />}
                  <Folder size={13} className="shrink-0 text-solar-400" />
                </>
              ) : (
                <>
                  <span className="w-[13px] shrink-0" />
                  <FileText size={13} className="shrink-0 text-[var(--text-3)]" />
                </>
              )}
              <span className="truncate">{node.name}</span>
            </div>

            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
              {node.runnable && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRunFile(node.path);
                  }}
                  title={`Run ${node.name}`}
                  className="flex h-5 w-5 items-center justify-center rounded text-acid-400 hover:bg-[var(--surface-3)]"
                >
                  <Play size={11} />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => handleDeleteNode(node, e)}
                title={`Delete ${node.name}`}
                className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-3)] hover:bg-[var(--surface-3)] hover:text-flare-400"
              >
                <Trash2 size={11} />
              </button>
            </div>
          </div>
          {node.is_directory && isExpanded && node.children && node.children.length > 0 && (
            <div>{renderTree(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });
  };

  if (!projectFolder) {
    return (
      <IdeWelcomeView
        workspaceRoot={workspaceRoot || workspaceDir}
        workspaceFolders={workspaceFolders}
        workspaceFiles={workspaceFiles}
        isLoadingFolders={isLoadingFolders}
        onRefreshFolders={fetchZenoWorkspaceFolders}
        onOpenFolderDialog={handleOpenFolderDialog}
        onOpenFileDialog={handleOpenFileDialog}
        onSelectFolder={handleSelectWorkspaceFolder}
        onSelectWorkspaceFile={async (filePath, rootPath) => {
          setOpenTabs([]);
          setActiveTabPath(null);
          setExpandedDirs(new Set());
          setProjectFolder(rootPath || workspaceDir);
          await openFileInEditor(filePath);
        }}
        onCreateNewProject={handleCreateNewProject}
      />
    );
  }

  const projectName = projectFolder.split(/[\\/]/).pop() || projectFolder;
  const lineCount = activeTab ? Math.max(1, activeTab.content.split('\n').length) : 0;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-transparent text-[var(--text)]">
      {/* Top IDE Toolbar */}
      <div
        data-mascot-floor="true"
        data-mascot-ceiling="true"
        className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--surface-1)] px-3"
      >
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-control border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-[12px]">
            <FolderOpen size={13} className="shrink-0 text-ember-400" />
            <span className="max-w-[160px] truncate font-semibold" title={projectFolder}>
              {projectName}
            </span>
          </div>

          <button
            type="button"
            onClick={handleOpenFolderDialog}
            title="Open another folder"
            className="flex h-7 items-center gap-1.5 rounded-control border border-[var(--line)] px-2.5 text-[12px] text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <FolderOpen size={13} />
            <span className="hidden md:inline">Open Folder</span>
          </button>

          <button
            type="button"
            onClick={handleOpenFileDialog}
            title="Open a file"
            className="flex h-7 items-center gap-1.5 rounded-control border border-[var(--line)] px-2.5 text-[12px] text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <FileCode2 size={13} />
            <span className="hidden md:inline">Open File</span>
          </button>

          <button
            type="button"
            onClick={handleCloseProject}
            title="Close folder and return to Welcome screen"
            className="flex h-7 items-center gap-1 rounded-control border border-[var(--line)] px-2 text-[12px] text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <LogOut size={12} />
            <span className="hidden lg:inline">Close</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {activeTab && !activeTab.readOnly && (
            <button
              type="button"
              onClick={handleSaveActive}
              disabled={!activeIsDirty || isSaving}
              title="Save active file (Ctrl+S)"
              className="flex h-7 items-center gap-1.5 rounded-control border border-[var(--line)] px-2.5 text-[12px] text-[var(--text)] hover:bg-[var(--surface-2)] disabled:opacity-35"
            >
              {justSavedPath === activeTab.path ? <Check size={13} className="text-acid-400" /> : <Save size={13} />}
              <span>{justSavedPath === activeTab.path ? 'Saved' : 'Save'}</span>
            </button>
          )}

          {activeTab && activeIsRunnable && (
            <button
              type="button"
              onClick={() => handleRunFile(activeTab.path)}
              title={`Run ${activeTab.name}`}
              className="flex h-7 items-center gap-1.5 rounded-control border border-acid-500/40 bg-acid-950/40 px-2.5 text-[12px] font-medium text-acid-300 hover:bg-acid-900/50"
            >
              <Play size={12} />
              <span>Run</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleGladiolusTest}
            disabled={isRunningGladiolus}
            title="ZenoGladiolus: Write and run automated tests for your code"
            className="flex h-7 items-center gap-1.5 rounded-control border border-ember-500/40 bg-ember-950/50 px-2.5 text-[12px] font-semibold text-ember-300 hover:bg-ember-900/50 disabled:opacity-50"
          >
            <ShieldCheck size={13} />
            <span>{isRunningGladiolus ? 'Testing...' : 'Test'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBottomPanel((v) => !v)}
            title="Toggle Terminal & Output"
            className={`flex h-7 items-center gap-1.5 rounded-control border px-2.5 text-[12px] ${
              showBottomPanel
                ? 'border-[var(--line-strong)] bg-[var(--surface-2)] text-[var(--text)]'
                : 'border-[var(--line)] text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            <TerminalIcon size={13} />
            <span className="hidden sm:inline">Terminal</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAgentPanel((v) => !v)}
            title="Toggle ZenoThistle Coding Agent"
            className={`flex h-7 items-center gap-1.5 rounded-control border px-2.5 text-[12px] ${
              showAgentPanel
                ? 'border-[var(--line-strong)] bg-[var(--surface-2)] text-[var(--text)]'
                : 'border-[var(--line)] text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            <Sparkles size={13} className="text-ember-400" />
            <span className="hidden sm:inline">ZenoThistle</span>
          </button>
        </div>
      </div>

      {ideNotice && (
        <div className="flex items-center justify-between border-b border-solar-500/30 bg-solar-950/40 px-3 py-1.5 text-[12px] text-solar-200">
          <span>{ideNotice}</span>
          <button type="button" onClick={() => setIdeNotice('')} className="text-solar-300 hover:text-white">
            <X size={13} />
          </button>
        </div>
      )}

      {/* Main Workspace Split */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left File Explorer */}
        <aside
          style={{ width: explorerWidth }}
          className="flex shrink-0 flex-col border-r border-[var(--line)] bg-[var(--bg)]"
        >
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--line)] px-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-2)]">
              Explorer
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCreateKind(createKind === 'file' ? null : 'file')}
                title="New File"
                className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <FilePlus size={13} />
              </button>
              <button
                type="button"
                onClick={() => setCreateKind(createKind === 'folder' ? null : 'folder')}
                title="New Folder"
                className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <FolderPlus size={13} />
              </button>
              <button
                type="button"
                onClick={() => fetchTree(projectFolder)}
                title="Refresh Explorer"
                className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <RefreshCw size={12} className={isLoadingTree ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {createKind && (
            <form onSubmit={handleCreateExplorerItem} className="border-b border-[var(--line)] bg-[var(--surface-1)] p-2">
              <input
                type="text"
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                placeholder={createKind === 'file' ? 'e.g. app.py or src/main.ts' : 'e.g. utils'}
                autoFocus
                className="w-full rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1 text-[12px] text-[var(--text)] outline-none focus:border-ember-400"
              />
            </form>
          )}

          {explorerError && (
            <div className="border-b border-[var(--line)] px-3 py-1.5 text-[11px] text-flare-400">
              {explorerError}
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {treeNodes.length === 0 ? (
              <div className="px-3 py-6 text-center text-[11px] text-[var(--text-3)]">
                {isLoadingTree ? 'Loading files...' : 'Empty folder'}
              </div>
            ) : (
              renderTree(treeNodes)
            )}
          </div>
        </aside>

        {/* Explorer Resize Handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          onMouseDown={(e) => {
            e.preventDefault();
            startResize('x', e.clientX, explorerWidth, 170, 440, false, setExplorerWidth);
          }}
          className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-ember-500/50"
        />

        {/* Center Editor + Bottom Terminal */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Open Editor Tabs */}
          {openTabs.length > 0 && (
            <div className="flex h-9 shrink-0 items-center overflow-x-auto border-b border-[var(--line)] bg-[var(--surface-1)]">
              {openTabs.map((tab) => {
                const isTabActive = tab.path === activeTabPath;
                const isDirty = tab.content !== tab.savedContent;
                return (
                  <div
                    key={tab.path}
                    onClick={() => setActiveTabPath(tab.path)}
                    className={`group flex h-full cursor-pointer items-center gap-2 border-r border-[var(--line)] px-3 text-[12px] transition-colors ${
                      isTabActive
                        ? 'bg-[var(--bg)] text-[var(--text)]'
                        : 'text-[var(--text-2)] hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    <span className="max-w-[140px] truncate font-mono">{tab.name}</span>
                    {isDirty && <span className="h-1.5 w-1.5 rounded-full bg-ember-400" title="Unsaved changes" />}
                    <button
                      type="button"
                      onClick={(e) => handleCloseTab(tab.path, e)}
                      className="rounded p-0.5 text-[var(--text-3)] opacity-70 hover:bg-[var(--surface-3)] hover:text-[var(--text)] hover:opacity-100"
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Code Editor Surface */}
          <div className="flex min-h-0 flex-1 overflow-hidden bg-[var(--bg)]">
            {activeTab ? (
              <div className="flex h-full w-full overflow-hidden">
                <div
                  ref={gutterRef}
                  aria-hidden="true"
                  className="select-none overflow-hidden border-r border-[var(--line)] bg-[var(--surface-1)] px-3 py-3 text-right font-mono text-[12px] leading-[21px] text-[var(--text-3)]"
                >
                  {Array.from({ length: lineCount }, (_, i) => (
                    <div key={i + 1}>{i + 1}</div>
                  ))}
                </div>
                <div className="relative min-w-0 flex-1 overflow-hidden">
                  <pre
                    ref={highlightRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre p-3 font-mono text-[13px] leading-[21px] text-[var(--text)]"
                  >
                    {highlightCodeLine(activeTab.content, activeTab.ext, isLightTheme)}
                    {activeTab.content.endsWith('\n') ? ' ' : ''}
                  </pre>
                  <textarea
                    ref={textareaRef}
                    value={activeTab.content}
                    readOnly={activeTab.readOnly}
                    spellCheck={false}
                    wrap="off"
                    onChange={(e) => {
                      const val = e.target.value;
                      pendingEditorSelectionRef.current = {
                        path: activeTab.path,
                        start: e.currentTarget.selectionStart,
                        end: e.currentTarget.selectionEnd,
                      };
                      setOpenTabs((prev) =>
                        prev.map((t) => (t.path === activeTab.path ? { ...t, content: val } : t)),
                      );
                      updateCursorPos(e.target);
                    }}
                    onClick={(e) => updateCursorPos(e.currentTarget)}
                    onKeyUp={(e) => updateCursorPos(e.currentTarget)}
                    onKeyDown={handleEditorKeyDown}
                    onScroll={(e) => {
                      if (gutterRef.current) {
                        gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                      }
                      if (highlightRef.current) {
                        highlightRef.current.scrollTop = e.currentTarget.scrollTop;
                        highlightRef.current.scrollLeft = e.currentTarget.scrollLeft;
                      }
                    }}
                    className={`relative z-10 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent p-3 font-mono text-[13px] leading-[21px] text-transparent outline-none selection:bg-sky-500/30 ${
                      isLightTheme ? 'caret-black' : 'caret-white'
                    }`}
                  />
                </div>
              </div>
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-[var(--text-3)]">
                <FileCode2 size={28} className="opacity-40" />
                <div className="text-[13px] font-medium text-[var(--text-2)]">
                  Select a file from the Explorer or create a new file
                </div>
                <div className="text-[11px]">
                  Shortcuts: Ctrl+S to save • Click ▶ on runnable files to execute • Click Test for ZenoGladiolus
                </div>
              </div>
            )}
          </div>

          {/* Bottom Terminal & Output Panel */}
          {showBottomPanel && (
            <>
              <div
                role="separator"
                aria-orientation="horizontal"
                onMouseDown={(e) => {
                  e.preventDefault();
                  startResize('y', e.clientY, terminalHeight, 140, 480, true, setTerminalHeight);
                }}
                className="h-1 shrink-0 cursor-row-resize bg-transparent transition-colors hover:bg-ember-500/50"
              />
              <IdeTerminalPanel
                height={terminalHeight}
                isLightTheme={isLightTheme}
                activeSubTab={bottomSubTab}
                onChangeSubTab={setBottomSubTab}
                pane1={{
                  cwd: terminalCwd,
                  blocks: terminalBlocks,
                  isProcessRunning: activeTermSessionId !== null,
                } as TerminalPaneState}
                pane2={
                  splitOpen
                    ? ({
                        cwd: terminalCwd2,
                        blocks: terminalBlocks2,
                        isProcessRunning: activeTermSessionId2 !== null,
                      } as TerminalPaneState)
                    : null
                }
                onSplitTerminal={() => {
                  setSplitOpen(true);
                  setTerminalCwd2(terminalCwd);
                }}
                onCloseSplitTerminal={async () => {
                  if (activeTermSessionId2) {
                    await api.ide.terminalInterrupt(activeTermSessionId2);
                    setActiveTermSessionId2(null);
                  }
                  setSplitOpen(false);
                }}
                onRunCommand={handleRunTerminalCommand}
                onSendInput={handleSendTerminalInput}
                onInterrupt={handleInterruptTerminal}
                onClearTerminal={(paneIdx) =>
                  paneIdx === 0 ? setTerminalBlocks([]) : setTerminalBlocks2([])
                }
                runOutput={runOutput}
                onOpenTestFile={(fp) => openFileInEditor(fp)}
                onClose={() => setShowBottomPanel(false)}
              />
            </>
          )}

          {/* IDE Status Bar */}
          <div
            data-mascot-floor="true"
            className="flex h-6 shrink-0 items-center justify-between border-t border-[var(--line)] bg-[var(--surface-1)] px-3 text-[11px] text-[var(--text-3)]"
          >
            <div className="flex items-center gap-3">
              <span>Thistle Editor</span>
              {activeTab && (
                <span>
                  Ln {cursorPos.line}, Col {cursorPos.col}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              {activeTab && <span>{detectLanguageLabel(activeTab.ext)}</span>}
              <span>UTF-8</span>
            </div>
          </div>
        </div>

        {/* Right ZenoThistle Coding Agent Panel */}
        {showAgentPanel && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={(e) => {
                e.preventDefault();
                startResize('x', e.clientX, agentWidth, 260, 560, true, setAgentWidth);
              }}
              className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-ember-500/50"
            />
            <IdeAgentPanel
              width={agentWidth}
              projectFolder={projectFolder}
              activeFilePath={activeTab?.path || null}
              activeFileName={activeTab?.name || null}
              activeFileContent={activeTab?.content || ''}
              activeModel={activeModel}
              apiKey={apiKey}
              messages={agentMessages}
              isSending={isAgentSending}
              liveEvents={agentLiveEvents}
              onSend={handleAgentSend}
              onStop={() => api.assistant.stopGeneration()}
              onClear={() => setAgentMessages([])}
              onClose={() => setShowAgentPanel(false)}
              onOpenTouchedFile={(fp) => openFileInEditor(fp)}
              onSaveEdit={handleSaveAiEdit}
              onUndoEdit={handleUndoAiEdit}
            />
          </>
        )}
      </div>
    </div>
  );
};
