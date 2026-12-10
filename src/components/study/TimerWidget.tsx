import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  Clock,
  Flag,
  Minimize2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Timer as TimerIcon,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import {
  computeTimerElapsedMs,
  computeTimerRemainingMs,
  formatDurationMs,
} from '../../utils/studyGrading';
import type { TimerMode } from '../../types/studyTools';

export const TimerWidget: React.FC = () => {
  const {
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
  } = useStudyTools();

  const widgetRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [customHrs, setCustomHrs] = useState(0);
  const [customMin, setCustomMin] = useState(25);
  const [customSec, setCustomSec] = useState(0);
  const [showPomoConfig, setShowPomoConfig] = useState(false);
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );
  const [loggedToast, setLoggedToast] = useState(false);

  useEffect(() => {
    if (!loggedToast) return;
    const t = window.setTimeout(() => setLoggedToast(false), 2000);
    return () => window.clearTimeout(t);
  }, [loggedToast]);

  if (!timer.visible) return null;

  const displayMs =
    timer.mode === 'stopwatch'
      ? computeTimerElapsedMs(timer, nowMs)
      : computeTimerRemainingMs(timer, nowMs);

  const onHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: timer.position.x,
      origY: timer.position.y,
    };
  };

  const onHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const maxX = Math.max(16, window.innerWidth - 320);
    const maxY = Math.max(16, window.innerHeight - 120);
    setTimerPosition({
      x: Math.max(8, Math.min(maxX, dragRef.current.origX + dx)),
      y: Math.max(8, Math.min(maxY, dragRef.current.origY + dy)),
    });
  };

  const onHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      startOrPauseTimer();
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      resetTimer();
    }
  };

  const applyCustomCountdown = () => {
    const totalMs = (Math.max(0, customHrs) * 3600 + Math.max(0, customMin) * 60 + Math.max(0, customSec)) * 1000;
    if (totalMs > 0) setCountdownDurationMs(totalMs);
  };

  const phaseLabel =
    timer.pomodoroPhase === 'focus'
      ? `Focus · Round ${timer.pomodoroRound}/${timer.pomodoro.roundsBeforeLongBreak}`
      : timer.pomodoroPhase === 'short_break'
        ? 'Short Break'
        : 'Long Break';

  return (
    <div
      ref={widgetRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      role="region"
      aria-label="Study Timer Widget"
      style={{
        left: `${timer.position.x}px`,
        top: `${timer.position.y}px`,
        background: 'var(--bg)',
        color: 'var(--text)',
        borderColor: 'var(--line-strong)',
      }}
      className="fixed z-50 w-[300px] sm:w-[320px] rounded-[14px] border shadow-2xl outline-none focus-visible:ring-2 focus-visible:ring-ember-500"
    >
      {/* Draggable Header */}
      <div
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
        style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
        className="flex items-center justify-between gap-2 px-3 py-2 border-b rounded-t-[14px] cursor-grab active:cursor-grabbing select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <TimerIcon size={14} className="text-ember-500 shrink-0" />
          <span className="text-xs font-semibold truncate">
            {timer.minimized ? `${formatDurationMs(displayMs)} · ${timer.mode}` : 'Timer Suite'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTimerMuted(!timer.muted)}
            title={timer.muted ? 'Unmute alert sound' : 'Mute alert sound'}
            aria-label={timer.muted ? 'Unmute alert sound' : 'Mute alert sound'}
            className="p-1 rounded-[6px] hover:bg-white/10 text-[var(--text-2)]"
          >
            {timer.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          </button>
          <button
            type="button"
            onClick={async () => {
              const perm = await requestNotificationPermission();
              setNotifPerm(perm);
            }}
            title={`Notifications: ${notifPerm}`}
            aria-label="Toggle browser notifications"
            className="p-1 rounded-[6px] hover:bg-white/10 text-[var(--text-2)]"
          >
            {notifPerm === 'granted' ? <Bell size={13} className="text-acid-400" /> : <BellOff size={13} />}
          </button>
          <button
            type="button"
            onClick={() => setTimerMinimized(!timer.minimized)}
            aria-label={timer.minimized ? 'Expand timer' : 'Minimize timer'}
            className="p-1 rounded-[6px] hover:bg-white/10 text-[var(--text-2)]"
          >
            {timer.minimized ? <Maximize2 size={13} /> : <Minimize2 size={13} />}
          </button>
          <button
            type="button"
            onClick={() => setTimerVisible(false)}
            aria-label="Close timer widget"
            className="p-1 rounded-[6px] hover:bg-white/10 text-[var(--text-2)]"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {!timer.minimized && (
        <div className="p-3 space-y-3">
          {/* Mode Switcher */}
          <div
            style={{ background: 'var(--surface-1)', borderColor: 'var(--line)' }}
            className="grid grid-cols-3 gap-1 p-1 rounded-[6px] border"
          >
            {(['pomodoro', 'countdown', 'stopwatch'] as TimerMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setTimerMode(m)}
                className={`px-2 py-1 text-[11px] font-medium rounded-[4px] capitalize transition ${
                  timer.mode === m
                    ? 'bg-ember-500 text-white'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          {/* Display */}
          <div className="text-center py-1">
            {timer.mode === 'pomodoro' && (
              <div className="text-[11px] uppercase tracking-wider text-ember-400 font-semibold mb-0.5">
                {phaseLabel}
              </div>
            )}
            <div className="font-mono text-3xl font-bold tracking-tight tabular-nums">
              {formatDurationMs(displayMs)}
            </div>
            <div className="text-[10px] text-[var(--text-3)] mt-0.5">
              Space: Start/Pause · R: Reset
            </div>
          </div>

          {/* Controls */}
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={startOrPauseTimer}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] bg-ember-500 hover:bg-ember-600 text-white text-xs font-semibold"
            >
              {timer.running ? <Pause size={13} /> : <Play size={13} />}
              {timer.running ? 'Pause' : computeTimerElapsedMs(timer, nowMs) > 0 ? 'Resume' : 'Start'}
            </button>
            <button
              type="button"
              onClick={resetTimer}
              style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border text-xs hover:bg-white/10"
              aria-label="Reset timer"
            >
              <RotateCcw size={13} />
              Reset
            </button>
            {timer.mode === 'stopwatch' && (
              <button
                type="button"
                onClick={addTimerLap}
                disabled={!timer.running}
                style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border text-xs hover:bg-white/10 disabled:opacity-40"
              >
                <Flag size={13} />
                Lap
              </button>
            )}
          </div>

          {/* Countdown presets & custom H/M/S */}
          {timer.mode === 'countdown' && !timer.running && (
            <div className="space-y-2 pt-1 border-t" style={{ borderColor: 'var(--line)' }}>
              <div className="flex flex-wrap gap-1 justify-center">
                {[5, 10, 25, 30, 60].map((min) => (
                  <button
                    key={min}
                    type="button"
                    onClick={() => {
                      setCustomHrs(0);
                      setCustomMin(min);
                      setCustomSec(0);
                      setCountdownDurationMs(min * 60_000);
                    }}
                    style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                    className="px-2 py-0.5 text-[11px] rounded-[4px] border hover:border-ember-500"
                  >
                    {min}m
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-center gap-1 text-xs">
                <input
                  type="number"
                  min={0}
                  max={23}
                  aria-label="Hours"
                  value={customHrs}
                  onChange={(e) => setCustomHrs(Math.max(0, Number(e.target.value)))}
                  style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                  className="w-12 px-1.5 py-1 rounded-[4px] border text-center font-mono"
                />
                <span>:</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  aria-label="Minutes"
                  value={customMin}
                  onChange={(e) => setCustomMin(Math.max(0, Math.min(59, Number(e.target.value))))}
                  style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                  className="w-12 px-1.5 py-1 rounded-[4px] border text-center font-mono"
                />
                <span>:</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  aria-label="Seconds"
                  value={customSec}
                  onChange={(e) => setCustomSec(Math.max(0, Math.min(59, Number(e.target.value))))}
                  style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                  className="w-12 px-1.5 py-1 rounded-[4px] border text-center font-mono"
                />
                <button
                  type="button"
                  onClick={applyCustomCountdown}
                  className="px-2 py-1 rounded-[4px] bg-ember-500/20 text-ember-400 text-[11px] font-medium"
                >
                  Set
                </button>
              </div>
            </div>
          )}

          {/* Pomodoro settings */}
          {timer.mode === 'pomodoro' && (
            <div className="pt-1 border-t" style={{ borderColor: 'var(--line)' }}>
              <button
                type="button"
                onClick={() => setShowPomoConfig((s) => !s)}
                className="text-[11px] text-[var(--text-2)] hover:text-[var(--text)] underline"
              >
                {showPomoConfig ? 'Hide Pomodoro settings' : 'Configure Pomodoro intervals'}
              </button>
              {showPomoConfig && (
                <div className="grid grid-cols-2 gap-2 mt-2 text-[11px]">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[var(--text-3)]">Focus (min)</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={timer.pomodoro.focusMinutes}
                      onChange={(e) =>
                        setPomodoroSettings({ ...timer.pomodoro, focusMinutes: Math.max(1, Number(e.target.value)) })
                      }
                      style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                      className="px-2 py-1 rounded-[4px] border font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[var(--text-3)]">Short Break</span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={timer.pomodoro.shortBreakMinutes}
                      onChange={(e) =>
                        setPomodoroSettings({ ...timer.pomodoro, shortBreakMinutes: Math.max(1, Number(e.target.value)) })
                      }
                      style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                      className="px-2 py-1 rounded-[4px] border font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[var(--text-3)]">Long Break</span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={timer.pomodoro.longBreakMinutes}
                      onChange={(e) =>
                        setPomodoroSettings({ ...timer.pomodoro, longBreakMinutes: Math.max(1, Number(e.target.value)) })
                      }
                      style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                      className="px-2 py-1 rounded-[4px] border font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[var(--text-3)]">Rounds</span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={timer.pomodoro.roundsBeforeLongBreak}
                      onChange={(e) =>
                        setPomodoroSettings({ ...timer.pomodoro, roundsBeforeLongBreak: Math.max(1, Number(e.target.value)) })
                      }
                      style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                      className="px-2 py-1 rounded-[4px] border font-mono"
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Stopwatch laps */}
          {timer.mode === 'stopwatch' && timer.laps.length > 0 && (
            <div
              style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
              className="max-h-24 overflow-y-auto rounded-[6px] border p-1.5 space-y-1 text-[11px] font-mono"
            >
              {timer.laps.map((lap) => (
                <div key={lap.id} className="flex justify-between">
                  <span className="text-[var(--text-3)]">Lap {lap.lapNumber}</span>
                  <span>+{formatDurationMs(lap.splitMs)}</span>
                  <span className="font-semibold">{formatDurationMs(lap.elapsedMs)}</span>
                </div>
              ))}
            </div>
          )}

          {/* Session label & Log */}
          <div className="flex items-center gap-1.5 pt-1 border-t" style={{ borderColor: 'var(--line)' }}>
            <input
              type="text"
              value={timer.label}
              onChange={(e) => setTimerLabel(e.target.value)}
              placeholder="Session label (e.g. Ch. 3)"
              aria-label="Study session label"
              style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
              className="flex-1 min-w-0 px-2 py-1 rounded-[6px] border text-xs"
            />
            <button
              type="button"
              onClick={async () => {
                await logCurrentTimerSession();
                setLoggedToast(true);
              }}
              title="Log elapsed time to Study Stats"
              style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
              className="flex items-center gap-1 px-2 py-1 rounded-[6px] border text-[11px] font-medium hover:border-ember-500"
            >
              {loggedToast ? <Check size={12} className="text-acid-400" /> : <Clock size={12} />}
              {loggedToast ? 'Saved' : 'Log'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
