const test = require("node:test");
const assert = require("node:assert/strict");
const { snapshot, rosterFixture } = require("./snapshot.cts");

for (const [problem, change] of Object.entries({
  "foreign workspace": (rows) => (rows.workspaceId = crypto.randomUUID()),
  "different generation": (rows) => rows.generation++,
  "future revision": (rows) => (rows.layouts[0].revision = rows.cursor + 1),
  "duplicate key": (rows) => rows.matches.push(rows.matches[0]),
  "missing team": (rows) => rows.teams.pop(),
  "local theme": (rows) => (rows.layouts[0].value.theme = "dark"),
  "tombstone in a full pull": (rows) =>
    (rows.matches[0] = { key: rows.matches[0].key, deleted: true, revision: 3 }),
})) {
  test(`a full relational pull rejects ${problem}`, async () => {
    const { scope, full, readSnapshot } = await snapshot();
    change(full);
    assert.throws(() => readSnapshot(full, scope));
  });
}

test("a full read can end on a deleted row, but an advancing delta needs its final revision", async () => {
  const { scope, full, delta, readSnapshot } = await snapshot();
  const { rows, data } = readSnapshot(full, scope);
  assert.equal(rows.cursor, 3);
  assert.deepEqual(data.workspace.game.matches[0].score, [2, 1]);
  assert.throws(() => readSnapshot({ ...delta, cursor: 4 }, scope, rows));
  const removal = { key: crypto.randomUUID(), deleted: true, revision: 4 };
  const next = readSnapshot({ ...delta, cursor: 4, classes: [removal] }, scope, rows);
  assert.equal(next.rows.cursor, 4);
  assert.deepEqual(next.data, data);
  assert.throws(() =>
    readSnapshot({ ...delta, cursor: 4, classes: [removal, removal] }, scope, rows),
  );
});

test("only a score intent persists a typed adjustment, and only its head can install the pull", async () => {
  const { scope, full, delta, match, readSnapshot } = await snapshot();
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  const initial = readSnapshot(full, scope);
  const writer = await openReplica(scope, undefined, initial);
  writer.workspace.state.game.matches[0].score[0]++;
  assert.equal(
    await writer.workspace.save({ kind: "score", index: 0, side: 0, delta: 1 }),
    "saved",
  );
  const reader = await openReplica(scope);
  const { first, cursor } = await reader.sync.read();
  assert.equal(cursor, 3);
  assert.equal(JSON.parse(first.attempt.body).change.matchId, match.key.rowId);
  const accepted = { ...match, revision: 4, value: { ...match.value, score: [3, 1] } };
  const incoming = readSnapshot({ ...delta, cursor: 4, matches: [accepted] }, scope, initial.rows);
  assert.equal(await reader.sync.install(cursor, crypto.randomUUID(), incoming), false);
  assert.deepEqual((await reader.sync.read()).first, first);
  assert.equal(await reader.sync.install(cursor, first.mutationId, incoming), true);
  const latest = await openReplica(scope);
  assert.equal((await latest.sync.read()).cursor, 4);
  latest.workspace.state.game.matches[0].score[0]++;
  assert.equal(await latest.workspace.save(), "unsupported");
  assert.equal((await latest.sync.read()).first, undefined);
  assert.deepEqual(latest.workspace.state.game.matches[0].score, [3, 1]);
  assert.deepEqual((await latest.exportBackup()).workspace.game.matches[0].score, [3, 1]);
});

test("an unsupported two-pupil form changes neither the saved roster nor the queue", async () => {
  const { writer, edit, open, full } = await rosterFixture();
  const original = structuredClone(writer.workspace.state.classes);
  assert.equal(await edit(writer, { p0: "Ola", p1: "Jan" }), "unsupported");
  assert.equal((await writer.sync.read()).first, undefined);
  assert.deepEqual(writer.workspace.state.classes, original);
  assert.deepEqual((await open()).workspace.state.classes, original);
  assert.equal(await edit(writer, { p0: "Ola" }), "saved");
  const { first } = await writer.sync.read();
  assert.equal(JSON.parse(first.attempt.body).pupilId, full.pupils[0].key.pupilId);
  assert.equal(await edit(writer, { p0: "Ula", p1: "Jan" }), "unsupported");
  assert.deepEqual((await writer.sync.read()).first, first);
});

