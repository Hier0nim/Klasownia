import { saveState, setSaveState, saveNotices } from "./save-state.ts";
import { classForm, type ClassAction } from "../features/sync/replica/class-actions.ts";
import type { Action } from "../features/sync/replica/commands.ts";
import { createSignal, flush, For, Show } from "solid-js";
import { render as renderSolid, type JSX } from "@solidjs/web";
import {
  Button,
  DialogFrame,
  FormMessage,
  type DialogAction,
  type DialogProblem,
} from "../ui/controls.tsx";
import { installBackdrop } from "../ui/backdrop.ts";
import { guardDraft, hasDialogDraft, requestDismiss, trackDraft } from "../ui/dismiss.ts";
import { createTurnSettings } from "../features/ocenomat/turn-settings.ts";
import { TurnSettings } from "../features/ocenomat/turn-settings-view.tsx";
import {
  pickStudent,
  advancePickerTurn,
  makePickerQueue,
  deferPickerTurn,
  updateAttendance,
} from "../features/losik/turns.ts";
import { id, initialGame } from "./storage.ts";
import { enrolled, persistence, recheckStorage } from "./browser-storage.ts";
import { watchTabSaves } from "./tab-sync.ts";
import { tools, type Tool } from "./tools.ts";
import { mountLibrary } from "../features/activities/library.tsx";
import { Attendance } from "../features/classes/attendance.tsx";
import { createAttendance } from "../features/classes/attendance-model.ts";
import { RosterEditor } from "../features/classes/roster-editor.tsx";
import {
  canEditRoster,
  readRoster,
  refreshedStudents,
  uniqueStudentIds,
} from "../features/classes/roster-model.ts";
import { updateTimer } from "../features/cyk/timing.ts";
import { createTimerCommands } from "../features/cyk/commands.ts";
import { changeGameClass, quickTeams, replayDraft } from "../features/gramy/draft.ts";
import { createGameCommands } from "../features/gramy/commands.tsx";
import { animateDraw } from "../features/losik/roulette.ts";
import { mountTeamEditor } from "../features/teams/team-editor.tsx";
import { expireMatchClocks, pauseGameClocks, saveMatchTeams } from "../features/gramy/session.ts";
import {
  activityIndex,
  activityRecord,
  activateActivity,
  activityLabels,
  activityName,
  classLaunch,
  classRoster,
  newLessonRoster,
  type RosterEntry,
  hasActivity,
  copyDivision,
  gameDraft,
  isActivityTool,
  type Activity,
  type ActivityTool,
} from "../features/activities/model.ts";
import { focusNavigation, type ToolNavigation } from "./navigation.ts";
import { mountRoute, type RouteSnapshot } from "./routes.tsx";
import {
  drawDivision,
  dropsPinnedTeam,
  updateDivisionAttendance,
} from "../features/teams/division-model.ts";
import { requireId, requireElement } from "../ui/dom.ts";
import type { LockerSession, Roster, Student, Team, Workspace } from "./workspace-schema.ts";
import type { initialize as initializeOcenomat } from "../features/ocenomat/ocenomat.tsx";

/** Read the text produced by a native form control. @param data Submitted form. @param key Control name. */
function formText(data: FormData, key: string) {
  const value = data.get(key);
  return typeof value === "string" ? value : "";
}

/** Return the focused HTML control, if there is one. */
function activeControl() {
  const element = document.activeElement;
  return element instanceof HTMLElement ? element : null;
}

const { workspace } = persistence;
const state = workspace.state;
const [classListChanged, notifyClassList] = createSignal(undefined, { equals: false });
let board = false;
let currentPage: Tool | "home" = "home";
let previousBoardFocus: HTMLElement | null = null;
let requestedFullscreen = false;
/** Status shown when the browser keeps a projected view inside its window. */
const boardWindowNotice = "Pełny ekran jest niedostępny. Tablica działa w oknie.";
let toastTimeout: ReturnType<typeof setTimeout> | undefined;
let feedbackFrame = 0;
let dialogAction: DialogAction | null = null;
let dialogUsesWorkspaceSave = true;
let dialogCompletion: {
  intent?: Action;
  message?: string;
  resetForm?: () => void;
  focusAfterSave?: string;
  afterSave?: () => void;
};
let submittingForm: HTMLElement | null = null;
const [dialogMessage, setDialogMessage] = createSignal("");
const [dialogProblem, setDialogProblem] = createSignal<DialogProblem>();
const [confirmingReload, setConfirmingReload] = createSignal(false);
const [timerSaveResult, setTimerSaveResult] = createSignal<keyof typeof saveNotices>("saved");
const [savingTimerSettings, setSavingTimerSettings] = createSignal(false);
let dialogOpener: HTMLElement | null = null;
let disposeDialog: (() => void) | null = null;
let main: HTMLElement;
let dialog: HTMLDialogElement;
let status: HTMLElement;
let route: ReturnType<typeof mountRoute> | null = null;
let routeActivity: string | undefined;
const [now, setNow] = createSignal(Date.now());
let ocenomat: ReturnType<typeof initializeOcenomat>;
let navigation: ToolNavigation;
let decidingRoute = false;
let renderedHash = location.hash;
let renderedEntry = window.navigation?.currentEntry?.key;
let teamDestination: Workspace["teamDestination"];

/** Direct controls mutate the displayed model. Refuse local-only actions before that happens. */
function localOnly() {
  if (enrolled) announce(saveNotices.unsupported);
  return !enrolled;
}

/** Save the workspace in this browser and expose a storage failure in the footer. */
async function save(action?: Action) {
  const result = await workspace.save(action);
  if (result === "unsupported") {
    publishWorkspace();
    if (currentPage === "ocenomat") ocenomat.publish(persistence.cabinet.state, true);
  }
  recheckStorage();
  reportSave(result);
  return result;
}

function reportSave(result: keyof typeof saveNotices) {
  if (saveState() === result) return;
  setSaveState(result);
  if (result !== "saved") announce(saveNotices[result]);
}
/** Leave a blank frame so a repeated result produces a new live region update. */
function describeResult(message: string) {
  const feedback = requireId("activity-feedback");
  cancelAnimationFrame(feedbackFrame);
  feedback.textContent = "";
  feedbackFrame = requestAnimationFrame(() => {
    feedbackFrame = requestAnimationFrame(() => {
      feedback.textContent = message;
    });
  });
}
/** Show a warning or a change that needs visible confirmation. */
function announce(message: string) {
  clearTimeout(toastTimeout);
  status.hidden = false;
  status.textContent = message;
  toastTimeout = setTimeout(() => {
    status.hidden = true;
  }, 3400);
}
/** Find an active or archived class by key. */
function findClass(key?: string) {
  return state.classes.find((entry) => entry.id === key);
}

/** Publish a new list for the class route. Persistence reads the same workspace list. */
function replaceClasses(classes: typeof state.classes) {
  state.classes = classes;
  notifyClassList(undefined);
}
/** Return the current participation snapshot for the named tool. */
function source(tool: string, draft = state): Roster {
  return draft.sources[tool] || { classId: "", students: [], excluded: [], label: "" };
}
/** Return the included students from the named tool's current snapshot. */
function participants(tool: string, draft = state) {
  const list = source(tool, draft);
  return list.students.filter((student) => !list.excluded.includes(student.id));
}
/** Reset game rules, but keep draw and division settings. @param key New activity ID. */
function freshActivity<K extends ActivityTool>(
  tool: K,
  key: string,
  name?: string,
  roster?: Roster,
  draft?: Workspace,
): Activity<K>;
function freshActivity(
  tool: ActivityTool,
  key: string,
  name = "",
  roster?: Roster,
  draft = state,
): Activity {
  const data =
    tool === "gramy"
      ? initialGame()
      : tool === "sklady"
        ? { ...draft.groups, teams: [], locked: [] }
        : { ...draft.picker, drawn: [], queue: [], served: [], current: "" };
  return { id: key, name, data, roster };
}

/** Pause running matches before switching to another saved tournament. */
function switchActivity(tool: ActivityTool, next: Activity, draft = state) {
  const current = activityRecord(draft, tool);
  if (current.id === next.id) return false;
  if (tool === "gramy" && draft.game.stage === "live") {
    pauseGameClocks(draft.game, true);
    draft.game.stage = "paused";
  }
  // Shared selection keeps the outgoing server row even if the library hides blank drafts.
  activateActivity(draft, tool, next, !!enrolled || hasActivity(current));
  return true;
}

