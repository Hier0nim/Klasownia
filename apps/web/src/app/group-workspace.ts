import { transactGroupChanges } from "../features/participants/model.ts";
import type { GroupSnapshot, RecordChange } from "../storage/types.ts";
import {
  decodeDivision,
  decodeDraw,
  divisionRoster,
  encodeDivision,
  encodeDraw,
} from "./group-work.ts";
import { writeQueue } from "./tool-store.ts";
import type { ParticipantStore } from "./participant-store.ts";
import type { Workspace } from "./workspace-schema.ts";

type Tool = "losik" | "sklady";

/** Source changes select the group's work, never the previous group's displayed result. */
export function groupWork(
  db: Pick<ParticipantStore, "groups" | "store" | "refresh">,
  state: Workspace,
  failed: (error: unknown) => void,
  changed: (tool: Tool) => void,
) {
  const pending = new Map<
    string,
    { queue: ReturnType<typeof writeQueue>; version: string; restore: () => void }
  >();
  const displayed = new Map<Tool, string>();
  const key = (tool: Tool, group: GroupSnapshot) => `${tool}:${group.groupId}`;

  function show(tool: Tool, group: GroupSnapshot, force = false) {
    const slot = tool === "losik" ? group.draw : group.division;
    const target = key(tool, group);
    const version = target + slot.version;
    const batch = pending.get(target);
    if (batch) {
      if (force) batch.restore();
      return;
    }
    if (!force && displayed.get(tool) === version) return;
    displayed.set(tool, version);
    if (tool === "losik") state.picker = decodeDraw(group);
    else {
      state.sources.sklady = divisionRoster(group);
      state.groups = decodeDivision(group, state.sources.sklady);
    }
  }

  function save(tool: Tool) {
    const source = state.sources[tool]?.classId;
    const group = db.groups.get(source);
    if (!group || group.lifecycle.value.state !== "active") return;
    const target = key(tool, group);
    const change: RecordChange =
      tool === "losik"
        ? {
            op: "put",
            target: { kind: "draw", groupId: group.groupId },
            expected: group.draw.version,
            value: encodeDraw(state.picker),
          }
        : {
            op: "put",
            target: { kind: "division", groupId: group.groupId },
            expected: group.division.version,
            value: encodeDivision(state.groups, group),
          };
    // Gramy can request a handoff before the first division write completes.
    if (change.value.status === "realized" && "teams" in change.value)
      change.value.teams.forEach(({ teamId }, index) => {
        state.groups.teams[index].teamId = teamId;
      });
    // Returning to this group before its write finishes must show the pending result.
    const { picker, groups } = state;
    const restore =
      tool === "losik"
        ? () => {
            state.picker = picker;
          }
        : () => {
            state.groups = groups;
          };
    const batch = pending.get(target) ?? {
      queue: writeQueue(failed),
      version: change.expected,
      restore,
    };
    batch.restore = restore;
    pending.set(target, batch);
    const task = batch.queue.run(async () => {
      const current = db.groups.get(source);
      if (!current) throw new Error("Group removed");
      const slot = current[change.target.kind];
      if (JSON.stringify(slot.value) === JSON.stringify(change.value)) return;
      const result = await transactGroupChanges(db.store, group, [
        { ...change, expected: batch.version },
      ]);
      const token = result.changes[0].token;
      batch.version = token;
      if (state.sources[tool]?.classId === source) displayed.set(tool, target + token);
      await db.refresh(group.groupId);
    });
    const finish = (rollback = false) => {
      if (batch.queue.busy() || pending.get(target) !== batch) return;
      pending.delete(target);
      const latest = db.groups.get(source);
      if (
        latest &&
        state.sources[tool]?.classId === source &&
        (rollback || latest[change.target.kind].version !== batch.version)
      ) {
        show(tool, latest, true);
        changed(tool);
      }
    };
    void task.then(
      () => finish(),
      () => finish(true),
    );
    return task;
  }

  return {
    show,
    save,
    async flush() {
      // Another group can start saving while the first queues drain.
      while (pending.size) {
        await Promise.all([...pending.values()].map(({ queue }) => queue.flush()));
      }
    },
  };
}
