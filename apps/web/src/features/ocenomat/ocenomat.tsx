import type { CabinetAction } from "../sync/replica/cabinet-actions.ts";
import { createMemo, createSignal, flush, For } from "solid-js";
import { Button, DialogFrame, FormMessage, Options } from "../../ui/controls.tsx";
import { focusNavigation, navigationLayout, type ToolNavigation } from "../../app/navigation.ts";
import { Illustration } from "../../ui/art.tsx";
import { Icon } from "../../ui/icon.tsx";
import { Field, PageHeading, ToolMenu } from "../../ui/patterns.tsx";
import {
  uid,
  blankTask,
  makeQR,
  validURL,
  normalizeURL,
  taskCount,
  makeRound,
  contentSignature,
  MAX_TASKS,
  COLORS,
  MAX_MACHINES,
} from "./model.ts";
import { saveNotices } from "../../app/save-state.ts";
import { persistence, recheckStorage } from "../../app/browser-storage.ts";
import { installBackdrop } from "../../ui/backdrop.ts";
import { requireId } from "../../ui/dom.ts";
import { lockerTurnPicker, publishWorkspace } from "../../app/workspace.tsx";
import { Lockers, MachineList, RevealDialog, type RevealedTask } from "./components.tsx";
import { LockerTurns } from "./locker-turns.tsx";
import type { CabinetSet, CabinetState } from "./types.ts";

type View = "library" | "editor" | "lesson";
type DialogId = "sets-dialog" | "reveal-dialog" | "confirm-dialog";
const newLockerRound = "Nowa runda skrytek";
type ElementFor<Id extends string> = Id extends DialogId
  ? HTMLDialogElement
  : Id extends "add-task" | "bulk-open"
    ? HTMLButtonElement
    : Id extends "edit-name"
      ? HTMLInputElement
      : Id extends "bulk-links"
        ? HTMLTextAreaElement
        : Id extends "editor-form"
          ? HTMLFormElement
          : HTMLElement;
/** Saved application state, current screen, isolated editor, and baseline for unsaved edits. */
const storage = persistence.cabinet;
const [state, setState] = createSignal(storage.state);
const selectionKey = "klasownia-ocenomat-set";
const [selectedId, setSelectedId] = createSignal(initialSelection());
const [view, setView] = createSignal<View>("library");
const [browsing, setBrowsing] = createSignal(false);
let draft: CabinetSet | null = null;
let originalSet: CabinetSet | undefined;
let draftBaseline = "";
const [color, setColor] = createSignal(0);
const [tasks, setTasks] = createSignal<CabinetSet["tasks"]>([]);
const [editor, setEditor] = createSignal({ creating: true, fromLesson: false });
const editorWarnings = {
  "": "",
  conflict: "Ten zestaw zmienił się w innej karcie. Nie zapisano zmian.",
  stale: "W innej karcie wczytano kopię. Nie zapisano zmian.",
  damaged: "Zapis jest uszkodzony. Wczytaj kopię zapasową.",
  unsupported: saveNotices.unsupported,
  offline: "Zapis jest niedostępny. Odśwież stronę.",
  unavailable: "Nie udało się zapisać. Spróbuj ponownie.",
  limit: "Możesz mieć maksymalnie 30 zestawów.",
  "load-failed": "Nie udało się wczytać zapisu. Spróbuj ponownie.",
};
const [saveProblem, setSaveProblem] = createSignal<keyof typeof editorWarnings | null>(null);
const [editorBusy, setEditorBusy] = createSignal<"saving" | "loading" | null>(null);
const [confirmation, setConfirmation] = createSignal({
  title: "",
  description: "",
  action: "Potwierdź",
  cancel: "Anuluj",
  danger: false,
});
const [revealed, setRevealed] = createSignal<RevealedTask>();
/** Opening guard, feedback timer, and pending confirmation callback. */
let opening = false,
  saving = false;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let confirmResolver: ((accepted: boolean) => void) | null = null;
/** Optional undo callback for the last row deletion. */
let undoRemoval: (() => void) | null = null;
/** Modal focus-return targets. */
const dialogOpeners = new Map<string, HTMLElement>();
function el<Id extends string>(id: Id): ElementFor<Id> {
  return requireId<ElementFor<Id>>(id);
}
/** Return the draft while an editor action is active. */
function editorDraft(): CabinetSet {
  if (!draft) throw new Error("Ocenomat editor is closed");
  return draft;
}
/** Draw the editor icons. @param props Icon path. */
function EditorIcon(props: { path: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={props.path} />
    </svg>
  );
}
const trashPath = "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7";
function active() {
  return state().machines.find((machine) => machine.id === selectedId());
}
function canReloadDraft() {
  const problem = saveProblem();
  return problem === "conflict" || problem === "stale" || problem === "load-failed";
}

function isEditorSaveBlocked() {
  const problem = saveProblem();
  return (
    Boolean(editorBusy()) || canReloadDraft() || problem === "damaged" || problem === "offline"
  );
}
/** Use this tab's last set when reloading, with the backup's default on first entry. */
function initialSelection() {
  try {
    return sessionStorage.getItem(selectionKey) ?? storage.state.activeId;
  } catch {
    return storage.state.activeId;
  }
}

