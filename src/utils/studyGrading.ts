import type {
  AssessmentMode,
  PomodoroPhase,
  PublicStudyQuestion,
  QuestionDifficulty,
  QuestionGrade,
  QuestionType,
  StudyQuestion,
  TimerState,
  WeakTopicBreakdown,
} from '../types/studyTools';

const VALID_TYPES = new Set<QuestionType>([
  'mcq',
  'true_false',
  'fill_blank',
  'short_answer',
  'theory',
]);

const VALID_DIFFICULTIES = new Set<QuestionDifficulty>(['easy', 'medium', 'hard']);

export function normalizeAnswerText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.,!?;:'"`]+$/g, '')
    .trim();
}

export function computeLetterGrade(percent: number): string {
  if (percent >= 90) return 'A';
  if (percent >= 80) return 'B';
  if (percent >= 70) return 'C';
  if (percent >= 60) return 'D';
  if (percent >= 50) return 'E';
  return 'F';
}

export function isObjectiveType(type: QuestionType): boolean {
  return type === 'mcq' || type === 'true_false' || type === 'fill_blank';
}

/**
 * Deterministically grades objective questions (MCQ, True/False, Fill-in-the-Blank)
 * against the stored answer key without calling an AI model.
 */
export function gradeObjectiveQuestion(
  question: StudyQuestion,
  userAnswer: string | string[] | undefined | null,
  options: { negativeMarking?: boolean; hintUsed?: boolean } = {},
): QuestionGrade {
  const maxMarks = typeof question.marks === 'number' && question.marks > 0 ? question.marks : 1;
  const rawUser = Array.isArray(userAnswer) ? userAnswer.join(', ') : (userAnswer ?? '');
  const trimmedUser = rawUser.trim();

  if (!trimmedUser) {
    return {
      questionId: question.id,
      question: question.question,
      type: question.type,
      topic: question.topic || 'General',
      userAnswer: null,
      correctAnswer: question.correct_answer ?? null,
      status: 'unanswered',
      earnedMarks: 0,
      maxMarks,
      explanation: question.explanation || '',
      hintUsed: Boolean(options.hintUsed),
    };
  }

  let isCorrect = false;
  const normUser = normalizeAnswerText(trimmedUser);

  if (question.type === 'mcq' || question.type === 'true_false') {
    const expectedList = Array.isArray(question.correct_answer)
      ? question.correct_answer
      : [String(question.correct_answer ?? '')];
    isCorrect = expectedList.some((ans) => normalizeAnswerText(String(ans)) === normUser);

    // Also allow matching option letter (A/B/C/D) if options exist and user picked letter or full text
    if (!isCorrect && question.type === 'mcq' && Array.isArray(question.options)) {
      const expectedNorm = normalizeAnswerText(expectedList[0] ?? '');
      const expectedIdx = question.options.findIndex((opt) => normalizeAnswerText(opt) === expectedNorm);
      if (expectedIdx >= 0) {
        const letter = String.fromCharCode(97 + expectedIdx); // a, b, c, d
        if (normUser === letter || normUser === `${letter})` || normUser === `option ${letter}`) {
          isCorrect = true;
        }
      }
    }
  } else if (question.type === 'fill_blank') {
    const candidates: string[] = [];
    if (Array.isArray(question.correct_answer)) {
      candidates.push(...question.correct_answer.map(String));
    } else if (question.correct_answer !== undefined && question.correct_answer !== null) {
      candidates.push(String(question.correct_answer));
    }
    if (Array.isArray(question.accepted_answers)) {
      candidates.push(...question.accepted_answers.map(String));
    }
    isCorrect = candidates
      .map(normalizeAnswerText)
      .filter(Boolean)
      .includes(normUser);
  }

  let earnedMarks = 0;
  if (isCorrect) {
    earnedMarks = options.hintUsed ? Math.max(0.5, Number((maxMarks * 0.75).toFixed(2))) : maxMarks;
  } else if (options.negativeMarking && question.type === 'mcq') {
    earnedMarks = -0.25 * maxMarks;
  }

  return {
    questionId: question.id,
    question: question.question,
    type: question.type,
    topic: question.topic || 'General',
    userAnswer: trimmedUser,
    correctAnswer: question.correct_answer ?? null,
    status: isCorrect ? 'correct' : 'wrong',
    earnedMarks: Number(earnedMarks.toFixed(2)),
    maxMarks,
    explanation: question.explanation || '',
    hintUsed: Boolean(options.hintUsed),
  };
}

