const test: typeof import("node:test").test = require("node:test");
const assert: typeof import("node:assert/strict") = require("node:assert/strict");

function workspace(classes: import("../../../src/app/workspace-schema.ts").SavedClass[] = []) {
  const { initialWorkspace } =
    require("../../../src/app/storage.ts") as typeof import("../../../src/app/storage.ts");
  return { ...initialWorkspace(false), classes };
}

/** A saved source that is no longer available as a live class. */
function savedTurns(): import("../../../src/app/workspace-schema.ts").LockerSession {
  const a = { id: "a", name: "Ada" };
  const b = { id: "b", name: "Ada" };
  const guest = { id: "a\ud800", name: "Ewa", temporary: true };
  return {
    roundId: "round",
    rosterKey: "class:*",
    rosterLabel: "4B",
    mode: "queue",
    roster: [a, b],
    guests: [guest],
    students: [a, b, guest],
    drawn: ["a"],
    current: "b",
    served: ["a"],
    queue: ["b", guest.id],
  };
}

test("returning to the saved source and mode reconciles the queue and keeps unchecked saved guests", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const settings = createTurnSettings(session, workspace(), session.students);
  const draft = settings.attendance();
  assert.ok(draft);
  draft.select(session.guests!, false);
  draft.setPending("Lena;Ola");
  draft.stage();
  const [lena, ola] = draft.guests();
  draft.select([ola], false);
  settings.setKey("losik:initial");
  settings.setMode("single");
  assert.equal(settings.warnReset(), true);
  settings.setKey(session.rosterKey);
  settings.setMode("queue");
  assert.equal(settings.warnReset(), false);
  const next = structuredClone(session);
  assert.equal(settings.apply(next), "");
  assert.deepEqual(next, {
    ...session,
    students: [...session.roster!, lena],
    guests: [...session.guests!, lena],
    queue: ["b", lena.id],
  });
});

test("a hidden invalid batch guards dismissal but does not block saving the active source", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const settings = createTurnSettings(session, workspace(), session.students);
  settings.setKey("losik:initial");
  const draft = settings.attendance();
  assert.ok(draft);
  draft.setPending("a".repeat(81));
  settings.setKey(session.rosterKey);
  assert.equal(settings.changed(), true);
  const next = structuredClone(session);
  assert.equal(settings.apply(next), "");
  assert.deepEqual(next, session);
});

for (const change of ["mode", "source"] as const) {
  test(`a ${change} change resets progress only on the proposed round`, async () => {
    const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
    const session = savedTurns();
    const alternative = { id: "other", name: "4C", students: session.roster! };
    const settings = createTurnSettings(session, workspace([alternative]), []);
    if (change === "source") settings.setKey("class:other");
    else settings.setMode("single");
    assert.equal(settings.changed(), true);
    const next = structuredClone(session);
    assert.equal(settings.apply(next), "");
    assert.deepEqual(next, {
      ...session,
      drawn: [],
      queue: [],
      current: "",
      served: [],
      ...(change === "source"
        ? {
            rosterKey: "class:other",
            rosterLabel: alternative.name,
            guests: [],
            students: session.roster,
          }
        : { mode: "single" }),
    });
    assert.deepEqual(session, savedTurns());
  });
}

test("an enabled source needs someone present, including a guest entered directly on Save", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const settings = createTurnSettings(session, workspace(), []);
  const draft = settings.attendance();
  assert.ok(draft);
  draft.select(draft.students, false);
  const next = structuredClone(session);
  assert.ok(settings.apply(next));
  assert.deepEqual(next, session);
  draft.setPending("Mira");
  assert.equal(settings.apply(next), "");
  assert.deepEqual(
    next.students.map((person) => person.name),
    ["Mira"],
  );
  assert.deepEqual(next.guests, [...session.guests!, ...next.students]);
});