function selectSet(id: string | null) {
  setSelectedId(id);
  try {
    if (id === null) sessionStorage.removeItem(selectionKey);
    else sessionStorage.setItem(selectionKey, id);
  } catch {
    /* The selection still works until the page is reloaded. */
  }
}
/** Publish a single set only after its edit has committed. */
async function commit(
  id: string,
  before: CabinetSet | undefined,
  after: CabinetSet | undefined,
  edit: CabinetAction["edit"],
  boxId?: string,
) {
  if (saving) return false;
  saving = true;
  const form = el("editor-form");
  const activeElement = document.activeElement;
  const focus =
    activeElement instanceof HTMLElement && form.contains(activeElement) ? activeElement : null;
  const fromEditor = view() === "editor";
  if (fromEditor) {
    setSaveProblem(null);
    setEditorBusy("saving");
  }
  form.inert = true;
  try {
    const saved = await storage.saveSet(id, before, after, {
      kind: "cabinet",
      setId: id,
      edit,
      boxId,
    });
    if (saved !== "saved" && fromEditor) {
      setSaveProblem(saved);
      return false;
    }
    if (saved === "unsupported") {
      showError(saveNotices.unsupported);
      return false;
    }
    if (saved === "stale" || saved === "conflict") {
      el("app-error").hidden = true;
      toast("Inna karta zapisała nowsze dane. Nie zapisano zmian w tej karcie.");
      return false;
    }
    if (saved !== "saved") {
      showError(
        saved === "damaged"
          ? "Pobierz uszkodzony zapis przez „Moje dane”, a potem wczytaj poprawną kopię."
          : "Nie udało się zapisać zestawów. Sprawdź dostęp przeglądarki do zapisu i spróbuj ponownie.",
      );
      return false;
    }
    setState(storage.state);
    if (!after && selectedId() === id) selectSet(null);
    flush();
    el("app-error").hidden = true;
    return true;
  } finally {
    form.inert = false;
    if (fromEditor) setEditorBusy(null);
    focus?.focus({ preventScroll: true });
    saving = false;
    recheckStorage();
  }
}
function showError(text: string) {
  el("app-error").textContent = text;
  el("app-error").hidden = false;
}
/** Show brief feedback with an optional undo action for row deletion. */
function toast(text: string, undo: (() => void) | null = null) {
  clearTimeout(toastTimer);
  undoRemoval = undo;
  el("toast-text").textContent = text;
  el("toast-undo").hidden = !undo;
  el("toast").hidden = false;
  toastTimer = setTimeout(() => {
    el("toast").hidden = true;
    undoRemoval = null;
  }, 5500);
}

/** Only the task removal notice belongs to the outgoing draft. */
function dismissTaskUndo() {
  if (!undoRemoval) return;
  undoRemoval = null;
  el("toast").hidden = true;
  clearTimeout(toastTimer);
}

function undoTaskRemoval() {
  const undo = undoRemoval;
  dismissTaskUndo();
  undo?.();
}
/** Switch the visible view. @param focus Heading ID to focus after the change. */
function showView(name: View, focus?: string) {
  const visible = !el("ocenomat-view").hidden;
  setView(name);
  flush();
  document.body.classList.toggle("editor-active", name === "editor");
  closeMenu();
  if (visible) window.scrollTo(0, 0);
  if (focus && visible) el(focus).focus({ preventScroll: true });
  recheckStorage();
}
/** Show saved sets without leaving the current round. */
function browseSets() {
  if (saving) return;
  // A quick reopen can precede the queued close event. Unmount the old filter first.
  if (browsing()) {
    setBrowsing(false);
    flush();
  }
  setBrowsing(true);
  flush();
  showDialog("sets-dialog");
  el("sets-title").focus();
}

/** Close the picker before opening a set or its editor. */
function chooseSet(action: (id: string) => void, id: string) {
  el("sets-dialog").close();
  action(id);
}

/** Open the last usable set, or show the library if it has no playable tasks. */
function enterTool() {
  const machine =
    active() ?? state().machines.find(({ id }) => id === state().activeId) ?? state().machines[0];
  if (machine?.tasks.length && persistence.damaged === null) openLesson(machine.id);
  else showView("library", "library-title");
}

/** Compare only editable fields when deciding if the draft has changed. */
function editableSnapshot(m: CabinetSet) {
  return JSON.stringify({
    name: m.name,
    color: m.color,
    tasks: m.tasks,
  });
}
function isDirty() {
  return (
    view() === "editor" &&
    !!draft &&
    (editableSnapshot(draft) !== draftBaseline || !!el("bulk-links").value.trim())
  );
}
/** Update sticky save feedback and add-task limits without moving input focus. */
function updateDraftStatus() {
  const n = editorDraft().tasks.filter((t) => t.url.trim()).length;
  el("draft-status").textContent = isDirty()
    ? taskCount(n) + " - niezapisane"
    : editor().creating
      ? "Nie zapisano"
      : "Bez zmian";
  el("add-task").disabled = editorDraft().tasks.length >= MAX_TASKS;
  el("bulk-open").disabled =
    editorDraft().tasks.filter((t) => t.url.trim() || t.title.trim()).length >= MAX_TASKS;
  el("task-limit").textContent = `${n} / ${MAX_TASKS}`;
}
/** Open a saved set or an empty draft. @param id Saved set to edit, if any. */
function openEditor(id: string | null = null, fromLesson = view() === "lesson") {
  if (saving) return;
  if (!id && state().machines.length >= MAX_MACHINES) {
    toast("Możesz mieć maksymalnie 30 zestawów.");
    return;
  }
  const existing = id ? state().machines.find((m) => m.id === id) : null;
  if (id && !existing) return;
  dismissTaskUndo();
  originalSet = existing ? structuredClone(existing) : undefined;
  setEditor({ creating: !id, fromLesson });
  setSaveProblem(
    persistence.damaged !== null ? "damaged" : persistence.readable ? null : "offline",
  );
  draft = existing
    ? structuredClone(existing)
    : {
        id: uid(),
        name: "",
        color: 0,
        demo: false,
        tasks: [],
        round: null,
      };
  if (!editorDraft().tasks.length) editorDraft().tasks.push(blankTask());
  draftBaseline = editableSnapshot(draft);
  el("edit-name").value = editorDraft().name;
  el("edit-name").setCustomValidity("");
  el("bulk-panel").hidden = true;
  el("bulk-open").setAttribute("aria-expanded", "false");
  el("bulk-links").value = "";
  clearBulkError();
  setColor(editorDraft().color);
  renderTasks();
  showView("editor", "editor-title");
  updateDraftStatus();
}

