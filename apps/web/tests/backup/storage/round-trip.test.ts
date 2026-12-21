import test from "node:test";
import assert from "node:assert/strict";
import { createTestContext, commitToken } from "../../support/storage/store.ts";
import {
  groupInitChanges,
  scopeValue,
  uuid,
  tournamentInitChanges,
  tournamentScoreGuards,
  scoreRef,
} from "../../support/records.ts";

test("native backup restores the schedule, occupied slots and a played score", async (t) => {
  const source = createTestContext(t);
  const destination = createTestContext(t);
  const admin = await source.open();
  const { store } = admin;
  const id = uuid(10);
  const match = uuid(11);
  const target = scoreRef(id, match);
  const expected = commitToken(
    await store.transact({
      fence: store.fence,
      guards: [],
      changes: tournamentInitChanges(id, match),
    }),
  );
  await store.transact({
    fence: store.fence,
    guards: tournamentScoreGuards(id, expected),
    changes: [{ op: "put", target, expected, value: { home: 3, away: 2 } }],
  });
  const file = await admin.exportBackup();
  const receiving = await destination.open();
  await receiving.previewBackup(file).restore();
  assert.deepEqual((await receiving.store.read(target))?.value, { home: 3, away: 2 });
  assert.equal(await receiving.exportBackup(), file);
});

test("the classroom database reopens a populated class and transfers it without local drafts", async (t) => {
  const source = createTestContext(t);
  const destination = createTestContext(t);
  const admin = await source.open();
  const groupId = uuid(1);
  const personId = uuid(2);
  const key = uuid(3);
  await admin.store.transact({
    fence: admin.store.fence,
    guards: [],
    changes: groupInitChanges(groupId, personId, "Ala", scopeValue("class"), "7B"),
    recoveries: [{ op: "put", key, owner: groupId, expected: "absent", value: { text: "draft" } }],
  });
  const snapshot = await admin.store.readGroup(groupId);
  admin.close();
  const reopened = await source.open();
  const databases = await source.factory.databases();
  assert.deepEqual(
    databases.map((row: IDBDatabaseInfo) => row.name),
    ["klasownia-classroom-unpaired"],
  );
  assert.deepEqual(await reopened.store.readGroup(groupId), snapshot);
  const file = await reopened.exportBackup();
  const receiving = await destination.open();
  await receiving.previewBackup(file).restore();
  assert.equal(await receiving.exportBackup(), file);
  assert.equal(await receiving.store.getRecovery(key), undefined);
  assert.equal(
    (await receiving.store.readGroup(groupId)).profiles.get(personId)?.value.displayName,
    "Ala",
  );
});