/** Reuse the linked lesson when possible. A blank draft can take a roster without switching lessons. */
function setSource(tool: ActivityTool, entry: RosterEntry) {
  const selected = applySource(tool, entry, state);
  if (enrolled && !selected) return announce(saveNotices.unsupported);
  commit(selected ? { kind: "select", tool, id: selected.id } : undefined);
}

function applySource(tool: ActivityTool, entry: RosterEntry, draft: Workspace) {
  const roster = classRoster(entry);
  const current = activityRecord(draft, tool);
  const blank = !current.roster?.students.length;
  const existing =
    entry.id &&
    activityIndex(draft, tool).saved.find(
      (record) => !record.archived && record.roster?.classId === entry.id,
    );
  const populate = blank && entry.students.length && (current.name || !existing);
  // Selecting a saved lesson is atomic. Replacing the current roster or creating a lesson is not.
  if (enrolled && (!existing || populate || (tool === "gramy" && draft.game.stage === "live")))
    return;
  if (populate) draft.sources[tool] = roster;
  else switchActivity(tool, existing || freshActivity(tool, id(), "", roster, draft), draft);
  return existing || undefined;
}

/** Release the previous view even if its native close event is still queued. */
function clearDialog() {
  disposeDialog?.();
  disposeDialog = null;
  dialogAction = null;
  resetDialogSave();
  dialog.classList.remove("team-dialog");
  dialog.setAttribute("aria-labelledby", "dialog-title");
}

function prepareDialog() {
  if (!dialog.open) dialogOpener = activeControl();
  clearDialog();
}

/** Open the tool's lesson library. @param classFilter Limit the initial list to a class, if supplied. */
function showActivities<K extends ActivityTool>(tool: K, classFilter?: string) {
  const index = () => activityIndex(state, tool);
  const [creationStatus, setCreationStatus] = createSignal<string | null>("");

  /** Keep the existing lesson visible until the new selection and its history commit. */
  async function saveLesson(next: Activity) {
    if (submittingForm) return;
    const owner = requireElement(".dialog-layout", dialog);
    setCreationStatus(null);
    const result = await whileSubmitting(owner, async () => {
      // A queued class or settings edit can replace parts of state when it commits.
      if (persistence.hasPendingWrite() && (await persistence.hasNewerSave())) return "stale";
      if (!dialog.open || !dialog.contains(owner)) return;
      const draft = structuredClone(state);
      switchActivity(tool, next, draft);
      return workspace.saveProposal(draft);
    });
    if (!result) return;
    if (result === "saved") {
      // A tick during the write already queued clock settlement and played any cue.
      updateTimer(state.timer, now());
      expireMatchClocks(state.game, now());
      publishSavedWorkspace(persistence.cabinet.state);
      if (dialog.contains(owner)) dialog.close();
      return;
    }
    setCreationStatus(
      result === "stale"
        ? newerSaveConflict + " Zamknij okno, aby sprawdzić nowszy zapis."
        : result === "unavailable"
          ? formSaveFailed
          : saveNotices[result],
    );
  }

  prepareDialog();
  disposeDialog = mountLibrary(dialog, {
    tool,
    classFilter,
    classes: state.classes,
    records: () => [activityRecord(state, tool), ...index().saved].filter(hasActivity),
    current: () => index().active.id,
    live: () => tool === "gramy" && state.game.stage === "live",
    canCopy: () => tool === "sklady" && state.groups.teams.length > 0,
    close: () => requestDismiss(dialog),
    creationStatus,
    resetCreation: () => setCreationStatus(""),
    create: (filter) =>
      enrolled ? setCreationStatus(saveNotices.unsupported) : newActivity(tool, filter, saveLesson),
    copy() {
      if (tool !== "sklady") return;
      const current = activityRecord(state, "sklady");
      const base = activityName(tool, current) + " (kopia)";
      const names = new Set(
        [current, ...index().saved].map((record) => activityName(tool, record)),
      );
      let name = base;
      let number = 2;
      while (names.has(name)) name = base + " " + number++;
      void saveLesson(copyDivision(current, id(), name));
    },
    open(record) {
      if (
        enrolled &&
        record.id !== index().active.id &&
        tool === "gramy" &&
        state.game.stage === "live"
      ) {
        setCreationStatus(saveNotices.unsupported);
        return;
      }
      const changed = switchActivity(tool, record);
      dialog.close();
      if (changed) commit({ kind: "select", tool, id: record.id });
    },
    rename(form, key, name, saved, reload) {
      const draft = structuredClone(state);
      const record = activityRecord(draft, tool, key);
      if (!record) return;
      if (key === index().active.id) activityIndex(draft, tool).active.name = name;
      else record.name = name;
      void runDialogSave(
        form,
        () => saveDialogProposal(draft, reload, { kind: "rename", tool, id: key }),
        saved,
      );
    },
    renameActions: (cancel) => (
      <DialogSaveActions
        submit="Zapisz"
        cancel={() => {
          if (!guardDraft(dialog, cancel)) cancel();
        }}
      />
    ),
    resetRename: resetDialogSave,
    archive(record) {
      if (enrolled && record.id === index().active.id) {
        setCreationStatus(saveNotices.unsupported);
        return;
      }
      if (record.id === index().active.id) switchActivity(tool, freshActivity(tool, id()));
      const archived = activityRecord(state, tool, record.id);
      if (archived) archived.archived = true;
      commit({ kind: "archive", tool, id: record.id });
    },
    remove(record) {
      const library = index();
      library.saved = library.saved.filter((item) => item.id !== record.id || !item.archived);
      commit({ kind: "deleteLesson", tool, id: record.id });
    },
    restore(record) {
      delete record.archived;
      commit({ kind: "archive", tool, id: record.id });
    },
  });
  showDialog();
}

/** Include history when numbering a new lesson. */
function nextActivityName(tool: ActivityTool, roster?: Roster) {
  const records = [activityRecord(state, tool), ...activityIndex(state, tool).saved];
  const base = roster?.label || activityLabels[tool].defaultName;
  const names = new Set(records.filter(hasActivity).map((record) => activityName(tool, record)));
  let number = 2;
  let name = base;
  while (names.has(name)) name = base + " (" + number++ + ")";
  return name;
}

/** New games use only an explicitly selected class. Draws and divisions can reuse their list. */
function newActivity(tool: ActivityTool, filter?: string, saveLesson?: (next: Activity) => void) {
  const previous = tool === "gramy" ? undefined : state.sources[tool];
  const roster = newLessonRoster(state.classes, previous, filter);
  const next = freshActivity(tool, id(), nextActivityName(tool, roster), roster);
  if (tool !== "gramy" && saveLesson) return saveLesson(next);
  switchActivity(tool, next);
  if (dialog.open) dialog.close();
  commit();
}
/** Populate the tool with an updated copy of its class at the teacher's request. */
function refreshSource(tool: ActivityTool) {
  const list = state.sources[tool];
  if (!list) return;
  if (
    tool === "gramy" &&
    (state.game.stage !== "setup" || state.game.teams.length || !hasRosterChange(list))
  )
    return;
  const entry = findClass(list.classId);
  if (!entry || entry.archived) return;
  if (
    tool === "sklady" &&
    (state.groups.teams.length || state.groups.locked.length) &&
    !localOnly()
  )
    return;
  const students = refreshedStudents(entry.students, list.students);
  if (!students) return showRosterWarning();
  list.students = students;
  list.label = entry.name;
  list.excluded = list.excluded.filter((key) =>
    list.students.some((student) => student.id === key),
  );
  // Refresh removes its own button. Keep the keyboard in the open setup section.
  if (tool === "gramy") requireId("tournament-class").focus();
  if (tool === "sklady") adjustGroupAttendance();
  if (tool === "losik") updateAttendance(state.picker, participants(tool));
  save({ kind: "refresh", tool });
  render();
  describeResult("Odświeżono listę uczestników.");
}
/** Return true if a tool's class has newer roster data. */
function hasRosterChange(list: Roster) {
  const entry = findClass(list.classId);
  return (
    !!entry &&
    !entry.archived &&
    (list.label !== entry.name ||
      JSON.stringify(list.students.filter((student) => !student.temporary)) !==
        JSON.stringify(entry.students))
  );
}
/** Open a native modal; a submit label supplies a form and its cancel action. */
function openDialog(
  title: string,
  content: () => JSX.Element,
  submit?: string,
  action: DialogAction | null = null,
  saveScope: "workspace" | "item" = "workspace",
  { changed, ...completion }: typeof dialogCompletion & { changed?: () => boolean } = {},
) {
  prepareDialog();
  dialogAction = action;
  dialogUsesWorkspaceSave = saveScope === "workspace";
  dialogCompletion = completion;
  disposeDialog = renderSolid(() => {
    const frame = (
      <DialogFrame
        dismissible
        id="dialog-title"
        title={title}
        actions={<DialogSaveActions submit={submit} cancel={() => requestDismiss(dialog)} />}
      >
        {content()}
      </DialogFrame>
    );
    return submit ? <form>{frame}</form> : <div class="dialog-layout">{frame}</div>;
  }, dialog);
  if (submit) trackDraft(requireElement<HTMLFormElement>("form", dialog), changed);
  showDialog();
}

