import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { openTool } from "../../../src/app/tool-store.ts";
import { initialGame, initialWorkspace } from "../../../src/app/storage.ts";
import { groupWork } from "../../../src/app/group-workspace.ts";
import { openWork } from "../../../src/app/tool-work.ts";
import { initialState, makeRound } from "../../../src/features/ocenomat/model.ts";
import { turnsForRound } from "../../../src/features/ocenomat/turn-settings.ts";
import { makeSchedule } from "../../../src/features/gramy/schedule.ts";
import { commitPreview, previewDeleteGroup } from "../../../src/features/participants/index.ts";
import { sessionRoster } from "../../../src/app/participant-store.ts";
import { seedGroup } from "../../support/storage/participants.ts";
import { uuid } from "../../support/records.ts";
import type { GameRecord } from "../../../src/storage/types.ts";
import { GuardConflictError } from "../../../src/storage/errors.ts";
import { createTestContext } from "../../support/storage/store.ts";

function game(id: string): GameRecord {
  return { header: { id, name: id }, data: initialGame() };
}

test("switching groups keeps pending results and flush waits for both groups", async (t) => {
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
  work.save("losik");
  select(b);
  assert.equal(state.picker.current, "");
  const ready = work.flush();
  state.picker.queue = [uuid(103)];
  work.save("losik");
  select(a);
  assert.equal(state.picker.current, uuid(103));
  await ready;
  assert.equal(state.picker.current, uuid(103));
  assert.equal(groups.get(a)!.draw.value.status, "realized");
  assert.equal(groups.get(b)!.draw.value.status, "realized");
});

async function openLockerWithoutGroup(t: TestContext, deleted: boolean) {
  const { store } = await createTestContext(t).open();
  const id = uuid(101);
  const pupil = uuid(102);
  await seedGroup(store, {
    groupId: id,
    members: [{ id: pupil, displayName: "Ada", label: 1 }],
  });
  const machine = initialState().machines[0]!;
  machine.round = makeRound(machine);
  const session = {
    ...turnsForRound(undefined, machine.round.boxes[0]!.id),
    rosterKey: "class:" + id,
    students: [{ id: pupil, name: "Ada" }],
    mode: "queue" as const,
    queue: [pupil],
  };
  const target = { kind: "cabinet", cabinetId: machine.id } as const;
  await store.transact({
    fence: store.fence,
    guards: [],
    changes: [{ op: "put", target, expected: "absent", value: { machine, session } }],
  });
  if (deleted) await commitPreview(store, await previewDeleteGroup(store, id));
  const state = initialWorkspace(false);
  const groups = new Map<string, Awaited<ReturnType<typeof store.readGroup>>>();
  const work = await openWork({ store, groups, refresh: (key) => store.readGroup(key) }, state, {
    cabinets: () => ({ machines: [], activeId: null }),
    publish() {},
    changed() {},
    failed: (error) => assert.fail(String(error)),
  });
  t.after(work.close);
  assert.equal(state.lockerSessions?.[machine.id], undefined);
  return { store, groups, work, state, id, pupil, machine, target };
}

test("a locker queue arriving before its group survives until the group appears", async (t) => {
  const { store, groups, work, state, id, pupil, machine } = await openLockerWithoutGroup(t, false);
  groups.set(id, await store.readGroup(id));
  work.groupsChanged();
  assert.deepEqual(state.lockerSessions?.[machine.id]?.queue, [pupil]);
});

for (const replacement of ["quick list", "class"]) {
  test(`a ${replacement} replaces a deleted locker roster through subsequent saves`, async (t) => {
    const { store, work, groups, state, machine, target } = await openLockerWithoutGroup(t, true);
    const session = turnsForRound(undefined, machine.round!.boxes[0]!.id);
    state.lockerSessions![machine.id] = session;
    const students = [{ id: uuid(202), name: "Jan", label: 1 }];
    if (replacement === "quick list") {
      await work.attachLockerList(
        await store.readQuickSlot("ocenomat"),
        students,
        machine,
        session,
        "queue",
      );
    } else {
      const groupId = uuid(203);
      await seedGroup(store, {
        groupId,
        members: [{ id: uuid(202), displayName: "Jan", label: 1 }],
      });
      const group = await store.readGroup(groupId);
      groups.set(groupId, group);
      Object.assign(session, { rosterKey: "class:" + groupId, roster: students, students });
      await work.saveLockerSettings(machine, session, group, "", false);
    }
    session.mode = "single";
    await work.saveCabinet(machine.id, machine);
    const saved = (await store.read<"cabinet">(target))!.value.session;
    assert.equal(saved?.rosterKey, session.rosterKey);
    assert.deepEqual(
      saved?.students.map((person) => person.name),
      ["Jan"],
    );
    assert.equal(saved?.mode, "single");
  });
}

test("reading back a generated schedule keeps the game editor and skips unchanged writes", async (t) => {
  const { store } = await createTestContext(t).open();
  const published: GameRecord[][] = [];
  const games = await openTool<"game">(
    store,
    { kind: "game" },
    (g) => g.header.id,
    (rows) => published.push(rows),
    (error) => assert.fail(String(error)),
  );
  t.after(games.close);
  const cup = game("cup");
  cup.data.teams = ["A", "B"].map((name) => ({ name, members: [], teamId: name }));
  cup.data.matches = makeSchedule(cup.data);
  await games.save([cup]);
  await games.reload(false);
  assert.equal(published.length, 1);
  await games.save([cup]);
  assert.equal(await store.getRevision(), 1);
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
