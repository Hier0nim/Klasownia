const test = require("node:test");
const assert = require("node:assert/strict");
require("fake-indexeddb/auto");

/** Simulate a quota failure when storing a document or its revision. */
function failWrite(key = "revision") {
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, recordKey) {
    if ((recordKey ?? value.key) === key) throw new DOMException("Quota", "QuotaExceededError");
    return put.call(this, value, recordKey);
  };
  return () => {
    IDBObjectStore.prototype.put = put;
  };
}

/** Open isolated storage and optionally restore a populated save. */
async function browser({ workspace, ocenomat = cabinets } = {}) {
  const { openPersistence } = await import("../../src/app/indexed-storage.ts");
  const name = crypto.randomUUID();
  const open = (onChange) => openPersistence({ name, onChange });
  if (workspace) {
    const session = await open();
    assert.equal(await session.restore({ workspace, ocenomat, savedAt: Date.now() }), "saved");
  }
  return { name, open };
}

/** Build a valid workspace with archived snapshots and locker turns. */
async function fixture() {
  const { initialWorkspace } = await import("../../src/app/storage.ts");
  const state = initialWorkspace(true);
  const entry = state.classes[0];
  const roster = { classId: entry.id, label: entry.name, students: entry.students, excluded: [] };
  state.sources.losik = roster;
  state.lockerSessions = {
    cabinet: {
      ...state.picker,
      roundId: "box",
      rosterKey: "losik",
      students: entry.students,
      served: [],
    },
  };
  state.activities = {
    gramy: {
      active: { id: "now", name: "" },
      saved: [
        {
          id: "previous",
          name: "Siatkówka",
          roster,
          archived: true,
          data: structuredClone(state.game),
        },
      ],
    },
  };
  return state;
}

/** Empty Ocenomat library, distinct from an uninitialized sample. */
const cabinets = { activeId: null, machines: [] };

/** Build a cabinet library by ID. @param {string[]} ids Set IDs. */
function cabinetLibrary(...ids) {
  return {
    ...cabinets,
    activeId: ids[0] ?? null,
    machines: ids.map((id) => ({
      id,
      name: id,
      color: 2,
      demo: false,
      tasks: [],
      round: null,
    })),
  };
}

/** Keep the v1 input independent of today's defaults, encoder and restore path. */
function legacySnapshot() {
  const first = { id: "p2", name: "Ada" };
  const second = { id: "p1", name: "Ada" };
  const students = [first, second, { id: "p3", name: "Jan" }];
  const roster = { classId: "demo", label: "8A", students, excluded: ["p3"] };
  const picker = { mode: "queue", drawn: [], queue: ["p1"], served: ["p2"], current: "" };
  const teams = [
    { name: "Sowy", members: [first] },
    { name: "Pusta", members: [] },
    { name: "Lisy", members: [second] },
  ];
  const groups = { mode: "count", count: 3, size: 2, teams, locked: ["p1"] };
  const match = {
    a: 2,
    b: 0,
    slot: 1,
    court: 1,
    score: [3, 2],
    started: true,
    done: false,
    teams: [teams[2], teams[0]],
    clock: { seconds: 240, left: 190, ends: 0 },
  };
  const game = {
    teams,
    matches: [match],
    courts: 1,
    duration: 30,
    minutes: 4,
    change: 1,
    score: true,
    stage: "paused",
    courtChoices: { 1: 0 },
  };
  const timer = {
    mode: "interval",
    work: 5,
    workSeconds: 0,
    rest: 1,
    restSeconds: 0,
    rounds: 3,
    round: 2,
    phase: "rest",
    clock: { seconds: 60, left: 30, ends: 0 },
  };
  const activities = {};
  const previous = {
    losik: { ...picker, queue: ["p2", "p1"], served: [] },
    sklady: { ...groups, locked: ["p2"] },
    gramy: { ...game, matches: [{ ...structuredClone(match), score: [1, 0] }] },
  };
  for (const [tool, data] of Object.entries(previous)) {
    activities[tool] = {
      active: { id: tool, name: "Dzisiaj" },
      saved: [{ id: "previous", name: "Wczoraj", roster, archived: true, data }],
    };
  }
  const workspace = {
    classes: [{ id: "demo", name: "8B", students, archived: true }],
    sources: { losik: roster, sklady: roster, gramy: roster },
    picker,
    groups,
    game,
    timer,
    activities,
    teamDestination: "gramy",
    lockerSessions: {
      cabinet: { ...picker, roundId: "box2", rosterKey: "losik", students: [first, second] },
    },
  };
  const ocenomat = cabinetLibrary("other", "cabinet");
  ocenomat.activeId = "cabinet";
  const cabinet = ocenomat.machines[1];
  cabinet.tasks = [
    { id: "t1", title: "A", url: "https://example.org/a" },
    { id: "t2", title: "B", url: "https://example.org/b" },
  ];
  cabinet.round = {
    number: 3,
    boxes: [
      { id: "box2", taskId: "t2", opened: true },
      { id: "box1", taskId: "t1", opened: false },
    ],
  };
  return { version: 1, workspace, ocenomat };
}

/** Seed the released IndexedDB layout before the app opens it for the first time. */
async function legacyBrowser(contents, revision = 12) {
  const { openDB } = await import("idb");
  const storage = await browser();
  const db = await openDB(storage.name, 2, {
    upgrade(database) {
      database.createObjectStore("snapshots");
    },
  });
  await db.put("snapshots", contents, "teaching");
  await db.put("snapshots", revision, "revision");
  if (revision > 7) await db.put("snapshots", 7, "restore-revision");
  db.close();
  return storage;
}