test("an older unsendable batch stays at the head until explicit refresh saves a recovery copy", async () => {
  const { writer, edit, open, initial, scope } = await rosterFixture();
  const { openDB } = await import("idb");
  await edit(writer, { p0: "Ola" });
  const { first } = await writer.sync.read();
  // Reproduce the persisted shape from a browser that accepted a local-only edit.
  const db = await openDB(`klasownia-enrolled:${scope.enrollmentId}`);
  try {
    const base = await db.get("sync", "base");
    base.replica.unsupported = true;
    await db.put("sync", base, "base");
    first.attempt = undefined;
    await db.put("pending", first);
  } finally {
    db.close();
  }
  const tab = await open();
  assert.equal(await edit(tab, { p1: "Jan" }), "unsupported");
  const pending = await tab.sync.read();
  assert.deepEqual(pending.first, first);
  await tab.sync.refresh(scope, initial, pending.revision);
  const fresh = await open();
  assert.equal((await fresh.sync.read()).first, undefined);
  const backup = JSON.parse(await fresh.sync.recovery(first.mutationId));
  assert.deepEqual(
    backup.workspace.classes[0].students.map((s) => s.name),
    ["Ola", "Ala"],
  );
});

test("shuffling cannot silently remove a cabinet's configured participants", async () => {
  const { prepareAttempt } = await import("../../src/features/sync/replica/commands.ts");
  const { scope, full, readSnapshot, row } = await snapshot();
  const setId = crypto.randomUUID();
  const round = { setId, roundId: crypto.randomUUID() };
  const taskId = crypto.randomUUID();
  const firstBoxId = crypto.randomUUID();
  Object.assign(full.layouts[0].value, { activeSetId: setId, hasLockerSessions: true });
  full.sets.push(row({ setId }, { id: "board", name: "A", color: 0 }, 0));
  full.tasks.push(
    row({ setId, rowId: taskId }, { id: "task", title: "A", url: "https://example.org/" }, 0),
  );
  full.rounds.push(row(round, { number: 1 }));
  full.boxes.push(row({ ...round, rowId: firstBoxId }, { id: "first", taskId, opened: true }, 0));
  function shuffle() {
    const { rows, data } = readSnapshot(full, scope);
    assert.equal(data.ocenomat.machines[0].demo, false);
    const next = structuredClone(data);
    next.ocenomat.machines[0].round = {
      number: 2,
      boxes: [{ id: "second", taskId: "task", opened: false }],
    };
    return prepareAttempt({ scope, rows }, crypto.randomUUID(), data, next, {
      kind: "cabinet",
      setId: "board",
      edit: "shuffle",
    });
  }
  assert.equal(shuffle().operation, "teaching/ocenomat/shuffle");
  full.turns.push(
    row(round, {
      firstBoxId,
      rosterKey: "losik",
      hasGuests: false,
      hasRoster: false,
      progress: full.draws[0].value,
    }),
  );
  full.turnParticipants.push(
    row(
      { ...round, rowId: crypto.randomUUID() },
      { listKind: 0, student: { id: "p", name: "Ola" } },
      0,
    ),
  );
  assert.equal(shuffle(), undefined);
});

test("group settings cannot carry a team edit and an unsupported form keeps its draft", async () => {
  const { writer, open } = await rosterFixture();
  const draft = structuredClone(writer.workspace.state);
  draft.groups.count = 3;
  draft.groups.teams.push({ name: "Zespół", members: [] });
  assert.equal(
    await writer.workspace.saveProposal(draft, { kind: "groupSettings" }),
    "unsupported",
  );
  assert.equal(draft.groups.teams[0].name, "Zespół");
  assert.equal(writer.workspace.state.groups.count, 4);
  assert.deepEqual((await open()).workspace.state.groups.teams, []);
  assert.equal((await writer.sync.read()).first, undefined);
});

