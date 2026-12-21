import { timerRef } from "../../storage/index.ts";
import type { ClassroomStore, StoredRecordFor, TimerRecord } from "../../storage/index.ts";

export type StoredTimer = StoredRecordFor<"timer">;

export async function readTimer(store: ClassroomStore): Promise<StoredTimer> {
  const record = await store.read(timerRef());
  if (!record) {
    throw new Error("The workspace timer slot is missing.");
  }
  return record;
}

export async function writeTimer(
  store: ClassroomStore,
  expected: string,
  value: TimerRecord,
): Promise<StoredTimer> {
  const result = await store.transact({
    fence: store.fence,
    guards: [],
    changes: [
      {
        op: "put",
        target: timerRef(),
        expected,
        value,
      },
    ],
  });
  const change = result.changes[0];
  if (!change) {
    throw new Error("Timer transaction did not commit a change.");
  }
  return { kind: "timer", target: timerRef(), value, version: change.token };
}
