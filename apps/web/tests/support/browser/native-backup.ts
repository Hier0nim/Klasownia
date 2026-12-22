import { expect, type Page } from "@playwright/test";
import { reviewBackup } from "../../../src/classroom/backup.ts";
import type { RecordKind, StoredRecordFor } from "../../../src/storage/types.ts";
import { WorkspacePage } from "./workspace-page.ts";

/** Read the same validated classroom records that native restore accepts. */
export function nativeRecords(contents: string) {
  const { records } = reviewBackup(JSON.parse(contents).classroom);
  return <K extends RecordKind>(kind: K) =>
    records.filter((row) => row.target.kind === kind) as Pick<
      StoredRecordFor<K>,
      "target" | "value"
    >[];
}

/** Read persisted records from a separate tab so an open form cannot affect the check. */
export async function freshSavedRecords(page: Page) {
  const second = await page.context().newPage();
  try {
    const viewer = new WorkspacePage(second);
    await viewer.open();
    await expect(second.getByTestId("launcher")).toBeVisible();
    return nativeRecords(await viewer.downloadBackup());
  } finally {
    await second.close();
    await page.bringToFront();
  }
}