test("offline quick teams and repeated division settings preserve row IDs and release the following class", async () => {
  const { scope, full, readSnapshot } = await snapshot();
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  const { quickTeams } = await import("../../src/features/gramy/draft.ts");
  full.teams = [];
  full.matches = [];
  const schedule = full.schedules[0];
  schedule.value.stage = "setup";
  const writer = await openReplica(scope, undefined, readSnapshot(full, scope));
  writer.workspace.state.game.teams = quickTeams();
  assert.equal(await writer.workspace.save({ kind: "quickMatch" }), "saved");
  const tab = await openReplica(scope);
  const { first } = await tab.sync.read();
  assert.equal(first.attempt.operation, "teaching/gramy/quick-match");
  const { change } = JSON.parse(first.attempt.body);
  assert.equal(change.lessonId, schedule.key.lessonId);
  assert.equal(change.scheduleId, schedule.key.scheduleId);
  assert.equal(new Set(change.teams.map((t) => t.teamId)).size, 2);
  const { state, save } = tab.workspace;
  state.game.teams[1].name = "Goście";
  assert.equal(await save({ kind: "teams", tool: "gramy" }), "saved");
  state.groups.mode = "size";
  assert.equal(await save({ kind: "groupSettings" }), "saved");
  state.groups.size = 5;
  assert.equal(await save({ kind: "groupSettings" }), "saved");
  const entry = { id: "new", name: "Nowa", students: [{ id: "p0", name: "Ola" }] };
  assert.equal(
    await tab.workspace.saveClass(entry.id, undefined, entry, { kind: "createClass", entry }),
    "saved",
  );
  async function accept(cursor) {
    const { first } = await tab.sync.read();
    const pull = readSnapshot({ ...full, cursor }, scope);
    assert.ok(await tab.sync.install(3, first.mutationId, pull, false, cursor));
    const next = (await tab.sync.read()).first;
    assert.equal(next.predecessor, undefined);
    return { operation: next.attempt.operation, ...JSON.parse(next.attempt.body) };
  }
  full.teams = change.teams.map(({ teamId, name, color }, position) => ({
    key: { tool: "gramy", lessonId: schedule.key.lessonId, rowId: teamId },
    value: { name, color },
    position,
    deleted: false,
    revision: 4,
  }));
  const rename = await accept(4);
  assert.equal(rename.change.teamId, change.teams[1].teamId);
  assert.equal(rename.expectedRevision, 4);
  full.teams[1].revision = 5;
  full.teams[1].value.name = "Goście";
  const mode = await accept(5);
  const division = full.divisions[0];
  assert.equal(mode.operation, "teaching/sklady/settings");
  assert.deepEqual(mode.change, {
    lessonId: division.key.lessonId,
    mode: "size",
    count: 4,
    size: 2,
  });
  division.value.mode = "size";
  division.revision = 6;
  const size = await accept(6);
  assert.equal(size.expectedRevision, 6);
  assert.equal(size.change.size, 5);
  division.value.size = 5;
  division.revision = 7;
  assert.equal((await accept(7)).operation, "classes/create");
  // The pending class pins the read cursor, not the IDs and revisions already confirmed.
  const reopened = await openReplica(scope);
  reopened.workspace.state.game.teams[0].name = "Gospodarze";
  assert.equal(await reopened.workspace.save({ kind: "teams", tool: "gramy" }), "saved");
  reopened.workspace.state.groups.size = 6;
  assert.equal(await reopened.workspace.save({ kind: "groupSettings" }), "saved");
  const home = await accept(8);
  assert.equal(home.change.teamId, change.teams[0].teamId);
  assert.equal(home.expectedRevision, 4);
  assert.equal((await accept(9)).expectedRevision, 7);
});

