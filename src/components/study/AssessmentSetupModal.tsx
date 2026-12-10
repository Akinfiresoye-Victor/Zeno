import React, { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, Loader2, Trash2, Upload, X } from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import { api } from '../../services/api';
import type {
  AssessmentConfig,
  AssessmentMode,
  AssessmentPreset,
  ConfigDifficulty,
  FeedbackTiming,
  QuestionType,
} from '../../types/studyTools';

interface AssessmentSetupModalProps {
  activeModel: string;
  apiKey: string;
}

const QUESTION_TYPE_OPTIONS: { id: QuestionType; label: string }[] = [
  { id: 'mcq', label: 'Multiple Choice' },
  { id: 'true_false', label: 'True / False' },
  { id: 'fill_blank', label: 'Fill-in-the-Blank' },
  { id: 'short_answer', label: 'Short Answer' },
  { id: 'theory', label: 'Theory / Essay' },
];

function suggestMinutes(count: number, types: QuestionType[], difficulty: ConfigDifficulty): number {
  const hasTheory = types.includes('theory');
  const hasShort = types.includes('short_answer');
  const perQuestion = hasTheory ? 3.5 : hasShort ? 2.2 : 1.5;
  const diffMult = difficulty === 'hard' ? 1.2 : difficulty === 'easy' ? 0.85 : 1;
  return Math.max(5, Math.round(count * perQuestion * diffMult));
}