/** Start a saved-set draft from IndexedDB, even when the current round cannot refresh in place. */
async function editSavedSet(id: string) {
  const screen = view();
  if (saving || opening || screen === "editor") return;
  const hash = location.hash;
  const canEdit = () =>
    view() === screen && location.hash === hash && !document.querySelector("dialog[open]");
  saving = true;
  try {
    if (!(await refreshSavedData(canEdit)) && (await persistence.hasNewerSave())) {
      if (canEdit()) toast("Nie udało się wczytać zestawu. Spróbuj ponownie.");
      return;
    }
  } finally {
    saving = false;
    recheckStorage();
  }
  if (!canEdit()) return;
  if (state().machines.some((machine) => machine.id === id)) {
    openEditor(id, screen === "lesson");
  } else {
    showView("library", "library-title");
    toast("Tego zestawu nie ma w nowszym zapisie.");
  }
}
/** Publish structural edits before an add or remove action restores focus. */
function renderTasks() {
  setTasks([...editorDraft().tasks]);
  flush();
}

function clearDraft() {
  dismissTaskUndo();
  draft = null;
  originalSet = undefined;
  setSaveProblem(null);
  setTasks([]);
}

/** Mount the draft form and keep row edits beside their controls. */
function Editor(props: { navigation: ToolNavigation }) {
  return (
    <section
      id="editor-view"
      data-testid="set-editor"
      class="view editor-view"
      aria-labelledby="editor-title"
      hidden={view() !== "editor"}
    >
      <header class="edit-set-head">
        <Button
          variant="text"
          class="back-button"
          id="editor-back"
          data-testid="set-editor-back"
          onClick={goHome}
          aria-label={editor().fromLesson ? "Wróć do skrytek" : "Wróć do zestawów"}
        >
          <EditorIcon path="M20 12H4m7-7-7 7 7 7" />
        </Button>
        <h1 id="editor-title" tabindex="-1">
          {editor().creating ? "Nowy zestaw" : "Edytuj zestaw"}
        </h1>
        <ToolMenu tool="ocenomat" headingId="editor-title" navigation={props.navigation} />
      </header>
      <form id="editor-form" novalidate onSubmit={saveEditor}>
        <div class="panel set-fields">
          <Field id="edit-name" label="Nazwa zestawu">
            <input
              class="kl-field"
              id="edit-name"
              data-testid="set-name-input"
              maxlength="45"
              placeholder="np. Klasa 2 - matematyka"
              autocomplete="off"
              required
              onInput={(event) => {
                const input = event.currentTarget;
                editorDraft().name = input.value;
                input.setCustomValidity("");
                updateDraftStatus();
              }}
            />
          </Field>
          <fieldset class="color-field">
            <legend>Kolor skrytek</legend>
            <div class="color-options" id="color-options">
              <For each={COLORS}>
                {(choice, index) => (
                  <Button
                    class={"color-option" + (color() === index() ? " selected" : "")}
                    style={{ "--swatch": choice.color }}
                    data-color={index()}
                    title={choice.name}
                    aria-label={choice.name}
                    aria-pressed={color() === index() ? "true" : "false"}
                    onClick={() => {
                      editorDraft().color = index();
                      setColor(index());
                      updateDraftStatus();
                    }}
                  >
                    <span>{color() === index() && <EditorIcon path="m5 12 4 4L19 6" />}</span>
                  </Button>
                )}
              </For>
            </div>
          </fieldset>
        </div>
        <section class="panel tasks-section" aria-labelledby="tasks-title">
          <div class="tasks-head">
            <h2 id="tasks-title">Zadania</h2>
            <span class="limit-hint">
              <span class="sr-only">Liczba zadań: </span>
              <span id="task-limit" data-testid="set-task-count" />
            </span>
          </div>
          <p class="field-help">Każdy link trafi do losowej skrytki.</p>
          <div id="task-list">
            <For each={tasks()}>{(task, index) => <TaskRow task={task} index={index} />}</For>
          </div>
          <div class="add-task-actions">
            <Button id="add-task" data-testid="set-task-add" onClick={addTask}>
              <EditorIcon path="M12 5v14M5 12h14" />
              Dodaj zadanie
            </Button>
            <Button
              variant="text"
              id="bulk-open"
              data-testid="set-bulk-open"
              aria-expanded="false"
              aria-controls="bulk-panel"
              onClick={openBulk}
            >
              Wklej listę linków
            </Button>
          </div>
          <div class="bulk-panel" id="bulk-panel" hidden>
            <Field id="bulk-links" label="Jeden link w każdym wierszu">
              <textarea
                class="kl-field"
                id="bulk-links"
                data-testid="set-bulk-links"
                aria-describedby="bulk-error"
                rows="5"
                placeholder={"https://forms.google.com/...\nhttps://forms.office.com/..."}
                spellcheck={false}
                autocapitalize="none"
                onInput={() => {
                  clearBulkError();
                  updateDraftStatus();
                }}
              />
            </Field>
            <p
              class="field-error"
              id="bulk-error"
              data-testid="set-bulk-error"
              role="alert"
              hidden
            />
            <div class="bulk-actions">
              <Button id="bulk-add" data-testid="set-bulk-add" onClick={addBulkTasks}>
                Dodaj linki
              </Button>
              <Button
                variant="text"
                id="bulk-cancel"
                data-testid="set-bulk-cancel"
                onClick={() => closeBulk()}
              >
                Anuluj
              </Button>
            </div>
          </div>
        </section>
        <div class="editor-danger" hidden={editor().creating}>
          <Button
            variant="text"
            class="danger"
            id="delete-machine"
            data-testid="set-delete"
            aria-disabled={isEditorSaveBlocked() ? "true" : undefined}
            onClick={deleteMachine}
          >
            <EditorIcon path={trashPath} />
            Usuń zestaw
          </Button>
        </div>
        <footer class="save-bar">
          <FormMessage id="editor-save-warning" message={editorWarnings[saveProblem() ?? ""]} />
          <span id="draft-status" aria-live="polite">
            Bez zmian
          </span>
          <div class="save-bar-actions">
            <Button
              hidden={!canReloadDraft()}
              aria-disabled={editorBusy() ? "true" : undefined}
              data-testid={saveProblem() === "conflict" ? "set-reload-conflict" : "set-reload"}
              onClick={loadEditor}
            >
              Wczytaj nowszy zapis
            </Button>
            <Button
              type="submit"
              variant="primary"
              id="save-machine"
              data-testid="set-save"
              aria-disabled={isEditorSaveBlocked() ? "true" : undefined}
              aria-describedby={saveProblem() ? "editor-save-warning" : undefined}
            >
              {editorBusy() === "saving"
                ? "Zapisywanie…"
                : editorBusy() === "loading"
                  ? "Wczytywanie…"
                  : editor().creating
                    ? "Utwórz zestaw"
                    : "Zapisz zmiany"}
            </Button>
          </div>
        </footer>
      </form>
    </section>
  );
}