test("an open editor keeps its displayed base when the other namesake changes", async () => {
  const { writer, edit, scope, delta, full, readSnapshot, initial } = await rosterFixture();
  const other = full.pupils[1];
  const changed = readSnapshot(
    {
      ...delta,
      cursor: 4,
      pupils: [{ ...other, revision: 4, value: { ...other.value, name: "Iga" } }],
    },
    scope,
    initial.rows,
  );
  assert.ok(await writer.sync.install(3, undefined, changed));
  assert.equal(await edit(writer, { p0: "Jan" }), "saved");
  const { first } = await writer.sync.read();
  assert.equal(JSON.parse(first.attempt.body).baseCursor, 3);
  assert.deepEqual(
    (await writer.exportBackup()).workspace.classes[0].students.map((student) => student.name),
    ["Jan", "Iga"],
  );
});

test("a definitive rejection survives reload, keeps both copies, and never becomes a sendable head again", async () => {
  const { writer, open, scope, delta, full, readSnapshot, initial, edit } = await rosterFixture();
  await edit(writer, { p0: "Ola" });
  const { first } = await writer.sync.read();
  await writer.sync.reject(first.mutationId, "revisionConflict");
  const tab = await open();
  assert.equal((await tab.sync.read()).first.rejected, "revisionConflict");
  const pupil = full.pupils[0];
  const changed = readSnapshot(
    {
      ...delta,
      cursor: 4,
      pupils: [{ ...pupil, revision: 4, value: { ...pupil.value, name: "Iga" } }],
    },
    scope,
    initial.rows,
  );
  assert.ok(await tab.sync.install(3, first.mutationId, changed, true));
  assert.equal((await tab.sync.read()).first, undefined);
  assert.equal((await open()).workspace.state.classes[0].students[0].name, "Iga");
  const backup = JSON.parse(await tab.sync.recovery(first.mutationId));
  assert.equal(backup.workspace.classes[0].students[0].name, "Ola");
  assert.deepEqual(Object.keys(backup).sort(), [
    "format",
    "ocenomat",
    "savedAt",
    "version",
    "workspace",
  ]);
});

test("revocation clears a pending device and isolates its recovery copy until its workspace returns", async () => {
  const { writer, open, scope, initial, edit } = await rosterFixture();
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  await edit(writer, { p0: "Ola" });
  const { first } = await writer.sync.read();
  await writer.sync.revoke();
  await assert.rejects(open());
  await assert.rejects(writer.sync.install(3, first.mutationId, initial));
  const other = await rosterFixture();
  await other.writer.sync.recover();
  assert.equal((await other.writer.sync.read()).replica.rejected, undefined);
  const replacement = await openReplica(
    { ...scope, deviceId: crypto.randomUUID(), enrollmentId: crypto.randomUUID() },
    undefined,
    initial,
  );
  await replacement.sync.recover();
  assert.equal(
    JSON.parse(await replacement.sync.recovery(first.mutationId)).workspace.classes[0].students[0]
      .name,
    "Ola",
  );
  assert.equal((await replacement.sync.read()).first, undefined);
});

test("refresh refuses a changed confirmation, then fences late pulls and logout", async () => {
  const { writer, scope, initial, edit, open } = await rosterFixture();
  const before = await writer.sync.read();
  await edit(writer, { p0: "Ola" });
  await assert.rejects(writer.sync.refresh(scope, initial, before.revision));
  const current = await writer.sync.read();
  assert.ok(current.first);
  const oldTab = await open();
  const next = { ...scope, generation: scope.generation + 1 };
  const incoming = { ...initial, rows: { ...initial.rows, generation: next.generation } };
  await writer.sync.refresh(next, incoming, current.revision);
  await assert.rejects(oldTab.sync.install(3, current.first.mutationId, initial));
  await assert.rejects(oldTab.sync.clear(current.revision));
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  const fresh = await openReplica(next);
  const refreshed = await fresh.sync.read();
  assert.equal(refreshed.replica.rejected[0].id, current.first.mutationId);
  assert.ok(await fresh.sync.clear(refreshed.revision));
  await assert.rejects(fresh.sync.refresh(next, incoming));
  await assert.rejects(fresh.sync.install(3, undefined, incoming));
});

