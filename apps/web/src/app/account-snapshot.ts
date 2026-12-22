import { reviewBackup } from "../classroom/backup.ts";
import {
  TOOL_OWNERS,
  initialQuickValue,
  initialTimerValue,
  type StoreAdmin,
  type StoredRecord,
} from "../storage/index.ts";

export interface RecordSummary {
  readonly classes: number;
  readonly machines: number;
  readonly matches: number;
}

type UploadRow = {
  [Row in StoredRecord as Row["kind"]]: Omit<Row, "version">;
}[StoredRecord["kind"]];

/** Keep the upload preview and its rows on one local revision. */
export async function readSnapshotRecords(admin: StoreAdmin) {
  const revision = await admin.store.getRevision();
  const records = recordsFromClassroom(await admin.exportBackup());
  if ((await admin.store.getRevision()) !== revision) throw new Error("Classroom changed");
  return { records, revision };
}

/** Convert the validated native classroom records of a backup into replaceable records. */
export function recordsFromClassroom(classroom: string): UploadRow[] {
  const { records } = reviewBackup(JSON.parse(classroom));
  return records.map(
    ({ target, value }) =>
      ({
        kind: target.kind,
        target,
        value,
      }) as UploadRow,
  );
}

/** Required base records for an empty workspace created directly in the shared profile. */
export function emptyRecords(): UploadRow[] {
  return [
    {
      kind: "timer",
      target: { kind: "timer" },
      value: initialTimerValue(),
    },
    ...TOOL_OWNERS.map(
      (tool) =>
        ({
          kind: "quick",
          target: { kind: "quick", tool },
          value: initialQuickValue(),
        }) as UploadRow,
    ),
  ];
}

/** Human summary for the explicit upload or remote choice. */
export function summarizeRecords(records: readonly UploadRow[]): RecordSummary {
  let classes = 0;
  let machines = 0;
  let matches = 0;
  for (const record of records) {
    if (record.kind === "scope" && record.value.scope === "class") classes++;
    else if (record.kind === "cabinet") machines++;
    else if (record.kind === "game") matches += record.value.data.matches.length;
  }
  return { classes, machines, matches };
}
