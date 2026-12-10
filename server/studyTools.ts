import express, { NextFunction, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import path from 'path';
import type {
  AssessmentAttempt,
  AssessmentConfig,
  AssessmentPreset,
  Flashcard,
  FocusSession,
  GradingResult,
  MermaidDiagramType,
  QuestionGrade,
  SavedDiagram,
  ScratchpadNote,
  StudyQuestion,
  StudySessionLog,
  StudyStats,
  StudySummary,
  SummaryKind,
} from '../src/types/studyTools';
import {
  computeLetterGrade,
  computeWeakTopics,
  gradeObjectiveQuestion,
  isObjectiveType,
  sanitizeQuestionsForClient,
  validateQuestionsPayload,
} from '../src/utils/studyGrading';

export interface StoredStudyToolsData {
  focusSession: FocusSession;
  presets: AssessmentPreset[];
  activeAttempt: (AssessmentAttempt & { fullQuestions?: StudyQuestion[] }) | null;
  history: AssessmentAttempt[];
  diagrams: SavedDiagram[];
  flashcards: Flashcard[];
  summaries: StudySummary[];
  scratchpads: Record<string, ScratchpadNote>;
  sessions: StudySessionLog[];
}

const DEFAULT_STORE: StoredStudyToolsData = {
  focusSession: {
    active: false,
    reason: null,
    attemptId: null,
    startedAt: null,
    endsAt: null,
  },
  presets: [],
  activeAttempt: null,
  history: [],
  diagrams: [],
  flashcards: [],
  summaries: [],
  scratchpads: {},
  sessions: [],
};

export function getStudyToolsStorePath(): string {
  return process.env.ZENO_STUDY_TOOLS_FILE || path.join(process.cwd(), 'zeno', 'study_tools.json');
}

function atomicWriteFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tempPath, content, { encoding: 'utf-8', flag: 'wx' });
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {}
    throw error;
  }
}