test("offline selection uses the displayed scoped lesson for a draw and a score, not the previous selection", async () => {
  const { scope, full, readSnapshot } = await snapshot();
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  const { activateActivity } = await import("../../src/features/activities/model.ts");
  full.layouts[0].value.hasActivities = true;
  for (const tool of ["losik", "gramy"]) {
    const selection = full.selections.find((s) => s.key === tool);
    selection.value.hasLibrary = true;
    const old = full.lessons.find((l) => l.key.tool === tool);
    const lessonId = crypto.randomUUID();
    const key = { tool, lessonId };
    full.lessons.push({ ...old, key, position: 0, value: { id: "next", name: "Druga" } });
    if (tool === "losik") {
      full.draws.push({ ...full.draws[0], key });
      for (const [index, lesson] of full.lessons.filter((l) => l.key.tool === tool).entries()) {
        if (index === 0) continue; // An empty active draft is still a server row.
        lesson.value.roster = { classId: `c${index}`, label: `Klasa ${index}`, excluded: [] };
        full.participants.push({
          key: { ...lesson.key, rowId: crypto.randomUUID() },
          value: { id: `p${index}`, name: `Uczeń ${index}` },
          position: 0,
          revision: 1,
          deleted: false,
        });
      }
    } else {
      const schedule = { ...key, scheduleId: crypto.randomUUID() };
      full.schedules.push({ ...structuredClone(full.schedules[0]), key: schedule });
      const [a, b] = full.teams.map((t) => ({ ...t, key: { ...key, rowId: crypto.randomUUID() } }));
      full.teams.push(a, b);
      full.matches.push({
        ...full.matches[0],
        key: { ...schedule, rowId: crypto.randomUUID() },
        value: { ...full.matches[0].value, teamAId: a.key.rowId, teamBId: b.key.rowId },
      });
      full.schedules[0].value.stage = "paused";
    }
  }
  const initial = readSnapshot(full, scope);
  for (const tool of ["losik", "gramy"]) {
    const local = { ...scope, enrollmentId: crypto.randomUUID() };
    const writer = await openReplica(local, undefined, initial);
    const { state } = writer.workspace;
    activateActivity(state, tool, state.activities[tool].saved[0], true);
    assert.equal(await writer.workspace.save({ kind: "select", tool, id: "next" }), "saved");
    const { first } = await writer.sync.read();
    const lessonId = JSON.parse(first.attempt.body).change.lessonId;
    if (tool === "losik") {
      assert.equal(state.sources.losik.students[0].id, "p1");
      state.picker.current = "p1";
      await writer.workspace.save({ kind: "draw" });
    } else {
      state.game.matches[0].score[0]++;
      await writer.workspace.save({ kind: "score", index: 0, side: 0, delta: 1 });
    }
    await writer.sync.install(3, first.mutationId, initial, false, 4);
    const next = await writer.sync.read();
    assert.ok(next.first.attempt, tool);
    const { change } = JSON.parse(next.first.attempt.body);
    assert.equal(change.lessonId, lessonId);
    assert.notEqual(change.lessonId, full.selections.find((s) => s.key === tool).value.lessonId);
    if (tool === "gramy") assert.equal(change.matchId, full.matches[1].key.rowId);
  }
});

test("two queued renames advance only through the exact predecessor receipt; a peer change leaves a recovery copy", async () => {
  for (const peer of [false, true]) {
    const { writer, open, edit, scope, delta, full, readSnapshot, initial } = await rosterFixture();
    await edit(writer, { p0: "Ola" });
    const { first } = await writer.sync.read();
    await edit(writer, { p0: "Jan" });
    await edit(writer, { p1: "Iga" });
    const pupil = full.pupils[0];
    const cursor = peer ? 5 : 4;
    const pull = readSnapshot(
      {
        ...delta,
        cursor,
        pupils: [
          { ...pupil, revision: cursor, value: { ...pupil.value, name: peer ? "Ewa" : "Ola" } },
        ],
      },
      scope,
      initial.rows,
    );
    await writer.sync.install(3, first.mutationId, pull, false, 4);
    const tab = await open();
    const current = await tab.sync.read();
    const request = JSON.parse(current.first.attempt.body);
    assert.equal(request.name, peer ? "Iga" : "Jan");
    assert.equal(request.expectedRevision, peer ? 1 : 4);
    assert.equal(current.first.predecessor, undefined);
    assert.equal(current.replica.rejected?.length ?? 0, peer ? 1 : 0);
    assert.equal((await writer.sync.read()).first.attempt.body, current.first.attempt.body);
  }
});

