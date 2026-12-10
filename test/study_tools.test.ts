import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import {
  computeLetterGrade,
  computeTimerElapsedMs,
  computeTimerRemainingMs,
  formatDurationMs,
  getNextPomodoroPhase,
  gradeObjectiveQuestion,
  sanitizeQuestionsForClient,
  validateQuestionsPayload,
} from '../src/utils/studyGrading.ts';
import { createStudyToolsRouter, isFocusModeActive } from '../server/studyTools.ts';
import type { StudyQuestion, TimerState } from '../src/types/studyTools.ts';

// ---------------------------------------------------------------------------
// 1. Objective Grading Logic
// ---------------------------------------------------------------------------
test('gradeObjectiveQuestion: grades MCQ, negative marking, and hint penalty', () => {
  const mcq: StudyQuestion = {
    id: 'q1',
    type: 'mcq',
    topic: 'Biology',
    difficulty: 'easy',
    question: 'What is the powerhouse of the cell?',
    options: ['Nucleus', 'Mitochondria', 'Ribosome', 'Golgi'],
    correct_answer: 'Mitochondria',
    marks: 2,
    explanation: 'Mitochondria produce ATP.',
    hint: 'Starts with M',
  };

  const correct = gradeObjectiveQuestion(mcq, 'Mitochondria');
  assert.equal(correct.status, 'correct');
  assert.equal(correct.earnedMarks, 2);

  const byLetter = gradeObjectiveQuestion(mcq, 'b');
  assert.equal(byLetter.status, 'correct');
  assert.equal(byLetter.earnedMarks, 2);

  const withHint = gradeObjectiveQuestion(mcq, 'Mitochondria', { hintUsed: true });
  assert.equal(withHint.status, 'correct');
  assert.equal(withHint.earnedMarks, 1.5);

  const wrongNeg = gradeObjectiveQuestion(mcq, 'Nucleus', { negativeMarking: true });
  assert.equal(wrongNeg.status, 'wrong');
  assert.equal(wrongNeg.earnedMarks, -0.5);

  const unanswered = gradeObjectiveQuestion(mcq, '   ', { negativeMarking: true });
  assert.equal(unanswered.status, 'unanswered');
  assert.equal(unanswered.earnedMarks, 0);
});

test('gradeObjectiveQuestion: fill_blank allows case, whitespace, and accepted_answers', () => {
  const fill: StudyQuestion = {
    id: 'q2',
    type: 'fill_blank',
    topic: 'Chemistry',
    difficulty: 'medium',
    question: 'Water has chemical formula _____.',
    correct_answer: 'H2O',
    accepted_answers: ['dihydrogen monoxide'],
    marks: 1,
    explanation: 'Two hydrogen atoms and one oxygen atom.',
    hint: 'H and O',
  };

  assert.equal(gradeObjectiveQuestion(fill, '  h2o. ').status, 'correct');
  assert.equal(gradeObjectiveQuestion(fill, 'Dihydrogen   Monoxide').status, 'correct');
  assert.equal(gradeObjectiveQuestion(fill, 'CO2').status, 'wrong');
});

test('sanitizeQuestionsForClient: strips answer keys in Exam mode only', () => {
  const questions: StudyQuestion[] = [
    {
      id: 'q1',
      type: 'mcq',
      topic: 'Math',
      difficulty: 'easy',
      question: '2+2=?',
      options: ['3', '4'],
      correct_answer: '4',
      explanation: 'Basic arithmetic',
      hint: 'Even number',
      marks: 1,
    },
  ];
  const examView = sanitizeQuestionsForClient(questions, 'exam');
  assert.equal('correct_answer' in examView[0], false);
  assert.equal('explanation' in examView[0], false);
  assert.equal('hint' in examView[0], false);

  const testView = sanitizeQuestionsForClient(questions, 'test');
  assert.equal((testView[0] as StudyQuestion).correct_answer, '4');
});

test('computeLetterGrade: maps percentages accurately', () => {
  assert.equal(computeLetterGrade(95), 'A');
  assert.equal(computeLetterGrade(82), 'B');
  assert.equal(computeLetterGrade(70), 'C');
  assert.equal(computeLetterGrade(61), 'D');
  assert.equal(computeLetterGrade(50), 'E');
  assert.equal(computeLetterGrade(40), 'F');
});

