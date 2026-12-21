import test from "node:test";
import assert from "node:assert/strict";
import { createTestContext } from "../../support/storage/store.ts";
import { seedGroup } from "../../support/storage/participants.ts";
import { uuid } from "../../support/records.ts";
import { eraseReplica } from "../../../src/storage/sign-out.ts";
import { GenerationMismatchError } from "../../../src/storage/errors.ts";

test("sign-out clears only the reviewed replica and fences handles left in other tabs", async (t) => {
  const ctx = createTestContext(t);
  const profile = { kind: "enrolled", workspaceId: uuid(51) } as const;
  const local = await ctx.open();
  const shared = await ctx.open(profile);
  const other = await ctx.open(profile);
  const group = {
    groupId: uuid(52),
    members: [{ id: uuid(53), displayName: "Ala", label: 1 }],
  };
  await seedGroup(local.store, group);
  const revision = await shared.store.getRevision();
  await seedGroup(other.store, group);
  await assert.rejects(eraseReplica(shared, revision), GenerationMismatchError);
  assert.match(await shared.exportBackup(), /Ala/);
  assert.ok((await shared.listPending()).length);
  await eraseReplica(shared, await shared.store.getRevision());
  await assert.rejects(other.exportBackup(), GenerationMismatchError);
  const reopened = await ctx.open(profile);
  assert.deepEqual(await reopened.listPending(), []);
  assert.doesNotMatch(await reopened.exportBackup(), /Ala/);
  await assert.rejects(
    eraseReplica(local, await local.store.getRevision()),
    GenerationMismatchError,
  );
  assert.match(await local.exportBackup(), /Ala/);
});