export function readStudyStore(): StoredStudyToolsData {
  const filePath = getStudyToolsStorePath();
  try {
    if (!fs.existsSync(filePath)) return structuredClone(DEFAULT_STORE);
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return {
      ...structuredClone(DEFAULT_STORE),
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  } catch {
    return structuredClone(DEFAULT_STORE);
  }
}

export function writeStudyStore(data: StoredStudyToolsData): void {
  atomicWriteFile(getStudyToolsStorePath(), JSON.stringify(data, null, 2));
}

export function getActiveFocusSession(): FocusSession {
  const store = readStudyStore();
  const focus = store.focusSession;
  if (focus.active && focus.endsAt) {
    const endsMs = Date.parse(focus.endsAt);
    if (!Number.isNaN(endsMs) && Date.now() >= endsMs) {
      store.focusSession = { ...DEFAULT_STORE.focusSession };
      writeStudyStore(store);
      return store.focusSession;
    }
  }
  return focus;
}

export function isFocusModeActive(): boolean {
  return getActiveFocusSession().active;
}

export function requireNotInFocusMode(_req: Request, res: Response, next: NextFunction): void {
  if (isFocusModeActive()) {
    res.status(403).json({
      error: 'FOCUS_MODE_ACTIVE',
      reply: 'Focus Mode is on — AI is unavailable until you submit or end Focus Mode.',
    });
    return;
  }
  next();
}

function getGeminiClient(customKey?: string): GoogleGenAI | null {
  const key = customKey || process.env.GEMINI_API_KEY;
  if (!key || key.trim() === '' || key === 'your_key_here') return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateTextWithGemini(
  prompt: string,
  model: string,
  customApiKey?: string,
  maxOutputTokens = 4096,
): Promise<string> {
  const ai = getGeminiClient(customApiKey);
  if (!ai) {
    throw Object.assign(new Error('API key missing. Open Settings and add your Gemini API key.'), {
      statusCode: 400,
      code: 'API_KEY_MISSING',
    });
  }
  const response = await ai.models.generateContent({
    model: model || 'gemini-3.8-flash',
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: {
      maxOutputTokens,
      temperature: 0.4,
    },
  });
  const text = response.text || '';
  if (!text.trim()) {
    throw new Error('The AI model returned an empty response.');
  }
  return text.trim();
}

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function sanitizeAttemptForClient(
  attempt: (AssessmentAttempt & { fullQuestions?: StudyQuestion[] }) | null,
): AssessmentAttempt | null {
  if (!attempt) return null;
  const { fullQuestions, ...rest } = attempt;
  const sourceQuestions = fullQuestions || (attempt.questions as StudyQuestion[]);
  return {
    ...rest,
    questions: sanitizeQuestionsForClient(sourceQuestions, attempt.mode),
  };
}

function computeStudyStreakDays(datesIso: string[]): number {
  if (datesIso.length === 0) return 0;
  const dayKeys = new Set(
    datesIso
      .map((iso) => {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return null;
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      })
      .filter((k): k is string => Boolean(k)),
  );
  if (dayKeys.size === 0) return 0;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const toKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const cursor = new Date(today);
  if (!dayKeys.has(toKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!dayKeys.has(toKey(cursor))) return 0;
  }

  let streak = 0;
  while (dayKeys.has(toKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function createStudyToolsRouter(): express.Router {
  const router = express.Router();

  // ---- Focus Mode ----
  router.get('/focus', (_req, res) => {
    res.json(getActiveFocusSession());
  });

  router.post('/focus/start', (req, res) => {
    const { durationMinutes, reason = 'manual', attemptId = null } = req.body || {};
    const store = readStudyStore();
    const now = new Date();
    const endsAt =
      typeof durationMinutes === 'number' && durationMinutes > 0
        ? new Date(now.getTime() + durationMinutes * 60_000).toISOString()
        : null;
    store.focusSession = {
      active: true,
      reason,
      attemptId,
      startedAt: now.toISOString(),
      endsAt,
    };
    writeStudyStore(store);
    res.json(store.focusSession);
  });

  router.post('/focus/stop', (_req, res) => {
    const store = readStudyStore();
    store.focusSession = { ...DEFAULT_STORE.focusSession };
    writeStudyStore(store);
    res.json(store.focusSession);
  });

  // ---- Presets ----
  router.get('/presets', (_req, res) => {
    res.json(readStudyStore().presets);
  });

  router.post('/presets', (req, res) => {
    const { name, config } = req.body || {};
    if (!name || typeof name !== 'string' || !config) {
      return res.status(400).json({ error: 'Preset name and config are required.' });
    }
    const store = readStudyStore();
    const preset: AssessmentPreset = {
      id: `preset-${Date.now()}`,
      name: name.trim(),
      config,
      createdAt: new Date().toISOString(),
    };
    store.presets = [preset, ...store.presets.filter((p) => p.name !== preset.name)].slice(0, 20);
    writeStudyStore(store);
    res.json(preset);
  });

  router.delete('/presets/:id', (req, res) => {
    const store = readStudyStore();
    store.presets = store.presets.filter((p) => p.id !== req.params.id);
    writeStudyStore(store);
    res.json({ ok: true });
  });

  // ---- Assessments: Generate ----
  router.post('/assessments/generate', requireNotInFocusMode, async (req, res) => {
    try {
      const { config, model, customApiKey } = req.body as {
        config: AssessmentConfig;
        model?: string;
        customApiKey?: string;
      };
      if (!config || !Array.isArray(config.types) || config.types.length === 0) {
        return res.status(400).json({ error: 'Invalid assessment configuration.' });
      }
      const count = Math.max(1, Math.min(50, Number(config.count) || 10));
      const materialText = (config.sourceContent || '').slice(0, 28000);
      if (!materialText.trim()) {
        return res.status(400).json({ error: 'Please provide study material or a topic before generating.' });
      }

      const basePrompt = `You are an expert academic examiner. Generate exactly ${count} study questions based strictly on the provided material/topic.
Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
{
  "questions": [
    {
      "id": "q1",
      "type": "mcq | true_false | fill_blank | short_answer | theory",
      "topic": "string (short subtopic name)",
      "difficulty": "easy | medium | hard",
      "question": "string",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correct_answer": "string",
      "accepted_answers": ["alternate string"],
      "rubric": "string (required for short_answer and theory)",
      "marks": 1,
      "explanation": "string (clear explanation of why the correct answer is right)",
      "hint": "string (helpful nudge without giving away the answer)"
    }
  ]
}

Rules:
- Allowed question types: ${config.types.join(', ')}
- Difficulty target: ${config.difficulty}
- Topic focus: ${config.topicFocus?.trim() || 'Cover key concepts evenly'}
- For "mcq": include exactly 4 options in "options" and set "correct_answer" to the exact matching option string.
- For "true_false": set "correct_answer" to "True" or "False".
- For "fill_blank": include "_____" in the question, set "correct_answer", and provide "accepted_answers" for valid synonyms/formats.
- For "short_answer" (2 marks) and "theory" (5 marks): provide a detailed "rubric" listing key points for partial credit.
- Every question must have "id", "topic", "difficulty", "question", "marks", "explanation", and "hint".

Source (${config.sourceName || config.sourceType}):
"""
${materialText}
"""`;

      let validatedQuestions: StudyQuestion[] | null = null;
      let lastErrors: string[] = [];
      let prompt = basePrompt;

      for (let attemptIdx = 0; attemptIdx < 3; attemptIdx++) {
        const rawText = await generateTextWithGemini(prompt, model || 'gemini-3.8-flash', customApiKey, 6500);
        const check = validateQuestionsPayload(rawText);
        if (check.valid && check.questions.length > 0) {
          validatedQuestions = check.questions;
          break;
        }
        lastErrors = check.errors;
        prompt = `${basePrompt}\n\nPrevious attempt failed JSON validation with these errors:\n${check.errors.join('\n')}\nFix ALL errors and return ONLY valid JSON.`;
      }

      if (!validatedQuestions) {
        return res.status(502).json({
          error: `Could not generate valid questions after 3 attempts: ${lastErrors.join('; ')}`,
        });
      }

      let processed = validatedQuestions.map((q, i) => ({
        ...q,
        id: q.id || `q${i + 1}`,
      }));

      if (config.shuffleOptions) {
        processed = processed.map((q) =>
          q.type === 'mcq' && Array.isArray(q.options) ? { ...q, options: shuffleArray(q.options) } : q,
        );
      }
      if (config.shuffleQuestions) {
        processed = shuffleArray(processed);
      }

      const now = new Date();
      const timeLimitMinutes =
        typeof config.timeLimitMinutes === 'number' && config.timeLimitMinutes > 0
          ? config.timeLimitMinutes
          : null;
      const endsAt = timeLimitMinutes
        ? new Date(now.getTime() + timeLimitMinutes * 60_000).toISOString()
        : null;

      const { sourceContent: _omit, ...configMeta } = config;
      const attemptId = `attempt-${Date.now()}`;
      const enableFocus = config.mode === 'exam' || Boolean(config.focusMode);

      const fullAttempt: AssessmentAttempt & { fullQuestions?: StudyQuestion[] } = {
        id: attemptId,
        mode: config.mode,
        config: { ...configMeta, focusMode: enableFocus },
        questions: sanitizeQuestionsForClient(processed, config.mode),
        fullQuestions: processed,
        answers: {},
        flaggedIds: [],
        hintsUsedIds: [],
        tabSwitches: [],
        startedAt: now.toISOString(),
        endsAt,
        pausedAt: null,
        pausedTotalMs: 0,
        submittedAt: null,
        status: 'in_progress',
      };

      const store = readStudyStore();
      store.activeAttempt = fullAttempt;
      if (enableFocus) {
        store.focusSession = {
          active: true,
          reason: config.mode,
          attemptId,
          startedAt: now.toISOString(),
          endsAt,
        };
      }
      writeStudyStore(store);

      res.json(sanitizeAttemptForClient(fullAttempt));
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to generate assessment.' });
    }
  });

  router.get('/assessments/active', (_req, res) => {
    const store = readStudyStore();
    res.json(sanitizeAttemptForClient(store.activeAttempt));
  });

  router.put('/assessments/:id/progress', (req, res) => {
    const store = readStudyStore();
    if (!store.activeAttempt || store.activeAttempt.id !== req.params.id) {
      return res.status(404).json({ error: 'Active assessment not found.' });
    }
    const { answers, flaggedIds, hintsUsedIds, tabSwitches, pausedAt, pausedTotalMs, endsAt } = req.body || {};
    if (answers && typeof answers === 'object') store.activeAttempt.answers = answers;
    if (Array.isArray(flaggedIds)) store.activeAttempt.flaggedIds = flaggedIds;
    if (Array.isArray(hintsUsedIds)) store.activeAttempt.hintsUsedIds = hintsUsedIds;
    if (Array.isArray(tabSwitches)) store.activeAttempt.tabSwitches = tabSwitches;
    if (pausedAt !== undefined) store.activeAttempt.pausedAt = pausedAt;
    if (typeof pausedTotalMs === 'number') store.activeAttempt.pausedTotalMs = pausedTotalMs;
    if (endsAt !== undefined) {
      store.activeAttempt.endsAt = endsAt;
      if (store.focusSession.active && store.focusSession.attemptId === req.params.id) {
        store.focusSession.endsAt = endsAt;
      }
    }
    writeStudyStore(store);
    res.json({ ok: true });
  });

  router.post('/assessments/:id/hint', (req, res) => {
    const store = readStudyStore();
    const active = store.activeAttempt;
    if (!active || active.id !== req.params.id) {
      return res.status(404).json({ error: 'Active assessment not found.' });
    }
    if (active.mode === 'exam') {
      return res.status(403).json({ error: 'Hints are disabled in Exam mode.' });
    }
    const { questionId } = req.body || {};
    const q = (active.fullQuestions || (active.questions as StudyQuestion[])).find((item) => item.id === questionId);
    if (!q) return res.status(404).json({ error: 'Question not found.' });
    if (!active.hintsUsedIds.includes(questionId)) {
      active.hintsUsedIds.push(questionId);
      writeStudyStore(store);
    }
    res.json({ hint: q.hint || 'Re-read the core definition and eliminate clearly wrong options.' });
  });

  // Note: Submit is intentionally NOT blocked by Focus Mode (grading runs AFTER submission).
  router.post('/assessments/:id/submit', async (req, res) => {
    try {
      const store = readStudyStore();
      const active = store.activeAttempt;
      if (!active || active.id !== req.params.id) {
        return res.status(404).json({ error: 'Active assessment not found.' });
      }
      const { answers, tabSwitches, model, customApiKey } = req.body || {};
      if (answers && typeof answers === 'object') active.answers = answers;
      if (Array.isArray(tabSwitches)) active.tabSwitches = tabSwitches;

      const fullQuestions = active.fullQuestions || (active.questions as StudyQuestion[]);
      const grades: QuestionGrade[] = [];
      const subjectiveToGrade: { q: StudyQuestion; ans: string; hintUsed: boolean }[] = [];

      for (const q of fullQuestions) {
        const userAns = active.answers[q.id];
        const hintUsed = active.hintsUsedIds.includes(q.id);
        if (isObjectiveType(q.type)) {
          grades.push(
            gradeObjectiveQuestion(q, userAns, {
              negativeMarking: active.config.negativeMarking,
              hintUsed,
            }),
          );
        } else {
          const textAns = Array.isArray(userAns) ? userAns.join(' ') : String(userAns ?? '').trim();
          if (!textAns) {
            grades.push({
              questionId: q.id,
              question: q.question,
              type: q.type,
              topic: q.topic || 'General',
              userAnswer: null,
              correctAnswer: q.rubric || null,
              status: 'unanswered',
              earnedMarks: 0,
              maxMarks: q.marks || 2,
              explanation: q.explanation || '',
              feedback: 'No answer provided.',
              hintUsed,
            });
          } else {
            subjectiveToGrade.push({ q, ans: textAns, hintUsed });
          }
        }
      }

      if (subjectiveToGrade.length > 0) {
        const gradingPrompt = `You are a fair academic grader. Grade each subjective answer strictly against its rubric. Allow partial credit.
Return ONLY valid JSON (no markdown fences):
{
  "grades": [
    {
      "questionId": "string",
      "earnedMarks": number,
      "status": "correct | partial | wrong",
      "feedback": "string (specific feedback explaining what was right, what was missing, and why)"
    }
  ]
}

Items to grade:
${JSON.stringify(
  subjectiveToGrade.map(({ q, ans }) => ({
    questionId: q.id,
    question: q.question,
    maxMarks: q.marks || 2,
    rubric: q.rubric || q.explanation,
    studentAnswer: ans,
  })),
  null,
  2,
)}`;
        try {
          const raw = await generateTextWithGemini(gradingPrompt, model || 'gemini-3.8-flash', customApiKey, 3000);
          const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
          const parsed = JSON.parse(cleaned);
          const aiGrades = new Map<string, any>();
          for (const g of parsed?.grades || []) {
            if (g?.questionId) aiGrades.set(g.questionId, g);
          }
          for (const { q, ans, hintUsed } of subjectiveToGrade) {
            const g = aiGrades.get(q.id);
            const maxMarks = q.marks || 2;
            const rawEarned = typeof g?.earnedMarks === 'number' ? Math.max(0, Math.min(maxMarks, g.earnedMarks)) : 0;
            const earnedMarks = hintUsed ? Number((rawEarned * 0.75).toFixed(2)) : Number(rawEarned.toFixed(2));
            grades.push({
              questionId: q.id,
              question: q.question,
              type: q.type,
              topic: q.topic || 'General',
              userAnswer: ans,
              correctAnswer: q.rubric || q.explanation || null,
              status: g?.status === 'correct' || g?.status === 'partial' || g?.status === 'wrong'
                ? g.status
                : earnedMarks >= maxMarks
                  ? 'correct'
                  : earnedMarks > 0
                    ? 'partial'
                    : 'wrong',
              earnedMarks,
              maxMarks,
              explanation: q.explanation || '',
              feedback: typeof g?.feedback === 'string' ? g.feedback : 'Graded against rubric.',
              hintUsed,
            });
          }
        } catch {
          for (const { q, ans, hintUsed } of subjectiveToGrade) {
            grades.push({
              questionId: q.id,
              question: q.question,
              type: q.type,
              topic: q.topic || 'General',
              userAnswer: ans,
              correctAnswer: q.rubric || q.explanation || null,
              status: 'partial',
              earnedMarks: 0,
              maxMarks: q.marks || 2,
              explanation: q.explanation || '',
              feedback: 'Automatic AI grading was unavailable; compare your answer with the rubric.',
              hintUsed,
            });
          }
        }
      }

      // Preserve question order
      const gradeMap = new Map(grades.map((g) => [g.questionId, g]));
      const orderedGrades = fullQuestions.map((q) => gradeMap.get(q.id)!).filter(Boolean);

      const maxScore = orderedGrades.reduce((sum, g) => sum + g.maxMarks, 0);
      const rawTotal = orderedGrades.reduce((sum, g) => sum + g.earnedMarks, 0);
      const totalScore = Math.max(0, Number(rawTotal.toFixed(2)));
      const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;
      const passMark = active.config.passMarkPercent ?? 50;
      const submittedAt = new Date().toISOString();
      const elapsedSeconds = Math.max(
        1,
        Math.round((Date.parse(submittedAt) - Date.parse(active.startedAt) - (active.pausedTotalMs || 0)) / 1000),
      );
      const timeAllowedSeconds = active.config.timeLimitMinutes ? active.config.timeLimitMinutes * 60 : null;

      const gradingResult: GradingResult = {
        totalScore,
        maxScore,
        percentage,
        letterGrade: computeLetterGrade(percentage),
        passed: percentage >= passMark,
        passMarkPercent: passMark,
        timeTakenSeconds: timeAllowedSeconds ? Math.min(elapsedSeconds, timeAllowedSeconds) : elapsedSeconds,
        timeAllowedSeconds,
        tabSwitchCount: active.tabSwitches?.length || 0,
        perQuestion: orderedGrades,
        weakTopics: computeWeakTopics(orderedGrades),
      };

      const completedAttempt: AssessmentAttempt = {
        id: active.id,
        mode: active.mode,
        config: active.config,
        questions: fullQuestions,
        answers: active.answers,
        flaggedIds: active.flaggedIds,
        hintsUsedIds: active.hintsUsedIds,
        tabSwitches: active.tabSwitches,
        startedAt: active.startedAt,
        endsAt: active.endsAt,
        pausedAt: active.pausedAt,
        pausedTotalMs: active.pausedTotalMs,
        submittedAt,
        status: 'submitted',
        gradingResult,
      };

      store.activeAttempt = null;
      store.history = [completedAttempt, ...store.history].slice(0, 100);
      if (store.focusSession.attemptId === active.id) {
        store.focusSession = { ...DEFAULT_STORE.focusSession };
      }
      writeStudyStore(store);

      res.json(completedAttempt);
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to submit assessment.' });
    }
  });

  router.post('/assessments/:id/abandon', (req, res) => {
    const store = readStudyStore();
    const active = store.activeAttempt;
    if (active && active.id === req.params.id) {
      const { fullQuestions, ...rest } = active;
      const abandoned: AssessmentAttempt = {
        ...rest,
        questions: fullQuestions || rest.questions,
        submittedAt: new Date().toISOString(),
        status: 'abandoned',
      };
      store.activeAttempt = null;
      store.history = [abandoned, ...store.history].slice(0, 100);
    }
    if (store.focusSession.attemptId === req.params.id) {
      store.focusSession = { ...DEFAULT_STORE.focusSession };
    }
    writeStudyStore(store);
    res.json({ ok: true });
  });

  router.get('/history', (_req, res) => {
    res.json(readStudyStore().history);
  });

  // ---- Mermaid ----
  router.post('/mermaid/generate', requireNotInFocusMode, async (req, res) => {
    try {
      const { material, diagramType, model, customApiKey } = req.body as {
        material: string;
        diagramType: MermaidDiagramType;
        model?: string;
        customApiKey?: string;
      };
      if (!material?.trim()) {
        return res.status(400).json({ error: 'Study material is required to generate a diagram.' });
      }
      const prompt = `Convert the following study notes into a clean, valid Mermaid "${diagramType || 'flowchart'}" diagram.
Return ONLY the raw Mermaid syntax (no markdown \`\`\`mermaid fences, no explanation).
Avoid special characters inside node labels unless wrapped in double quotes.

Study notes:
"""
${material.slice(0, 18000)}
"""`;
      const raw = await generateTextWithGemini(prompt, model || 'gemini-3.8-flash', customApiKey, 2500);
      const code = raw.replace(/^```(?:mermaid)?\s*/i, '').replace(/```$/i, '').trim();
      res.json({ code });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to generate diagram.' });
    }
  });

  router.post('/mermaid/fix', requireNotInFocusMode, async (req, res) => {
    try {
      const { code, errorMessage, model, customApiKey } = req.body as {
        code: string;
        errorMessage: string;
        model?: string;
        customApiKey?: string;
      };
      const prompt = `Fix the syntax error in this Mermaid diagram. Return ONLY the corrected raw Mermaid code (no markdown fences, no commentary).

Error:
${errorMessage}

Broken Mermaid code:
${code}`;
      const raw = await generateTextWithGemini(prompt, model || 'gemini-3.8-flash', customApiKey, 2500);
      const fixed = raw.replace(/^```(?:mermaid)?\s*/i, '').replace(/```$/i, '').trim();
      res.json({ code: fixed });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to fix diagram.' });
    }
  });

  router.get('/diagrams', (_req, res) => {
    res.json(readStudyStore().diagrams);
  });

  router.post('/diagrams', (req, res) => {
    const { title, type, code } = req.body || {};
    if (!code?.trim()) return res.status(400).json({ error: 'Diagram code is required.' });
    const store = readStudyStore();
    const now = new Date().toISOString();
    const diagram: SavedDiagram = {
      id: `diag-${Date.now()}`,
      title: (title || 'Untitled Diagram').trim(),
      type: type || 'flowchart',
      code,
      createdAt: now,
      updatedAt: now,
    };
    store.diagrams = [diagram, ...store.diagrams].slice(0, 50);
    writeStudyStore(store);
    res.json(diagram);
  });

  router.delete('/diagrams/:id', (req, res) => {
    const store = readStudyStore();
    store.diagrams = store.diagrams.filter((d) => d.id !== req.params.id);
    writeStudyStore(store);
    res.json({ ok: true });
  });

  // ---- Flashcards ----
  router.get('/flashcards', (_req, res) => {
    res.json(readStudyStore().flashcards);
  });

  router.post('/flashcards/generate', requireNotInFocusMode, async (req, res) => {
    try {
      const { material, sourceName, count = 10, model, customApiKey } = req.body || {};
      if (!material?.trim()) {
        return res.status(400).json({ error: 'Study material or mistakes are required.' });
      }
      const prompt = `Create ${Math.max(3, Math.min(30, Number(count) || 10))} high-yield study flashcards from the material below.
Return ONLY valid JSON (no markdown fences):
{
  "cards": [
    { "front": "clear question or term", "back": "concise accurate answer", "topic": "subtopic" }
  ]
}

Material:
"""
${String(material).slice(0, 20000)}
"""`;
      const raw = await generateTextWithGemini(prompt, model || 'gemini-3.8-flash', customApiKey, 3500);
      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      if (!Array.isArray(parsed?.cards)) {
        return res.status(502).json({ error: 'AI returned invalid flashcards format.' });
      }
      const now = new Date().toISOString();
      const newCards: Flashcard[] = parsed.cards
        .filter((c: any) => c?.front && c?.back)
        .map((c: any, idx: number) => ({
          id: `fc-${Date.now()}-${idx}`,
          front: String(c.front).trim(),
          back: String(c.back).trim(),
          topic: String(c.topic || 'General').trim(),
          sourceName: sourceName || undefined,
          ease: 2.5,
          intervalDays: 0,
          repetitions: 0,
          dueAt: now,
          createdAt: now,
        }));
      const store = readStudyStore();
      store.flashcards = [...newCards, ...store.flashcards];
      writeStudyStore(store);
      res.json(newCards);
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to generate flashcards.' });
    }
  });

  router.post('/flashcards', (req, res) => {
    const { front, back, topic = 'General', sourceName } = req.body || {};
    if (!front?.trim() || !back?.trim()) {
      return res.status(400).json({ error: 'Front and back text are required.' });
    }
    const now = new Date().toISOString();
    const card: Flashcard = {
      id: `fc-${Date.now()}`,
      front: front.trim(),
      back: back.trim(),
      topic: topic.trim(),
      sourceName,
      ease: 2.5,
      intervalDays: 0,
      repetitions: 0,
      dueAt: now,
      createdAt: now,
    };
    const store = readStudyStore();
    store.flashcards = [card, ...store.flashcards];
    writeStudyStore(store);
    res.json(card);
  });

  router.put('/flashcards/:id', (req, res) => {
    const store = readStudyStore();
    const idx = store.flashcards.findIndex((c) => c.id === req.params.id);
    if (idx < 0) return res.status(404).json({ error: 'Flashcard not found.' });
    store.flashcards[idx] = { ...store.flashcards[idx], ...req.body, id: req.params.id };
    writeStudyStore(store);
    res.json(store.flashcards[idx]);
  });

  router.delete('/flashcards/:id', (req, res) => {
    const store = readStudyStore();
    store.flashcards = store.flashcards.filter((c) => c.id !== req.params.id);
    writeStudyStore(store);
    res.json({ ok: true });
  });

  // ---- Smart Summary & Cheat Sheet ----
  router.get('/summaries', (_req, res) => {
    res.json(readStudyStore().summaries);
  });

  router.post('/summary/generate', requireNotInFocusMode, async (req, res) => {
    try {
      const { material, sourceName = 'Study Notes', kind = 'short', model, customApiKey } = req.body as {
        material: string;
        sourceName?: string;
        kind: SummaryKind;
        model?: string;
        customApiKey?: string;
      };
      if (!material?.trim()) {
        return res.status(400).json({ error: 'Study material is required.' });
      }
      const instructions: Record<SummaryKind, string> = {
        short: 'Write a crisp, high-impact executive summary (bullet points, ~150-250 words).',
        detailed: 'Write a comprehensive, structured study summary with headings, core concepts, and examples.',
        key_terms: 'Extract all key terms, concepts, and definitions in a clean Markdown glossary.',
        cheat_sheet: 'Create a dense one-page exam cheat sheet with formulas, dates, rules, definitions, and common pitfalls in Markdown.',
      };
      const prompt = `${instructions[kind] || instructions.short}\n\nSource (${sourceName}):\n"""\n${material.slice(0, 24000)}\n"""`;
      const content = await generateTextWithGemini(prompt, model || 'gemini-3.8-flash', customApiKey, 4096);
      const summary: StudySummary = {
        id: `sum-${Date.now()}`,
        kind,
        sourceName,
        content,
        createdAt: new Date().toISOString(),
      };
      const store = readStudyStore();
      store.summaries = [summary, ...store.summaries].slice(0, 30);
      writeStudyStore(store);
      res.json(summary);
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to generate summary.' });
    }
  });

  // ---- Scratchpad (allowed in Focus Mode) ----
  router.get('/scratchpad', (req, res) => {
    const key = String(req.query.sourceKey || 'default');
    const store = readStudyStore();
    res.json(store.scratchpads[key] || { sourceKey: key, content: '', updatedAt: new Date().toISOString() });
  });

  router.post('/scratchpad', (req, res) => {
    const { sourceKey = 'default', content = '' } = req.body || {};
    const store = readStudyStore();
    const note: ScratchpadNote = {
      sourceKey: String(sourceKey),
      content: String(content),
      updatedAt: new Date().toISOString(),
    };
    store.scratchpads[note.sourceKey] = note;
    writeStudyStore(store);
    res.json(note);
  });

  // ---- Study Sessions & Stats ----
  router.post('/sessions', (req, res) => {
    const { label = 'Study Session', mode = 'pomodoro', durationSeconds } = req.body || {};
    const dur = Math.max(1, Math.round(Number(durationSeconds) || 0));
    const store = readStudyStore();
    const entry: StudySessionLog = {
      id: `sess-${Date.now()}`,
      label: String(label).trim() || 'Study Session',
      mode,
      durationSeconds: dur,
      completedAt: new Date().toISOString(),
    };
    store.sessions = [entry, ...store.sessions].slice(0, 500);
    writeStudyStore(store);
    res.json(entry);
  });

  router.get('/stats', (_req, res) => {
    const store = readStudyStore();
    const totalStudySeconds = store.sessions.reduce((sum, s) => sum + (s.durationSeconds || 0), 0);
    const submitted = store.history.filter((h) => h.status === 'submitted' && h.gradingResult);
    const totalTestsTaken = submitted.filter((h) => h.mode === 'test').length;
    const totalExamsTaken = submitted.filter((h) => h.mode === 'exam').length;
    const averageScorePercent =
      submitted.length > 0
        ? Math.round(submitted.reduce((s, h) => s + (h.gradingResult?.percentage || 0), 0) / submitted.length)
        : 0;

    const scoreTrend = [...submitted]
      .slice(0, 20)
      .reverse()
      .map((h) => ({
        id: h.id,
        date: h.submittedAt || h.startedAt,
        mode: h.mode,
        percentage: h.gradingResult?.percentage || 0,
        label: h.config.sourceName || h.mode.toUpperCase(),
      }));

    const topicTotals = new Map<string, { earned: number; possible: number; count: number }>();
    for (const h of submitted) {
      for (const wt of h.gradingResult?.weakTopics || []) {
        const prev = topicTotals.get(wt.topic) || { earned: 0, possible: 0, count: 0 };
        topicTotals.set(wt.topic, {
          earned: prev.earned + wt.earned,
          possible: prev.possible + wt.possible,
          count: prev.count + wt.count,
        });
      }
    }
    const weakestTopics = Array.from(topicTotals.entries())
      .map(([topic, t]) => ({
        topic,
        earned: Number(t.earned.toFixed(2)),
        possible: Number(t.possible.toFixed(2)),
        percent: t.possible > 0 ? Math.round((t.earned / t.possible) * 100) : 0,
        count: t.count,
      }))
      .sort((a, b) => a.percent - b.percent)
      .slice(0, 8);

    const activityDates = [
      ...store.sessions.map((s) => s.completedAt),
      ...submitted.map((h) => h.submittedAt || h.startedAt),
    ];

    const stats: StudyStats = {
      totalStudySeconds,
      totalTestsTaken,
      totalExamsTaken,
      averageScorePercent,
      currentStreakDays: computeStudyStreakDays(activityDates),
      scoreTrend,
      weakestTopics,
      recentSessions: store.sessions.slice(0, 15),
    };
    res.json(stats);
  });

  return router;
}