/** Focus the heading on phones without bringing up the on-screen keyboard. */
function showDialog() {
  const heading = requireElement("h2", dialog);
  const field = dialog.querySelector<HTMLElement>("[autofocus]");
  const initial = matchMedia("(max-width: 600px)").matches ? heading : (field ?? heading);
  if (initial === heading) {
    field?.removeAttribute("autofocus");
    heading.setAttribute("autofocus", "");
  }
  if (!dialog.open) dialog.showModal();
  initial.focus({ preventScroll: true });
}

function resetDialogSave() {
  setDialogMessage("");
  setDialogProblem(undefined);
  setConfirmingReload(false);
}

function DialogSaveActions(props: { submit?: string; cancel: () => void }) {
  return (
    <>
      <FormMessage
        id="dialog-save-message"
        message={confirmingReload() ? "Niezapisane zmiany przepadną." : dialogMessage()}
      />
      <Show
        when={confirmingReload()}
        fallback={
          <>
            <Button onClick={props.cancel} data-testid="dialog-cancel">
              {props.submit ? "Anuluj" : "Zamknij"}
            </Button>
            <Show when={dialogProblem()}>
              <Button
                id="dialog-load-save"
                data-testid="dialog-reload"
                onClick={confirmDialogReload}
              >
                Wczytaj nowszy zapis
              </Button>
            </Show>
            {props.submit && (
              <Button
                variant="primary"
                type="submit"
                aria-disabled={dialogProblem() ? "true" : undefined}
                data-testid="dialog-submit"
                aria-describedby={dialogMessage() ? "dialog-save-message" : undefined}
              >
                {props.submit}
              </Button>
            )}
          </>
        }
      >
        <Button
          id="dialog-keep-draft"
          data-testid="dialog-keep-draft"
          variant="text"
          onClick={keepDialogDraft}
        >
          Wróć do zmian
        </Button>
        <Button variant="danger" onClick={reloadDialog} data-testid="dialog-discard-draft">
          Odrzuć zmiany i wczytaj
        </Button>
      </Show>
    </>
  );
}
function confirmDialogReload() {
  setConfirmingReload(true);
  flush();
  requireId("dialog-keep-draft").focus();
}

function keepDialogDraft() {
  setConfirmingReload(false);
  flush();
  requireId("dialog-load-save").focus();
}

async function reloadDialog() {
  const problem = dialogProblem();
  const form = requireId("dialog-keep-draft").closest("form");
  if (!problem || !form || submittingForm) return;
  const replace = await whileSubmitting(form, problem.reload);
  if (replace) {
    resetDialogSave();
    replace();
  } else {
    setDialogMessage(
      persistence.hasUnsavedWorkspace()
        ? "Zamknij formularz, aby zdecydować, co zrobić z pozostałymi niezapisanymi zmianami."
        : "Nie udało się wczytać zapisu. Spróbuj ponownie.",
    );
    keepDialogDraft();
  }
}

/** Reopen the class form against the latest save after the teacher discards its draft. */
async function reloadClass(key?: string) {
  const form = submittingForm;
  const updated = await adoptWorkspaceSave(() =>
    Boolean(form && dialog.open && dialog.contains(form)),
  );
  if (!updated) return false as const;
  return () => {
    if (key && !findClass(key)) {
      dialog.close();
      announce("Tej klasy nie ma w nowszym zapisie.");
    } else if (
      key &&
      isActivityTool(currentPage) &&
      (findClass(key)?.archived ||
        source(currentPage).classId !== key ||
        (currentPage === "gramy" && state.game.stage !== "setup"))
    ) {
      dialog.close();
    } else editClass(key);
  };
}

/** Leave ambiguous legacy data intact and keep the backup action available. */
function blockedRoster(students: Student[], className?: string) {
  if (canEditRoster(students, className)) return false;
  showRosterWarning();
  return true;
}

function showRosterWarning() {
  openDialog("Nie można edytować listy", () => (
    <p data-testid="roster-warning">
      Lista zawiera powtórzone identyfikatory, puste imiona lub tekst, którego nie można wyświetlić
      w jednym wierszu. Dane pozostały bez zmian. Możesz pobrać kopię zapasową.
    </p>
  ));
}

/** Edit a saved class or start a new one, optionally from a tool's roster. */
function editClass(key?: string, tool?: ActivityTool) {
  const entry = findClass(key);
  const list = tool ? source(tool) : null;
  const initial = entry?.students || list?.students || [];
  if (blockedRoster(initial, entry?.name)) return;
  const saveAsClass = !entry && list ? "Zapisz jako klasę" : null;
  openDialog(
    entry ? "Edytuj klasę" : (saveAsClass ?? "Dodaj klasę"),
    () => (
      <RosterEditor
        className={entry?.name ?? ""}
        students={initial}
        note={
          entry && currentPage !== "klasy"
            ? "Edytujesz zapisaną klasę. Trwające zajęcia zachowają dotychczasową listę."
            : undefined
        }
      />
    ),
    entry ? "Zapisz zmiany" : (saveAsClass ?? "Zapisz klasę"),
    (data, draft) => {
      const students = readRoster(data, initial, list ? "promote" : "edit");
      if (!students) return "Sprawdź imiona na liście.";
      const value = formText(data, "class-name");
      const name = value === entry?.name ? value : value.trim();
      if (!name || !students.length) return "Wpisz nazwę i co najmniej jedno imię.";
      const next = { ...entry, id: entry?.id ?? id(), name, students };
      if (!list || entry) {
        return saveClassChange(next.id, entry, next, undefined, classForm(entry, next)).then(
          (result) =>
            result === "stale"
              ? { message: newerSaveConflict, reload: () => reloadClass(key) }
              : result === "saved"
                ? ""
                : saveNotices[result],
        );
      }
      draft.classes.push(next);
      // Link the class without changing this lesson's roster or teams.
      if (tool && draft.sources[tool]) {
        draft.sources[tool].classId = next.id;
        draft.sources[tool].label = name;
      }
      return "";
    },
    list && !entry ? "workspace" : "item",
    {
      message: entry ? "Zapisano zmiany." : "Zapisano klasę.",
      focusAfterSave: !entry && !list && !state.classes.length ? "#add-class" : undefined,
    },
  );
}

const newerSaveConflict = "W innej karcie zapisano nowsze dane. Nie zapisano zmian.";
const formSaveFailed = "Nie udało się zapisać. Spróbuj ponownie.";

/** Publish a single saved class or leave the originating editor unchanged on conflict. */
async function saveClassChange(
  key: string,
  before: (typeof state.classes)[number] | undefined,
  after: (typeof state.classes)[number] | undefined,
  notice?: string,
  action?: ClassAction,
) {
  const result = await workspace.saveClass(key, before, after, action);
  recheckStorage();
  if (result === "saved") {
    replaceClasses(state.classes);
    if (isActivityTool(currentPage)) render();
    if (notice) announce(notice);
  }
  return result;
}

async function toggleClassArchive(key: string) {
  const entry = findClass(key);
  if (!entry) return;
  const classRoute = route;
  const archived = !entry.archived;
  const result = await saveClassChange(
    key,
    entry,
    { ...entry, archived },
    archived ? "Przeniesiono klasę do archiwum." : "Przywrócono klasę.",
  );
  if (result !== "saved") announce(result === "stale" ? newerSaveConflict : saveNotices[result]);
  else if (route === classRoute && !document.querySelector("dialog[open]"))
    requireId("add-class").focus();
}

function inspectClass(key: string) {
  const entry = findClass(key);
  if (!entry) return;
  openDialog(entry.name, () => (
    <ul class="class-preview">
      <For each={entry.students}>
        {(student) => <li data-testid="class-student">{student.name}</li>}
      </For>
    </ul>
  ));
}