test("a populated v1 snapshot survives startup, JSON export and restore", async () => {
  const { parseBackup } = await import("../../src/app/backup.ts");
  const snapshot = legacySnapshot();
  const source = await legacyBrowser(JSON.stringify(snapshot));
  const session = await source.open();
  assert.equal(session.damaged, null);
  assert.deepEqual(session.workspace.state, snapshot.workspace);
  assert.deepEqual(session.cabinet.state, snapshot.ocenomat);

  const file = await session.exportBackup();
  assert.deepEqual(file, { format: "klasownia", savedAt: file.savedAt, ...snapshot });
  const parsed = parseBackup(JSON.stringify(file));
  assert.equal(parsed.savedAt, Date.parse(file.savedAt));
  const destination = await browser();
  const restoreTab = await destination.open();
  assert.equal(await restoreTab.restore(parsed), "saved");
  const restored = await destination.open();
  assert.deepEqual(restored.workspace.state, snapshot.workspace);
  assert.deepEqual(restored.cabinet.state, snapshot.ocenomat);
});

test("an open v2 connection blocks the upgrade without changing the legacy save", async () => {
  const { openDB } = await import("idb");
  const snapshot = legacySnapshot();
  const contents = JSON.stringify(snapshot);
  const storage = await legacyBrowser(contents);
  const blocker = await openDB(storage.name, 2);
  try {
    assert.equal((await storage.open()).readable, false);
    assert.equal(await blocker.get("snapshots", "teaching"), contents);
  } finally {
    blocker.close();
  }
  const retried = await storage.open();
  assert.deepEqual(retried.workspace.state, snapshot.workspace);
  assert.deepEqual(retried.cabinet.state, snapshot.ocenomat);
});

test("a future document version stays available for recovery until explicit restore", async () => {
  const { openDB } = await import("idb");
  const snapshot = legacySnapshot();
  const storage = await legacyBrowser(JSON.stringify(snapshot));
  await storage.open();
  const db = await openDB(storage.name);
  const timer = await db.get("documents", "timer");
  await db.put("documents", { ...timer, version: 2 });
  const rows = await db.getAll("documents");
  const session = await storage.open();
  assert.deepEqual(JSON.parse(session.damaged).documents, rows);
  assert.equal(await session.workspace.save(), "damaged");
  await assert.rejects(session.exportBackup());
  assert.deepEqual(await db.getAll("documents"), rows);
  assert.equal(await session.restore({ ...snapshot, savedAt: Date.now() }), "saved");
  assert.deepEqual((await storage.open()).workspace.state, snapshot.workspace);
  db.close();
});

test("a failed conversion leaves the original intact and concurrent retries migrate it once", async () => {
  const { openDB } = await import("idb");
  const snapshot = legacySnapshot();
  const contents = JSON.stringify(snapshot);
  const storage = await legacyBrowser(contents);
  const reset = failWrite("gramy:previous");
  try {
    assert.equal((await storage.open()).readable, false);
  } finally {
    reset();
  }
  const db = await openDB(storage.name);
  assert.equal(await db.get("snapshots", "teaching"), contents);
  assert.equal(await db.count("documents"), 0);
  const [first, second] = await Promise.all([storage.open(), storage.open()]);
  assert.deepEqual(first.workspace.state, snapshot.workspace);
  assert.deepEqual(second.cabinet.state, snapshot.ocenomat);
  assert.equal(await db.get("snapshots", "teaching"), undefined);
  assert.equal(await db.get("snapshots", "restore-revision"), 7);
  assert.equal(await db.get("snapshots", "revision"), 12);
  const rows = await db.getAll("documents");
  assert.deepEqual(
    rows.map(({ key }) => key),
    [
      "cabinet:cabinet",
      "cabinet:other",
      "class:demo",
      "gramy:gramy",
      "gramy:previous",
      "index",
      "locker:cabinet",
      "losik:losik",
      "losik:previous",
      "sklady:previous",
      "sklady:sklady",
      "timer",
    ],
  );
  assert.ok(rows.every(({ version, revision }) => version === 1 && revision === 12));
  await storage.open();
  assert.deepEqual(await db.getAll("documents"), rows);
  db.close();
});

test("writes stay pending until the last queued save settles, even on failure", async () => {
  const { open } = await browser({ workspace: await fixture() });
  const { workspace, hasPendingWrite } = await open();
  const reset = failWrite();
  try {
    const first = workspace.settleClocks(0);
    workspace.state.classes[0].name = "8C";
    const last = workspace.save();
    assert.equal(hasPendingWrite(), true);
    assert.equal(await first, "saved");
    assert.equal(hasPendingWrite(), true);
    assert.equal(await last, "unavailable");
    assert.equal(hasPendingWrite(), false);
  } finally {
    reset();
  }
});

test("only changed documents advance together and notify after commit", async () => {
  const { openDB } = await import("idb");
  const storage = await legacyBrowser(JSON.stringify(legacySnapshot()));
  let changes = 0;
  const session = await storage.open(() => changes++);
  const db = await openDB(storage.name);
  const before = await db.getAll("documents");
  session.workspace.state.classes[0].name = "8C";
  session.workspace.state.game.matches[0].score[1]++;
  const reset = failWrite("gramy:gramy");
  try {
    assert.equal(await session.workspace.save(), "unavailable");
  } finally {
    reset();
  }
  assert.equal(changes, 0);
  assert.equal(await db.get("snapshots", "revision"), 12);
  assert.deepEqual(await db.getAll("documents"), before);
  assert.equal(await session.workspace.save(), "saved");
  assert.equal(await session.workspace.save(), "saved");
  assert.equal(changes, 1);
  assert.equal(await db.get("snapshots", "revision"), 13);
  const rows = await db.getAll("documents");
  assert.deepEqual(
    rows.filter((row) => row.revision === 13).map((row) => row.key),
    ["class:demo", "gramy:gramy"],
  );
  assert.deepEqual((await storage.open()).workspace.state, session.workspace.state);
  db.close();
});

