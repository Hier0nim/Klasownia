import type { TimerAction } from "../sync/replica/commands.ts";
import type { Timer } from "../../app/workspace-schema.ts";
import type { ConfirmAction } from "../../ui/controls.tsx";
import { requireElement } from "../../ui/dom.ts";
import { enableTimerAudio, playTimerCue } from "./audio.ts";
import { secondsLeft, toggleClock } from "./clock.ts";
import { atTimerStart, pauseTimer, phaseSeconds, resetTimer, updateTimer } from "./timing.ts";

/** Connect the timer's controls to its saved state. @param timer Saved timer. @param ui Save, confirm and update the clock display. */
export function createTimerCommands(
  timer: Timer,
  ui: {
    localOnly: () => boolean;
    commit: (action?: TimerAction) => void;
    confirm: (...args: [...Parameters<ConfirmAction>, action?: TimerAction]) => void;
    setNow: (time: number) => void;
    saveSettings: (
      form: HTMLFormElement,
      apply: (timer: Timer) => void,
      restore: () => void,
      action?: TimerAction,
    ) => void;
    savingSettings: () => boolean;
    settingsBlocked: () => boolean;
    settingsMessage: () => string;
  },
) {
  let reportedSecond: number | undefined;

  /** Read the mounted inputs for validation, preview and submission. @param form Timer form. */
  function draft(form: HTMLFormElement) {
    const values = new FormData(form);
    const interval = timer.mode === "interval";
    const keys = interval
      ? ["work", "workSeconds", "rest", "restSeconds", "rounds"]
      : ["work", "workSeconds"];
    const settings = Object.fromEntries(keys.map((key) => [key, Number(values.get(key))]));
    const candidate = { ...timer, ...settings };
    const work = phaseSeconds(candidate, "work");
    return {
      settings,
      changed: keys.some((key) => values.get(key) !== String(timer[key])),
      invalid: form.matches(":invalid"),
      emptyPhase: !work ? "work" : interval && !phaseSeconds(candidate, "rest") ? "rest" : null,
      work,
    };
  }

  /** Restore saved settings without replacing controls.
   * @param form Timer form. @param close Close the sheet unless a newer edit is pending.
   */
  function restoreFields(form: HTMLFormElement, close = false) {
    for (const key of ["work", "workSeconds", "rest", "restSeconds", "rounds"] as const) {
      const input = form.elements.namedItem(key);
      if (input instanceof HTMLInputElement && input.value !== String(timer[key]))
        input.value = String(timer[key]);
    }
    // The workspace reapplies edits made during the save after this callback.
    queueMicrotask(() => {
      if (!form.isConnected) return;
      form.dispatchEvent(new Event("input", { bubbles: true }));
      if (close && !draft(form).changed) closeSheet(form);
    });
    requireElement("#timer-settings-error", form).hidden = true;
  }

  /** Keep the same form mounted when returning to the clock. */
  function closeSheet(form: HTMLFormElement) {
    form.closest<HTMLElement>(":popover-open")?.hidePopover();
  }

  /** Reveal invalid fields before asking the browser to focus them. */
  function revealSettings(form: HTMLFormElement) {
    const sheet = form.closest<HTMLElement>("[popover]");
    if (sheet && !sheet.matches(":popover-open") && !form.closest(".board")) sheet.showPopover();
  }

  /** Ask before replacing a running or partly elapsed countdown.
   * @param form Timer form. @param apply Settings edit. @param action Source of the edit.
   */
  function change(
    form: HTMLFormElement,
    apply: (timer: Timer) => void,
    action: "apply" | "start" | "mode" | "reset" = "apply",
  ) {
    if (ui.settingsBlocked()) return;
    const run = (target: Timer) => {
      apply(target);
      resetTimer(target);
      if (action === "start") toggleClock(target.clock);
    };
    const restore = () => restoreFields(form, action === "apply");
    const intent: TimerAction | undefined =
      action === "start"
        ? undefined
        : { kind: "timer", command: action === "reset" ? "reset" : "settings" };
    if (timer.clock.ends || (timer.clock.left > 0 && timer.clock.left < timer.clock.seconds)) {
      closeSheet(form);
      if (action === "start") {
        ui.confirm(
          "Uruchomić od początku?",
          "Nowe ustawienia zastąpią bieżące odliczanie.",
          "Uruchom od początku",
          (draft) => run(draft.timer),
          restore,
          intent,
        );
      } else {
        ui.confirm(
          action === "reset" ? "Ustawić czas od początku?" : "Zastosować ustawienia?",
          "Bieżące odliczanie zostanie zastąpione.",
          action === "reset" ? "Od początku" : "Zastosuj",
          (draft) => run(draft.timer),
          restore,
          intent,
        );
      }
    } else {
      ui.saveSettings(form, run, restore, intent);
    }
  }

  /** Read pending form settings before applying or starting. @param form Timer form. @param start Start the countdown. */
  function apply(form: HTMLFormElement, start = false) {
    if (ui.settingsBlocked()) return;
    const { settings, emptyPhase, invalid } = draft(form);
    if (invalid) {
      revealSettings(form);
      if (!form.closest(".board")) form.reportValidity();
      return;
    }
    const error = requireElement("#timer-settings-error", form);
    error.hidden = !emptyPhase;
    if (emptyPhase) {
      revealSettings(form);
      requireElement("#" + emptyPhase, form).focus();
      error.textContent = "Każdy czas musi mieć co najmniej 1 sekundę.";
      return;
    }
    if (Object.keys(settings).some((key) => settings[key] !== timer[key])) {
      change(
        form,
        (target) => {
          Object.assign(target, settings);
        },
        start ? "start" : "apply",
      );
    } else if (start) {
      toggleClock(timer.clock);
      ui.commit({ kind: "timer", command: "start" });
    } else closeSheet(form);
  }

  return {
    apply,
    draft,
    settingsBlocked: ui.settingsBlocked,
    settingsMessage: ui.settingsMessage,
    /** Advance phases and play cues even when another route is open. @param time Current time in milliseconds. */
    tick(time: number) {
      const advanced = updateTimer(timer, time);
      const left = secondsLeft(timer.clock, time);
      if (timer.sound !== false) {
        if (advanced) playTimerCue(timer.finished ? "finished" : "phase");
        else if (timer.clock.ends && left >= 1 && left <= 3 && left !== reportedSecond)
          playTimerCue("tick");
      }
      reportedSecond = timer.clock.ends ? left : undefined;
      return advanced;
    },
    /** Start from the form, or pause without applying draft settings. @param form Timer form. */
    toggle(form: HTMLFormElement) {
      if (ui.savingSettings()) return;
      if (timer.sound !== false) enableTimerAudio();
      if (!timer.clock.ends) return apply(form, true);
      const time = Date.now();
      const advanced = pauseTimer(timer, time);
      if (advanced && timer.sound !== false) playTimerCue(timer.finished ? "finished" : "phase");
      reportedSecond = undefined;
      ui.setNow(time);
      ui.commit({ kind: "timer", command: "pause" });
    },
    /** Extend the current phase. @param seconds Seconds to add. */
    extend(seconds: number) {
      if (ui.savingSettings() || !ui.localOnly()) return;
      if (timer.clock.ends) timer.clock.ends += seconds * 1000;
      else timer.clock.left += seconds;
      timer.clock.seconds = Math.max(timer.clock.seconds, secondsLeft(timer.clock));
      ui.commit();
    },
    /** Set the work duration. @param form Timer form. @param seconds Preset duration. */
    preset(form: HTMLFormElement, seconds: number) {
      if (ui.settingsBlocked()) return;
      if (
        phaseSeconds(timer, "work") === seconds &&
        !timer.clock.ends &&
        timer.clock.seconds === seconds &&
        timer.clock.left === seconds
      ) {
        // Reselecting the saved duration replaces pending edits without a write.
        restoreFields(form);
        closeSheet(form);
        // Let the workspace recheck saves deferred while the draft was open.
        requireElement("#work", form).dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      change(form, (target) => {
        target.work = Math.floor(seconds / 60);
        target.workSeconds = seconds % 60;
      });
    },
    /** Switch modes after saving. @param form Timer form. @param mode Requested timer mode. */
    mode(form: HTMLFormElement, mode: Timer["mode"]) {
      if (mode === timer.mode) return;
      change(
        form,
        (target) => {
          target.mode = mode;
        },
        "mode",
      );
    },
    /** Restore the countdown or interval sequence. @param form Timer form. */
    reset(form: HTMLFormElement) {
      change(form, () => {}, "reset");
    },
    /** Toggle timer audio. */
    toggleSound() {
      if (ui.savingSettings()) return;
      if (!atTimerStart(timer) && !ui.localOnly()) return;
      timer.sound = timer.sound === false;
      if (timer.sound) enableTimerAudio();
      ui.commit({ kind: "timer", command: "settings" });
    },
  };
}
