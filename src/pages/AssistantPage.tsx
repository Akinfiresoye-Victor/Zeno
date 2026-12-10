import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { marked, Renderer } from 'marked';
import { mascotBus } from '../mascot/bus';
import {
  ArrowUp,
  Plus,
  Trash2,
  Bot,
  Copy,
  Check,
  Paperclip,
  FileCode,
  Camera,
  RotateCcw,
  X,
  Zap,
  Lightbulb,
  Brain,
  AlertCircle,
  ShieldCheck,
  Square,
  Pencil,
  Wrench,
  FolderOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Lock,
} from 'lucide-react';
import { useStudyTools } from '../context/StudyToolsContext';
import { AssistantThread, AssistantMessage, AttachedItem, ThinkingLevel, ScreenTarget, ToolCatalogItem } from '../types';
import { api } from '../services/api';
import { projectsApi } from '../services/projectsApi';
import { ScreenshotTargetModal } from '../components/common/ScreenshotTargetModal';
import { usePerformanceMode } from '../ui/lite';
import { renderStreamingMarkdown } from '../utils/markdown';

// Configure marked for safe external links and copyable code blocks
(() => {
  const escapeHtml = (str: string) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const renderer = new Renderer();
  renderer.link = ({ href, title, text }: { href: string; title?: string | null; text: string }) => {
    const safeHref = href || '';
    const titleAttr = title ? ` title="${title}"` : '';
    return `<a href="${safeHref}"${titleAttr} rel="noopener noreferrer">${text}</a>`;
  };
  renderer.code = ({ text, lang }: { text: string; lang?: string }) => {
    const language = (lang || 'code').trim();
    return (
      `<div class="code-block-wrap">` +
      `<div class="code-block-header">` +
      `<span>${escapeHtml(language)}</span>` +
      `<button type="button" class="code-copy-btn" aria-label="Copy code" title="Copy code">` +
      `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
      `<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>` +
      `<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>` +
      `</svg>` +
      `<span>Copy</span>` +
      `</button>` +
      `</div>` +
      `<pre><code>${escapeHtml(text)}</code></pre>` +
      `</div>`
    );
  };
  marked.use({ renderer });
})();

interface AssistantPageProps {
  threads: AssistantThread[];
  activeThreadId: string;
  onSelectThread: (threadId: string) => void;
  onCreateThread: () => void;
  onDeleteThread: (threadId: string) => void;
  onUpdateThreads?: (threads: AssistantThread[]) => void;
  activeModel: string;
  apiKey: string;
  onSendingChange?: (sending: boolean) => void;
  pendingToolAttach?: string | null;
  onConsumedPendingTool?: () => void;
  projectId?: string | null;
  onExitProject?: () => void;
  compact?: boolean;
}

const PASTE_LINE_THRESHOLD = 50;
const AUTO_COMPACT_MESSAGE_THRESHOLD = 30;
const RECENT_COMPACTION_MESSAGES = 10;
const COMPACTION_SUMMARY_PREFIX = '[Conversation Summary]';

const SUGGESTIONS = [
  'Summarize a file from my Documents folder',
  'Write a Python script and run it to check the output',
  'Research a topic and give me the sources',
];

const groupByDay = (list: AssistantThread[]) => {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const groups: Record<string, AssistantThread[]> = { Today: [], Yesterday: [], Earlier: [] };
  list.forEach((t) => {
    const day = new Date(t.updated_at || t.created_at).toDateString();
    const label = day === today.toDateString() ? 'Today' : day === yesterday.toDateString() ? 'Yesterday' : 'Earlier';
    groups[label].push(t);
  });
  return Object.entries(groups).filter(([, items]) => items.length > 0);
};

const makeQuickTitle = (prompt: string): string => {
  const cleaned = (prompt || '')
    .replace(/\*[a-zA-Z0-9_]+/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^(?:please|can you|could you|help me|i need|i want to|how to|what is|tell me)\s+/i, '')
    .replace(/[^\w\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'New Chat';
  const words = cleaned.split(' ').slice(0, 4);
  let out = '';
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > 26) break;
    out = next;
  }
  const finalTitle = out || cleaned.slice(0, 26);
  return finalTitle.charAt(0).toUpperCase() + finalTitle.slice(1);
};

export const AssistantPage: React.FC<AssistantPageProps> = ({
  threads,
  activeThreadId,
  onSelectThread,
  onCreateThread,
  onDeleteThread,
  onUpdateThreads,
  activeModel,
  apiKey,
  onSendingChange,
  pendingToolAttach,
  onConsumedPendingTool,
  projectId,
  onExitProject,
  compact = false,
}) => {
  const currentThread = threads.find((t) => t.id === activeThreadId) || null;
  const visibleThreads = threads.filter((thread) =>
    projectId ? thread.project_id === projectId : !thread.project_id
  );
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    if (compact) return false;
    try {
      const saved = localStorage.getItem('zeno_chat_sidebar_open');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('zeno_chat_sidebar_width'));
      return Number.isFinite(saved) && saved >= 180 && saved <= 420 ? saved : 240;
    } catch {
      return 240;
    }
  });
  const isResizingRef = useRef(false);

  const toggleSidebar = (open: boolean) => {
    setSidebarOpen(open);
    if (!compact) {
      try {
        localStorage.setItem('zeno_chat_sidebar_open', String(open));
      } catch {}
    }
  };

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!isResizingRef.current) return;
      // Main left nav rail is 64px wide
      const nextWidth = Math.min(420, Math.max(180, e.clientX - 64));
      setSidebarWidth(nextWidth);
    };
    const onMouseUp = () => {
      if (!isResizingRef.current) return;
      isResizingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      try {
        localStorage.setItem('zeno_chat_sidebar_width', String(sidebarWidth));
      } catch {}
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [sidebarWidth]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  useEffect(() => {
    onSendingChange?.(isSending);
  }, [isSending, onSendingChange]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<AttachedItem[]>([]);
  const attachmentsRef = useRef<AttachedItem[]>([]);
  attachmentsRef.current = attachments;
  const preparationPromisesRef = useRef(new Map<string, Promise<void>>());
  const retryPreparationRef = useRef(new Map<string, () => void>());
  const compactingThreadsRef = useRef(new Set<string>());
  const sendPreparationLockRef = useRef(false);
  const performanceMode = usePerformanceMode();
  const isUltra = performanceMode === 'ultra';
  useEffect(() => {
    if (!isUltra || !currentThread) return;
    const handleStream = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId?: string; type?: string; text?: string }>).detail;
      if (detail?.threadId !== currentThread.id || !streamActiveRef.current) return;
      if (detail.type === 'reset') {
        streamTextRef.current = '';
        setStreamPreview('');
        if (streamTimerRef.current !== null) window.clearTimeout(streamTimerRef.current);
        streamTimerRef.current = null;
        return;
      }
      if (detail.type === 'stage') {
        setSendingStatus(detail.text || 'Working...');
        return;
      }
      if (detail.type !== 'chunk' || !detail.text) return;
      streamTextRef.current += detail.text;
      if (streamTimerRef.current === null) {
        streamTimerRef.current = window.setTimeout(() => {
          setStreamPreview(streamTextRef.current);
          streamTimerRef.current = null;
        }, 90);
      }
    };
    window.addEventListener('zeno:chat-stream', handleStream);
    return () => {
      window.removeEventListener('zeno:chat-stream', handleStream);
      if (streamTimerRef.current !== null) window.clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
    };
  }, [currentThread?.id, isUltra]);
  useEffect(() => {
    if (isUltra) {
      api.assistant.preconnectProvider(activeModel).catch((error: unknown) => {
        console.warn('Provider preconnect was unavailable:', error);
      });
    }
  }, [activeModel, isUltra]);
  const updateAttachments = (update: AttachedItem[] | ((current: AttachedItem[]) => AttachedItem[])) => {
    const next = typeof update === 'function' ? update(attachmentsRef.current) : update;
    const retained = new Set(next.map((item) => item.id));
    for (const id of preparationPromisesRef.current.keys()) {
      if (!retained.has(id)) preparationPromisesRef.current.delete(id);
    }
    for (const id of retryPreparationRef.current.keys()) {
      if (!retained.has(id)) retryPreparationRef.current.delete(id);
    }
    attachmentsRef.current = next;
    setAttachments(next);
  };
  const updateAttachment = (id: string, patch: Partial<AttachedItem>) => {
    updateAttachments((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  };
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const [showScreenshotModal, setShowScreenshotModal] = useState(false);
  const [isCapturingScreen, setIsCapturingScreen] = useState(false);
  const [toolsEnabled, setToolsEnabled] = useState(() => {
    try {
      const saved = localStorage.getItem('zeno_jarvis_tools_enabled');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [sendingStatus, setSendingStatus] = useState<string>('Thinking...');
  const [streamPreview, setStreamPreview] = useState('');
  const streamTextRef = useRef('');
  const streamTimerRef = useRef<number | null>(null);
  const streamActiveRef = useRef(false);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>(() => {
    try {
      const saved = localStorage.getItem('zeno_chat_thinking_level');
      if (saved === 'Auto' || saved === 'Basic' || saved === 'Medium' || saved === 'Expert') return saved;
    } catch {}
    return 'Auto';
  });
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const { focusSession } = useStudyTools();
  const abortControllerRef = useRef<AbortController | null>(null);
  const stopRequestedRef = useRef(false);

  // * Tool-picker & manual tool pinning state
  const [toolCatalog, setToolCatalog] = useState<ToolCatalogItem[]>([]);
  const [pinnedTools, setPinnedTools] = useState<string[]>([]);
  const [starTrigger, setStarTrigger] = useState<{ index: number; end: number; query: string } | null>(null);
  const [starActiveIndex, setStarActiveIndex] = useState<number>(0);
  const [dismissedStarIndex, setDismissedStarIndex] = useState<number | null>(null);
  const starPopupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const loadCatalog = () => {
      api.tools
        .getCatalog()
        .then((items) => {
          if (!cancelled && Array.isArray(items) && items.length > 0) {
            setToolCatalog(items);
          }
        })
        .catch(() => {});
    };
    loadCatalog();
    const onReady = () => loadCatalog();
    window.addEventListener('pywebviewready', onReady);
    return () => {
      cancelled = true;
      window.removeEventListener('pywebviewready', onReady);
    };
  }, []);

  useEffect(() => {
    if (pendingToolAttach) {
      setPinnedTools((prev) => (prev.includes(pendingToolAttach) ? prev : [...prev, pendingToolAttach]));
      onConsumedPendingTool?.();
      textareaRef.current?.focus();
    }
  }, [pendingToolAttach, onConsumedPendingTool]);

  const starMatches = useMemo(() => {
    if (!starTrigger) return [];
    const q = starTrigger.query.trim().toLowerCase();
    if (!q) return toolCatalog.slice(0, 40);
    const tokens = q.split(/\s+/).filter(Boolean);
    return toolCatalog
      .map((t) => {
        const nameL = t.name.toLowerCase();
        const descL = t.description.toLowerCase();
        const catL = t.category.toLowerCase();
        let score = 0;
        if (nameL === q) score += 100;
        else if (nameL.startsWith(q)) score += 60;
        else if (nameL.includes(q)) score += 40;
        if (descL.includes(q)) score += 20;
        if (catL.includes(q)) score += 10;
        for (const tok of tokens) {
          if (nameL.includes(tok)) score += 15;
          if (descL.includes(tok)) score += 6;
          if (catL.includes(tok)) score += 4;
        }
        return { tool: t, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
      .slice(0, 40)
      .map((entry) => entry.tool);
  }, [starTrigger, toolCatalog]);

  const detectStarTrigger = useCallback(
    (value: string, cursorPos: number | null) => {
      const pos = cursorPos ?? value.length;
      const before = value.slice(0, pos);
      const match = before.match(/(?:^|\s)\*([^\s*]*)$/);
      if (!match) {
        setStarTrigger(null);
        setDismissedStarIndex(null);
        return;
      }
      const query = match[1] || '';
      const starIndex = pos - query.length - 1;
      if (dismissedStarIndex === starIndex) {
        setStarTrigger(null);
        return;
      }
      setStarTrigger({ index: starIndex, end: pos, query });
      setStarActiveIndex(0);
    },
    [dismissedStarIndex]
  );

  const handleSelectStarTool = useCallback(
    (tool: ToolCatalogItem) => {
      if (!starTrigger) return;
      const before = inputText.slice(0, starTrigger.index);
      const after = inputText.slice(starTrigger.end);
      const cleanedBefore = before.endsWith(' ') && after.startsWith(' ') ? before.slice(0, -1) : before;
      const nextText = `${cleanedBefore}${after}`;
      setInputText(nextText);
      setPinnedTools((prev) => (prev.includes(tool.name) ? prev : [...prev, tool.name]));
      setStarTrigger(null);
      setDismissedStarIndex(null);
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          const newCursor = cleanedBefore.length;
          ta.setSelectionRange(newCursor, newCursor);
        }
      });
    },
    [inputText, starTrigger]
  );

  useEffect(() => {
    if (!starPopupRef.current) return;
    const activeEl = starPopupRef.current.querySelector(`[data-star-idx="${starActiveIndex}"]`) as HTMLElement | null;
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [starActiveIndex]);

  const handleStop = useCallback(async () => {
    stopRequestedRef.current = true;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsSending(false);
    setSendingStatus('Stopped.');
    try {
      await api.assistant.stopGeneration();
    } catch (err) {
      console.error('Failed to signal stop:', err);
    }
  }, []);

  const handleSetThinkingLevel = (level: ThinkingLevel) => {
    setThinkingLevel(level);
    try {
      localStorage.setItem('zeno_chat_thinking_level', level);
    } catch {}
  };

  const handleSetToolsEnabled = (enabled: boolean) => {
    setToolsEnabled(enabled);
    try {
      localStorage.setItem('zeno_jarvis_tools_enabled', String(enabled));
    } catch {}
  };

  // Auto scroll to bottom of chat
  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [currentThread?.messages, isSending]);

  // Close plus menu on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setShowPlusMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Auto-resize textarea
  const autoResize = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    const maxH = 200; // max height in px
    ta.style.height = `${Math.min(ta.scrollHeight, maxH)}px`;
    ta.style.overflowY = ta.scrollHeight > maxH ? 'auto' : 'hidden';
  }, []);

  useEffect(() => {
    autoResize();
  }, [inputText, autoResize]);

  // Compact older turns repeatedly, retaining a summary and the latest ten messages.
  useEffect(() => {
    if (!currentThread || !currentThread.messages) return;
    const snapshot = currentThread.messages;
    if (
      snapshot.length < AUTO_COMPACT_MESSAGE_THRESHOLD
      || compactingThreadsRef.current.has(currentThread.id)
    ) return;

    const threadId = currentThread.id;
    const olderMessages = snapshot.slice(0, -RECENT_COMPACTION_MESSAGES);
    const recentMessages = snapshot.slice(-RECENT_COMPACTION_MESSAGES);
    if (olderMessages.length < 2) return;
    compactingThreadsRef.current.add(threadId);

    void (async () => {
      try {
        const result = await api.assistant.compactConversation({
          messages: olderMessages.map(({ role, content }) => ({ role, content })),
          model: activeModel,
          customApiKey: apiKey,
        });
        if (!result.summary?.trim()) throw new Error('The conversation summary was empty.');

        const newerMessages = currentThread.messages.length > snapshot.length
          ? currentThread.messages.slice(snapshot.length)
          : [];
        const compactedMessages = [
          {
            id: `msg-compact-${Date.now()}`,
            role: 'system' as const,
            content: `${COMPACTION_SUMMARY_PREFIX}\n${result.summary.trim()}`,
            timestamp: new Date().toISOString(),
          },
          ...recentMessages,
          ...newerMessages,
        ];
        currentThread.messages = compactedMessages;
        currentThread.updated_at = new Date().toISOString();
        await api.assistant.updateThread(threadId, currentThread);
        onUpdateThreads?.(threads.map((thread) => thread.id === threadId ? currentThread : thread));
      } catch (err) {
        console.error('Failed to compact or save conversation:', err);
      } finally {
        compactingThreadsRef.current.delete(threadId);
      }
    })();
  }, [currentThread?.id, currentThread?.messages?.length]);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleMarkdownClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const btn = target.closest('.code-copy-btn') as HTMLButtonElement | null;
    if (!btn) return;
    const codeEl = btn.closest('.code-block-wrap')?.querySelector('pre code');
    const codeText = codeEl?.textContent ?? '';
    navigator.clipboard.writeText(codeText);
    const label = btn.querySelector('span');
    if (label) label.textContent = 'Copied';
    btn.classList.add('is-copied');
    window.setTimeout(() => {
      if (label) label.textContent = 'Copy';
      btn.classList.remove('is-copied');
    }, 1800);
  }, []);

  const executeTurn = async (
    updatedMessages: AssistantMessage[],
    userMsg: AssistantMessage,
    targetThread?: AssistantThread,
    targetThreads?: AssistantThread[]
  ) => {
    const activeThread = targetThread || currentThread;
    const threadList = targetThreads || threads;
    if (!activeThread) return;
    const text = userMsg.content;

    activeThread.messages = updatedMessages;
    activeThread.updated_at = new Date().toISOString();
    activeThread.last_activity = Date.now() / 1000;
    setIsSending(true);

    try {
      await api.assistant.saveThreads(threadList);
      if (onUpdateThreads) onUpdateThreads([...threadList]);
    } catch (saveErr) {
      console.error('Failed to save user message on the go:', saveErr);
    }

    if (!apiKey || !apiKey.trim()) {
      const noKeyMsg: AssistantMessage = {
        id: `msg-no-key-${Date.now()}`,
        role: 'assistant',
        content: `**API key missing.** No API key is configured for the active model (${activeModel}).\n\nOpen **Settings** in the left sidebar and add a key for this provider.`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        thinkingLevel,
      };
      activeThread.messages = [...updatedMessages, noKeyMsg];
      try {
        await api.assistant.saveThreads(threadList);
      } catch (saveErr) {
        console.error('Failed to save user message after API key warning:', saveErr);
      }
      if (onUpdateThreads) onUpdateThreads([...threadList]);
      setIsSending(false);
      return;
    }

    const isSearch = /(?:search|research|find link|find links|get link|look up|google|browse|what is|who is|where is)/i.test(text)
      || /(?:https?:\/\/|\.com|\.org|\.net|\.edu|\.gov|\.io|\.ng|\.ai)/i.test(text);
    const isMem = /(?:i am \d+ years old|my age is|remember that|save to memory|update your memory|keep in mind that|my name is)/i.test(text);
    const isCode = /(?:python|run|script|code|execute|calculate)/i.test(text);
    const hasProjectContext = Boolean(projectId || activeThread.project_id);
    const needsProjectAction = /\b(create|edit|write|update|delete|remove|rename|move|copy|run|execute|install|build|test|generate|save|open|launch|deploy|command|terminal|list|inspect)\b/i.test(text);
    const useToolsForTurn = toolsEnabled && (
      !hasProjectContext || needsProjectAction || pinnedTools.length > 0
    );

    if (hasProjectContext && !useToolsForTurn) {
      setSendingStatus('Reading project sources and answering directly...');
    } else if (thinkingLevel === 'Auto') {
      setSendingStatus('Auto-selecting thinking depth & running...');
    } else if (isSearch) {
      setSendingStatus('Searching the web & gathering verified sources...');
    } else if (isMem) {
      setSendingStatus('Updating persistent memory...');
    } else if (isCode) {
      setSendingStatus(toolsEnabled ? 'Running tools & verifying output...' : 'Thinking...');
    } else if (thinkingLevel === 'Expert') {
      setSendingStatus('Deep analytical reasoning & verification (Expert tier)...');
    } else if (thinkingLevel === 'Basic') {
      setSendingStatus('Thinking concisely (Basic tier)...');
    } else {
      setSendingStatus('Thinking & using tools (Medium tier)...');
    }

    const searchTimer = isSearch && !toolsEnabled
      ? setTimeout(() => {
          setSendingStatus('Searching the web & gathering verified sources...');
        }, 1200)
      : null;

    try {
      stopRequestedRef.current = false;
      mascotBus.emit({ type: 'chat_sent', text });
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const previousMessages = updatedMessages.slice(0, -1);
      const recentMessages = previousMessages.slice(-RECENT_COMPACTION_MESSAGES);
      const summaryMessage = previousMessages.find(
        (m) => m.role === 'system' && m.content.startsWith(COMPACTION_SUMMARY_PREFIX),
      );
      const historyMessages = summaryMessage && !recentMessages.some((message) => message.id === summaryMessage.id)
        ? [summaryMessage, ...recentMessages]
        : recentMessages;
      const history = historyMessages.map((m) => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.content,
      }));

      streamActiveRef.current = true;
      streamTextRef.current = '';
      setStreamPreview('');
      const res = await api.assistant.sendMessage({
        message: text,
        history,
        model: activeModel,
        thinkingLevel,
        customApiKey: apiKey,
        attachments: userMsg.attachments,
        mode: 'chat',
        toolsEnabled: useToolsForTurn,
        pinnedTools: pinnedTools.length > 0 ? pinnedTools : undefined,
        threadId: activeThread.id,
        projectId: projectId || activeThread.project_id || undefined,
        signal: controller.signal,
      });

      streamActiveRef.current = false;
      streamTextRef.current = '';
      setStreamPreview('');
      if (streamTimerRef.current !== null) window.clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
      if (stopRequestedRef.current) {
        return;
      }

      const assistantMsg: AssistantMessage = {
        id: `msg-${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        tokens: { input: res.inputTokens || 0, output: res.outputTokens || 0 },
        thinkingLevel: (res.thinkingLevel as ThinkingLevel) || thinkingLevel,
        toolsUsed: res.toolsUsed,
        verified: res.verified,
        verificationSummary: res.verificationSummary,
      };
      activeThread.messages = [...updatedMessages, assistantMsg];
      if (/orchid|blocked|safety|approval/i.test(res.reply)) {
        mascotBus.emit({ type: 'orchid_block' });
      } else if (res.toolsUsed && res.toolsUsed.length > 0) {
        mascotBus.emit({ type: 'zenobud_completed' });
      } else {
        mascotBus.emit({ type: 'chat_finished' });
      }

      const isDefaultTitle =
        !activeThread.title ||
        ['New Conversation', 'Welcome to Zeno', 'Welcome to ZenoThistle', 'New Chat'].includes(activeThread.title) ||
        activeThread.title.trim() === '' ||
        activeThread.messages.length <= 2;
      if (isDefaultTitle && !res.stopped) {
        api.assistant.generateTitle({
          prompt: text || userMsg.attachments?.map((attachment) => attachment.name).join(', ') || 'Conversation',
          context: res.reply,
          model: activeModel,
          customApiKey: apiKey,
        }).then((newTitle) => {
          activeThread.title = newTitle;
          if (onUpdateThreads) onUpdateThreads([...threadList]);
          api.assistant.saveThreads(threadList).catch(() => {});
        }).catch((titleError) => {
          console.error('Could not generate an AI conversation title:', titleError);
        });
      }
    } catch (err: any) {
      if (stopRequestedRef.current || err?.name === 'AbortError') {
        const stoppedMsg: AssistantMessage = {
          id: `msg-stop-${Date.now()}`,
          role: 'assistant',
          content: 'Generation stopped by user.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          thinkingLevel,
        };
        activeThread.messages = [...updatedMessages, stoppedMsg];
      } else {
        mascotBus.emit({ type: 'chat_error', message: err?.message });
        const errMsg: AssistantMessage = {
          id: `msg-err-${Date.now()}`,
          role: 'assistant',
          content: `Error: ${err.message || 'Failed to communicate with AI model. Please verify API key.'}`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          thinkingLevel,
        };
        activeThread.messages = [...updatedMessages, errMsg];
      }
    } finally {
      abortControllerRef.current = null;
      try {
        await api.assistant.saveThreads(threadList);
      } catch (saveErr: any) {
        console.error('Failed to persist conversation:', saveErr);
        const lastMessage = activeThread.messages[activeThread.messages.length - 1];
        if (lastMessage?.role === 'assistant') {
          lastMessage.content += `\n\n[Conversation could not be saved: ${saveErr.message}]`;
        }
      }
      if (onUpdateThreads) onUpdateThreads([...threadList]);
      streamActiveRef.current = false;
      streamTextRef.current = '';
      setStreamPreview('');
      if (streamTimerRef.current !== null) window.clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
      if (searchTimer) clearTimeout(searchTimer);
      setIsSending(false);
    }
  };

  const handleSend = async () => {
    const text = inputText.trim();
    if (!text && attachments.length === 0) return;
    if (attachments.some((attachment) =>
      attachment.type === 'application/x-zeno-folder' && attachment.status === 'error'
    )) return;
    if (isSending || sendPreparationLockRef.current) return;
    const waitForPreparation = isUltra && attachments.some((attachment) => attachment.status === 'preparing');
    if (waitForPreparation) {
      sendPreparationLockRef.current = true;
      setIsSending(true);
    }
    try {
      if (waitForPreparation) {
        await Promise.all(
          attachments
            .filter((attachment) => attachment.status === 'preparing')
            .map((attachment) => preparationPromisesRef.current.get(attachment.id))
            .filter((promise): promise is Promise<void> => Boolean(promise))
        );
      }
      const outgoingAttachments = [...attachmentsRef.current];
      if (!text && outgoingAttachments.length === 0) return;
      const userMsg: AssistantMessage = {
        id: `msg-${Date.now()}`,
        role: 'user',
        content: text,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        attachments: outgoingAttachments,
      };

      let targetThread = currentThread;
      let targetThreads = threads;
      if (!targetThread) {
        targetThread = {
          id: `thread-${Date.now()}`,
          title: makeQuickTitle(text || outgoingAttachments[0]?.name || 'New Chat'),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          messages: [],
          project_id: projectId || undefined,
        };
        targetThreads = [targetThread, ...threads];
        onUpdateThreads?.(targetThreads);
        onSelectThread(targetThread.id);
      }

      const targetProjectId = projectId || targetThread.project_id;
      if (targetProjectId) {
        try {
          await projectsApi.linkThread(targetProjectId, targetThread.id);
        } catch (error) {
          console.error('Could not link conversation to its project:', error);
        }
      }

      const updatedMessages = [...(targetThread.messages || []), userMsg];
      setInputText('');
      updateAttachments([]);
      setStarTrigger(null);
      setDismissedStarIndex(null);
      await executeTurn(updatedMessages, userMsg, targetThread, targetThreads);
      setPinnedTools([]);
    } finally {
      if (waitForPreparation) {
        sendPreparationLockRef.current = false;
        setIsSending(false);
      }
    }
  };

  // Retry / Rerun: regenerate from the user message preceding the target assistant response
  const handleRetry = async (assistantMsgId: string) => {
    if (isSending || !currentThread) return;
    const msgs = currentThread.messages || [];
    const targetIdx = msgs.findIndex((m) => m.id === assistantMsgId);
    if (targetIdx === -1) return;

    let userIdx = -1;
    for (let i = targetIdx - 1; i >= 0; i--) {
      if (msgs[i].role === 'user') {
        userIdx = i;
        break;
      }
    }
    if (userIdx === -1) return;

    const userMsg = msgs[userIdx];
    const truncated = msgs.slice(0, userIdx + 1);
    await executeTurn(truncated, userMsg);
  };

  const handleEditStart = (msg: AssistantMessage) => {
    if (isSending) return;
    setEditingMsgId(msg.id);
    setEditingText(msg.content);
  };

  const handleEditCancel = () => {
    setEditingMsgId(null);
    setEditingText('');
  };

  const handleEditSave = async (msgId: string) => {
    if (isSending || !currentThread) return;
    const trimmed = editingText.trim();
    if (!trimmed) return;

    const msgs = currentThread.messages || [];
    const idx = msgs.findIndex((m) => m.id === msgId);
    if (idx === -1) return;

    const updatedUserMsg: AssistantMessage = {
      ...msgs[idx],
      content: trimmed,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    const truncated = [...msgs.slice(0, idx), updatedUserMsg];
    setEditingMsgId(null);
    setEditingText('');
    await executeTurn(truncated, updatedUserMsg);
  };

  const preparePickedFile = (file: File, id: string) => {
    const preparation = (async () => {
      try {
        const isImage = file.type.startsWith('image/');
        const readerResult = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
          reader.onload = () => typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error(`Could not read ${file.name}.`));
          if (isImage) reader.readAsDataURL(file);
          else reader.readAsText(file);
        });
        const item: AttachedItem = {
          id,
          name: file.name,
          type: file.type || 'text/plain',
          size: `${Math.round(file.size / 1024)} KB`,
          ...(isImage ? { base64: readerResult } : { content: readerResult }),
          ...(isUltra ? { status: 'preparing' as const } : {}),
        };
        updateAttachment(id, item);
        const preparation = isUltra && !isImage ? await api.attachments.prepare(item) : null;
        if (preparation?.preparation_ms !== undefined) {
          updateAttachment(id, { preparationMs: preparation.preparation_ms });
        }
        updateAttachment(id, { status: isUltra ? 'ready' : undefined, statusError: undefined });
        retryPreparationRef.current.delete(id);
      } catch (error) {
        const message = error instanceof Error ? error.message : `Could not prepare ${file.name}.`;
        updateAttachment(id, { status: isUltra ? 'error' : undefined, statusError: message });
        console.error(`Could not prepare attachment ${file.name}:`, error);
      }
    })();
    preparationPromisesRef.current.set(id, preparation);
    retryPreparationRef.current.set(id, () => {
      updateAttachment(id, { status: 'preparing', statusError: undefined });
      preparePickedFile(file, id);
    });
  };

  const attachUltraFiles = (files: File[]) => {
    if (!isUltra || files.length === 0) return;
    const newItems = files.map((file, index): AttachedItem => ({
      id: `att-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      type: file.type || 'text/plain',
      size: `${Math.round(file.size / 1024)} KB`,
      status: 'preparing',
    }));
    updateAttachments((current) => [...current, ...newItems]);
    files.forEach((file, index) => preparePickedFile(file, newItems[index].id));
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (files.length === 0) return;
    if (!isUltra) {
      const file = files[0];
      const reader = new FileReader();
      if (file.type.startsWith('image/')) {
        reader.onload = () => updateAttachments((previous) => [
          ...previous,
          {
            id: `att-${Date.now()}`,
            name: file.name,
            type: file.type,
            size: `${Math.round(file.size / 1024)} KB`,
            base64: reader.result as string,
          },
        ]);
        reader.readAsDataURL(file);
      } else {
        reader.onload = () => updateAttachments((previous) => [
          ...previous,
          {
            id: `att-${Date.now()}`,
            name: file.name,
            type: file.type || 'text/plain',
            size: `${Math.round(file.size / 1024)} KB`,
            content: reader.result as string,
          },
        ]);
        reader.readAsText(file);
      }
      return;
    }
    attachUltraFiles(files);
  };

  const preparePickedFolder = async (path: string, id: string, name: string) => {
    try {
      const manifest = await api.attachments.prepareFolder(path);
      const notes = [
        ...(manifest.skipped?.length ? [`Skipped: ${manifest.skipped.join(', ')}`] : []),
        manifest.cap_message,
      ].filter(Boolean);
      updateAttachment(id, {
        type: 'application/x-zeno-folder',
        size: `${manifest.file_count || 0} files`,
        status: 'ready',
        statusError: undefined,
        preparationNote: notes.join(' '),
        folder_session_id: manifest.session_id,
        folder_path: path,
        preparationMs: manifest.preparation_ms,
      });
      retryPreparationRef.current.delete(id);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not prepare the selected folder.';
      updateAttachment(id, { status: 'error', statusError: message });
      console.error(`Could not prepare folder ${name}:`, error);
    }
  };

  const handleAttachFolder = async () => {
    setShowPlusMenu(false);
    try {
      const selected = await api.ide.pickFolder();
      if (selected.cancelled) return;
      if (!selected.ok || !selected.path) throw new Error(selected.error || 'Could not select a folder.');
      const folderPath = selected.path;
      const name = folderPath.split(/[\\/]/).filter(Boolean).pop() || folderPath;
      const id = `att-folder-${Date.now()}`;
      updateAttachments((current) => [...current, {
        id,
        name,
        type: 'application/x-zeno-folder',
        size: 'Preparing',
        status: 'preparing',
        folder_path: folderPath,
      }]);
      const preparation = preparePickedFolder(folderPath, id, name);
      preparationPromisesRef.current.set(id, preparation);
      retryPreparationRef.current.set(id, () => {
        updateAttachment(id, { status: 'preparing', statusError: undefined });
        const retry = preparePickedFolder(folderPath, id, name);
        preparationPromisesRef.current.set(id, retry);
      });
    } catch (error) {
      console.error('Could not attach the selected folder:', error);
      mascotBus.emit({
        type: 'chat_error',
        message: error instanceof Error ? error.message : 'Could not attach the selected folder.',
      });
    }
  };

  // Handler for selecting specific screen target
  const handleSelectScreenshotTarget = async (target: ScreenTarget) => {
    setIsCapturingScreen(true);
    try {
      const screenshotData = await api.screen.capture(target.id, target.name);
      if (screenshotData && screenshotData.base64 && screenshotData.status !== 'failed') {
        updateAttachments((prev) => [...prev, {
          id: `att-ss-${Date.now()}`,
          name: `${target.name}.png`,
          type: 'image/png',
          size: screenshotData.size || 'Screenshot',
          base64: screenshotData.base64,
          ...(isUltra ? { status: 'ready' as const } : {}),
        }]);
      }
    } catch (err) {
      console.error('Targeted screenshot capture failed:', err);
    } finally {
      setIsCapturingScreen(false);
    }
  };

  // Paste content handler: large pastes (>50 lines) become attachments
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedText = e.clipboardData.getData('text/plain');
    if (!pastedText) return;

    const lineCount = pastedText.split('\n').length;
    if (lineCount > PASTE_LINE_THRESHOLD) {
      e.preventDefault(); // Prevent default paste
      // Attach as "pasted text" file
      const sizeKb = Math.round(new Blob([pastedText]).size / 1024);
      const item: AttachedItem = {
        id: `att-paste-${Date.now()}`,
        name: `pasted_content_${lineCount}_lines.txt`,
        type: 'text/plain',
        size: `${sizeKb} KB`,
        content: pastedText,
        ...(isUltra ? { status: 'preparing' } : {}),
      };
      updateAttachments((prev) => [...prev, item]);
      if (isUltra) {
        const preparation = api.attachments.prepare(item)
          .then((result) => updateAttachment(item.id, {
            status: 'ready',
            preparationMs: result?.preparation_ms,
          }))
          .catch((error: unknown) => {
            updateAttachment(item.id, {
              status: 'error',
              statusError: error instanceof Error ? error.message : 'Could not prepare pasted content.',
            });
          });
        preparationPromisesRef.current.set(item.id, preparation);
        retryPreparationRef.current.set(item.id, () => {
          updateAttachment(item.id, { status: 'preparing', statusError: undefined });
          const retry = api.attachments.prepare(item)
            .then((result) => updateAttachment(item.id, {
              status: 'ready',
              preparationMs: result?.preparation_ms,
            }))
            .catch((error: unknown) => updateAttachment(item.id, {
              status: 'error',
              statusError: error instanceof Error ? error.message : 'Could not prepare pasted content.',
            }));
          preparationPromisesRef.current.set(item.id, retry);
        });
      }
    }
    // If <= threshold, let the default paste behavior work — text goes into the textarea
  };

  const applySuggestion = (text: string) => {
    setInputText(text);
    textareaRef.current?.focus();
  };

  const hasKey = Boolean(apiKey && apiKey.trim());
  const canSend = !isSending
    && (inputText.trim().length > 0 || attachments.length > 0)
    && !attachments.some((attachment) =>
      attachment.type === 'application/x-zeno-folder' && attachment.status === 'error'
    );
  const isEmpty = !currentThread || (currentThread.messages || []).length === 0;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-transparent">
      {/* ------------------------------------------------ History */}
      {sidebarOpen && (
        <aside
          style={{ width: `${sidebarWidth}px` }}
          className="relative flex shrink-0 flex-col border-r border-white/10"
        >
          <div className="flex items-center gap-1.5 p-3">
            <button
              onClick={onCreateThread}
              className="flex h-9 flex-1 items-center justify-center gap-2 rounded-control border border-white/20 text-[13px] font-medium text-white transition-colors hover:bg-white/[0.07]"
            >
              <Plus size={15} strokeWidth={1.75} />
              <span>New chat</span>
            </button>
            <button
              type="button"
              onClick={() => toggleSidebar(false)}
              title="Hide chat sidebar"
              aria-label="Hide chat sidebar"
              className="flex size-9 shrink-0 items-center justify-center rounded-control border border-white/15 text-white/60 transition-colors hover:bg-white/[0.07] hover:text-white"
            >
              <PanelLeftClose size={15} strokeWidth={1.75} />
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto pb-3" aria-label="Conversations">
            {groupByDay(visibleThreads.filter((t) => Array.isArray(t.messages) && t.messages.length > 0)).map(([label, items]) => (
              <div key={label} className="mb-3">
                <h2 className="px-4 py-1 text-xs font-medium text-white/50">{label}</h2>
                {items.map((t) => {
              const isSelected = t.id === currentThread?.id;
              return (
                <div
                  key={t.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectThread(t.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectThread(t.id);
                    }
                  }}
                  className={`group relative flex cursor-pointer items-center justify-between py-2 pl-4 pr-2 text-[13px] transition-colors ${
                  isSelected
                    ? 'bg-white/[0.07] text-white'
                    : 'text-white/55 hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                {isSelected && <span className="absolute inset-y-1.5 left-0 w-0.5 bg-white" />}
                <span className="truncate pr-2">{t.title}</span>
                {visibleThreads.length > 1 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteThread(t.id);
                    }}
                    aria-label={`Delete ${t.title}`}
                    className="rounded-control p-1 text-white/40 opacity-0 transition hover:text-flare-400 focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <Trash2 size={13} strokeWidth={1.75} />
                  </button>
                )}
              </div>
            );
              })}
            </div>
          ))}
          </nav>

          {/* Drag-resize handle */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize chat sidebar"
            title="Drag to resize sidebar"
            onMouseDown={(e) => {
              e.preventDefault();
              isResizingRef.current = true;
              document.body.style.cursor = 'col-resize';
              document.body.style.userSelect = 'none';
            }}
            className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize bg-transparent transition-colors hover:bg-white/25"
          />
        </aside>
      )}

      {/* ------------------------------------------------ Conversation */}
      <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {!sidebarOpen && (
          <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2">
            <button
              type="button"
              onClick={() => toggleSidebar(true)}
              title="Show chat sidebar"
              aria-label="Show chat sidebar"
              className="flex h-8 items-center gap-1.5 rounded-control border border-white/15 px-2.5 text-[12px] text-white/75 transition-colors hover:bg-white/[0.07] hover:text-white"
            >
              <PanelLeftOpen size={14} strokeWidth={1.75} />
              <span>Chats</span>
            </button>
            <button
              type="button"
              onClick={onCreateThread}
              className="flex h-8 items-center gap-1.5 rounded-control border border-white/15 px-2.5 text-[12px] text-white/75 transition-colors hover:bg-white/[0.07] hover:text-white"
            >
              <Plus size={14} strokeWidth={1.75} />
              <span>New chat</span>
            </button>
          </div>
        )}
        {projectId && (
          <div className="flex items-center justify-between border-b border-flare-500/25 bg-flare-950/20 px-4 py-2 text-[12px] text-white/75">
            <span>Project conversation · isolated from regular chats</span>
            <button type="button" className="text-white/60 hover:text-white" onClick={onExitProject}>Leave project</button>
          </div>
        )}
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[760px] px-6 py-8">
            {isEmpty && !isSending && (
              <div className="pt-[10vh]">
                <p className="welcome-enter font-mono text-[11px] uppercase tracking-[0.16em] text-white/45">
                  ZenoThistle
                </p>
                <h1 className="welcome-enter mt-2 font-display text-[32px] font-bold leading-10 tracking-[-0.02em] text-white">
                  Welcome to ZenoThistle
                </h1>
                <p className="welcome-enter-2 mt-2 max-w-[54ch] text-[14px] leading-relaxed text-white/60">
                  The Brain behind ZenoBud — orchestrating your custom sub-agents, tools, and workspace.
                </p>
                <ul className="welcome-enter-3 mt-8 space-y-1">
                  {SUGGESTIONS.map((s) => (
                    <li key={s}>
                      <button
                        onClick={() => applySuggestion(s)}
                        className="py-1 text-left text-[15px] text-white/55 underline decoration-white/15 underline-offset-4 transition-colors hover:text-white hover:decoration-ember-500"
                      >
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-8">
              {currentThread?.messages.map((msg: AssistantMessage) => {
                const isUser = msg.role === 'user';
                const isSystem = msg.role === 'system';
                const isError = !isUser && !isSystem && msg.content.startsWith('Error:');

                if (isSystem) {
                  return (
                    <div key={msg.id} className="flex justify-center">
                      <div className="max-w-[68ch] whitespace-pre-wrap rounded-control border border-white/15 bg-white/[0.03] px-4 py-2 text-center text-[13px] leading-relaxed text-white/60">
                        {msg.content.replace('[Conversation Summary]\n', '')}
                      </div>
                    </div>
                  );
                }

                return (
                  <article
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {!isUser && (
                      <div className="mb-1 flex items-center gap-2 px-1">
                        <span className="text-[12px] font-semibold text-white">Thistle</span>
                        <span className="text-[11px] tabular-nums text-white/40">{msg.timestamp}</span>
                      </div>
                    )}

                    {/* Bubble */}
                    <div
                      className={`min-w-0 ${
                        isUser
                          ? 'max-w-[78%] rounded-2xl rounded-br-sm border border-white/15 bg-white/[0.08] px-4 py-2.5'
                          : isError
                          ? 'max-w-[85%] rounded-2xl rounded-bl-sm border border-flare-500/40 bg-flare-950/20 px-4 py-3'
                          : 'max-w-[85%] rounded-2xl rounded-bl-sm border border-white/10 bg-white/[0.03] px-4 py-3'
                      }`}
                    >
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="mb-2.5 flex flex-wrap gap-2">
                          {msg.attachments.map((att: AttachedItem) => (
                            <div
                              key={att.id}
                              className="flex items-center gap-1.5 rounded-control border border-white/15 px-2.5 py-1 text-xs text-white/70"
                            >
                              <Paperclip size={12} strokeWidth={1.75} className="text-white/45" />
                              <span className="max-w-[160px] truncate">{att.name}</span>
                              <span className="tabular-nums text-white/40">{att.size}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {isUser ? (
                        editingMsgId === msg.id ? (
                          <div className="w-[420px] max-w-full space-y-2">
                            <textarea
                              value={editingText}
                              onChange={(e) => setEditingText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  handleEditSave(msg.id);
                                } else if (e.key === 'Escape') {
                                  handleEditCancel();
                                }
                              }}
                              rows={3}
                              autoFocus
                              className="w-full rounded-control border border-white/25 bg-white/[0.04] p-2.5 text-[15px] leading-6 text-white outline-none focus:border-white/50"
                            />
                            <div className="flex items-center justify-end gap-2 text-xs">
                              <button
                                onClick={handleEditCancel}
                                className="rounded-control px-2.5 py-1 text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white"
                              >
                                Cancel
                              </button>
                              <button
                                onClick={() => handleEditSave(msg.id)}
                                disabled={isSending || !editingText.trim()}
                                className="rounded-control bg-white px-3 py-1 font-medium text-black transition-colors hover:bg-white/90 disabled:opacity-40"
                              >
                                Save &amp; Resend
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="whitespace-pre-wrap break-words text-[15px] leading-6 text-white">
                            {msg.content}
                          </p>
                        )
                      ) : isError ? (
                        <div className="whitespace-pre-wrap text-[14px] leading-relaxed text-flare-200">
                          {msg.content}
                        </div>
                      ) : (
                        <div
                          className="markdown-content"
                          onClick={handleMarkdownClick}
                          dangerouslySetInnerHTML={{
                            __html: marked.parse(msg.content) as string,
                          }}
                        />
                      )}
                    </div>

                    {/* User footer: Edit + timestamp */}
                    {isUser && editingMsgId !== msg.id && (
                      <div className="mt-1.5 flex items-center gap-3 px-1 text-[11px] text-white/40">
                        <button
                          onClick={() => handleEditStart(msg)}
                          disabled={isSending}
                          className="flex items-center gap-1 transition-colors hover:text-white disabled:opacity-40"
                        >
                          <Pencil size={11} strokeWidth={1.75} />
                          <span>Edit</span>
                        </button>
                        <span className="tabular-nums">{msg.timestamp}</span>
                      </div>
                    )}

                    {/* Assistant footer: Copy, Retry, Thinking, Tools, Verified */}
                    {!isUser && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-xs text-white/40">
                        <button
                          onClick={() => handleCopy(msg.id, msg.content)}
                          className="flex items-center gap-1.5 transition-colors hover:text-white"
                        >
                          {copiedId === msg.id ? (
                            <Check size={12} strokeWidth={2} className="text-acid-400" />
                          ) : (
                            <Copy size={12} strokeWidth={1.75} />
                          )}
                          <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>

                        <button
                          onClick={() => handleRetry(msg.id)}
                          disabled={isSending}
                          title="Retry / rerun this response"
                          className="flex items-center gap-1.5 transition-colors hover:text-white disabled:opacity-40"
                        >
                          <RotateCcw size={12} strokeWidth={1.75} />
                          <span>Retry</span>
                        </button>

                        {msg.thinkingLevel && (
                          <span className="flex items-center gap-1.5">
                            {msg.thinkingLevel === 'Expert' ? (
                              <Brain size={12} strokeWidth={1.75} />
                            ) : msg.thinkingLevel === 'Basic' ? (
                              <Zap size={12} strokeWidth={1.75} />
                            ) : (
                              <Lightbulb size={12} strokeWidth={1.75} />
                            )}
                            <span>{msg.thinkingLevel} thinking</span>
                          </span>
                        )}

                        {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                          <span className="flex flex-wrap items-center gap-1.5">
                            {msg.toolsUsed.map((tool, idx) => (
                              <span
                                key={idx}
                                className="rounded-[4px] border border-white/15 px-1.5 py-px font-mono text-[11px] text-white/60"
                              >
                                {tool}
                              </span>
                            ))}
                          </span>
                        )}

                        {msg.verified !== undefined ? (
                          <span
                            title={msg.verificationSummary || 'Orchid safety & Gladiolus verification result'}
                            className="flex items-center gap-1.5 text-white/65"
                          >
                            <span
                              className={`size-1.5 rounded-full ${
                                msg.verified ? 'bg-acid-400' : 'bg-solar-400'
                              }`}
                            />
                            <span>{msg.verified ? 'Gladiolus verified' : 'Needs a check'}</span>
                          </span>
                        ) : msg.toolsUsed && msg.toolsUsed.length > 0 ? (
                          <span
                            title="Tool calls audited by Orchid Safety Kernel"
                            className="flex items-center gap-1.5 text-white/55"
                          >
                            <ShieldCheck size={11} className="text-acid-400" />
                            <span>Orchid audited</span>
                          </span>
                        ) : null}
                      </div>
                    )}
                  </article>
                );
              })}

              {isSending && (
                <div className="flex flex-col items-start" role="status" aria-live="polite">
                  <div className="mb-1 px-1 text-[12px] font-semibold text-white">Thistle</div>
                  {streamPreview ? (
                    <div className="markdown-content rounded-2xl rounded-bl-sm border border-white/10 bg-white/[0.03] px-4 py-3 text-[14px] text-white/80"
                      onClick={handleMarkdownClick}
                      dangerouslySetInnerHTML={{ __html: renderStreamingMarkdown(streamPreview) }}
                    />
                  ) : (
                    <div className="flex items-center gap-2.5 rounded-2xl rounded-bl-sm border border-white/10 bg-white/[0.03] px-4 py-3 text-[14px] text-white/65">
                      <span className="live-pulse size-1.5 shrink-0 rounded-full bg-ember-500" />
                      <span>{sendingStatus}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div ref={chatBottomRef} />
          </div>
        </div>

        {/* ------------------------------------------------ Composer */}
        <div
          className="shrink-0 pt-2"
          onDragOver={(event) => {
            if (isUltra && event.dataTransfer.types.includes('Files')) event.preventDefault();
          }}
          onDrop={(event) => {
            if (!isUltra || event.dataTransfer.files.length === 0) return;
            event.preventDefault();
            attachUltraFiles(Array.from(event.dataTransfer.files));
          }}
        >
          <div className="mx-auto w-full max-w-[760px] px-6 pb-4">
            {!hasKey && (
              <div className="mb-3 flex items-center gap-2.5 border-l-2 border-solar-400 pl-3 text-[13px] text-solar-200">
                <AlertCircle size={14} strokeWidth={1.75} className="shrink-0 text-solar-400" />
                <span>
                  No API key for <strong className="font-semibold">{activeModel}</strong>. Add one in Settings to get replies.
                </span>
              </div>
            )}

            {attachments.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-2">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center gap-2 rounded-control border border-white/15 py-1 pl-2 pr-1 text-xs text-white/80"
                  >
                    {att.type === 'application/x-zeno-folder' ? (
                      <FolderOpen size={13} strokeWidth={1.75} className="shrink-0 text-acid-400" />
                    ) : att.type === 'agent_project' ? (
                      <Bot size={13} strokeWidth={1.75} className="shrink-0 text-acid-400" />
                    ) : att.type.startsWith('image/') && att.base64 ? (
                      <img src={att.base64} alt={att.name} className="size-7 rounded-[4px] object-cover" />
                    ) : (
                      <FileCode size={13} strokeWidth={1.75} className="shrink-0 text-white/50" />
                    )}
                    <span className="max-w-[180px] truncate">{att.name}</span>
                    <span className="tabular-nums text-white/40">{att.size}</span>
                    {att.status === 'preparing' && (
                      <span className="whitespace-nowrap text-acid-300">
                        Reading {attachments.findIndex((item) => item.id === att.id) + 1} of {attachments.length}
                      </span>
                    )}
                    {att.status === 'ready' && <span className="text-green-300">Ready</span>}
                    {att.status === 'error' && (
                      <span className="flex items-center gap-1 text-flare-300" title={att.statusError}>
                        Error
                        <button
                          type="button"
                          className="underline underline-offset-2 hover:text-white"
                          onClick={() => retryPreparationRef.current.get(att.id)?.()}
                        >
                          Retry
                        </button>
                      </span>
                    )}
                    {att.preparationNote && (
                      <span className="max-w-[220px] truncate text-solar-200" title={att.preparationNote}>
                        {att.preparationNote}
                      </span>
                    )}
                    <button
                      onClick={() => updateAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                      aria-label={`Remove ${att.name}`}
                      className="rounded-[4px] p-1 text-white/40 transition-colors hover:text-flare-400"
                    >
                      <X size={12} strokeWidth={2} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {pinnedTools.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] uppercase tracking-wider text-white/40">Attached tools:</span>
                {pinnedTools.map((toolName) => (
                  <div
                    key={toolName}
                    className="flex items-center gap-1.5 rounded-control border border-acid-400/35 bg-acid-400/10 px-2.5 py-1 text-[12px] text-acid-400"
                  >
                    <Wrench size={12} strokeWidth={1.75} />
                    <span className="font-mono font-medium">*{toolName}</span>
                    <button
                      type="button"
                      onClick={() => setPinnedTools((prev) => prev.filter((t) => t !== toolName))}
                      aria-label={`Remove ${toolName}`}
                      className="rounded-[4px] p-0.5 text-acid-400/70 transition-colors hover:text-white"
                    >
                      <X size={11} strokeWidth={2} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div data-mascot-floor="true" className="composer relative rounded-sheet border border-white/15 p-2 transition-colors">
              {starTrigger && starMatches.length > 0 && (
                <div
                  ref={starPopupRef}
                  role="listbox"
                  aria-label="Select a tool to attach"
                  className="absolute bottom-full left-0 z-50 mb-2 max-h-60 w-full max-w-lg overflow-y-auto rounded-sheet border border-white/20 bg-black p-1.5 shadow-2xl"
                >
                  <div className="flex items-center justify-between border-b border-white/10 px-2.5 py-1.5 text-[11px] text-white/45">
                    <span>
                      Attach tool{starTrigger.query ? ` matching "${starTrigger.query}"` : ''} ({starMatches.length})
                    </span>
                    <span>↑↓ navigate · Enter select · Esc ignore</span>
                  </div>
                  {starMatches.map((tool, idx) => {
                    const isActive = idx === starActiveIndex;
                    return (
                      <button
                        key={tool.name}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        data-star-idx={idx}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleSelectStarTool(tool);
                        }}
                        onMouseEnter={() => setStarActiveIndex(idx)}
                        className={`mt-0.5 flex w-full flex-col gap-0.5 rounded-control px-2.5 py-2 text-left transition-colors ${
                          isActive ? 'bg-white/[0.12] text-white' : 'text-white/80 hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[12px] font-semibold text-acid-400">
                            *{tool.name}
                          </span>
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/55">
                            {tool.category}
                          </span>
                        </div>
                        <span className="line-clamp-2 text-[12px] leading-snug text-white/60">
                          {tool.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <textarea
                ref={textareaRef}
                value={inputText}
                disabled={focusSession.active}
                onChange={(e) => {
                  const val = e.target.value;
                  setInputText(val);
                  detectStarTrigger(val, e.target.selectionStart);
                }}
                onClick={(e) => detectStarTrigger(e.currentTarget.value, e.currentTarget.selectionStart)}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (starTrigger && starMatches.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setStarActiveIndex((prev) => (prev + 1) % starMatches.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setStarActiveIndex((prev) => (prev - 1 + starMatches.length) % starMatches.length);
                      return;
                    }
                    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                      e.preventDefault();
                      const chosen = starMatches[starActiveIndex] || starMatches[0];
                      if (chosen) handleSelectStarTool(chosen);
                      return;
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setDismissedStarIndex(starTrigger.index);
                      setStarTrigger(null);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={
                  focusSession.active
                    ? 'Focus Mode is on — AI is unavailable until you submit'
                    : 'Message Thistle (type * to attach a tool)'
                }
                title="Enter to send, Shift+Enter for a new line"
                rows={1}
                aria-label="Message"
                className="block w-full resize-none bg-transparent px-2 py-2 text-[14px] leading-relaxed text-white outline-none placeholder:text-white/35"
                style={{ maxHeight: '200px', overflowY: 'hidden' }}
              />

              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
              <input type="file" ref={fileInputRef} onChange={handleFileUpload} className="hidden" multiple={isUltra} />

              <div className="relative" ref={plusMenuRef}>
                <button
                  onClick={() => setShowPlusMenu(!showPlusMenu)}
                  aria-label="Attach"
                  aria-expanded={showPlusMenu}
                  title="Attach a file or take a screenshot"
                  className={`flex size-9 items-center justify-center rounded-control transition-colors ${
                    showPlusMenu ? 'bg-white/[0.11] text-white' : 'text-white/55 hover:bg-white/[0.07] hover:text-white'
                  }`}
                >
                  <Plus size={17} strokeWidth={1.75} />
                </button>

                {showPlusMenu && (
                  <div className="absolute bottom-full left-0 z-50 mb-2 w-60 rounded-control border border-white/20 bg-black p-1">
                    <button
                      onClick={() => {
                        setShowPlusMenu(false);
                        fileInputRef.current?.click();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-[4px] px-3 py-2 text-left text-[13px] text-white transition-colors hover:bg-white/[0.07]"
                    >
                      <Paperclip size={14} strokeWidth={1.75} className="text-white/55" />
                      <span>Attach a file</span>
                    </button>
                    {isUltra && (
                      <button
                        onClick={handleAttachFolder}
                        className="flex w-full items-center gap-2.5 rounded-[4px] px-3 py-2 text-left text-[13px] text-white transition-colors hover:bg-white/[0.07]"
                      >
                        <FolderOpen size={14} strokeWidth={1.75} className="text-white/55" />
                        <span>Attach a folder</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setShowPlusMenu(false);
                        setShowScreenshotModal(true);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-[4px] px-3 py-2 text-left text-[13px] text-white transition-colors hover:bg-white/[0.07]"
                    >
                      <Camera size={14} strokeWidth={1.75} className="text-white/55" />
                      <span>Screenshot a window or tab</span>
                    </button>
                  </div>
                )}
              </div>

                <button
                  onClick={() => handleSetToolsEnabled(!toolsEnabled)}
                  disabled={isSending}
                  aria-pressed={toolsEnabled}
                  title="Let Thistle use system, file, web, Python and memory tools in chat."
                  className="flex items-center gap-2 text-[13px] text-white/60 transition-colors hover:text-white disabled:opacity-50"
                >
                  <span
                    className={`size-2 rounded-full ${
                      toolsEnabled ? 'bg-acid-400' : 'border border-white/40'
                    }`}
                  />
                  <span>{toolsEnabled ? 'Tools on' : 'Tools off'}</span>
                </button>

                <span
                  className="flex items-center gap-1.5 text-[13px] text-white/55"
                  title="Orchid safety kernel audits tool calls and Gladiolus verifies code & outputs"
                >
                  <ShieldCheck size={13} strokeWidth={1.75} className="text-acid-400" />
                  <span>Orchid · Gladiolus</span>
                </span>
              {activeModel.startsWith('ollama:') ? (
                <span
                  className="inline-flex items-center gap-1.5 rounded-control bg-white/[0.04] px-2.5 py-1 text-[12px] text-white/60"
                  title="Thinking mode is disabled for local Ollama models to maximize streaming speed"
                >
                  Local Fast Mode
                </span>
              ) : (
              <div className="flex items-center gap-2">
                <span className="text-[13px] text-white/40">Thinking</span>
                <div className="flex rounded-control bg-white/[0.04] p-0.5" role="group" aria-label="Thinking level">
                  {(['Auto', 'Basic', 'Medium', 'Expert'] as ThinkingLevel[]).map((lvl) => {
                    const isSel = thinkingLevel === lvl;
                    return (
                      <button
                        key={lvl}
                        onClick={() => handleSetThinkingLevel(lvl)}
                        aria-pressed={isSel}
                        title={
                          lvl === 'Auto'
                            ? 'Auto: picks Basic for chit-chat, Medium for normal tasks, Expert for big projects'
                            : lvl === 'Basic'
                            ? 'Basic: fast, concise, up to 6 tool steps'
                            : lvl === 'Medium'
                            ? 'Medium: balanced, up to 15 tool steps with a syntax and stub check'
                            : 'Expert: deep reasoning, up to 30 tool steps with strict verification'
                        }
                        className={`rounded-[4px] px-3 py-1 text-[13px] font-medium transition-colors ${
                          isSel ? 'bg-white/[0.14] text-white' : 'text-white/50 hover:text-white'
                        }`}
                      >
                        {lvl}
                      </button>
                    );
                  })}
                </div>
              </div>
              )}
              {isSending ? (
                <button
                  onClick={handleStop}
                  aria-label="Stop generating"
                  title="Stop generating"
                  className="ml-auto flex size-9 shrink-0 items-center justify-center rounded-control bg-flare-500 text-white transition-colors hover:bg-flare-600"
                >
                  <Square size={14} fill="currentColor" strokeWidth={2} />
                </button>
              ) : (
                <button
                  onClick={handleSend}
                  disabled={!canSend || focusSession.active}
                  aria-label="Send message"
                  className="ml-auto flex size-9 shrink-0 items-center justify-center rounded-control bg-white text-black transition-colors hover:bg-white/90 disabled:bg-white/10 disabled:text-white/30"
                >
                  <ArrowUp size={18} strokeWidth={2} />
                </button>
              )}
              </div>
            </div>
          </div>
        </div>
      </section>

      <ScreenshotTargetModal
        isOpen={showScreenshotModal}
        onClose={() => setShowScreenshotModal(false)}
        onSelectTarget={handleSelectScreenshotTarget}
        isCapturing={isCapturingScreen}
      />
    </div>
  );
};