function removeClass(key: string) {
  const entry = findClass(key);
  if (!entry?.archived) return;
  openDialog(
    "Usunąć klasę „" + entry.name + "”?",
    () => <p>Usuniesz listę klasy. Zapisane lekcje zachowają swoje składy i wyniki.</p>,
    "Usuń klasę",
    async () => {
      const result = await saveClassChange(key, entry, undefined, "Usunięto klasę.", {
        kind: "deleteClass",
        classId: key,
      });
      return result === "saved" ? "" : result === "stale" ? newerSaveConflict : saveNotices[result];
    },
    "item",
    { focusAfterSave: state.classes.length === 1 ? "#add-class" : undefined },
  );
}

/** Reopen the class's lessons if present; otherwise start with its current roster. */
function launchClass(key: string, tool: ActivityTool) {
  const entry = findClass(key);
  if (!entry) return;
  const launch = classLaunch(state, tool, key);
  if (launch === "library") {
    location.hash = "/" + tool;
    showActivities(tool, key);
    return;
  }
  if (!localOnly()) return;
  const roster = classRoster(entry);
  if (launch === "populate") {
    // An ID-only draft can still contain stale draws or locks from an imported save.
    const current = activityRecord(state, tool);
    Object.assign(current.data, freshActivity(tool, current.id).data);
    state.sources[tool] = roster;
  } else if (tool === "gramy") {
    switchActivity(tool, {
      id: id(),
      name: nextActivityName(tool, roster),
      roster,
      data: initialGame(),
    });
  } else switchActivity(tool, freshActivity(tool, id(), "", roster));
  commit();
  location.hash = "/" + tool;
}

/** Only a new list changes the active lesson. Edits keep its source link and attendance. */
function openRoster(tool: "losik" | "sklady", editing: boolean) {
  const list = editing ? source(tool) : undefined;
  if (list) {
    const entry = findClass(list.classId);
    if (entry && !entry.archived) return editClass(entry.id);
    if (blockedRoster(list.students)) return;
  }
  const initial = list?.students ?? [];
  openDialog(
    editing ? "Edytuj listę" : "Nowa lista",
    () => (
      <RosterEditor
        students={initial}
        note={editing ? "Zmiany dotyczą tylko tych zajęć." : undefined}
      />
    ),
    editing ? "Zapisz zmiany" : "Użyj listy",
    (data, draft) => {
      const students = readRoster(data, initial, "edit");
      if (!students) return "Sprawdź imiona na liście.";
      if (!students.length) return "Wpisz co najmniej jedno imię.";
      if (editing) {
        const roster = draft.sources[tool];
        roster.students = students;
        const ids = new Set(students.map((student) => student.id));
        roster.excluded = roster.excluded.filter((key) => ids.has(key));
        const present = participants(tool, draft);
        if (tool === "losik") updateAttendance(draft.picker, present);
        else updateDivisionAttendance(draft.groups, present);
        return "";
      }
      const records = [activityRecord(draft, tool), ...activityIndex(draft, tool).saved];
      const labels = new Set(records.map((record) => record.roster?.label));
      let label = "Lista jednorazowa";
      let number = 2;
      while (labels.has(label)) label = "Lista jednorazowa " + number++;
      if (enrolled) return saveNotices.unsupported;
      applySource(tool, { name: label, students }, draft);
      return "";
    },
    "workspace",
    // Creating a list replaces the opener with a button inside a collapsed chooser.
    {
      intent: editing ? { kind: "participants", tool } : undefined,
      focusAfterSave: editing ? undefined : `#participants-${tool} > summary`,
    },
  );
}
/** Edit this lesson only. An empty selection keeps the roster but excludes everyone. */
function editParticipants(tool: ActivityTool) {
  const list = state.sources[tool];
  if (!list) return;
  const attendance = createAttendance(
    list.students,
    new Set(participants(tool).map((student) => student.id)),
  );
  if (!attendance) {
    openDialog("Nie można zmienić obecności", () => (
      <p data-testid="attendance-warning">
        Lista zawiera powtórzone identyfikatory. Dane pozostały bez zmian. Możesz pobrać kopię
        zapasową.
      </p>
    ));
    return;
  }
  openDialog(
    "Obecność",
    () => <Attendance draft={attendance} />,
    "Zapisz zmiany",
    (_, draft) => {
      const choices = attendance.read();
      if (!choices) return null;
      const list = draft.sources[tool];
      list.excluded = list.students
        .filter((student) => !choices.present.has(student.id))
        .map((student) => student.id);
      list.students.push(...choices.added);
      if (tool === "losik") updateAttendance(draft.picker, participants(tool, draft));
      if (tool === "sklady") updateDivisionAttendance(draft.groups, participants(tool, draft));
      return "";
    },
    "workspace",
    {
      intent: { kind: "attendance", tool },
      changed: attendance.changed,
      message: "Zapisano uczestników.",
    },
  );
}
/** Generate balanced teams from active students, retaining valid locked placements. */
function drawGroups(form: HTMLFormElement, submitter: HTMLElement | null) {
  const opener = activeControl();
  const quantity = requireElement<HTMLInputElement>("input[type=number]", form);
  const value = quantity.value;
  // A later edit, navigation or dialog owns focus while the write is pending.
  function afterSave() {
    if (
      !quantity.isConnected ||
      quantity.value !== value ||
      location.hash !== renderedHash ||
      document.querySelector("dialog[open]") ||
      activeControl() !== opener ||
      (opener !== submitter && opener !== quantity && opener !== document.body)
    )
      return;
    form.dispatchEvent(new Event("division-saved"));
  }

  const students = participants("sklady");
  if (dropsPinnedTeam(state.groups, students)) {
    openDialog(
      "Odpiąć miejsca w usuwanych drużynach?",
      () => (
        <p data-testid="division-pin-warning">
          Osoby z usuwanych drużyn trafią do nowych składów. Pozostałe przypięcia zostaną zachowane.
        </p>
      ),
      "Odepnij i losuj",
      (_, draft) => {
        drawDivision(draft.groups, participants("sklady", draft));
        return "";
      },
      "workspace",
      { message: "Wylosowano składy.", afterSave },
    );
    return;
  }
  if (!drawDivision(state.groups, students)) return;
  void commit().then((result) => {
    if (result === "saved") afterSave();
  });
  describeResult("Wylosowano składy.");
}
/** Update drawn teams after an attendance change without reshuffling their members. */
function adjustGroupAttendance() {
  updateDivisionAttendance(state.groups, participants("sklady"));
}

/** Open the team editor. @param forGame Edit Gramy teams instead of the current division. */
function editTeams(forGame = false) {
  const groups = state.groups;
  const game = state.game;
  const teams = forGame ? game.teams : groups.teams;
  // Moves address a pupil by ID across the entire editable lineup, not across snapshots.
  if (!uniqueStudentIds(teams.flatMap((team) => team.members))) return showRosterWarning();
  prepareDialog();
  dialog.classList.add("team-dialog");
  dialog.setAttribute("aria-labelledby", "team-dialog-title");
  const tool = forGame ? "gramy" : "sklady";
  const lesson = activityIndex(state, tool).active.id;
  const initial: Team[] = teams.length
    ? teams
    : [1, 2].map((number) => ({ name: "Drużyna " + number, members: [] }));
  disposeDialog = mountTeamEditor(dialog, {
    mode: forGame ? "session" : "groups",
    structure: forGame && game.stage === "setup",
    teams: initial.map((team, index) => ({ ...team, color: team.color ?? index })),
    locked: forGame ? [] : groups.locked,
    newId: id,
    saveActions: (label) => (
      <DialogSaveActions submit={label} cancel={() => requestDismiss(dialog)} />
    ),
    save(form, teams, locks) {
      const draft = structuredClone(state);
      // A live fixture references stable team indices, so only setup can change the team count.
      if (forGame) {
        const game = draft.game;
        for (const match of game.matches.filter((match) => match.done)) saveMatchTeams(game, match);
        game.teams = teams;
      } else {
        const list = draft.sources.sklady;
        if (!list) return;
        const existing = new Set(list.students.map((student) => student.id));
        const added = teams.flatMap((team) =>
          team.members.filter((member) => !existing.has(member.id)),
        );
        list.students.push(...added);
        locks.push(...added.map((member) => member.id));
        draft.groups.locked = locks;
        draft.groups.teams = teams;
      }
      void runDialogSave(
        form,
        () =>
          saveDialogProposal(
            draft,
            () => {
              if (activityIndex(state, tool).active.id === lesson) editTeams(forGame);
              else dialog.close();
            },
            { kind: "teams", tool },
          ),
        () => {
          dialog.close();
          describeResult(forGame ? "Zapisano drużyny." : "Zapisano składy.");
        },
      );
    },
  });
  showDialog();
}

