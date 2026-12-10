import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { marked } from 'marked';
import { mascotBus } from '../mascot/bus';
import {
  RotateCcw,
  Eye,
  Edit3,
  Check,
  Copy,
  Search,
  X,
  Download,
  RefreshCw,
} from 'lucide-react';
import { api } from '../services/api';
import { MemoryLobe, MemorySearchResult } from '../types';

interface MemoryPageProps {
  apiKey?: string;
  activeModel?: string;
}

const LOBE_TABS = [
  { id: 'personal', name: 'Personal and identity', tag: 'Identity' },
  { id: 'work', name: 'Career and work', tag: 'Career' },
  { id: 'projects', name: 'Projects and apps', tag: 'Projects' },
  { id: 'preferences', name: 'Preferences and habits', tag: 'Preferences' },
  { id: 'instructions', name: 'Custom instructions', tag: 'Rules' },
  { id: 'unified', name: 'Unified profile', tag: 'All' },
];

const EXTRACTION_PROMPT = `Export all of my stored memories and any context you've learned about me from past conversations. Preserve my words verbatim where possible, especially for instructions and preferences.

## Categories (output in this order):

1. **Instructions**: Rules I've explicitly asked you to follow going forward — tone, format, style, "always do X", "never do Y", and corrections to your behavior.
2. **Identity**: Name, age, location, education, family, relationships, languages, and personal interests.
3. **Career**: Current and past roles, companies, and general skill areas.
4. **Projects**: Projects I meaningfully built or committed to. Include what it does, current status, and key decisions.
5. **Preferences**: Opinions, tastes, and working-style preferences that apply broadly.

## Format:
Use section headers for each category. Format each line as:
[YYYY-MM-DD] - Entry content here. (or [unknown] if no date is known).

## Output:
- Wrap the export in a single markdown block.
- Absolutely ZERO emojis.`;

