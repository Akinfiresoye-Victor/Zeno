import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Bot,
  Brain,
  Cpu,
  FolderOpen,
  GraduationCap,
  HelpCircle,
  Keyboard,
  Layers,
  Palette,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  SplitSquareHorizontal,
  Terminal,
  Wrench,
  Zap,
} from 'lucide-react';
import { NavigationTab } from '../types';

interface HelpPageProps {
  workspaceDir: string;
  onNavigate?: (tab: NavigationTab) => void;
  onToggleSplit?: () => void;
}

type HelpCategory = 'all' | 'workspace' | 'ollama' | 'safety' | 'personalization';

const CATEGORIES: { id: HelpCategory; label: string }[] = [
  { id: 'all', label: 'All Guides' },
  { id: 'workspace', label: 'Workspace & Study' },
  { id: 'ollama', label: 'Local AI & Ollama' },
  { id: 'safety', label: 'Safety & Tools' },
  { id: 'personalization', label: 'Themes & Mascot' },
];

interface HelpSection {
  id: string;
  category: Exclude<HelpCategory, 'all'>;
  title: string;
  badge: string;
  icon: React.ReactNode;
  summary: string;
  items: { heading: string; body: string }[];
  action?: { label: string; tab?: NavigationTab; split?: boolean };
}