/** Keep small sets balanced and large sets within a few rows.
 * @param count Number of doors. @param phone Use fewer columns on narrow screens.
 */
function lockerColumns(count: number, phone = false) {
  if (count < 4) return Math.max(1, count);
  if (count === 4) return 2;
  if (count <= 6 || (phone && count <= 15)) return 3;
  if (phone || count <= 16) return 4;
  return count <= 20 ? 5 : 6;
}

/** Mount the cabinet library, editor, board and native dialogs. */
export function Ocenomat(props: { navigation: ToolNavigation }) {
  const setActions = [
    { testId: "locker-edit-set", label: "Edytuj zestaw", onClick: editActiveLesson },
    { testId: "locker-add-set", label: "Nowy zestaw", onClick: () => openEditor() },
    { testId: "locker-new-round", label: newLockerRound, onClick: resetRound },
  ];
  const machine = createMemo(active);
  const boxes = createMemo(() => machine()?.round?.boxes ?? []);
  const remaining = createMemo(() => boxes().filter((box) => !box.opened).length);
  const empty = () => !state().machines.length;
  const session = lockerTurnPicker.session;
  const withTurns = () => !!session()?.students.length;
  /** Older snapshots already include guests in the present students. */
  function rosterSize() {
    const saved = session();
    if (!saved) return 0;
    const guests = saved.guests ?? [];
    if (saved.roster) return saved.roster.length + guests.length;
    const present = new Set(saved.students.map((person) => person.id));
    return saved.students.length + guests.filter((person) => !present.has(person.id)).length;
  }
  return (
    <div id="ocenomat-view" class="ocenomat" hidden>
      <div id="app-error" class="app-error" role="alert" hidden />
      <section
        class="view library-view"
        data-testid="set-library"
        aria-labelledby="library-title"
        hidden={view() !== "library"}
      >
        <PageHeading tool="ocenomat" headingId="library-title" navigation={props.navigation} />
        <section class="panel">
          <div class="section-head">
            <h2>Zestawy</h2>
            <Button variant="primary" hidden={empty()} onClick={() => openEditor()}>
              Nowy zestaw
            </Button>
          </div>
          {view() === "library" && !empty() && (
            <MachineList machines={state().machines} open={openLesson} edit={editSavedSet} />
          )}
          <div class="empty-state" data-testid="set-library-empty" hidden={!empty()}>
            <p class="muted">Dodaj linki do zadań, aby utworzyć skrytki z kodami QR.</p>
            <Button variant="primary" data-testid="set-create-first" onClick={() => openEditor()}>
              Nowy zestaw
            </Button>
          </div>
        </section>
      </section>
      <Editor navigation={props.navigation} />
      <section
        data-testid="locker-board"
        class={["view lesson-view", { few: boxes().length <= 6 }]}
        aria-labelledby="lesson-title"
        hidden={view() !== "lesson"}
      >
        <div id="locker-heading">
          <PageHeading
            tool="ocenomat"
            headingId="lesson-title"
            switchId="choose-set"
            library="Zestawy"
            name={machine()?.name}
            board
            navigation={props.navigation}
            phoneActions={setActions}
            onLibrary={browseSets}
          />
        </div>
        <strong class="board-set-name">{machine()?.name}</strong>
        <div
          class="columns locker-layout"
          style={{ "--door": COLORS[machine()?.color ?? 0].color }}
        >
          <aside class="locker-controls" aria-label="Prowadzenie lekcji">
            <section class={["locker-set", { "is-demo": !!machine()?.demo }]}>
              <div class="locker-set-head lesson-tools">
                <h2>{taskCount(boxes().length)}</h2>
                {navigationLayout() === "desktop" && (
                  <Options id="lesson-menu" label="Opcje zestawu" actions={setActions} />
                )}
              </div>
              {machine()?.demo ? (
                <>
                  <p>Przykładowe zadania z kodami QR.</p>
                  <Button
                    variant="primary"
                    data-testid="locker-create-own"
                    onClick={() => openEditor()}
                  >
                    <Icon name="plus" />
                    Utwórz własny zestaw
                  </Button>
                </>
              ) : (
                <Button data-testid="locker-edit-tasks" onClick={editActiveLesson}>
                  <Icon name="edit" />
                  Edytuj zadania
                </Button>
              )}
            </section>
            <div class="locker-participants">
              <Button
                variant="text"
                id="lesson-losik"
                data-testid="locker-configure-turns"
                onClick={lockerTurnPicker.configure}
                aria-haspopup="dialog"
              >
                <Illustration tool="losik" />
                <span>
                  {withTurns() && <span class="sr-only">Kto wybiera skrytkę? </span>}
                  {withTurns() ? session()?.rosterLabel || "Uczestnicy" : "Kto wybiera?"}
                  {withTurns() && (
                    <small data-testid="locker-attendance-count">
                      Obecni: {session()?.students.length} z {rosterSize()}
                    </small>
                  )}
                </span>
                <Icon name="edit" />
              </Button>
              <LockerTurns session={session()} actions={lockerTurnPicker.actions} />
            </div>
          </aside>
          <div class="machine-stage" data-count={boxes().length}>
            <section class="locker-machine" aria-labelledby="locker-title">
              <div class="machine-roof">
                <h2 id="locker-title">{remaining() ? "Wybierz skrytkę" : "Wszystkie otwarte"}</h2>
                <p id="lesson-progress" data-testid="locker-progress" aria-live="polite">
                  Pozostało skrytek: {remaining()} z {boxes().length}
                </p>
              </div>
              <div
                class="locker-grid"
                id="locker-grid"
                style={{
                  "--columns": lockerColumns(boxes().length),
                  "--phone-columns": lockerColumns(boxes().length, true),
                }}
              >
                <Lockers boxes={boxes()} open={openBox} />
              </div>
              <div class="machine-plinth" aria-hidden="true">
                <i />
                <i />
              </div>
            </section>
            <div class="machine-feet" aria-hidden="true">
              <i />
              <i />
            </div>
            <div class="lesson-complete" hidden={!boxes().length || remaining() !== 0}>
              <Button variant="primary" data-testid="locker-next-round" onClick={resetRound}>
                {newLockerRound}
              </Button>
            </div>
          </div>
        </div>
      </section>
      <dialog
        id="sets-dialog"
        data-testid="set-picker"
        class="kl-dialog dialog"
        aria-labelledby="sets-title"
      >
        <div class="dialog-layout">
          <DialogFrame
            dismissible
            id="sets-title"
            title="Zestawy"
            actions={
              <>
                <Button onClick={() => el("sets-dialog").close()}>Zamknij</Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    el("sets-dialog").close();
                    openEditor();
                  }}
                >
                  Nowy zestaw
                </Button>
              </>
            }
          >
            {browsing() && (
              <MachineList
                machines={state().machines}
                currentId={machine()?.id}
                open={(id) => chooseSet(openLesson, id)}
                edit={(id) => chooseSet(editSavedSet, id)}
              />
            )}
          </DialogFrame>
        </div>
      </dialog>
      <dialog
        id="reveal-dialog"
        data-testid="locker-reveal"
        class="reveal-dialog kl-dialog"
        aria-labelledby="reveal-heading"
      >
        <RevealDialog task={revealed()} close={() => el("reveal-dialog").close()} />
      </dialog>
      <dialog
        id="confirm-dialog"
        data-testid="set-confirmation"
        class="small-dialog kl-dialog"
        aria-labelledby="confirm-title"
      >
        <div class="dialog-layout">
          <DialogFrame
            dismissible
            id="confirm-title"
            title={confirmation().title}
            actions={
              <>
                <Button
                  id="confirm-no"
                  data-testid="set-cancel"
                  onClick={() => settleConfirm(false)}
                >
                  {confirmation().cancel}
                </Button>
                <Button
                  variant={confirmation().danger ? "danger" : "primary"}
                  data-testid={confirmation().danger ? "set-confirm-discard" : "set-confirm"}
                  onClick={() => settleConfirm(true)}
                >
                  {confirmation().action}
                </Button>
              </>
            }
          >
            <p>{confirmation().description}</p>
          </DialogFrame>
        </div>
      </dialog>
      <div
        class="alert toast"
        id="toast"
        data-testid="set-notification"
        role="status"
        aria-live="polite"
        hidden
      >
        <span id="toast-text" />
        <Button
          variant="text"
          id="toast-undo"
          data-testid="set-task-undo"
          hidden
          onClick={undoTaskRemoval}
        >
          Cofnij
        </Button>
      </div>
    </div>
  );
}