export const AssessmentSetupModal: React.FC<AssessmentSetupModalProps> = ({ activeModel, apiKey }) => {
  const {
    activeTool,
    openTool,
    studyMaterial,
    pendingSetupConfig,
    setPendingSetupConfig,
    setActiveAttempt,
    refreshFocusSession,
  } = useStudyTools();

  const isOpen = activeTool === 'test' || activeTool === 'exam';
  const mode: AssessmentMode = activeTool === 'exam' ? 'exam' : 'test';

  const [sourceType, setSourceType] = useState<'current' | 'upload' | 'topic'>(
    studyMaterial?.content ? 'current' : 'topic',
  );
  const [uploadedName, setUploadedName] = useState('');
  const [uploadedContent, setUploadedContent] = useState('');
  const [topicText, setTopicText] = useState('');
  const [topicFocus, setTopicFocus] = useState('');
  const [difficulty, setDifficulty] = useState<ConfigDifficulty>('medium');
  const [count, setCount] = useState(10);
  const [types, setTypes] = useState<QuestionType[]>(['mcq', 'true_false', 'fill_blank']);
  const [hasTimeLimit, setHasTimeLimit] = useState(true);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(15);
  const [negativeMarking, setNegativeMarking] = useState(false);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [feedbackTiming, setFeedbackTiming] = useState<FeedbackTiming>('end');
  const [focusMode, setFocusMode] = useState(mode === 'exam');
  const [passMarkPercent, setPassMarkPercent] = useState(50);

  const [presets, setPresets] = useState<AssessmentPreset[]>([]);
  const [presetName, setPresetName] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setFocusMode(mode === 'exam');
    if (studyMaterial?.content) {
      setSourceType('current');
    } else if (sourceType === 'current') {
      setSourceType('topic');
    }
    if (pendingSetupConfig) {
      if (pendingSetupConfig.topicFocus) setTopicFocus(pendingSetupConfig.topicFocus);
      if (pendingSetupConfig.difficulty) setDifficulty(pendingSetupConfig.difficulty);
      if (pendingSetupConfig.count) setCount(pendingSetupConfig.count);
      if (pendingSetupConfig.types) setTypes(pendingSetupConfig.types);
      setPendingSetupConfig(null);
    }
    api.studyTools.getPresets().then(setPresets).catch(() => {});
  }, [isOpen, mode]);

  const suggested = useMemo(() => suggestMinutes(count, types, difficulty), [count, types, difficulty]);

  if (!isOpen) return null;

  const toggleType = (id: QuestionType) => {
    setTypes((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((t) => t !== id) : prev;
      }
      return [...prev, id];
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setUploadedName(file.name);
      setUploadedContent(text);
      setSourceType('upload');
      setError('');
    } catch {
      setError('Could not read the selected file.');
    }
  };

  const handleSavePreset = async () => {
    if (!presetName.trim()) return;
    try {
      const saved = await api.studyTools.savePreset(presetName.trim(), {
        mode,
        sourceType,
        topicFocus,
        difficulty,
        count,
        types,
        timeLimitMinutes: hasTimeLimit ? timeLimitMinutes : null,
        negativeMarking,
        shuffleQuestions,
        shuffleOptions,
        feedbackTiming,
        focusMode: mode === 'exam' ? true : focusMode,
        passMarkPercent,
      });
      setPresets((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
      setPresetName('');
    } catch (err: any) {
      setError(err?.message || 'Could not save preset.');
    }
  };

  const applyPreset = (p: AssessmentPreset) => {
    setTopicFocus(p.config.topicFocus || '');
    setDifficulty(p.config.difficulty);
    setCount(p.config.count);
    setTypes(p.config.types);
    setHasTimeLimit(p.config.timeLimitMinutes !== null);
    if (p.config.timeLimitMinutes) setTimeLimitMinutes(p.config.timeLimitMinutes);
    setNegativeMarking(p.config.negativeMarking);
    setShuffleQuestions(p.config.shuffleQuestions);
    setShuffleOptions(p.config.shuffleOptions);
    setFeedbackTiming(p.config.feedbackTiming);
    setFocusMode(mode === 'exam' ? true : p.config.focusMode);
    setPassMarkPercent(p.config.passMarkPercent ?? 50);
  };

  const handleGenerate = async () => {
    setError('');
    const sourceContent =
      sourceType === 'current'
        ? studyMaterial?.content || ''
        : sourceType === 'upload'
          ? uploadedContent
          : topicText;
    const sourceName =
      sourceType === 'current'
        ? studyMaterial?.name || 'Current Study Material'
        : sourceType === 'upload'
          ? uploadedName || 'Uploaded File'
          : topicText.slice(0, 40) || 'Custom Topic';

    if (!sourceContent.trim()) {
      setError('Please select study material, upload a file, or enter a topic.');
      return;
    }

    const config: AssessmentConfig = {
      mode,
      sourceType,
      sourceName,
      sourceContent,
      topicFocus,
      difficulty,
      count,
      types,
      timeLimitMinutes: hasTimeLimit ? Math.max(1, timeLimitMinutes) : null,
      negativeMarking,
      shuffleQuestions,
      shuffleOptions,
      feedbackTiming: mode === 'exam' ? 'end' : feedbackTiming,
      focusMode: mode === 'exam' ? true : focusMode,
      passMarkPercent,
    };

    setIsGenerating(true);
    try {
      const attempt = await api.studyTools.generateAssessment({
        config,
        model: activeModel,
        customApiKey: apiKey,
      });
      setActiveAttempt(attempt);
      await refreshFocusSession();
      openTool(null);
    } catch (err: any) {
      setError(err?.message || 'Failed to generate questions. Please try again.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 overflow-y-auto">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'exam' ? 'Exam Generator Setup' : 'Test Generator Setup'}
        style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
        className="w-full max-w-2xl rounded-[14px] border shadow-2xl my-auto overflow-hidden"
      >
        <div
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="flex items-center justify-between px-5 py-3.5 border-b"
        >
          <div>
            <h2 className="text-base font-semibold">
              {mode === 'exam' ? 'Exam Generator (Strict Mode)' : 'Test Generator (Practice Mode)'}
            </h2>
            <p className="text-xs text-[var(--text-3)]">
              {mode === 'exam'
                ? 'Focus Mode & fullscreen enforced, no hints, no pausing, auto-submit on timeout.'
                : 'Relaxed practice with optional hints, timer pause, and instant feedback.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => openTool(null)}
            aria-label="Close setup"
            className="p-1.5 rounded-[6px] hover:bg-white/10"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
          {/* Presets */}
          {presets.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
                Saved Presets
              </span>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((p) => (
                  <div
                    key={p.id}
                    style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] border"
                  >
                    <button type="button" onClick={() => applyPreset(p)} className="hover:text-ember-400 font-medium">
                      {p.name}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete preset ${p.name}`}
                      onClick={async () => {
                        await api.studyTools.deletePreset(p.id);
                        setPresets((prev) => prev.filter((item) => item.id !== p.id));
                      }}
                      className="text-[var(--text-3)] hover:text-flare-400"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Source Material */}
          <div className="space-y-2">
            <span className="font-semibold text-[var(--text-2)] block">Source Material</span>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={!studyMaterial?.content}
                onClick={() => setSourceType('current')}
                style={{
                  borderColor: sourceType === 'current' ? 'var(--color-ember-500)' : 'var(--line)',
                  background: sourceType === 'current' ? 'var(--surface-2)' : 'var(--surface-1)',
                }}
                className="px-3 py-2 rounded-[6px] border text-left disabled:opacity-40"
              >
                <div className="font-medium">Current Material</div>
                <div className="text-[10px] text-[var(--text-3)] truncate">
                  {studyMaterial?.name || 'None open'}
                </div>
              </button>

              <label
                style={{
                  borderColor: sourceType === 'upload' ? 'var(--color-ember-500)' : 'var(--line)',
                  background: sourceType === 'upload' ? 'var(--surface-2)' : 'var(--surface-1)',
                }}
                className="px-3 py-2 rounded-[6px] border text-left cursor-pointer"
              >
                <div className="font-medium flex items-center gap-1">
                  <Upload size={12} /> Upload File
                </div>
                <div className="text-[10px] text-[var(--text-3)] truncate">
                  {uploadedName || '.txt, .md, .csv...'}
                </div>
                <input type="file" accept=".txt,.md,.mdx,.csv,.json,.html,.py,.ts,.js" onChange={handleFileUpload} className="hidden" />
              </label>

              <button
                type="button"
                onClick={() => setSourceType('topic')}
                style={{
                  borderColor: sourceType === 'topic' ? 'var(--color-ember-500)' : 'var(--line)',
                  background: sourceType === 'topic' ? 'var(--surface-2)' : 'var(--surface-1)',
                }}
                className="px-3 py-2 rounded-[6px] border text-left"
              >
                <div className="font-medium">Type a Topic</div>
                <div className="text-[10px] text-[var(--text-3)]">Custom syllabus</div>
              </button>
            </div>

            {sourceType === 'topic' && (
              <textarea
                rows={3}
                value={topicText}
                onChange={(e) => setTopicText(e.target.value)}
                placeholder="Enter the topic or paste study notes here (e.g. 'Cellular Respiration: glycolysis, Krebs cycle, oxidative phosphorylation')..."
                aria-label="Topic or notes"
                style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                className="w-full p-2.5 rounded-[6px] border text-xs"
              />
            )}
          </div>

          {/* Topic Focus & Difficulty */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-semibold text-[var(--text-2)] block">Topic Focus (optional)</span>
              <input
                type="text"
                value={topicFocus}
                onChange={(e) => setTopicFocus(e.target.value)}
                placeholder="e.g. Chapter 4, Edge cases"
                style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                className="w-full px-3 py-2 rounded-[6px] border"
              />
            </label>

            <div className="space-y-1">
              <span className="font-semibold text-[var(--text-2)] block">Difficulty</span>
              <div className="grid grid-cols-4 gap-1">
                {(['easy', 'medium', 'hard', 'mixed'] as ConfigDifficulty[]).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDifficulty(d)}
                    style={{
                      borderColor: difficulty === d ? 'var(--color-ember-500)' : 'var(--line)',
                      background: difficulty === d ? 'var(--surface-3)' : 'var(--surface-1)',
                    }}
                    className="py-2 rounded-[6px] border capitalize font-medium"
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Question Count & Pass Mark */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="font-semibold text-[var(--text-2)]">Number of Questions</span>
                <span className="font-mono font-semibold text-ember-400">{count}</span>
              </div>
              <input
                type="range"
                min={5}
                max={50}
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
                className="w-full accent-ember-500"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="font-semibold text-[var(--text-2)]">Pass Mark (%)</span>
                <span className="font-mono font-semibold">{passMarkPercent}%</span>
              </div>
              <input
                type="range"
                min={30}
                max={90}
                step={5}
                value={passMarkPercent}
                onChange={(e) => setPassMarkPercent(Number(e.target.value))}
                className="w-full accent-ember-500"
              />
            </label>
          </div>

          {/* Question Types */}
          <div className="space-y-1.5">
            <span className="font-semibold text-[var(--text-2)] block">Question Types</span>
            <div className="flex flex-wrap gap-1.5">
              {QUESTION_TYPE_OPTIONS.map((qt) => {
                const selected = types.includes(qt.id);
                return (
                  <button
                    key={qt.id}
                    type="button"
                    onClick={() => toggleType(qt.id)}
                    style={{
                      borderColor: selected ? 'var(--color-ember-500)' : 'var(--line)',
                      background: selected ? 'var(--surface-3)' : 'var(--surface-1)',
                    }}
                    className="px-3 py-1.5 rounded-[6px] border font-medium"
                  >
                    {qt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Time Limit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div className="space-y-1">
              <label className="flex items-center gap-2 font-semibold text-[var(--text-2)]">
                <input
                  type="checkbox"
                  checked={hasTimeLimit}
                  onChange={(e) => setHasTimeLimit(e.target.checked)}
                />
                Time Limit (Suggested: {suggested} min)
              </label>
              {hasTimeLimit && (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={300}
                    value={timeLimitMinutes}
                    onChange={(e) => setTimeLimitMinutes(Math.max(1, Number(e.target.value)))}
                    aria-label="Time limit in minutes"
                    style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                    className="w-24 px-2.5 py-1.5 rounded-[6px] border font-mono"
                  />
                  <span className="text-[var(--text-3)]">minutes</span>
                  <button
                    type="button"
                    onClick={() => setTimeLimitMinutes(suggested)}
                    className="text-ember-400 hover:underline text-[11px]"
                  >
                    Use suggested
                  </button>
                </div>
              )}
            </div>

            {mode === 'test' && (
              <label className="space-y-1">
                <span className="font-semibold text-[var(--text-2)] block">Feedback Timing</span>
                <select
                  value={feedbackTiming}
                  onChange={(e) => setFeedbackTiming(e.target.value as FeedbackTiming)}
                  style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border"
                >
                  <option value="end">Show answers at the end</option>
                  <option value="after_each">Show answer after each question</option>
                </select>
              </label>
            )}
          </div>

          {/* Toggles */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={negativeMarking}
                onChange={(e) => setNegativeMarking(e.target.checked)}
              />
              <span>Negative marking</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={shuffleQuestions}
                onChange={(e) => setShuffleQuestions(e.target.checked)}
              />
              <span>Shuffle questions</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={shuffleOptions}
                onChange={(e) => setShuffleOptions(e.target.checked)}
              />
              <span>Shuffle options</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={mode === 'exam' ? true : focusMode}
                disabled={mode === 'exam'}
                onChange={(e) => setFocusMode(e.target.checked)}
              />
              <span>Focus Mode {mode === 'exam' ? '(Locked)' : ''}</span>
            </label>
          </div>

          {/* Save Preset */}
          <div className="flex items-center gap-2 pt-2 border-t" style={{ borderColor: 'var(--line)' }}>
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Preset name (e.g. Quick 10 MCQ)"
              aria-label="Preset name"
              style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
              className="flex-1 px-2.5 py-1.5 rounded-[6px] border"
            />
            <button
              type="button"
              onClick={handleSavePreset}
              disabled={!presetName.trim()}
              style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
              className="flex items-center gap-1 px-3 py-1.5 rounded-[6px] border font-medium disabled:opacity-40"
            >
              <BookmarkPlus size={13} />
              Save Preset
            </button>
          </div>

          {error && (
            <div className="p-2.5 rounded-[6px] bg-flare-500/15 border border-flare-500/40 text-flare-300">
              {error}
            </div>
          )}
        </div>

        <div
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="flex items-center justify-end gap-2 px-5 py-3 border-t"
        >
          <button
            type="button"
            onClick={() => openTool(null)}
            disabled={isGenerating}
            style={{ borderColor: 'var(--line)' }}
            className="px-4 py-2 rounded-[6px] border text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating}
            className="flex items-center gap-2 px-4 py-2 rounded-[6px] bg-ember-500 hover:bg-ember-600 text-white text-xs font-semibold disabled:opacity-60"
          >
            {isGenerating && <Loader2 size={14} className="animate-spin" />}
            {isGenerating ? 'Generating Questions...' : `Generate ${mode === 'exam' ? 'Exam' : 'Test'}`}
          </button>
        </div>
      </div>
    </div>
  );
};
