import { Attendance } from "../features/classes/attendance.tsx";
import { createAttendance } from "../features/classes/attendance-model.ts";
import { RosterEditor } from "../features/classes/roster-editor.tsx";
import { canEditRoster, readRoster } from "../features/classes/roster-model.ts";
import { guestCount, personCount } from "../features/classes/views.tsx";
import {
  archiveGroup,
  restoreGroup,
  deletionPlan,
  commitPreview,
  nameQuickGroup,
  orderedParticipants,
  type GroupSnapshot,
  type QuickSlotSnapshot,
} from "../features/participants/index.ts";
import { For, Show, createSignal, flush } from "solid-js";
import { GuardConflictError } from "../storage/index.ts";
import { requireId } from "../ui/dom.ts";
import type { JSX } from "@solidjs/web";
import type { DialogAction } from "../ui/controls.tsx";
import {
  activityIndex,
  activityRecord,
  type ActivityTool,
  type RosterEntry,
} from "../features/activities/model.ts";
import { updateAttendance } from "../features/losik/turns.ts";
import { updateDivisionAttendance } from "../features/teams/division-model.ts";
import {
  directoryEntry,
  projectSession,
  saveError,
  sessionRoster,
  type ParticipantStore,
} from "./participant-store.ts";
import { saveRosterWithDivision } from "./group-work.ts";
import type { Workspace, Student, SavedClass } from "./workspace-schema.ts";
import { id } from "./storage.ts";

function sameRosterIds(before: GroupSnapshot, after: GroupSnapshot) {
  return (
    after.lifecycle.value.state === "active" &&
    before.scope.value.scope === after.scope.value.scope &&
    JSON.stringify(before.order.value.participantIds) ===
      JSON.stringify(after.order.value.participantIds)
  );
}

interface ParticipantUI {
  state: Workspace;
  local(): ParticipantStore | undefined;
  page(): string;
  dialogOpen(): boolean;
  openDialog(
    title: string,
    content: () => JSX.Element,
    submit?: string,
    action?: DialogAction,
    scope?: "workspace" | "item",
    completion?: { message?: string; focusAfterSave?: string; changed?: () => boolean },
  ): void;
  applySource(tool: ActivityTool, entry: RosterEntry, draft: Workspace): void;
  setSource(tool: ActivityTool, entry: RosterEntry): void;
  attachGameList(slot: QuickSlotSnapshot, students: Student[]): Promise<void>;
  publishGroups(removed?: string): void;
  replaceClasses(entries: SavedClass[]): void;
  announce(message: string): void;
  render(): void;
}

