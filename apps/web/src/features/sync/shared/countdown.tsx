import { createSignal, onCleanup } from "solid-js";
import { Icon } from "../../../ui/icon.tsx";
import { clockText, secondsLeft } from "./deadlines.ts";

// In-memory only. A delivery limit applies to one normalized address across dialog visits.
export function deliveryKey(email: string) {
  return `email:${email.trim().toLowerCase()}`;
}
const [limits, setLimits] = createSignal<Record<string, number>>({});
export function rememberLimit(path: string, deadline: number) {
  setLimits((current) => ({ ...current, [path]: Math.max(current[path] ?? 0, deadline) }));
  if (path.startsWith("email:")) {
    window.setTimeout(
      () =>
        setLimits((current) => {
          if (current[path] !== deadline) return current;
          const next = { ...current };
          delete next[path];
          return next;
        }),
      Math.max(0, deadline - Date.now()),
    );
  }
}

/** One tick source for the open panel, including checks resumed after tab suspension. */
export function createClock() {
  const [now, setNow] = createSignal(Date.now());
  const tick = () => setNow(Date.now());
  const timer = window.setInterval(tick, 250);
  document.addEventListener("visibilitychange", tick);
  onCleanup(() => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", tick);
  });
  const remaining = (deadline: number) => secondsLeft(deadline, Math.max(now(), Date.now()));
  return { remaining, cooldown: (path: string) => remaining(limits()[path] ?? 0) };
}

/** Keep ticking text out of live regions. Announce only the actual expiry or refusal. */
export function Countdown(props: { seconds: number; label?: string; testId?: string }) {
  return (
    <span class="sync-time" role="timer" data-testid={props.testId ?? "sync-cooldown"}>
      <Icon name="clock" />
      {props.label ?? "Spróbuj ponownie za"} {clockText(props.seconds)}
    </span>
  );
}
