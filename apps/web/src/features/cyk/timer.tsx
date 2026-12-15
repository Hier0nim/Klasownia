import { For, createMemo, createSignal, onCleanup } from "solid-js";
import { Button, FormMessage } from "../../ui/controls.tsx";
import { Panel, Field } from "../../ui/patterns.tsx";
import { phaseSeconds, timerFeedback } from "./timing.ts";
import { secondsLeft, formatTime } from "./clock.ts";
import type { createTimerCommands } from "./commands.ts";
import "./timer.css";

type TimerState = import("../../app/workspace-schema.ts").Timer;

/** Minute and second inputs for one phase. @param props Phase key, legend, value and minute limit. */
function Duration(props: {
  phase: TimerState["phase"];
  label: string;
  timer: TimerState;
  max: number;
}) {
  const phase = props.phase;
  return (
    <fieldset class="timer-duration">
      <legend>{props.label}</legend>
      <div class="field-pair">
        <Field id={phase} label="Min">
          <input
            class="kl-field"
            id={phase}
            data-testid={`timer-${phase}-minutes`}
            name={phase}
            type="number"
            value={props.timer[phase]}
            min="0"
            max={props.max}
            required
            inputmode="numeric"
          />
        </Field>
        <Field id={phase + "Seconds"} label="Sek">
          <input
            class="kl-field"
            id={phase + "Seconds"}
            data-testid={`timer-${phase}-seconds`}
            name={phase + "Seconds"}
            type="number"
            value={props.timer[`${phase}Seconds`]}
            min="0"
            max="59"
            required
            inputmode="numeric"
          />
        </Field>
      </div>
    </fieldset>
  );
}

