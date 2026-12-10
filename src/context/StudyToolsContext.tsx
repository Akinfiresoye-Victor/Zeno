import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  AssessmentAttempt,
  AssessmentConfig,
  FocusSession,
  PomodoroPhase,
  PomodoroSettings,
  StudyToolId,
  TimerMode,
  TimerState,
} from '../types/studyTools';
import {
  computeTimerElapsedMs,
  computeTimerRemainingMs,
  getNextPomodoroPhase,
  getPomodoroPhaseDurationMs,
} from '../utils/studyGrading';
import { api } from '../services/api';

const TIMER_STORAGE_KEY = 'zeno-study-timer-v1';

const DEFAULT_POMODORO: PomodoroSettings = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  roundsBeforeLongBreak: 4,
};

const DEFAULT_TIMER: TimerState = {
  visible: false,
  minimized: false,
  position: { x: 24, y: 84 },
  mode: 'pomodoro',
  running: false,
  startedAtMs: null,
  accumulatedMs: 0,
  countdownTargetMs: 25 * 60_000,
  pomodoro: DEFAULT_POMODORO,
  pomodoroPhase: 'focus',
  pomodoroRound: 1,
  laps: [],
  label: '',
  muted: false,
  completedNotifiedForCycle: false,
};

function loadStoredTimer(): TimerState {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return DEFAULT_TIMER;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_TIMER,
      ...parsed,
      pomodoro: { ...DEFAULT_POMODORO, ...(parsed?.pomodoro || {}) },
      position: parsed?.position && typeof parsed.position.x === 'number' ? parsed.position : DEFAULT_TIMER.position,
      laps: Array.isArray(parsed?.laps) ? parsed.laps : [],
    };
  } catch {
    return DEFAULT_TIMER;
  }
}

function playAlertBeep(): void {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [587.33, 880, 1174.66].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.26);
    });
  } catch {
    // Ignore audio context errors
  }
}

function showBrowserNotification(title: string, body: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    try {
      new Notification(title, { body });
    } catch {}
  }
}

export interface StudyMaterialContext {
  name: string;
  path?: string;
  content: string;
}

interface StudyToolsContextValue {
  // Active tool drawer/modal
  activeTool: StudyToolId | null;
  openTool: (tool: StudyToolId | null) => void;
  studyMaterial: StudyMaterialContext | null;
  setStudyMaterial: (mat: StudyMaterialContext | null) => void;

  // Timer Suite
  timer: TimerState;
  nowMs: number;
  setTimerVisible: (visible: boolean) => void;
  setTimerMinimized: (minimized: boolean) => void;
  setTimerPosition: (pos: { x: number; y: number }) => void;
  setTimerMode: (mode: TimerMode) => void;
  setTimerLabel: (label: string) => void;
  setTimerMuted: (muted: boolean) => void;
  setCountdownDurationMs: (ms: number) => void;
  setPomodoroSettings: (settings: PomodoroSettings) => void;
  startOrPauseTimer: () => void;
  resetTimer: () => void;
  addTimerLap: () => void;
  logCurrentTimerSession: () => Promise<void>;
  requestNotificationPermission: () => Promise<NotificationPermission | 'unsupported'>;

  // Focus Mode
  focusSession: FocusSession;
  refreshFocusSession: () => Promise<void>;
  startManualFocus: (durationMinutes: number) => Promise<void>;
  stopFocusMode: () => Promise<void>;

  // Assessments
  activeAttempt: AssessmentAttempt | null;
  setActiveAttempt: React.Dispatch<React.SetStateAction<AssessmentAttempt | null>>;
  resultsAttempt: AssessmentAttempt | null;
  setResultsAttempt: React.Dispatch<React.SetStateAction<AssessmentAttempt | null>>;
  pendingSetupConfig: Partial<AssessmentConfig> | null;
  setPendingSetupConfig: React.Dispatch<React.SetStateAction<Partial<AssessmentConfig> | null>>;
  refreshActiveAttempt: () => Promise<void>;
}

const StudyToolsContext = createContext<StudyToolsContextValue | null>(null);