/** Edit one task. @param props Draft task and its current row index. */
function TaskRow(props: { task: CabinetSet["tasks"][number]; index: () => number }) {
  const task = props.task;
  const number = () => props.index() + 1;
  const urlId = () => "url-" + props.index();
  const titleId = () => "title-" + props.index();
  const errorId = () => "url-error-" + props.index();
  const titleOpen = Boolean(
    task.title && !(editorDraft().demo && /^Zadanie pokazowe/.test(task.title)),
  );
  return (
    <div class="task-row" data-testid="set-task">
      <label class="task-number" for={urlId()}>
        <span class="sr-only">Zadanie </span>
        {number()}
      </label>
      <input
        class="kl-field"
        id={urlId()}
        type="text"
        data-testid="set-task-url"
        inputmode="url"
        autocomplete="off"
        autocapitalize="none"
        spellcheck={false}
        maxlength="1800"
        value={task.url}
        placeholder="Wklej link do zadania"
        onPaste={pasteTaskLinks}
        aria-describedby={errorId()}
        onInput={(event) => {
          task.url = event.currentTarget.value;
          event.currentTarget.removeAttribute("aria-invalid");
          el(errorId()).hidden = true;
          el(errorId()).textContent = "";
          updateDraftStatus();
        }}
      />
      <Button
        variant="icon"
        class="remove-task"
        data-testid="set-task-remove"
        data-remove={props.index()}
        aria-label={"Usuń zadanie " + number()}
        title={"Usuń zadanie " + number()}
        onClick={() => removeTask(props.index())}
      >
        <EditorIcon path={trashPath} />
      </Button>
      <p id={errorId()} data-testid="set-task-error" class="field-error" hidden />
      <details class="task-title-details" open={titleOpen}>
        <summary data-testid="set-task-title-toggle">Nazwa zadania (opcjonalnie)</summary>
        <label class="sr-only" for={titleId()}>
          Nazwa zadania {number()}
        </label>
        <input
          class="kl-field"
          id={titleId()}
          data-testid="set-task-title"
          maxlength="100"
          value={task.title}
          placeholder="np. Ułamki - zestaw A"
          onInput={(event) => {
            task.title = event.currentTarget.value;
            updateDraftStatus();
          }}
        />
      </details>
    </div>
  );
}
/** Remove a task row and offer undo until the notification closes. */
function removeTask(index: number) {
  const editing = editorDraft(),
    removed = editing.tasks.splice(index, 1)[0];
  if (!editing.tasks.length) editing.tasks.push(blankTask());
  renderTasks();
  updateDraftStatus();
  el("url-" + Math.min(index, editing.tasks.length - 1)).focus();
  if (removed.url || removed.title)
    toast("Usunięto zadanie.", () => {
      if (saving || view() !== "editor" || draft !== editing) return;
      const onlyBlank =
        editing.tasks.length === 1 && !editing.tasks[0].url && !editing.tasks[0].title;
      if (onlyBlank) editing.tasks = [];
      if (editing.tasks.length >= MAX_TASKS) {
        toast("Brak miejsca. Usuń pusty wiersz i spróbuj ponownie.");
        return;
      }
      const restored = Math.min(index, editing.tasks.length);
      editing.tasks.splice(restored, 0, removed);
      renderTasks();
      updateDraftStatus();
      el("url-" + restored).focus();
    });
}
/** Append an empty task row and focus it. */
function addTask() {
  if (editorDraft().tasks.length >= MAX_TASKS) return;
  editorDraft().tasks.push(blankTask());
  renderTasks();
  updateDraftStatus();
  el("url-" + (editorDraft().tasks.length - 1)).focus();
}
/** Review multiline pastes without overwriting a task or merging URLs into one field. */
function pasteTaskLinks(event: ClipboardEvent) {
  const links = event.clipboardData?.getData("text/plain").trim();
  if (!links || !/[\r\n]/.test(links)) return;
  event.preventDefault();
  const field = el("bulk-links");
  field.value = [field.value.trim(), links].filter(Boolean).join("\n");
  openBulk();
  updateDraftStatus();
}

