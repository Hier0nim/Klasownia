import type { Timer } from "./workspace-schema.ts";
import type { TimerPhase, TimerRecord, TimerSettings } from "../storage/types.ts";
import { advanceTimer } from "../features/cyk/domain.ts";
import { phaseSeconds } from "../features/cyk/timing.ts";

const MS_PER_SECOND = 1000;

function secondsToMs(seconds: number): number {
  if (
    !Number.isSafeInteger(seconds) ||
    seconds < 0 ||
    seconds > Math.floor(Number.MAX_SAFE_INTEGER / MS_PER_SECOND)
  ) {
    throw new RangeError("Czas minutnika przekracza bezpieczny zakres.");
  }
  return seconds * MS_PER_SECOND;
}

/** Split a stored duration into the minute and second inputs used by the timer form. */
function durationFields(ms: number): readonly [minutes: number, seconds: number] {
  const totalSeconds = Math.ceil(ms / MS_PER_SECOND);
  return [Math.floor(totalSeconds / 60), totalSeconds % 60];
}

/** Keep the hidden interval defaults while single mode is selected. */
function settingsFromTimer(timer: Timer): TimerSettings {
  return {
    mode: timer.mode,
    workMs: secondsToMs(phaseSeconds(timer, "work")),
    restMs: secondsToMs(phaseSeconds(timer, "rest")),
    count: timer.rounds,
    sound: timer.sound !== false,
  };
}

/** Convert the mounted timer state to the durable timer record. */
export function encodeTimer(timer: Timer): TimerRecord {
  const settings = settingsFromTimer(timer);
  if (timer.finished) {
    return { status: "finished", settings };
  }
  const interval = timer.mode === "interval";
  const phase: TimerPhase = interval ? timer.phase : "work";
  const round = interval ? timer.round : 1;
  if (timer.clock.ends > 0) {
    return {
      status: "running",
      settings,
      phase,
      round,
      deadlineMs: timer.clock.ends,
    };
  }
  const remainingMs = secondsToMs(timer.clock.left);
  if (remainingMs === 0) {
    return { status: "finished", settings };
  }
  const configuredWorkSeconds = phaseSeconds(timer, "work");
  if (
    phase === "work" &&
    round === 1 &&
    timer.clock.left === configuredWorkSeconds &&
    timer.clock.seconds === configuredWorkSeconds
  ) {
    return { status: "stopped", settings };
  }
  return { status: "paused", settings, phase, round, remainingMs };
}

/** Convert a stored timer record to the mounted timer state, catching up expired phases. */
export function decodeTimer(value: TimerRecord, now = Date.now()): Timer {
  const settled = value.status === "running" ? advanceTimer(value, now, false).timer : value;
  const settings = settled.settings;
  const [work, workSeconds] = durationFields(settings.workMs);
  const [rest, restSeconds] = durationFields(settings.restMs);
  const workTotalSeconds = work * 60 + workSeconds;
  const restTotalSeconds = rest * 60 + restSeconds;
  const base = {
    mode: settings.mode,
    work,
    workSeconds,
    rest,
    restSeconds,
    rounds: settings.count,
    sound: settings.sound,
  };
  const interval = settings.mode === "interval";
  if (settled.status === "stopped") {
    return {
      ...base,
      round: 1,
      phase: "work",
      clock: { seconds: workTotalSeconds, left: workTotalSeconds, ends: 0 },
      finished: false,
    };
  }
  if (settled.status === "finished") {
    return {
      ...base,
      round: interval ? settings.count : 1,
      phase: "work",
      clock: { seconds: workTotalSeconds, left: 0, ends: 0 },
      finished: true,
    };
  }
  const phase: TimerPhase = interval ? settled.phase : "work";
  const round = interval ? settled.round : 1;
  const phaseTotalSeconds = phase === "work" ? workTotalSeconds : restTotalSeconds;
  if (settled.status === "running") {
    const remainingSeconds = Math.max(1, Math.ceil((settled.deadlineMs - now) / MS_PER_SECOND));
    return {
      ...base,
      round,
      phase,
      clock: {
        seconds: Math.max(phaseTotalSeconds, remainingSeconds),
        left: phaseTotalSeconds,
        ends: settled.deadlineMs,
      },
      finished: false,
    };
  }
  const remainingSeconds = Math.max(1, Math.ceil(settled.remainingMs / MS_PER_SECOND));
  return {
    ...base,
    round,
    phase,
    clock: {
      seconds: Math.max(phaseTotalSeconds, remainingSeconds),
      left: remainingSeconds,
      ends: 0,
    },
    finished: false,
  };
}
