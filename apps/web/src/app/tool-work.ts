import { activeGame, decodeGames, encodeGames } from "./game-work.ts";
import { groupWork } from "./group-workspace.ts";
import { decodeTimer, encodeTimer } from "./timer-record.ts";
import { initialSelection } from "./tab-session.ts";
import { openTool } from "./tool-store.ts";
import {
  planAttendance,
  projectLocker,
  projectSession,
  type ParticipantStore,
} from "./participant-store.ts";
import type { Workspace, Student, LockerSession } from "./workspace-schema.ts";
import { previewQuickList } from "../features/participants/quick.ts";
import { promotionChanges, quickNameChanges } from "../features/participants/groups.ts";
import {
  requiredGuardsForChanges,
  type GroupSnapshot,
  type QuickSlotSnapshot,
} from "../features/participants/model.ts";
import type { CabinetSet, CabinetState } from "../features/ocenomat/types.ts";
import type { ActivityTool } from "../features/activities/model.ts";
import type { GameRecord } from "../storage/types.ts";
import { GuardConflictError } from "../storage/errors.ts";
import { turnsForRound } from "../features/ocenomat/turn-settings.ts";

type Tool = ActivityTool | "cyk" | "ocenomat";

function quickRoster(slot: QuickSlotSnapshot, students: Student[]) {
  const plan = previewQuickList(
    slot,
    students.map((person) => person.name),
  );
  const roster = {
    classId: plan.newList.groupId,
    label: "Szybka lista",
    excluded: [],
    students: plan.newList.members.map(({ participantId, displayName, label }) => ({
      id: participantId,
      name: displayName,
      label,
    })),
  };
  return { plan, roster };
}

