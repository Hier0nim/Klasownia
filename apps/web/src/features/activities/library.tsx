import { For, Show, createSignal, flush } from "solid-js";
import { render, type JSX } from "@solidjs/web";
import { trackDraft } from "../../ui/dismiss.ts";
import { Button, DialogFrame, FormMessage, Options } from "../../ui/controls.tsx";
import {
  activityLabels,
  activityName,
  activityProgress,
  activitySection,
  type Activity,
  type ActivityTool,
} from "./model.ts";
import type { SavedClass } from "../../app/workspace-schema.ts";
import { ActivityDetails } from "./details.tsx";
import "./library.css";

/** Browse one tool's saved lessons. Props supply the tool, records and persistence callbacks. */
interface LibraryProps {
  tool: ActivityTool;
  classFilter?: string;
  classes: SavedClass[];
  records: () => Activity[];
  current: () => string;
  live: () => boolean;
  canCopy: () => boolean;
  close: () => void;
  /** Null while saving, an error on failure, otherwise empty. */
  creationStatus: () => string | null;
  resetCreation: () => void;
  create: (classId?: string) => void;
  copy: () => void;
  open: (record: Activity) => void;
  rename: (
    form: HTMLFormElement,
    key: string,
    name: string,
    saved: () => void,
    reload: () => void,
  ) => void;
  renameActions: (cancel: () => void) => JSX.Element;
  resetRename: () => void;
  archive: (record: Activity) => void;
  remove: (record: Activity) => void;
  restore: (record: Activity) => void;
}

/** Class IDs are opaque, including literal "*". Only the select uses sentinel values. */
function classOption(id?: string) {
  return id === undefined ? "*" : id === "" ? "" : "class:" + id;
}

