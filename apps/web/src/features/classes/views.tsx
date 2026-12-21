import { For, createMemo, createSignal } from "solid-js";
import { Button, Options } from "../../ui/controls.tsx";
import { Panel, Field } from "../../ui/patterns.tsx";
import { tools } from "../../app/tools.ts";
import type { Roster as LessonRoster, SavedClass } from "../../app/workspace-schema.ts";
import type { ActivityTool } from "../activities/model.ts";
import { Icon } from "../../ui/icon.tsx";
import { Illustration } from "../../ui/art.tsx";
import { selectClasses } from "./directory.ts";
import "./directory.css";
import "./roster.css";

const polishCount = new Intl.PluralRules("pl");

/** Inflect the pupil count. @param count Number of pupils on the list. */
export function personCount(count: number) {
  const form = polishCount.select(count);
  return `${count} ${form === "one" ? "osoba" : form === "few" ? "osoby" : "osób"}`;
}

/** Inflect the guest count. @param count Number of guests on the list. */
export function guestCount(count: number) {
  const form = polishCount.select(count);
  return `${count} ${form === "one" ? "gość" : "gości"}`;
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

/** Show editable classes and read-only archives. @param props Saved lists and their actions. */
export function Classes(props: { classes: SavedClass[]; actions: ClassActions }) {
  // Reset the filter only when a published class list replaces the previous one.
  const [query, setQuery] = createSignal(() => {
    props.classes;
    return "";
  });
  const directory = createMemo(() => selectClasses(props.classes, query()));
  let search!: HTMLInputElement;
  return (
    <div class="class-directory">
      {directory().searchable && (
        <label class="class-search">
          <Icon name="search" />
          <input
            ref={search}
            data-testid="class-search"
            type="search"
            class="kl-field"
            aria-label="Szukaj klasy lub ucznia"
            placeholder="Szukaj klasy lub ucznia"
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
      )}
      {!directory().active.length && !directory().archived.length && (
        <div class="class-empty" role="status">
          {props.classes.length ? (
            <>
              <strong>Nie znaleziono klasy</strong>
              <Button
                data-testid="class-search-clear"
                onClick={() => {
                  setQuery("");
                  search.focus();
                }}
              >
                Wyczyść wyszukiwanie
              </Button>
            </>
          ) : (
            <>
              <Illustration tool="klasy" />
              <p>Wpisz lub wklej listę uczniów. Użyjesz jej w Losiku, Składach i Gramy.</p>
              <Button data-testid="class-add-first" variant="primary" onClick={props.actions.add}>
                <Icon name="plus" />
                Dodaj pierwszą klasę
              </Button>
            </>
          )}
        </div>
      )}
      {!!directory().active.length && (
        <ul class="class-list" aria-label="Aktywne klasy">
          <For each={directory().active} keyed={(entry) => entry.id}>
            {(entry) => (
              <li class="class-row" data-testid="class-row">
                <button
                  type="button"
                  class="class-summary kl-focus"
                  data-testid="class-summary"
                  aria-label={
                    entry().name + " " + personCount(entry().students.length) + ", edytuj klasę"
                  }
                  onClick={() => props.actions.edit(entry().id)}
                >
                  <strong data-testid="class-name">
                    {entry().name}
                    <Icon name="edit" />
                  </strong>
                  <span>{personCount(entry().students.length)}</span>
                </button>
                <div class="class-tools">
                  <For each={["losik", "sklady", "gramy"] as const}>
                    {(tool) => (
                      <Button
                        data-testid={"class-launch-" + tool}
                        style={{ "--paint": "var(--kl-paint-" + tools[tool][2] + ")" }}
                        onClick={() => props.actions.launch(entry().id, tool)}
                        aria-label={"Otwórz " + tools[tool][0] + " dla klasy " + entry().name}
                      >
                        <Illustration tool={tool} />
                        {tools[tool][0]}
                      </Button>
                    )}
                  </For>
                </div>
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
              </li>
            )}
          </For>
        </ul>
      )}
      {!!directory().archived.length && (
        <section class="class-archive">
          <h2>Archiwum ({directory().archived.length})</h2>
          <ul class="class-list">
            <For each={directory().archived} keyed={(entry) => entry.id}>
              {(entry) => (
                <li class="class-row" data-testid="class-row">
                  <button
                    type="button"
                    class="class-summary kl-focus"
                    data-testid="class-details"
                    onClick={() => props.actions.inspect(entry().id)}
                  >
                    <strong data-testid="class-name">{entry().name}</strong>
                    <span>{personCount(entry().students.length)}</span>
                  </button>
                  <Button
                    onClick={() => props.actions.toggleArchive(entry().id)}
                    data-testid="class-restore"
                    aria-label={"Przywróć klasę " + entry().name}
                  >
                    Przywróć
                  </Button>
                  <Button
                    variant="text"
                    data-testid="class-delete"
                    aria-label={"Usuń klasę " + entry().name}
                    onClick={() => props.actions.remove(entry().id)}
                  >
                    Usuń
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </section>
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
  const selected = () => choices().find((entry) => entry.id === list.classId);
  const activeClass = () => selected() && !selected()?.scope;
  const fields = (
    <div class="roster-fields">
      <Field id={id} label="Lista">
        <span class="select-wrap">
          <select
            class="kl-field"
            data-testid="roster-class-select"
            id={id}
            data-change="roster"
            data-tool={props.tool}
          >
            <option value="" selected={!list.classId}>
              Wybierz listę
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
        {selected()?.scope === "quick" && (
          <Button variant="text" data-action="name-list" data-tool={props.tool}>
            Nazwij listę
          </Button>
        )}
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