test("a rejected chain does not discard an independently queued pupil", async () => {
  const { writer, edit, initial } = await rosterFixture();
  await edit(writer, { p0: "Ola" });
  await edit(writer, { p0: "Jan" });
  await edit(writer, { p1: "Iga" });
  const { first } = await writer.sync.read();
  await writer.sync.reject(first.mutationId, "revisionConflict");
  await writer.sync.install(3, first.mutationId, initial, true);
  const result = await writer.sync.read();
  assert.equal(result.first.action.name, "Iga");
  assert.equal(
    JSON.parse(await writer.sync.recovery(first.mutationId)).workspace.classes[0].students[0].name,
    "Jan",
  );
});

test("a queued class creation supplies the original pupil UUID after reload", async () => {
  const { writer, open, readSnapshot, scope, full } = await rosterFixture();
  const entry = { id: "new", name: "Nowa", students: [{ id: "p0", name: "Ola" }] };
  await writer.workspace.saveClass(entry.id, undefined, entry, { kind: "createClass", entry });
  const tab = await open();
  const { first } = await tab.sync.read();
  const create = JSON.parse(first.attempt.body);
  const pupil = create.pupils[0];
  await tab.workspace.saveClass(
    entry.id,
    entry,
    { ...entry, students: [{ id: "p0", name: "Iga" }] },
    { kind: "renamePupil", classId: entry.id, student: entry.students[0], name: "Iga" },
  );
  full.classes.push({
    key: create.classId,
    position: create.position,
    value: { sourceId: entry.id, name: entry.name },
    revision: 4,
    deleted: false,
  });
  full.pupils.push({
    key: { classId: create.classId, pupilId: pupil.pupilId },
    position: 0,
    value: { sourceId: pupil.sourceId, name: pupil.name },
    revision: 4,
    deleted: false,
  });
  const pull = readSnapshot({ ...full, cursor: 4 }, scope);
  await tab.sync.install(3, first.mutationId, pull, false, 4);
  const child = JSON.parse((await tab.sync.read()).first.attempt.body);
  assert.equal(child.pupilId, pupil.pupilId);
  assert.equal(child.expectedRevision, 4);
});

test("enrolled match expiry remains display-only across reload and does not obstruct a later score", async () => {
  const { scope, full, readSnapshot } = await snapshot();
  full.matches[0].value.clock.ends = Date.now() - 1;
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  const { expireMatchClocks } = await import("../../src/features/gramy/session.ts");
  const writer = await openReplica(scope, undefined, readSnapshot(full, scope));
  await writer.workspace.settleClocks(Date.now());
  assert.equal((await writer.sync.read()).first, undefined);
  const tab = await openReplica(scope);
  assert.ok(expireMatchClocks(tab.workspace.state.game, Date.now()));
  tab.workspace.state.game.matches[0].score[0]++;
  await tab.workspace.save({ kind: "score", index: 0, side: 0, delta: 1 });
  assert.equal((await tab.sync.read()).first.attempt.operation, "teaching/gramy/score");
});

test("Losik attendance follows a draw without replacing the participant revision", async () => {
  const { predecessor, advance } = await import("../../src/features/sync/replica/dependencies.ts");
  const { full } = await snapshot();
  const row = full.draws[0];
  const action = (operation, localRevision) => ({
    localRevision,
    attempt: {
      operation: `teaching/${operation}`,
      body: JSON.stringify({ expectedRevision: 1, change: row.key }),
    },
  });
  const draw = action("losik/draw", 2);
  const absent = action("lessons/attendance", 3);
  absent.predecessor = predecessor([draw], absent.attempt);
  assert.equal(absent.predecessor, 2);
  row.revision = 4;
  assert.ok(advance(absent, full, 4));
  assert.equal(JSON.parse(absent.attempt.body).expectedRevision, 1);
  assert.equal(absent.baseCursor, 4);
  const next = action("losik/draw", 4);
  next.predecessor = predecessor([absent], next.attempt);
  assert.equal(next.predecessor, 3);
  row.revision = 5;
  assert.ok(advance(next, full, 5));
  assert.equal(JSON.parse(next.attempt.body).expectedRevision, 5);
});