export async function openWork(
  db: Pick<ParticipantStore, "store" | "groups" | "refresh">,
  state: Workspace,
  ui: {
    cabinets(): CabinetState;
    publish(cabinets: CabinetState): void;
    changed(tool: Tool): void;
    failed(error: unknown): void;
  },
) {
  let ready = false;
  const pendingDrafts = new Map<string, GameRecord>();
  const pendingSessions = new Map<string, LockerSession>();
  const groups = groupWork(db, state, ui.failed, ui.changed);
  const timer = await openTool<"timer">(
    db.store,
    { kind: "timer" },
    () => "timer",
    ([value]) => {
      // Timer commands hold this object for the lifetime of the tab.
      delete state.timer.finished;
      delete state.timer.sound;
      Object.assign(state.timer, decodeTimer(value));
      if (ready) ui.changed("cyk");
    },
    ui.failed,
  );
  const games = await openTool<"game">(
    db.store,
    { kind: "game" },
    (item) => item.header.id,
    (values, unchanged) => {
      const active = ready ? state.activities?.gramy?.active.id : initialSelection("game");
      // Started games own their historical lineups. Only drafts follow a deleted group.
      pendingDrafts.clear();
      const available = values.filter((value) => {
        const { data, roster } = value;
        if (data.stage !== "setup" || !roster?.classId || db.groups.has(roster.classId))
          return true;
        pendingDrafts.set(value.header.id, value);
        return false;
      });
      decodeGames(state, available, active ?? undefined, unchanged);
      const group = db.groups.get(state.sources.gramy?.classId);
      if (group) projectSession(state, "gramy", group);
      if (ready) ui.changed("gramy");
    },
    ui.failed,
  );
  const cabinets = await openTool<"cabinet">(
    db.store,
    { kind: "cabinet" },
    (item) => item.machine.id,
    (values, unchanged) => {
      const machines = values.map((item) => item.machine);
      const activeId = ui.cabinets().activeId;
      const previous = state.lockerSessions;
      state.lockerSessions = Object.create(null);
      pendingSessions.clear();
      for (const { machine, session: stored } of values) {
        const session =
          unchanged.has(machine.id) &&
          (!stored || previous?.[machine.id]?.rosterKey === stored.rosterKey)
            ? (previous?.[machine.id] ?? stored)
            : stored;
        if (!session) continue;
        if (session.rosterKey.startsWith("class:")) {
          const group = db.groups.get(session.rosterKey.slice(6));
          if (!group) {
            pendingSessions.set(machine.id, session);
            continue;
          }
          projectLocker(session, group);
        }
        state.lockerSessions![machine.id] = session;
      }
      ui.publish({
        machines,
        activeId: machines.find((m) => m.id === activeId)?.id ?? machines[0]?.id ?? null,
      });
      if (ready) ui.changed("ocenomat");
    },
    ui.failed,
  );
  ready = true;

  function saveCabinet(id: string, machine?: CabinetSet) {
    if (!machine) return cabinets.save([], { remove: id });
    const session = pendingSessions.get(id) ?? state.lockerSessions?.[id];
    const roundId = machine.round?.boxes[0]?.id;
    return cabinets.save([
      session && roundId ? { machine, session: turnsForRound(session, roundId) } : { machine },
    ]);
  }
  function save(tool: ActivityTool | "cyk") {
    switch (tool) {
      case "cyk":
        return timer.save([encodeTimer(state.timer)]);
      case "gramy":
        return games.save(encodeGames(state));
      default:
        return groups.save(tool);
    }
  }
  return {
    save,
    savingTimer: timer.busy,
    saveActiveGame: () => games.save([activeGame(state)]),
    saveGameProposal: (game: GameRecord) => games.save([game], { staged: true }),
    saveTimerProposal: (next: Workspace["timer"]) =>
      timer.save([encodeTimer(next)], { staged: true }),
    saveCabinet,
    groupsChanged(removed?: string) {
      // Tools and their linked groups can arrive in either order.
      for (const [id, session] of pendingSessions) {
        const key = session.rosterKey.slice(6);
        const group = db.groups.get(key);
        if (!group && key !== removed) continue;
        pendingSessions.delete(id);
        if (!group) continue;
        projectLocker(session, group);
        const current = state.lockerSessions?.[id];
        if (current) Object.assign(current, session);
        else state.lockerSessions![id] = session;
      }
      for (const [key, draft] of pendingDrafts) {
        if (!draft.roster || !db.groups.has(draft.roster.classId)) continue;
        pendingDrafts.delete(key);
        const { header, ...item } = draft;
        state.activities?.gramy?.saved.push({ ...header, ...item });
      }
    },
    removeGame: (remove: string) => games.save([], { remove, staged: true }),
    async attachGameList(slot: QuickSlotSnapshot, students: Student[]) {
      const { plan, roster } = quickRoster(slot, students);
      const game = activeGame(state);
      await games.save([{ ...game, roster }], { related: plan });
      state.sources.gramy = roster;
      await db.refresh(plan.newList.groupId);
    },
    async saveLockerSettings(
      machine: CabinetSet,
      session: LockerSession,
      group: GroupSnapshot | undefined,
      name: string,
      promote: boolean,
    ) {
      let related;
      if (group && name) {
        const changes =
          group.scope.value.scope === "quick" && !promote
            ? quickNameChanges(group, name)
            : promotionChanges(group, name);
        related = {
          fence: group.fence,
          changes,
          guards: requiredGuardsForChanges(group, changes, true),
        };
        session.rosterLabel = name;
      } else if (group) {
        const current = state.lockerSessions?.[machine.id];
        related = await planAttendance(
          db.store,
          group,
          new Set(session.students.map((person) => person.id)),
          session.students.filter((person) => !group.profiles.has(person.id)),
          machine.id,
        );
        if (state.lockerSessions?.[machine.id] !== current) throw new GuardConflictError([]);
        session.roster = [
          ...(session.roster ?? []).filter((person) => !person.temporary),
          ...(session.guests ?? []),
        ];
      }
      await cabinets.save([{ machine, session }], { related, staged: true });
      pendingSessions.delete(machine.id);
      return related?.changes.length ? group?.groupId : undefined;
    },
    async attachLockerList(
      slot: QuickSlotSnapshot,
      students: Student[],
      machine: CabinetSet,
      session: LockerSession,
      mode: LockerSession["mode"],
    ) {
      const { plan, roster } = quickRoster(slot, students);
      if (machine.round?.boxes[0]?.id !== session.roundId)
        throw new Error("Brak aktualnej rundy skrytek.");
      const next: LockerSession = {
        ...session,
        mode,
        rosterKey: "class:" + roster.classId,
        rosterLabel: roster.label,
        roster: roster.students,
        guests: [],
        drawn: [],
        served: [],
        queue: [],
        current: "",
        students: roster.students,
      };
      await cabinets.save([{ machine, session: next }], { related: plan });
      pendingSessions.delete(machine.id);
      Object.assign(session, next);
      return roster.classId;
    },
    saveGames: (draft: Workspace) => games.save(encodeGames(draft), { staged: true }),
    show: groups.show,
    flushGroups: groups.flush,
    async flush() {
      await Promise.all([groups.flush(), timer.flush(), games.flush(), cabinets.flush()]);
    },
    close() {
      ready = false;
      timer.close();
      games.close();
      cabinets.close();
    },
  };
}