test("a guest ID colliding with a roster ID prevents saving but not disabling turns", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  session.guests = [{ id: "a", name: "Ewa", temporary: true }];
  const settings = createTurnSettings(session, workspace(), []);
  const next = structuredClone(session);
  assert.equal(settings.attendance(), null);
  assert.ok(settings.apply(next));
  assert.deepEqual(next, session);
  settings.setKey("");
  assert.equal(settings.apply(next), "");
  assert.equal(next.rosterKey, "");
  assert.deepEqual(next.students, []);
});

test("a replaced or missing round rejects a pending turn edit", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const settings = createTurnSettings(session, workspace(), []);
  settings.setKey("");
  const next = { ...structuredClone(session), roundId: "other" };
  assert.ok(settings.apply());
  assert.ok(settings.apply(next));
  assert.deepEqual(next, { ...session, roundId: "other" });
});

test("a legacy selection without a snapshot counts present guests once and retains absent guests", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const roster = session.roster;
  delete session.roster;
  session.guests!.push({ id: "absent", name: "Ewa", temporary: true });
  const settings = createTurnSettings(session, workspace(), []);
  const next = structuredClone(session);
  assert.equal(settings.apply(next), "");
  assert.deepEqual(next, { ...session, roster });
});

test("returning to disabled turns disregards an unused mode but still guards pending guests", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = { ...savedTurns(), rosterKey: "", students: [] };
  const settings = createTurnSettings(session, workspace(), [{ id: "p", name: "Ada" }]);
  settings.setKey("losik:initial");
  settings.setMode("single");
  const draft = settings.attendance();
  assert.ok(draft);
  settings.setKey("");
  assert.equal(settings.changed(), false);
  draft.setPending("Ewa");
  assert.equal(settings.changed(), true);
});

test("a repeated ID in the saved selection cannot disappear into the set of checked IDs", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  session.students.push({ id: "a", name: "Ola" });
  const settings = createTurnSettings(session, workspace(), []);
  assert.equal(settings.attendance(), null);
  const next = structuredClone(session);
  assert.ok(settings.apply(next));
  assert.deepEqual(next, session);
});

for (const rosterKey of ["losik", "class:*"]) {
  test(`saving ${rosterKey} without refreshing keeps the people behind overlapping IDs`, async () => {
    const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
    const session = { ...savedTurns(), rosterKey };
    const students = [
      { id: "a", name: "Iga" },
      { id: "b", name: "Emil" },
    ];
    const settings = createTurnSettings(
      session,
      workspace([{ id: "*", name: "5B", students }]),
      students,
    );
    const next = structuredClone(session);
    assert.equal(settings.apply(next), "");
    assert.deepEqual(next, session);
  });
}

for (const rosterKey of ["class:*", "losik:initial"]) {
  test(`refreshing ${rosterKey} reconciles attendance and queue by ID, not name or position`, async () => {
    const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
    const session = { ...savedTurns(), rosterKey };
    const removed = { id: "removed", name: "Ola" };
    session.roster!.push({ id: "absent", name: "Ala" }, removed);
    session.students.push(removed);
    session.queue.unshift(removed.id);
    session.guests!.push({ id: "visitor", name: "Mira", temporary: true });
    const students = [
      { id: "new", name: "Ada" },
      { id: "absent", name: "Ewa" },
      { id: "b", name: "Ola" },
      { id: "a", name: "Ada" },
    ];
    const state = workspace([{ id: "*", name: "5B", students }]);
    state.activities = {};
    const settings = createTurnSettings(session, state, students);
    assert.deepEqual(state.activities, {});
    assert.equal(settings.changed(), false);
    assert.equal(settings.key(), rosterKey);
    settings.setKey("refresh:" + rosterKey);
    assert.equal(settings.changed(), true);
    assert.equal(settings.warnReset(), false);
    settings.setMode("single");
    assert.equal(settings.warnReset(), true);
    settings.setMode("queue");
    const next = structuredClone(session);
    assert.equal(settings.apply(next), "");
    assert.deepEqual(next, {
      ...session,
      rosterLabel: rosterKey === "class:*" ? "5B" : "Losik · Losowanie",
      roster: students,
      students: [students[0], students[2], students[3], session.guests![0]],
      queue: ["b", session.guests![0].id, "new"],
    });
    const reopened = createTurnSettings(next, state, students);
    assert.deepEqual(
      reopened.sources.map(([key]) => key),
      ["class:*", "losik:initial"],
    );
  });
}

