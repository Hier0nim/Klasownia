import { For, createMemo } from "solid-js";
import { Button, Options } from "../../ui/controls.tsx";
import { Panel, Field } from "../../ui/patterns.tsx";
import { tools } from "../../app/tools.ts";
import type { Roster as LessonRoster, SavedClass } from "../../app/workspace-schema.ts";
import type { ActivityTool } from "../activities/model.ts";
import "./roster.css";

const polishCount = new Intl.PluralRules("pl");

/** Inflect the pupil count. @param count Number of pupils on the list. */
function personCount(count: number) {
  const form = polishCount.select(count);
  return `${count} ${form === "one" ? "osoba" : form === "few" ? "osoby" : "osób"}`;
}

/** Class-list actions use stable IDs to address the saved roster. */
export interface ClassActions {
  add: () => void;
  edit: (id: string) => void;
  toggleArchive: (id: string) => void;
  inspect: (id: string) => void;
  remove: (id: string) => void;
  launch: (id: string, tool: ActivityTool) => void;
}

/** Show active and archived class lists separately. */
export function Classes(props: { classes: SavedClass[]; actions: ClassActions }) {
  const active = createMemo(() => props.classes.filter((entry) => !entry.archived));
  const archived = createMemo(() => props.classes.filter((entry) => entry.archived));
  return (
    <div class="stack">
      <Panel title="Zapisane klasy">
        <ul class="rows">
          <For each={active()} keyed={(entry) => entry.id}>
            {(entry) => (
              <li class="kl-row library-row" data-testid="class-row">
                <div class="row-summary">
                  <strong data-testid="class-name">{entry().name}</strong>
                  <p class="muted">{personCount(entry().students.length)}</p>
                </div>
                <div class="kl-actions">
                  <For each={["losik", "sklady", "gramy"] as const}>
                    {(tool) => (
                      <Button
                        data-testid={"class-launch-" + tool}
                        onClick={() => props.actions.launch(entry().id, tool)}
                        aria-label={"Otwórz " + tools[tool][0] + " dla klasy " + entry().name}
                      >
                        {tools[tool][0]}
                      </Button>
                    )}
                  </For>
                  <Options
                    id={"class-" + entry().id}
                    label={"Opcje klasy: " + entry().name}
                    actions={[
                      {
                        testId: "class-edit",
                        label: "Edytuj klasę",
                        onClick: () => props.actions.edit(entry().id),
                      },
                      {
                        testId: "class-archive",
                        label: "Archiwizuj klasę",
                        onClick: () => props.actions.toggleArchive(entry().id),
                      },
                    ]}
                  />
                </div>
              </li>
            )}
          </For>
        </ul>
        {!active().length && (
          <p class="muted">Dodaj klasę, aby korzystać z jej listy w różnych narzędziach.</p>
        )}
      </Panel>
      {!!archived().length && (
        <Panel title="Archiwum">
          <ul class="rows">
            <For each={archived()} keyed={(entry) => entry.id}>
              {(entry) => (
                <li class="kl-row" data-testid="class-row">
                  <button
                    type="button"
                    class="lesson-open"
                    data-testid="class-details"
                    onClick={() => props.actions.inspect(entry().id)}
                  >
                    <strong data-testid="class-name">{entry().name}</strong>
                    <span>{personCount(entry().students.length)}</span>
                  </button>
                  <div class="kl-actions">
                    <Button
                      onClick={() => props.actions.toggleArchive(entry().id)}
                      aria-label={"Przywróć klasę " + entry().name}
                      data-testid="class-restore"
                    >
                      Przywróć
                    </Button>
                    <Button
                      variant="text"
                      onClick={() => props.actions.remove(entry().id)}
                      data-testid="class-delete"
                    >
                      Usuń
                    </Button>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </Panel>
      )}
    </div>
  );
}

export interface RosterProps {
  tool: string;
  classes: SavedClass[];
  roster: LessonRoster;
  count: number;
  changed?: boolean;
}

/** Choose a roster source and manage attendance for the open lesson. */
export function Roster(props: RosterProps) {
  const id = "roster-" + props.tool;
  const list = props.roster;
  const choices = createMemo(() => props.classes.filter((entry) => !entry.archived));
  const activeClass = () => choices().some((entry) => entry.id === list.classId);
  const fields = (
    <div class="roster-fields">
      <Field id={id} label="Wybierz klasę">
        <span class="select-wrap">
          <select
            class="kl-field"
            data-testid="roster-class-select"
            id={id}
            data-change="roster"
            data-tool={props.tool}
          >
            <option value="" selected={!list.classId}>
              Wybierz klasę
            </option>
            <For each={choices()}>
              {(entry) => (
                <option
                  value={entry.id}
                  data-testid="roster-class-option"
                  selected={entry.id === list.classId}
                >
                  {entry.name}
                </option>
              )}
            </For>
          </select>
        </span>
      </Field>
      <div class="kl-actions">
        {!!list.students.length && (
          <Button
            variant="text"
            data-action="edit-roster"
            data-testid="roster-edit"
            data-tool={props.tool}
          >
            {activeClass() ? "Edytuj klasę" : "Edytuj listę"}
          </Button>
        )}
        <Button
          variant="text"
          data-action="paste"
          data-testid="roster-paste"
          data-tool={props.tool}
        >
          {list.students.length ? "Nowa lista" : "Wpisz lub wklej listę"}
        </Button>
        {!!list.students.length && !activeClass() && (
          <Button
            variant="text"
            data-action="save-roster-class"
            data-testid="roster-save-class"
            data-tool={props.tool}
          >
            Zapisz jako klasę
          </Button>
        )}
      </div>
    </div>
  );
  return (
    <>
      {!list.students.length ? (
        <Panel title="Uczestnicy">{fields}</Panel>
      ) : (
        <section class="panel roster-summary" data-testid="roster-chooser">
          <details id={"participants-" + props.tool}>
            <summary data-testid="roster-summary">
              <span class="roster-title">{list.label || "Uczestnicy"}</span>
              <span class="change-source">Zmień listę</span>
            </summary>
            {fields}
          </details>
          <div class="kl-actions">
            <span class="muted">
              Obecni: {props.count} z {list.students.length}
            </span>
            <Button
              variant="text"
              data-action="participants"
              data-testid="attendance-open"
              data-tool={props.tool}
            >
              Obecność
            </Button>
          </div>
          {props.changed && (
            <Button
              data-action="refresh-roster"
              data-testid="roster-refresh"
              data-tool={props.tool}
            >
              Odśwież listę klasy
            </Button>
          )}
        </section>
      )}
    </>
  );
}