/** Hidden text still contributes to the link field's accessible description. */
function clearBulkError() {
  el("bulk-error").hidden = true;
  el("bulk-error").textContent = "";
}

/** Keep pending lines when the teacher returns to the list from a task field. */
function openBulk() {
  el("bulk-panel").hidden = false;
  el("bulk-open").setAttribute("aria-expanded", "true");
  clearBulkError();
  el("bulk-links").focus();
}

/** Clear accepted or cancelled lines so a later save cannot add them again.
 * @param firstAdded Index of the first new task, absent on cancel.
 */
function closeBulk(firstAdded?: number) {
  el("bulk-panel").hidden = true;
  el("bulk-open").setAttribute("aria-expanded", "false");
  el("bulk-links").value = "";
  clearBulkError();
  updateDraftStatus();
  if (firstAdded !== undefined) el("url-" + firstAdded).focus();
  else if (el("bulk-open").disabled) el("url-" + (editorDraft().tasks.length - 1)).focus();
  else el("bulk-open").focus();
}
/** Replace blank rows with validated links from bulk paste. */
function addBulkTasks() {
  const lines = el("bulk-links")
      .value.split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
    existing = editorDraft().tasks.filter((t) => t.url.trim() || t.title.trim());
  let message = "";
  if (!lines.length) message = "Wklej co najmniej jeden link.";
  else if (existing.length + lines.length > MAX_TASKS)
    message =
      "W jednym Ocenomacie zmieszczą się 24 zadania. Pozostało miejsc: " +
      (MAX_TASKS - existing.length) +
      ".";
  else {
    const i = lines.findIndex((s) => !validURL(normalizeURL(s)));
    if (i !== -1) message = "Sprawdź link w wierszu " + (i + 1) + ". Użyj adresu HTTP lub HTTPS.";
  }
  if (message) {
    el("bulk-error").textContent = message;
    el("bulk-error").hidden = false;
    el("bulk-links").focus();
    return false;
  }
  editorDraft().tasks = existing.concat(
    lines.map((s) => ({
      id: uid(),
      title: "",
      url: normalizeURL(s),
    })),
  );
  renderTasks();
  closeBulk(existing.length);
  return true;
}
/** Trim task fields. @returns The tasks, or null after focusing an invalid field. */
function validatedDraftTasks() {
  const tasks = [];
  for (let i = 0; i < editorDraft().tasks.length; i++) {
    const t = editorDraft().tasks[i],
      url = normalizeURL(t.url),
      title = t.title.trim();
    if (!url && !title) continue;
    if (!url || !validURL(url)) {
      el("url-" + i).setAttribute("aria-invalid", "true");
      el("url-error-" + i).textContent = !url
        ? "Wklej link do zadania albo usuń ten wiersz."
        : "Sprawdź adres. Użyj linku HTTP lub HTTPS, maksymalnie 1800 znaków.";
      el("url-error-" + i).hidden = false;
      el("url-" + i).focus();
      return null;
    }
    tasks.push({
      id: t.id,
      title,
      url,
    });
  }
  return tasks;
}
/** Ask before saving task changes that reset opened lockers. */
async function saveEditor(event: SubmitEvent) {
  event.preventDefault();
  if (saving || isEditorSaveBlocked()) return;
  const name = el("edit-name").value.trim();
  if (!name) {
    el("edit-name").setCustomValidity("Wpisz nazwę zestawu.");
    el("edit-name").reportValidity();
    return;
  }
  if (el("bulk-links").value.trim() && !addBulkTasks()) return;
  const tasks = validatedDraftTasks();
  if (!tasks) return;
  const previous = originalSet,
    changed = !previous || contentSignature(tasks) !== contentSignature(previous.tasks);
  if (
    changed &&
    previous?.round?.boxes.some((b) => b.opened) &&
    !(await askConfirm(
      "Zapisać zmiany?",
      "Zapis zamknie otwarte skrytki i wyzeruje postęp rundy.",
      "Zapisz zmiany",
    ))
  )
    return;
  const saved = {
    ...editorDraft(),
    name,
    tasks,
    round: changed ? null : previous?.round || null,
    demo: changed ? false : editorDraft().demo,
  };
  if (saved.tasks.length && !saved.round) saved.round = makeRound(saved);
  const { creating } = editor();
  if (!(await commit(saved.id, previous, saved, creating ? "create" : "editor"))) return;
  await refreshEditorSave();
  selectSet(saved.id);
  flush();
  clearDraft();
  enterTool();
  toast(creating ? "Utworzono zestaw." : "Zapisano zmiany.");
}

