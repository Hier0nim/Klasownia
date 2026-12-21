import type { TimerPhase, TimerRecord, TimerSettings } from "../../storage/types.ts";

export const MAX_TIMER_MS = Number.MAX_SAFE_INTEGER;

export function addTimerMs(baseMs: number, deltaMs: number): number {
  if (
    !Number.isSafeInteger(baseMs) ||
    !Number.isSafeInteger(deltaMs) ||
    baseMs < 0 ||
    deltaMs < 0 ||
    baseMs > MAX_TIMER_MS - deltaMs
  ) {
    throw new RangeError("Termin zegara przekracza bezpieczny zakres czasu.");
  }
  return baseMs + deltaMs;
}

export interface TimerAdvance {
  readonly timer: TimerRecord;
  readonly transitions: number;
  readonly sound: boolean;
}

export interface RunningTimer extends Extract<TimerRecord, { readonly status: "running" }> {}

export function phaseDurationMs(settings: TimerSettings, phase: TimerPhase): number {
  return phase === "work" ? settings.workMs : settings.restMs;
}

export function nextPhase(
  settings: TimerSettings,
  phase: TimerPhase,
  round: number,
): { readonly phase: TimerPhase; readonly round: number } | null {
  if (settings.mode === "single") {
    return null;
  }
  if (phase === "work") {
    if (round >= settings.count) {
      return null;
    }
    if (settings.restMs > 0) {
      return { phase: "rest", round };
    }
    return { phase: "work", round: round + 1 };
  }
  return { phase: "work", round: round + 1 };
}

export function createRunningTimer(settings: TimerSettings, nowMs: number): RunningTimer {
  return {
    status: "running",
    settings,
    phase: "work",
    round: 1,
    deadlineMs: addTimerMs(nowMs, settings.workMs),
  };
}

/**
 * Advances running phases whose UTC deadlines have passed. Deadlines stay anchored to
 * the original schedule, so suspended tabs skip missed phases deterministically.
 * A sound event is produced only for one live transition, never for catch-up.
 */
export function advanceTimer(timer: TimerRecord, nowMs: number, live = true): TimerAdvance {
  if (timer.status !== "running") {
    return { timer, transitions: 0, sound: false };
  }
  let current: TimerRecord = timer;
  let transitions = 0;
  while (current.status === "running" && current.deadlineMs <= nowMs) {
    const next = nextPhase(current.settings, current.phase, current.round);
    if (!next) {
      current = { status: "finished", settings: current.settings };
      transitions += 1;
      break;
    }
    current = {
      status: "running",
      settings: current.settings,
      phase: next.phase,
      round: next.round,
      deadlineMs: addTimerMs(current.deadlineMs, phaseDurationMs(current.settings, next.phase)),
    };
    transitions += 1;
  }
  return {
    timer: current,
    transitions,
    sound: live && transitions === 1 && current.settings.sound,
  };
}

export function pauseTimer(timer: TimerRecord, nowMs: number): TimerRecord {
  if (timer.status !== "running") {
    return timer;
  }
  const advanced = advanceTimer(timer, nowMs, false).timer;
  if (advanced.status !== "running") {
    return advanced;
  }
  return {
    status: "paused",
    settings: advanced.settings,
    phase: advanced.phase,
    round: advanced.round,
    remainingMs: advanced.deadlineMs - nowMs,
  };
}

export function resumeTimer(timer: TimerRecord, nowMs: number): TimerRecord {
  if (timer.status !== "paused") {
    return timer;
  }
  return {
    status: "running",
    settings: timer.settings,
    phase: timer.phase,
    round: timer.round,
    deadlineMs: addTimerMs(nowMs, timer.remainingMs),
  };
}

export function extendTimer(timer: TimerRecord, deltaMs: number): TimerRecord {
  if (timer.status === "running") {
    return { ...timer, deadlineMs: addTimerMs(timer.deadlineMs, deltaMs) };
  }
  if (timer.status === "paused") {
    return { ...timer, remainingMs: addTimerMs(timer.remainingMs, deltaMs) };
  }
  return timer;
}

export function restartTimer(timer: TimerRecord, nowMs: number): TimerRecord {
  return createRunningTimer(timer.settings, nowMs);
}

export function stopTimer(timer: TimerRecord): TimerRecord {
  return { status: "stopped", settings: timer.settings };
}

export function withSound(timer: TimerRecord, sound: boolean): TimerRecord {
  return {
    ...timer,
    settings: { ...timer.settings, sound },
  };
}

export function remainingMs(timer: TimerRecord, nowMs: number): number {
  switch (timer.status) {
    case "running":
      return Math.max(0, timer.deadlineMs - nowMs);
    case "paused":
      return timer.remainingMs;
    case "stopped":
      return timer.settings.workMs;
    case "finished":
      return 0;
  }
}
