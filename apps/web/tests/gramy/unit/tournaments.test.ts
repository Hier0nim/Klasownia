import assert from "node:assert/strict";
import test from "node:test";
import { refKey } from "../../../src/classroom/records.ts";
import { validateClassroomDomain } from "../../../src/classroom/rules/transaction.ts";
import { validateTournamentLayout } from "../../../src/classroom/rules/tournaments.ts";
import type { RecordChange } from "../../../src/storage/types.ts";
import { occupancyRef, playRef, scheduleRef, scoreRef, uuid } from "../../support/records.ts";

const id = uuid(1);
const match = uuid(2);
const version = uuid(4);

test("snapshot layout requires distinct matches and at least two distinct slots", () => {
  assert.doesNotThrow(() => validateTournamentLayout(id, [match], [0, 1]));
  assert.throws(() => validateTournamentLayout(id, [match, match], [0, 1]), /once/);
  assert.throws(() => validateTournamentLayout(id, [match], [0, 0]), /distinct/);
  assert.throws(() => validateTournamentLayout(id, [match], [0]), /distinct/);
});

for (const change of [
  { target: playRef(id), value: { state: "open" } },
  { target: scheduleRef(id), value: { matchIds: [match] } },
  { target: occupancyRef(id), value: { slotIndices: [0, 1] } },
  { target: scoreRef(id, match), value: { home: 0, away: 0 } },
] as const) {
  test(`transactions reject editing snapshot-only ${change.target.kind} records`, () => {
    const observed = new Map<string, unknown>([[refKey(change.target), undefined]]);
    const put: RecordChange = { op: "put", expected: "absent", ...change };
    assert.throws(
      () => validateClassroomDomain([put], observed),
      /snapshot-only|cannot be changed/,
    );
    const overwrite: RecordChange = { op: "put", expected: version, ...change };
    assert.throws(
      () => validateClassroomDomain([overwrite], observed),
      /snapshot-only|cannot be changed/,
    );
  });
}