test("a second draw and a queued pause consume only their own accepted row revision", async () => {
  const { scope, full, delta, readSnapshot } = await snapshot();
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  const initial = readSnapshot(full, scope);
  const writer = await openReplica(scope, undefined, initial);
  const { state, save } = writer.workspace;
  state.picker.current = "first";
  await save({ kind: "draw" });
  state.timer.clock.ends = Date.now() + 300000;
  await save({ kind: "timer", command: "start" });
  state.picker.current = "second";
  await save({ kind: "draw" });
  state.timer.clock.ends = 0;
  state.timer.clock.left = 298;
  await save({ kind: "timer", command: "pause" });
  const draws = [
    { ...full.draws[0], value: { ...full.draws[0].value, current: "first" }, revision: 4 },
  ];
  const timers = [
    {
      ...full.timers[0],
      revision: 5,
      value: {
        ...full.timers[0].value,
        clock: { seconds: 300, left: 300, ends: Date.now() + 300000 },
      },
    },
  ];
  const tab = await openReplica(scope);
  const acknowledge = async (cursor, change) => {
    const { first } = await tab.sync.read();
    const incoming = readSnapshot({ ...delta, cursor, ...change }, scope, initial.rows);
    await tab.sync.install(3, first.mutationId, incoming, false, cursor);
  };
  await acknowledge(4, { draws });
  await acknowledge(5, { draws, timers });
  const draw = JSON.parse((await tab.sync.read()).first.attempt.body);
  assert.equal(draw.expectedRevision, 4);
  assert.equal(draw.change.progress.current, "second");
  await acknowledge(6, {
    draws: [{ ...draws[0], revision: 6, value: { ...draws[0].value, current: "second" } }],
    timers,
  });
  const pause = JSON.parse((await tab.sync.read()).first.attempt.body);
  assert.equal(pause.expectedRevision, 5);
  assert.equal(pause.change.action, "pause");
});

test("an interrupted generation adoption resumes only the same enrollment and a superseded restore can refresh", async () => {
  const { writer, scope, initial } = await rosterFixture();
  const { committedScope, openReplica } = await import("../../src/app/indexed-storage.ts");
  assert.ok(
    await writer.sync.prepareRestore(3, { mutationId: crypto.randomUUID(), body: "synthetic" }),
  );
  await writer.sync.block("generationChanged");
  assert.equal((await writer.sync.read()).replica.restore, undefined);
  const next = { ...scope, generation: scope.generation + 2 };
  await writer.sync.refresh(next, {
    ...initial,
    rows: { ...initial.rows, generation: next.generation },
  });
  assert.deepEqual(await committedScope(scope), next);
  await assert.rejects(committedScope({ ...scope, deviceId: crypto.randomUUID() }));
  assert.equal((await (await openReplica(next)).sync.read()).replica.blocked, undefined);
});

test("failed recovery into a cleared login leaves the revoked owner's index available for retry", async () => {
  const { writer, scope, initial, edit } = await rosterFixture();
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  await edit(writer, { p0: "Ola" });
  const { first } = await writer.sync.read();
  await writer.sync.revoke();
  const next = () =>
    openReplica(
      { ...scope, deviceId: crypto.randomUUID(), enrollmentId: crypto.randomUUID() },
      undefined,
      initial,
    );
  const interrupted = await next();
  await interrupted.sync.clear();
  await assert.rejects(interrupted.sync.recover());
  const resumed = await next();
  await resumed.sync.recover();
  assert.equal(
    JSON.parse(await resumed.sync.recovery(first.mutationId)).workspace.classes[0].students[0].name,
    "Ola",
  );
});