/** Draw the next person in the standalone Losik tool. */
function drawPerson() {
  const students = participants("losik");
  pickStudent(state.picker, students);
  commit({ kind: "draw" });
  const winner = students.find((student) => student.id === state.picker.current)?.name;
  animateDraw(
    main.querySelector(".draw-result"),
    students.map((student) => student.name),
    winner,
  );
}

/** Saved turns are keyed by set. A new round keeps the roster and mode and clears turn progress. */
let lockerSession: LockerSession | undefined;
const [displayedLockerTurns, setDisplayedLockerTurns] = createSignal<LockerSession>();

/** Keep the lookup independent of prototype keys from set IDs. */
function bindLockerSessions() {
  const sessions = Object.assign(
    Object.create(null) as Record<string, LockerSession>,
    state.lockerSessions,
  );
  state.lockerSessions = sessions;
  return sessions;
}
let lockerSessions = bindLockerSessions();

/** Select the turns for this set. @param roundId ID of the first locker, regenerated in each round. */
function showLockerTurns(setId: string, roundId: string) {
  const previous = lockerSessions[setId];
  lockerSession =
    previous?.roundId === roundId
      ? previous
      : {
          ...previous,
          rosterKey: previous?.rosterKey ?? "",
          students: previous?.students ?? [],
          mode: previous?.mode ?? "single",
          roundId,
          drawn: [],
          queue: [],
          served: [],
          current: "",
        };
  lockerSessions[setId] = lockerSession;
  renderLockerTurns();
}

/** Open the optional Losik setup for the current cabinet. */
function configureLockerTurns() {
  if (!lockerSession) return;
  const session = lockerSession;
  const setId = Object.keys(lockerSessions).find((key) => lockerSessions[key] === session);
  if (!setId) return;
  const settings = createTurnSettings(session, state, participants("losik"));
  openDialog(
    "Kto wybiera skrytkę?",
    () => <TurnSettings settings={settings} />,
    "Zapisz zmiany",
    (_, draft) => settings.apply(draft.lockerSessions?.[setId]),
    "workspace",
    { changed: settings.changed, intent: { kind: "turn", setId } },
  );
}

/** Publish the turn strip and restore focus if its active button disappears. */
function renderLockerTurns() {
  if (!lockerSession) return;
  const host = requireId("lesson-picker");
  const active = activeControl();
  const focused = active && host.contains(active) ? active : null;
  setDisplayedLockerTurns(structuredClone(lockerSession));
  if (!focused) return;
  flush();
  if (host.hidden) requireId("lesson-losik").focus({ preventScroll: true });
  else if (!focused.isConnected)
    (
      host.querySelector<HTMLElement>("#" + CSS.escape(focused.id)) ?? host.querySelector("button")
    )?.focus({ preventScroll: true });
}

/** Show remaining turns from either standalone Losik or Ocenomat. */
function showFullQueue(queue: string[], students: Student[]) {
  const names = new Map(students.map((student) => [student.id, student.name]));
  const remaining = queue.filter((id) => names.has(id));
  openDialog("Kolejka", () => (
    <ol
      class="queue-modal-list"
      data-queue-columns={remaining.length >= 12 ? "" : undefined}
      style={{ "--queue-column-rows": Math.ceil(remaining.length / 2) }}
    >
      <For each={remaining}>
        {(key, index) => (
          <li class="queue-modal-row" aria-current={index() === 0 ? "step" : undefined}>
            <span class="queue-number" aria-hidden="true">
              {index() + 1}
            </span>
            <span data-testid="queue-pupil">{names.get(key)}</span>
            {index() === 0 && <span class="queue-current-label">Teraz</span>}
          </li>
        )}
      </For>
    </ol>
  ));
}

/** A turn can advance without opening or closing a locker. */
function changeLockerTurn(action: "draw" | "next" | "defer") {
  const session = lockerSession;
  if (!session) return;
  if (action === "next") advancePickerTurn(session);
  else if (action === "defer") deferPickerTurn(session.queue);
  else if (session.mode === "queue") {
    session.queue = makePickerQueue(session.students);
    session.served = [];
    session.current = session.queue[0] ?? "";
  } else {
    pickStudent(session, session.students);
  }
  const setId = Object.keys(lockerSessions).find((id) => lockerSessions[id] === session);
  save(setId ? { kind: "turn", setId } : undefined);
  renderLockerTurns();
  if (action === "draw" && session.mode === "single") {
    flush();
    const winner = session.students.find((student) => student.id === session.current)?.name;
    animateDraw(
      requireId("lesson-picker").querySelector(".locker-draw-result"),
      session.students.map((student) => student.name),
      winner,
    );
  }
}

/** Ocenomat uses Losik's roster and draw functions with independent turn history. */
export const lockerTurnPicker = {
  show: showLockerTurns,
  configure: configureLockerTurns,
  session: displayedLockerTurns,
  actions: {
    draw: () => changeLockerTurn("draw"),
    next: () => changeLockerTurn("next"),
    defer: () => changeLockerTurn("defer"),
    queue: () => {
      if (lockerSession) showFullQueue(lockerSession.queue, lockerSession.students);
    },
  },
};

/** Return the teams to the draft that requested them, or start a new tournament. */
function handOffTeams(teams: Team[]) {
  if (!localOnly()) return;
  const origin = gameDraft(state, teamDestination);
  clearTeamDestination();
  if (origin) {
    origin.data.teams = teams;
    state.sources.gramy = structuredClone(source("sklady"));
    save();
    location.hash = "/gramy";
    return;
  }
  const label = activityName("sklady", activityRecord(state, "sklady"));
  const records = [activityRecord(state, "gramy"), ...activityIndex(state, "gramy").saved];
  const names = new Set(records.filter(hasActivity).map((record) => activityName("gramy", record)));
  let name = label;
  let count = 2;
  while (names.has(name)) name = label + " · " + count++;
  const next = freshActivity("gramy", id(), name, structuredClone(source("sklady")));
  next.data.teams = teams;
  switchActivity("gramy", next);
  save();
  location.hash = "/gramy";
}
/** Open Składy for the active Gramy draft and remember where to return the teams. */
function requestGameTeams() {
  if (!localOnly()) return;
  const roster = source("gramy");
  if (roster.classId && source("sklady").classId !== roster.classId) {
    setSource("sklady", { id: roster.classId, name: roster.label, students: roster.students });
  }
  state.teamDestination = activityIndex(state, "gramy").active.id;
  teamDestination = state.teamDestination;
  save();
  location.hash = "/sklady";
}

function clearTeamDestination() {
  const savedHere = !enrolled && teamDestination && teamDestination === state.teamDestination;
  if (savedHere) delete state.teamDestination;
  teamDestination = undefined;
  return savedHere;
}

