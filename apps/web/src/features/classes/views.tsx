import { For, createMemo } from "solid-js";
import { Button, Options } from "../../ui/controls.tsx";
import { Panel, Field } from "../../ui/patterns.tsx";
import { tools } from "../../app/tools.ts";
import type { Roster as LessonRoster, SavedClass } from "../../app/workspace-schema.ts";
import type { ActivityTool } from "../activities/model.ts";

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
      <Panel
        title="Zapisane klasy"
        action={
          <Button id="add-class" variant="primary" onClick={props.actions.add}>
            Dodaj klasę
          </Button>
        }
      >
        <ul class="rows">
          <For each={active()} keyed={(entry) => entry.id}>
            {(entry) => (
              <li class="kl-row library-row">
                <div class="row-summary">
                  <strong>{entry().name}</strong>
                  <p class="muted">{personCount(entry().students.length)}</p>
                </div>
                <div class="kl-actions">
                  <For each={["losik", "sklady", "gramy"] as const}>
                    {(tool) => (
                      <Button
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
                      { label: "Edytuj klasę", onClick: () => props.actions.edit(entry().id) },
                      {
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
                <li class="kl-row">
                  <button
                    type="button"
                    class="lesson-open"
                    onClick={() => props.actions.inspect(entry().id)}
                  >
                    <strong>{entry().name}</strong>
                    <span>{personCount(entry().students.length)}</span>
                  </button>
                  <div class="kl-actions">
                    <Button
                      onClick={() => props.actions.toggleArchive(entry().id)}
                      aria-label={"Przywróć klasę " + entry().name}
                    >
                      Przywróć
                    </Button>
                    <Button variant="text" onClick={() => props.actions.remove(entry().id)}>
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
  const fields = (
    <div class="roster-fields">
      <Field id={id} label="Wybierz klasę">
        <span class="select-wrap">
          <select class="kl-field" id={id} data-change="roster" data-tool={props.tool}>
            <option value="" selected={!list.classId}>
              Wybierz klasę
            </option>
            <For each={choices()}>
              {(entry) => (
                <option value={entry.id} selected={entry.id === list.classId}>
                  {entry.name}
                </option>
              )}
            </For>
          </select>
        </span>
      </Field>
      <div class="kl-actions">
        <Button variant="text" data-action="paste" data-tool={props.tool}>
          Wklej listę
        </Button>
        {!!list.students.length && !choices().some((entry) => entry.id === list.classId) && (
          <Button variant="text" data-action="save-roster-class" data-tool={props.tool}>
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
        <section class="panel roster-summary">
          <details id={"participants-" + props.tool}>
            <summary>{list.label || "Uczestnicy"}</summary>
            {fields}
          </details>
          <div class="kl-actions">
            <span class="muted">
              Obecni: {props.count} z {list.students.length}
            </span>
            <Button variant="text" data-action="participants" data-tool={props.tool}>
              Obecność
            </Button>
          </div>
          {props.changed && (
            <Button data-action="refresh-roster" data-tool={props.tool}>
              Odśwież listę klasy
            </Button>
          )}
        </section>
      )}
    </>
  );
}