test("refresh keeps the visible score that could not be saved after a peer restore", async () => {
  const { writer, scope, initial } = await rosterFixture();
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  await writer.sync.block("generationChanged");
  writer.workspace.state.game.matches[0].score[0]++;
  assert.equal(
    await writer.workspace.save({ kind: "score", index: 0, side: 0, delta: 1 }),
    "unavailable",
  );
  assert.equal((await writer.sync.read()).first, undefined);
  const next = { ...scope, generation: 1 };
  await writer.sync.refresh(next, { ...initial, rows: { ...initial.rows, generation: 1 } });
  const resumed = await openReplica(next);
  const { replica } = await resumed.sync.read();
  const recovery = JSON.parse(await resumed.sync.recovery(replica.rejected[0].id));
  assert.deepEqual(recovery.workspace.game.matches[0].score, [3, 1]);
  assert.deepEqual(resumed.workspace.state.game.matches[0].score, [2, 1]);
});

test("offline first point requires a matching queued start and its confirmed revision", async () => {
  const { scope, full, match, delta, readSnapshot } = await snapshot();
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  match.value.started = false;
  match.value.score = [0, 0];
  const initial = readSnapshot(full, scope);
  const writer = await openReplica(scope, undefined, initial);
  const fixture = writer.workspace.state.game.matches[0];
  fixture.started = true;
  fixture.clock.ends = Date.now() + 60000;
  await writer.workspace.save({ kind: "startMatch", index: 0, court: 1 });
  const { first } = await writer.sync.read();
  const tab = await openReplica(scope);
  tab.workspace.state.game.matches[0].score[0]++;
  await tab.workspace.save({ kind: "score", index: 0, side: 0, delta: 1 });
  const incoming = readSnapshot(
    {
      ...delta,
      cursor: 4,
      matches: [
        { ...match, revision: 4, value: { ...match.value, started: true, clock: fixture.clock } },
      ],
    },
    scope,
    initial.rows,
  );
  await writer.sync.install(3, first.mutationId, incoming, false, 4);
  const { first: point } = await tab.sync.read();
  assert.equal(point.attempt.operation, "teaching/gramy/score");
  assert.equal(JSON.parse(point.attempt.body).expectedRevision, 4);
  const other = await openReplica(
    { ...scope, enrollmentId: crypto.randomUUID() },
    undefined,
    initial,
  );
  other.workspace.state.game.matches[0].started = true;
  other.workspace.state.game.matches[0].score[0]++;
  assert.equal(
    await other.workspace.save({ kind: "score", index: 0, side: 0, delta: 1 }),
    "unsupported",
  );
  assert.equal((await other.sync.read()).first, undefined);
});

test("an early automatic tick does not create recovery copies and cannot retry every frame", async () => {
  const { scope, full, readSnapshot } = await snapshot();
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  const now = performance.timeOrigin + performance.now();
  full.timers[0].value.clock.ends = Math.floor(now) + 8000;
  const initial = readSnapshot(full, scope);
  const writer = await openReplica(scope, undefined, initial);
  await writer.workspace.settleClocks(now + 12500);
  const { first } = await writer.sync.read();
  await writer.sync.reject(first.mutationId, "revisionConflict");
  await writer.sync.install(3, first.mutationId, initial, true);
  const tab = await openReplica(scope);
  assert.equal(tab.workspace.canAdvanceTimer(now + 200), false);
  assert.equal(tab.workspace.canAdvanceTimer(now + 16000), true);
  const saved = await tab.sync.read();
  assert.equal(saved.first, undefined);
  assert.equal(saved.replica.rejected, undefined);
});

test("only untouched examples can skip a local workspace decision", async () => {
  const { openPersistence } = await import("../../src/app/indexed-storage.ts");
  const { parseBackup } = await import("../../src/app/backup.ts");
  const name = crypto.randomUUID();
  const store = await openPersistence({ name });
  assert.equal((await store.localCopy()).data, undefined);
  const saved = await store.exportBackup();
  assert.equal(await store.restore(parseBackup(JSON.stringify(saved))), "saved");
  const reopened = await openPersistence({ name });
  assert.deepEqual((await reopened.localCopy()).data.workspace.classes, saved.workspace.classes);
});
