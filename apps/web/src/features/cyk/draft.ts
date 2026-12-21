import type { TimerMode, TimerSettings } from "../../storage/types.ts";

export const MINUTE_MS = 60_000;
export const MAX_TIMER_MINUTES = 1440;
export const MAX_INTERVAL_COUNT = 1000;

export interface TimerDraft {
  readonly mode: TimerMode;
  readonly workMinutes: string;
  readonly restMinutes: string;
  readonly count: string;
  readonly sound: boolean;
}

export type TimerDraftField = "workMinutes" | "restMinutes" | "count";

export type DraftResult =
  | { readonly ok: true; readonly settings: TimerSettings }
  | { readonly ok: false; readonly errors: Partial<Record<TimerDraftField, string>> };

export function minutesText(ms: number): string {
  return String(ms / MINUTE_MS);
}

export function draftFromSettings(settings: TimerSettings): TimerDraft {
  return {
    mode: settings.mode,
    workMinutes: minutesText(settings.workMs),
    restMinutes: minutesText(settings.restMs),
    count: String(settings.count),
    sound: settings.sound,
  };
}

function parseMinutes(
  text: string,
  min: number,
  label: string,
): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly error: string } {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: `${label} musi być liczbą całkowitą.` };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min || value > MAX_TIMER_MINUTES) {
    return {
      ok: false,
      error: `${label} musi mieścić się między ${min} a ${MAX_TIMER_MINUTES} minut.`,
    };
  }
  return { ok: true, value };
}

export function parseDraft(draft: TimerDraft): DraftResult {
  const errors: Partial<Record<TimerDraftField, string>> = {};
  const work = parseMinutes(draft.workMinutes, 1, "Czas pracy");
  if (!work.ok) {
    errors.workMinutes = work.error;
  }
  let restMs = 0;
  let count = 1;
  if (draft.mode === "interval") {
    const restText = draft.restMinutes.trim() === "" ? "0" : draft.restMinutes;
    const rest = parseMinutes(restText, 0, "Przerwa");
    if (!rest.ok) {
      errors.restMinutes = rest.error;
    } else {
      restMs = rest.value * MINUTE_MS;
    }
    const countText = draft.count.trim();
    if (!/^\d+$/.test(countText)) {
      errors.count = "Liczba rund musi być liczbą całkowitą.";
    } else {
      const parsedCount = Number(countText);
      if (
        !Number.isSafeInteger(parsedCount) ||
        parsedCount < 1 ||
        parsedCount > MAX_INTERVAL_COUNT
      ) {
        errors.count = `Liczba rund musi mieścić się między 1 a ${MAX_INTERVAL_COUNT}.`;
      } else {
        count = parsedCount;
      }
    }
  }
  if (!work.ok || Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    settings: {
      mode: draft.mode,
      workMs: work.value * MINUTE_MS,
      restMs,
      count,
      sound: draft.sound,
    },
  };
}
