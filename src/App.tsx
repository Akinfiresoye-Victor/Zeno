import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  NavigationTab,
  AssistantThread,
  ApiKeySlot,
  SystemTelemetry,
  ConnectionMode,
  OllamaScanResult,
} from './types';
import { api } from './services/api';
import { projectsApi } from './services/projectsApi';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { SplitWorkspacePane } from './components/layout/SplitWorkspacePane';
import { UltraTimingOverlay } from './components/layout/UltraTimingOverlay';
import { AssistantPage } from './pages/AssistantPage';
import { ThistleIdePage } from './pages/ThistleIdePage';
import { FilesPage } from './pages/FilesPage';
import { ToolsPage } from './pages/ToolsPage';
import { MemoryPage } from './pages/MemoryPage';
import { MascotPage } from './pages/MascotPage';
import { ThistleMiniPage } from './pages/ThistleMiniPage';
import { SettingsPage } from './pages/SettingsPage';
import { HelpPage } from './pages/HelpPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { StudyPage } from './pages/StudyPage';
import { FileViewerModal } from './components/common/FileViewerModal';
import { MascotProvider } from './components/mascot/MascotProvider';
import { MascotOverlay } from './components/mascot/MascotOverlay';
import { ThemeStage } from './scenes/ThemeStage';
import { StudyToolsProvider } from './context/StudyToolsContext';
import { TimerWidget } from './components/study/TimerWidget';
import { FocusModeBanner } from './components/study/FocusModeBanner';
import { AssessmentSetupModal } from './components/study/AssessmentSetupModal';
import { AssessmentRunner } from './components/study/AssessmentRunner';
import { AssessmentResults } from './components/study/AssessmentResults';
import { MermaidTool } from './components/study/MermaidTool';
import { FlashcardsTool } from './components/study/FlashcardsTool';
import { SummaryTool } from './components/study/SummaryTool';
import { ScratchpadTool } from './components/study/ScratchpadTool';
import { StudyStatsDashboard } from './components/study/StudyStatsDashboard';
import { mascotBus } from './mascot/bus';
import { mascotContext } from './mascot/context';
import { isTheme } from './ui/theme';
import { getPerformanceMode, isLiteEnabled, setPerformanceMode, useLiteMode, usePerformanceMode } from './ui/lite';

const PROVIDER_MODELS: Record<string, string[]> = {
  Gemini: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
  'Anthropic Claude': ['claude-3-5-sonnet-20241022', 'claude-3-5-haiku-20241022', 'claude-3-opus-20240229'],
  OpenRouter: [
    'openrouter/google/gemini-2.5-flash',
    'openrouter/anthropic/claude-3.5-sonnet',
    'openrouter/meta-llama/llama-3.3-70b-instruct',
  ],
  OpenAI: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
  Groq: ['llama-3.3-70b-versatile', 'mixtral-8x7b-32768'],
};

