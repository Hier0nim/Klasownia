import { For, Show, createEffect, createMemo, onCleanup } from "solid-js";
import { Button, Segmented, Stepper } from "../../ui/controls.tsx";
import { Illustration } from "../../ui/art.tsx";
import { Panel } from "../../ui/patterns.tsx";
import { Roster } from "../classes/views.tsx";
import { teamPaint } from "./team-colors.ts";
import { divisionPreview } from "./division-model.ts";
import { displayName, displayNames } from "../participants/names.ts";
import "./division.css";

/** Configure a team draw and present its results. */
export function Division(
  props: import("../classes/views.tsx").RosterProps & {
    students: import("../../app/workspace-schema.ts").Student[];
    groups: import("../../app/workspace-schema.ts").Division;
    returnToGame?: boolean;
    configure: (mode: "count" | "size", value?: number) => void;
  },
) {
  const groups = props.groups;
  const countMode = () => groups.mode === "count";
  const key = () => (countMode() ? "group-count" : "group-size");
  const ready = createMemo(() => groups.teams.length > 0 && props.count > 0);
  const preview = createMemo(() => divisionPreview(groups, props.students));
  const names = createMemo(() =>
    displayNames([...props.roster.students, ...props.groups.teams.flatMap((team) => team.members)]),
  );
  const changed = () => ready() && preview().count !== groups.teams.length;
  const drawLabel = () =>
    changed() ? "Losuj nowy podział" : ready() ? "Losuj ponownie" : "Losuj składy";
  const range = () => {
    const { min, max } = preview();
    return min === max ? String(min) : `${min}–${max}`;
  };
  const phone = matchMedia("(max-width: 699px)");
  let form!: HTMLFormElement;
  let settings!: HTMLDetailsElement;
  let summary!: HTMLElement;

  // Start compact for saved teams. A new draw must finish saving before it can hide the form.
  createEffect(ready, (drawn, previous) => {
    if (!drawn || previous === undefined) resize();
  });

  function revealResult() {
    if (!phone.matches || !ready() || !form.checkValidity() || !summary.getClientRects().length)
      return;
    if (settings.open) {
      settings.open = false;
      summary.focus({ preventScroll: true });
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  /** Leave a focused or invalid quantity visible across the layout breakpoint. */
  function resize() {
    settings.open =
      !phone.matches || !ready() || form.contains(document.activeElement) || !form.checkValidity();
  }
  phone.addEventListener("change", resize);
  onCleanup(() => phone.removeEventListener("change", resize));

  /** Replace the draft even when the preset equals the last saved value.
   * @param value Count or size for the next draw.
   */
  function selectPreset(value: number) {
    const quantity = form.elements.namedItem(key());
    if (quantity instanceof HTMLInputElement) quantity.valueAsNumber = value;
    props.configure(groups.mode, value);
  }

  return (
    <div class={"columns team-layout" + (ready() ? " running-layout" : "")}>
      <aside class="stack setup">
        <Roster {...props} />
        <details ref={settings} class="division-settings" open>
          <summary
            ref={summary}
            data-testid="division-settings"
            onClick={(event) => {
              if (settings.open && !form.reportValidity()) event.preventDefault();
            }}
          >
            Ustawienia podziału{changed() ? ` (${preview().count})` : ""}
          </summary>
          <Panel title="Podział">
            <form
              ref={(element) => {
                form = element;
                form.addEventListener("division-saved", revealResult);
              }}
              id="group-form"
              data-testid="division-form"
            >
              <Segmented
                name="group-mode"
                label="Sposób podziału"
                value={groups.mode}
                options={[
                  { value: "count", label: "Liczba drużyn" },
                  { value: "size", label: "Wielkość grupy" },
                ]}
                onChange={(mode) => props.configure(mode)}
              />
              <Show when={key()} keyed>
                {(field) => (
                  <Stepper
                    id={field}
                    testId="division-quantity"
                    label={countMode() ? "Drużyny" : "Osoby w grupie"}
                    min={1}
                    max={countMode() ? 40 : 60}
                    value={countMode() ? groups.count : groups.size}
                    change={field}
                  />
                )}
              </Show>
              <div
                class="split-presets"
                role="group"
                aria-label={countMode() ? "Liczba drużyn" : "Osoby w grupie"}
              >
                <For each={[2, 3, 4, 5]}>
                  {(value) => (
                    <Button
                      data-testid={
                        !countMode() && value === 2 ? "division-pairs" : "division-preset"
                      }
                      aria-pressed={groups[groups.mode] === value ? "true" : "false"}
                      onClick={() => selectPreset(value)}
                    >
                      <span data-testid="division-preset-value">
                        {!countMode() && value === 2 ? "Pary" : value}
                      </span>
                    </Button>
                  )}
                </For>
              </div>
              {!!preview().count && (
                <p class="muted" id="group-summary" role="status" data-testid="division-preview">
                  Grup: <span data-testid="division-preview-count">{preview().count}</span> · Osób w
                  grupie: <span data-testid="division-range">{range()}</span>
                  {preview().max - preview().min > 1 && (
                    <span class="pin-warning" data-testid="division-pin-imbalance">
                      Przypięte miejsca powodują nierówny podział. Możesz je odpiąć w edycji
                      składów.
                    </span>
                  )}
                </p>
              )}
              <Button
                type="submit"
                data-testid="teams-draw"
                variant={ready() && !changed() ? undefined : "primary"}
                disabled={!props.count}
              >
                {drawLabel()}
              </Button>
            </form>
          </Panel>
        </details>
      </aside>
      <div class="stack workspace-result">
        {ready() ? (
          <section class="instrument groups-result">
            {changed() && (
              <p class="muted board-hide current-division">
                Obecny podział:{" "}
                <span data-testid="division-current-count">{groups.teams.length}</span>{" "}
                {groups.teams.length === 1
                  ? "grupa"
                  : new Intl.PluralRules("pl").select(groups.teams.length) === "few"
                    ? "grupy"
                    : "grup"}
              </p>
            )}
            <div class="team-grid">
              <For each={groups.teams}>
                {(team, index) => (
                  <article
                    class="team-card"
                    data-testid="team-card"
                    style={{ "--team-paint": teamPaint(team.color ?? index()) }}
                  >
                    <h3>{team.name}</h3>
                    {team.members.length ? (
                      <ul>
                        <For each={team.members}>
                          {(person) => (
                            <li data-testid="team-member">{displayName(person, names())}</li>
                          )}
                        </For>
                      </ul>
                    ) : (
                      <p class="muted">Pusta drużyna</p>
                    )}
                  </article>
                )}
              </For>
            </div>
            <div class="kl-actions board-hide">
              <Button
                class="division-redraw"
                data-testid="division-redraw"
                type="submit"
                form="group-form"
              >
                {drawLabel()}
              </Button>
              <Button
                variant="primary"
                data-action="play-teams"
                data-testid="division-play"
                disabled={groups.teams.filter((team) => team.members.length).length < 2}
              >
                {props.returnToGame ? "Użyj tych drużyn" : "Zagraj tymi składami"}
              </Button>
              <Button data-action="edit-teams" data-testid="division-edit">
                Edytuj składy
              </Button>
            </div>
          </section>
        ) : (
          <section
            class="instrument kl-activity"
            style={{ "--kl-activity-color": "var(--kl-paint-sky)" }}
          >
            <Illustration tool="sklady" />
            <h2>{props.count ? `Grup: ${preview().count}` : "Podziel klasę na grupy"}</h2>
            <p>
              {props.count
                ? `Osób w grupie: ${range()}`
                : props.roster.students.length
                  ? "Zaznacz obecnych w sekcji Obecność."
                  : "Wybierz klasę albo wklej listę imion."}
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
