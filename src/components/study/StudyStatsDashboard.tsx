import React, { useEffect, useState } from 'react';
import { BarChart3, Flame, Loader2, X } from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import { api } from '../../services/api';
import { formatDurationMs } from '../../utils/studyGrading';
import type { StudyStats } from '../../types/studyTools';

export const StudyStatsDashboard: React.FC = () => {
  const { activeTool, openTool } = useStudyTools();
  const [stats, setStats] = useState<StudyStats | null>(null);
  const [loading, setLoading] = useState(false);

  const isOpen = activeTool === 'stats';

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    api.studyTools
      .getStats()
      .then(setStats)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [isOpen]);

  if (!isOpen) return null;

  const trend = stats?.scoreTrend || [];
  const chartW = 520;
  const chartH = 140;
  const padX = 24;
  const padY = 16;

  const points = trend.map((item, idx) => {
    const x =
      trend.length === 1
        ? chartW / 2
        : padX + (idx / (trend.length - 1)) * (chartW - padX * 2);
    const y = padY + ((100 - item.percentage) / 100) * (chartH - padY * 2);
    return { ...item, x, y };
  });

  const polyline = points.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Study Stats Dashboard"
        style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
        className="w-full max-w-4xl max-h-[88vh] rounded-[14px] border flex flex-col overflow-hidden shadow-2xl"
      >
        <div
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="flex items-center justify-between px-5 py-3 border-b"
        >
          <div className="flex items-center gap-2">
            <BarChart3 size={16} className="text-ember-500" />
            <h2 className="text-sm font-semibold">Study Stats Dashboard</h2>
          </div>
          <button type="button" onClick={() => openTool(null)} aria-label="Close Study Stats" className="p-1.5 rounded hover:bg-white/10">
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading || !stats ? (
            <div className="flex items-center justify-center py-16 text-xs text-[var(--text-3)] gap-2">
              <Loader2 size={15} className="animate-spin" /> Loading study analytics...
            </div>
          ) : (
            <>
              {/* Top Metric Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-4 rounded-[14px] border">
                  <div className="text-[11px] text-[var(--text-3)]">Total Study Time</div>
                  <div className="text-xl font-bold font-mono mt-1">
                    {formatDurationMs(stats.totalStudySeconds * 1000)}
                  </div>
                </div>
                <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-4 rounded-[14px] border">
                  <div className="text-[11px] text-[var(--text-3)]">Tests & Exams</div>
                  <div className="text-xl font-bold mt-1">
                    {stats.totalTestsTaken + stats.totalExamsTaken}
                  </div>
                  <div className="text-[10px] text-[var(--text-3)]">
                    {stats.totalTestsTaken} tests · {stats.totalExamsTaken} exams
                  </div>
                </div>
                <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-4 rounded-[14px] border">
                  <div className="text-[11px] text-[var(--text-3)]">Average Score</div>
                  <div className="text-xl font-bold mt-1 text-acid-400">{stats.averageScorePercent}%</div>
                </div>
                <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-4 rounded-[14px] border">
                  <div className="text-[11px] text-[var(--text-3)]">Study Streak</div>
                  <div className="text-xl font-bold mt-1 flex items-center gap-1.5 text-ember-400">
                    <Flame size={18} />
                    {stats.currentStreakDays} day{stats.currentStreakDays === 1 ? '' : 's'}
                  </div>
                </div>
              </div>

              {/* Score Trend Chart */}
              <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-4 rounded-[14px] border space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-3)]">
                  Score Trend Over Time
                </h3>
                {points.length === 0 ? (
                  <p className="text-xs text-[var(--text-3)] py-6 text-center">
                    Complete a Test or Exam to see your score trend.
                  </p>
                ) : (
                  <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full h-36 overflow-visible">
                    <line x1={padX} y1={padY} x2={chartW - padX} y2={padY} stroke="var(--line)" strokeDasharray="3 3" />
                    <line x1={padX} y1={chartH / 2} x2={chartW - padX} y2={chartH / 2} stroke="var(--line)" strokeDasharray="3 3" />
                    <line x1={padX} y1={chartH - padY} x2={chartW - padX} y2={chartH - padY} stroke="var(--line)" />
                    {points.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="var(--color-ember-500)"
                        strokeWidth="2.5"
                        points={polyline}
                      />
                    )}
                    {points.map((p) => (
                      <g key={p.id}>
                        <circle cx={p.x} cy={p.y} r="4" fill="var(--color-ember-500)" />
                        <text x={p.x} y={p.y - 8} textAnchor="middle" fill="var(--text-2)" fontSize="10">
                          {p.percentage}%
                        </text>
                      </g>
                    ))}
                  </svg>
                )}
              </div>

              {/* Weakest Topics & Recent Sessions */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-4 rounded-[14px] border space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-3)]">
                    Weakest Topics
                  </h3>
                  {stats.weakestTopics.length === 0 ? (
                    <p className="text-xs text-[var(--text-3)]">No topic breakdown data yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {stats.weakestTopics.map((wt) => (
                        <div key={wt.topic} className="space-y-1 text-xs">
                          <div className="flex justify-between">
                            <span className="truncate">{wt.topic}</span>
                            <span className="font-mono">{wt.percent}%</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className={`h-full ${wt.percent >= 70 ? 'bg-acid-400' : wt.percent >= 50 ? 'bg-solar-400' : 'bg-flare-400'}`}
                              style={{ width: `${wt.percent}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-4 rounded-[14px] border space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-3)]">
                    Recent Timer Sessions
                  </h3>
                  {stats.recentSessions.length === 0 ? (
                    <p className="text-xs text-[var(--text-3)]">No timer sessions logged yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                      {stats.recentSessions.map((s) => (
                        <div key={s.id} className="flex items-center justify-between py-1 border-b" style={{ borderColor: 'var(--line)' }}>
                          <span className="truncate">{s.label}</span>
                          <span className="font-mono text-[var(--text-3)] shrink-0 ml-2">
                            {formatDurationMs(s.durationSeconds * 1000)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