// ---------------------------------------------------------------------------
// 2. Timer Calculations (Timestamp-based)
// ---------------------------------------------------------------------------
test('timer calculations: elapsed, remaining, formatting, and pomodoro phases', () => {
  const baseTimer: TimerState = {
    visible: true,
    minimized: false,
    position: { x: 0, y: 0 },
    mode: 'countdown',
    running: true,
    startedAtMs: 1_000_000,
    accumulatedMs: 10_000,
    countdownTargetMs: 60_000,
    pomodoro: {
      focusMinutes: 25,
      shortBreakMinutes: 5,
      longBreakMinutes: 15,
      roundsBeforeLongBreak: 4,
    },
    pomodoroPhase: 'focus',
    pomodoroRound: 1,
    laps: [],
    label: '',
    muted: false,
    completedNotifiedForCycle: false,
  };

  // 20 seconds after startedAtMs + 10s accumulated = 30s elapsed, 30s remaining
  assert.equal(computeTimerElapsedMs(baseTimer, 1_020_000), 30_000);
  assert.equal(computeTimerRemainingMs(baseTimer, 1_020_000), 30_000);
  assert.equal(formatDurationMs(3_661_000), '01:01:01');
  assert.equal(formatDurationMs(65_000), '01:05');

  assert.deepEqual(getNextPomodoroPhase('focus', 1, 4), { phase: 'short_break', round: 1 });
  assert.deepEqual(getNextPomodoroPhase('short_break', 1, 4), { phase: 'focus', round: 2 });
  assert.deepEqual(getNextPomodoroPhase('focus', 4, 4), { phase: 'long_break', round: 4 });
  assert.deepEqual(getNextPomodoroPhase('long_break', 4, 4), { phase: 'focus', round: 1 });
});

// ---------------------------------------------------------------------------
// 3. JSON Schema Validation
// ---------------------------------------------------------------------------
test('validateQuestionsPayload: validates strict schema and rejects malformed items', () => {
  const validJson = `\`\`\`json
  {
    "questions": [
      {
        "id": "q1",
        "type": "mcq",
        "topic": "CS",
        "difficulty": "medium",
        "question": "What does HTTP 403 mean?",
        "options": ["OK", "Forbidden", "Not Found", "Created"],
        "correct_answer": "Forbidden",
        "marks": 1,
        "explanation": "403 is Forbidden.",
        "hint": "Access denied"
      },
      {
        "id": "q2",
        "type": "theory",
        "topic": "CS",
        "difficulty": "hard",
        "question": "Explain TLS.",
        "rubric": "Mentions encryption, handshake, certificates.",
        "marks": 5,
        "explanation": "TLS secures transport.",
        "hint": "Think HTTPS"
      }
    ]
  }
  \`\`\``;
  const ok = validateQuestionsPayload(validJson);
  assert.equal(ok.valid, true);
  assert.equal(ok.questions.length, 2);

  const missingRubric = validateQuestionsPayload({
    questions: [{ id: 'q1', type: 'theory', question: 'Explain X' }],
  });
  assert.equal(missingRubric.valid, false);
  assert.ok(missingRubric.errors[0].includes('missing rubric'));

  const badJson = validateQuestionsPayload('not json at all');
  assert.equal(badJson.valid, false);
});

// ---------------------------------------------------------------------------
// 4. Focus Mode Server-Side Blocking
// ---------------------------------------------------------------------------
test('Focus Mode server-side blocking rejects AI endpoints with HTTP 403', async () => {
  const tmpFile = path.join(os.tmpdir(), `zeno-study-test-${Date.now()}.json`);
  process.env.ZENO_STUDY_TOOLS_FILE = tmpFile;

  const app = express();
  app.use(express.json());
  app.use('/api/study-tools', createStudyToolsRouter());

  const server = await new Promise<import('http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/study-tools`;

    // Start Focus Mode
    const startRes = await fetch(`${base}/focus/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durationMinutes: 15, reason: 'manual' }),
    });
    assert.equal(startRes.status, 200);
    assert.equal(isFocusModeActive(), true);

    // AI endpoints must be rejected with 403
    const genRes = await fetch(`${base}/assessments/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: { types: ['mcq'], count: 5, sourceContent: 'test' } }),
    });
    assert.equal(genRes.status, 403);
    const genData = await genRes.json();
    assert.equal(genData.error, 'FOCUS_MODE_ACTIVE');

    const sumRes = await fetch(`${base}/summary/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ material: 'notes', kind: 'short' }),
    });
    assert.equal(sumRes.status, 403);

    // Scratchpad must still work during Focus Mode
    const padRes = await fetch(`${base}/scratchpad`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceKey: 'bio', content: 'ATP note' }),
    });
    assert.equal(padRes.status, 200);

    // Stop Focus Mode
    const stopRes = await fetch(`${base}/focus/stop`, { method: 'POST' });
    assert.equal(stopRes.status, 200);
    assert.equal(isFocusModeActive(), false);
  } finally {
    server.close();
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {}
    delete process.env.ZENO_STUDY_TOOLS_FILE;
  }
});