test("invalid writes leave the first-run save, marker and notifications untouched", async () => {
  const { openDB } = await import("idb");
  const storage = await browser();
  let changes = 0;
  const session = await storage.open(() => changes++);
  const db = await openDB(storage.name);
  const before = await db.getAll("documents");
  const { workspace, cabinet } = session;
  const entry = workspace.state.classes[0];
  const set = cabinet.state.machines[0];
  assert.equal(
    await workspace.saveClass(entry.id, entry, { ...entry, students: null }),
    "unavailable",
  );
  assert.equal(await cabinet.saveSet(set.id, set, { ...set, color: -1 }), "unavailable");
  workspace.state.timer.rounds = 0;
  assert.equal(await workspace.save(), "unavailable");
  assert.equal(
    await session.restore({
      workspace: workspace.state,
      ocenomat: cabinet.state,
      savedAt: Date.now(),
    }),
    "unavailable",
  );
  assert.equal(changes, 0);
  assert.deepEqual(await db.getAll("documents"), before);
  assert.equal(await db.get("snapshots", "revision"), 1);
  assert.equal(await db.get("snapshots", "restore-revision"), undefined);
  assert.equal(await db.get("snapshots", "untouched-demo"), 1);
  assert.equal((await storage.open()).damaged, null);
  db.close();
});

test("restoring from an open tab replaces missing and unreferenced documents atomically", async () => {
  const { openDB } = await import("idb");
  const { parseBackup } = await import("../../src/app/backup.ts");
  const storage = await legacyBrowser(JSON.stringify(legacySnapshot()));
  const session = await storage.open();
  const backup = parseBackup(JSON.stringify(await session.exportBackup()));
  const db = await openDB(storage.name);
  await db.delete("documents", "timer");
  await db.put("documents", { key: "unexpected", contents: "broken" });
  const damaged = await db.getAll("documents");
  const reset = failWrite("restore-revision");
  try {
    assert.equal(await session.restore(backup), "unavailable");
  } finally {
    reset();
  }
  assert.deepEqual(await db.getAll("documents"), damaged);
  assert.equal(await db.get("snapshots", "revision"), 12);
  assert.equal(await db.get("snapshots", "restore-revision"), 7);
  assert.equal(await session.restore(backup), "saved");
  assert.equal(await db.get("snapshots", "restore-revision"), 13);
  assert.equal(await db.get("documents", "unexpected"), undefined);
  assert.deepEqual((await storage.open()).workspace.state, backup.workspace);
  db.close();
});

test("switching unarchived lessons changes only the index", async () => {
  const { openDB } = await import("idb");
  const { activateActivity } = await import("../../src/features/activities/model.ts");
  const snapshot = legacySnapshot();
  delete snapshot.workspace.activities.losik.saved[0].archived;
  const storage = await legacyBrowser(JSON.stringify(snapshot));
  const { workspace } = await storage.open();
  activateActivity(workspace.state, "losik", workspace.state.activities.losik.saved[0], true);
  assert.equal(await workspace.save(), "saved");
  const db = await openDB(storage.name);
  const rows = await db.getAll("documents");
  assert.deepEqual(
    rows.filter((row) => row.revision === 13).map((row) => row.key),
    ["index"],
  );
  assert.deepEqual((await storage.open()).workspace.state, workspace.state);
  db.close();
});

test("duplicate scoped IDs cannot overwrite a document or advance its revision", async () => {
  const { openDB } = await import("idb");
  const snapshot = legacySnapshot();
  const storage = await legacyBrowser(JSON.stringify(snapshot));
  const session = await storage.open();
  const db = await openDB(storage.name);
  const before = await db.getAll("documents");
  for (const duplicate of [
    ({ workspace }) => workspace.classes.push({ ...workspace.classes[0], name: "8C" }),
    ({ workspace }) =>
      (workspace.activities.gramy.saved[0].id = workspace.activities.gramy.active.id),
    ({ ocenomat }) => (ocenomat.machines[0].id = ocenomat.machines[1].id),
  ]) {
    const data = structuredClone(snapshot);
    duplicate(data);
    assert.equal(await session.restore({ ...data, savedAt: Date.now() }), "unavailable");
  }
  assert.equal(await db.get("snapshots", "revision"), 12);
  assert.deepEqual(await db.getAll("documents"), before);
  db.close();
});

test("reusing a form proposal does not mutate the last committed document", async () => {
  const storage = await legacyBrowser(JSON.stringify(legacySnapshot()));
  const session = await storage.open();
  const proposal = structuredClone(session.workspace.state);
  proposal.timer.rounds = 4;
  assert.equal(await session.workspace.saveProposal(proposal), "saved");
  proposal.timer.rounds = 5;
  assert.equal(await session.workspace.saveProposal(proposal), "saved");
  assert.equal((await storage.open()).workspace.state.timer.rounds, 5);
});

test("fresh HTTP copies retain generated IDs without sharing student objects", async () => {
  const { initialWorkspace, seedDemoRosters } = await import("../../src/app/storage.ts");
  const { initialState } = await import("../../src/features/ocenomat/model.ts");
  const { isUntouchedDemo } = await import("../../src/app/teaching-documents.ts");
  const workspace = initialWorkspace(true);
  const students = workspace.classes[0].students;
  students.forEach((student, i) => {
    student.id = ((i + 1) / 29).toString(36).slice(2);
  });
  seedDemoRosters(workspace);
  const { losik, sklady } = workspace.sources;
  assert.equal(isUntouchedDemo({ workspace, ocenomat: initialState() }, "fresh"), true);
  assert.notEqual(losik.excluded, sklady.excluded);
  for (const [i, student] of students.entries()) {
    assert.equal(new Set([student, losik.students[i], sklady.students[i]]).size, 3);
  }
});

