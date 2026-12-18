require("fake-indexeddb/auto");

/** A complete projection after a deletion, when the last revision has no live rows. */
async function snapshot() {
  const { initialWorkspace } = await import("../../src/app/storage.ts");
  const { readSnapshot } = await import("../../src/features/sync/replica/rows.ts");
  const id = () => crypto.randomUUID();
  const workspaceId = id();
  const scope = {
    workspaceId,
    generation: 0,
    deviceId: id(),
    enrollmentId: id(),
    origin: "https://localhost:58441",
  };
  const settings = initialWorkspace(false);
  const row = (key, value, position = undefined) => ({
    key,
    value,
    position,
    revision: 1,
    deleted: false,
  });
  const lessons = ["losik", "sklady", "gramy"].map((tool) => ({ tool, lessonId: id() }));
  const schedule = { ...lessons[2], scheduleId: id() };
  const teams = ["A", "B"].map((name, i) =>
    row({ ...lessons[2], rowId: id() }, { name, members: [] }, i),
  );
  const match = row(
    { ...schedule, rowId: id() },
    {
      teamAId: teams[0].key.rowId,
      teamBId: teams[1].key.rowId,
      slot: 1,
      court: 1,
      clock: { seconds: 60, left: 60, ends: 0 },
      score: [2, 1],
      started: true,
      done: false,
    },
    0,
  );
  const full = {
    workspaceId,
    generation: 0,
    cursor: 3,
    layouts: [row(workspaceId, { hasActivities: false, hasLockerSessions: false })],
    timers: [row(workspaceId, settings.timer)],
    classes: [],
    pupils: [],
    participants: [],
    selections: lessons.map(({ tool, lessonId }) => row(tool, { lessonId, hasLibrary: false })),
    lessons: lessons.map((key) => row(key, { id: "initial", name: "" })),
    draws: [row(lessons[0], settings.picker)],
    divisions: [row(lessons[1], settings.groups)],
    teams,
    members: [],
    pins: [],
    schedules: [row(schedule, { ...settings.game, stage: "live" })],
    matches: [match],
    choices: [],
    sets: [],
    tasks: [],
    rounds: [],
    boxes: [],
    turns: [],
    turnParticipants: [],
  };
  const delta = Object.fromEntries(
    Object.entries(full).map(([key, value]) => [key, Array.isArray(value) ? [] : value]),
  );
  return { scope, full, delta, match, readSnapshot, row };
}

module.exports = { snapshot, rosterFixture };

/** A populated class with two namesakes and stable pupil IDs. */
async function rosterFixture(onChange) {
  const { scope, full, delta, readSnapshot } = await snapshot();
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  const { classForm } = await import("../../src/features/sync/replica/class-actions.ts");
  const classId = crypto.randomUUID();
  full.classes.push({
    key: classId,
    value: { sourceId: "roster", name: "6A" },
    position: 3,
    deleted: false,
    revision: 1,
  });
  for (const [position, name] of ["Ala", "Ala"].entries())
    full.pupils.push({
      key: { classId, pupilId: crypto.randomUUID() },
      value: { sourceId: `p${position}`, name, extensions: { note: "retained" } },
      position,
      deleted: false,
      revision: 1,
    });
  const initial = readSnapshot(full, scope);
  const writer = await openReplica(scope, onChange, initial);
  function edit(tab, names) {
    const entry = tab.workspace.state.classes[0];
    const next = {
      ...entry,
      students: entry.students.map((student) => ({
        ...student,
        name: names[student.id] ?? student.name,
      })),
    };
    return tab.workspace.saveClass(entry.id, entry, next, classForm(entry, next));
  }
  return {
    writer,
    open: () => openReplica(scope),
    edit,
    full,
    scope,
    delta,
    readSnapshot,
    initial,
  };
}