/** Adopt the saved version while the editor is locked. The caller decides what to do with its draft. */
async function refreshEditorSave() {
  const form = el("editor-form");
  const focused = document.activeElement;
  const editing = draft;
  saving = true;
  setEditorBusy("loading");
  form.inert = true;
  try {
    return await refreshSavedData(
      () => draft === editing && view() === "editor" && !document.querySelector("dialog[open]"),
    );
  } finally {
    form.inert = false;
    saving = false;
    setEditorBusy(null);
    if (focused instanceof HTMLElement && form.contains(focused))
      focused.focus({ preventScroll: true });
  }
}

function refreshSavedData(canAdopt: () => boolean) {
  return persistence.adoptNewerSave(canAdopt, (next) => {
    publishWorkspace();
    setState(next);
    flush();
  });
}

/** Replace the draft on request and continue editing the same set. */
async function loadEditor() {
  if (saving || !canReloadDraft()) return;
  const { creating, fromLesson } = editor();
  const id = editorDraft().id;
  if (
    isDirty() &&
    !(await askConfirm(
      "Wczytać nowszy zapis?",
      "Niezapisane zmiany w tym zestawie przepadną.",
      "Odrzuć zmiany i wczytaj",
      true,
      "Wróć do zmian",
    ))
  )
    return;
  if (!(await refreshEditorSave())) {
    setSaveProblem("load-failed");
    return;
  }
  if (creating || state().machines.some((machine) => machine.id === id)) {
    openEditor(creating ? null : id, fromLesson);
  } else {
    clearDraft();
    showView("library", "library-title");
    toast("Tego zestawu nie ma w nowszym zapisie.");
  }
}