export const MemoryPage: React.FC<MemoryPageProps> = ({ apiKey, activeModel }) => {
  const [activeLobe, setActiveLobe] = useState<string>('personal');
  const [content, setContent] = useState<string>('');
  const [originalContent, setOriginalContent] = useState<string>('');
  const [lobesMeta, setLobesMeta] = useState<MemoryLobe[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isPreview, setIsPreview] = useState<boolean>(false);
  const [notice, setNotice] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<MemorySearchResult[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [showResetConfirm, setShowResetConfirm] = useState<boolean>(false);

  // AI Import state
  const [notes, setNotes] = useState<string>('');
  const [isSynthesizing, setIsSynthesizing] = useState<boolean>(false);
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);

  // Load lobes metadata
  const loadLobesMetadata = useCallback(async () => {
    try {
      const meta = await api.memory.getLobes();
      if (Array.isArray(meta)) {
        setLobesMeta(meta);
      }
    } catch (err) {
      console.warn('Failed to fetch lobes metadata:', err);
    }
  }, []);

  // Wait for pywebview bridge before initial fetch so it doesn't 404 on startup
  const [bridgeReady, setBridgeReady] = useState<boolean>(
    () => typeof window !== 'undefined' && Boolean((window as any).pywebview?.api)
  );

  useEffect(() => {
    if (bridgeReady) return;
    let attempts = 0;
    const onReady = () => setBridgeReady(true);
    window.addEventListener('pywebviewready', onReady);
    const poll = window.setInterval(() => {
      attempts++;
      if ((window as any).pywebview?.api || attempts > 20) {
        window.clearInterval(poll);
        setBridgeReady(true);
      }
    }, 120);
    return () => {
      window.removeEventListener('pywebviewready', onReady);
      window.clearInterval(poll);
    };
  }, [bridgeReady]);

  // Load content for active lobe
  const loadLobeContent = useCallback(async (lobeId: string) => {
    setIsLoading(true);
    try {
      let text = '';
      if (lobeId === 'unified') {
        text = await api.memory.getMemory();
      } else {
        text = await api.memory.getLobe(lobeId);
      }
      setContent(text || '');
      setOriginalContent(text || '');
      setNotice((prev) => (prev.startsWith('Error loading lobe:') ? '' : prev));
    } catch (err: any) {
      console.error(`Failed to load lobe ${lobeId}:`, err);
      setNotice(`Error loading lobe: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!bridgeReady) return;
    loadLobesMetadata();
  }, [bridgeReady, loadLobesMetadata]);

  useEffect(() => {
    if (!bridgeReady) return;
    loadLobeContent(activeLobe);
  }, [bridgeReady, activeLobe, loadLobeContent]);

  // Handle Save
  const handleSave = async () => {
    setIsSaving(true);
    try {
      if (activeLobe === 'unified') {
        await api.memory.saveMemory(content);
      } else {
        await api.memory.saveLobe(activeLobe, content, true);
      }
      setOriginalContent(content);
      setNotice(`Memory saved successfully.`);
      mascotBus.emit({ type: 'memory_updated' });
      loadLobesMetadata();
      setTimeout(() => setNotice(''), 3000);
    } catch (err: any) {
      setNotice(`Save failed: ${err.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  // Keyboard shortcut Ctrl+S / Cmd+S
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [content, activeLobe]);

  // Escape closes the reset dialog
  useEffect(() => {
    if (!showResetConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowResetConfirm(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showResetConfirm]);

  // Search across lobes
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const results = await api.memory.searchLobes(trimmed);
        setSearchResults(results);
      } catch (err) {
        console.warn('Search failed:', err);
      } finally {
        setIsSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Jump from search result to lobe
  const handleJumpToLobe = (lobeId: string) => {
    setActiveLobe(lobeId);
    setSearchQuery('');
    setSearchResults([]);
  };

  // Synthesize AI Notes
  const handleSynthesize = async () => {
    if (!notes.trim()) return;
    setIsSynthesizing(true);
    try {
      const merged = await api.memory.synthesize(notes, apiKey, activeModel);
      if (merged && merged.trim().startsWith('#')) {
        setNotes('');
        setNotice('Memories synthesized and merged into Thistle profile.');
        loadLobesMetadata();
        loadLobeContent(activeLobe);
      } else {
        setNotice('Synthesis completed. Previous memory was preserved.');
      }
      setTimeout(() => setNotice(''), 4000);
    } catch (err: any) {
      setNotice(`Synthesis failed: ${err.message}`);
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleCopyPrompt = () => {
    navigator.clipboard.writeText(EXTRACTION_PROMPT);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2500);
  };

  const handleReset = async () => {
    setShowResetConfirm(false);
    try {
      const defaultTemplate = `# User Profile & Persistent Memory\n\n## Custom Instructions & Rules\n- Tone: Concise, technical, and direct.\n- Zero Emojis: Absolutely NO emojis anywhere.\n\n## Personal Details\n- Assistant: Zeno Personal AI Assistant.\n\n## Preferences & Work Habits\n- Tone: Concise and direct.\n\n## Projects & Context\n- Active workspace: Local development.\n`;
      await api.memory.saveMemory(defaultTemplate);
      loadLobesMetadata();
      loadLobeContent(activeLobe);
      setNotice('Memory reset to clean template.');
    } catch (err: any) {
      setNotice(`Failed to reset memory: ${err.message}`);
    }
    setTimeout(() => setNotice(''), 3000);
  };

  const currentMeta = useMemo(() => {
    return lobesMeta.find((l) => l.id === activeLobe);
  }, [lobesMeta, activeLobe]);

  const activeTabName = LOBE_TABS.find((t) => t.id === activeLobe)?.name || activeLobe;
  const hasUnsavedChanges = content !== originalContent;
  const isNoticeProblem = /failed|error/i.test(notice);

  return (
    <div className="flex flex-1 overflow-hidden bg-transparent">
      {/* ------------------------------------------------ Main memory area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Header */}
        <div className="border-b border-white/10 px-8 pt-7">
          <div className="flex items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-3">
                <h2 className="font-display text-[26px] font-bold leading-none tracking-[-0.02em] text-white">
                  Memory
                </h2>
                {hasUnsavedChanges && (
                  <span className="flex items-center gap-1.5 text-[13px] text-solar-300">
                    <span className="size-1.5 rounded-full bg-solar-400" />
                    Unsaved changes
                  </span>
                )}
              </div>
              <p className="mt-2 text-[13px] text-white/45">
                Thistle recalls and updates these lobes as you chat, one per area of your life and work.
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                onClick={() => setIsPreview(!isPreview)}
                className="flex h-9 items-center gap-2 rounded-control border border-white/20 px-3 text-[13px] text-white transition-colors hover:bg-white/[0.07]"
                title={isPreview ? 'Switch to the text editor' : 'Preview the markdown'}
              >
                {isPreview ? <Edit3 size={13} strokeWidth={1.75} /> : <Eye size={13} strokeWidth={1.75} />}
                <span>{isPreview ? 'Edit' : 'Preview'}</span>
              </button>
              <button
                onClick={handleSave}
                disabled={isSaving || !hasUnsavedChanges}
                className="h-9 rounded-control bg-white px-4 text-[13px] font-semibold text-black transition-colors hover:bg-white/90 disabled:bg-white/10 disabled:text-white/30"
              >
                {isSaving ? 'Saving...' : 'Save lobe'}
              </button>
            </div>
          </div>

          {/* Search across lobes */}
          <div className="relative mt-5">
            <label className="flex items-center gap-2 border-b border-white/20 px-1 py-2 transition-colors focus-within:border-white">
              <Search size={14} strokeWidth={1.75} className="shrink-0 text-white/45" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search every lobe"
                aria-label="Search every memory lobe"
                className="w-full bg-transparent text-[13px] text-white outline-none placeholder:text-white/35"
              />
              {searchQuery && (
                <button
                  onClick={(e) => {
                    e.preventDefault();
                    setSearchQuery('');
                  }}
                  aria-label="Clear search"
                  className="rounded-[4px] p-0.5 text-white/45 transition-colors hover:text-white"
                >
                  <X size={13} strokeWidth={2} />
                </button>
              )}
            </label>

            {searchQuery.trim() && (
              <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-control border border-white/20 bg-black">
                <div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-xs text-white/45">
                  <span>Matches for &ldquo;{searchQuery}&rdquo;</span>
                  <span className="tabular-nums">{searchResults.length} found</span>
                </div>
                {isSearching ? (
                  <div className="px-3 py-4 text-[13px] text-white/45">Searching...</div>
                ) : searchResults.length === 0 ? (
                  <div className="px-3 py-4 text-[13px] text-white/45">No lobe has a memory matching that.</div>
                ) : (
                  searchResults.map((res, idx) => (
                    <button
                      key={idx}
                      onClick={() => handleJumpToLobe(res.lobe)}
                      className="block w-full border-b border-white/10 px-3 py-2.5 text-left transition-colors last:border-b-0 hover:bg-white/[0.07]"
                    >
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-medium text-white">{res.lobe_name}</span>
                        <span className="font-mono text-[11px] text-white/35">
                          {res.filename}:{res.line_number}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 font-mono text-xs leading-relaxed text-white/65">
                        {res.text}
                      </p>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Lobe tabs */}
          <div
            role="tablist"
            aria-label="Memory lobes"
            className="-mb-px mt-3 flex items-center gap-6 overflow-x-auto [scrollbar-width:none]"
          >
            {LOBE_TABS.map((tab) => {
              const isActive = activeLobe === tab.id;
              const meta = lobesMeta.find((m) => m.id === tab.id);
              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveLobe(tab.id)}
                  className={`flex shrink-0 items-center gap-2 border-b-2 py-3 text-[13px] font-medium transition-colors ${
                    isActive
                      ? 'border-white text-white'
                      : 'border-transparent text-white/50 hover:text-white'
                  }`}
                >
                  <span>{tab.name}</span>
                  {meta && meta.entry_count > 0 && (
                    <span className="text-xs tabular-nums text-white/40">{meta.entry_count}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Notice */}
        {notice && (
          <div
            role="status"
            className={`flex items-center gap-2.5 border-b border-white/10 px-8 py-2.5 text-[13px] ${
              isNoticeProblem ? 'text-flare-300' : 'text-white/80'
            }`}
          >
            {isNoticeProblem ? (
              <X size={14} strokeWidth={2} className="shrink-0 text-flare-400" />
            ) : (
              <Check size={14} strokeWidth={2} className="shrink-0 text-acid-400" />
            )}
            <span>{notice}</span>
          </div>
        )}

        {/* Lobe facts */}
        {currentMeta && (
          <div className="flex items-center justify-between gap-4 border-b border-white/10 px-8 py-2 text-xs text-white/40">
            <div className="flex min-w-0 items-center gap-4">
              <span className="shrink-0 font-mono text-white/60">{currentMeta.filename}</span>
              <span className="truncate">{currentMeta.description}</span>
            </div>
            <div className="flex shrink-0 items-center gap-4 tabular-nums">
              <span>{currentMeta.entry_count} facts</span>
              <span>{(currentMeta.size / 1024).toFixed(1)} KB</span>
              {currentMeta.updated_at && <span>Updated {currentMeta.updated_at.split(' ')[0]}</span>}
            </div>
          </div>
        )}

        {/* Editor or preview */}
        <div className="flex-1 overflow-y-auto px-8 py-6">
          {isLoading ? (
            <div className="flex h-full items-center justify-center gap-2.5 text-[13px] text-white/45">
              <span className="live-pulse size-1.5 rounded-full bg-ember-500" />
              Loading {activeTabName.toLowerCase()}
            </div>
          ) : isPreview ? (
            <div
              className="markdown-content min-h-full"
              dangerouslySetInnerHTML={{ __html: marked.parse(content || '') as string }}
            />
          ) : (
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              aria-label={`${activeTabName} memory`}
              className="h-full min-h-[400px] w-full resize-none rounded-control border border-white/15 bg-transparent p-4 font-mono text-[13px] leading-relaxed text-white outline-none transition-colors placeholder:text-white/30 focus:border-white/60"
              placeholder={`# ${activeTabName}\n\n- Add facts, details or preferences here.`}
            />
          )}
        </div>
      </div>

      {/* ------------------------------------------------ Import and maintenance */}
      <aside data-mascot-floor="true" className="flex w-[380px] shrink-0 flex-col overflow-y-auto border-l border-white/10">
        {/* Import */}
        <section className="border-b border-white/10 p-6">
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-display text-[19px] font-bold tracking-[-0.01em] text-white">
              Import a profile
            </h3>
            <button
              onClick={handleCopyPrompt}
              className="flex shrink-0 items-center gap-1.5 rounded-control border border-white/20 px-2.5 py-1 text-xs text-white transition-colors hover:bg-white/[0.07]"
            >
              {copiedPrompt ? (
                <Check size={12} strokeWidth={2} className="text-acid-400" />
              ) : (
                <Copy size={12} strokeWidth={1.75} />
              )}
              <span>{copiedPrompt ? 'Copied' : 'Copy prompt'}</span>
            </button>
          </div>

          <p className="mt-2 text-[13px] leading-relaxed text-white/55">
            Paste this prompt into ChatGPT, Claude or Gemini to export what it knows about you, then paste the answer below.
          </p>

          <pre className="mt-4 max-h-32 select-text overflow-auto whitespace-pre-wrap rounded-control border border-white/10 bg-white/[0.04] p-3 font-mono text-[11px] leading-relaxed text-white/50">
            {EXTRACTION_PROMPT}
          </pre>

          <label htmlFor="memory-import" className="mt-5 block text-[13px] font-medium text-white">
            Exported memories
          </label>
          <textarea
            id="memory-import"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={5}
            placeholder="Paste the export here"
            className="mt-2 w-full resize-none rounded-control border border-white/15 bg-transparent p-3 font-mono text-xs leading-relaxed text-white outline-none transition-colors placeholder:text-white/30 focus:border-white/60"
          />
          <button
            onClick={handleSynthesize}
            disabled={isSynthesizing || !notes.trim()}
            className="mt-3 flex h-9 w-full items-center justify-center gap-2 rounded-control bg-white text-[13px] font-semibold text-black transition-colors hover:bg-white/90 disabled:bg-white/10 disabled:text-white/30"
          >
            {isSynthesizing ? (
              <RefreshCw size={14} strokeWidth={1.75} className="animate-spin" />
            ) : (
              <Download size={14} strokeWidth={1.75} />
            )}
            <span>{isSynthesizing ? 'Synthesizing...' : 'Merge into lobes'}</span>
          </button>
        </section>

        {/* Background learning */}
        <section className="border-b border-white/10 p-6">
          <h3 className="font-display text-[19px] font-bold tracking-[-0.01em] text-white">
            Learning while you chat
          </h3>
          <p className="mt-2 text-[13px] leading-relaxed text-white/55">
            Thistle picks out lasting details such as projects, goals, career updates and stack preferences, and saves them to the matching lobe in the background. Your conversation is never blocked.
          </p>
          <p className="mt-3 flex items-center gap-2 text-[13px] text-white/75">
            <span className="size-1.5 rounded-full bg-acid-400" />
            Active
          </p>
        </section>

        {/* Reset */}
        <section className="p-6">
          <h3 className="font-display text-[19px] font-bold tracking-[-0.01em] text-white">Reset lobes</h3>
          <p className="mt-2 text-[13px] leading-relaxed text-white/55">
            Replace all memory with the clean default template.
          </p>
          <button
            onClick={() => setShowResetConfirm(true)}
            className="mt-4 flex h-9 items-center gap-2 rounded-control border border-flare-500/60 px-3.5 text-[13px] font-medium text-flare-300 transition-colors hover:bg-flare-500/10"
          >
            <RotateCcw size={13} strokeWidth={1.75} />
            <span>Reset to default</span>
          </button>
        </section>
      </aside>

      {/* ------------------------------------------------ Reset confirmation */}
      {showResetConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowResetConfirm(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-memory-title"
            className="w-full max-w-md overflow-hidden rounded-sheet border border-white/20 bg-black"
          >
            <div className="h-0.5 bg-flare-500" />
            <div className="p-6">
              <h3 id="reset-memory-title" className="font-display text-[22px] font-bold tracking-[-0.02em] text-white">
                Reset all memory lobes?
              </h3>
              <p className="mt-2 text-[14px] leading-relaxed text-white/60">
                Every lobe goes back to the default template and what Thistle has learned about you is lost.
              </p>
              <div className="mt-6 flex items-center justify-end gap-2">
                <button
                  autoFocus
                  onClick={() => setShowResetConfirm(false)}
                  className="h-9 rounded-control border border-white/25 px-4 text-[13px] font-medium text-white transition-colors hover:bg-white/[0.07]"
                >
                  Cancel
                </button>
                <button
                  onClick={handleReset}
                  className="h-9 rounded-control border border-flare-500 px-4 text-[13px] font-medium text-flare-300 transition-colors hover:bg-flare-500/10"
                >
                  Reset memory
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};