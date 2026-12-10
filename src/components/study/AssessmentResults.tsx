import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Layers,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import { api } from '../../services/api';
import { formatDurationMs } from '../../utils/studyGrading';
import type { StudyQuestion } from '../../types/studyTools';

interface AssessmentResultsProps {
  activeModel: string;
  apiKey: string;
}

export const AssessmentResults: React.FC<AssessmentResultsProps> = ({ activeModel, apiKey }) => {
  const {
    resultsAttempt,
    setResultsAttempt,
    setActiveAttempt,
    setPendingSetupConfig,
    openTool,
  } = useStudyTools();

  const [creatingFlashcards, setCreatingFlashcards] = useState(false);
  const [actionError, setActionError] = useState('');

  if (!resultsAttempt || !resultsAttempt.gradingResult) return null;

  const r = resultsAttempt.gradingResult;
  const wrongItems = r.perQuestion.filter((q) => q.status === 'wrong' || q.status === 'unanswered' || q.status === 'partial');

  const handleRetryWrong = () => {
    const wrongIds = new Set(wrongItems.map((w) => w.questionId));
    const retryQuestions = (resultsAttempt.questions as StudyQuestion[]).filter((q) => wrongIds.has(q.id));
    if (retryQuestions.length === 0) return;

    setActiveAttempt({
      id: `retry-${Date.now()}`,
      mode: 'test',
      config: { ...resultsAttempt.config, mode: 'test', focusMode: false, timeLimitMinutes: null },
      questions: retryQuestions,
      answers: {},
      flaggedIds: [],
      hintsUsedIds: [],
      tabSwitches: [],
      startedAt: new Date().toISOString(),
      endsAt: null,
      pausedAt: null,
      pausedTotalMs: 0,
      submittedAt: null,
      status: 'in_progress',
    });
    setResultsAttempt(null);
  };

  const handleWeakTopicsTest = () => {
    const weak = r.weakTopics.filter((t) => t.percent < 70).map((t) => t.topic).slice(0, 4);
    setPendingSetupConfig({
      topicFocus: weak.join(', ') || r.weakTopics[0]?.topic || '',
      difficulty: 'medium',
      count: 10,
    });
    setResultsAttempt(null);
    openTool('test');
  };

  const handleMistakesToFlashcards = async () => {
    if (wrongItems.length === 0) return;
    setCreatingFlashcards(true);
    setActionError('');
    try {
      const material = wrongItems
        .map(
          (item) =>
            `Question: ${item.question}\nCorrect Answer: ${String(item.correctAnswer ?? '')}\nExplanation: ${item.explanation}`,
        )
        .join('\n\n');
      await api.studyTools.generateFlashcards({
        material,
        sourceName: `Mistakes: ${resultsAttempt.config.sourceName}`,
        count: Math.min(20, Math.max(3, wrongItems.length)),
        model: activeModel,
        customApiKey: apiKey,
      });
      setResultsAttempt(null);
      openTool('flashcards');
    } catch (err: any) {
      setActionError(err?.message || 'Could not create flashcards from mistakes.');
    } finally {
      setCreatingFlashcards(false);
    }
  };

  return (
    <div
      style={{ background: 'var(--bg)', color: 'var(--text)' }}
      className="fixed inset-0 z-[60] overflow-y-auto p-4 sm:p-8 print:static print:p-0"
    >
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs uppercase tracking-wider text-[var(--text-3)]">
              {resultsAttempt.mode === 'exam' ? 'Exam Results' : 'Test Results'} · {resultsAttempt.config.sourceName}
            </div>
            <h2 className="text-2xl font-bold mt-1">
              {r.totalScore} / {r.maxScore} ({r.percentage}%) — Grade {r.letterGrade}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setResultsAttempt(null)}
            aria-label="Close results"
            className="p-2 rounded-[6px] hover:bg-white/10 print:hidden"
          >
            <X size={18} />
          </button>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-3.5 rounded-[14px] border">
            <div className="text-[11px] text-[var(--text-3)]">Status</div>
            <div className={`text-lg font-bold ${r.passed ? 'text-acid-400' : 'text-flare-400'}`}>
              {r.passed ? 'PASSED' : 'FAILED'}
            </div>
            <div className="text-[11px] text-[var(--text-3)]">Pass mark: {r.passMarkPercent}%</div>
          </div>
          <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-3.5 rounded-[14px] border">
            <div className="text-[11px] text-[var(--text-3)]">Time Taken</div>
            <div className="text-lg font-bold font-mono">{formatDurationMs(r.timeTakenSeconds * 1000)}</div>
            <div className="text-[11px] text-[var(--text-3)]">
              Allowed: {r.timeAllowedSeconds ? formatDurationMs(r.timeAllowedSeconds * 1000) : 'Unlimited'}
            </div>
          </div>
          <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-3.5 rounded-[14px] border">
            <div className="text-[11px] text-[var(--text-3)]">Questions</div>
            <div className="text-lg font-bold">{r.perQuestion.filter((q) => q.status === 'correct').length} / {r.perQuestion.length}</div>
            <div className="text-[11px] text-[var(--text-3)]">Fully correct</div>
          </div>
          <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-3.5 rounded-[14px] border">
            <div className="text-[11px] text-[var(--text-3)]">Focus Integrity</div>
            <div className="text-lg font-bold">{r.tabSwitchCount}</div>
            <div className="text-[11px] text-[var(--text-3)]">
              You left the exam tab {r.tabSwitchCount} time{r.tabSwitchCount === 1 ? '' : 's'}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap gap-2 print:hidden">
          {wrongItems.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleRetryWrong}
                style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-[6px] border text-xs font-medium hover:border-ember-500"
              >
                <RotateCcw size={13} />
                Retry wrong questions only ({wrongItems.length})
              </button>
              <button
                type="button"
                disabled={creatingFlashcards}
                onClick={handleMistakesToFlashcards}
                style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-[6px] border text-xs font-medium hover:border-ember-500 disabled:opacity-50"
              >
                {creatingFlashcards ? <Loader2 size={13} className="animate-spin" /> : <Layers size={13} />}
                Turn mistakes into flashcards
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleWeakTopicsTest}
            style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-[6px] border text-xs font-medium hover:border-ember-500"
          >
            <Sparkles size={13} />
            Generate a new test on my weak topics
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-[6px] bg-ember-500 hover:bg-ember-600 text-white text-xs font-semibold"
          >
            <Download size={13} />
            Export results as PDF
          </button>
        </div>

        {actionError && (
          <div className="p-2.5 rounded-[6px] bg-flare-500/15 border border-flare-500/40 text-xs text-flare-300">
            {actionError}
          </div>
        )}

        {/* Weak Topics Breakdown */}
        {r.weakTopics.length > 0 && (
          <div style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }} className="p-4 rounded-[14px] border space-y-3">
            <h3 className="text-sm font-semibold">Topic Breakdown</h3>
            <div className="space-y-2">
              {r.weakTopics.map((wt) => (
                <div key={wt.topic} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span>{wt.topic} ({wt.count} Q)</span>
                    <span className="font-mono">{wt.earned}/{wt.possible} ({wt.percent}%)</span>
                  </div>
                  <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full ${wt.percent >= 70 ? 'bg-acid-400' : wt.percent >= 50 ? 'bg-solar-400' : 'bg-flare-400'}`}
                      style={{ width: `${Math.min(100, Math.max(0, wt.percent))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Per-question Review */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Question-by-Question Review</h3>
          {r.perQuestion.map((q, idx) => (
            <div
              key={q.questionId}
              style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
              className="p-4 rounded-[14px] border space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm">
                  Q{idx + 1}. {q.question}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold shrink-0 ${
                    q.status === 'correct'
                      ? 'bg-acid-500/20 text-acid-300'
                      : q.status === 'partial'
                        ? 'bg-solar-500/20 text-solar-300'
                        : 'bg-flare-500/20 text-flare-300'
                  }`}
                >
                  {q.status === 'correct' ? <CheckCircle2 size={12} /> : q.status === 'partial' ? <AlertTriangle size={12} /> : <XCircle size={12} />}
                  {q.earnedMarks}/{q.maxMarks}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <div>
                  <span className="text-[var(--text-3)]">Your answer: </span>
                  <span className="font-medium">{q.userAnswer ? String(q.userAnswer) : 'Unanswered'}</span>
                </div>
                <div>
                  <span className="text-[var(--text-3)]">Expected / Rubric: </span>
                  <span className="font-medium text-acid-300">{String(q.correctAnswer ?? '—')}</span>
                </div>
              </div>
              {q.feedback && (
                <div className="p-2 rounded bg-white/5 text-[var(--text-2)]">
                  <strong>Grader feedback:</strong> {q.feedback}
                </div>
              )}
              {q.explanation && (
                <div className="p-2 rounded bg-white/5 text-[var(--text-2)]">
                  <strong>Explanation:</strong> {q.explanation}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