export const StudyToolsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeTool, setActiveTool] = useState<StudyToolId | null>(null);
  const [studyMaterial, setStudyMaterial] = useState<StudyMaterialContext | null>(null);
  const [timer, setTimer] = useState<TimerState>(loadStoredTimer);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [focusSession, setFocusSession] = useState<FocusSession>({
    active: false,
    reason: null,
    attemptId: null,
    startedAt: null,
    endsAt: null,
  });
  const [activeAttempt, setActiveAttempt] = useState<AssessmentAttempt | null>(null);
  const [resultsAttempt, setResultsAttempt] = useState<AssessmentAttempt | null>(null);
  const [pendingSetupConfig, setPendingSetupConfig] = useState<Partial<AssessmentConfig> | null>(null);
  const lastLoggedRef = useRef<string>('');

  // Persist timer state
  useEffect(() => {
    try {
      localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(timer));
    } catch {}
  }, [timer]);

  // Tick every 250ms while running or while focus mode has a countdown
  useEffect(() => {
    if (!timer.running && !focusSession.active) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [timer.running, focusSession.active]);

  // Handle countdown / pomodoro completion & auto-phase switch
  useEffect(() => {
    if (!timer.running || timer.mode === 'stopwatch') return;
    const remaining = computeTimerRemainingMs(timer, nowMs);
    if (remaining > 0) return;

    if (timer.mode === 'countdown') {
      if (!timer.completedNotifiedForCycle) {
        if (!timer.muted) playAlertBeep();
        showBrowserNotification('Countdown Finished', timer.label ? `${timer.label} completed.` : 'Your study countdown has finished.');
        const durationSec = Math.round(timer.countdownTargetMs / 1000);
        const logKey = `cd-${timer.startedAtMs}`;
        if (durationSec >= 5 && lastLoggedRef.current !== logKey) {
          lastLoggedRef.current = logKey;
          api.studyTools.logSession({
            label: timer.label || 'Countdown Session',
            mode: 'countdown',
            durationSeconds: durationSec,
          }).catch(() => {});
        }
        setTimer((prev) => ({
          ...prev,
          running: false,
          startedAtMs: null,
          accumulatedMs: prev.countdownTargetMs,
          completedNotifiedForCycle: true,
        }));
      }
    } else if (timer.mode === 'pomodoro') {
      const completedPhase = timer.pomodoroPhase;
      const phaseDurationSec = Math.round(getPomodoroPhaseDurationMs(completedPhase, timer.pomodoro) / 1000);
      const logKey = `pomo-${timer.startedAtMs}`;
      if (completedPhase === 'focus' && phaseDurationSec >= 5 && lastLoggedRef.current !== logKey) {
        lastLoggedRef.current = logKey;
        api.studyTools.logSession({
          label: timer.label || `Pomodoro Focus (Round ${timer.pomodoroRound})`,
          mode: 'pomodoro',
          durationSeconds: phaseDurationSec,
        }).catch(() => {});
      }
      if (!timer.muted) playAlertBeep();
      const next = getNextPomodoroPhase(completedPhase, timer.pomodoroRound, timer.pomodoro.roundsBeforeLongBreak);
      const phaseName =
        next.phase === 'focus' ? 'Focus' : next.phase === 'short_break' ? 'Short Break' : 'Long Break';
      showBrowserNotification('Pomodoro Phase Complete', `Switching to ${phaseName}.`);
      setTimer((prev) => ({
        ...prev,
        pomodoroPhase: next.phase,
        pomodoroRound: next.round,
        startedAtMs: Date.now(),
        accumulatedMs: 0,
        completedNotifiedForCycle: false,
      }));
    }
  }, [timer, nowMs]);

  const refreshFocusSession = useCallback(async () => {
    try {
      const session = await api.studyTools.getFocus();
      setFocusSession(session);
    } catch {}
  }, []);

  const refreshActiveAttempt = useCallback(async () => {
    try {
      const attempt = await api.studyTools.getActiveAttempt();
      setActiveAttempt(attempt);
    } catch {}
  }, []);

  useEffect(() => {
    void refreshFocusSession();
    void refreshActiveAttempt();
  }, [refreshFocusSession, refreshActiveAttempt]);

  // Auto-expire manual focus mode on client when endsAt passes
  useEffect(() => {
    if (!focusSession.active || !focusSession.endsAt) return;
    if (nowMs >= Date.parse(focusSession.endsAt)) {
      void refreshFocusSession();
    }
  }, [focusSession, nowMs, refreshFocusSession]);

  const openTool = useCallback((tool: StudyToolId | null) => {
    if (tool === 'timer') {
      setTimer((prev) => ({ ...prev, visible: true, minimized: false }));
      return;
    }
    setActiveTool(tool);
  }, []);

  const setTimerVisible = useCallback((visible: boolean) => {
    setTimer((prev) => ({ ...prev, visible }));
  }, []);

  const setTimerMinimized = useCallback((minimized: boolean) => {
    setTimer((prev) => ({ ...prev, minimized }));
  }, []);

  const setTimerPosition = useCallback((position: { x: number; y: number }) => {
    setTimer((prev) => ({ ...prev, position }));
  }, []);

  const setTimerMode = useCallback((mode: TimerMode) => {
    setTimer((prev) => ({
      ...prev,
      mode,
      running: false,
      startedAtMs: null,
      accumulatedMs: 0,
      completedNotifiedForCycle: false,
    }));
  }, []);

  const setTimerLabel = useCallback((label: string) => {
    setTimer((prev) => ({ ...prev, label }));
  }, []);

  const setTimerMuted = useCallback((muted: boolean) => {
    setTimer((prev) => ({ ...prev, muted }));
  }, []);

  const setCountdownDurationMs = useCallback((ms: number) => {
    const safeMs = Math.max(1000, ms);
    setTimer((prev) => ({
      ...prev,
      countdownTargetMs: safeMs,
      running: false,
      startedAtMs: null,
      accumulatedMs: 0,
      completedNotifiedForCycle: false,
    }));
  }, []);

  const setPomodoroSettings = useCallback((pomodoro: PomodoroSettings) => {
    setTimer((prev) => ({
      ...prev,
      pomodoro,
      running: false,
      startedAtMs: null,
      accumulatedMs: 0,
      pomodoroPhase: 'focus',
      pomodoroRound: 1,
      completedNotifiedForCycle: false,
    }));
  }, []);

  const startOrPauseTimer = useCallback(() => {
    const now = Date.now();
    setNowMs(now);
    setTimer((prev) => {
      if (prev.running) {
        return {
          ...prev,
          running: false,
          accumulatedMs: computeTimerElapsedMs(prev, now),
          startedAtMs: null,
        };
      }
      // If countdown already finished, restart from 0
      const resetCompleted =
        prev.mode === 'countdown' && prev.accumulatedMs >= prev.countdownTargetMs
          ? 0
          : prev.accumulatedMs;
      return {
        ...prev,
        running: true,
        accumulatedMs: resetCompleted,
        startedAtMs: now,
        completedNotifiedForCycle: false,
      };
    });
  }, []);

  const resetTimer = useCallback(() => {
    setTimer((prev) => ({
      ...prev,
      running: false,
      startedAtMs: null,
      accumulatedMs: 0,
      laps: [],
      pomodoroPhase: 'focus',
      pomodoroRound: 1,
      completedNotifiedForCycle: false,
    }));
  }, []);

  const addTimerLap = useCallback(() => {
    const now = Date.now();
    setTimer((prev) => {
      const elapsedMs = computeTimerElapsedMs(prev, now);
      const lastElapsed = prev.laps[0]?.elapsedMs || 0;
      const lap = {
        id: `lap-${now}`,
        lapNumber: prev.laps.length + 1,
        elapsedMs,
        splitMs: Math.max(0, elapsedMs - lastElapsed),
      };
      return { ...prev, laps: [lap, ...prev.laps] };
    });
  }, []);

  const logCurrentTimerSession = useCallback(async () => {
    const elapsedMs = computeTimerElapsedMs(timer, Date.now());
    const durationSeconds = Math.max(1, Math.round(elapsedMs / 1000));
    await api.studyTools.logSession({
      label: timer.label || `${timer.mode} session`,
      mode: timer.mode,
      durationSeconds,
    });
  }, [timer]);

  const requestNotificationPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.requestPermission();
  }, []);

  const startManualFocus = useCallback(async (durationMinutes: number) => {
    const session = await api.studyTools.startFocus(durationMinutes, 'manual');
    setFocusSession(session);
  }, []);

  const stopFocusMode = useCallback(async () => {
    const session = await api.studyTools.stopFocus();
    setFocusSession(session);
  }, []);

  return (
    <StudyToolsContext.Provider
      value={{
        activeTool,
        openTool,
        studyMaterial,
        setStudyMaterial,
        timer,
        nowMs,
        setTimerVisible,
        setTimerMinimized,
        setTimerPosition,
        setTimerMode,
        setTimerLabel,
        setTimerMuted,
        setCountdownDurationMs,
        setPomodoroSettings,
        startOrPauseTimer,
        resetTimer,
        addTimerLap,
        logCurrentTimerSession,
        requestNotificationPermission,
        focusSession,
        refreshFocusSession,
        startManualFocus,
        stopFocusMode,
        activeAttempt,
        setActiveAttempt,
        resultsAttempt,
        setResultsAttempt,
        pendingSetupConfig,
        setPendingSetupConfig,
        refreshActiveAttempt,
      }}
    >
      {children}
    </StudyToolsContext.Provider>
  );
};

export function useStudyTools(): StudyToolsContextValue {
  const ctx = useContext(StudyToolsContext);
  if (!ctx) throw new Error('useStudyTools must be used inside StudyToolsProvider');
  return ctx;
}