test("legacy and activity-specific Losik snapshots stay distinct across a JSON backup and a lesson switch", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const { createBackup, parseBackup } = await import("../../../src/app/backup.ts");
  const state = workspace();
  const legacy = { ...savedTurns(), rosterKey: "losik" };
  const students = [{ id: "b", name: "Iga" }];
  state.activities = { losik: { active: { id: "refresh:class:*", name: "4A" }, saved: [] } };
  const settings = createTurnSettings(legacy, state, students);
  assert.deepEqual(
    settings.sources.map(([key]) => key),
    ["losik:refresh:class:*", "losik"],
  );
  settings.setKey("losik:refresh:class:*");
  assert.equal(settings.warnReset(), true);
  const linked = structuredClone(legacy);
  assert.equal(settings.apply(linked), "");
  assert.equal(linked.rosterKey, "losik:refresh:class:*");
  assert.deepEqual(linked.guests, []);
  assert.deepEqual(linked.queue, []);
  linked.queue = ["b"];
  state.lockerSessions = { legacy, linked };
  const json = JSON.stringify(createBackup(state, { activeId: null, machines: [] }));
  const restored = parseBackup(json).workspace;
  assert.deepEqual(restored.lockerSessions, state.lockerSessions);
  restored.activities!.losik!.active.id = "another";
  for (const session of Object.values(restored.lockerSessions!)) {
    const reopened = createTurnSettings(session, restored, [{ id: "b", name: "Jan" }]);
    assert.deepEqual(
      reopened.sources.map(([key]) => key),
      ["losik:another", session.rosterKey],
    );
    const next = structuredClone(session);
    assert.equal(reopened.apply(next), "");
    assert.deepEqual(next, session);
    reopened.setKey("losik:another");
    assert.equal(reopened.warnReset(), true);
    assert.equal(reopened.apply(next), "");
    assert.deepEqual(next.queue, []);
  }
});

test("a saved opaque key resembling a refresh stays a snapshot and cannot expose empty or archived classes", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = { ...savedTurns(), rosterKey: "refresh:class:*" };
  const state = workspace([
    { id: "*", name: "4A", students: session.roster! },
    { id: "archived", name: "4B", students: session.roster!, archived: true },
    { id: "empty", name: "4C", students: [] },
  ]);
  const settings = createTurnSettings(session, state, []);
  assert.deepEqual(
    settings.sources.map(([key]) => key),
    ["class:*", "refresh:class:*"],
  );
  const next = structuredClone(session);
  assert.equal(settings.apply(next), "");
  assert.deepEqual(next, session);
  settings.setKey("class:*");
  assert.equal(settings.warnReset(), true);
});

test("a refresh cannot merge a class pupil with an old guest", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const state = workspace([
    { id: "*", name: "4B", students: [{ id: session.guests![0].id, name: "Mira" }] },
  ]);
  const settings = createTurnSettings(session, state, []);
  settings.setKey("refresh:class:*");
  assert.equal(settings.attendance(), null);
  const next = structuredClone(session);
  assert.ok(settings.apply(next));
  assert.deepEqual(next, session);
});

test("equivalent class rows in another property order keep saved metadata without a refresh option", async () => {
  const { createTurnSettings } = await import("../../../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  session.roster![0].extra = "old";
  const students = session.roster!.map(({ id, name }) => ({ name, id }));
  const settings = createTurnSettings(session, workspace([{ id: "*", name: "4B", students }]), []);
  assert.deepEqual(
    settings.sources.map(([key]) => key),
    ["class:*"],
  );
  const next = structuredClone(session);
  assert.equal(settings.apply(next), "");
  assert.deepEqual(next, session);
});
