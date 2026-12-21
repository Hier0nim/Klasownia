import assert from "node:assert/strict";
import test from "node:test";
import { reviewBackup, type PortableRow } from "../../../src/classroom/backup.ts";
import {
  initialQuickValue,
  initialTimerValue,
  quickRef,
  timerRef,
} from "../../../src/classroom/records.ts";
import { ValidationError } from "../../../src/storage/errors.ts";
import { TOOL_OWNERS } from "../../../src/storage/types.ts";
import {
  groupInitChanges,
  occupancyRef,
  playRef,
  scheduleRef,
  scoreRef,
  uuid,
} from "../../support/records.ts";

const id = uuid(1);
const match = uuid(2);
const tournament: PortableRow[] = [
  { target: playRef(id), value: { state: "open" } },
  { target: scheduleRef(id), value: { matchIds: [match] } },
  { target: occupancyRef(id), value: { slotIndices: [0, 1] } },
  { target: scoreRef(id, match), value: { home: 3, away: 2 } },
];

function file(rows: PortableRow[]) {
  return {
    format: "klasownia",
    version: 2,
    records: [
      { target: timerRef(), value: initialTimerValue() },
      ...TOOL_OWNERS.map((tool) => ({ target: quickRef(tool), value: initialQuickValue() })),
      ...rows,
    ],
  };
}

function review(rows: PortableRow[]) {
  return reviewBackup(file(rows));
}

const group = uuid(10);
const person = uuid(11);
const roster = groupInitChanges(group, person, "Ola").map((change) => {
  assert.equal(change.op, "put");
  return { target: change.target, value: change.value };
});
const saved = file(roster);
test("a native backup accepts a complete roster without device metadata", () => {
  assert.equal(reviewBackup(saved).people, 1);
  assert.throws(() => reviewBackup({ ...saved, device: "foreign" }), ValidationError);
  assert.throws(() => reviewBackup({ ...saved, version: 3 }), ValidationError);
  assert.throws(() => review([...roster, roster[0]]), ValidationError);
});

for (const kind of ["division", "profile", "scope"]) {
  test(`a saved group requires its ${kind}`, () => {
    assert.throws(() => review(roster.filter((row) => row.target.kind !== kind)), ValidationError);
  });
}

for (const [kind, value] of [
  ["order", { participantIds: [uuid(12)] }],
  ["session", { guestIds: [person], absentIds: [] }],
  ["quick", { groupId: group }],
  ["draw", { status: "realized", winnerId: uuid(13), queue: [], noRepeat: 0 }],
  ["profile", { displayName: "Ola", label: 1, guest: true }],
] as const) {
  test(`backup review rejects ${kind} inconsistent with the roster`, () => {
    const records = saved.records.map((row) =>
      row.target.kind === kind ? { ...row, value } : row,
    );
    assert.throws(() => reviewBackup({ ...saved, records }), ValidationError);
  });
}

for (const { target } of tournament) {
  test(`a backup cannot omit the tournament ${target.kind}`, () => {
    assert.throws(() => review(tournament.filter((row) => row.target !== target)), ValidationError);
  });
}

for (const [kind, value] of [
  ["occupancy", { slotIndices: [0, 0] }],
  ["schedule", { matchIds: [match, match] }],
  ["play", { state: "completed" }],
] as const) {
  test(`backup review checks ${kind} against tournament rules`, () => {
    const invalid = tournament.map((row) => (row.target.kind === kind ? { ...row, value } : row));
    assert.throws(() => review(invalid), ValidationError);
  });
}

test("backup review accepts played matches and rejects extra scores outside the schedule", () => {
  assert.doesNotThrow(() => review(tournament));
  const extra = { target: scoreRef(id, uuid(3)), value: { home: 1, away: 0 } };
  assert.throws(() => review([...tournament, extra]), ValidationError);
});