function ActivityLibrary(props: LibraryProps) {
  const labels = activityLabels[props.tool];
  const [records, setRecords] = createSignal(props.records());
  const [editing, setEditing] = createSignal<string | null>(null);
  const [section, setSection] = createSignal("current");
  const [query, setQuery] = createSignal("");
  const [classId, setClassId] = createSignal(props.classFilter);
  const [detail, setDetail] = createSignal<Activity | null>(null);
  const [deleting, setDeleting] = createSignal(false);
  const classes = new Map(props.classes.map((entry) => [entry.id, entry.name]));
  for (const record of records()) {
    if (record.roster?.classId && !classes.has(record.roster.classId))
      classes.set(record.roster.classId, record.roster.label);
  }
  const visible = () =>
    records().filter(
      (record) =>
        activitySection(props.tool, record) === section() &&
        activityName(props.tool, record)
          .toLocaleLowerCase("pl")
          .includes(query().trim().toLocaleLowerCase("pl")) &&
        (classId() === undefined || (record.roster?.classId || "") === classId()),
    );
  let layout!: HTMLDivElement;
  let nameInput!: HTMLInputElement;

  /** Focus the next visible row after removal, or the heading if the list is empty. @param index Previous row position. */
  function focusList(index?: number) {
    flush();
    const rows = layout.querySelectorAll<HTMLButtonElement>(".lesson-open");
    const neighbor = index === undefined ? undefined : rows[Math.min(index, rows.length - 1)];
    (neighbor ?? layout.querySelector<HTMLElement>("#dialog-title"))?.focus();
  }

  /** Switch between detail and list. @param record Selected activity. @param index Previous row position after deletion. */
  function inspect(record: Activity | null, index?: number) {
    setDetail(record);
    setDeleting(false);
    focusList(index);
  }

  /** Refresh row summaries after a local edit. */
  function refresh() {
    props.resetCreation();
    setRecords(props.records());
  }

  function rename(record: Activity) {
    props.resetCreation();
    setEditing(record.id);
    flush();
    trackDraft(nameInput.form!);
    nameInput.focus();
    nameInput.select();
  }

  /** Return to the options button after inline editing. @param key Edited activity ID. */
  function finishRename(key: string) {
    props.resetRename();
    setEditing(null);
    flush();
    const trigger = layout.querySelector<HTMLElement>(
      `#${CSS.escape("lesson-" + key + "-trigger")}`,
    );
    (trigger ?? layout.querySelector<HTMLElement>("#dialog-title"))?.focus();
  }

  function saveName(event: SubmitEvent) {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (!name) return nameInput.focus();
    const key = editing();
    if (key === null) return;
    if (!(event.currentTarget instanceof HTMLFormElement)) return;
    props.rename(
      event.currentTarget,
      key,
      name,
      () => {
        refresh();
        finishRename(key);
      },
      () => {
        refresh();
        const latest = visible().find((record) => record.id === key && !record.archived);
        if (latest) rename(latest);
        else finishRename(key);
      },
    );
  }

  /** Move a record to the archive and focus a surviving row. @param record Activity to archive. */
  function archive(record: Activity) {
    const index = visible().findIndex((item) => item.id === record.id);
    props.archive(record);
    refresh();
    focusList(index);
  }

  /** Switch the delete prompt and focus its non-destructive action. @param confirm Whether the prompt is open. */
  function confirmDeletion(confirm: boolean) {
    setDeleting(confirm);
    flush();
    layout
      .querySelector<HTMLElement>(confirm ? "#cancel-delete-lesson" : "#delete-lesson")
      ?.focus();
  }

  /** Delete an archived record and return to its neighbors. @param record Activity to remove. */
  function remove(record: Activity) {
    const index = visible().findIndex((item) => item.id === record.id);
    props.remove(record);
    refresh();
    inspect(null, index);
  }

  function row(record: Activity) {
    const current = record.id === props.current();
    const name = activityName(props.tool, record);
    const label = record.roster?.label;
    // Generated copies and numbered lessons already include the class name.
    const showClass =
      label && name !== label && !name.startsWith(label + " (") && !name.startsWith(label + " · ");
    const actions = [
      { testId: "lesson-rename", label: "Zmień nazwę", onClick: () => rename(record) },
      { testId: "lesson-archive", label: "Archiwizuj", onClick: () => archive(record) },
    ];
    return (
      <li
        class="lesson-row"
        data-testid="lesson-row"
        inert={editing() !== null && editing() !== record.id}
      >
        <Show
          when={editing() === record.id}
          fallback={
            <>
              <button
                type="button"
                class="lesson-open kl-focus"
                data-testid="lesson-open"
                aria-current={current ? "true" : undefined}
                onClick={() =>
                  record.archived || record.data.stage === "finished"
                    ? inspect(record)
                    : props.open(record)
                }
              >
                <strong data-testid="lesson-name">{name}</strong>
                <span>
                  {[showClass && label, activityProgress(props.tool, record)]
                    .filter(Boolean)
                    .join(" / ")}
                </span>
              </button>
              {current && <small>Otwarte</small>}
              {!record.archived && (
                <Options id={"lesson-" + record.id} label={"Opcje: " + name} actions={actions} />
              )}
            </>
          }
        >
          <form class="lesson-rename" data-key={record.id} onSubmit={saveName}>
            <label class="sr-only" for="lesson-name">
              Nazwa
            </label>
            <input
              ref={nameInput}
              id="lesson-name"
              name="lesson-name"
              data-testid="lesson-name-input"
              class="kl-field"
              value={name}
              maxlength="60"
              required
            />
            {props.renameActions(() => finishRename(record.id))}
          </form>
        </Show>
      </li>
    );
  }

  return (
    <div class="dialog-layout" ref={layout} data-testid="lesson-library">
      <Show
        when={detail()}
        fallback={
          <DialogFrame
            dismissible
            id="dialog-title"
            title={labels.title}
            actions={
              <>
                {props.creationStatus() === null && (
                  <span role="status" data-testid="lesson-saving">
                    Zapisywanie…
                  </span>
                )}
                {props.creationStatus() && (
                  <FormMessage id="lesson-save-message" message={props.creationStatus() ?? ""} />
                )}
                <Button data-testid="lesson-close" onClick={props.close}>
                  Zamknij
                </Button>
                <Button
                  variant="primary"
                  data-testid="lesson-create"
                  disabled={editing() !== null}
                  onClick={() => props.create(classId())}
                >
                  {labels.create}
                </Button>
              </>
            }
          >
            <div class="library-tabs" role="group" aria-label="Widok listy">
              <For
                each={[
                  ["current", "Bieżące"],
                  ...(props.tool === "gramy" ? [["finished", "Zakończone"]] : []),
                  ["archive", "Archiwum"],
                ]}
              >
                {([value, label]) => (
                  <Button
                    data-testid={"lesson-tab-" + value}
                    aria-pressed={section() === value ? "true" : "false"}
                    disabled={editing() !== null}
                    onClick={() => setSection(value)}
                  >
                    {label}
                  </Button>
                )}
              </For>
            </div>
            <label class="kl-label" for="library-class">
              Klasa
            </label>
            <select
              class="kl-field"
              id="library-class"
              data-testid="lesson-class-filter"
              disabled={editing() !== null}
              value={classOption(classId())}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setClassId(value === "*" ? undefined : value.replace(/^class:/, ""));
              }}
            >
              <option value="*">Wszystkie klasy</option>
              <For each={[...classes]}>
                {([id, name]) => (
                  <option value={classOption(id)} selected={id === classId()}>
                    {name}
                  </option>
                )}
              </For>
              <option value="" selected={classId() === ""}>
                Bez przypisanej klasy
              </option>
            </select>
            {(records().length > 3 || query() !== "") && (
              <label class="kl-label">
                Szukaj po nazwie
                <input
                  type="search"
                  data-testid="lesson-search"
                  disabled={editing() !== null}
                  class="kl-field"
                  value={query()}
                  onInput={(event) => setQuery(event.currentTarget.value)}
                />
              </label>
            )}
            <Show
              when={visible().length}
              fallback={
                <p class="muted">
                  {query()
                    ? "Brak pasujących nazw."
                    : section() === "archive"
                      ? "Brak zapisów w archiwum."
                      : section() === "finished"
                        ? "Brak zakończonych rozgrywek."
                        : labels.empty}
                </p>
              }
            >
              <ul class="lesson-list">
                <For each={visible()}>{row}</For>
              </ul>
            </Show>
            {section() === "current" &&
              visible().some((record) => record.id === props.current()) &&
              props.canCopy() && (
                <Button
                  data-testid="lesson-copy"
                  disabled={editing() !== null}
                  onClick={props.copy}
                >
                  Zachowaj kopię
                </Button>
              )}
            {section() === "current" && props.live() && (
              <p class="muted">Otwarcie innych trwających rozgrywek lub szkicu wstrzyma zegary.</p>
            )}
          </DialogFrame>
        }
      >
        {(record) => (
          <DialogFrame
            dismissible
            id="dialog-title"
            title={activityName(props.tool, record())}
            actions={
              <>
                <Button onClick={() => inspect(null)}>Wróć do listy</Button>
                {record().archived &&
                  (deleting() ? (
                    <>
                      <Button
                        id="cancel-delete-lesson"
                        data-testid="lesson-cancel-delete"
                        onClick={() => confirmDeletion(false)}
                      >
                        Anuluj
                      </Button>
                      <Button
                        variant="danger"
                        data-testid="lesson-confirm-delete"
                        onClick={() => remove(record())}
                      >
                        Usuń trwale
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        id="delete-lesson"
                        data-testid="lesson-delete"
                        onClick={() => confirmDeletion(true)}
                      >
                        Usuń
                      </Button>
                      <Button
                        onClick={() => {
                          const item = record();
                          props.restore(item);
                          refresh();
                          setSection(activitySection(props.tool, item));
                          inspect(null);
                        }}
                      >
                        Przywróć
                      </Button>
                    </>
                  ))}
              </>
            }
          >
            {deleting() ? (
              <p>Trwale usunąć ten zapis wraz z jego wynikami i listą uczestników?</p>
            ) : (
              <ActivityDetails tool={props.tool} record={record()} />
            )}
          </DialogFrame>
        )}
      </Show>
    </div>
  );
}

/** Mount the lesson picker inside a native dialog owned by the workspace. */
export function mountLibrary(host: HTMLElement, props: LibraryProps) {
  return render(() => <ActivityLibrary {...props} />, host);
}
