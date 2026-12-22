import { participantDialogs } from "./participant-dialogs.tsx";
import { initialSelection, rememberSelections } from "./tab-session.ts";
import { openWork } from "./tool-work.ts";
import { activeGame, encodeGame } from "./game-work.ts";
import { toolError } from "./tool-store.ts";
import { decodeCopy, saveTeamEdits } from "./group-work.ts";
import { GroupResults } from "./group-results.tsx";
import { planArrangement } from "../features/teams/arrangement.ts";
import { displayNames } from "../features/participants/names.ts";
import { GuardConflictError } from "../storage/index.ts";
import {
  refreshedStudents,
  uniqueStudentIds,
  readRoster,
} from "../features/classes/roster-model.ts";
import { createSignal, flush, For } from "solid-js";
import { render as renderSolid, type JSX } from "@solidjs/web";
import { Button, DialogFrame, FormMessage, type DialogAction } from "../ui/controls.tsx";
import { installBackdrop } from "../ui/backdrop.ts";
import { guardDraft, hasDialogDraft, requestDismiss, trackDraft } from "../ui/dismiss.ts";
import { createTurnSettings, turnsForRound } from "../features/ocenomat/turn-settings.ts";
import { TurnSettings } from "../features/ocenomat/turn-settings-view.tsx";
import {
  pickStudent,
  advancePickerTurn,
  makePickerQueue,
  deferPickerTurn,
  updateAttendance,
} from "../features/losik/turns.ts";
import { exportTools, previewTools, restoredClassroom, resumeBackupClocks } from "./backup.ts";
import { id, initialGame, initialWorkspace, seedDemoRosters } from "./storage.ts";
import {
  openParticipants,
  CommittedReadError,
  directoryEntry,
  sessionRoster,
  projectSession,
  projectLocker,
  saveError,
  type ParticipantStore,
} from "./participant-store.ts";
import { tools, type Tool } from "./tools.ts";
import { mountLibrary } from "../features/activities/library.tsx";
import { createTimerCommands } from "../features/cyk/commands.ts";
import { changeGameClass, quickTeams, replayDraft } from "../features/gramy/draft.ts";
import { createGameCommands } from "../features/gramy/commands.tsx";
import { animateDraw } from "../features/losik/roulette.ts";
import { mountTeamEditor } from "../features/teams/team-editor.tsx";
import { TeamRosters } from "../features/teams/rosters.tsx";
import { pauseGameClocks, saveMatchTeams } from "../features/gramy/session.ts";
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
import {
  deliveryState,
  hasPendingSession,
  hasSavedEnrollment,
  initializeSession,
  isShared,
  restoreBasis,
  restoreSharedClassroom,
} from "./account-store.ts";

/** Return the focused HTML control, if there is one. */
function activeControl() {
  const element = document.activeElement;
  return element instanceof HTMLElement ? element : null;
}

const state = initialWorkspace(true);
let local: ParticipantStore | undefined;
let work: Awaited<ReturnType<typeof openWork>> | undefined;
let temporaryCopy = false;
let restoreNeedsReload = false;

function choicesFor(tool: ActivityTool) {
  if (!local) return state.classes;
  return [
    ...state.classes,
    ...[...local.groups.values()]
      .filter(
        (group) =>
          group.scope.value.tool === tool ||
          (group.scope.value.scope !== "class" && group.groupId === source(tool).classId),
      )
      .map((group) => {
        const entry = directoryEntry(group);
        const { scope, tool: owner } = group.scope.value;
        if (owner && owner !== tool && isActivityTool(owner))
          entry.name = `${tools[owner][0]} · ${entry.name}`;
        return { ...entry, scope };
      }),
  ];
}

function publishGroups(removed?: string) {
  if (!local) return;
  work?.groupsChanged(removed);
  replaceClasses(
    [...local.groups.values()]
      .filter((group) => group.scope.value.scope === "class")
      .map(directoryEntry),
  );
  for (const tool of ["losik", "sklady", "gramy"] as const) {
    if (removed) {
      const index = activityIndex(state, tool);
      index.saved = index.saved.filter(
        (item) =>
          item.roster?.classId !== removed ||
          (tool === "gramy" && "stage" in item.data && item.data.stage !== "setup"),
      );
      if (source(tool).classId === removed && (tool !== "gramy" || state.game.stage === "setup"))
        activateActivity(state, tool, freshActivity(tool, id()), false);
    }
    const group = local.groups.get(source(tool).classId);
    if (tool !== "gramy" && group?.lifecycle.value.state === "archived") {
      activateActivity(state, tool, freshActivity(tool, id()), false);
      continue;
    }
    if (group) {
      if (tool !== "gramy") work?.show(tool, group);
      projectSession(state, tool, group);
    }
  }
  for (const session of Object.values(lockerSessions)) {
    if (!session.rosterKey.startsWith("class:")) continue;
    if (removed && session.rosterKey === "class:" + removed) {
      Object.assign(session, {
        rosterKey: "",
        students: [],
        drawn: [],
        queue: [],
        served: [],
        current: "",
      });
      delete session.roster;
      delete session.rosterLabel;
      delete session.guests;
      continue;
    }
    const group = local.groups.get(session.rosterKey.slice(6));
    if (group) projectLocker(session, group);
  }
  if (lockerSession) renderLockerTurns();
  render();
}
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
let dialogCompletion: {
  message?: string;
  resetForm?: () => void;
  focusAfterSave?: string;
  afterSave?: () => void;
};
let submittingForm: HTMLElement | null = null;
const [dialogMessage, setDialogMessage] = createSignal("");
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
  activateActivity(draft, tool, next, hasActivity(current));
  const group = local?.groups.get(source(tool, draft).classId);
  if (group) {
    if (draft === state && tool !== "gramy") work?.show(tool, group, true);
    projectSession(draft, tool, group);
  }
  return true;
}

