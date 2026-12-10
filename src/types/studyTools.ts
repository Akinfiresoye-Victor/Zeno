export type StudyToolId =
  | 'test'
  | 'exam'
  | 'timer'
  | 'mermaid'
  | 'flashcards'
  | 'summary'
  | 'scratchpad'
  | 'stats'
  | 'focus';

export type QuestionType =
  | 'mcq'
  | 'true_false'
  | 'fill_blank'
  | 'short_answer'
  | 'theory';

export type QuestionDifficulty = 'easy' | 'medium' | 'hard';
export type ConfigDifficulty = QuestionDifficulty | 'mixed';
export type AssessmentMode = 'test' | 'exam';
export type FeedbackTiming = 'after_each' | 'end';

export interface StudyQuestion {
  id: string;
  type: QuestionType;
  topic: string;
  difficulty: QuestionDifficulty;
  question: string;
  options?: string[];
  correct_answer?: string | string[];
  accepted_answers?: string[];
  rubric?: string;
  marks: number;
  explanation: string;
  hint: string;
}

export interface PublicStudyQuestion {
  id: string;
  type: QuestionType;
  topic: string;
  difficulty: QuestionDifficulty;
  question: string;
  options?: string[];
  marks: number;
  hint?: string;
}

export interface AssessmentConfig {
  mode: AssessmentMode;
  sourceType: 'current' | 'upload' | 'topic';
  sourceName: string;
  sourceContent: string;
  topicFocus: string;
  difficulty: ConfigDifficulty;
  count: number;
  types: QuestionType[];
  timeLimitMinutes: number | null;
  negativeMarking: boolean;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  feedbackTiming: FeedbackTiming;
  focusMode: boolean;
  passMarkPercent: number;
}

export interface AssessmentPreset {
  id: string;
  name: string;
  config: Omit<AssessmentConfig, 'sourceContent' | 'sourceName'>;
  createdAt: string;
}

export interface QuestionGrade {
  questionId: string;
  question: string;
  type: QuestionType;
  topic: string;
  userAnswer: string | string[] | null;
  correctAnswer: string | string[] | null;
  status: 'correct' | 'partial' | 'wrong' | 'unanswered';
  earnedMarks: number;
  maxMarks: number;
  explanation: string;
  feedback?: string;
  hintUsed?: boolean;
}

export interface WeakTopicBreakdown {
  topic: string;
  earned: number;
  possible: number;
  percent: number;
  count: number;
}

export interface GradingResult {
  totalScore: number;
  maxScore: number;
  percentage: number;
  letterGrade: string;
  passed: boolean;
  passMarkPercent: number;
  timeTakenSeconds: number;
  timeAllowedSeconds: number | null;
  tabSwitchCount: number;
  perQuestion: QuestionGrade[];
  weakTopics: WeakTopicBreakdown[];
}

export interface TabSwitchEvent {
  timestamp: string;
}

export interface AssessmentAttempt {
  id: string;
  mode: AssessmentMode;
  config: Omit<AssessmentConfig, 'sourceContent'>;
  questions: (StudyQuestion | PublicStudyQuestion)[];
  answers: Record<string, string | string[]>;
  flaggedIds: string[];
  hintsUsedIds: string[];
  tabSwitches: TabSwitchEvent[];
  startedAt: string;
  endsAt: string | null;
  pausedAt: string | null;
  pausedTotalMs: number;
  submittedAt: string | null;
  status: 'in_progress' | 'submitted' | 'abandoned';
  gradingResult?: GradingResult;
}

export type TimerMode = 'stopwatch' | 'countdown' | 'pomodoro';
export type PomodoroPhase = 'focus' | 'short_break' | 'long_break';

export interface TimerLap {
  id: string;
  lapNumber: number;
  elapsedMs: number;
  splitMs: number;
}

export interface PomodoroSettings {
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  roundsBeforeLongBreak: number;
}

export interface TimerState {
  visible: boolean;
  minimized: boolean;
  position: { x: number; y: number };
  mode: TimerMode;
  running: boolean;
  startedAtMs: number | null;
  accumulatedMs: number;
  countdownTargetMs: number;
  pomodoro: PomodoroSettings;
  pomodoroPhase: PomodoroPhase;
  pomodoroRound: number;
  laps: TimerLap[];
  label: string;
  muted: boolean;
  completedNotifiedForCycle: boolean;
}

export interface StudySessionLog {
  id: string;
  label: string;
  mode: TimerMode;
  durationSeconds: number;
  completedAt: string;
}

export interface FocusSession {
  active: boolean;
  reason: 'exam' | 'test' | 'manual' | null;
  attemptId?: string | null;
  startedAt: string | null;
  endsAt: string | null;
}

export type MermaidDiagramType =
  | 'flowchart'
  | 'mindmap'
  | 'sequenceDiagram'
  | 'timeline'
  | 'classDiagram'
  | 'stateDiagram'
  | 'erDiagram';

export interface SavedDiagram {
  id: string;
  title: string;
  type: MermaidDiagramType;
  code: string;
  createdAt: string;
  updatedAt: string;
}

export type FlashcardRating = 'again' | 'hard' | 'good' | 'easy';

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  topic: string;
  sourceName?: string;
  ease: number;
  intervalDays: number;
  repetitions: number;
  dueAt: string;
  lastRatedAt?: string;
  createdAt: string;
}

export type SummaryKind = 'short' | 'detailed' | 'key_terms' | 'cheat_sheet';

export interface StudySummary {
  id: string;
  kind: SummaryKind;
  sourceName: string;
  content: string;
  createdAt: string;
}

export interface ScratchpadNote {
  sourceKey: string;
  content: string;
  updatedAt: string;
}

export interface StudyStats {
  totalStudySeconds: number;
  totalTestsTaken: number;
  totalExamsTaken: number;
  averageScorePercent: number;
  currentStreakDays: number;
  scoreTrend: {
    id: string;
    date: string;
    mode: AssessmentMode;
    percentage: number;
    label: string;
  }[];
  weakestTopics: WeakTopicBreakdown[];
  recentSessions: StudySessionLog[];
}