export const HelpPage: React.FC<HelpPageProps> = ({ workspaceDir, onNavigate, onToggleSplit }) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<HelpCategory>('all');

  const sections: HelpSection[] = useMemo(
    () => [
      {
        id: 'chat-assistant',
        category: 'workspace',
        title: 'AI Chat & Assistant',
        badge: 'Chat',
        icon: <Bot size={16} />,
        summary: 'Full-featured AI workspace with streaming, attachments, screen capture, thinking levels, and *tool execution.',
        items: [
          {
            heading: 'Thinking Levels (Auto, Basic, Medium, Expert)',
            body: 'Choose Basic for fast answers, Medium for balanced reasoning, Expert for deep multi-step coding/analysis, or Auto to let Zeno adapt per prompt.',
          },
          {
            heading: 'Attachments & Screen Capture',
            body: 'Drag and drop files or folders into the composer, or click the camera icon to capture a display, app window, or browser tab.',
          },
          {
            heading: 'Message Controls & Memory',
            body: 'Edit any sent message, retry responses, copy formatted code blocks, and stop streaming mid-turn.',
          },
        ],
        action: { label: 'Open Chat', tab: 'assistant' },
      },
      {
        id: 'split-scratchpad',
        category: 'workspace',
        title: 'Split View & Scratchpad',
        badge: 'Ctrl + \\',
        icon: <SplitSquareHorizontal size={16} />,
        summary: 'Work side-by-side with Scratchpad notes, File Reader, full AI Assistant, or Study Tools.',
        items: [
          {
            heading: 'Scratchpad (ZenoWorkspace/scratchfiles)',
            body: `Quick Scratchpad auto-saves to ${workspaceDir || '~/Documents/ZenoWorkspace'}/scratchfiles/scratchpad.md. The scratchfiles folder is created automatically, and the dropdown lists only your scratchpad files.`,
          },
          {
            heading: 'Reader (Auto-Linked to Study Tools)',
            body: 'Open PDFs, DOCX, Markdown, code, spreadsheets, or images in Reader. Readable files automatically become active in Study Tools.',
          },
          {
            heading: 'Full Split AI',
            body: 'The AI tab in Split View has every feature of the main Chat tab: attachments, screen capture, thinking levels, streaming, and *tools.',
          },
        ],
        action: { label: 'Toggle Split View', split: true },
      },
      {
        id: 'study-tools',
        category: 'workspace',
        title: 'Study Mode & Study Tools',
        badge: 'Study',
        icon: <GraduationCap size={16} />,
        summary: 'Study Desk AI plus quizzes, timed exams, flashcards, summaries, mind maps, focus mode, and timer.',
        items: [
          {
            heading: 'Zero-Friction Material Loading',
            body: 'Open a file in Study Mode or Split Reader to load it automatically, or click "Choose File" / "Paste Text" directly inside Quizzes, Flashcards, Summaries, or Mind Maps.',
          },
          {
            heading: 'Study Desk AI',
            body: 'Study Mode keeps its own dedicated Study AI side-by-side with your study library and document viewer.',
          },
          {
            heading: 'Focus Mode & Study Timer',
            body: 'Use Pomodoro/Stopwatch timers and Focus Mode to lock AI distractions for a set duration while keeping your Scratchpad and Timer available.',
          },
        ],
        action: { label: 'Open Study', tab: 'study' },
      },
      {
        id: 'projects',
        category: 'workspace',
        title: 'Projects & Knowledge',
        badge: 'Projects',
        icon: <Layers size={16} />,
        summary: 'Organize files, instructions, and conversations into isolated project spaces.',
        items: [
          {
            heading: 'Isolated Context & Memory',
            body: 'Each project keeps its own chats, workspace folder, and project-specific memory so unrelated tasks never bleed into each other.',
          },
          {
            heading: 'Document Retrieval',
            body: 'Index project files so Zeno can retrieve relevant snippets automatically during project chats.',
          },
        ],
        action: { label: 'Open Projects', tab: 'projects' },
      },
      {
        id: 'ide-gladiolus',
        category: 'workspace',
        title: 'Thistle IDE & ZenoGladiolus',
        badge: 'IDE',
        icon: <Terminal size={16} />,
        summary: 'Built-in code editor, integrated terminal, IDE Agent, and Gladiolus automated test verification.',
        items: [
          {
            heading: 'Editor & Integrated Terminal',
            body: 'Browse ZenoWorkspace folders, edit code with syntax highlighting, run scripts directly, or execute shell commands in the terminal.',
          },
          {
            heading: 'ZenoGladiolus Verification',
            body: 'Click Test in Thistle IDE to have ZenoGladiolus generate and run automated tests for your active file/project, verifying behavior and reporting pass/fail results.',
          },
        ],
        action: { label: 'Open IDE', tab: 'ide' },
      },
      {
        id: 'files-viewers',
        category: 'workspace',
        title: 'Workspace Files & Viewers',
        badge: 'Files',
        icon: <FolderOpen size={16} />,
        summary: 'Browse ZenoWorkspace and preview documents, code, data, media, and archives in-app.',
        items: [
          {
            heading: 'Supported Formats',
            body: 'Built-in viewers for PDF, DOCX, Markdown, code/text, CSV/XLSX spreadsheets, images, audio/video, and ZIP archives.',
          },
          {
            heading: 'Safe File Operations',
            body: `All workspace creation and editing stays inside ${workspaceDir || '~/Documents/ZenoWorkspace'} unless you explicitly open another file.`,
          },
        ],
        action: { label: 'Open Files', tab: 'files' },
      },
      {
        id: 'ollama-tiers',
        category: 'ollama',
        title: 'Ollama Local Models (Low → Ultra)',
        badge: 'Local AI',
        icon: <Cpu size={16} />,
        summary: 'Hardware-calibrated local model orchestration that keeps small laptops fast and workstations maxed out.',
        items: [
          {
            heading: 'Low Tier (Smart RAM Saver)',
            body: 'Uses a 2K–4K bucketed context window (num_ctx), heuristic sticky prompt routing (zero extra model calls), 75%→50% hysteresis compaction with extractive recaps, automatic unload (keep_alive=0) when switching models, and 1 auto-continuation.',
          },
          {
            heading: 'Medium Tier (Balanced Laptop)',
            body: 'Expands to 4K–8K sticky context, enables proactive model warm-up on selection, thermal-safe CPU thread caps, 75%→50% prefix-cache compaction, and up to 2 auto-continuations on code replies.',
          },
          {
            heading: 'High Tier (Performance & GPU)',
            body: 'Uses 8K–12K sticky context, full GPU offload (num_gpu=-1), 75%→45% compaction for fewer cache invalidations, proactive warm-up, and up to 3 auto-continuations.',
          },
          {
            heading: 'Ultra Tier (Workstation Max)',
            body: 'Unlocks 16K–32K sticky context, 15-minute warm VRAM keep-alive, 4,096 output token budget, 12-turn recent history, and full GPU offload.',
          },
        ],
        action: { label: 'Open Ollama Setup', tab: 'settings' },
      },
      {
        id: 'ollama-tricks',
        category: 'ollama',
        title: 'How Ollama Optimization Works',
        badge: 'Engine',
        icon: <Zap size={16} />,
        summary: 'Behind-the-scenes techniques that prevent model reloads, silent truncation, and slow prefills.',
        items: [
          {
            heading: 'Sticky Context Buckets & Prefix Caching',
            body: 'num_ctx is rounded to fixed buckets (2K, 4K, 8K, 12K, 16K, 32K) and held constant per session so Ollama does not reload weights between turns. Compaction triggers at 75% and drops to 45–50% in one step to preserve the KV prefix cache.',
          },
          {
            heading: 'Sticky Routing & Token Calibration',
            body: 'Short follow-ups inherit the previous route (chat, code, or hybrid) to tune temperature and repeat_penalty without an extra classifier call. Token estimates adapt to code vs prose and calibrate against prompt_eval_count.',
          },
          {
            heading: 'Safe Auto-Continuation',
            body: 'If a code reply hits the output limit (done_reason="length"), ZenoThistle continues seamlessly and strips overlapping characters.',
          },
        ],
        action: { label: 'Open Settings', tab: 'settings' },
      },
      {
        id: 'tools-catalog',
        category: 'safety',
        title: 'Tools Catalog (117+ Tools)',
        badge: '*tool',
        icon: <Wrench size={16} />,
        summary: 'Native Zeno tools plus Zai tools for files, web search, Python, git, databases, and system diagnostics.',
        items: [
          {
            heading: 'Pinning Tools with *',
            body: 'Type * in Chat (or click Attach in the Tools tab) to pin a specific tool like *web_search, *run_python, *read_file, or *git_status.',
          },
          {
            heading: 'Category Permissions',
            body: 'Every tool belongs to a permission category (file read/write, Python, web, dev tools, screen capture, clipboard, app launch) controlled in Settings.',
          },
        ],
        action: { label: 'Open Tools', tab: 'tools' },
      },
      {
        id: 'memory-lobes',
        category: 'safety',
        title: 'Long-Term Memory',
        badge: 'Memory',
        icon: <Brain size={16} />,
        summary: 'Five structured memory lobes plus AI synthesis to remember your preferences and context.',
        items: [
          {
            heading: 'Five Memory Lobes',
            body: 'Memory is organized into instructions, personal, preferences, projects, and work lobes—viewable and editable anytime.',
          },
          {
            heading: 'AI Memory Synthesis',
            body: 'Paste raw notes and let Zeno synthesize and merge them cleanly without duplicating existing facts.',
          },
        ],
        action: { label: 'Open Memory', tab: 'memory' },
      },
      {
        id: 'orchid-gladiolus',
        category: 'safety',
        title: 'Orchid Safety & Gladiolus',
        badge: 'Protection',
        icon: <ShieldCheck size={16} />,
        summary: 'Orchid audits tool calls and blocks unsafe commands; Gladiolus verifies code and outputs.',
        items: [
          {
            heading: 'Orchid Security Kernel',
            body: 'Automatically blocks destructive commands (like rm -rf or format) and writes to protected system paths (like C:\\Windows), while logging audited tool calls.',
          },
          {
            heading: 'Gladiolus Verification',
            body: 'Checks generated code, syntax, stubs, and tests across Chat, Split AI, and Thistle IDE. View live status in the header and audit logs in Settings.',
          },
        ],
        action: { label: 'Open Settings', tab: 'settings' },
      },
      {
        id: 'mascot',
        category: 'personalization',
        title: 'ThistleBuddy Mascot',
        badge: 'Mascot',
        icon: <Sparkles size={16} />,
        summary: 'Your interactive desktop companion with moods, page-aware quips, and customizable wardrobe.',
        items: [
          {
            heading: 'Moods & Reactions',
            body: 'ThistleBuddy reacts to your current page, Orchid blocks, theme changes, and chat activity.',
          },
          {
            heading: 'Wardrobe & Reduced Motion',
            body: 'Customize outfits and accessories in the Mascot tab; respects system reduced-motion and Low performance mode.',
          },
        ],
        action: { label: 'Open Mascot', tab: 'mascot' },
      },
      {
        id: 'themes-ambient',
        category: 'personalization',
        title: 'Themes & Ambient Effects',
        badge: 'Themes',
        icon: <Palette size={16} />,
        summary: 'Six curated themes with live hover-preview in the sidebar, subtle workspace animations, and mascot reactions.',
        items: [
          {
            heading: 'Sidebar Hover-Preview Picker',
            body: 'Hover the theme button at the bottom of the left sidebar to reveal the right arrow, click to open the theme list, and hover any theme to preview it live before clicking to save.',
          },
          {
            heading: 'Snow, Forest, Abyss, Violet, Grey & Dark',
            body: 'Snow brings crisp winter light with falling snowflakes; Forest adds a woodland canopy breeze; Abyss drifts with ocean motes; Violet sparkles with twilight stardust.',
          },
          {
            heading: 'Theme Animation Levels (Low / Medium / High)',
            body: 'Control how lively ambient effects are in Settings → Appearance: Low turns animations off, Medium keeps them gentle, and High enables full ambient effects and playful ThistleBuddy reactions.',
          },
        ],
        action: { label: 'Open Appearance', tab: 'settings' },
      },
      {
        id: 'thistle-mini',
        category: 'workspace',
        title: 'Thistle Mini',
        badge: 'Mini',
        icon: <Zap size={16} />,
        summary: 'Lightweight floating companion for quick errands, routines, and Orchid-guarded automation.',
        items: [
          {
            heading: 'Autonomy Modes (Ask, Assist, Auto)',
            body: 'Ask confirms every action; Assist allows reads and asks before changes; Auto runs Orchid-approved actions without extra prompts.',
          },
          {
            heading: 'Routines & Context',
            body: 'Launch quick tasks from the floating bar or system tray without switching away from your active window.',
          },
        ],
        action: { label: 'Open Mini', tab: 'mini' },
      },
      {
        id: 'settings-perf',
        category: 'personalization',
        title: 'Settings, Themes & Performance',
        badge: 'Config',
        icon: <Settings size={16} />,
        summary: 'API key slots, 6 UI themes, 4 performance modes, Advanced engine tuning, and live telemetry.',
        items: [
          {
            heading: 'Performance Modes (Low, Medium, High, Ultra)',
            body: 'Low disables Thistle IDE and animations to save RAM/CPU; High and Ultra unlock full responsiveness and timing overlays.',
          },
          {
            heading: 'Advanced Engine Tuning',
            body: 'Expand Advanced in Settings to adjust max agent steps, output token caps, Python sandbox timeout, file read limits, and V2 Orchestrator.',
          },
        ],
        action: { label: 'Open Settings', tab: 'settings' },
      },
    ],
    [workspaceDir],
  );

  const shortcuts = [
    { keys: 'Ctrl + \\', desc: 'Toggle Split View pane' },
    { keys: 'Ctrl + S', desc: 'Save Settings or active file in editors' },
    { keys: 'Enter', desc: 'Send message in Chat / Study AI' },
    { keys: 'Shift + Enter', desc: 'Insert a new line in the message box' },
    { keys: '*', desc: 'Pin a tool in Chat composer' },
    { keys: 'Drag Divider', desc: 'Resize Split View or Chat sidebar (double-click to reset)' },
  ];

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sections.filter((s) => {
      if (category !== 'all' && s.category !== category) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.badge.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        s.items.some((it) => it.heading.toLowerCase().includes(q) || it.body.toLowerCase().includes(q))
      );
    });
  }, [sections, query, category]);

  return (
    <div className="flex-1 overflow-y-auto" style={{ background: 'transparent', color: 'var(--text)' }}>
      <div className="mx-auto max-w-5xl px-6 py-8 space-y-6">
        <header data-mascot-floor="true" className="flex flex-wrap items-end justify-between gap-4 border-b pb-5" style={{ borderColor: 'var(--line)' }}>
          <div>
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[var(--text-3)]">
              <BookOpen size={13} />
              <span>ZenoThistle Reference Library</span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight">Help Library &amp; Guides</h1>
            <p className="mt-1 text-sm text-[var(--text-2)]">
              Detailed guides for Chat, Split View, Study Tools, IDE, Local Ollama (Low–Ultra), Themes, Orchid &amp; Gladiolus, Memory, Mascot, and Settings.
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-3)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the library..."
              aria-label="Search help topics"
              style={{ background: 'var(--surface-1)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
              className="w-full rounded-control border py-2 pl-8 pr-3 text-xs outline-none"
            />
          </div>
        </header>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Help categories">
          {CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(cat.id)}
                style={{
                  background: active ? 'var(--text)' : 'var(--surface-1)',
                  color: active ? 'var(--bg)' : 'var(--text-2)',
                  borderColor: active ? 'var(--text)' : 'var(--line)',
                }}
                className="rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors"
              >
                {cat.label}
              </button>
            );
          })}
          <span className="ml-auto text-xs font-mono text-[var(--text-3)]">
            {filteredSections.length} {filteredSections.length === 1 ? 'guide' : 'guides'}
          </span>
        </div>

        {/* Keyboard Shortcuts Card */}
        <section
          data-mascot-floor="true"
          style={{ background: 'var(--surface-1)', borderColor: 'var(--line)' }}
          className="rounded-xl border p-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Keyboard size={15} className="text-ember-400" />
            <h2>Keyboard Shortcuts</h2>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {shortcuts.map((sc) => (
              <div
                key={sc.keys}
                style={{ background: 'var(--bg)', borderColor: 'var(--line)' }}
                className="flex items-center justify-between gap-3 rounded-control border px-3 py-2 text-xs"
              >
                <span className="text-[var(--text-2)]">{sc.desc}</span>
                <kbd
                  style={{ background: 'var(--surface-2)', borderColor: 'var(--line-strong)' }}
                  className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[11px] text-[var(--text)]"
                >
                  {sc.keys}
                </kbd>
              </div>
            ))}
          </div>
        </section>

        {/* Feature Sections */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredSections.map((sec) => (
            <section
              key={sec.id}
              style={{ background: 'var(--surface-1)', borderColor: 'var(--line)' }}
              className="flex flex-col justify-between rounded-xl border p-5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <span className="text-ember-400">{sec.icon}</span>
                    <h2>{sec.title}</h2>
                  </div>
                  <span
                    style={{ background: 'var(--bg)', borderColor: 'var(--line)' }}
                    className="rounded border px-2 py-0.5 font-mono text-[10px] text-[var(--text-3)]"
                  >
                    {sec.badge}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-[var(--text-2)]">{sec.summary}</p>
                <div className="mt-4 space-y-3">
                  {sec.items.map((item) => (
                    <div key={item.heading} className="border-l-2 pl-3" style={{ borderColor: 'var(--line-strong)' }}>
                      <h3 className="text-xs font-semibold text-[var(--text)]">{item.heading}</h3>
                      <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-3)]">{item.body}</p>
                    </div>
                  ))}
                </div>
              </div>

              {sec.action && (
                <div className="mt-4 pt-3 border-t" style={{ borderColor: 'var(--line)' }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (sec.action?.split) onToggleSplit?.();
                      else if (sec.action?.tab) onNavigate?.(sec.action.tab);
                    }}
                    style={{ borderColor: 'var(--line-strong)', background: 'var(--bg)' }}
                    className="rounded-control border px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)]"
                  >
                    {sec.action.label}
                  </button>
                </div>
              )}
            </section>
          ))}
        </div>

        {filteredSections.length === 0 && (
          <div className="rounded-xl border p-8 text-center text-sm text-[var(--text-3)]" style={{ borderColor: 'var(--line)' }}>
            No help topics matched &ldquo;{query}&rdquo;. Try searching for scratchpad, orchid, gladiolus, mascot, mini, or shortcuts.
          </div>
        )}
      </div>
    </div>
  );
};

export default HelpPage;