/** Leave the editor only after the teacher approves discarding the draft. */
async function leaveEditor(action: () => void) {
  if (!(await canLeave())) return;
  clearDraft();
  action();
}
/** Return to the library and protect unsaved work. */
function goHome() {
  const navigate = () => showView("library", "library-title");
  if (view() === "editor") leaveEditor(editor().fromLesson ? enterTool : navigate);
  else navigate();
}
/** Remember the control to focus when the dialog closes. */
function showDialog(id: DialogId) {
  if (document.activeElement instanceof HTMLElement) dialogOpeners.set(id, document.activeElement);
  el(id).showModal();
}
/** Ask for one decision at a time. @param danger Use the destructive button style. */
function askConfirm(
  title: string,
  description: string,
  action: string,
  danger = false,
  cancel = "Anuluj",
): Promise<boolean> {
  if (confirmResolver || el("confirm-dialog").open) return Promise.resolve(false);
  setConfirmation({ title, description, action, danger, cancel });
  flush();
  showDialog("confirm-dialog");
  el("confirm-no").focus();
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}
function settleConfirm(accepted: boolean) {
  const resolve = confirmResolver;
  confirmResolver = null;
  el("confirm-dialog").close();
  if (resolve) resolve(accepted);
}
/** Remove a saved set after confirmation; the last set may also be removed. */
async function deleteMachine() {
  if (saving || isEditorSaveBlocked()) return;
  const { id, name } = editorDraft();
  if (
    !(await askConfirm(
      "Usunąć zestaw?",
      `Usuniesz zestaw „${name}”, otwarte skrytki i zapisane kolejki uczestników.`,
      "Usuń zestaw",
      true,
    ))
  )
    return;
  if (!(await commit(id, originalSet, undefined, "delete"))) return;
  await refreshEditorSave();
  clearDraft();
  showView("library", "library-title");
  toast("Usunięto zestaw.");
}
/** Open a saved set without resetting the round. */
async function openLesson(id: string) {
  if (saving) return;
  const selected = state().machines.find((m) => m.id === id);
  if (!selected) return;
  if (!selected.tasks.length) {
    await editSavedSet(id);
    return;
  }
  if (!selected.round) {
    if (!(await commit(id, selected, { ...selected, round: makeRound(selected) }, "shuffle"))) {
      showView("library", "library-title");
      return;
    }
  }
  selectSet(id);
  flush();
  syncLockerTurns();
  showView("lesson", "lesson-title");
}
/** The first locker ID changes with each round and identifies its turn history. */
function syncLockerTurns() {
  const machine = active();
  const first = machine?.round?.boxes[0];
  if (machine && first) lockerTurnPicker.show(machine.id, first.id);
}
/** Show a locker task. Save the first opening before displaying its QR. */
async function openBox(id: string, opener: HTMLButtonElement) {
  if (opening || saving) return;
  const m = active(),
    box = m?.round?.boxes.find((b) => b.id === id);
  if (!m?.round || !box) return;
  const task = m.tasks.find((t) => t.id === box.taskId);
  if (!task) return;
  const qr = makeQR(task.url);
  if (!qr) {
    showError("Nie udało się utworzyć kodu. Sprawdź link w edycji Ocenomatu.");
    return;
  }
  const number = m.round.boxes.indexOf(box) + 1;
  if (!box.opened) {
    const round = {
      ...m.round,
      boxes: m.round.boxes.map((item) => (item.id === id ? { ...item, opened: true } : item)),
    };
    if (!(await commit(m.id, m, { ...m, round }, "open", id))) return;
  }
  opening = true;
  if (!box.opened && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    opener.classList.add("opening");
    await Promise.allSettled(
      opener.getAnimations({ subtree: true }).map((animation) => animation.finished),
    );
    opener.classList.remove("opening");
  }
  opening = false;
  if (view() !== "lesson" || active()?.id !== m.id) {
    recheckStorage();
    return;
  }
  setRevealed({
    number,
    title: task.title,
    url: task.url,
    qr: qr.createSvgTag({ cellSize: 7, margin: 28, scalable: true }),
  });
  flush();
  showDialog("reveal-dialog");
  dialogOpeners.set("reveal-dialog", opener);
  el("reveal-done").focus();
}
/** Hide the contextual lesson options. */
function closeMenu() {
  el("ocenomat-view").querySelector<HTMLElement>(".options-panel:popover-open")?.hidePopover();
}
/** Start a fresh randomized round after confirmation. */
async function resetRound() {
  if (saving) return;
  closeMenu();
  if (
    !(await askConfirm(
      "Rozpocząć nową rundę skrytek?",
      "Zamkniesz skrytki, wymieszasz zadania i wyzerujesz postęp losowania uczestników.",
      newLockerRound,
    ))
  )
    return;
  const m = active();
  if (!m) return;
  const round = makeRound(m, (m.round?.number || 0) + 1);
  if (!(await commit(m.id, m, { ...m, round }, "shuffle"))) return;
  syncLockerTurns();
  el("lesson-title").focus();
}
/** Connect the mounted view to browser-level dialog and navigation events. */
export function initialize() {
  if (persistence.damaged !== null)
    showError("Nie można odczytać zestawów. Pobierz oryginał lub wczytaj kopię przez „Moje dane”.");
  else if (!persistence.readable)
    showError("Przeglądarka nie udostępniła zapisanych zestawów. Sprawdź dostęp do zapisu.");
  installBackdrop(el("sets-dialog"), () => el("sets-dialog").close());
  installBackdrop(el("reveal-dialog"), () => el("reveal-dialog").close());
  installBackdrop(el("confirm-dialog"), () => settleConfirm(false));
  el("confirm-dialog").addEventListener("cancel", (e) => {
    e.preventDefault();
    settleConfirm(false);
  });
  el("ocenomat-view")
    .querySelectorAll("dialog")
    .forEach((d) =>
      d.addEventListener("close", () => {
        if (d.open) return;
        if (d.id === "sets-dialog") setBrowsing(false);
        const opener = dialogOpeners.get(d.id);
        dialogOpeners.delete(d.id);
        // A confirmed action may already have moved focus to a new view.
        const focused = document.activeElement;
        if (
          d.id !== "reveal-dialog" &&
          focused &&
          focused !== document.body &&
          !d.contains(focused)
        )
          return;
        if (!opener || document.querySelector("dialog[open]")) return;
        if (opener.getClientRects().length) opener.focus();
        else if (opener.matches(".options-trigger, .top a"))
          focusNavigation(null, view() === "lesson" ? "set" : "home");
      }),
    );
  document.addEventListener("keydown", (e) => {
    if (el("ocenomat-view").hidden) return;
    if (view() === "editor" && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (!saving && !document.querySelector("dialog[open]")) el("editor-form").requestSubmit();
    }
  });
  window.addEventListener("beforeunload", (e) => {
    if (isDirty()) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  return {
    enter: enterTool,
    canLeave,
    leave: leaveOcenomat,
    isSaving: () => saving,
    isDirty,
    discardDraft: clearDraft,
    isEditing: () => view() === "editor",
    isOpening: () => opening,
    publish(next: CabinetState, visible: boolean) {
      const focused = document.activeElement;
      const restoreFocus = visible && focused && el("ocenomat-view").contains(focused);
      setState(next);
      el("app-error").hidden = true;
      if (visible && view() === "lesson") {
        const machine = next.machines.find(({ id }) => id === selectedId());
        const first = machine?.round?.boxes[0];
        if (!machine || !first) {
          if (!machine) selectSet(null);
          showView("library", restoreFocus ? "library-title" : undefined);
          return;
        }
        lockerTurnPicker.show(machine.id, first.id);
      }
      flush();
      if (restoreFocus && !focused.isConnected)
        el(view() === "lesson" ? "lesson-title" : "library-title").focus({ preventScroll: true });
    },
  };
}
/** Edit the set currently open in the lesson. */
function editActiveLesson() {
  const id = selectedId();
  if (id) void editSavedSet(id);
}
/** Ask before discarding the draft; an open confirmation keeps control until it closes. */
async function canLeave() {
  if (saving || confirmResolver) return false;
  if (view() !== "editor") return true;
  if (
    isDirty() &&
    !(await askConfirm(
      "Odrzucić zmiany?",
      "Zmiany w tym zestawie nie zostały zapisane.",
      "Odrzuć zmiany",
      true,
    ))
  )
    return false;
  await refreshEditorSave();
  return true;
}

/** Clear Ocenomat's view after the route change is approved. */
function leaveOcenomat() {
  clearDraft();
  el("ocenomat-view")
    .querySelectorAll<HTMLDialogElement>("dialog[open]")
    .forEach((dialog) => dialog.close());
  showView("library");
}
