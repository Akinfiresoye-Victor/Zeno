import React, { useEffect, useState } from 'react';
import { Loader2, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import { api } from '../../services/api';
import type { Flashcard, FlashcardRating } from '../../types/studyTools';
import { StudyMaterialBar } from './StudyMaterialBar';

interface FlashcardsToolProps {
  activeModel: string;
  apiKey: string;
}

function scheduleNextCard(card: Flashcard, rating: FlashcardRating): Partial<Flashcard> {
  const now = Date.now();
  let ease = card.ease || 2.5;
  let reps = card.repetitions || 0;
  let intervalDays = card.intervalDays || 0;

  if (rating === 'again') {
    reps = 0;
    intervalDays = 0;
    ease = Math.max(1.3, ease - 0.2);
    return {
      ease,
      repetitions: reps,
      intervalDays,
      dueAt: new Date(now + 60_000).toISOString(), // 1 minute
      lastRatedAt: new Date(now).toISOString(),
    };
  }

  if (rating === 'hard') {
    intervalDays = Math.max(1, Math.round((intervalDays || 1) * 1.2));
    ease = Math.max(1.3, ease - 0.1);
  } else if (rating === 'good') {
    intervalDays = reps === 0 ? 1 : reps === 1 ? 3 : Math.round(intervalDays * ease);
    reps += 1;
  } else {
    intervalDays = reps === 0 ? 4 : Math.round(Math.max(2, intervalDays) * ease * 1.3);
    reps += 1;
    ease += 0.1;
  }

  return {
    ease: Number(ease.toFixed(2)),
    repetitions: reps,
    intervalDays,
    dueAt: new Date(now + intervalDays * 86_400_000).toISOString(),
    lastRatedAt: new Date(now).toISOString(),
  };
}

export const FlashcardsTool: React.FC<FlashcardsToolProps> = ({ activeModel, apiKey }) => {
  const { activeTool, openTool, studyMaterial, focusSession } = useStudyTools();
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [flipped, setFlipped] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [newFront, setNewFront] = useState('');
  const [newBack, setNewBack] = useState('');
  const [newTopic, setNewTopic] = useState('General');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');

  const isOpen = activeTool === 'flashcards';

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    api.studyTools.getFlashcards().then(setCards).catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const nowMs = Date.now();
  const dueCards = cards.filter((c) => Date.parse(c.dueAt) <= nowMs);
  const currentCard = dueCards[0] || null;

  const handleRate = async (rating: FlashcardRating) => {
    if (!currentCard) return;
    const patch = scheduleNextCard(currentCard, rating);
    setFlipped(false);
    const updated = await api.studyTools.updateFlashcard(currentCard.id, patch);
    setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  };

  const handleGenerate = async () => {
    if (!studyMaterial?.content?.trim()) {
      setError('Open a study note or file in Study Mode first.');
      return;
    }
    setGenerating(true);
    setError('');
    try {
      const created = await api.studyTools.generateFlashcards({
        material: studyMaterial.content,
        sourceName: studyMaterial.name,
        count: 10,
        model: activeModel,
        customApiKey: apiKey,
      });
      setCards((prev) => [...created, ...prev]);
    } catch (err: any) {
      setError(err?.message || 'Could not generate flashcards.');
    } finally {
      setGenerating(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFront.trim() || !newBack.trim()) return;
    const created = await api.studyTools.createFlashcard({
      front: newFront,
      back: newBack,
      topic: newTopic,
      sourceName: studyMaterial?.name,
    });
    setCards((prev) => [created, ...prev]);
    setNewFront('');
    setNewBack('');
    setShowAdd(false);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Flashcards"
        style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
        className="w-full max-w-2xl max-h-[88vh] rounded-[14px] border flex flex-col overflow-hidden shadow-2xl"
      >
        <div
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b"
        >
          <div>
            <h2 className="text-sm font-semibold">Flashcards (Spaced Repetition)</h2>
            <p className="text-[11px] text-[var(--text-3)]">
              {dueCards.length} card{dueCards.length === 1 ? '' : 's'} due today · {cards.length} total
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={generating || focusSession.active}
              onClick={handleGenerate}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] bg-ember-500 hover:bg-ember-600 text-white text-xs font-semibold disabled:opacity-45"
            >
              {generating ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              Generate from Notes
            </button>
            <button
              type="button"
              onClick={() => setShowAdd((s) => !s)}
              style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border text-xs"
            >
              <Plus size={12} /> Add
            </button>
            <button type="button" onClick={() => openTool(null)} aria-label="Close Flashcards" className="p-1.5 rounded hover:bg-white/10">
              <X size={16} />
            </button>
          </div>
        </div>

        <StudyMaterialBar />

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-2.5 rounded-[6px] bg-flare-500/15 border border-flare-500/40 text-xs text-flare-300">
              {error}
            </div>
          )}

          {showAdd && (
            <form
              onSubmit={handleCreate}
              style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
              className="p-3.5 rounded-[14px] border space-y-2 text-xs"
            >
              <input
                type="text"
                value={newTopic}
                onChange={(e) => setNewTopic(e.target.value)}
                placeholder="Topic"
                style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
                className="w-full px-2.5 py-1.5 rounded-[6px] border"
              />
              <textarea
                rows={2}
                value={newFront}
                onChange={(e) => setNewFront(e.target.value)}
                placeholder="Front (Question / Term)"
                style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
                className="w-full p-2.5 rounded-[6px] border"
              />
              <textarea
                rows={2}
                value={newBack}
                onChange={(e) => setNewBack(e.target.value)}
                placeholder="Back (Answer / Definition)"
                style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
                className="w-full p-2.5 rounded-[6px] border"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowAdd(false)} className="px-2.5 py-1 text-[var(--text-3)]">
                  Cancel
                </button>
                <button type="submit" className="px-3 py-1 rounded-[6px] bg-ember-500 text-white font-semibold">
                  Save Card
                </button>
              </div>
            </form>
          )}

          {/* Review Card with Flip */}
          {currentCard ? (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                style={{ borderColor: 'var(--line-strong)', background: 'var(--surface-1)' }}
                className="w-full min-h-[190px] p-6 rounded-[14px] border flex flex-col items-center justify-center text-center cursor-pointer transition-transform duration-300"
              >
                <span className="text-[10px] uppercase tracking-wider text-ember-400 mb-2">
                  {currentCard.topic} · {flipped ? 'Answer' : 'Prompt (Click to Flip)'}
                </span>
                <p className="text-base font-medium leading-relaxed whitespace-pre-wrap">
                  {flipped ? currentCard.back : currentCard.front}
                </p>
              </button>

              {flipped && (
                <div className="grid grid-cols-4 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => handleRate('again')}
                    className="py-2 rounded-[6px] bg-flare-500/20 border border-flare-500/40 text-flare-300 font-semibold"
                  >
                    Again (1m)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRate('hard')}
                    className="py-2 rounded-[6px] bg-solar-500/20 border border-solar-500/40 text-solar-300 font-semibold"
                  >
                    Hard (1d)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRate('good')}
                    className="py-2 rounded-[6px] bg-ember-500/20 border border-ember-500/40 text-ember-300 font-semibold"
                  >
                    Good
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRate('easy')}
                    className="py-2 rounded-[6px] bg-acid-500/20 border border-acid-500/40 text-acid-300 font-semibold"
                  >
                    Easy
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div
              style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
              className="p-8 rounded-[14px] border text-center text-xs text-[var(--text-2)]"
            >
              {cards.length === 0
                ? 'No flashcards yet. Generate from your study notes or add one manually.'
                : 'All caught up! No cards due right now.'}
            </div>
          )}

          {/* Deck List */}
          {cards.length > 0 && (
            <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--line)' }}>
              <div className="text-xs font-semibold text-[var(--text-2)]">All Cards ({cards.length})</div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {cards.map((c) => (
                  <div
                    key={c.id}
                    style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium truncate">{c.front}</div>
                      <div className="text-[10px] text-[var(--text-3)] truncate">{c.back}</div>
                    </div>
                    <button
                      type="button"
                      aria-label="Delete flashcard"
                      onClick={async () => {
                        await api.studyTools.deleteFlashcard(c.id);
                        setCards((prev) => prev.filter((item) => item.id !== c.id));
                      }}
                      className="text-[var(--text-3)] hover:text-flare-400 p-1"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
