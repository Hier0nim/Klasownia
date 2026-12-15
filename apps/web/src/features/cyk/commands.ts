import type { Timer } from "../../app/workspace-schema.ts";
import type { ConfirmAction } from "../../ui/controls.tsx";
import { requireElement } from "../../ui/dom.ts";
import { enableTimerAudio, playTimerCue } from "./audio.ts";
import { secondsLeft, toggleClock } from "./clock.ts";
import { pauseTimer, phaseSeconds, resetTimer, updateTimer } from "./timing.ts";

/** Connect the timer's controls to its saved state. @param timer Saved timer. @param ui Save, confirm and update the clock display. */
export function createTimerCommands(
  timer: Timer,
  ui: {
    commit: () => void;
    confirm: ConfirmAction;
    setNow: (time: number) => void;
    saveSettings: (
      form: HTMLFormElement,
      apply: (timer: Timer) => void,
      restore: () => void,
    ) => void;
    savingSettings: () => boolean;
    settingsBlocked: () => boolean;
    settingsMessage: () => string;
  },
) {
  let reportedSecond: number | undefined;

  /** Restore saved settings in the form without replacing its controls. @param form Timer form. */
  function restoreFields(form: HTMLFormElement) {
    for (const key of ["work", "workSeconds", "rest", "restSeconds", "rounds"] as const) {
      const input = form.elements.namedItem(key);
      if (input instanceof HTMLInputElement && input.value !== String(timer[key]))
        input.value = String(timer[key]);
    }
    requireElement<HTMLSelectElement>("#timer-mode", form).value = timer.mode;
    requireElement("#timer-settings-error", form).hidden = true;
  }

  /** Ask before replacing a running or partly elapsed countdown.
   * @param form Timer form. @param apply Settings edit. @param start Start after reset. @param reset Explicit reset.
   */
  function change(
    form: HTMLFormElement,
    apply: (timer: Timer) => void,
    start = false,
    reset = false,
  ) {
    if (ui.settingsBlocked()) return;
    const run = (target: Timer) => {
      apply(target);
      resetTimer(target);
      if (start) toggleClock(target.clock);
    };
    const restore = () => restoreFields(form);
    if (timer.clock.ends || (timer.clock.left > 0 && timer.clock.left < timer.clock.seconds)) {
      if (start) {
        ui.confirm(
          "Uruchomić od początku?",
          "Nowe ustawienia zastąpią bieżące odliczanie.",
          "Uruchom od początku",
          (draft) => run(draft.timer),
          restore,
        );
      } else {
        ui.confirm(
          reset ? "Ustawić czas od początku?" : "Zastosować ustawienia?",
          "Bieżące odliczanie zostanie zastąpione.",
          reset ? "Od początku" : "Zastosuj",
          (draft) => run(draft.timer),
          restore,
        );
      }
    } else {
      ui.saveSettings(form, run, restore);
    }
  }

  /** Read pending form settings before applying or starting. @param form Timer form. @param start Start the countdown. */
  function apply(form: HTMLFormElement, start = false) {
    if (ui.settingsBlocked()) return;
    if (!form.reportValidity()) return;
    const values = new FormData(form);
    const interval = timer.mode === "interval";
    const keys = interval
      ? ["work", "workSeconds", "rest", "restSeconds", "rounds"]
      : ["work", "workSeconds"];
    const settings = Object.fromEntries(keys.map((key) => [key, Number(values.get(key))]));
    const candidate = { ...timer, ...settings };
    const error = requireElement("#timer-settings-error", form);
    error.hidden =
      phaseSeconds(candidate, "work") > 0 && (!interval || phaseSeconds(candidate, "rest") > 0);
    if (!error.hidden) {
      error.textContent = "Każdy czas musi mieć co najmniej 1 sekundę.";
      return;
    }
    if (keys.some((key) => settings[key] !== timer[key])) {
      change(
        form,
        (target) => {
          Object.assign(target, settings);
        },
        start,
      );
    } else if (start) {
      toggleClock(timer.clock);
      ui.commit();
    }
  }

  return {
    apply,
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
      ui.commit();
    },
    /** Extend the current phase. @param seconds Seconds to add. */
    extend(seconds: number) {
      if (ui.savingSettings()) return;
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
        // Let the workspace recheck saves deferred while the draft was open.
        requireElement("#work", form).dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      change(form, (target) => {
        target.work = Math.floor(seconds / 60);
        target.workSeconds = seconds % 60;
      });
    },
    /** Switch modes after saving. @param form Timer form. @param select Mode selector. */
    mode(form: HTMLFormElement, select: HTMLSelectElement) {
      const mode = select.value;
      select.value = timer.mode;
      if (mode === "interval" || mode === "single")
        change(form, (target) => {
          target.mode = mode;
        });
    },
    /** Restore the countdown or interval sequence. @param form Timer form. */
    reset(form: HTMLFormElement) {
      change(form, () => {}, false, true);
    },
    /** Toggle timer audio. */
    toggleSound() {
      if (ui.savingSettings()) return;
      timer.sound = timer.sound === false;
      if (timer.sound) enableTimerAudio();
      ui.commit();
    },
  };
}