test("a fresh lesson edit retires the marker and reaches another tab independently", async (t) => {
  const { openDB } = await import("idb");
  const storage = await browser();
  const session = await storage.open();
  const {
    classes: [entry],
    sources,
  } = session.workspace.state;
  const roster = { classId: entry.id, label: entry.name, students: entry.students, excluded: [] };
  assert.deepEqual(sources, { losik: roster, sklady: roster });
  assert.equal(new Set(entry.students.map(({ id }) => id)).size, entry.students.length);
  const observer = await storage.open();
  sources.losik.students[0].name = "Ada";
  sources.losik.excluded.push(entry.students[1].id);
  assert.notEqual(entry.students[0].name, "Ada");
  assert.deepEqual(sources.sklady, roster);
  assert.equal(await session.workspace.save(), "saved");
  assert.equal(
    await observer.adoptNewerSave(
      () => true,
      () => {},
    ),
    true,
  );
  assert.deepEqual(observer.workspace.state.sources, sources);
  const db = await openDB(storage.name);
  t.after(() => db.close());
  assert.equal(await db.get("snapshots", "untouched-demo"), undefined);
});

test("restoring an identical example retires the marker without exporting browser preferences", async (t) => {
  const { openDB } = await import("idb");
  const { parseBackup } = await import("../../src/app/backup.ts");
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const preferences = new Map([["klasownia-theme", "light"]]);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => preferences.get(key),
      setItem: (key, value) => preferences.set(key, value),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  const storage = await browser();
  const session = await storage.open();
  const db = await openDB(storage.name);
  t.after(() => db.close());
  const file = await session.exportBackup();
  assert.deepEqual(file, {
    format: "klasownia",
    version: 1,
    savedAt: file.savedAt,
    workspace: session.workspace.state,
    ocenomat: session.cabinet.state,
  });
  assert.equal(await session.workspace.save(), "saved");
  assert.equal(await db.get("snapshots", "untouched-demo"), 1);
  preferences.set("klasownia-theme", "dark");
  assert.equal(await session.restore(parseBackup(JSON.stringify(file))), "saved");
  assert.deepEqual((await storage.open()).workspace.state, file.workspace);
  assert.equal(await db.get("snapshots", "untouched-demo"), undefined);
  assert.equal(preferences.get("klasownia-theme"), "dark");
});

for (const origin of ["fresh", "legacy"]) {
  test(`only unique generated IDs and exact ${origin} example contents match`, async () => {
    const { isUntouchedDemo } = await import("../../src/app/teaching-documents.ts");
    const session = await (await browser()).open();
    const sample = { workspace: session.workspace.state, ocenomat: session.cabinet.state };
    if (origin === "legacy") sample.workspace.sources = {};
    assert.equal(isUntouchedDemo(sample, origin), true);
    assert.equal(isUntouchedDemo(sample, origin === "legacy" ? "fresh" : "legacy"), false);
    for (const edit of [
      ({ workspace }) => (workspace.classes[0].students[0].name = "Ada"),
      ({ workspace }) =>
        (workspace.classes[0].students[0].id = workspace.classes[0].students[1].id),
      ({ workspace }) => (workspace.classes[0].students[0].id = "custom"),
      ({ workspace }) => (workspace.classes[0].students[0].id = "a0g43q4z5hb"),
      ({ workspace }) => (workspace.classes[0].archived = true),
      ({ workspace }) => workspace.timer.clock.left--,
      ({ ocenomat }) => (ocenomat.machines[0].tasks[0].title = "Nowe zadanie"),
      ({ ocenomat }) => (ocenomat.machines[0].tasks[0].id = ocenomat.machines[0].id),
      ({ ocenomat }) => (ocenomat.machines[0].round = { number: 1, boxes: [] }),
      ({ ocenomat }) => (ocenomat.activeId = null),
    ]) {
      const changed = structuredClone(sample);
      edit(changed);
      assert.equal(isUntouchedDemo(changed, origin), false);
    }
  });
}

for (const [description, edit, matchesFresh = false] of [
  ["manually copied to both lessons", () => {}, true],
  ["copied to one lesson", ({ sources }) => delete sources.sklady],
  [
    "given a different copied ID",
    ({ sources }) => (sources.losik.students[0].id = crypto.randomUUID()),
  ],
  [
    "given a duplicate copied ID",
    ({ sources }) => (sources.sklady.students[0].id = sources.sklady.students[1].id),
  ],
  [
    "edited for attendance",
    ({ sources }) => sources.sklady.excluded.push(sources.sklady.students[0].id),
  ],
]) {
  test(`an old example ${description} stays unchanged and unmarked`, async (t) => {
    const { openDB } = await import("idb");
    const { isUntouchedDemo } = await import("../../src/app/teaching-documents.ts");
    const session = await (await browser()).open();
    const data = { workspace: session.workspace.state, ocenomat: session.cabinet.state };
    edit(data.workspace);
    assert.equal(isUntouchedDemo(data, "fresh"), matchesFresh);
    const storage = await legacyBrowser(JSON.stringify({ version: 1, ...data }), 1);
    const converted = await storage.open();
    assert.deepEqual(converted.workspace.state, data.workspace);
    assert.deepEqual((await storage.open()).workspace.state, data.workspace);
    const db = await openDB(storage.name);
    t.after(() => db.close());
    assert.equal(await db.get("snapshots", "untouched-demo"), undefined);
  });
}

for (const key of ["restore-revision", "untouched-demo"]) {
  test(`legacy data with unexpected ${key} metadata cannot gain or retain a marker`, async (t) => {
    const { initialWorkspace } = await import("../../src/app/storage.ts");
    const { initialState } = await import("../../src/features/ocenomat/model.ts");
    const { openDB } = await import("idb");
    const snapshot = { version: 1, workspace: initialWorkspace(true), ocenomat: initialState() };
    const storage = await legacyBrowser(JSON.stringify(snapshot), 1);
    const old = await openDB(storage.name);
    await old.put("snapshots", 1, key);
    old.close();
    assert.deepEqual((await storage.open()).workspace.state, snapshot.workspace);
    const db = await openDB(storage.name);
    t.after(() => db.close());
    assert.equal(await db.get("snapshots", "untouched-demo"), undefined);
  });
}

