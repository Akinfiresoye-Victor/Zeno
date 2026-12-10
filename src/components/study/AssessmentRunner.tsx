import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flag,
  Lightbulb,
  Loader2,
  Maximize,
  Pause,
  Play,
  Send,
} from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import { api } from '../../services/api';
import { formatDurationMs, gradeObjectiveQuestion, isObjectiveType } from '../../utils/studyGrading';
import type { StudyQuestion } from '../../types/studyTools';

interface AssessmentRunnerProps {
  activeModel: string;
  apiKey: string;
}

export const AssessmentRunner: React.FC<AssessmentRunnerProps> = ({ activeModel, apiKey }) => {
  const {
    activeAttempt,
    setActiveAttempt,
    setResultsAttempt,
    refreshFocusSession,
  } = useStudyTools();

  const [currentIdx, setCurrentIdx] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [hints, setHints] = useState<Record<string, string>>({});
  const [loadingHint, setLoadingHint] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [warningToast, setWarningToast] = useState('');
  const [needsFullscreenPrompt, setNeedsFullscreenPrompt] = useState(false);
  const [instantFeedbackIds, setInstantFeedbackIds] = useState<Set<string>>(new Set());
  const warned5mRef = useRef(false);
  const warned1mRef = useRef(false);
  const autoSubmittedRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const attemptId = activeAttempt?.id;
  const isExam = activeAttempt?.mode === 'exam';

  // Tick timer
  useEffect(() => {
    if (!activeAttempt || activeAttempt.status !== 'in_progress') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [activeAttempt]);

  // Reset per-attempt refs when attempt changes
  useEffect(() => {
    setCurrentIdx(0);
    setHints({});
    setInstantFeedbackIds(new Set());
    warned5mRef.current = false;
    warned1mRef.current = false;
    autoSubmittedRef.current = false;
  }, [attemptId]);

  // Request fullscreen on Exam start & monitor fullscreen exit
  useEffect(() => {
    if (!isExam || !activeAttempt) return;
    const reqFs = async () => {
      try {
        if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
          await containerRef.current.requestFullscreen();
        }
      } catch {
        setNeedsFullscreenPrompt(true);
      }
    };
    void reqFs();

    const onFsChange = () => {
      if (!document.fullscreenElement && activeAttempt.status === 'in_progress') {
        setNeedsFullscreenPrompt(true);
      } else {
        setNeedsFullscreenPrompt(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [isExam, attemptId]);

  // Tab-switch detection during Exam
  useEffect(() => {
    if (!isExam || !activeAttempt || activeAttempt.status !== 'in_progress') return;

    const recordSwitch = () => {
      const ev = { timestamp: new Date().toISOString() };
      setActiveAttempt((prev) => {
        if (!prev) return prev;
        const nextSwitches = [...prev.tabSwitches, ev];
        api.studyTools.saveProgress(prev.id, { tabSwitches: nextSwitches }).catch(() => {});
        return { ...prev, tabSwitches: nextSwitches };
      });
    };

    const onVisibility = () => {
      if (document.hidden) {
        recordSwitch();
      } else {
        setWarningToast('Tab switch detected and logged for this Exam.');
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [isExam, attemptId, setActiveAttempt]);

  // Auto-clear warning toast
  useEffect(() => {
    if (!warningToast) return;
    const t = window.setTimeout(() => setWarningToast(''), 4500);
    return () => window.clearTimeout(t);
  }, [warningToast]);

  const handleSubmit = useCallback(async () => {
    if (!activeAttempt || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const graded = await api.studyTools.submitAssessment(activeAttempt.id, {
        answers: activeAttempt.answers,
        tabSwitches: activeAttempt.tabSwitches,
        model: activeModel,
        customApiKey: apiKey,
      });
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {}
      }
      setActiveAttempt(null);
      setResultsAttempt(graded);
      await refreshFocusSession();
    } catch (err: any) {
      setWarningToast(err?.message || 'Submission failed. Please retry.');
    } finally {
      setIsSubmitting(false);
      setShowSubmitConfirm(false);
    }
  }, [activeAttempt, isSubmitting, activeModel, apiKey, setActiveAttempt, setResultsAttempt, refreshFocusSession]);

  // Countdown remaining calculation + warnings + auto-submit
  const totalAllowedMs = activeAttempt?.config.timeLimitMinutes
    ? activeAttempt.config.timeLimitMinutes * 60_000
    : null;

  let remainingMs: number | null = null;
  if (activeAttempt?.endsAt) {
    const effectiveNow = activeAttempt.pausedAt ? Date.parse(activeAttempt.pausedAt) : nowMs;
    remainingMs = Math.max(0, Date.parse(activeAttempt.endsAt) - effectiveNow);
  }

  useEffect(() => {
    if (remainingMs === null || !activeAttempt || activeAttempt.pausedAt) return;
    if (remainingMs <= 5 * 60_000 && remainingMs > 60_000 && !warned5mRef.current) {
      warned5mRef.current = true;
      setWarningToast('5 minutes remaining!');
    }
    if (remainingMs <= 60_000 && remainingMs > 0 && !warned1mRef.current) {
      warned1mRef.current = true;
      setWarningToast('1 minute remaining!');
    }
    if (remainingMs <= 0 && !autoSubmittedRef.current) {
      autoSubmittedRef.current = true;
      void handleSubmit();
    }
  }, [remainingMs, activeAttempt, handleSubmit]);

  if (!activeAttempt) return null;

  const questions = activeAttempt.questions;
  const currentQ = questions[currentIdx];
  const answeredCount = questions.filter((q) => {
    const a = activeAttempt.answers[q.id];
    return Array.isArray(a) ? a.length > 0 : Boolean(String(a ?? '').trim());
  }).length;
  const unansweredCount = questions.length - answeredCount;
  const isFlagged = currentQ ? activeAttempt.flaggedIds.includes(currentQ.id) : false;

  const persistProgress = (patch: Partial<typeof activeAttempt>) => {
    setActiveAttempt((prev) => (prev ? { ...prev, ...patch } : prev));
    api.studyTools.saveProgress(activeAttempt.id, patch).catch(() => {});
  };

  const setAnswer = (questionId: string, value: string) => {
    const nextAnswers = { ...activeAttempt.answers, [questionId]: value };
    persistProgress({ answers: nextAnswers });
  };

  const toggleFlag = (questionId: string) => {
    const nextFlags = activeAttempt.flaggedIds.includes(questionId)
      ? activeAttempt.flaggedIds.filter((id) => id !== questionId)
      : [...activeAttempt.flaggedIds, questionId];
    persistProgress({ flaggedIds: nextFlags });
  };

  const togglePauseTest = () => {
    if (isExam) return;
    if (activeAttempt.pausedAt) {
      const pausedDuration = Date.now() - Date.parse(activeAttempt.pausedAt);
      const nextEndsAt = activeAttempt.endsAt
        ? new Date(Date.parse(activeAttempt.endsAt) + pausedDuration).toISOString()
        : null;
      persistProgress({
        pausedAt: null,
        pausedTotalMs: (activeAttempt.pausedTotalMs || 0) + pausedDuration,
        endsAt: nextEndsAt,
      });
    } else {
      persistProgress({ pausedAt: new Date().toISOString() });
    }
  };

  const requestHint = async () => {
    if (isExam || !currentQ || loadingHint) return;
    setLoadingHint(true);
    try {
      const res = await api.studyTools.requestHint(activeAttempt.id, currentQ.id);
      setHints((prev) => ({ ...prev, [currentQ.id]: res.hint }));
      if (!activeAttempt.hintsUsedIds.includes(currentQ.id)) {
        setActiveAttempt((prev) =>
          prev ? { ...prev, hintsUsedIds: [...prev.hintsUsedIds, currentQ.id] } : prev,
        );
      }
    } catch (err: any) {
      setWarningToast(err?.message || 'Could not load hint.');
    } finally {
      setLoadingHint(false);
    }
  };

  const timerRatio =
    remainingMs !== null && totalAllowedMs ? remainingMs / totalAllowedMs : 1;
  const timerColor =
    timerRatio <= 0.1
      ? 'text-flare-400 border-flare-500/50 bg-flare-500/15'
      : timerRatio <= 0.25
        ? 'text-solar-400 border-solar-500/50 bg-solar-500/15'
        : 'text-[var(--text)] border-[var(--line)] bg-[var(--surface-1)]';

  const canCheckInstant =
    !isExam &&
    activeAttempt.config.feedbackTiming === 'after_each' &&
    currentQ &&
    isObjectiveType(currentQ.type);

  const instantGrade =
    canCheckInstant && instantFeedbackIds.has(currentQ.id) && 'correct_answer' in currentQ
      ? gradeObjectiveQuestion(currentQ as StudyQuestion, activeAttempt.answers[currentQ.id], {
          negativeMarking: activeAttempt.config.negativeMarking,
          hintUsed: activeAttempt.hintsUsedIds.includes(currentQ.id),
        })
      : null;

  return (
    <div
      ref={containerRef}
      style={{ background: 'var(--bg)', color: 'var(--text)' }}
      className="fixed inset-0 z-[55] flex flex-col overflow-hidden"
    >
      {/* Top Bar */}
      <header
        style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b"
      >
        <div className="flex items-center gap-3">
          <span
            className={`px-2 py-0.5 rounded text-[11px] font-semibold uppercase ${
              isExam ? 'bg-flare-500/20 text-flare-300' : 'bg-ember-500/20 text-ember-300'
            }`}
          >
            {isExam ? 'Strict Exam' : 'Practice Test'}
          </span>
          <span className="text-sm font-semibold truncate max-w-[220px] sm:max-w-md">
            {activeAttempt.config.sourceName}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {remainingMs !== null && (
            <div className={`px-3 py-1 rounded-[6px] border font-mono text-sm font-bold ${timerColor}`}>
              {formatDurationMs(remainingMs)}
            </div>
          )}

          {!isExam && activeAttempt.endsAt && (
            <button
              type="button"
              onClick={togglePauseTest}
              style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border text-xs"
            >
              {activeAttempt.pausedAt ? <Play size={13} /> : <Pause size={13} />}
              {activeAttempt.pausedAt ? 'Resume' : 'Pause'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowSubmitConfirm(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] bg-ember-500 hover:bg-ember-600 text-white text-xs font-semibold"
          >
            <Send size={13} />
            Submit ({answeredCount}/{questions.length})
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        {/* Question Area */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-8 flex justify-center">
          {currentQ && (
            <div className="w-full max-w-2xl space-y-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-[var(--text-3)]">
                  <span className="font-semibold text-[var(--text)]">
                    Question {currentIdx + 1} of {questions.length}
                  </span>
                  <span>·</span>
                  <span>{currentQ.topic}</span>
                  <span>·</span>
                  <span className="capitalize">{currentQ.difficulty}</span>
                  <span>·</span>
                  <span>{currentQ.marks} mark{currentQ.marks === 1 ? '' : 's'}</span>
                </div>

                <button
                  type="button"
                  onClick={() => toggleFlag(currentQ.id)}
                  style={{
                    borderColor: isFlagged ? 'var(--color-solar-400)' : 'var(--line)',
                    background: isFlagged ? 'rgba(245, 168, 0, 0.14)' : 'transparent',
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-[6px] border text-xs"
                >
                  <Flag size={13} className={isFlagged ? 'text-solar-400' : ''} />
                  {isFlagged ? 'Flagged' : 'Flag for review'}
                </button>
              </div>

              <div
                style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                className="p-5 rounded-[14px] border space-y-4"
              >
                <p className="text-base font-medium leading-relaxed whitespace-pre-wrap">{currentQ.question}</p>

                {/* MCQ */}
                {currentQ.type === 'mcq' && Array.isArray(currentQ.options) && (
                  <div className="space-y-2">
                    {currentQ.options.map((opt, oIdx) => {
                      const selected = activeAttempt.answers[currentQ.id] === opt;
                      return (
                        <label
                          key={oIdx}
                          style={{
                            borderColor: selected ? 'var(--color-ember-500)' : 'var(--line)',
                            background: selected ? 'var(--surface-3)' : 'var(--surface-1)',
                          }}
                          className="flex items-center gap-3 p-3 rounded-[6px] border cursor-pointer hover:bg-white/5"
                        >
                          <input
                            type="radio"
                            name={`q-${currentQ.id}`}
                            checked={selected}
                            onChange={() => setAnswer(currentQ.id, opt)}
                          />
                          <span className="text-sm">{opt}</span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {/* True / False */}
                {currentQ.type === 'true_false' && (
                  <div className="grid grid-cols-2 gap-3">
                    {['True', 'False'].map((val) => {
                      const selected = activeAttempt.answers[currentQ.id] === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setAnswer(currentQ.id, val)}
                          style={{
                            borderColor: selected ? 'var(--color-ember-500)' : 'var(--line)',
                            background: selected ? 'var(--surface-3)' : 'var(--surface-1)',
                          }}
                          className="py-3 rounded-[6px] border text-sm font-medium"
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Fill in the Blank */}
                {currentQ.type === 'fill_blank' && (
                  <input
                    type="text"
                    value={String(activeAttempt.answers[currentQ.id] ?? '')}
                    onChange={(e) => setAnswer(currentQ.id, e.target.value)}
                    placeholder="Type your answer..."
                    aria-label="Fill in the blank answer"
                    style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
                    className="w-full px-3.5 py-2.5 rounded-[6px] border text-sm"
                  />
                )}

                {/* Short Answer / Theory */}
                {(currentQ.type === 'short_answer' || currentQ.type === 'theory') && (
                  <textarea
                    rows={currentQ.type === 'theory' ? 7 : 4}
                    value={String(activeAttempt.answers[currentQ.id] ?? '')}
                    onChange={(e) => setAnswer(currentQ.id, e.target.value)}
                    placeholder="Write your answer..."
                    aria-label="Written answer"
                    style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
                    className="w-full p-3.5 rounded-[6px] border text-sm leading-relaxed"
                  />
                )}
              </div>

              {/* Test Mode Hint & Instant Feedback */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {!isExam && (
                    <button
                      type="button"
                      onClick={requestHint}
                      disabled={loadingHint}
                      style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border text-xs hover:border-solar-400"
                    >
                      <Lightbulb size={13} className="text-solar-400" />
                      {loadingHint ? 'Loading...' : hints[currentQ.id] ? 'Hint Shown' : 'Use Hint (-25% marks)'}
                    </button>
                  )}

                  {canCheckInstant && (
                    <button
                      type="button"
                      onClick={() => setInstantFeedbackIds((prev) => new Set(prev).add(currentQ.id))}
                      style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border text-xs hover:border-acid-400"
                    >
                      <CheckCircle2 size={13} className="text-acid-400" />
                      Check Answer
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={currentIdx === 0}
                    onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                    style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-[6px] border text-xs disabled:opacity-40"
                  >
                    <ChevronLeft size={14} /> Previous
                  </button>
                  <button
                    type="button"
                    disabled={currentIdx >= questions.length - 1}
                    onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                    style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-[6px] border text-xs disabled:opacity-40"
                  >
                    Next <ChevronRight size={14} />
                  </button>
                </div>
              </div>

              {hints[currentQ.id] && (
                <div className="p-3 rounded-[6px] bg-solar-500/10 border border-solar-500/30 text-xs text-solar-200">
                  <strong>Hint:</strong> {hints[currentQ.id]}
                </div>
              )}

              {instantGrade && (
                <div
                  className={`p-3.5 rounded-[6px] border text-xs space-y-1 ${
                    instantGrade.status === 'correct'
                      ? 'bg-acid-500/10 border-acid-500/40'
                      : 'bg-flare-500/10 border-flare-500/40'
                  }`}
                >
                  <div className="font-semibold capitalize">{instantGrade.status}</div>
                  <div>Correct answer: {String(instantGrade.correctAnswer ?? '')}</div>
                  {instantGrade.explanation && <div className="text-[var(--text-2)]">{instantGrade.explanation}</div>}
                </div>
              )}
            </div>
          )}
        </main>

        {/* Question Navigator Grid */}
        <aside
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="w-full md:w-64 border-t md:border-t-0 md:border-l p-4 overflow-y-auto shrink-0 space-y-3"
        >
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-3)]">
            Question Navigator
          </div>
          <div className="grid grid-cols-6 md:grid-cols-4 gap-1.5">
            {questions.map((q, idx) => {
              const ans = activeAttempt.answers[q.id];
              const isAnswered = Array.isArray(ans) ? ans.length > 0 : Boolean(String(ans ?? '').trim());
              const flagged = activeAttempt.flaggedIds.includes(q.id);
              const active = idx === currentIdx;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIdx(idx)}
                  style={{
                    borderColor: active
                      ? 'var(--color-ember-500)'
                      : flagged
                        ? 'var(--color-solar-400)'
                        : isAnswered
                          ? 'var(--color-acid-500)'
                          : 'var(--line)',
                    background: active ? 'var(--surface-3)' : isAnswered ? 'rgba(169, 230, 25, 0.12)' : 'transparent',
                  }}
                  className="relative h-9 rounded-[6px] border text-xs font-mono font-semibold"
                >
                  {idx + 1}
                  {flagged && (
                    <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-solar-400" />
                  )}
                </button>
              );
            })}
          </div>
          <div className="text-[11px] text-[var(--text-3)] space-y-1 pt-2 border-t" style={{ borderColor: 'var(--line)' }}>
            <div>Answered: {answeredCount}</div>
            <div>Unanswered: {unansweredCount}</div>
            <div>Flagged: {activeAttempt.flaggedIds.length}</div>
            {isExam && <div>Tab switches: {activeAttempt.tabSwitches.length}</div>}
          </div>
        </aside>
      </div>

      {/* Warning Toast */}
      {warningToast && (
        <div
          role="alert"
          className="fixed top-16 right-4 z-[65] flex items-center gap-2 px-3.5 py-2 rounded-[6px] bg-solar-500 text-black text-xs font-semibold shadow-lg"
        >
          <AlertTriangle size={14} />
          {warningToast}
        </div>
      )}

      {/* Fullscreen Re-entry Prompt for Exams */}
      {needsFullscreenPrompt && isExam && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4">
          <div
            style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)' }}
            className="max-w-sm w-full rounded-[14px] border p-5 space-y-3 text-center"
          >
            <Maximize size={22} className="mx-auto text-ember-500" />
            <h3 className="text-base font-semibold">Fullscreen Required for Exam</h3>
            <p className="text-xs text-[var(--text-2)]">
              Please return to fullscreen mode to continue your exam.
            </p>
            <button
              type="button"
              onClick={async () => {
                try {
                  await containerRef.current?.requestFullscreen?.();
                  setNeedsFullscreenPrompt(false);
                } catch {
                  setNeedsFullscreenPrompt(false);
                }
              }}
              className="w-full py-2 rounded-[6px] bg-ember-500 hover:bg-ember-600 text-white text-xs font-semibold"
            >
              Return to Fullscreen
            </button>
          </div>
        </div>
      )}

      {/* Submit Confirmation Dialog */}
      {showSubmitConfirm && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4">
          <div
            style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)' }}
            className="max-w-md w-full rounded-[14px] border p-5 space-y-4"
          >
            <h3 className="text-base font-semibold">Submit {isExam ? 'Exam' : 'Test'}?</h3>
            <p className="text-xs text-[var(--text-2)]">
              {unansweredCount > 0
                ? `You still have ${unansweredCount} unanswered question${unansweredCount === 1 ? '' : 's'}. Are you sure you want to submit?`
                : 'All questions are answered. Ready to submit and grade?'}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(false)}
                style={{ borderColor: 'var(--line)' }}
                className="px-3 py-1.5 rounded-[6px] border text-xs"
              >
                Review Answers
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleSubmit}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-[6px] bg-ember-500 hover:bg-ember-600 text-white text-xs font-semibold disabled:opacity-60"
              >
                {isSubmitting && <Loader2 size={13} className="animate-spin" />}
                {isSubmitting ? 'Grading...' : 'Confirm Submit'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
