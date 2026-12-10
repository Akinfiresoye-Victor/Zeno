import React, { useState } from 'react';
import { Lock, ShieldAlert, X } from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import { formatDurationMs } from '../../utils/studyGrading';
import { api } from '../../services/api';

export const FocusModeBanner: React.FC = () => {
  const {
    focusSession,
    nowMs,
    activeTool,
    openTool,
    startManualFocus,
    stopFocusMode,
    activeAttempt,
    setActiveAttempt,
    setResultsAttempt,
    refreshFocusSession,
  } = useStudyTools();

  const [manualMinutes, setManualMinutes] = useState(25);
  const [confirmExit, setConfirmExit] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  const remainingMs =
    focusSession.active && focusSession.endsAt
      ? Math.max(0, Date.parse(focusSession.endsAt) - nowMs)
      : null;

  const handleConfirmEarlyExit = async () => {
    setIsProcessing(true);
    try {
      if (activeAttempt && activeAttempt.status === 'in_progress') {
        if (activeAttempt.mode === 'exam') {
          const submitted = await api.studyTools.submitAssessment(activeAttempt.id, {
            answers: activeAttempt.answers,
            tabSwitches: activeAttempt.tabSwitches,
          });
          setActiveAttempt(null);
          setResultsAttempt(submitted);
          await refreshFocusSession();
        } else {
          await api.studyTools.abandonAssessment(activeAttempt.id);
          setActiveAttempt(null);
          await refreshFocusSession();
        }
      } else {
        await stopFocusMode();
      }
      setConfirmExit(false);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <>
      {/* Persistent Focus Mode Badge */}
      {focusSession.active && (
        <div
          role="status"
          aria-live="polite"
          style={{ borderColor: 'var(--color-flare-500)', background: 'var(--bg)' }}
          className="fixed bottom-4 left-4 z-50 flex items-center gap-2.5 px-3 py-2 rounded-[14px] border shadow-xl"
        >
          <span className="flex items-center justify-center w-6 h-6 rounded-full bg-flare-500/20 text-flare-400">
            <Lock size={13} />
          </span>
          <div className="text-xs">
            <div className="font-semibold text-[var(--text)]">
              Focus Mode {focusSession.reason === 'exam' ? '(Exam)' : focusSession.reason === 'test' ? '(Test)' : ''}
            </div>
            <div className="text-[11px] text-[var(--text-3)] font-mono">
              {remainingMs !== null ? `${formatDurationMs(remainingMs)} left` : 'AI assistance locked'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setConfirmExit(true)}
            className="ml-1 px-2 py-1 rounded-[6px] border border-flare-500/40 text-flare-300 hover:bg-flare-500/20 text-[11px] font-medium"
          >
            End
          </button>
        </div>
      )}

      {/* Early Exit Confirmation Modal */}
      {confirmExit && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4">
          <div
            style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
            className="w-full max-w-md rounded-[14px] border p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center gap-2 text-flare-400">
              <ShieldAlert size={18} />
              <h3 className="text-base font-semibold">End Focus Mode Early?</h3>
            </div>
            <p className="text-sm text-[var(--text-2)]">
              {activeAttempt?.mode === 'exam'
                ? 'Ending Focus Mode will submit your exam as it is right now.'
                : activeAttempt?.mode === 'test'
                  ? 'Ending Focus Mode will end your current test attempt and mark it as abandoned.'
                  : 'Ending Focus Mode will restore AI chat and generation tools.'}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmExit(false)}
                style={{ borderColor: 'var(--line)' }}
                className="px-3 py-1.5 rounded-[6px] border text-xs font-medium"
              >
                Keep Focusing
              </button>
              <button
                type="button"
                disabled={isProcessing}
                onClick={handleConfirmEarlyExit}
                className="px-3 py-1.5 rounded-[6px] bg-flare-500 hover:bg-flare-600 text-white text-xs font-semibold disabled:opacity-50"
              >
                {isProcessing ? 'Ending...' : 'Confirm End Focus'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Focus Mode Modal */}
      {activeTool === 'focus' && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
          <div
            style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
            className="w-full max-w-sm rounded-[14px] border p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold flex items-center gap-2">
                <Lock size={16} className="text-ember-500" />
                Manual Focus Mode
              </h3>
              <button type="button" onClick={() => openTool(null)} aria-label="Close Focus Mode dialog">
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-[var(--text-2)]">
              Lock all AI chat and generation endpoints on both the UI and server for a set duration. Your Timer and Scratchpad remain available.
            </p>
            <label className="block space-y-1 text-xs">
              <span className="text-[var(--text-2)]">Duration (minutes)</span>
              <input
                type="number"
                min={5}
                max={240}
                value={manualMinutes}
                onChange={(e) => setManualMinutes(Math.max(1, Number(e.target.value)))}
                style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                className="w-full px-3 py-2 rounded-[6px] border text-sm font-mono"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => openTool(null)}
                style={{ borderColor: 'var(--line)' }}
                className="px-3 py-1.5 rounded-[6px] border text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await startManualFocus(manualMinutes);
                  openTool(null);
                }}
                className="px-3 py-1.5 rounded-[6px] bg-ember-500 hover:bg-ember-600 text-white text-xs font-semibold"
              >
                Start Focus ({manualMinutes}m)
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
