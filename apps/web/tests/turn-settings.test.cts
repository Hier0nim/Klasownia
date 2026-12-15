const test = require("node:test");
const assert = require("node:assert/strict");

/** A saved source that is no longer available as a live class. */
function savedTurns(): import("../src/app/workspace-schema.ts").LockerSession {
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
  const { createTurnSettings } = await import("../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const settings = createTurnSettings(session, [], session.students);
  const draft = settings.attendance();
  assert.ok(draft);
  draft.select(session.guests!, false);
  draft.setPending("Lena;Ola");
  draft.stage();
  const [lena, ola] = draft.guests();
  draft.select([ola], false);
  settings.setKey("losik");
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
  const { createTurnSettings } = await import("../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const settings = createTurnSettings(session, [], session.students);
  settings.setKey("losik");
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
    const { createTurnSettings } = await import("../src/features/ocenomat/turn-settings.ts");
    const session = savedTurns();
    const alternative = { id: "other", name: "4C", students: session.roster! };
    const settings = createTurnSettings(session, [alternative], []);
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
  const { createTurnSettings } = await import("../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const settings = createTurnSettings(session, [], []);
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
  const { createTurnSettings } = await import("../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  session.guests = [{ id: "a", name: "Ewa", temporary: true }];
  const settings = createTurnSettings(session, [], []);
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
  const { createTurnSettings } = await import("../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const settings = createTurnSettings(session, [], []);
  settings.setKey("");
  const next = { ...structuredClone(session), roundId: "other" };
  assert.ok(settings.apply());
  assert.ok(settings.apply(next));
  assert.deepEqual(next, { ...session, roundId: "other" });
});

test("a legacy selection without a snapshot counts present guests once and retains absent guests", async () => {
  const { createTurnSettings } = await import("../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  const roster = session.roster;
  delete session.roster;
  session.guests!.push({ id: "absent", name: "Ewa", temporary: true });
  const settings = createTurnSettings(session, [], []);
  const next = structuredClone(session);
  assert.equal(settings.apply(next), "");
  assert.deepEqual(next, { ...session, roster });
});

test("returning to disabled turns disregards an unused mode but still guards pending guests", async () => {
  const { createTurnSettings } = await import("../src/features/ocenomat/turn-settings.ts");
  const session = { ...savedTurns(), rosterKey: "", students: [] };
  const settings = createTurnSettings(session, [], [{ id: "p", name: "Ada" }]);
  settings.setKey("losik");
  settings.setMode("single");
  const draft = settings.attendance();
  assert.ok(draft);
  settings.setKey("");
  assert.equal(settings.changed(), false);
  draft.setPending("Ewa");
  assert.equal(settings.changed(), true);
});

test("a repeated ID in the saved selection cannot disappear into the set of checked IDs", async () => {
  const { createTurnSettings } = await import("../src/features/ocenomat/turn-settings.ts");
  const session = savedTurns();
  session.students.push({ id: "a", name: "Ola" });
  const settings = createTurnSettings(session, [], []);
  assert.equal(settings.attendance(), null);
  const next = structuredClone(session);
  assert.ok(settings.apply(next));
  assert.deepEqual(next, session);
});