test("metadata without documents does not trigger a fresh example", async (t) => {
  const { openDB } = await import("idb");
  const storage = await browser();
  const first = await storage.open();
  const backup = await first.exportBackup();
  const db = await openDB(storage.name);
  t.after(() => db.close());
  await db.clear("documents");
  await db.delete("snapshots", "revision");
  const session = await storage.open();
  assert.ok(session.damaged);
  assert.equal(await db.count("documents"), 0);
  assert.equal(await session.restore({ ...backup, savedAt: Date.now() }), "saved");
  assert.equal(await db.get("snapshots", "untouched-demo"), undefined);
});

test("an untouched legacy demo loses its local marker on the first edit", async () => {
  const { openDB } = await import("idb");
  const { initialWorkspace } = await import("../../src/app/storage.ts");
  const { initialState } = await import("../../src/features/ocenomat/model.ts");
  const sample = { version: 1, workspace: initialWorkspace(true), ocenomat: initialState() };
  // HTTP origins generated the roster with Math.random().toString(36).slice(2).
  sample.workspace.classes[0].students.forEach((student, i) => {
    student.id = ((i + 1) / 29).toString(36).slice(2);
  });
  const storage = await legacyBrowser(JSON.stringify(sample), 1);
  const session = await storage.open();
  const db = await openDB(storage.name);
  assert.equal(await db.get("snapshots", "untouched-demo"), 1);
  assert.deepEqual(session.workspace.state.sources, {});
  assert.deepEqual((await storage.open()).workspace.state, sample.workspace);
  session.workspace.state.classes[0].name = "8B";
  assert.equal(await session.workspace.save(), "saved");
  assert.equal(await db.get("snapshots", "untouched-demo"), undefined);
  db.close();
});

test("a broken box assignment keeps the whole legacy save available for recovery", async () => {
  const { parseBackup } = await import("../../src/app/backup.ts");
  const snapshot = legacySnapshot();
  snapshot.ocenomat.machines[1].round.boxes[0].taskId = "missing";
  const contents = JSON.stringify(snapshot, null, 2);
  const source = await legacyBrowser(contents);
  const session = await source.open();
  assert.equal(session.damaged, contents);
  assert.equal(await session.workspace.save(), "damaged");
  assert.equal((await source.open()).damaged, contents);
  const file = { format: "klasownia", savedAt: "2024-01-01T10:00:00Z", ...snapshot };
  assert.throws(() => parseBackup(JSON.stringify(file)), /skrytkę/);
});

test("attendance changes preserve opened doors and a new closed round in the tab and backup", async () => {
  const snapshot = legacySnapshot();
  const storage = await browser(snapshot);
  const session = await storage.open();
  const { cabinet, workspace } = session;
  const [other, original] = snapshot.ocenomat.machines;
  const opened = structuredClone(original);
  opened.round.boxes[1].opened = true;
  assert.equal(await cabinet.saveSet(original.id, original, opened), "saved");
  const proposal = structuredClone(workspace.state);
  const turns = proposal.lockerSessions.cabinet;
  const students = turns.students;
  turns.students = [students[0]];
  turns.queue = [];
  assert.equal(await workspace.saveProposal(proposal), "saved");
  assert.deepEqual(cabinet.state.machines, [other, opened]);
  assert.deepEqual((await session.exportBackup()).ocenomat.machines, [other, opened]);

  const next = structuredClone(opened);
  next.round.number++;
  for (const box of next.round.boxes) {
    box.id = `next-${box.id}`;
    box.opened = false;
  }
  assert.equal(await cabinet.saveSet(original.id, opened, next), "saved");
  turns.roundId = next.round.boxes[0].id;
  turns.students = students;
  turns.served = [];
  assert.equal(await workspace.saveProposal(proposal), "saved");
  const expected = { activeId: original.id, machines: [other, next] };
  assert.deepEqual(cabinet.state, expected);
  assert.deepEqual((await session.exportBackup()).ocenomat, expected);
  assert.deepEqual((await storage.open()).cabinet.state, expected);
});

test("deleting an Ocenomat set removes only its turns and leaves both intact on failure", async () => {
  const state = await fixture();
  state.lockerSessions.kept = structuredClone(state.lockerSessions.cabinet);
  const library = cabinetLibrary("cabinet", "kept");
  const [removed] = library.machines;
  const replacement = cabinetLibrary("kept");
  const storage = await browser({ workspace: state, ocenomat: library });
  const deletionTab = await storage.open();
  const reset = failWrite();
  try {
    assert.equal(await deletionTab.cabinet.saveSet(removed.id, removed), "unavailable");
  } finally {
    reset();
  }
  assert.deepEqual(deletionTab.cabinet.state, library);
  const other = await storage.open();
  assert.deepEqual(other.cabinet.state, library);
  assert.deepEqual(other.workspace.state, state);
  assert.deepEqual(deletionTab.workspace.state, state);
  other.workspace.state.classes[0].name = "Nowsza klasa";
  assert.equal(await other.workspace.save(), "saved");
  assert.equal(await deletionTab.cabinet.saveSet(removed.id, removed), "saved");

  assert.deepEqual(deletionTab.cabinet.state, replacement);
  assert.deepEqual(deletionTab.workspace.state.classes, state.classes);
  const fresh = await storage.open();
  assert.deepEqual(fresh.workspace.state.lockerSessions, { kept: state.lockerSessions.kept });
  const exported = await fresh.exportBackup();
  assert.deepEqual(exported.ocenomat, replacement);
  assert.deepEqual(exported.workspace, {
    ...other.workspace.state,
    lockerSessions: { kept: state.lockerSessions.kept },
  });
});