export function computeWeakTopics(perQuestion: QuestionGrade[]): WeakTopicBreakdown[] {
  const byTopic = new Map<string, { earned: number; possible: number; count: number }>();
  for (const item of perQuestion) {
    const topic = item.topic || 'General';
    const prev = byTopic.get(topic) || { earned: 0, possible: 0, count: 0 };
    byTopic.set(topic, {
      earned: prev.earned + Math.max(0, item.earnedMarks),
      possible: prev.possible + item.maxMarks,
      count: prev.count + 1,
    });
  }
  return Array.from(byTopic.entries())
    .map(([topic, stats]) => ({
      topic,
      earned: Number(stats.earned.toFixed(2)),
      possible: Number(stats.possible.toFixed(2)),
      percent: stats.possible > 0 ? Math.round((stats.earned / stats.possible) * 100) : 0,
      count: stats.count,
    }))
    .sort((a, b) => a.percent - b.percent);
}

/**
 * Strips answer keys, rubrics, explanations, and hints from Exam questions
 * before sending them to the browser.
 */
export function sanitizeQuestionsForClient(
  questions: StudyQuestion[],
  mode: AssessmentMode,
): (StudyQuestion | PublicStudyQuestion)[] {
  if (mode === 'test') return questions;
  return questions.map((q) => ({
    id: q.id,
    type: q.type,
    topic: q.topic,
    difficulty: q.difficulty,
    question: q.question,
    ...(q.options ? { options: q.options } : {}),
    marks: q.marks,
  }));
}

export interface ValidationResult {
  valid: boolean;
  questions: StudyQuestion[];
  errors: string[];
}

/**
 * Validates AI-generated JSON against the strict StudyQuestion schema.
 */