export default function App() {
  const [activeTab, setActiveTab] = useState<NavigationTab>('assistant');

  const [apiKeySlots, setApiKeySlots] = useState<ApiKeySlot[]>([
    { id: 'slot-1', provider: 'Gemini', key: '' },
    { id: 'slot-2', provider: 'Anthropic Claude', key: '' },
    { id: 'slot-3', provider: 'OpenRouter', key: '' },
    { id: 'slot-4', provider: 'OpenAI', key: '' },
    { id: 'slot-5', provider: 'Groq', key: '' },
  ]);

  const [workspaceDir, setWorkspaceDir] = useState<string>('~/Documents/ZenoWorkspace');
  const [isGenerating, setIsGenerating] = useState(false);

  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('api');
  const [ollamaHost, setOllamaHost] = useState<string>('http://127.0.0.1:11434');
  const [ollamaAutoOptimize, setOllamaAutoOptimize] = useState<boolean>(true);
  const [ollamaScan, setOllamaScan] = useState<OllamaScanResult | null>(null);

  const apiAvailableModels = useMemo(() => {
    const list: string[] = [];
    apiKeySlots.forEach((slot) => {
      if (slot.key && slot.key.trim().length > 0) {
        const provModels = PROVIDER_MODELS[slot.provider] || [];
        provModels.forEach((m) => {
          if (!list.includes(m)) list.push(m);
        });
      }
    });
    return list.length > 0 ? list : ['gemini-3.5-flash-lite'];
  }, [apiKeySlots]);

  const ollamaAvailableModels = useMemo(() => {
    if (!ollamaScan?.models?.length) return [];
    return ollamaScan.models.map((m) => `ollama:${m.name}`);
  }, [ollamaScan]);

  const availableModels = useMemo(() => {
    if (connectionMode === 'ollama' && ollamaAvailableModels.length > 0) {
      return ollamaAvailableModels;
    }
    return apiAvailableModels;
  }, [connectionMode, ollamaAvailableModels, apiAvailableModels]);

  const [activeModel, setActiveModel] = useState<string>('gemini-3.5-flash-lite');

  useEffect(() => {
    if (availableModels.length > 0 && !availableModels.includes(activeModel)) {
      setActiveModel(availableModels[0]);
    }
  }, [availableModels, activeModel]);
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [threads, setThreads] = useState<AssistantThread[]>([]);
  const [threadsLoaded, setThreadsLoaded] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState<string>('');
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [isStudyImmersive, setIsStudyImmersive] = useState(false);
  const [startupError, setStartupError] = useState('');
  const [viewerPath, setViewerPath] = useState<string | null>(null);
  const [pendingToolAttach, setPendingToolAttach] = useState<string | null>(null);
  const [filesRefreshKey, setFilesRefreshKey] = useState(0);
  const [isGlobalSplit, setIsGlobalSplit] = useState<boolean>(() => {
    try {
      return localStorage.getItem('zeno-global-split-open') === 'true';
    } catch {
      return false;
    }
  });
  const [globalSplitRatio, setGlobalSplitRatio] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('zeno-global-split-ratio'));
      return Number.isFinite(saved) && saved >= 0.25 && saved <= 0.75 ? saved : 0.55;
    } catch {
      return 0.55;
    }
  });
  const [isDraggingGlobalSplit, setIsDraggingGlobalSplit] = useState(false);
  const mainSplitRef = useRef<HTMLElement>(null);
  const liteMode = useLiteMode();
  const perfMode = usePerformanceMode();
  const isIdeDisabled = perfMode === 'low';

  useEffect(() => {
    if (isIdeDisabled && activeTab === 'ide') {
      setActiveTab('assistant');
    }
  }, [isIdeDisabled, activeTab]);

  useEffect(() => {
    mascotContext.setPage(activeTab);
    mascotBus.emit({ type: 'page_changed', page: activeTab });
  }, [activeTab]);

  useEffect(() => {
    mascotContext.setWorkspaceName(workspaceDir);
  }, [workspaceDir]);

  useEffect(() => {
    try {
      localStorage.setItem('zeno-global-split-open', String(isGlobalSplit));
    } catch {}
  }, [isGlobalSplit]);

  useEffect(() => {
    try {
      localStorage.setItem('zeno-global-split-ratio', String(globalSplitRatio));
    } catch {}
  }, [globalSplitRatio]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        setIsGlobalSplit((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const waitForBridge = (): Promise<boolean> =>
      new Promise((resolve) => {
        if ((window as any).pywebview?.api) return resolve(true);
        let attempts = 0;
        const poll = setInterval(() => {
          attempts++;
          if ((window as any).pywebview?.api) {
            clearInterval(poll);
            resolve(true);
          } else if (attempts > 20) {
            clearInterval(poll);
            resolve(false);
          }
        }, 150);
      });

    const init = async () => {
      await waitForBridge();

      try {
        const savedTheme = localStorage.getItem('zeno-theme');
        if (isTheme(savedTheme)) {
          (window as any).pywebview?.api?.set_window_theme?.({ theme: savedTheme }).catch(() => {});
        }
        setPerformanceMode(getPerformanceMode());
        if (isLiteEnabled()) {
          (window as any).pywebview?.api?.set_lite_mode?.({ enabled: true }).catch(() => {});
        }
      } catch {}

      try {
        const loadedThreads = await api.assistant.getThreads();
        const nonEmpty = Array.isArray(loadedThreads)
          ? loadedThreads.filter((t) =>
              (Array.isArray(t.messages) && t.messages.length > 0)
              || Boolean(t.project_id)
              || t.source === 'study'
            )
          : [];
        setThreads(nonEmpty);
        // Always start on a fresh standby chat without saving an empty conversation
        setActiveThreadId('');
      } catch (err: any) {
        setStartupError(`Could not load conversations: ${err.message}`);
      } finally {
        setThreadsLoaded(true);
      }

      try {
        const telem = await api.settings.getSystemStatus();
        if (telem) setTelemetry(telem);
      } catch (err: any) {
        console.error('Could not load system telemetry:', err);
      }

      try {
        const settings = await api.settings.loadAllSettings();
        if (settings) {
          if (Array.isArray(settings.apiKeySlots) && settings.apiKeySlots.length > 0) {
            setApiKeySlots(
              settings.apiKeySlots.map((s: Partial<ApiKeySlot>, idx: number) => ({
                id: s.id || `slot-${idx + 1}`,
                provider: (s.provider as ApiKeySlot['provider']) || 'Gemini',
                key: s.key || '',
              })),
            );
          } else if (settings.keys) {
            setApiKeySlots([
              { id: 'slot-1', provider: 'Gemini', key: settings.keys['Gemini'] || '' },
              { id: 'slot-2', provider: 'Anthropic Claude', key: settings.keys['Anthropic Claude'] || '' },
              { id: 'slot-3', provider: 'OpenRouter', key: settings.keys['OpenRouter'] || '' },
              { id: 'slot-4', provider: 'OpenAI', key: settings.keys['OpenAI'] || '' },
              { id: 'slot-5', provider: 'Groq', key: settings.keys['Groq'] || '' },
            ]);
          }
          if (settings.defaultModel) {
            setActiveModel(settings.defaultModel);
          }
          if (settings.defaultWorkspace) {
            setWorkspaceDir(settings.defaultWorkspace);
          }
          const savedMode: ConnectionMode = settings.connectionMode === 'ollama' ? 'ollama' : 'api';
          setConnectionMode(savedMode);
          if (settings.ollamaHost) setOllamaHost(settings.ollamaHost);
          if (typeof settings.ollamaAutoOptimize === 'boolean') setOllamaAutoOptimize(settings.ollamaAutoOptimize);
          if (savedMode === 'ollama') {
            api.ollama.connectAndScan({
              host: settings.ollamaHost || 'http://127.0.0.1:11434',
              model: settings.ollamaActiveModel || settings.defaultModel || '',
              autoOptimize: settings.ollamaAutoOptimize !== false,
            }).then((scan) => {
              setOllamaScan(scan);
              if (scan.activeModel && (!settings.defaultModel || !String(settings.defaultModel).startsWith('ollama:'))) {
                setActiveModel(scan.activeModel);
              }
            }).catch(() => {});
          }
        }
      } catch (err: any) {
        setStartupError((current) => current || `Could not load saved settings: ${err.message}`);
      }
    };
    init();

    const fetchTelem = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const telem = await api.settings.getSystemStatus();
        if (telem) setTelemetry(telem);
      } catch {}
    };

    const intervalMs = liteMode ? 60000 : 15000;
    const interval = setInterval(fetchTelem, intervalMs);
    const onVisibilityChange = () => {
      if (!document.hidden) fetchTelem();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [liteMode]);

  // Global external link interceptor: prevents PyWebView from navigating in-app
  useEffect(() => {
    const handleLinkClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const anchor = target.closest('a') as HTMLAnchorElement | null;
      if (!anchor) return;

      const href = anchor.getAttribute('href') || '';
      if (!href.startsWith('http://') && !href.startsWith('https://')) return;

      e.preventDefault();
      e.stopPropagation();

      const pyapi = (window as any).pywebview?.api;
      if (pyapi && typeof pyapi.open_url === 'function') {
        pyapi.open_url(href);
      } else {
        window.open(href, '_blank', 'noopener,noreferrer');
      }
    };

    document.addEventListener('click', handleLinkClick, true);
    return () => document.removeEventListener('click', handleLinkClick, true);
  }, []);

  const activeProvider = activeModel.toLowerCase().startsWith('claude')
    ? 'Anthropic Claude'
    : activeModel.toLowerCase().startsWith('openrouter/')
      ? 'OpenRouter'
      : /^(gpt|o3)/i.test(activeModel)
        ? 'OpenAI'
        : /^(llama|mixtral)/i.test(activeModel)
          ? 'Groq'
          : 'Gemini';
  const chatApiKey = apiKeySlots.find((slot) => slot.provider === activeProvider && slot.key.trim())?.key || '';
  const geminiApiKey = apiKeySlots.find((slot) => slot.provider === 'Gemini' && slot.key.trim())?.key || '';
  const memoryModel = activeModel.toLowerCase().startsWith('gemini-')
    ? activeModel
    : 'gemini-3.5-flash-lite';
  const immersiveStudy = activeTab === 'study' && isStudyImmersive;

  const handleSelectThread = (threadId: string) => {
    setActiveThreadId(threadId);
    const thread = threads.find((item) => item.id === threadId);
    if (thread) setActiveProjectId(thread.project_id || null);
  };

  const handleCreateThread = () => {
    // Switch to a fresh standby chat; it is only saved once a message is sent.
    setActiveThreadId('');
  };

  const handleDeleteThread = async (threadId: string) => {
    try {
      await api.assistant.deleteThread(threadId);
      const updated = threads.filter((t) => t.id !== threadId);

      const scopedThreads = updated.filter((thread) =>
        activeProjectId ? thread.project_id === activeProjectId : !thread.project_id
      );
      if (activeThreadId === threadId) {
        setActiveThreadId(scopedThreads[0]?.id || '');
      }
      if (updated.length === 0) {
        const created = await api.assistant.createThread('New Conversation');
        setThreads([created]);
        setActiveThreadId(created.id);
        setActiveProjectId(null);
        return;
      }

      setThreads(updated);
    } catch (err: any) {
      setStartupError(`Could not delete conversation: ${err.message}`);
    }
  };

  const handleCreateStudyThread = async (title: string, projectId: string | null): Promise<AssistantThread> => {
    const created = await api.assistant.createThread(title, 'study');
    const thread: AssistantThread = {
      ...created,
      source: 'study',
      project_id: projectId || undefined,
    };
    if (projectId) await projectsApi.linkThread(projectId, thread.id);
    setThreads((current) => [thread, ...current.filter((item) => item.id !== thread.id)]);
    return thread;
  };

  const handleUpdateStudyThread = async (thread: AssistantThread): Promise<AssistantThread> => {
    const saved = await api.assistant.updateThread(thread.id, {
      ...thread,
      source: 'study',
      updated_at: new Date().toISOString(),
      last_activity: Date.now() / 1000,
    });
    setThreads((current) => current.map((item) => item.id === saved.id ? saved : item));
    return saved;
  };

  const handleDeleteStudyThread = async (thread: AssistantThread): Promise<void> => {
    if (thread.project_id) await projectsApi.unlinkThread(thread.project_id, thread.id);
    if (!await api.assistant.deleteThread(thread.id)) {
      throw new Error('Conversation could not be found in saved chats.');
    }
    setThreads((current) => current.filter((item) => item.id !== thread.id));
  };

  const handleSaveApiKeySlots = async (slots: ApiKeySlot[]) => {
    const saved = await api.settings.saveApiKeys(
      slots.map((s) => ({ id: s.id, provider: s.provider, key: s.key }))
    );
    if (!saved) throw new Error('API keys could not be saved.');
    setApiKeySlots(slots);
  };

  const handleSaveWorkspaceDir = async (dir: string) => {
    const saved = await api.settings.saveWorkspaceDir(dir);
    if (!saved) throw new Error('Workspace directory could not be saved.');
    setWorkspaceDir(dir);
  };

  const handleSelectActiveModel = async (m: string) => {
    if (isGenerating) return;
    const previousModel = activeModel;
    setActiveModel(m);
    try {
      await api.settings.saveActiveModel(m);
      if (m.startsWith('ollama:')) {
        await api.settings.saveSettings({ ollamaActiveModel: m });
      }
    } catch (err: any) {
      setActiveModel(previousModel);
      setStartupError(`Could not save active model: ${err.message}`);
    }
  };

  const applyOllamaProfileToApp = async (optimization?: OllamaScanResult['optimization'] | null) => {
    if (!optimization || !ollamaAutoOptimize) return;
    try {
      if (!localStorage.getItem('zeno-pre-ollama-perf-mode')) {
        localStorage.setItem('zeno-pre-ollama-perf-mode', getPerformanceMode());
      }
    } catch {}
    const mode = optimization.recommended_perf_mode;
    setPerformanceMode(mode);
    await api.ollama.applyOptimization(mode).catch(() => {});
    if (optimization.app_tweaks) {
      await api.settings.saveSettings({
        maxOutputTokens: optimization.app_tweaks.max_output_tokens,
        maxFileReadChars: optimization.app_tweaks.max_file_read_chars,
      }).catch(() => {});
    }
  };

  const revertAppSettingsForApi = async () => {
    let restored: 'low' | 'medium' | 'high' | 'ultra' = 'high';
    try {
      const saved = localStorage.getItem('zeno-pre-ollama-perf-mode');
      if (saved === 'low' || saved === 'medium' || saved === 'high' || saved === 'ultra') {
        restored = saved;
      }
      localStorage.removeItem('zeno-pre-ollama-perf-mode');
    } catch {}
    setPerformanceMode(restored);
    await api.ollama.applyOptimization(restored).catch(() => {});
    await api.settings.saveSettings({
      maxOutputTokens: 4096,
      maxFileReadChars: 20000,
    }).catch(() => {});
  };

  const handleChangeConnectionMode = async (nextMode: ConnectionMode) => {
    if (isGenerating) return;
    setConnectionMode(nextMode);
    try {
      await api.settings.saveSettings({ connectionMode: nextMode });
      if (nextMode === 'ollama') {
        let scan = ollamaScan;
        if (!scan) {
          scan = await api.ollama.connectAndScan({
            host: ollamaHost,
            model: activeModel,
            autoOptimize: ollamaAutoOptimize,
          }).catch(() => null);
          if (scan) setOllamaScan(scan);
        }
        if (scan?.status?.running && scan.models.length > 0) {
          const target = scan.activeModel || `ollama:${scan.models[0].name}`;
          if (!activeModel.startsWith('ollama:')) {
            await handleSelectActiveModel(target);
          }
          await applyOllamaProfileToApp(scan.optimization);
        } else {
          setActiveTab('settings');
        }
      } else {
        if (activeModel.startsWith('ollama:')) {
          await handleSelectActiveModel(apiAvailableModels[0]);
        }
        await revertAppSettingsForApi();
      }
    } catch (err: any) {
      setStartupError(`Could not switch connection mode: ${err.message}`);
    }
  };

  const handleOllamaScanComplete = (result: OllamaScanResult) => {
    setOllamaScan(result);
    if (connectionMode === 'ollama' && result.activeModel && !activeModel.startsWith('ollama:')) {
      void handleSelectActiveModel(result.activeModel);
    }
  };

  const handleAskZenoOllamaHelp = (prompt: string) => {
    setPendingToolAttach(prompt);
    setActiveTab('assistant');
  };

  return (
    <StudyToolsProvider>
    <MascotProvider>
    {/* Pure black shell. No select-none here: text stays selectable and
        index.css makes only buttons, nav and labels non-selectable. */}
    <div className="relative flex h-screen w-screen overflow-hidden bg-black text-white font-sans">
      {!immersiveStudy && <ThemeStage minimal={activeTab === 'study' || activeTab === 'ide'} />}
      <div className="relative z-10 flex min-w-0 flex-1 overflow-hidden">
      {!immersiveStudy && <Sidebar activeTab={activeTab} onSelectTab={setActiveTab} />}

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {!immersiveStudy && <Header
          activeTab={activeTab}
          activeModel={activeModel}
          availableModels={availableModels}
          onChangeModel={(m) => {
            if (isGenerating) return;
            void handleSelectActiveModel(m);
            if (m.startsWith('ollama:')) {
              void api.ollama.getOptimization({
                model: m,
                host: ollamaHost,
                autoOptimize: ollamaAutoOptimize,
              }).then(async (res) => {
                if (res?.optimization) {
                  setOllamaScan((prev) => prev ? { ...prev, activeModel: m, optimization: res.optimization } : prev);
                  await applyOllamaProfileToApp(res.optimization);
                }
              }).catch(() => {});
            } else {
              void revertAppSettingsForApi();
            }
          }}
          isModelLocked={isGenerating}
          connectionMode={connectionMode}
          onToggleConnectionMode={() =>
            void handleChangeConnectionMode(connectionMode === 'ollama' ? 'api' : 'ollama')
          }
          telemetry={telemetry}
          isSplitOpen={isGlobalSplit}
          onToggleSplit={() => setIsGlobalSplit((v) => !v)}
          onOpenSafety={() => setActiveTab('settings')}
        />}

        {startupError && !immersiveStudy && (
          <div
            role="alert"
            className="flex items-start justify-between gap-4 border-b border-flare-500/40 bg-flare-950/70 px-5 py-2.5 text-[13px] text-flare-200"
          >
            <span className="min-w-0 break-words">{startupError}</span>
            <button
              type="button"
              onClick={() => setStartupError('')}
              className="shrink-0 rounded-control px-2 py-0.5 text-flare-200/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        <main
          id="main"
          ref={mainSplitRef}
          className={`flex min-w-0 flex-1 overflow-hidden ${isDraggingGlobalSplit ? 'select-none' : ''}`}
        >
          <div
            className="flex min-w-0 flex-1 overflow-hidden"
            style={isGlobalSplit && !immersiveStudy ? { flex: globalSplitRatio } : undefined}
          >
          <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'assistant' ? '' : 'hidden'}`}>
            <AssistantPage
              threads={threads}
              activeThreadId={activeThreadId}
              onSelectThread={handleSelectThread}
              onCreateThread={handleCreateThread}
              onDeleteThread={handleDeleteThread}
              onUpdateThreads={(updated) => setThreads(updated)}
              activeModel={activeModel}
              apiKey={chatApiKey}
              onSendingChange={setIsGenerating}
              pendingToolAttach={pendingToolAttach}
              onConsumedPendingTool={() => setPendingToolAttach(null)}
              projectId={activeProjectId}
              onExitProject={() => {
                setActiveProjectId(null);
                setActiveThreadId('');
              }}
            />
          </div>

          <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'projects' ? '' : 'hidden'}`}>
            <ProjectsPage
              isActive={activeTab === 'projects'}
              onOpenChat={async (projectId, threadId) => {
                if (threadId) {
                  setActiveProjectId(projectId);
                  setActiveThreadId(threadId);
                  setActiveTab('assistant');
                  await projectsApi.update(projectId, { last_opened_at: Date.now() / 1000 });
                  return;
                }
                const thread = await api.assistant.createThread('New project conversation');
                const tagged = { ...thread, project_id: projectId };
                const updated = [tagged, ...threads.filter((item) => item.id !== tagged.id)];
                setThreads(updated);
                setActiveProjectId(projectId);
                setActiveThreadId(tagged.id);
                await projectsApi.linkThread(projectId, tagged.id);
                await projectsApi.update(projectId, { last_opened_at: Date.now() / 1000 });
                setActiveTab('assistant');
              }}
              onOpenFile={(path) => setViewerPath(path)}
            />
          </div>

          <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'study' ? '' : 'hidden'}`}>
            <StudyPage
              activeModel={activeModel}
              apiKey={chatApiKey}
              projectId={activeProjectId}
              isImmersive={isStudyImmersive}
              onImmersiveChange={setIsStudyImmersive}
              threads={threads}
              threadsLoaded={threadsLoaded}
              onCreateConversation={handleCreateStudyThread}
              onUpdateConversation={handleUpdateStudyThread}
              onDeleteConversation={handleDeleteStudyThread}
            />
          </div>

          {!isIdeDisabled && (
            <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'ide' ? '' : 'hidden'}`}>
              <ThistleIdePage
                isActive={activeTab === 'ide'}
                activeModel={activeModel}
                apiKey={chatApiKey}
                workspaceDir={workspaceDir}
              />
            </div>
          )}

          <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'files' ? '' : 'hidden'}`}>
            <FilesPage
              projectFolder={workspaceDir}
              projectName="Zeno Workspace"
              isActive={activeTab === 'files'}
              refreshTrigger={filesRefreshKey}
              onOpenFileViewer={(path) => setViewerPath(path)}
            />
          </div>

          <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'tools' ? '' : 'hidden'}`}>
            <ToolsPage
              onAttachToolInChat={(tool) => {
                setPendingToolAttach(tool.name);
                setActiveTab('assistant');
              }}
            />
          </div>

          <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'memory' ? '' : 'hidden'}`}>
            <MemoryPage apiKey={geminiApiKey} activeModel={memoryModel} />
          </div>

          <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'mascot' ? '' : 'hidden'}`}>
            <MascotPage />
          </div>

          <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'mini' ? '' : 'hidden'}`}>
            <ThistleMiniPage isActive={activeTab === 'mini'} />
          </div>

          <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'settings' ? '' : 'hidden'}`}>
            <SettingsPage
              apiKeySlots={apiKeySlots}
              onSaveApiKeySlots={handleSaveApiKeySlots}
              workspaceDir={workspaceDir}
              onSaveWorkspaceDir={handleSaveWorkspaceDir}
              activeModel={activeModel}
              onSelectModel={handleSelectActiveModel}
              connectionMode={connectionMode}
              onChangeConnectionMode={handleChangeConnectionMode}
              ollamaHost={ollamaHost}
              onChangeOllamaHost={setOllamaHost}
              ollamaAutoOptimize={ollamaAutoOptimize}
              onToggleOllamaAutoOptimize={(enabled) => {
                setOllamaAutoOptimize(enabled);
                void api.settings.saveSettings({ ollamaAutoOptimize: enabled });
              }}
              ollamaScan={ollamaScan}
              onOllamaScanComplete={handleOllamaScanComplete}
              isModelLocked={isGenerating}
              onAskZenoHelp={handleAskZenoOllamaHelp}
              onOpenHelp={() => setActiveTab('help')}
            />
          </div>

          <div className={`flex min-w-0 flex-1 overflow-hidden ${activeTab === 'help' ? '' : 'hidden'}`}>
            <HelpPage
              workspaceDir={workspaceDir}
              onNavigate={(tab) => setActiveTab(tab)}
              onToggleSplit={() => setIsGlobalSplit((v) => !v)}
            />
          </div>
          </div>

          {isGlobalSplit && !immersiveStudy && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize split view. Double-click to reset."
                aria-valuemin={25}
                aria-valuemax={75}
                aria-valuenow={Math.round(globalSplitRatio * 100)}
                tabIndex={0}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setIsDraggingGlobalSplit(true);
                }}
                onPointerMove={(e) => {
                  if (!isDraggingGlobalSplit || !mainSplitRef.current) return;
                  const rect = mainSplitRef.current.getBoundingClientRect();
                  if (rect.width <= 0) return;
                  const ratio = (e.clientX - rect.left) / rect.width;
                  setGlobalSplitRatio(Math.max(0.25, Math.min(0.75, ratio)));
                }}
                onPointerUp={(e) => {
                  setIsDraggingGlobalSplit(false);
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch {}
                }}
                onPointerCancel={() => setIsDraggingGlobalSplit(false)}
                onDoubleClick={() => setGlobalSplitRatio(0.55)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    setGlobalSplitRatio((r) => Math.max(0.25, r - 0.02));
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    setGlobalSplitRatio((r) => Math.min(0.75, r + 0.02));
                  } else if (e.key === 'Home') {
                    e.preventDefault();
                    setGlobalSplitRatio(0.55);
                  }
                }}
                style={{ background: 'var(--line)' }}
                className="w-1.5 shrink-0 cursor-col-resize transition-colors hover:bg-white/30"
              />
              <div
                className="flex min-w-0 overflow-hidden"
                style={{ flex: 1 - globalSplitRatio }}
              >
                <SplitWorkspacePane
                  workspaceDir={workspaceDir}
                  activeModel={activeModel}
                  apiKey={chatApiKey}
                  threads={threads}
                  onDeleteThread={handleDeleteThread}
                  onUpdateThreads={setThreads}
                  onFileSaved={() => setFilesRefreshKey((k) => k + 1)}
                  onCloseSplit={() => setIsGlobalSplit(false)}
                />
              </div>
            </>
          )}
        </main>
      </div>

      {viewerPath && (
        <FileViewerModal
          filePath={viewerPath}
          onClose={() => setViewerPath(null)}
          onFileSaved={() => setFilesRefreshKey((k) => k + 1)}
        />
      )}
      </div>
      {!immersiveStudy && <MascotOverlay />}
      <UltraTimingOverlay isUltra={perfMode === 'ultra'} />
      <TimerWidget />
      <FocusModeBanner />
      <AssessmentSetupModal activeModel={memoryModel} apiKey={geminiApiKey} />
      <AssessmentRunner activeModel={memoryModel} apiKey={geminiApiKey} />
      <AssessmentResults activeModel={memoryModel} apiKey={geminiApiKey} />
      <MermaidTool activeModel={memoryModel} apiKey={geminiApiKey} />
      <FlashcardsTool activeModel={memoryModel} apiKey={geminiApiKey} />
      <SummaryTool activeModel={memoryModel} apiKey={geminiApiKey} />
      <ScratchpadTool workspaceDir={workspaceDir} />
      <StudyStatsDashboard />
    </div>
    </MascotProvider>
    </StudyToolsProvider>
  );
}