import { reviewBackup } from "../../../src/classroom/backup.ts";
import type { RecordKind, StoredRecordFor } from "../../../src/storage/types.ts";

/** Read the same validated classroom records that native restore accepts. */
export function nativeRecords(contents: string) {
  const { records } = reviewBackup(JSON.parse(contents).classroom);
  return <K extends RecordKind>(kind: K) =>
    records.filter((row) => row.target.kind === kind) as Pick<
      StoredRecordFor<K>,
      "target" | "value"
    >[];
}
