import test from "node:test";
import assert from "node:assert/strict";
import { TOOL_OWNERS, initialQuickValue, initialTimerValue } from "../../../src/storage/index.ts";
import {
  emptyRecords,
  readSnapshotRecords,
  recordsFromClassroom,
  summarizeRecords,
} from "../../../src/app/account-snapshot.ts";
import { createTestContext } from "../../support/storage/store.ts";
import { seedGroup } from "../../support/storage/participants.ts";
import { uuid } from "../../support/records.ts";

test("the upload preview identifies the local revision being shared", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const groupId = uuid(701);
  await seedGroup(admin.store, {
    groupId,
    members: [
      { id: uuid(702), displayName: "Ala", label: 1 },
      { id: uuid(703), displayName: "Ola", label: 2 },
    ],
  });

  const { records, revision } = await readSnapshotRecords(admin);
  assert.equal(revision, await admin.store.getRevision());
  assert.ok(records.some((record) => record.kind === "scope" && record.target.groupId === groupId));
  assert.equal(records.filter((record) => record.kind === "profile").length, 2);
  assert.deepEqual(summarizeRecords(records), { classes: 1, machines: 0, matches: 0 });
});

test("converts validated classroom backup rows into replaceable records", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const groupId = uuid(711);
  await seedGroup(admin.store, {
    groupId,
    members: [{ id: uuid(712), displayName: "Ala", label: 1 }],
  });
  const backup = JSON.parse(await admin.exportBackup()) as {
    records: { target: { kind: string }; value: unknown }[];
  };
  const converted = recordsFromClassroom(JSON.stringify(backup));
  assert.equal(converted.length, backup.records.length);
  for (const [index, record] of converted.entries()) {
    assert.deepEqual(record.target, backup.records[index]!.target);
    assert.deepEqual(record.value, backup.records[index]!.value);
  }
});

test("starts an empty shared workspace from only the required base records", () => {
  const records = emptyRecords();
  assert.equal(records.length, 1 + TOOL_OWNERS.length);
  const timer = records.find((record) => record.kind === "timer");
  assert.deepEqual(timer?.value, initialTimerValue());
  for (const tool of TOOL_OWNERS) {
    const quick = records.find((record) => record.kind === "quick" && record.target.tool === tool);
    assert.deepEqual(quick?.value, initialQuickValue());
  }
  assert.deepEqual(summarizeRecords(records), { classes: 0, machines: 0, matches: 0 });
});
