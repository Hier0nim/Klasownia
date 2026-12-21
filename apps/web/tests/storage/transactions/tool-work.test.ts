import assert from "node:assert/strict";
import test from "node:test";
import { openTool } from "../../../src/app/tool-store.ts";
import { initialGame, initialWorkspace } from "../../../src/app/storage.ts";
import { groupWork } from "../../../src/app/group-workspace.ts";
import { sessionRoster } from "../../../src/app/participant-store.ts";
import { seedGroup } from "../../support/storage/participants.ts";
import { uuid } from "../../support/records.ts";
import type { GameRecord } from "../../../src/storage/types.ts";
import { GuardConflictError } from "../../../src/storage/errors.ts";
import { createTestContext } from "../../support/storage/store.ts";

function game(id: string): GameRecord {
  return { header: { id, name: id }, data: initialGame() };
}

test("returning to a group during a write keeps the pending result", async (t) => {
  const { store } = await createTestContext(t).open();
  const a = uuid(101),
    b = uuid(102);
  for (const groupId of [a, b])
    await seedGroup(store, {
      groupId,
      name: groupId,
      members: [{ id: uuid(103), displayName: "Ada", label: 1 }],
    });
  const groups = new Map([
    [a, await store.readGroup(a)],
    [b, await store.readGroup(b)],
  ]);
  const state = initialWorkspace(false);
  const work = groupWork(
    {
      store,
      groups,
      async refresh(id) {
        const group = await store.readGroup(id);
        groups.set(id, group);
        return group;
      },
    },
    state,
    (error) => assert.fail(String(error)),
    () => {},
  );
  function select(id: string) {
    const group = groups.get(id)!;
    state.sources.losik = sessionRoster(group);
    work.show("losik", group, true);
  }
  select(a);
  state.picker.current = uuid(103);
  state.picker.drawn = [uuid(103)];
  const saving = work.save("losik");
  select(b);
  assert.equal(state.picker.current, "");
  select(a);
  assert.equal(state.picker.current, uuid(103));
  await saving;
  assert.equal(state.picker.current, uuid(103));
  assert.equal(groups.get(a)!.draw.value.status, "realized");
});

test("successive local commands use their own committed versions and skip unchanged games", async (t) => {
  const { store } = await createTestContext(t).open();
  const games = await openTool<"game">(
    store,
    { kind: "game" },
    (g) => g.header.id,
    () => {},
    (error) => assert.fail(String(error)),
  );
  t.after(games.close);
  const one = game("one");
  const two = game("two");
  await games.save([one, two]);
  const unchanged = await store.read<"game">({ kind: "game", gameId: "two" });
  one.data.minutes = 3;
  const a = games.save([one, two]);
  one.data.minutes = 7;
  const b = games.save([one, two]);
  await Promise.all([a, b]);
  assert.equal(await store.getRevision(), 3);
  assert.deepEqual(await store.read<"game">({ kind: "game", gameId: "two" }), unchanged);
  assert.equal((await store.read<"game">({ kind: "game", gameId: "one" }))?.value.data.minutes, 7);
});

test("a stale write and the commands based on it cannot overwrite another tab", async (t) => {
  const { store } = await createTestContext(t).open();
  const errors: unknown[] = [];
  // Hold back subscription delivery to reproduce a write before the next live update.
  const isolated = Object.create(store);
  Object.defineProperty(isolated, "subscribe", { value: () => () => {} });
  const games = await openTool<"game">(
    isolated,
    { kind: "game" },
    (g) => g.header.id,
    () => {},
    (error) => errors.push(error),
  );
  t.after(games.close);
  const winner = game("one");
  await store.transact({
    fence: store.fence,
    guards: [],
    changes: [
      { op: "put", target: { kind: "game", gameId: "one" }, expected: "absent", value: winner },
    ],
  });
  const stale = game("one");
  stale.data.minutes = 8;
  const first = games.save([stale]);
  stale.data.minutes = 9;
  const second = games.save([stale]);
  await Promise.all([
    assert.rejects(first, GuardConflictError),
    assert.rejects(second, GuardConflictError),
  ]);
  assert.equal(errors.length, 1);
  assert.deepEqual((await store.read<"game">({ kind: "game", gameId: "one" }))?.value, winner);
});