export function validateQuestionsPayload(raw: unknown): ValidationResult {
  const errors: string[] = [];
  let payload = raw;

  if (typeof raw === 'string') {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    try {
      payload = JSON.parse(cleaned);
    } catch (err: any) {
      return { valid: false, questions: [], errors: [`Invalid JSON: ${err?.message || 'parse error'}`] };
    }
  }

  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as any).questions)) {
    return { valid: false, questions: [], errors: ['Payload must be an object with a "questions" array.'] };
  }

  const rawQuestions = (payload as any).questions as any[];
  if (rawQuestions.length === 0) {
    return { valid: false, questions: [], errors: ['"questions" array must not be empty.'] };
  }

  const validated: StudyQuestion[] = [];
  rawQuestions.forEach((q, idx) => {
    const prefix = `Question[${idx}]`;
    if (!q || typeof q !== 'object') {
      errors.push(`${prefix}: must be an object.`);
      return;
    }
    if (!VALID_TYPES.has(q.type)) {
      errors.push(`${prefix}: invalid type "${String(q.type)}".`);
      return;
    }
    if (typeof q.question !== 'string' || !q.question.trim()) {
      errors.push(`${prefix}: missing question text.`);
      return;
    }

    const difficulty: QuestionDifficulty = VALID_DIFFICULTIES.has(q.difficulty) ? q.difficulty : 'medium';
    const marks = typeof q.marks === 'number' && q.marks > 0 ? q.marks : q.type === 'theory' ? 5 : q.type === 'short_answer' ? 2 : 1;

    if (q.type === 'mcq') {
      if (!Array.isArray(q.options) || q.options.length < 2) {
        errors.push(`${prefix}: mcq must have at least 2 options.`);
        return;
      }
      if (q.correct_answer === undefined || q.correct_answer === null || String(q.correct_answer).trim() === '') {
        errors.push(`${prefix}: mcq missing correct_answer.`);
        return;
      }
    } else if (q.type === 'true_false' || q.type === 'fill_blank') {
      if (q.correct_answer === undefined || q.correct_answer === null || String(q.correct_answer).trim() === '') {
        errors.push(`${prefix}: ${q.type} missing correct_answer.`);
        return;
      }
    } else if (q.type === 'short_answer' || q.type === 'theory') {
      if (typeof q.rubric !== 'string' || !q.rubric.trim()) {
        errors.push(`${prefix}: ${q.type} missing rubric.`);
        return;
      }
    }

    validated.push({
      id: typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `q${idx + 1}`,
      type: q.type,
      topic: typeof q.topic === 'string' && q.topic.trim() ? q.topic.trim() : 'General',
      difficulty,
      question: q.question.trim(),
      ...(Array.isArray(q.options) ? { options: q.options.map((o: any) => String(o)) } : {}),
      ...(q.correct_answer !== undefined ? { correct_answer: q.correct_answer } : {}),
      ...(Array.isArray(q.accepted_answers)
        ? { accepted_answers: q.accepted_answers.map((a: any) => String(a)) }
        : {}),
      ...(typeof q.rubric === 'string' ? { rubric: q.rubric.trim() } : {}),
      marks,
      explanation: typeof q.explanation === 'string' ? q.explanation.trim() : '',
      hint: typeof q.hint === 'string' ? q.hint.trim() : '',
    });
  });

  if (errors.length > 0 && validated.length === 0) {
    return { valid: false, questions: [], errors };
  }
  if (errors.length > 0) {
    return { valid: false, questions: validated, errors };
  }
  return { valid: true, questions: validated, errors: [] };
}

// ============================================================================
// Timestamp-accurate Timer Calculations
// ============================================================================

export function computeTimerElapsedMs(timer: Pick<TimerState, 'running' | 'startedAtMs' | 'accumulatedMs'>, nowMs: number): number {
  if (!timer.running || timer.startedAtMs === null) {
    return Math.max(0, timer.accumulatedMs);
  }
  return Math.max(0, timer.accumulatedMs + Math.max(0, nowMs - timer.startedAtMs));
}

export function getPomodoroPhaseDurationMs(
  phase: PomodoroPhase,
  settings: TimerState['pomodoro'],
): number {
  if (phase === 'focus') return Math.max(1, settings.focusMinutes) * 60_000;
  if (phase === 'short_break') return Math.max(1, settings.shortBreakMinutes) * 60_000;
  return Math.max(1, settings.longBreakMinutes) * 60_000;
}

export function computeTimerRemainingMs(timer: TimerState, nowMs: number): number {
  const elapsed = computeTimerElapsedMs(timer, nowMs);
  const target =
    timer.mode === 'countdown'
      ? timer.countdownTargetMs
      : timer.mode === 'pomodoro'
        ? getPomodoroPhaseDurationMs(timer.pomodoroPhase, timer.pomodoro)
        : 0;
  return Math.max(0, target - elapsed);
}

export function formatDurationMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function getNextPomodoroPhase(
  currentPhase: PomodoroPhase,
  currentRound: number,
  roundsBeforeLongBreak: number,
): { phase: PomodoroPhase; round: number } {
  if (currentPhase === 'focus') {
    if (currentRound >= Math.max(1, roundsBeforeLongBreak)) {
      return { phase: 'long_break', round: currentRound };
    }
    return { phase: 'short_break', round: currentRound };
  }
  if (currentPhase === 'long_break') {
    return { phase: 'focus', round: 1 };
  }
  return { phase: 'focus', round: currentRound + 1 };
}
