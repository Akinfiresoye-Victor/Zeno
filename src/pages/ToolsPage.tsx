import React, { useEffect, useMemo, useState } from 'react';
import { Search, Wrench, X, Sparkles, Plus } from 'lucide-react';
import { ToolCatalogItem } from '../types';
import { api } from '../services/api';

interface ToolsPageProps {
  onAttachToolInChat?: (tool: ToolCatalogItem) => void;
}

export const ToolsPage: React.FC<ToolsPageProps> = ({ onAttachToolInChat }) => {
  const [tools, setTools] = useState<ToolCatalogItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [bridgeReady, setBridgeReady] = useState<boolean>(
    () => typeof window !== 'undefined' && Boolean((window as any).pywebview?.api?.get_tools_catalog)
  );

  useEffect(() => {
    if (bridgeReady) return;
    let attempts = 0;
    const onReady = () => setBridgeReady(true);
    window.addEventListener('pywebviewready', onReady);
    const poll = window.setInterval(() => {
      attempts++;
      if ((window as any).pywebview?.api?.get_tools_catalog || attempts > 30) {
        window.clearInterval(poll);
        setBridgeReady(true);
      }
    }, 120);
    return () => {
      window.removeEventListener('pywebviewready', onReady);
      window.clearInterval(poll);
    };
  }, [bridgeReady]);

  useEffect(() => {
    let cancelled = false;
    const fetchCatalog = () => {
      setLoading(true);
      api.tools
        .getCatalog()
        .then((items) => {
          if (!cancelled && Array.isArray(items)) {
            setTools(items);
          }
        })
        .catch((err) => {
          console.error('Failed to load tools catalog:', err);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };

    fetchCatalog();
    const onReady = () => fetchCatalog();
    window.addEventListener('pywebviewready', onReady);
    return () => {
      cancelled = true;
      window.removeEventListener('pywebviewready', onReady);
    };
  }, [bridgeReady]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    tools.forEach((t) => {
      counts.set(t.category, (counts.get(t.category) || 0) + 1);
    });
    return [
      { name: 'All', count: tools.length },
      ...Array.from(counts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([name, count]) => ({ name, count })),
    ];
  }, [tools]);

  const filteredTools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tools.filter((t) => {
      if (selectedCategory !== 'All' && t.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    });
  }, [tools, searchQuery, selectedCategory]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-transparent text-white">
      {/* Top toolbar */}
      <div className="border-b border-white/10 px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-[16px] font-semibold tracking-tight text-white">
                Available Tools
              </h2>
              <span className="rounded-control border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[12px] tabular-nums text-white/70">
                {tools.length} registered
              </span>
            </div>
            <p className="mt-1 text-[13px] text-white/50">
              Tools are routed automatically per request. Type{' '}
              <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[12px] text-acid-400">
                *
              </code>{' '}
              in chat to search and attach a specific tool manually.
            </p>
          </div>

          <div className="relative w-full sm:w-80">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/40"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tools by name or description..."
              aria-label="Search tools"
              className="w-full rounded-control border border-white/15 bg-white/[0.04] py-2 pl-9 pr-8 text-[13px] text-white outline-none placeholder:text-white/35 focus:border-white/35"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Category filter bar */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {categories.map((cat) => {
            const active = selectedCategory === cat.name;
            return (
              <button
                key={cat.name}
                type="button"
                onClick={() => setSelectedCategory(cat.name)}
                className={`rounded-control px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  active
                    ? 'bg-white text-black'
                    : 'border border-white/10 bg-white/[0.03] text-white/60 hover:border-white/25 hover:text-white'
                }`}
              >
                {cat.name}{' '}
                <span className={active ? 'text-black/60' : 'text-white/35'}>
                  {cat.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tool list */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {loading ? (
          <div className="flex h-48 items-center justify-center text-[13px] text-white/45">
            Loading tools catalog...
          </div>
        ) : filteredTools.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center gap-2 text-center">
            <Wrench size={22} className="text-white/30" />
            <p className="text-[14px] text-white/60">No tools match your filter.</p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedCategory('All');
                }}
                className="mt-1 rounded-control border border-white/15 px-3 py-1 text-[12px] text-white/70 hover:bg-white/[0.06] hover:text-white"
              >
                Reset filters
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filteredTools.map((tool) => (
              <div
                key={tool.name}
                data-mascot-floor="true"
                className="flex flex-col justify-between rounded-sheet border border-white/12 bg-white/[0.02] p-4 transition-colors hover:border-white/25 hover:bg-white/[0.04]"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <code className="truncate font-mono text-[13px] font-semibold text-white">
                          {tool.name}
                        </code>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${
                            tool.source === 'zai'
                              ? 'bg-acid-400/15 text-acid-400'
                              : 'bg-white/10 text-white/65'
                          }`}
                        >
                          {tool.source === 'zai' ? 'Zai' : 'Thistle'}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-white/40">
                        <span>{tool.category}</span>
                        <span>•</span>
                        <span>{tool.permission}</span>
                      </div>
                    </div>

                    {onAttachToolInChat && (
                      <button
                        type="button"
                        onClick={() => onAttachToolInChat(tool)}
                        title={`Attach *${tool.name} in chat`}
                        className="flex shrink-0 items-center gap-1 rounded-control border border-white/15 px-2 py-1 text-[11px] text-white/70 transition-colors hover:border-acid-400/60 hover:bg-acid-400/10 hover:text-acid-400"
                      >
                        <Plus size={12} />
                        <span>Use</span>
                      </button>
                    )}
                  </div>

                  <p className="mt-2.5 text-[13px] leading-relaxed text-white/70">
                    {tool.description}
                  </p>
                </div>

                {tool.parameters && tool.parameters.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1 border-t border-white/8 pt-2.5">
                    <Sparkles size={11} className="mr-0.5 text-white/30" />
                    {tool.parameters.map((param) => (
                      <span
                        key={param}
                        className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-white/55"
                      >
                        {param}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