test("a stale tab cannot save turns that first existed only in its draft", async () => {
  const state = await fixture();
  const storage = await browser({
    workspace: { ...state, lockerSessions: {} },
    ocenomat: cabinetLibrary("cabinet"),
  });
  const stale = await storage.open();
  stale.workspace.state.lockerSessions = state.lockerSessions;
  stale.workspace.state.classes[0].name = "Robocza klasa";
  const fresh = await storage.open();
  assert.equal(await fresh.cabinet.saveSet("cabinet", fresh.cabinet.state.machines[0]), "saved");
  assert.equal(await stale.workspace.save(), "stale");
  const draft = await stale.exportBackup();
  assert.deepEqual(draft.ocenomat, cabinets);
  assert.deepEqual(draft.workspace.lockerSessions, {});
  assert.equal(draft.workspace.classes[0].name, "Robocza klasa");
  assert.deepEqual((await (await storage.open()).exportBackup()).workspace.lockerSessions, {});
});

test("wrong fixture references, damaged locker queues and unknown backup versions are rejected", async () => {
  const { createBackup, parseBackup } = await import("../../src/app/backup.ts");
  const { makeSchedule } = await import("../../src/features/gramy/schedule.ts");
  const game = createBackup(await fixture(), cabinets);
  game.workspace.game.teams = [
    { name: "Sowy", members: [] },
    { name: "Lisy", members: [] },
  ];
  game.workspace.game.matches = makeSchedule(game.workspace.game);
  game.workspace.game.matches[0].a = game.workspace.game.teams.length;
  assert.throws(
    () => parseBackup(JSON.stringify(game)),
    /nieprawidłowe dane lekcji/,
    "match points to a nonexistent team",
  );
  const invalidQueue = createBackup(await fixture(), cabinets);
  invalidQueue.workspace.lockerSessions.cabinet.queue = {};
  assert.throws(() => parseBackup(JSON.stringify(invalidQueue)), /nieprawidłowe dane lekcji/);
  const unsupported = { ...createBackup(await fixture(), cabinets), version: 2 };
  assert.throws(() => parseBackup(JSON.stringify(unsupported)), /Nieobsługiwana wersja kopii/);
});

test("a full restore rolls back on quota failure and can safely retry", async () => {
  const { createBackup, parseBackup } = await import("../../src/app/backup.ts");
  const destination = await browser();
  const first = await destination.open();
  const state = await fixture();
  state.classes[0].name = "Odzyskana klasa";
  const parsed = parseBackup(JSON.stringify(createBackup(state, cabinets)));
  const reset = failWrite("revision");
  try {
    assert.equal(await first.restore(parsed), "unavailable");
  } finally {
    reset();
  }
  const unchanged = await destination.open();
  assert.deepEqual(unchanged.workspace.state, first.workspace.state);
  assert.deepEqual(unchanged.cabinet.state, first.cabinet.state);
  assert.equal(await first.restore(parsed), "saved");
  const restored = await destination.open();
  assert.deepEqual(restored.workspace.state, parsed.workspace);
  assert.equal(restored.damaged, null);
  assert.deepEqual(restored.cabinet.state, parsed.ocenomat);
});

test("running timer and match clocks resume from the same backup instant", async () => {
  const { parseBackup } = await import("../../src/app/backup.ts");
  const data = { format: "klasownia", savedAt: "2024-01-01T10:00:00Z", ...legacySnapshot() };
  data.workspace.timer.clock.ends = Date.parse(data.savedAt) + 30_000;
  data.workspace.game.stage = "live";
  data.workspace.game.matches[0].clock.ends = Date.parse(data.savedAt) + 190_000;
  const destination = await browser();
  const session = await destination.open();
  const start = Date.now();
  assert.equal(await session.restore(parseBackup(JSON.stringify(data))), "saved");
  const state = (await destination.open()).workspace.state;
  const end = state.timer.clock.ends;
  assert.ok(end >= start + 30_000 && end <= Date.now() + 30_000);
  assert.equal(state.game.matches[0].clock.ends, end + 160_000);
  assert.equal(state.activities.gramy.saved[0].data.matches[0].clock.ends, 0);
});

test("restore leaves the current save intact if a rebased deadline is invalid", async () => {
  const { createBackup, parseBackup } = await import("../../src/app/backup.ts");
  const destination = await browser({ workspace: await fixture() });
  const session = await destination.open();
  const incoming = await fixture();
  incoming.classes[0].name = "Nieprawidłowa kopia";
  incoming.timer.clock.ends = Number.MAX_SAFE_INTEGER;
  const data = createBackup(incoming, cabinets);
  data.savedAt = new Date(0).toISOString();

  assert.equal(await session.restore(parseBackup(JSON.stringify(data))), "invalid");
  const reopened = await destination.open();
  assert.equal(reopened.damaged, null);
  assert.deepEqual(reopened.workspace.state, session.workspace.state);
  assert.deepEqual(reopened.cabinet.state, session.cabinet.state);
});

test("a damaged snapshot can be downloaded and restored without overwriting a newer recovery", async () => {
  const { createBackup, parseBackup } = await import("../../src/app/backup.ts");
  const state = await fixture();
  const badSnapshot = "{damaged teaching snapshot";
  const storage = await legacyBrowser(badSnapshot);

  const first = await storage.open();
  const second = await storage.open();
  assert.ok(first.readable);
  assert.equal(first.damaged, badSnapshot);
  assert.equal(await first.workspace.save(), "damaged");
  assert.equal(
    await first.cabinet.saveSet("new", undefined, cabinetLibrary("new").machines[0]),
    "damaged",
  );
  await assert.rejects(first.exportBackup());

  const backup = parseBackup(JSON.stringify(createBackup(state, cabinets)));
  const reset = failWrite();
  try {
    assert.equal(await first.restore(backup), "unavailable");
  } finally {
    reset();
  }
  assert.equal((await storage.open()).damaged, badSnapshot);
  const library = cabinetLibrary("newer");
  assert.equal(await second.restore({ ...backup, ocenomat: library }), "saved");
  assert.equal(await first.restore(backup), "stale");
  const current = await storage.open();
  assert.equal(current.damaged, null);
  assert.deepEqual((await current.exportBackup()).workspace, state);
  assert.deepEqual(current.cabinet.state, library);
});