/** Reuse the linked lesson when possible. A blank draft can take a roster without switching lessons. */
function setSource(tool: ActivityTool, entry: RosterEntry) {
  const group = local?.groups.get(entry.id ?? "");
  if (work && tool !== "gramy") {
    const index = activityIndex(state, tool);
    index.active = { id: entry.id || "initial", name: "" };
    index.saved = [];
    if (group) {
      state.sources[tool] = sessionRoster(group);
      work.show(tool, group, true);
    } else {
      delete state.sources[tool];
      Object.assign(activityRecord(state, tool).data, freshActivity(tool, id()).data);
    }
  } else {
    applySource(tool, entry, state);
    if (tool === "gramy") work?.save(tool);
  }
  render();
}

function applySource(tool: ActivityTool, entry: RosterEntry, draft: Workspace) {
  const group = entry.id && local?.groups.get(entry.id);
  const roster = group ? sessionRoster(group) : classRoster(entry);
  if (local && tool === "gramy" && entry.id) {
    const existing = groupDraft(entry.id, draft);
    if (existing) switchActivity(tool, existing, draft);
    else if (
      draft.game.stage === "setup" &&
      !draft.sources.gramy?.classId &&
      !draft.game.teams.length
    )
      draft.sources.gramy = roster;
    else switchActivity(tool, freshActivity(tool, id(), "", roster, draft), draft);
    return;
  }
  const current = activityRecord(draft, tool);
  const blank = !current.roster?.students.length;
  const existing =
    entry.id &&
    activityIndex(draft, tool).saved.find(
      (record) => !record.archived && record.roster?.classId === entry.id,
    );
  const populate = blank && entry.students.length && (current.name || !existing);
  if (populate) draft.sources[tool] = roster;
  else switchActivity(tool, existing || freshActivity(tool, id(), "", roster, draft), draft);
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

function publishGames(draft: Workspace) {
  state.game = draft.game;
  if (draft.sources.gramy) state.sources.gramy = draft.sources.gramy;
  else delete state.sources.gramy;
  (state.activities ??= {}).gramy = activityIndex(draft, "gramy");
}

/** Open the tool's lesson library. @param classFilter Limit the initial list to a class, if supplied. */
function showActivities<K extends ActivityTool>(tool: K, classFilter?: string) {
  if (local && tool !== "gramy") return showGroupWork(tool, local);
  const index = () => activityIndex(state, tool);
  function openActivity(next: Activity) {
    switchActivity(tool, next);
    if (tool === "gramy") work?.save(tool);
    publishWorkspace();
    dialog.close();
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
    create: (filter) => newActivity(tool, filter, openActivity),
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
      const copy = copyDivision(current, id(), name);
      if (local && copy.roster) copy.roster.classId = "";
      openActivity(copy);
    },
    open(record) {
      const latest = activityRecord(state, tool, record.id);
      if (!latest || latest.archived) return announce("Ta pozycja nie jest już dostępna.");
      const changed = switchActivity(tool, latest);
      dialog.close();
      if (changed) commit(tool);
    },
    rename(form, record, name, saved) {
      void runDialogSave(
        form,
        async () => {
          const key = record.id;
          if (tool === "gramy" && work) {
            const game = activityRecord(state, "gramy", key);
            if (!game || game.data !== record.data) return staleGame;
            try {
              await work.saveGameProposal(encodeGame({ ...game, name }));
            } catch (error) {
              return toolError(error);
            }
          }
          if (key === index().active.id) index().active.name = name;
          else {
            const library = index();
            library.saved = library.saved.map((item) =>
              item.id === key ? { ...item, name } : item,
            );
          }
          render();
          return "";
        },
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
    async change(record, action) {
      const latest = activityRecord(state, tool, record.id);
      if (!latest || latest.data !== record.data || !!latest.archived !== (action !== "archive"))
        return announce(staleGame);
      if (
        action === "restore" &&
        tool === "gramy" &&
        "stage" in latest.data &&
        latest.data.stage === "setup" &&
        latest.roster &&
        groupDraft(latest.roster.classId)
      )
        return announce("Ta grupa ma już szkic. Najpierw przenieś go do archiwum.");
      const store = tool === "gramy" ? work : undefined;
      const draft = store ? structuredClone(state) : state;
      const library = activityIndex(draft, tool);
      if (action === "remove") {
        library.saved = library.saved.filter((item) => item.id !== record.id);
      } else {
        if (record.id === library.active.id) switchActivity(tool, freshActivity(tool, id()), draft);
        const item = activityRecord(draft, tool, record.id)!;
        if (action === "archive") item.archived = true;
        else delete item.archived;
      }
      if (store) {
        try {
          await whileSubmitting(dialog, () =>
            action === "remove" ? store.removeGame(record.id) : store.saveGames(draft),
          );
        } catch {
          // The write queue reports the failure. Keep the saved list available for retry.
          return;
        }
        publishGames(draft);
      }
      render();
    },
  });
  showDialog();
}

/** The current result belongs to the group. Only deliberate team copies are independent. */
async function showGroupWork(tool: "losik" | "sklady", db: ParticipantStore) {
  const key = source(tool).classId;
  try {
    await work?.flushGroups();
    const copies =
      tool === "sklady" ? await db.store.list<"arrangement">({ kind: "arrangement" }) : [];
    if (db !== local || currentPage !== tool || dialog.open || key !== source(tool).classId) return;
    const current = db.groups.get(key);
    const items = [...db.groups.values()].filter(
      (item) =>
        item.lifecycle.value.state === "active" &&
        (item === current ||
          (tool === "losik" ? item.draw : item.division).value.status === "realized"),
    );
    openDialog(activityLabels[tool].title, () => (
      <div class="stack" data-testid="lesson-library">
        <GroupResults
          tool={tool}
          groups={items}
          current={current}
          copies={copies}
          select={(entry) => {
            setSource(tool, entry);
            dialog.close();
          }}
          inspect={(copy) =>
            openDialog(
              copy.value.name,
              () => <TeamRosters teams={decodeCopy(copy.value).teams} />,
              "Usuń kopię",
              async () => {
                await db.store.transact({
                  fence: db.store.fence,
                  guards: [],
                  changes: [{ op: "remove", target: copy.target, expected: copy.version }],
                });
                return "";
              },
              "item",
            )
          }
        />
        {current && tool === "sklady" && current.division.value.status === "realized" && (
          <Button
            data-testid="lesson-copy"
            onClick={async (event) => {
              const button = event.currentTarget;
              button.disabled = true;
              try {
                if (db.groups.get(key) !== current)
                  return announce("Lista się zmieniła. Otwórz ją ponownie.");
                // Attendance can change the displayed lineup without a redraw.
                await work?.save("sklady");
                const latest = db.groups.get(key);
                if (!latest || !button.isConnected) return;
                const label = directoryEntry(latest).name;
                const names = new Set(copies.map((copy) => copy.value.name));
                let name = label + " (kopia)";
                for (let i = 2; names.has(name); i++) name = `${label} (kopia ${i})`;
                await db.store.transact(planArrangement(latest, name));
                if (button.isConnected) dialog.close();
                announce("Zapisano kopię.");
              } catch (error) {
                announce(toolError(error));
              } finally {
                button.disabled = false;
              }
            }}
          >
            Zachowaj kopię
          </Button>
        )}
        {current && (
          <Button
            variant="primary"
            data-testid="lesson-create"
            onClick={() => {
              if (db.groups.get(key) !== current)
                return announce("Lista się zmieniła. Otwórz ją ponownie.");
              Object.assign(activityRecord(state, tool).data, freshActivity(tool, id()).data);
              commit(tool);
              dialog.close();
            }}
          >
            {tool === "losik" ? "Nowa runda" : "Nowy podział"}
          </Button>
        )}
      </div>
    ));
  } catch (error) {
    announce(toolError(error));
  }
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
  const next =
    (tool === "gramy" && roster?.classId && groupDraft(roster.classId)) ||
    freshActivity(tool, id(), nextActivityName(tool, roster), roster);
  if (tool !== "gramy" && saveLesson) return saveLesson(next);
  switchActivity(tool, next);
  if (tool === "gramy") work?.save(tool);
  if (dialog.open) dialog.close();
  render();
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
  const group = local?.groups.get(list.classId);
  if (group) {
    if (group.lifecycle.value.state === "archived") return;
    if (tool === "gramy") requireId("tournament-class").focus();
    projectSession(state, tool, group, true);
    if (tool === "sklady") work?.save(tool);
    render();
    return describeResult("Odświeżono listę uczestników.");
  }
  const entry = findClass(list.classId);
  if (!entry || entry.archived) return;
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
  render();
  describeResult("Odświeżono listę uczestników.");
}
/** Return true if a tool's class has newer roster data. */
function hasRosterChange(list: Roster) {
  const group = local?.groups.get(list.classId);
  const entry = group ? directoryEntry(group) : findClass(list.classId);
  return (
    !!entry &&
    !entry.archived &&
    (list.label !== entry.name ||
      JSON.stringify(list.students.filter((student) => !student.temporary)) !==
        JSON.stringify(entry.students))
  );
}
/** Back can change the route while the dialog still edits its original record. */
function workspaceAction(action: DialogAction): DialogAction {
  const tool = currentPage;
  const db = local;
  const game = state.game;
  const clock = state.timer.clock;
  return async (data, draft) => {
    if (local !== db || (db && !work)) return "Otwórz edytor ponownie.";
    if (tool === "gramy" && game !== state.game) return staleGame;
    if (tool === "cyk" && clock !== state.timer.clock)
      return "Odliczanie się zmieniło. Sprawdź je i ponów zmianę.";
    const result = await action(data, draft);
    if (result !== "" || !dialog.open) return result;
    if (!work || (tool !== "gramy" && tool !== "cyk")) {
      applyWorkspace(draft);
      return "";
    }
    try {
      if (tool === "gramy") await work.saveGameProposal(activeGame(draft));
      else await work.saveTimerProposal(draft.timer);
    } catch (error) {
      return toolError(error);
    }
    if (tool === "gramy") {
      state.game = draft.game;
      activityIndex(state, "gramy").active = activityIndex(draft, "gramy").active;
      if (draft.sources.gramy) state.sources.gramy = draft.sources.gramy;
      else delete state.sources.gramy;
      publishWorkspace();
    } else {
      Object.assign(state.timer, draft.timer);
      render();
    }
    return "";
  };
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
  dialogAction = action && saveScope === "workspace" ? workspaceAction(action) : action;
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
}

function DialogSaveActions(props: { submit?: string; cancel: () => void }) {
  return (
    <>
      <FormMessage id="dialog-save-message" message={dialogMessage()} />
      <Button onClick={props.cancel} data-testid="dialog-cancel">
        {props.submit ? "Anuluj" : "Zamknij"}
      </Button>
      {props.submit && (
        <Button
          variant="primary"
          type="submit"
          data-testid="dialog-submit"
          aria-describedby={dialogMessage() ? "dialog-save-message" : undefined}
        >
          {props.submit}
        </Button>
      )}
    </>
  );
}

const {
  blockedRoster,
  showRosterWarning,
  editClass,
  toggleClassArchive,
  inspectClass,
  removeClass,
  openRoster,
  nameList,
  editParticipants,
} = participantDialogs({
  state,
  local: () => local,
  page: () => currentPage,
  dialogOpen: () => dialog.open,
  openDialog,
  applySource,
  setSource,
  attachGameList: (slot, students) => work!.attachGameList(slot, students),
  publishGroups,
  replaceClasses,
  announce,
  render,
});

/** Reopen the class's lessons if present; otherwise start with its current roster. */
function launchClass(key: string, tool: ActivityTool) {
  const entry = findClass(key);
  if (!entry) return;
  if (local) {
    if (source(tool).classId !== key) setSource(tool, entry);
    location.hash = "/" + tool;
    return;
  }
  const launch = classLaunch(state, tool, key);
  if (launch === "library") {
    location.hash = "/" + tool;
    showActivities(tool, key);
    return;
  }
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
  render();
  location.hash = "/" + tool;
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

  const group = local?.groups.get(source("sklady").classId);
  const current =
    group?.lifecycle.value.state === "active" ? sessionRoster(group) : source("sklady");
  const students = current.students.filter((person) => !current.excluded.includes(person.id));
  if (dropsPinnedTeam(state.groups, students)) {
    openDialog(
      "Odpiąć miejsca w usuwanych drużynach?",
      () => (
        <p data-testid="division-pin-warning">
          Osoby z usuwanych drużyn trafią do nowych składów. Pozostałe przypięcia zostaną zachowane.
        </p>
      ),
      "Odepnij i losuj",
      async (_, draft) => {
        if (group && local?.groups.get(current.classId) !== group)
          return "Lista się zmieniła. Ponów losowanie.";
        draft.sources.sklady = current;
        drawDivision(draft.groups, students);
        if (group && local) await saveTeamEdits(local, group, draft.groups, []);
        return "";
      },
      group ? "item" : "workspace",
      { message: "Wylosowano składy.", afterSave },
    );
    return;
  }
  if (!drawDivision(state.groups, students)) return;
  state.sources.sklady = current;
  commit("sklady");
  afterSave();
  describeResult("Wylosowano składy.");
}
/** Update drawn teams after an attendance change without reshuffling their members. */
function adjustGroupAttendance() {
  updateDivisionAttendance(state.groups, participants("sklady"));
}

const staleGame = "Turniej się zmienił. Sprawdź go i otwórz edytor ponownie.";

/** Open the team editor. @param forGame Edit Gramy teams instead of the current division. */
function editTeams(forGame = false) {
  const groups = state.groups;
  const db = local;
  const roster = source("sklady");
  const group = db?.groups.get(roster.classId);
  const game = state.game;
  const teams = forGame ? game.teams : groups.teams;
  // Moves address a pupil by ID across the entire editable lineup, not across snapshots.
  if (!uniqueStudentIds(teams.flatMap((team) => team.members))) return showRosterWarning();
  prepareDialog();
  dialog.classList.add("team-dialog");
  dialog.setAttribute("aria-labelledby", "team-dialog-title");
  const initial: Team[] = teams.length
    ? teams
    : [1, 2].map((number) => ({ name: "Drużyna " + number, members: [] }));
  disposeDialog = mountTeamEditor(dialog, {
    roster: source(forGame ? "gramy" : "sklady").students,
    mode: forGame ? "session" : "groups",
    structure: forGame && game.stage === "setup",
    teams: initial.map((team, index) => ({ ...team, color: team.color ?? index })),
    locked: forGame ? [] : groups.locked,
    newId: id,
    saveActions: (label) => (
      <DialogSaveActions submit={label} cancel={() => requestDismiss(dialog)} />
    ),
    save(form, teams, locks) {
      void runDialogSave(
        form,
        async () => {
          if (local !== db || (db && !work)) return "Otwórz edytor ponownie.";
          if (forGame) {
            if (game !== state.game) return staleGame;
            const next = structuredClone(game);
            for (const match of next.matches.filter((match) => match.done))
              saveMatchTeams(next, match);
            next.teams = teams;
            try {
              await work?.saveGameProposal({ ...activeGame(state), data: next });
            } catch (error) {
              return toolError(error);
            }
            if (state.game === game) Object.assign(game, next);
          } else {
            if (
              state.groups !== groups ||
              (db && (!group || db.groups.get(roster.classId) !== group))
            )
              return "Lista się zmieniła. Sprawdź obecność i otwórz składy ponownie.";
            const existing = new Set(roster.students.map((student) => student.id));
            const added = teams.flatMap((team) =>
              team.members.filter((member) => !existing.has(member.id)),
            );
            const locked = [...locks, ...added.map((member) => member.id)];
            if (db && group) {
              try {
                await saveTeamEdits(db, group, { ...groups, teams, locked }, added);
                if (local !== db || !dialog.contains(form)) return null;
              } catch (error) {
                if (error instanceof CommittedReadError) {
                  if (dialog.contains(form)) dialog.close();
                  announce(error.message);
                  return null;
                }
                return saveError(error);
              }
            } else {
              roster.students.push(...added);
              groups.locked = locked;
              groups.teams = teams;
            }
          }
          render();
          return "";
        },
        () => {
          dialog.close();
          describeResult(forGame ? "Zapisano drużyny." : "Zapisano składy.");
        },
      );
    },
  });
  showDialog();
}

let failedDraw: { basis: string; random: number } | undefined;

/** Reuse the same choice when retrying a failed write against an unchanged round. */
function drawPerson(redraw = false) {
  const students = participants("losik");
  const group = local?.groups.get(source("losik").classId);
  const basis = JSON.stringify([
    group?.groupId,
    group?.draw.version,
    state.picker.drawn,
    students.map((s) => s.id),
    redraw,
  ]);
  const random = failedDraw?.basis === basis ? failedDraw.random : Math.random();
  failedDraw = undefined;
  const previous = state.picker.current;
  pickStudent(state.picker, students, random);
  if (redraw) state.picker.drawn = state.picker.drawn.filter((id) => id !== previous);
  void work?.save("losik")?.catch(() => {
    failedDraw = { basis, random };
  });
  render();
  const names = displayNames(source("losik").students);
  const winner = names.get(state.picker.current);
  animateDraw(
    main.querySelector(".draw-result"),
    students.map((student) => names.get(student.id) ?? student.name),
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
  lockerSession = turnsForRound(lockerSessions[setId], roundId);
  lockerSessions[setId] = lockerSession;
  renderLockerTurns();
}

/** Open the optional Losik setup for the current cabinet. */
async function configureLockerTurns() {
  if (!lockerSession || ocenomat.saving()) return;
  const session = lockerSession;
  const setId = Object.keys(lockerSessions).find((key) => lockerSessions[key] === session);
  if (!setId) return;
  const db = local;
  let slot = db ? await db.store.readQuickSlot("ocenomat").catch(() => null) : undefined;
  if (slot === null) return announce("Nie udało się odczytać listy.");
  if (local !== db || lockerSession !== session || currentPage !== "ocenomat" || dialog.open)
    return;
  const groups = new Map(
    [...(db?.groups ?? [])]
      .filter(
        ([, group]) =>
          group.lifecycle.value.state === "active" &&
          (group.scope.value.scope === "class" || group.scope.value.tool === "ocenomat"),
      )
      .map(([id, group]) => ["class:" + id, group]),
  );
  const settings = createTurnSettings(
    session,
    state,
    groups.has("class:" + source("losik").classId) ? [] : participants("losik"),
    new Map([...groups].map(([key, group]) => [key, sessionRoster(group)])),
  );
  const quickLabel = () =>
    slot?.group
      ? directoryEntry(slot.group)
          .students.slice(0, 3)
          .map((person) => person.name)
          .join(", ")
      : "";
  const [quickList, setQuickList] = createSignal(slot ? quickLabel() : undefined);
  openDialog(
    "Kto wybiera skrytkę?",
    () => (
      <TurnSettings
        settings={settings}
        listScope={
          groups.get(settings.key())?.scope.value.tool === "ocenomat"
            ? groups.get(settings.key())?.scope.value.scope === "quick"
              ? "quick"
              : "named"
            : undefined
        }
        quickList={quickList()}
      />
    ),
    "Zapisz zmiany",
    async (data, draft) => {
      const next = draft.lockerSessions?.[setId];
      if (!db) return settings.apply(next) ?? "Sprawdź imiona gości.";
      const stale = "Zestaw się zmienił. Otwórz ustawienia ponownie.";
      if (local !== db || lockerSession !== session || !next) return stale;
      const machine = ocenomat.active();
      if (!work || machine?.id !== setId || machine.round?.boxes[0]?.id !== next.roundId)
        return stale;
      let refreshId: string | undefined;
      if (slot && settings.key() === "new:ocenomat") {
        const students = readRoster(data, [], "edit");
        if (!students?.length) return "Wpisz co najmniej jedno imię.";
        try {
          refreshId = await work.attachLockerList(slot, students, machine, next, settings.mode());
        } catch (error) {
          if (!(error instanceof GuardConflictError)) throw error;
          slot = await db.store.readQuickSlot("ocenomat");
          setQuickList(quickLabel());
          return "Lista zmieniła się w innej karcie. Sprawdź ją i zapisz ponownie.";
        }
      } else {
        const result = settings.apply(next);
        if (result !== "") return result ?? "Sprawdź imiona gości.";
        const group = groups.get(next.rosterKey);
        if (group && db.groups.get(next.rosterKey.slice(6)) !== group) return stale;
        const name = settings.listName().trim();
        if (settings.promote() && !name) return "Wpisz nazwę klasy.";
        if (name && settings.attendance()?.changed())
          return "Zapisz obecność i zmianę nazwy osobno.";
        refreshId = await work.saveLockerSettings(machine, next, group, name, settings.promote());
      }
      if (local !== db || lockerSession !== session) return "";
      // A failed refresh must not let the next turn save the previous roster.
      Object.assign(session, next);
      renderLockerTurns();
      if (refreshId) await db.refresh(refreshId);
      return "";
    },
    db ? "item" : "workspace",
    { changed: settings.changed },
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
function showFullQueue(queue: string[], students: Student[], roster: Student[] = []) {
  const names = displayNames([...roster, ...students]);
  const eligible = new Set(students.map((person) => person.id));
  const remaining = queue.filter((id) => eligible.has(id));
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

function saveLockerTurns() {
  const machine = ocenomat.active();
  if (machine) return work?.saveCabinet(machine.id, machine);
}

/** A turn can advance without opening or closing a locker. */
function changeLockerTurn(action: "draw" | "next" | "defer") {
  const session = lockerSession;
  if (!session || ocenomat.saving()) return;
  if (action === "next") advancePickerTurn(session);
  else if (action === "defer") deferPickerTurn(session.queue);
  else if (session.mode === "queue") {
    session.queue = makePickerQueue(session.students);
    session.served = [];
  } else {
    pickStudent(session, session.students);
  }
  if (session.mode === "queue") session.current = session.queue[0] ?? "";
  saveLockerTurns();
  renderLockerTurns();
  if (action === "draw" && session.mode === "single") {
    flush();
    const names = displayNames([...(session.roster ?? []), ...session.students]);
    const winner = names.get(session.current);
    animateDraw(
      requireId("lesson-picker").querySelector(".locker-draw-result"),
      session.students.map((student) => names.get(student.id) ?? student.name),
      winner,
    );
  }
}

/** Ocenomat uses Losik's roster and draw functions with independent turn history. */
export const lockerTurnPicker = {
  forSet: (id: string) => lockerSessions[id],
  remove(setId: string) {
    delete lockerSessions[setId];
  },
  show: showLockerTurns,
  configure: () => openGroupEditor("ocenomat", configureLockerTurns),
  session: displayedLockerTurns,
  actions: {
    draw: () => changeLockerTurn("draw"),
    next: () => changeLockerTurn("next"),
    defer: () => changeLockerTurn("defer"),
    queue: () => {
      if (lockerSession)
        showFullQueue(lockerSession.queue, lockerSession.students, lockerSession.roster);
    },
  },
};

function groupDraft(classId: string, draft = state) {
  if (!local || !classId) return;
  const records = [activityRecord(draft, "gramy"), ...activityIndex(draft, "gramy").saved];
  return records.find(
    (item) => !item.archived && item.data.stage === "setup" && item.roster?.classId === classId,
  );
}

/** Switching groups in Składy must leave the requesting group's draft intact. */
function handOffTeams(teams: Team[]) {
  const roster = source("sklady");
  const request = gameDraft(state, teamDestination);
  const origin =
    groupDraft(roster.classId) ??
    (!local || !request?.roster?.classId || request.roster.classId === roster.classId
      ? request
      : undefined);
  async function send() {
    const draft = structuredClone(state);
    const existing = origin && activityRecord(draft, "gramy", origin.id);
    if (
      origin &&
      (!existing ||
        existing.archived ||
        existing.data.stage !== "setup" ||
        activityRecord(state, "gramy", origin.id)?.data !== origin.data)
    )
      return staleGame;
    const next = existing ?? freshActivity("gramy", id(), nextActivityName("gramy", roster));
    switchActivity("gramy", next, draft);
    draft.game.teams = teams;
    draft.sources.gramy = structuredClone(roster);
    await work?.saveGames(draft);
    publishGames(draft);
    clearTeamDestination();
    location.hash = "/gramy";
    return "";
  }
  if (local && origin?.data.teams.length) {
    openDialog(
      "Zastąpić drużyny?",
      () => <p>W szkicu „{activityName("gramy", origin)}” pojawią się nowe składy.</p>,
      "Zastąp drużyny",
      send,
      "item",
    );
  } else
    void send().then(
      (message) => {
        if (message) announce(message);
      },
      (error) => announce(toolError(error)),
    );
}
/** Open Składy for the active Gramy draft and remember where to return the teams. */
function requestGameTeams() {
  const roster = source("gramy");
  if (roster.classId && source("sklady").classId !== roster.classId) {
    setSource("sklady", { id: roster.classId, name: roster.label, students: roster.students });
  }
  state.teamDestination = activityIndex(state, "gramy").active.id;
  teamDestination = state.teamDestination;
  location.hash = "/sklady";
}

function clearTeamDestination() {
  const savedHere = teamDestination && teamDestination === state.teamDestination;
  if (savedHere) delete state.teamDestination;
  teamDestination = undefined;
  return savedHere;
}

function commit(tool: ActivityTool | "cyk") {
  work?.save(tool);
  render();
}

const timerCommands = createTimerCommands(state.timer, {
  commit: () => commit("cyk"),
  confirm: confirmAction,
  setNow,
  async applySettings(apply) {
    const next = structuredClone(state.timer);
    apply(next);
    try {
      await work?.saveTimerProposal(next);
    } catch (error) {
      return toolError(error);
    }
    Object.assign(state.timer, next);
    render();
    flush();
    return "";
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
    commit("sklady");
  },
  /** Save the standalone draw mode. @param mode Selected radio option. */
  setPickerMode(mode: "single" | "queue") {
    state.picker.mode = mode;
    commit("losik");
  },
  game: {
    ...createGameCommands(() => state.game, {
      commit() {
        work?.saveActiveGame();
        render();
      },
      openDialog,
      confirm: confirmAction,
    }),
    /** Save a name without rewriting the setup input. @param name Draft name. */
    rename(name: string) {
      const active = activityIndex(state, "gramy").active;
      active.name = name.trim();
      commit("gramy");
      return true;
    },
    /** Copy the selected class to the active tournament. @param classId Class ID, or empty to clear. */
    selectClass(classId: string) {
      if (state.game.stage !== "setup" || source("gramy").classId === classId) return;
      const entry = choicesFor("gramy").find((entry) => entry.id === classId);
      const group = local?.groups.get(classId);
      const roster = group ? sessionRoster(group) : undefined;
      if (classId && (!entry || entry.archived || blockedRoster(entry.students, entry.name)))
        return;
      const existing = groupDraft(classId);
      if (existing) {
        switchActivity("gramy", existing);
        commit("gramy");
        return;
      }
      if (state.game.teams.some((team) => team.members.length)) {
        confirmAction(
          entry ? "Zmienić klasę i wylosować składy?" : "Odłączyć klasę?",
          entry
            ? `Obecnych graczy zastąpią osoby z listy „${entry.name}”. Nazwy drużyn i ustawienia pozostaną bez zmian.`
            : "Gracze zostaną w drużynach. Rozgrywki nie będą przypisane do klasy.",
          entry ? "Zmień i losuj" : "Odłącz klasę",
          (draft) => changeGameClass(draft, entry, roster),
        );
        return;
      }
      changeGameClass(state, entry, roster);
      commit("gramy");
    },
    editTeams: () => editTeams(true),
    requestTeams: requestGameTeams,
    quickMatch() {
      if (state.game.stage !== "setup" || state.game.teams.length) return;
      state.game.teams = quickTeams();
      commit("gramy");
      flush();
      requireId("game-edit-teams").focus();
    },
    newGame() {
      if (board) endBoard(false);
      newActivity("gramy");
      flush();
      requireId("game-quick").focus();
    },
    replay() {
      if (state.game.stage !== "finished") return;
      if (board) endBoard(false);
      const draft = replayDraft(activityRecord(state, "gramy"));
      if (draft.roster?.classId && local && !local.groups.has(draft.roster.classId))
        delete draft.roster;
      if (draft.roster && groupDraft(draft.roster.classId))
        return announce("Ta grupa ma już szkic. Najpierw przenieś go do archiwum.");
      switchActivity("gramy", {
        ...draft,
        id: id(),
        name: nextActivityName("gramy", draft.roster),
      });
      commit("gramy");
      flush();
      requireId("game-edit-teams").focus();
    },
  },
};

/** Check inline settings that have not yet been applied or saved. */
export function hasInlineDraft() {
  if (currentPage === "cyk") return !!timerCommands.pending();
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
function publishWorkspace() {
  const focused = activeControl();
  const setId = Object.keys(lockerSessions).find((key) => lockerSessions[key] === lockerSession);
  lockerSessions = bindLockerSessions();
  lockerSession = setId ? lockerSessions[setId] : undefined;
  if (lockerSession) renderLockerTurns();
  else setDisplayedLockerTurns(undefined);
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

/** Timer controls keep the same reference for the lifetime of the tab. */
function applyWorkspace(next: Workspace, publish = true) {
  delete state.timer.sound;
  delete state.timer.finished;
  Object.assign(state.timer, next.timer);
  next.timer = state.timer;
  delete state.activities;
  delete state.lockerSessions;
  delete state.teamDestination;
  Object.assign(state, next);
  if (publish) publishWorkspace();
}

export function storageDescription() {
  if (restoreNeedsReload)
    return "Wczytano kopię. Odśwież stronę, aby ponownie połączyć się z zapisanymi klasami.";
  if (local) return;
  return temporaryCopy
    ? "Kopia jest otwarta tylko w tej karcie. Po odświeżeniu wrócą zapisane klasy i listy."
    : "Zapis w tej przeglądarce jest niedostępny. Przed odświeżeniem pobierz kopię.";
}

export function restoreRequiresReload() {
  return restoreNeedsReload;
}

export function hasDurableWorkspace() {
  return !!local;
}

export async function exportSession() {
  if (restoreNeedsReload)
    throw new Error(
      "Wczytano kopię. Odśwież stronę, aby ponownie połączyć się z zapisanymi klasami.",
    );
  await work?.flush();
  return exportTools(state, ocenomat.cabinets(), local);
}

export async function previewSession(text: string) {
  const shared = isShared();
  if (shared) {
    if (await hasPendingSession().catch(() => true))
      throw new Error("Przed zastąpieniem wspólnych danych pobierz lub wyślij oczekujące zmiany.");
    if (deliveryState() === "attention" || deliveryState() === "generation")
      throw new Error("Najpierw rozwiąż konflikt w synchronizacji.");
  }
  return { ...(await previewTools(text, local, { shared })), basis: await restoreBasis() };
}

export async function importSession(file: Awaited<ReturnType<typeof previewSession>>) {
  if (isShared()) {
    if (!file.classroom) throw new Error("Kopia nie zawiera zapisanych klas.");
    await restoreSharedClassroom(file.classroom, file.savedAt, file.basis);
    location.reload();
    return true;
  }
  const now = Date.now();
  const next = file.replacement
    ? initialWorkspace(false)
    : "workspace" in file && file.workspace
      ? resumeBackupClocks(file.workspace, file.savedAt, now)
      : null;
  if (!next) return false;
  if (file.replacement) {
    const { db, revision } = file.replacement;
    if (local !== db) throw new Error();
    await work?.flush();
    const preview = db.admin.previewBackup(restoredClassroom(file.classroom, file.savedAt, now));
    await preview.replace(revision);
    work?.close();
    work = undefined;
    try {
      await db.reload();
    } catch {
      db.close();
      local = undefined;
      restoreNeedsReload = true;
      announce("Wczytano kopię. Odśwież stronę, aby zobaczyć zapisane klasy i listy.");
    }
  } else {
    work?.close();
    work = undefined;
    local?.close();
    local = undefined;
    temporaryCopy = true;
    restoreNeedsReload = false;
  }
  teamDestination = undefined;
  route?.dispose();
  route = null;
  if (!file.replacement) {
    if (!("ocenomat" in file)) return false;
    applyWorkspace(next);
    ocenomat.publish(file.ocenomat, currentPage === "ocenomat");
    return true;
  }
  if (local) {
    try {
      applyWorkspace(next, false);
      await connectWork(local, true);
    } catch {
      local.close();
      local = undefined;
      restoreNeedsReload = true;
      announce("Wczytano kopię. Odśwież stronę, aby zobaczyć zapisane dane.");
    }
  }
  return true;
}

/** Advance expired timer phases and update countdown faces across the active page. */
function tick() {
  const time = Date.now();
  // Every device can derive elapsed time from the saved deadline without submitting an edit.
  const cykChanged = !work?.savingTimer() && timerCommands.tick(time);
  setNow(time);
  if ((currentPage === "cyk" || currentPage === "home") && cykChanged) render();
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
        classes: choicesFor(tool),
        roster: source(tool),
        changed: hasRosterChange(source(tool)),
        game: state.game,
        sharedLists: !!local,
        draftName: activityIndex(state, tool).active.name,
        board: state.game.stage === "live" || state.game.stage === "paused",
      };
    case "losik":
    case "sklady": {
      const snapshot = source(tool);
      const group = local?.groups.get(snapshot.classId);
      const roster = group?.lifecycle.value.state === "active" ? sessionRoster(group) : snapshot;
      const students = roster.students.filter((person) => !roster.excluded.includes(person.id));
      const data = {
        ...heading,
        roster,
        students,
        classes: choicesFor(tool),
        count: students.length,
        changed: hasRosterChange(snapshot),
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
  if (local) rememberSelections(state);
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
    }
  }
  renderedHash = location.hash;
  renderedEntry = window.navigation?.currentEntry?.key;
  const next = pageFor(renderedHash);
  const enteringOcenomat = next === "ocenomat" && currentPage !== next;
  if (next === "sklady" && currentPage !== next) teamDestination ??= state.teamDestination;
  if (next !== "sklady") clearTeamDestination();
  currentPage = next;
  document.body.dataset.page = next;
  if (board) endBoard(false);
  render();
  window.scrollTo(0, 0);
  if (enteringOcenomat) ocenomat.enter();
  else if (next !== "ocenomat") requireId("main").focus({ preventScroll: true });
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
    { resetForm },
  );
}

/** A redraw can still be saving when an editor captures the group's versions. */
async function openGroupEditor(tool: ActivityTool | "ocenomat", open: () => void | Promise<void>) {
  const selection = () => (tool === "ocenomat" ? lockerSession : source(tool).classId);
  const selected = selection();
  const pending = work;
  try {
    await pending?.flushGroups();
  } catch {
    // The queue reports the failed write and rolls back the displayed result.
    return;
  }
  if (
    pending !== work ||
    currentPage !== tool ||
    selected !== selection() ||
    document.querySelector("dialog[open]")
  )
    return;
  return open();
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
      if (isActivityTool(tool)) return openGroupEditor(tool, () => editClass(undefined, tool));
      return;
    case "name-list":
      if (isActivityTool(tool)) return openGroupEditor(tool, () => nameList(tool));
      return;
    case "edit-roster":
      if (!isActivityTool(tool)) return;
      return openGroupEditor(tool, () => {
        if (tool === "gramy") {
          if (state.game.stage !== "setup") return;
          const entry = findClass(source(tool).classId);
          if (entry && !entry.archived) return editClass(entry.id);
        }
        return openRoster(tool, true);
      });
    case "paste":
      if (isActivityTool(tool)) return openGroupEditor(tool, () => openRoster(tool, false));
      return;
    case "participants":
      if (isActivityTool(tool)) return openGroupEditor(tool, () => editParticipants(tool));
      return;
    case "refresh-roster":
      return isActivityTool(tool) ? refreshSource(tool) : undefined;
    case "edit-teams":
      return openGroupEditor("sklady", () => editTeams());
    case "play-teams": {
      const excluded = new Set(source("sklady").excluded);
      const teams = state.groups.teams
        .map((team) => ({
          ...team,
          members: team.members
            .filter((member) => !excluded.has(member.id))
            .map((member) => ({ ...member })),
        }))
        .filter((team) => team.members.length);
      if (teams.length < 2)
        return announce("Do gry potrzebne są co najmniej dwie drużyny. Odśwież listę.");
      return handOffTeams(teams);
    }
    case "show-picker-queue":
      return showFullQueue(picker.queue, participants("losik"), source("losik").students);
    case "draw-person":
      return drawPerson();
    case "redraw-person":
      return drawPerson(true);
    case "skip-person": {
      const list = state.sources.losik;
      if (!list) return;
      const present = participants("losik").filter((student) => student.id !== picker.current);
      const redraw = present.some((student) => !picker.drawn.includes(student.id));
      const db = local;
      const group = db?.groups.get(list.classId);
      if (db && group?.lifecycle.value.state === "active") {
        void db
          .saveAttendance(group, new Set(present.map((person) => person.id)), [])
          .then((saved) => {
            if (
              local === db &&
              source("losik").classId === list.classId &&
              saved.draw.version === db.groups.get(list.classId)?.draw.version &&
              !state.picker.current &&
              currentPage === "losik" &&
              redraw
            )
              drawPerson();
          })
          .catch((error) => announce(saveError(error)));
        return;
      }
      if (!list.excluded.includes(picker.current)) list.excluded.push(picker.current);
      updateAttendance(picker, present);
      if (redraw) drawPerson();
      else render();
      return;
    }
    case "draw-queue":
      picker.queue = makePickerQueue(participants("losik"));
      picker.served = [];
      return commit("losik");
    case "next-person":
      advancePickerTurn(picker);
      return commit("losik");
    case "defer-person":
      deferPickerTurn(picker.queue);
      return commit("losik");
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
      const entry = choicesFor(tool).find((entry) => entry.id === value);
      if (entry && source(tool).classId !== value) setSource(tool, entry);
      else if (!entry && source(tool).classId) setSource(tool, { name: "", students: [] });
      return;
    }
    case "group-count":
    case "group-size": {
      if (change === "group-count") groups.count = Number(value);
      else groups.size = Number(value);
      return commit("sklady");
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
  }
}

async function runDialogSave(
  form: HTMLFormElement,
  action: () => Promise<string | null>,
  saved: () => void,
) {
  if (submittingForm) return;
  const result = await whileSubmitting(form, action);
  if (result === null || !dialog.open || !dialog.contains(form)) return;
  if (!result) {
    saved();
  } else {
    setDialogMessage(result);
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
        try {
          return await apply(data, proposal);
        } catch (error) {
          if (error instanceof CommittedReadError) {
            if (dialog.contains(form)) close();
            announce(error.message);
            return null;
          }
          return saveError(error);
        }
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
    const groups = state.groups;
    if (data.has("group-count")) groups.count = Number(data.get("group-count"));
    if (data.has("group-size")) groups.size = Number(data.get("group-size"));
    if (groups.locked.length) {
      const { mode } = groups;
      const quantity = groups[mode];
      await openGroupEditor("sklady", () => {
        if (
          form.isConnected &&
          groups === state.groups &&
          groups.mode === mode &&
          groups[mode] === quantity &&
          form.checkValidity()
        )
          drawGroups(form, event.submitter);
      });
    } else drawGroups(form, event.submitter);
  }
}
async function connectWork(db: ParticipantStore, restoring = false) {
  replaceClasses(
    [...db.groups.values()]
      .filter((group) => group.scope.value.scope === "class")
      .map(directoryEntry),
  );
  for (const tool of ["losik", "sklady"] as const) {
    const key = initialSelection(tool);
    const group =
      key !== null
        ? db.groups.get(key)
        : ([...db.groups.values()].find(
            (group) => group.scope.value.scope === "quick" && group.scope.value.tool === tool,
          ) ?? db.groups.get("demo"));
    if (group?.lifecycle.value.state === "active") state.sources[tool] = sessionRoster(group);
  }
  work = await openWork(db, state, {
    cabinets: ocenomat.cabinets,
    publish(cabinets) {
      lockerSessions = bindLockerSessions();
      lockerSession = undefined;
      setDisplayedLockerTurns(undefined);
      if (restoring) ocenomat.publish(cabinets, false);
      else ocenomat.refresh(cabinets);
    },
    changed(tool) {
      if (tool === "cyk") timerCommands.receivedTimer();
      if (currentPage === tool || currentPage === "home") render();
    },
    failed(error) {
      announce(toolError(error));
    },
  });
  if (restoring && currentPage === "ocenomat") ocenomat.enter();
  restoring = false;
  for (const tool of ["losik", "sklady"] as const) {
    const group = db.groups.get(source(tool).classId);
    if (group) work.show(tool, group);
  }
  render();
}

/** Connect the shell, native dialogs, and route listeners. */
export async function initialize(ocenomatView: typeof ocenomat, actions: ToolNavigation) {
  navigation = actions;
  ocenomat = ocenomatView;
  main = requireId("activity-view");
  dialog = requireId<HTMLDialogElement>("dialog");
  status = requireId("status");
  ocenomat.onChange((id, machine) => work?.saveCabinet(id, machine));
  let session;
  try {
    session = await initializeSession();
    local = await openParticipants(
      state.classes[0],
      ocenomat.cabinets().machines[0],
      publishGroups,
      () => {
        announce("Nie udało się odświeżyć list. Otwórz stronę ponownie.");
      },
      { admin: session.admin, seed: session.kind === "local" },
    );
    await connectWork(local);
  } catch {
    local?.close();
    local = undefined;
    if (session?.kind === "shared" || hasSavedEnrollment()) {
      const app = document.getElementById("app");
      if (app) {
        app.setAttribute("role", "alert");
        app.textContent =
          "Nie udało się otworzyć wspólnych danych. Odśwież stronę. Nie usuwaj danych przeglądarki.";
      }
      return;
    }
    seedDemoRosters(state);
  }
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
    if (!hasDialogDraft(dialog)) requestDismiss(dialog);
  });
  dialog.addEventListener("cancel", (event) => {
    if (submittingForm) {
      event.preventDefault();
    } else if (guardDraft(dialog)) event.preventDefault();
  });
  main.addEventListener("input", (event) => {
    const control = event.target;
    if (!(control instanceof HTMLInputElement)) return;
    const change = control.dataset.change;
    if (control.type === "number" && change?.startsWith("group-")) handleChange(control);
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
  tick();
  setInterval(tick, 200);
}
