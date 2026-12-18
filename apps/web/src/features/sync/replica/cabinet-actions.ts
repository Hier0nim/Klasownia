import { sameJson } from "../../../app/teaching-documents.ts";
import type { CabinetSet } from "../../ocenomat/types.ts";
import type { Snapshot } from "./rows.ts";

export type CabinetAction = {
  kind: "cabinet";
  setId: string;
  edit: "create" | "delete" | "editor" | "shuffle" | "open";
  boxId?: string;
};
/** The editor may change a task title without changing the existing round. */
export function cabinetCommand(
  rows: Snapshot,
  action: CabinetAction,
  before?: CabinetSet,
  after?: CabinetSet,
  allocation?: { attempt?: { operation: string; body: string } },
) {
  const id = () => crypto.randomUUID();
  if (action.edit === "create" && !before && after) {
    const ids = {
      tasks: after.tasks.map(id),
      roundId: after.round ? id() : undefined,
      boxes: after.round?.boxes.map(id),
    };
    return {
      operation: "teaching/ocenomat/create",
      expectedRevision: 0,
      change: { setId: id(), set: after, ids },
    } as const;
  }
  if (action.edit === "open") {
    const opened = before?.round?.boxes.find((box) => box.id === action.boxId);
    if (
      !before?.round ||
      !opened ||
      opened.opened ||
      !sameJson(after, {
        ...before,
        round: {
          ...before.round,
          boxes: before.round.boxes.map((box) => (box === opened ? { ...box, opened: true } : box)),
        },
      })
    )
      return;
    // Only the most recent allocation for this set may supply an offline door ID.
    if (allocation) {
      if (!allocation.attempt) return;
      const { change } = JSON.parse(allocation.attempt.body);
      const created: boolean = allocation.attempt.operation === "teaching/ocenomat/create";
      const roundId: string | undefined = created ? change.ids.roundId : change.roundId;
      const index = before.round.boxes.indexOf(opened);
      const boxId: string | undefined = created
        ? change.ids.boxes?.[index]
        : change.boxes[index]?.boxId;
      const source = created ? change.set.round?.boxes[index]?.id : change.boxes[index]?.sourceId;
      if (!roundId || !boxId || source !== opened.id) return;
      return {
        operation: "teaching/ocenomat/open",
        expectedRevision: 0,
        change: { setId: change.setId, roundId, boxId },
      } as const;
    }
  }
  const owner = rows.sets.find((row) => row.value?.id === action.setId);
  if (!owner || !before) return;
  const { setId } = owner.key;
  if (action.edit === "delete" && !after)
    return {
      operation: "teaching/ocenomat/delete",
      expectedRevision: owner.revision,
      change: { setId, layoutRevision: rows.layouts[0].revision },
    } as const;
  if (!after) return;
  const tasks = rows.tasks.filter((row) => row.key.setId === setId);
  function taskId(sourceId: string) {
    return tasks.find((row) => row.value?.id === sourceId)?.key.rowId;
  }
  if (action.edit === "editor") {
    const edited = after.tasks.filter(
      (task) => before.tasks.find((old) => old.id === task.id)?.title !== task.title,
    );
    if (edited.length !== 1) return;
    const { id, title } = edited[0];
    const task = tasks.find((row) => row.value?.id === id);
    if (
      task &&
      sameJson(after, {
        ...before,
        tasks: before.tasks.map((t) => (t.id === id ? { ...t, title } : t)),
      })
    )
      return {
        operation: "teaching/ocenomat/rename-task",
        expectedRevision: task.revision,
        change: { setId, taskId: task.key.rowId, title },
      } as const;
    return;
  }
  const round = rows.rounds.find((row) => row.key.setId === setId);
  if (action.edit === "shuffle" && after.round) {
    const boxes = after.round.boxes.map((box) => ({
      boxId: id(),
      sourceId: box.id,
      taskId: taskId(box.taskId),
    }));
    if (boxes.every((box) => box.taskId))
      return {
        operation: "teaching/ocenomat/shuffle",
        expectedRevision: round?.revision ?? 0,
        change: { setId, previousRoundId: round?.key.roundId, roundId: id(), boxes },
      } as const;
  }
  if (action.edit === "open" && round) {
    const box = rows.boxes.find(
      (row) =>
        row.key.setId === setId &&
        row.key.roundId === round.key.roundId &&
        row.value?.id === action.boxId,
    );
    if (box)
      return {
        operation: "teaching/ocenomat/open",
        expectedRevision: box.revision,
        change: { ...round.key, boxId: box.key.rowId },
      } as const;
  }
}