const timerCommands = createTimerCommands(state.timer, {
  localOnly,
  commit,
  confirm: confirmAction,
  setNow,
  settingsBlocked: () => savingTimerSettings() || timerSaveResult() === "stale",
  savingSettings: savingTimerSettings,
  settingsMessage: () => {
    const result = timerSaveResult();
    if (result === "stale") return newerSaveConflict;
    if (result === "unavailable") return formSaveFailed;
    return result === "saved" ? "" : saveNotices[result];
  },
  async saveSettings(form, apply, restore, intent) {
    const proposal = structuredClone(state);
    apply(proposal.timer);
    const submitted = new FormData(form);
    setSavingTimerSettings(true);
    try {
      const result = await workspace.saveProposal(proposal, intent);
      setTimerSaveResult(result);
      if (result !== "saved") return;
      const edits = [...new FormData(form)].filter(([key, value]) => value !== submitted.get(key));
      publishSavedWorkspace(persistence.cabinet.state);
      if (!form.isConnected) return;
      flush();
      restore();
      for (const [key, value] of edits) {
        const field = form.elements.namedItem(key);
        if (field instanceof HTMLInputElement && typeof value === "string") field.value = value;
      }
    } finally {
      setSavingTimerSettings(false);
      recheckStorage();
    }
  },
});
const routeCallbacks = {
  now,
  timer: timerCommands,
  classList() {
    classListChanged();
    return state.classes;
  },
  classes: {
    add: () => editClass(),
    edit: editClass,
    toggleArchive: toggleClassArchive,
    inspect: inspectClass,
    remove: removeClass,
    launch: launchClass,
  },
  /** Configure the next draw without changing the displayed teams or pins.
   * @param mode Team count or target size. @param value Optional preset for that mode.
   */
  configureGroups(mode: "count" | "size", value?: number) {
    if (value !== undefined) {
      const max = mode === "count" ? 40 : 60;
      if (!Number.isInteger(value) || value < 1 || value > max) return;
      state.groups[mode] = value;
    }
    state.groups.mode = mode;
    commit({ kind: "groupSettings" });
  },
  /** Save the standalone draw mode. @param mode Selected radio option. */
  setPickerMode(mode: "single" | "queue") {
    state.picker.mode = mode;
    commit({ kind: "draw" });
  },
  game: {
    ...createGameCommands(() => state.game, {
      localOnly,
      commit,
      openDialog,
      confirm: confirmAction,
    }),
    /** Save a name without rewriting the setup input. @param name Draft name. */
    rename(name: string) {
      if (!workspace.hasGameLibrary() && !localOnly()) return false;
      const active = activityIndex(state, "gramy").active;
      active.name = name.trim();
      commit({ kind: "rename", tool: "gramy", id: active.id });
      return true;
    },
    /** Copy the selected class to the active tournament. @param classId Class ID, or empty to clear. */
    selectClass(classId: string) {
      if (state.game.stage !== "setup" || source("gramy").classId === classId || !localOnly())
        return;
      const entry = findClass(classId);
      if (classId && (!entry || entry.archived || blockedRoster(entry.students, entry.name)))
        return;
      if (state.game.teams.some((team) => team.members.length)) {
        confirmAction(
          entry ? "Zmienić klasę i wylosować składy?" : "Odłączyć klasę?",
          entry
            ? `Obecnych graczy zastąpią osoby z listy „${entry.name}”. Nazwy drużyn i ustawienia pozostaną bez zmian.`
            : "Gracze zostaną w drużynach. Rozgrywki nie będą przypisane do klasy.",
          entry ? "Zmień i losuj" : "Odłącz klasę",
          (draft) => changeGameClass(draft, entry),
        );
        return;
      }
      changeGameClass(state, entry);
      commit();
    },
    editTeams: () => editTeams(true),
    requestTeams: requestGameTeams,
    quickMatch() {
      if (state.game.stage !== "setup" || state.game.teams.length) return;
      state.game.teams = quickTeams();
      commit({ kind: "quickMatch" });
      flush();
      requireId("game-edit-teams").focus();
    },
    newGame() {
      if (!localOnly()) return;
      if (board) endBoard(false);
      newActivity("gramy");
      flush();
      requireId("game-quick").focus();
    },
    replay() {
      if (state.game.stage !== "finished" || !localOnly()) return;
      if (board) endBoard(false);
      const draft = replayDraft(activityRecord(state, "gramy"));
      switchActivity("gramy", {
        ...draft,
        id: id(),
        name: nextActivityName("gramy", draft.roster),
      });
      commit();
      flush();
      requireId("game-edit-teams").focus();
    },
  },
};

function syncBusy() {
  return (
    decidingRoute ||
    renderedHash !== location.hash ||
    persistence.hasPendingWrite() ||
    ocenomat.isSaving() ||
    ocenomat.isOpening() ||
    ocenomat.isEditing() ||
    Boolean(
      document.querySelector(
        "dialog[open], :popover-open:not(.action-hint), .draw-result[aria-busy], .locker-draw-result[aria-busy]",
      ),
    )
  );
}

/** Check inline settings that have not yet been applied or saved. */
export function hasInlineDraft() {
  if (currentPage === "cyk") {
    const form = document.querySelector<HTMLFormElement>("#timer-form");
    if (!form) return false;
    const settings = new FormData(form);
    return (["work", "workSeconds", "rest", "restSeconds", "rounds"] as const).some((key) => {
      const value = settings.get(key);
      return value !== null && value !== String(state.timer[key]);
    });
  }
  if (currentPage === "sklady") {
    const field = main.querySelector<HTMLInputElement>("#group-form input[type=number]");
    return Boolean(
      field &&
      (!field.validity.valid ||
        field.valueAsNumber !==
          (state.groups.mode === "count" ? state.groups.count : state.groups.size)),
    );
  }
  return currentPage === "gramy" && Boolean(main.querySelector("input[type=number]:invalid"));
}

/** Publish a new workspace without navigating or replaying a local action. */
export function publishWorkspace() {
  const focused = activeControl();
  lockerSessions = bindLockerSessions();
  lockerSession = undefined;
  setDisplayedLockerTurns(undefined);
  notifyClassList(undefined);
  if (
    board &&
    currentPage === "gramy" &&
    state.game.stage !== "live" &&
    state.game.stage !== "paused"
  )
    endBoard(false);
  render();
  if (currentPage === "klasy") {
    flush();
    if (focused && !focused.isConnected) requireId("add-class").focus({ preventScroll: true });
  }
}

function publishSavedWorkspace(cabinets: typeof persistence.cabinet.state) {
  reportSave("saved");
  setTimerSaveResult("saved");
  publishWorkspace();
  ocenomat.publish(cabinets, currentPage === "ocenomat");
}

/** Install a validated save only if the initiating view still owns the request. */
export function adoptWorkspaceSave(canApply: () => boolean, discardWorkspace = false) {
  const hash = renderedHash;
  const resetFields = discardWorkspace && hasInlineDraft();
  return persistence.adoptNewerSave(
    () => hash === renderedHash && location.hash === hash && canApply(),
    (next) => {
      if (resetFields) {
        route?.dispose();
        route = null;
      }
      publishSavedWorkspace(next);
    },
    discardWorkspace,
  );
}

/** Advance expired timer phases and update countdown faces across the active page. */
function tick() {
  // Server deadlines must not jump forward when the device wall clock changes mid-lesson.
  const time = enrolled ? Math.floor(performance.timeOrigin + performance.now()) : Date.now();
  const cykChanged = workspace.canAdvanceTimer(time) && timerCommands.tick(time);
  const matchChanged = expireMatchClocks(state.game, time);
  if (cykChanged || (matchChanged && !enrolled))
    void workspace.settleClocks(time).then(recheckStorage);
  setNow(time);
  if (
    (currentPage === "gramy" && matchChanged) ||
    ((currentPage === "cyk" || currentPage === "home") && cykChanged)
  )
    render();
}
/** Focus the replacement control, its court card, or the main landmark.
 * @param control Previously focused control.
 * @param courtId ID of the court card before rendering.
 */
function restoreRouteFocus(control: HTMLElement, courtId = "") {
  const action = control.dataset.action;
  const data = action && JSON.stringify(control.dataset);
  const equivalent = control.id
    ? document.getElementById(control.id)
    : action
      ? Array.from(main.querySelectorAll<HTMLElement>("[data-action]")).find(
          (item) => JSON.stringify(item.dataset) === data,
        )
      : null;
  const target =
    equivalent &&
    main.contains(equivalent) &&
    !equivalent.matches(":disabled") &&
    equivalent.getClientRects().length
      ? equivalent
      : (courtId && document.getElementById(courtId)) || requireId("main");
  target.focus({ preventScroll: true });
}

/** Build a snapshot of just the open tool. @param tool Active route. @param heading Lesson switcher data. */
function routeSnapshot(
  tool: RouteSnapshot["tool"],
  heading: { name?: string; library?: string },
): RouteSnapshot {
  switch (tool) {
    case "home":
      return { tool, clock: state.timer.clock, stage: state.game.stage };
    case "klasy":
      return { tool };
    case "cyk":
      return { tool, timer: state.timer, board: true };
    case "gramy":
      return {
        tool,
        ...heading,
        classes: state.classes,
        roster: source(tool),
        changed: hasRosterChange(source(tool)),
        game: state.game,
        draftName: activityIndex(state, tool).active.name,
        board: state.game.stage === "live" || state.game.stage === "paused",
      };
    case "losik":
    case "sklady": {
      const roster = source(tool);
      const students = participants(tool);
      const data = {
        ...heading,
        roster,
        students,
        classes: state.classes,
        count: students.length,
        changed: hasRosterChange(roster),
      };
      return tool === "losik"
        ? { tool, ...data, picker: state.picker, board: students.length > 0 }
        : {
            tool,
            ...data,
            groups: state.groups,
            board: students.length > 0 && state.groups.teams.length > 0,
            returnToGame: Boolean(gameDraft(state, teamDestination)),
          };
    }
  }
}

