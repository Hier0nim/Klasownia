import { For, Show, createMemo } from "solid-js";
import { Button } from "../../ui/controls.tsx";
import { Field, Panel, ToolMark } from "../../ui/patterns.tsx";
import { Roster } from "../classes/views.tsx";
import { teamPaint } from "./team-colors.ts";
import { groupCount } from "./division-model.ts";
import "./division.css";

/** Configure a team draw and present its results. */
export function Division(
  props: import("../classes/views.tsx").RosterProps & {
    groups: import("../../app/workspace-schema.ts").Division;
    returnToGame?: boolean;
  },
) {
  const groups = props.groups;
  const countMode = () => groups.mode === "count";
  const key = () => (countMode() ? "group-count" : "group-size");
  const ready = () => groups.teams.length > 0;
  const count = createMemo(() => groupCount(groups, props.count));
  const size = createMemo(() => Math.floor(props.count / count()));
  return (
    <div class={"columns" + (ready() ? " running-layout" : "")}>
      <aside class="stack setup">
        <Roster {...props} />
        <Panel title="Podział">
          <form id="group-form">
            <Field id="group-mode" label="Podziel według">
              <span class="select-wrap">
                <select class="kl-field" id="group-mode" data-change="group-mode">
                  <option value="count" selected={countMode()}>
                    Liczby drużyn
                  </option>
                  <option value="size" selected={!countMode()}>
                    Wielkości grup
                  </option>
                </select>
              </span>
            </Field>
            <Show when={key()} keyed>
              {(field) => (
                <Field id={field} label={countMode() ? "Liczba drużyn" : "Osób w grupie"}>
                  <input
                    class="kl-field"
                    id={field}
                    name={field}
                    data-change={field}
                    data-testid="division-quantity"
                    type="number"
                    min="1"
                    max={countMode() ? 40 : 60}
                    value={countMode() ? groups.count : groups.size}
                    required
                  />
                </Field>
              )}
            </Show>
            {!!count() && (
              <p class="muted" id="group-summary" data-testid="division-preview">
                Grup: {count()} · Osób w grupie: {size()}
                {props.count % count() ? "–" + (size() + 1) : ""}
              </p>
            )}
            <Button
              type="submit"
              data-testid="teams-draw"
              variant={ready() ? undefined : "primary"}
              disabled={!props.count}
            >
              {ready() ? "Losuj ponownie" : "Losuj składy"}
            </Button>
          </form>
        </Panel>
      </aside>
      <div class="stack workspace-result">
        {ready() && props.count ? (
          <section class="instrument groups-result">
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
                          {(person) => <li data-testid="team-member">{person.name}</li>}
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
            <ToolMark tool="sklady" class="stage-mark" />
            <h2>Podziel klasę na grupy</h2>
            <p>
              {props.count
                ? "Ustaw podział i wybierz „Losuj składy”."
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