test("a stale workspace cannot replace the last successful save from another tab", async () => {
  const storage = await browser();
  const first = await storage.open();
  const second = await storage.open();
  assert.equal(first.workspace.state.classes[0].id, "demo");
  second.workspace.state.classes[0].name = "Nowa klasa";
  first.workspace.state.timer.clock.left = 0;
  assert.deepEqual(await Promise.all([second.workspace.save(), first.workspace.save()]), [
    "saved",
    "stale",
  ]);
  assert.equal((await first.exportBackup()).workspace.timer.clock.left, 0);
  const saved = (await storage.open()).workspace.state;
  const reset = failWrite();
  second.workspace.state.classes[0].name = "Robocza klasa";
  try {
    assert.equal(await second.workspace.save(), "unavailable");
    assert.deepEqual((await storage.open()).workspace.state, saved);
  } finally {
    reset();
  }
  assert.equal(await second.workspace.save(), "saved");
  assert.equal((await storage.open()).workspace.state.classes[0].name, "Robocza klasa");
});

test("a form proposal loses a revision race without altering the open workspace", async () => {
  const storage = await browser();
  const editor = await storage.open();
  const writer = await storage.open();
  const before = structuredClone(editor.workspace.state);
  const proposal = structuredClone(before);
  proposal.classes[0].name = "Robocza klasa";
  assert.equal(await editor.hasNewerSave(), false);
  writer.workspace.state.classes[0].name = "Nowszy zapis";
  assert.equal(await writer.workspace.save(), "saved");

  assert.equal(await editor.workspace.saveProposal(proposal), "stale");
  assert.deepEqual(editor.workspace.state, before);
  assert.equal(editor.hasUnsavedWorkspace(), false);
  assert.equal(proposal.classes[0].name, "Robocza klasa");
  assert.equal(
    await editor.adoptNewerSave(
      () => true,
      () => {},
    ),
    true,
  );
  assert.equal(editor.workspace.state.classes[0].name, "Nowszy zapis");
});

test("clock settlement can follow a newer write without saving the old workspace", async () => {
  const state = await fixture();
  state.timer.clock.ends = Date.now() + 30_000;
  const storage = await browser({ workspace: state });
  const clockTab = await storage.open();
  const writer = await storage.open();
  writer.workspace.state.classes[0].name = "Nowsza klasa";
  assert.equal(await writer.workspace.save(), "saved");
  assert.equal(
    await clockTab.workspace.settleClocks(writer.workspace.state.timer.clock.ends),
    "saved",
  );
  assert.equal(clockTab.hasUnsavedWorkspace(), false);
  assert.equal(
    await clockTab.adoptNewerSave(
      () => true,
      () => {},
    ),
    true,
  );
  assert.equal(clockTab.workspace.state.timer.finished, true);
  assert.equal(clockTab.workspace.state.classes[0].name, "Nowsza klasa");
});

test("startup and backup reject started fixtures that compete for a team or court", async () => {
  const { createBackup, parseBackup } = await import("../../src/app/backup.ts");
  for (const [a, court] of [
    [2, 1],
    [0, 2],
  ]) {
    const state = await fixture();
    const game = state.game;
    game.stage = "live";
    game.teams = ["A", "B", "C", "D"].map((name) => ({ name, members: [] }));
    game.courts = 2;
    const match = {
      a: 0,
      b: 1,
      slot: 1,
      court: 1,
      score: [0, 0],
      done: false,
      started: true,
      clock: { seconds: 240, left: 190, ends: 0 },
    };
    game.matches = [match, { ...match, a, b: 3, court }];
    const storage = await legacyBrowser(
      JSON.stringify({ version: 1, workspace: state, ocenomat: cabinets }),
    );
    assert.ok((await storage.open()).damaged);
    assert.throws(
      () => parseBackup(JSON.stringify(createBackup(state, cabinets))),
      /sprzeczne przydziały/,
    );
    state.activities.gramy.saved[0].data = game;
    state.game = { ...game, stage: "setup", matches: [] };
    assert.throws(
      () => parseBackup(JSON.stringify(createBackup(state, cabinets))),
      /sprzeczne przydziały/,
    );
  }
});

test("a failed first-run write retries both sample data sets together", async () => {
  const storage = await browser();
  const reset = failWrite();
  try {
    assert.equal((await storage.open()).readable, false);
  } finally {
    reset();
  }
  const resumed = await storage.open();
  assert.equal(resumed.workspace.state.classes[0].id, "demo");
  assert.deepEqual(
    resumed.workspace.state.sources.losik.students,
    resumed.workspace.state.classes[0].students,
  );
  assert.deepEqual(
    resumed.workspace.state.sources.sklady.students,
    resumed.workspace.state.classes[0].students,
  );
  assert.ok(resumed.cabinet.state.machines[0].demo);
});

test("class and Ocenomat item changes coexist, but a full restore cannot overwrite them", async () => {
  const { createBackup, parseBackup } = await import("../../src/app/backup.ts");
  const set = { id: "saved-set", name: "Saved set", color: 2, demo: false, tasks: [], round: null };
  const library = { ...cabinets, activeId: set.id, machines: [set] };
  const storage = await browser({ workspace: await fixture(), ocenomat: library });
  const first = await storage.open();
  const second = await storage.open();
  assert.deepEqual(first.cabinet.state, library);
  const entry = first.workspace.state.classes[0];
  assert.equal(
    await first.workspace.saveClass(entry.id, entry, { ...entry, name: "Updated class" }),
    "saved",
  );
  assert.equal(await second.hasNewerSave(), true);
  const updatedSet = { ...set, name: "Updated set" };
  assert.equal(await second.cabinet.saveSet(set.id, set, updatedSet), "saved");
  assert.equal(await second.workspace.save(), "stale");
  const backup = parseBackup(JSON.stringify(createBackup(await fixture(), cabinets)));
  assert.equal(await second.restore(backup), "stale");
  const current = await (await storage.open()).exportBackup();
  assert.equal(current.workspace.classes[0].name, "Updated class");
  assert.deepEqual(current.ocenomat, { ...library, machines: [updatedSet] });
});

