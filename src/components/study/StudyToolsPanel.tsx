import React, { useState } from 'react';
import {
  BarChart3,
  BrainCircuit,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileSpreadsheet,
  GitBranch,
  GraduationCap,
  Layers,
  Lock,
  NotebookPen,
  Timer,
} from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import type { StudyToolId } from '../../types/studyTools';

interface ToolItem {
  id: StudyToolId;
  label: string;
  shortDesc: string;
  icon: React.ReactNode;
  aiPowered?: boolean;
}

const TOOLS: ToolItem[] = [
  { id: 'test', label: 'Practice Quiz', shortDesc: 'Questions with hints', icon: <ClipboardCheck size={16} />, aiPowered: true },
  { id: 'exam', label: 'Timed Exam', shortDesc: 'Strict test mode', icon: <GraduationCap size={16} />, aiPowered: true },
  { id: 'timer', label: 'Study Timer', shortDesc: 'Pomodoro & clock', icon: <Timer size={16} /> },
  { id: 'mermaid', label: 'Mind Maps', shortDesc: 'Visual diagrams', icon: <GitBranch size={16} />, aiPowered: false },
  { id: 'flashcards', label: 'Flashcards', shortDesc: 'Active recall deck', icon: <Layers size={16} /> },
  { id: 'summary', label: 'Summaries', shortDesc: 'Key points & outline', icon: <FileSpreadsheet size={16} />, aiPowered: true },
  { id: 'scratchpad', label: 'Scratchpad', shortDesc: 'Quick notes', icon: <NotebookPen size={16} /> },
  { id: 'stats', label: 'Study Stats', shortDesc: 'Progress & streak', icon: <BarChart3 size={16} /> },
  { id: 'focus', label: 'Focus Mode', shortDesc: 'Lock AI distractions', icon: <BrainCircuit size={16} /> },
];

export const StudyToolsPanel: React.FC = () => {
  const { activeTool, openTool, timer, focusSession, activeAttempt, studyMaterial } = useStudyTools();
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside
      aria-label="Study Tools"
      style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
      className={`shrink-0 border-b md:border-b-0 md:border-l flex flex-col transition-all ${
        collapsed ? 'md:w-12' : 'md:w-56'
      }`}
    >
      <div
        style={{ borderColor: 'var(--line)' }}
        className="flex items-center justify-between px-3 py-2 border-b"
      >
        {!collapsed && (
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-semibold tracking-wide uppercase text-[var(--text-2)] truncate">
              Study Tools
            </span>
            {focusSession.active && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-flare-500/20 text-flare-300 text-[10px] font-semibold">
                <Lock size={10} />
                Focus
              </span>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand Study Tools' : 'Collapse Study Tools'}
          title={collapsed ? 'Expand Study Tools' : 'Collapse Study Tools'}
          className="p-1 rounded-[6px] hover:bg-white/10 text-[var(--text-2)] ml-auto"
        >
          {collapsed ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
        </button>
      </div>

      {/* Responsive grid on mobile, vertical list on desktop */}
      {!collapsed && (
        <div
          style={{ borderColor: 'var(--line)' }}
          className="px-3 py-2 border-b text-[11px] text-[var(--text-3)] truncate"
          title={studyMaterial?.name || 'Pick a file in any tool or open a note to study'}
        >
          {studyMaterial?.name ? `Material: ${studyMaterial.name}` : 'No file loaded (pick in any tool)'}
        </div>
      )}
      <div className={`p-2 gap-1.5 ${collapsed ? 'flex md:flex-col items-center overflow-x-auto' : 'grid grid-cols-3 sm:grid-cols-5 md:flex md:flex-col overflow-x-auto'}`}>
        {TOOLS.map((tool) => {
          const isActive =
            tool.id === 'timer'
              ? timer.visible
              : tool.id === 'focus'
                ? focusSession.active
                : activeTool === tool.id;
          const lockedByFocus = focusSession.active && tool.aiPowered;

          return (
            <button
              key={tool.id}
              type="button"
              disabled={lockedByFocus}
              onClick={() => openTool(tool.id)}
              title={lockedByFocus ? 'Disabled while Focus Mode is active' : `${tool.label} — ${tool.shortDesc}`}
              style={{
                borderColor: isActive ? 'var(--color-ember-500)' : 'var(--line)',
                background: isActive ? 'var(--surface-3)' : 'transparent',
              }}
              className={`flex items-center gap-2.5 px-2.5 py-2 rounded-[6px] border text-left transition ${
                collapsed ? 'justify-center w-9 h-9 px-0' : 'w-full'
              } ${lockedByFocus ? 'opacity-45 cursor-not-allowed' : 'hover:bg-white/5'}`}
            >
              <span className={isActive ? 'text-ember-500' : 'text-[var(--text-2)]'}>
                {lockedByFocus ? <Lock size={15} /> : tool.icon}
              </span>
              {!collapsed && (
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium truncate text-[var(--text)]">{tool.label}</div>
                  <div className="text-[10px] text-[var(--text-3)] truncate hidden md:block">
                    {lockedByFocus ? 'Locked in Focus' : tool.shortDesc}
                  </div>
                </div>
              )}
            </button>
          );
        })}

        {activeAttempt && !collapsed && (
          <button
            type="button"
            onClick={() => openTool(activeAttempt.mode)}
            className="col-span-full mt-1 px-2.5 py-2 rounded-[6px] bg-ember-500/20 border border-ember-500/50 text-ember-300 text-xs font-semibold text-center hover:bg-ember-500/30"
          >
            Resume Active {activeAttempt.mode === 'exam' ? 'Exam' : 'Test'}
          </button>
        )}
      </div>
    </aside>
  );
};
