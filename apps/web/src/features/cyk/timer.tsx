import { For, createMemo } from "solid-js";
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
  const interval = () => timer.mode === "interval";
  const reading = createMemo(() => secondsLeft(timer.clock, props.now()));
  return (
    <div class="columns running-layout">
      <aside class="stack setup">
        <Panel title="Ustaw czas">
          <form
            id="timer-form"
            data-testid="timer-settings"
            ref={form}
            onSubmit={(event) => {
              event.preventDefault();
              props.commands.apply(event.currentTarget);
            }}
          >
            <Field id="timer-mode" label="Tryb">
              <span class="select-wrap">
                <select
                  class="kl-field"
                  id="timer-mode"
                  data-testid="timer-mode"
                  onChange={(event) => props.commands.mode(form, event.currentTarget)}
                >
                  <option value="single" selected={!interval()}>
                    Odliczanie
                  </option>
                  <option value="interval" selected={interval()}>
                    Interwały
                  </option>
                </select>
              </span>
            </Field>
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
                      onClick={() => props.commands.preset(form, seconds)}
                      aria-pressed={phaseSeconds(timer, "work") === seconds ? "true" : "false"}
                    >
                      {seconds < 60 ? seconds + " s" : seconds / 60 + " min"}
                    </Button>
                  )}
                </For>
              </div>
            )}
            <p class="kl-error" id="timer-settings-error" role="alert" hidden />
            <FormMessage id="timer-save-message" message={props.commands.settingsMessage()} />
            <Button
              type="submit"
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
                  aria-label="Dodaj 10 sekund"
                >
                  +10 s
                </Button>
                <Button onClick={() => props.commands.extend(60)} aria-label="Dodaj minutę">
                  +1 min
                </Button>
              </>
            )}
            <Button
              variant="text"
              data-testid="timer-reset"
              onClick={() => props.commands.reset(form)}
            >
              Od początku
            </Button>
            <Button
              variant="text"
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