test("saving unchanged snapshots leaves another tab's changes saveable", async () => {
  const library = cabinetLibrary("cabinet");
  const storage = await browser({ workspace: await fixture(), ocenomat: library });
  const first = await storage.open();
  const second = await storage.open();
  assert.equal(await first.workspace.save(), "saved");
  const [set] = first.cabinet.state.machines;
  assert.equal(await first.cabinet.saveSet(set.id, set, set), "saved");
  second.workspace.state.classes[0].name = "Druga klasa";
  assert.equal(await second.workspace.save(), "saved");
  assert.equal(
    await second.cabinet.saveSet("new", undefined, cabinetLibrary("new").machines[0]),
    "saved",
  );
  assert.deepEqual(second.cabinet.state, cabinetLibrary("cabinet", "new"));
  const reopened = await storage.open();
  assert.equal(reopened.workspace.state.classes[0].name, "Druga klasa");
  assert.deepEqual(reopened.cabinet.state, cabinetLibrary("cabinet", "new"));
});

test("adopting a newer revision rechecks the view and cannot advance a queued stale draft", async () => {
  const storage = await browser({ workspace: await fixture() });
  const reader = await storage.open();
  const writer = await storage.open();
  const library = cabinetLibrary("newer");
  assert.equal(await writer.cabinet.saveSet("newer", undefined, library.machines[0]), "saved");

  const unexpected = () => assert.fail("Published into a blocked tab");
  assert.equal(await reader.adoptNewerSave(() => false, unexpected), false);
  let published;
  assert.equal(
    await reader.adoptNewerSave(
      () => true,
      (next) => (published = next),
    ),
    true,
  );
  assert.deepEqual(published, library);
  reader.workspace.state.classes[0].name = "Po odświeżeniu";
  assert.equal(await reader.workspace.save(), "saved");
  const reopened = await storage.open();
  assert.deepEqual(reopened.cabinet.state, library);
  assert.equal(reopened.workspace.state.classes[0].name, "Po odświeżeniu");

  const getAll = IDBObjectStore.prototype.getAll;
  let queuedSave;
  IDBObjectStore.prototype.getAll = function (...args) {
    const request = getAll.apply(this, args);
    if (this.name === "documents") {
      request.addEventListener("success", () => {
        writer.workspace.state.classes[0].name = "Robocza klasa";
        queuedSave = writer.workspace.save();
      });
    }
    return request;
  };
  try {
    assert.equal(await writer.adoptNewerSave(() => true, unexpected), false);
    assert.ok(queuedSave);
    assert.equal(await queuedSave, "stale");
  } finally {
    IDBObjectStore.prototype.getAll = getAll;
  }
  assert.equal((await storage.open()).workspace.state.classes[0].name, "Po odświeżeniu");
});

test("different saved items can change concurrently; restoring even an identical backup retires drafts", async () => {
  const state = await fixture();
  state.classes.push({ ...state.classes[0], id: "second" });
  const library = cabinetLibrary("first", "second");
  const storage = await browser({ workspace: state, ocenomat: library });
  const first = await storage.open();
  const second = await storage.open();
  const [setA, setB] = library.machines;
  const [classA, classB] = first.workspace.state.classes;
  assert.deepEqual(
    await Promise.all([
      first.cabinet.saveSet(setA.id, setA, { ...setA, name: "Zestaw A" }),
      second.cabinet.saveSet(setB.id, setB, { ...setB, name: "Zestaw B" }),
      first.workspace.saveClass(classA.id, classA, { ...classA, name: "Klasa A" }),
      second.workspace.saveClass(classB.id, classB, { ...classB, name: "Klasa B" }),
    ]),
    ["saved", "saved", "saved", "saved"],
  );
  assert.equal(await second.cabinet.saveSet(setA.id, setA), "conflict");
  assert.deepEqual(second.cabinet.state.machines, [setA, { ...setB, name: "Zestaw B" }]);
  assert.equal(await second.workspace.saveProposal(second.workspace.state), "stale");
  assert.equal(
    await second.workspace.saveClass(classA.id, classA, { ...classA, name: "Stary szkic" }),
    "stale",
  );

  const restoreTab = await storage.open();
  const editingTab = await storage.open();
  const backup = await restoreTab.exportBackup();
  assert.deepEqual(
    backup.ocenomat.machines.map(({ name }) => name),
    ["Zestaw A", "Zestaw B"],
  );
  assert.deepEqual(
    backup.workspace.classes.map(({ name }) => name),
    ["Klasa A", "Klasa B"],
  );
  assert.equal(await restoreTab.restore({ ...backup, savedAt: Date.now() }), "saved");
  const draft = editingTab.workspace.state.classes[0];
  assert.equal(
    await editingTab.workspace.saveClass(draft.id, draft, { ...draft, name: "Przed kopią" }),
    "stale",
  );
  const setDraft = editingTab.cabinet.state.machines[0];
  assert.equal(
    await editingTab.cabinet.saveSet(setDraft.id, setDraft, { ...setDraft, name: "Przed kopią" }),
    "stale",
  );
});

test("first snapshot startup leaves pre-release records untouched", async () => {
  const { openDB } = await import("idb");
  const storage = await browser();
  const old = await openDB(storage.name, 1, {
    upgrade(db) {
      db.createObjectStore("records");
    },
  });
  const key = ["workspace", "class:old"];
  const row = { name: "class:old", value: "pre-release data" };
  await old.put("records", row, key);
  old.close();

  const session = await storage.open();
  assert.deepEqual(
    session.workspace.state.classes.map(({ id }) => id),
    ["demo"],
  );
  assert.ok(session.cabinet.state.machines[0].demo);
  const database = await openDB(storage.name);
  assert.deepEqual(session.workspace.state.sources, {});
  assert.equal(await database.get("snapshots", "untouched-demo"), undefined);
  assert.deepEqual(await database.get("records", key), row);
  database.close();
});