/** Leave the settings form mounted when the clock advances to the next phase. */
export function Timer(props: {
  timer: TimerState;
  now: () => number;
  commands: ReturnType<typeof createTimerCommands>;
}) {
  const timer = props.timer;
  let form!: HTMLFormElement;
  let trigger!: HTMLButtonElement;
  const [pending, setPending] = createSignal<ReturnType<typeof props.commands.draft>>();
  const invalid = () => pending()?.invalid || Boolean(pending()?.emptyPhase);

  /** Preview only valid edits. The stage always shows the actual clock. */
  function previewTime() {
    const draft = props.commands.draft(form);
    setPending(draft.changed ? draft : undefined);
  }

  function previewLabel() {
    const draft = pending();
    if (!draft) return "Ustaw czas";
    if (invalid()) return "Popraw ustawienia";
    if (draft.work === phaseSeconds(timer, "work")) return "Zmieniono ustawienia";
    return (
      <span>
        Ustawiono <span data-testid="timer-pending">{formatTime(draft.work)}</span>
      </span>
    );
  }

  const settingsListeners = new AbortController();
  onCleanup(() => settingsListeners.abort());

  /** Change presentation without replacing or blurring an edited field. */
  function bindSettings(element: HTMLElement) {
    const phone = matchMedia("(max-width: 699px)");
    function sync() {
      const active = document.activeElement;
      const editing = active instanceof HTMLElement && element.contains(active);
      if (phone.matches) {
        element.popover = "auto";
        if (editing) element.showPopover();
      } else {
        element.removeAttribute("popover");
        if (active === trigger || (editing && !form.contains(active))) {
          form.querySelector<HTMLButtonElement>('.timer-modes [aria-pressed="true"]')?.focus();
          return;
        }
      }
      if (editing) active.focus();
    }
    // A sheet opened by resize has no native popover invoker to refocus.
    element.addEventListener(
      "beforetoggle",
      (event) => {
        if (
          event.newState === "closed" &&
          phone.matches &&
          element.contains(document.activeElement)
        )
          trigger.focus();
      },
      { signal: settingsListeners.signal },
    );
    sync();
    phone.addEventListener("change", sync, { signal: settingsListeners.signal });
  }

  const interval = () => timer.mode === "interval";
  const reading = createMemo(() => secondsLeft(timer.clock, props.now()));
  return (
    <div class="columns running-layout timer-layout">
      <aside ref={bindSettings} id="timer-settings" class="stack setup" aria-label="Ustaw czas">
        <button
          type="button"
          class="timer-close dialog-dismiss kl-focus"
          data-testid="timer-settings-close"
          aria-label="Zamknij ustawienia"
          popovertarget="timer-settings"
          popovertargetaction="hide"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M6 18 18 6" />
          </svg>
        </button>
        <Panel title="Ustaw czas">
          <form
            id="timer-form"
            data-testid="timer-settings"
            ref={form}
            onInput={previewTime}
            onSubmit={(event) => {
              event.preventDefault();
              props.commands.apply(event.currentTarget);
            }}
          >
            <div class="timer-modes" role="group" aria-label="Tryb minutnika">
              <Button
                data-testid="timer-mode-single"
                aria-disabled={props.commands.settingsBlocked() ? "true" : undefined}
                aria-pressed={!interval() ? "true" : "false"}
                onClick={() => props.commands.mode(form, "single")}
              >
                Odliczanie
              </Button>
              <Button
                data-testid="timer-mode-interval"
                aria-disabled={props.commands.settingsBlocked() ? "true" : undefined}
                aria-pressed={interval() ? "true" : "false"}
                onClick={() => props.commands.mode(form, "interval")}
              >
                Interwały
              </Button>
            </div>
            <Duration
              timer={timer}
              phase="work"
              label={interval() ? "Praca" : "Czas odliczania"}
              max={120}
            />
            {interval() ? (
              <>
                <Duration timer={timer} phase="rest" label="Przerwa" max={60} />
                <Field id="rounds" label="Liczba rund">
                  <input
                    class="kl-field"
                    id="rounds"
                    data-testid="timer-rounds"
                    name="rounds"
                    type="number"
                    min="1"
                    max="30"
                    value={timer.rounds}
                    required
                  />
                </Field>
              </>
            ) : (
              <div class="kl-actions timer-presets">
                <For each={[30, 60, 180, 300, 600]}>
                  {(seconds) => (
                    <Button
                      data-testid={`timer-preset-${seconds}`}
                      aria-disabled={props.commands.settingsBlocked() ? "true" : undefined}
                      onClick={() => props.commands.preset(form, seconds)}
                      aria-pressed={phaseSeconds(timer, "work") === seconds ? "true" : "false"}
                    >
                      {seconds < 60 ? seconds + " s" : seconds / 60 + " min"}
                    </Button>
                  )}
                </For>
              </div>
            )}
            <p
              class="kl-error"
              id="timer-settings-error"
              data-testid="timer-settings-error"
              role="alert"
              hidden
            />
            <FormMessage id="timer-save-message" message={props.commands.settingsMessage()} />
            <Button
              type="submit"
              variant="primary"
              data-testid="timer-apply"
              aria-disabled={props.commands.settingsBlocked() ? "true" : undefined}
              aria-describedby={props.commands.settingsMessage() ? "timer-save-message" : undefined}
            >
              Zastosuj
            </Button>
          </form>
        </Panel>
      </aside>
      <div class="stack workspace-result">
        {invalid() && (
          <p role="alert" class="kl-error timer-board-error" data-testid="timer-board-error">
            Wyjdź z tablicy i popraw ustawienia czasu.
          </p>
        )}
        {props.commands.settingsMessage() && (
          <p role="status" class="kl-error timer-stage-error" data-testid="timer-stage-error">
            {props.commands.settingsMessage()}
          </p>
        )}
        <section
          class="instrument kl-activity cyk-stage"
          data-testid="timer-stage"
          style={{ "--kl-activity-color": "var(--kl-paint-sage)" }}
          data-feedback={timerFeedback(timer, reading())}
        >
          <strong data-testid={`timer-phase-${timer.phase}`}>
            {interval()
              ? (timer.phase === "rest" ? "Przerwa" : "Praca") +
                " · Runda " +
                timer.round +
                " z " +
                timer.rounds
              : "Minutnik"}
          </strong>
          <button
            type="button"
            ref={trigger}
            class="edit-clock kl-button board-hide"
            data-testid="timer-settings-open"
            popovertarget="timer-settings"
          >
            {previewLabel()}
          </button>
          <div class="big" role="timer" data-testid="timer-reading">
            {formatTime(reading())}
          </div>
          <div class="track" aria-hidden="true">
            <div style={{ width: Math.min(100, (100 * reading()) / timer.clock.seconds) + "%" }} />
          </div>
          <div class="kl-actions stage-actions">
            {timer.finished ? (
              <strong class="cyk-finished" data-testid="timer-finished" role="status">
                Czas minął
              </strong>
            ) : (
              <>
                <Button
                  variant="primary"
                  aria-disabled={
                    !timer.clock.ends && props.commands.settingsBlocked() ? "true" : undefined
                  }
                  data-testid={
                    timer.clock.ends
                      ? "timer-pause"
                      : timer.clock.left === timer.clock.seconds
                        ? "timer-start"
                        : "timer-resume"
                  }
                  onClick={() => props.commands.toggle(form)}
                >
                  {timer.clock.ends
                    ? "Wstrzymaj"
                    : timer.clock.left === timer.clock.seconds
                      ? "Start"
                      : "Wznów"}
                </Button>
                <Button
                  data-testid="timer-add-ten-seconds"
                  onClick={() => props.commands.extend(10)}
                  aria-label="+10 s, dodaj 10 sekund"
                >
                  +10 s
                </Button>
                <Button
                  data-testid="timer-add-minute"
                  onClick={() => props.commands.extend(60)}
                  aria-label="+1 min, dodaj minutę"
                >
                  +1 min
                </Button>
              </>
            )}
            <Button
              variant="text"
              data-testid="timer-reset"
              aria-disabled={props.commands.settingsBlocked() ? "true" : undefined}
              onClick={() => props.commands.reset(form)}
            >
              Od początku
            </Button>
            <Button
              variant="text"
              data-testid="timer-sound"
              onClick={props.commands.toggleSound}
              aria-pressed={timer.sound === false ? "true" : "false"}
            >
              {timer.sound === false ? "Włącz dźwięk" : "Wycisz"}
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