/** Render the active route and maintain focus on an equivalent control after changes. */
function render() {
  const isOcenomat = currentPage === "ocenomat";
  main.hidden = isOcenomat;
  requireId("ocenomat-view").hidden = !isOcenomat;
  for (const nav of document.querySelectorAll<HTMLElement>("[data-nav]")) {
    if (nav.dataset.nav === currentPage) nav.setAttribute("aria-current", "page");
    else if (nav.dataset.nav === "home" && currentPage !== "klasy")
      nav.setAttribute("aria-current", "location");
    else nav.removeAttribute("aria-current");
  }
  document.title =
    currentPage === "home"
      ? "Klasownia | Narzędzia do prowadzenia lekcji"
      : tools[currentPage][0] + " | Klasownia";
  if (currentPage === "ocenomat") {
    route?.dispose();
    route = null;
    return;
  }
  const active = activeControl();
  const focused = active && main.contains(active) ? active : null;
  const court = focused?.closest<HTMLElement>("[data-court-card]");
  const courtId = court?.id;
  const fixture = court?.dataset.fixture;
  const previousActivity = routeActivity;
  const tool = currentPage;
  const activityTool = isActivityTool(tool) ? tool : null;
  const library = activityTool ? activityLabels[activityTool] : undefined;
  const record = activityTool ? activityRecord(state, activityTool) : undefined;
  const snapshot = routeSnapshot(tool, {
    library: library?.title,
    name: activityTool && record && hasActivity(record) ? activityName(activityTool, record) : "",
  });
  if (route?.tool === tool && routeActivity === record?.id) {
    route.update?.(snapshot);
  } else {
    route?.dispose();
    route = mountRoute(main, snapshot, { ...routeCallbacks, navigation });
    routeActivity = record?.id;
  }
  if (!focused) return;
  flush();
  if (
    courtId &&
    (previousActivity !== routeActivity ||
      fixture !== document.getElementById(courtId)?.dataset.fixture)
  ) {
    (document.getElementById(courtId) ?? requireId("main")).focus({ preventScroll: true });
    return;
  }
  if (
    document.activeElement !== focused ||
    focused.matches(":disabled") ||
    !focused.getClientRects().length
  ) {
    restoreRouteFocus(focused, courtId);
  }
}
/** Persist a local state change and render the updated route. */
function commit(action?: Action) {
  const pending = save(action);
  render();
  return pending;
}
/** Enlarge the activity and request fullscreen. @param opener Control to focus on exit. */
export function startBoard(opener: HTMLElement) {
  previousBoardFocus = opener;
  board = true;
  document.body.classList.add("board");
  document.body.dataset.klMode = "board";
  window.scrollTo(0, 0);
  requireId("main").focus({ preventScroll: true });

  const root = document.documentElement;
  if (document.fullscreenElement) return;
  if (!document.fullscreenEnabled || !root.requestFullscreen) {
    announce(boardWindowNotice);
    return;
  }
  requestedFullscreen = true;
  root
    .requestFullscreen()
    .then(() => {
      if (!board && document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
    })
    .catch(() => {
      requestedFullscreen = false;
      if (board) announce(boardWindowNotice);
    });
}

/** Return to the normal controls. @param restoreFocus Focus the board entry control again. */
function endBoard(restoreFocus = true) {
  board = false;
  document.body.classList.remove("board");
  delete document.body.dataset.klMode;
  const leavingFullscreen =
    requestedFullscreen && document.fullscreenElement === document.documentElement;
  requestedFullscreen = false;
  if (status.textContent === boardWindowNotice) status.hidden = true;

  // Firefox restores the original viewport only after leaving fullscreen.
  const page = currentPage;
  const opener = previousBoardFocus;
  const restore = () => {
    if (restoreFocus && !board && page === currentPage && !document.querySelector("dialog[open]"))
      focusNavigation(opener, "board");
  };
  if (leavingFullscreen) document.exitFullscreen().then(restore, restore);
  else restore();
}

/** Restore normal layout if the browser itself exits fullscreen. */
function syncFullscreen() {
  if (board && requestedFullscreen && !document.fullscreenElement) endBoard();
}

/** Read the tool from the hash route. */
function pageFor(hash: string): Tool | "home" {
  const key = hash.startsWith("#/") ? hash.slice(2) : "";
  return Object.hasOwn(tools, key) ? (key as Tool) : "home";
}

/** Return to the displayed entry without replacing the Back or Forward destination. */
async function restoreRenderedRoute() {
  const navigation = window.navigation;
  if (navigation && renderedEntry && navigation.currentEntry?.key !== renderedEntry) {
    try {
      const { committed, finished } = navigation.traverseTo(renderedEntry);
      await Promise.all([committed, finished]);
      return;
    } catch {
      /* The entry may no longer be reachable. */
    }
  }
  if (location.hash !== renderedHash) location.hash = renderedHash || "#/";
}

/** Route a fragment change or app link through the same leave decision. @param linkHash Link destination, if intercepted. */
async function navigate(linkHash?: string) {
  if (decidingRoute) return;
  const leavingOcenomat = currentPage === "ocenomat";
  if (pageFor(linkHash ?? location.hash) !== currentPage && needsLeaveDecision()) {
    const startHash = location.hash;
    decidingRoute = true;
    try {
      if (!(await (leavingOcenomat ? ocenomat.canLeave() : confirmLeavingDraft()))) {
        await restoreRenderedRoute();
        return;
      }
      if (linkHash && location.hash === startHash) history.pushState(null, "", linkHash);
      if (leavingOcenomat && pageFor(location.hash) !== currentPage) ocenomat.leave();
    } finally {
      decidingRoute = false;
      recheckStorage();
    }
  }
  renderedHash = location.hash;
  renderedEntry = window.navigation?.currentEntry?.key;
  const next = pageFor(renderedHash);
  const enteringOcenomat = next === "ocenomat" && currentPage !== next;
  if (next === "sklady" && currentPage !== next) teamDestination ??= state.teamDestination;
  if (next !== "sklady" && clearTeamDestination()) save();
  currentPage = next;
  document.body.dataset.page = next;
  if (board) endBoard(false);
  render();
  window.scrollTo(0, 0);
  if (enteringOcenomat) ocenomat.enter();
  else if (next !== "ocenomat") requireId("main").focus({ preventScroll: true });
  recheckStorage();
}
/** Protect pending work before changing history from a phone menu or navigation link. */
function needsLeaveDecision() {
  return currentPage === "ocenomat" || hasInlineDraft();
}

/** Menu destinations follow the same leave guard as native links. */
export function goToTool(hash: "#/" | "#/klasy") {
  if (needsLeaveDecision()) void navigate(hash);
  else location.hash = hash;
}

/** Keep the current history entry when a teacher cancels leaving a draft. */
function guardDraftLink(event: MouseEvent) {
  if (
    !needsLeaveDecision() ||
    event.defaultPrevented ||
    event.button ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  const link =
    event.target instanceof Element
      ? event.target.closest<HTMLAnchorElement>('a[href^="#/"]')
      : null;
  if (!link || link.target || link.hasAttribute("download") || pageFor(link.hash) === currentPage)
    return;
  event.preventDefault();
  void navigate(link.hash);
}

function confirmLeavingDraft() {
  if (document.querySelector("dialog[open]")) return false;
  let discard = false;
  openDialog(
    "Odrzucić zmiany?",
    () => <p>Opuszczenie widoku odrzuci niezapisane zmiany.</p>,
    "Odrzuć zmiany i wyjdź",
    () => {
      discard = true;
      return "";
    },
    "item",
  );
  return new Promise<boolean>((resolve) => {
    dialog.addEventListener("close", () => resolve(discard), { once: true });
  });
}

/** Open a confirmation dialog with its specific title, message, action label, and callback. */
function confirmAction(
  title: string,
  message: string,
  label: string,
  apply: (draft: Workspace) => void,
  resetForm?: () => void,
  intent?: Action,
) {
  openDialog(
    title,
    () => <p>{message}</p>,
    label,
    (_, draft) => {
      apply(draft);
      return "";
    },
    "workspace",
    { resetForm, intent },
  );
}
function handleAction(control: HTMLElement) {
  // Ignore repeat draws while the result is animating.
  if (control.closest("[data-draw-stage]")?.querySelector(".draw-result[aria-busy=true]")) return;
  const { action, tool } = control.dataset;
  const picker = state.picker;
  switch (action) {
    case "board":
      return board ? endBoard() : startBoard(control);
    case "show-activities":
      return isActivityTool(tool) ? showActivities(tool) : undefined;
    case "save-roster-class":
      return isActivityTool(tool) ? editClass(undefined, tool) : undefined;
    case "edit-roster":
      if (tool === "gramy" && state.game.stage === "setup") {
        const entry = findClass(source(tool).classId);
        if (entry && !entry.archived) editClass(entry.id);
      } else if (tool === "losik" || tool === "sklady") openRoster(tool, true);
      return;
    case "paste":
      if (tool === "losik" || tool === "sklady") openRoster(tool, false);
      return;
    case "participants":
      return isActivityTool(tool) ? editParticipants(tool) : undefined;
    case "refresh-roster":
      return isActivityTool(tool) ? refreshSource(tool) : undefined;
    case "edit-teams":
      return editTeams();
    case "play-teams":
      return handOffTeams(
        state.groups.teams
          .filter((team) => team.members.length)
          .map((team) => ({ ...team, members: team.members.map((member) => ({ ...member })) })),
      );
    case "show-picker-queue":
      return showFullQueue(picker.queue, participants("losik"));
    case "draw-person":
      return drawPerson();
    case "skip-person": {
      const list = state.sources.losik;
      if (!list) return;
      const present = participants("losik").filter((student) => student.id !== picker.current);
      const redraw = present.some((student) => !picker.drawn.includes(student.id));
      if (redraw && !localOnly()) return;
      if (!list.excluded.includes(picker.current)) list.excluded.push(picker.current);
      updateAttendance(picker, present);
      if (redraw) drawPerson();
      else commit({ kind: "attendance", tool: "losik" });
      return;
    }
    case "draw-queue":
      picker.queue = makePickerQueue(participants("losik"));
      picker.served = [];
      return commit({ kind: "draw" });
    case "next-person":
      advancePickerTurn(picker);
      return commit({ kind: "draw" });
    case "defer-person":
      deferPickerTurn(picker.queue);
      return commit({ kind: "draw" });
    default:
      return;
  }
}
/** Validate and apply a native input change to a tool setting or roster. */
function handleChange(control: HTMLInputElement | HTMLSelectElement) {
  const { change, tool } = control.dataset;
  if (!change || !control.checkValidity()) return;
  const value = control.value;
  const groups = state.groups;
  switch (change) {
    case "roster": {
      if (!isActivityTool(tool)) return;
      const entry = findClass(value);
      if (enrolled) control.value = source(tool).classId;
      if (entry && source(tool).classId !== value) setSource(tool, entry);
      else if (!entry && source(tool).classId) setSource(tool, { name: "", students: [] });
      return;
    }
    case "group-count":
    case "group-size": {
      if (change === "group-count") groups.count = Number(value);
      else groups.size = Number(value);
      return commit({ kind: "groupSettings" });
    }
    default:
      return;
  }
}
/** Keep the form and focus intact while an async action is running. */
async function whileSubmitting<T>(form: HTMLElement, action: () => Promise<T>) {
  const focused = activeControl();
  submittingForm = form;
  dialog.inert = true;
  try {
    return await action();
  } finally {
    submittingForm = null;
    dialog.inert = false;
    if (dialog.open && dialog.contains(form)) focused?.focus({ preventScroll: true });
    recheckStorage();
  }
}

async function saveDialogProposal(
  proposal: Workspace,
  replace = () => dialog.close(),
  intent?: Action,
): Promise<string | DialogProblem> {
  const result = await workspace.saveProposal(proposal, intent);
  if (result === "saved") {
    publishSavedWorkspace(persistence.cabinet.state);
    return "";
  }
  if (result === "unavailable") return formSaveFailed;
  if (result !== "stale") return saveNotices[result];
  return {
    message: newerSaveConflict,
    async reload() {
      const form = submittingForm;
      const updated = await adoptWorkspaceSave(() =>
        Boolean(form && dialog.open && dialog.contains(form)),
      );
      return updated ? replace : false;
    },
  };
}

async function runDialogSave(
  form: HTMLFormElement,
  action: () => Promise<string | DialogProblem | null>,
  saved: () => void,
) {
  if (submittingForm || dialogProblem() || confirmingReload()) return;
  const result = await whileSubmitting(form, action);
  if (result === null || !dialog.open || !dialog.contains(form)) return;
  if (!result) {
    saved();
  } else {
    setDialogMessage(typeof result === "string" ? result : result.message);
    if (typeof result !== "string") setDialogProblem(result);
  }
}

/** Handle locally managed app and dialog form submissions. */
async function submitForm(event: SubmitEvent) {
  const form = event.target;
  if (event.defaultPrevented || !(form instanceof HTMLFormElement)) return;
  if (!(dialog.contains(form) && dialogAction) && form.id !== "group-form") return;
  event.preventDefault();
  const data = new FormData(form);
  if (dialog.contains(form) && dialogAction) {
    const apply = dialogAction;
    const { message, resetForm, focusAfterSave, afterSave } = dialogCompletion;
    const close = () => {
      if (resetForm) {
        flush();
        resetForm();
      }
      dialog.close();
    };
    await runDialogSave(
      form,
      async () => {
        const proposal = structuredClone(state);
        const result = await apply(data, proposal);
        return result === "" && dialogUsesWorkspaceSave
          ? saveDialogProposal(proposal, close, dialogCompletion.intent)
          : result;
      },
      () => {
        close();
        if (focusAfterSave) {
          flush();
          main.querySelector<HTMLElement>(focusAfterSave)?.focus();
        }
        afterSave?.();
        if (message) describeResult(message);
      },
    );
  } else if (form.id === "group-form") {
    if (!localOnly()) return;
    const groups = state.groups;
    if (data.has("group-count")) groups.count = Number(data.get("group-count"));
    if (data.has("group-size")) groups.size = Number(data.get("group-size"));
    drawGroups(form, event.submitter);
  }
}
/** Connect the shell, native dialogs, and route listeners. */
export function initialize(ocenomatView: typeof ocenomat, actions: ToolNavigation) {
  navigation = actions;
  ocenomat = ocenomatView;
  main = requireId("activity-view");
  dialog = requireId<HTMLDialogElement>("dialog");
  status = requireId("status");
  if (persistence.damaged !== null || !persistence.readable)
    reportSave(persistence.damaged !== null ? "damaged" : "unavailable");
  requireId("app").addEventListener("click", guardDraftLink);
  const dispatch = (event: MouseEvent) => {
    const control =
      event.target instanceof Element ? event.target.closest<HTMLElement>("[data-action]") : null;
    if (control) handleAction(control);
  };
  main.addEventListener("click", dispatch);
  requireId("locker-heading").addEventListener("click", dispatch);
  dialog.addEventListener("click", dispatch);
  requireElement(".board-exit").addEventListener("click", dispatch);
  main.addEventListener("change", (event) => {
    const control = event.target;
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) return;
    const change = control.dataset.change;
    if (control.type === "number" && change?.startsWith("group-")) return;
    handleChange(control);
  });
  main.addEventListener("submit", submitForm);
  dialog.addEventListener("submit", submitForm);
  installBackdrop(dialog, () => {
    if (!confirmingReload() && !hasDialogDraft(dialog)) requestDismiss(dialog);
  });
  dialog.addEventListener("cancel", (event) => {
    if (submittingForm || confirmingReload()) {
      event.preventDefault();
      if (!submittingForm) keepDialogDraft();
    } else if (guardDraft(dialog)) event.preventDefault();
  });
  main.addEventListener("input", (event) => {
    const control = event.target;
    if (!(control instanceof HTMLInputElement)) return;
    const change = control.dataset.change;
    if (control.type === "number" && change?.startsWith("group-")) handleChange(control);
    if (control.type === "number") {
      if (currentPage === "cyk" && !hasInlineDraft()) setTimerSaveResult("saved");
      recheckStorage();
    }
  });
  document.addEventListener("fullscreenchange", syncFullscreen);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && board && !document.querySelector("dialog[open]")) endBoard();
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    const opener = dialogOpener;
    const focused = activeControl();
    const shouldRestore =
      !focused || focused === document.body || focused === opener || dialog.contains(focused);
    dialogOpener = null;
    clearDialog();
    if (!shouldRestore || !opener) return;
    if (opener.getClientRects().length && !opener.matches(":disabled")) {
      opener.focus();
      // A rename or a cleared filter can move the already focused row offscreen.
      if (opener.closest(".class-row")) opener.scrollIntoView({ block: "nearest" });
    } else if (opener.closest(".phone-options, .top") || opener.matches(".phone-back"))
      focusNavigation(null);
    else restoreRouteFocus(opener, opener.closest("[data-court-card]")?.id);
  });
  window.addEventListener("hashchange", () => void navigate());
  navigate();
  watchTabSaves({
    busy: syncBusy,
    hasDraft: () => persistence.hasUnsavedWorkspace() || hasInlineDraft(),
    adopt: adoptWorkspaceSave,
  });
  tick();
  setInterval(tick, 200);
}