export function participantDialogs(ui: ParticipantUI) {
  const { state, openDialog, announce, render } = ui;
  const findClass = (key?: string) => state.classes.find((entry) => entry.id === key);
  /** Read the text produced by a native form control. @param data Submitted form. @param key Control name. */
  function formText(data: FormData, key: string) {
    const value = data.get(key);
    return typeof value === "string" ? value : "";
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
        Lista zawiera powtórzone identyfikatory, puste imiona lub tekst, którego nie można
        wyświetlić w jednym wierszu. Dane pozostały bez zmian. Możesz pobrać kopię zapasową.
      </p>
    ));
  }

  /** Edit a saved class or start a new one, optionally from a tool's roster. */
  function editClass(key?: string, tool?: ActivityTool) {
    const entry = findClass(key);
    const list = tool ? state.sources[tool] : null;
    const db = ui.local();
    const linked = db?.groups.get(key ?? list?.classId ?? "");
    const group = linked?.lifecycle.value.state === "active" ? linked : undefined;
    const initial = group
      ? directoryEntry(group).students
      : entry?.students || list?.students || [];
    if (blockedRoster(initial, entry?.name)) return;
    const saveAsClass = !entry && list ? "Zapisz jako klasę" : null;
    let activeGroup = group;
    const [conflict, setConflict] = createSignal<{ name: string; students: Student[] } | null>(
      null,
    );
    openDialog(
      entry ? "Edytuj klasę" : (saveAsClass ?? "Dodaj klasę"),
      () => (
        <>
          <Show when={conflict()}>
            {(info) => (
              <p class="kl-hint roll-notice" data-testid="roster-conflict">
                <strong>Aktualny zapis:</strong>{" "}
                {info().students.length
                  ? `${info().name}: ${info()
                      .students.map((student) => student.name)
                      .join(", ")} (${personCount(info().students.length)})`
                  : info().name}
              </p>
            )}
          </Show>
          <RosterEditor className={entry?.name ?? ""} students={initial} />
        </>
      ),
      entry ? "Zapisz zmiany" : (saveAsClass ?? "Zapisz klasę"),
      async (data, draft) => {
        const students = readRoster(data, initial, list ? "promote" : "edit");
        if (!students) return "Sprawdź imiona na liście.";
        const value = formText(data, "class-name");
        const name = value === entry?.name ? value : value.trim();
        if (!name || !students.length) return "Wpisz nazwę i co najmniej jedno imię.";
        if (db) {
          try {
            const saved = await db.saveRoster(activeGroup, students, name);
            if (tool && list && db === ui.local() && state.sources[tool] === list) {
              Object.assign(list, { classId: saved.groupId, label: name });
              render();
            }
            return "";
          } catch (error) {
            if (!(error instanceof GuardConflictError) || !activeGroup) throw error;
            const latest = await db.store.readGroup(activeGroup.groupId).catch(() => null);
            if (!latest) return "Nie udało się odczytać aktualnego zapisu. Spróbuj ponownie.";
            const current = directoryEntry(latest);
            setConflict({ name: current.name, students: current.students });
            if (latest.lifecycle.value.state !== "active")
              return "Ta klasa jest w archiwum. Zamknij okno i odśwież listę.";
            if (!sameRosterIds(activeGroup, latest))
              return "Skład listy zmienił się w innej karcie. Otwórz aktualną listę przed zmianą składu.";
            activeGroup = latest;
            return "Klasa zmieniła się w innej karcie. Ponowny zapis zastąpi pokazane dane.";
          }
        }
        const next = { ...entry, id: entry?.id ?? id(), name, students };
        if (entry) {
          draft.classes = draft.classes.map((item) => (item.id === entry.id ? next : item));
        } else {
          draft.classes.push(next);
        }
        // Link the class without changing this lesson's roster or teams.
        if (!entry && tool && draft.sources[tool]) {
          draft.sources[tool].classId = next.id;
          draft.sources[tool].label = name;
        }
        return "";
      },
      db ? "item" : "workspace",
      {
        message: entry ? "Zapisano zmiany." : "Zapisano klasę.",
        focusAfterSave: !entry && !list && !state.classes.length ? "#add-class" : undefined,
      },
    );
  }

  async function toggleClassArchive(key: string) {
    const entry = findClass(key);
    if (!entry) return;
    const archived = !entry.archived;
    const db = ui.local();
    const group = db?.groups.get(key);
    if (db && group) {
      try {
        await (archived ? archiveGroup : restoreGroup)(db.store, group);
        await db.refresh(group.groupId);
      } catch (error) {
        return announce(
          error instanceof GuardConflictError
            ? "Klasa zmieniła się w innej karcie. Spróbuj ponownie."
            : saveError(error),
        );
      }
      if (ui.local() !== db || ui.page() !== "klasy") return;
    } else
      ui.replaceClasses(
        state.classes.map((item) => (item.id === key ? { ...entry, archived } : item)),
      );
    announce(archived ? "Przeniesiono klasę do archiwum." : "Przywrócono klasę.");
    flush();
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
    const db = ui.local();
    const group = db?.groups.get(key);
    const plan = group ? deletionPlan(group) : undefined;
    openDialog(
      "Usunąć klasę „" + entry.name + "”?",
      () => {
        const current = plan;
        if (!current) return <p>Usuniesz listę klasy.</p>;
        const counts = current.guestCount
          ? [personCount(current.memberCount), guestCount(current.guestCount)].join(", ")
          : personCount(current.memberCount);
        return <p>Usuniesz klasę ({counts}) wraz z obecnością, losowaniem i podziałem.</p>;
      },
      "Usuń klasę",
      async (_, draft) => {
        if (db && plan) {
          await commitPreview(db.store, plan);
          db.groups.delete(key);
          ui.publishGroups(key);
          return "";
        }
        draft.classes = draft.classes.filter((item) => item.id !== key);
        return "";
      },
      plan ? "item" : "workspace",
      { focusAfterSave: state.classes.length === 1 ? "#add-class" : undefined },
    );
  }

  /** Only a new list changes the active lesson. Edits keep its source link and attendance. */
  async function openRoster(tool: ActivityTool, editing: boolean) {
    const db = ui.local();
    if (tool === "gramy" && (!db || state.game.stage !== "setup" || state.game.teams.length))
      return;
    const original = state.sources[tool];
    const game = state.game;
    const linked = db?.groups.get(original?.classId ?? "");
    const group = linked?.lifecycle.value.state === "active" ? linked : undefined;
    const list = editing ? state.sources[tool] : undefined;
    if (list) {
      const entry = findClass(list.classId);
      if (entry && !entry.archived) return editClass(entry.id);
      if (blockedRoster(list.students)) return;
    }
    const slot = !editing && db ? await db.store.readQuickSlot(tool).catch(() => null) : undefined;
    if (slot === null) return announce("Nie udało się odczytać listy.");
    if (
      db !== ui.local() ||
      original !== state.sources[tool] ||
      ui.page() !== tool ||
      ui.dialogOpen()
    )
      return;
    const initial = editing && group ? directoryEntry(group).students : (list?.students ?? []);
    let activeSlot = slot;
    let activeGroup = group;
    const quickSummary = (target: GroupSnapshot | null | undefined) => {
      if (!target) return null;
      const names = orderedParticipants(target).map((person) => person.displayName);
      return { names, count: names.length };
    };
    const [replaceInfo, setReplaceInfo] = createSignal(quickSummary(activeSlot?.group));
    const [quickConflict, setQuickConflict] = createSignal(false);
    const [rosterConflict, setRosterConflict] = createSignal<{
      names: string[];
      count: number;
    } | null>(null);
    openDialog(
      editing ? "Edytuj listę" : "Nowa lista",
      () => (
        <>
          <Show when={replaceInfo()}>
            {(info) => (
              <p
                class="kl-hint roll-notice"
                data-testid={quickConflict() ? "roster-conflict" : "quick-replace-summary"}
              >
                {quickConflict() ? "Aktualna szybka lista: " : "Obecna szybka lista: "}
                {`${info().names.slice(0, 3).join(", ")}${info().count > 3 ? "…" : ""} (${personCount(info().count)})`}
              </p>
            )}
          </Show>
          <Show when={rosterConflict()}>
            {(info) => (
              <p class="kl-hint roll-notice" data-testid="roster-conflict">
                {`Aktualna lista: ${info().names.length ? info().names.join(", ") : "brak osób"} (${personCount(info().count)})`}
              </p>
            )}
          </Show>
          <RosterEditor students={initial} />
        </>
      ),
      editing ? "Zapisz zmiany" : activeSlot?.group ? "Zastąp szybką listę" : "Zapisz listę",
      async (data, draft) => {
        const students = readRoster(data, initial, "edit");
        if (!students) return "Sprawdź imiona na liście.";
        if (!students.length) return "Wpisz co najmniej jedno imię.";
        if (db && activeSlot) {
          try {
            if (tool === "gramy") {
              if (game !== state.game || db !== ui.local())
                return "Turniej się zmienił. Otwórz listę ponownie.";
              await ui.attachGameList(activeSlot, students);
              render();
              return "";
            }
            const saved = await db.saveQuick(activeSlot, students);
            const current = state.sources[tool];
            const replaced = !current && linked?.scope.value.scope === "quick";
            if (
              db === ui.local() &&
              (replaced || original?.classId === current?.classId) &&
              ui.page() === tool
            ) {
              ui.setSource(tool, directoryEntry(saved));
            }
            return "";
          } catch (error) {
            if (!(error instanceof GuardConflictError)) throw error;
            const latest = await db.store.readQuickSlot(tool).catch(() => null);
            if (!latest)
              return "Nie udało się odczytać aktualnej szybkiej listy. Spróbuj ponownie.";
            activeSlot = latest;
            setReplaceInfo(quickSummary(latest.group));
            setQuickConflict(true);
            return "Szybka lista zmieniła się w innej karcie. Sprawdź aktualną listę i zapisz ponownie.";
          }
        }
        if (db && activeGroup) {
          try {
            const saved =
              tool === "sklady" && state.groups.teams.length
                ? await saveRosterWithDivision(db, activeGroup, students, state.groups)
                : await db.saveRoster(activeGroup, students);
            activeGroup = saved;
            if (db === ui.local() && ui.page() === tool) {
              projectSession(state, tool, saved, true);
              render();
            }
            return "";
          } catch (error) {
            if (!(error instanceof GuardConflictError)) throw error;
            const latest = await db.store.readGroup(activeGroup.groupId).catch(() => null);
            if (!latest) return "Nie udało się odczytać aktualnej listy. Spróbuj ponownie.";
            const current = directoryEntry(latest).students;
            setRosterConflict({
              names: current.map((person) => person.name),
              count: current.length,
            });
            if (!sameRosterIds(activeGroup, latest))
              return "Skład listy zmienił się w innej karcie. Otwórz aktualną listę przed zmianą składu.";
            activeGroup = latest;
            return "Lista zmieniła się w innej karcie. Ponowny zapis zastąpi pokazane dane.";
          }
        }
        if (editing) {
          const roster = draft.sources[tool];
          roster.students = students;
          const ids = new Set(students.map((student) => student.id));
          roster.excluded = roster.excluded.filter((key) => ids.has(key));
          const present = roster.students.filter((person) => !roster.excluded.includes(person.id));
          if (tool === "losik") updateAttendance(draft.picker, present);
          else if (tool === "sklady") updateDivisionAttendance(draft.groups, present);
          return "";
        }
        const records = [activityRecord(draft, tool), ...activityIndex(draft, tool).saved];
        const labels = new Set(records.map((record) => record.roster?.label));
        let label = "Szybka lista";
        let number = 2;
        while (labels.has(label)) label = "Szybka lista " + number++;
        ui.applySource(tool, { name: label, students }, draft);
        return "";
      },
      db && (activeSlot || activeGroup) ? "item" : "workspace",
      // Creating a list replaces the opener with a button inside a collapsed chooser.
      {
        focusAfterSave: editing ? undefined : `#participants-${tool} > summary`,
      },
    );
  }
  function nameList(tool: ActivityTool) {
    const db = ui.local();
    const group = db?.groups.get(state.sources[tool]?.classId ?? "");
    if (!db || !group) return;
    let activeGroup = group;
    openDialog(
      "Nazwij listę",
      () => (
        <label class="kl-label">
          Nazwa listy
          <input class="kl-field" name="name" required maxlength="60" />
        </label>
      ),
      "Zapisz listę",
      async (data) => {
        const name = formText(data, "name").trim();
        if (!name) return "Wpisz nazwę listy.";
        try {
          await nameQuickGroup(db.store, activeGroup, name);
        } catch (error) {
          if (!(error instanceof GuardConflictError)) throw error;
          const latest = await db.store.readGroup(activeGroup.groupId).catch(() => null);
          if (!latest || latest.scope.value.scope !== "quick")
            return "Ta lista nie jest już szybką listą. Zamknij okno i wybierz aktualną listę.";
          activeGroup = latest;
          return "Lista zmieniła się w innej karcie. Zapisz ponownie.";
        }
        await db.refresh(activeGroup.groupId);
        if (ui.local() === db && state.sources[tool]?.classId === activeGroup.groupId) {
          state.sources[tool].label = name;
          render();
        }
        return "";
      },
      "item",
    );
  }

  function editParticipants(tool: ActivityTool) {
    const list = state.sources[tool];
    if (!list) return;
    const db = ui.local();
    const linked = db?.groups.get(list.classId);
    const group = linked?.lifecycle.value.state === "active" ? linked : undefined;
    const current = group ? sessionRoster(group) : list;
    const attendance = createAttendance(
      current.students,
      new Set(
        current.students
          .filter((person) => !current.excluded.includes(person.id))
          .map((person) => person.id),
      ),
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
      () => <Attendance draft={attendance} shared={!!group} />,
      "Zapisz zmiany",
      async (_, draft) => {
        const choices = attendance.read();
        if (!choices) return "Sprawdź imiona gości.";
        if (db && group) {
          await db.saveAttendance(group, choices.present, choices.added);
          return "";
        }
        const list = draft.sources[tool];
        list.excluded = list.students
          .filter((student) => !choices.present.has(student.id))
          .map((student) => student.id);
        list.students.push(...choices.added);
        if (tool === "losik")
          updateAttendance(
            draft.picker,
            list.students.filter((person) => !list.excluded.includes(person.id)),
          );
        if (tool === "sklady")
          updateDivisionAttendance(
            draft.groups,
            list.students.filter((person) => !list.excluded.includes(person.id)),
          );
        return "";
      },
      group ? "item" : "workspace",
      {
        changed: attendance.changed,
        message: "Zapisano uczestników.",
      },
    );
  }
  return {
    blockedRoster,
    showRosterWarning,
    editClass,
    toggleClassArchive,
    inspectClass,
    removeClass,
    openRoster,
    nameList,
    editParticipants,
  };
}
