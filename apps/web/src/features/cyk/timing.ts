import { clock, secondsLeft, toggleClock } from "./clock.ts";
import type { Timer } from "../../app/workspace-schema.ts";

/** Combine a phase's minute and second settings. */
export function phaseSeconds(timer: Timer, phase: Timer["phase"]) {
  return timer[phase] * 60 + timer[`${phase}Seconds`];
}

/** A settings write resets the clock. It cannot represent a sound-only edit mid-phase. */
export function atTimerStart(timer: Timer) {
  const { clock } = timer;
  return (
    !clock.ends &&
    clock.left === phaseSeconds(timer, "work") &&
    clock.seconds === clock.left &&
    !timer.finished &&
    timer.phase === "work" &&
    timer.round === 1
  );
}

/** Pick the timer display style. @param left Seconds remaining. */
export function timerFeedback(timer: Timer, left: number) {
  if (timer.finished) return "finished";
  if (timer.clock.ends && left > 0 && left <= 5) return "ending";
  return timer.phase === "rest" ? "rest" : "ready";
}

/** Base the next phase on the previous deadline, so a late tick does not extend the interval. */
function advanceTimer(timer: Timer) {
  if (timer.mode === "single" || (timer.round === timer.rounds && timer.phase === "work")) {
    timer.clock.left = 0;
    timer.clock.ends = 0;
    timer.finished = true;
    return;
  }
  const lastEnd = timer.clock.ends;
  if (timer.phase === "work") timer.phase = "rest";
  else {
    timer.round++;
    timer.phase = "work";
  }
  timer.clock = clock(phaseSeconds(timer, timer.phase));
  timer.clock.ends = lastEnd + timer.clock.seconds * 1000;
}

/** Reset the countdown or interval sequence. @param timer Current timer. */
export function resetTimer(timer: Timer) {
  timer.round = 1;
  timer.phase = "work";
  timer.finished = false;
  timer.clock = clock(phaseSeconds(timer, "work"));
}

/** Catch up expired phases. @param timer Current timer. @param now Current time in milliseconds. */
export function updateTimer(timer: Timer, now: number) {
  let changed = false;
  while (timer.clock.ends && !secondsLeft(timer.clock, now)) {
    advanceTimer(timer);
    changed = true;
  }
  return changed;
}

/** Settle expired phases before pausing. @param timer Current timer. @param now Current time in milliseconds. */
export function pauseTimer(timer: Timer, now: number) {
  const advanced = updateTimer(timer, now);
  if (timer.clock.ends) toggleClock(timer.clock, now);
  return advanced;
}
