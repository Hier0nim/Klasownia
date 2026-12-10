import type { Clock } from "../../app/workspace-schema.ts";

/** Return a fresh stopped clock. @param seconds Configured duration. */
export function clock(seconds: number): Clock {
  return { seconds, left: seconds, ends: 0 };
}
/** Calculate the seconds remaining. @param timer Saved clock. @param now Current time in milliseconds. */
export function secondsLeft(timer: Clock, now = Date.now()) {
  return timer.ends ? Math.max(0, Math.ceil((timer.ends - now) / 1000)) : timer.left;
}
/** Pause or start a clock. @param timer Saved clock. @param now Current time in milliseconds. */
export function toggleClock(timer: Clock, now = Date.now()) {
  if (timer.ends) {
    timer.left = secondsLeft(timer, now);
    timer.ends = 0;
  } else if (timer.left) {
    timer.ends = now + timer.left * 1000;
  }
}

/** Format a number of seconds as a classroom MM:SS reading. */
export function formatTime(seconds: number) {
  return (
    String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0")
  );
}
