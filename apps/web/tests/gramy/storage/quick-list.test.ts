import assert from "node:assert/strict";
import test from "node:test";
import { createTestContext } from "../../support/storage/store.ts";
import { initialGame, initialWorkspace } from "../../../src/app/storage.ts";
import { openWork } from "../../../src/app/tool-work.ts";
import { seedGroup } from "../../support/storage/participants.ts";
import { uuid } from "../../support/records.ts";
import { sessionRoster } from "../../../src/app/participant-store.ts";
import { previewQuickList } from "../../../src/features/participants/quick.ts";
import { GuardConflictError, ValidationError } from "../../../src/storage/errors.ts";

test("a draft arriving before its group survives another game save and appears once", async (t) => {
  const context = createTestContext(t);
  const { store } = await context.open();
  const other = (await context.open()).store;
  const id = uuid(400);
  await seedGroup(other, {
    groupId: id,
    members: [{ id: uuid(401), displayName: "Ola", label: 1 }],
  });
  const roster = sessionRoster(await other.readGroup(id));
  const target = { kind: "game", gameId: "remote" } as const;
  const value = { header: { id: "remote", name: "Gra" }, data: initialGame(), roster };
  await other.transact({
    fence: other.fence,
    guards: [],
    changes: [{ op: "put", target, expected: "absent", value }],
  });
  const state = initialWorkspace(false);
  const groups = new Map<string, Awaited<ReturnType<typeof store.readGroup>>>();
  const work = await openWork({ store, groups, refresh: (key) => store.readGroup(key) }, state, {
    cabinets: () => ({ machines: [], activeId: null }),
    publish() {},
    changed() {},
    failed: (error) => assert.fail(String(error)),
  });
  t.after(work.close);
  state.game.minutes = 7;
  await work.save("gramy");
  assert.deepEqual((await other.read<"game">(target))?.value, value);
  groups.set(id, await store.readGroup(id));
  work.groupsChanged();
  work.groupsChanged();
  assert.deepEqual(
    state.activities?.gramy?.saved.map((game) => game.id),
    ["remote"],
  );
});

test("a stale or unrelated game cannot replace the Gramy quick list", async (t) => {
  const context = createTestContext(t);
  const { store } = await context.open();
  const other = (await context.open()).store;
  const slot = await store.readQuickSlot("gramy");
  const plan = previewQuickList(slot, ["Ola"]);
  const target = { kind: "game", gameId: "draft" } as const;
  const draft = { header: { id: "draft", name: "Gra" }, data: initialGame() };
  function attach(classId: string) {
    const roster = { classId, label: "Szybka lista", students: [], excluded: [] };
    return store.transact({
      fence: slot.fence,
      guards: plan.guards,
      changes: [
        ...plan.changes,
        { op: "put", target, expected: "absent", value: { ...draft, roster } },
      ],
    });
  }
  await assert.rejects(attach("unrelated"), ValidationError);
  await other.transact({
    fence: other.fence,
    guards: [],
    changes: [{ op: "put", target, expected: "absent", value: draft }],
  });
  await assert.rejects(attach(plan.newList.groupId), GuardConflictError);
  assert.equal((await other.readQuickSlot("gramy")).group, null);
  assert.deepEqual((await other.read<"game">(target))?.value, draft);
});
