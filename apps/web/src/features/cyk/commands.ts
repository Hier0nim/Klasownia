import { createSignal } from "solid-js";
import type { Timer } from "../../app/workspace-schema.ts";
import type { ConfirmAction } from "../../ui/controls.tsx";
import { requireElement } from "../../ui/dom.ts";
import { enableTimerAudio, playTimerCue } from "./audio.ts";
import { secondsLeft, toggleClock } from "./clock.ts";
import { pauseTimer, phaseSeconds, resetTimer, updateTimer } from "./timing.ts";

/** Connect the timer controls to the current countdown. */
export function createTimerCommands(
  timer: Timer,
  ui: {
    commit: () => void;
    confirm: ConfirmAction;
    setNow: (time: number) => void;
    applySettings: (apply: (timer: Timer) => void) => Promise<string>;
  },
) {
  let reportedSecond: number | undefined;
  const [pending, setPending] = createSignal<ReturnType<typeof draft>>();
  const [conflict, setConflict] = createSignal(false);
  const [message, setMessage] = createSignal("");
  let saving = false;

  function clearDraft() {
    setPending(undefined);
    setConflict(false);
    setMessage("");
  }

  /** Read the mounted inputs for validation, preview and submission. @param form Timer form. */
  function draft(form: HTMLFormElement) {
    const values = new FormData(form);
    const interval = values.has("rounds");
    const keys = interval
      ? ["work", "workSeconds", "rest", "restSeconds", "rounds"]
      : ["work", "workSeconds"];
    const settings = Object.fromEntries(keys.map((key) => [key, Number(values.get(key))]));
    const candidate = { ...timer, ...settings };
    const work = phaseSeconds(candidate, "work");
    return {
      values,
      interval,
      settings,
      changed: keys.some((key) => values.get(key) !== String(timer[key])),
      invalid: form.matches(":invalid"),
      emptyPhase: !work ? "work" : interval && !phaseSeconds(candidate, "rest") ? "rest" : null,
      work,
    };
  }

  function edit(form: HTMLFormElement) {
    const next = draft(form);
    if (!next.changed && !saving && !conflict()) clearDraft();
    else {
      setMessage("");
      setPending(next);
    }
  }

  /** Restore saved settings without replacing controls.
   * @param form Timer form. @param close Close the sheet unless a newer edit is pending.
   */
  function restoreFields(form: HTMLFormElement, close = false) {
    clearDraft();
    if (close) closeSheet(form);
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
    if (saving) return;
    const run = (target: Timer) => {
      apply(target);
      resetTimer(target);
      if (action === "start") toggleClock(target.clock);
    };
    const submitted = pending();
    const restore = () => {
      if (!form.isConnected) return;
      const current = pending();
      if (current === submitted) restoreFields(form, action === "apply");
      // Revalidate newer input against the controls mounted for the saved mode.
      else if (current) edit(form);
    };
    if (timer.clock.ends || (timer.clock.left > 0 && timer.clock.left < timer.clock.seconds)) {
      closeSheet(form);
      if (action === "start") {
        ui.confirm(
          "Uruchomić od początku?",
          "Nowe ustawienia zastąpią bieżące odliczanie.",
          "Uruchom od początku",
          (draft) => run(draft.timer),
          restore,
        );
      } else {
        ui.confirm(
          action === "reset" ? "Ustawić czas od początku?" : "Zastosować ustawienia?",
          "Bieżące odliczanie zostanie zastąpione.",
          action === "reset" ? "Od początku" : "Zastosuj",
          (draft) => run(draft.timer),
          restore,
        );
      }
    } else {
      saving = true;
      void ui.applySettings(run).then((error) => {
        saving = false;
        if (!form.isConnected) return;
        if (error) {
          setMessage(error);
          revealSettings(form);
        } else restore();
      });
    }
  }

  /** Read pending form settings before applying or starting. @param form Timer form. @param start Start the countdown. */
  function apply(form: HTMLFormElement, start = false) {
    if (saving) return;
    if (conflict()) return revealSettings(form);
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
      ui.commit();
    } else closeSheet(form);
  }

  return {
    apply,
    pending,
    conflict,
    message,
    clearDraft,
    restoreFields,
    edit,
    // Only a storage publication supersedes an edit. Local pauses and phase changes do not.
    receivedTimer() {
      if (pending()) setConflict(true);
    },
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
      if (saving) return;
      if (timer.clock.ends) timer.clock.ends += seconds * 1000;
      else timer.clock.left += seconds;
      timer.clock.seconds = Math.max(timer.clock.seconds, secondsLeft(timer.clock));
      ui.commit();
    },
    /** Set the work duration. @param form Timer form. @param seconds Preset duration. */
    preset(form: HTMLFormElement, seconds: number) {
      if (saving) return;
      if (
        phaseSeconds(timer, "work") === seconds &&
        !timer.clock.ends &&
        timer.clock.seconds === seconds &&
        timer.clock.left === seconds
      ) {
        // Reselecting the saved duration replaces pending edits without a write.
        restoreFields(form);
        closeSheet(form);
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
      if (saving) return;
      timer.sound = timer.sound === false;
      if (timer.sound) enableTimerAudio();
      ui.commit();
    },
  };
}
