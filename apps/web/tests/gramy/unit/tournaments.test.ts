import assert from "node:assert/strict";
import test from "node:test";
import { refKey } from "../../../src/classroom/records.ts";
import { validateClassroomDomain } from "../../../src/classroom/rules/transaction.ts";
import type { RecordChange } from "../../../src/storage/types.ts";
import {
  occupancyRef,
  playRef,
  scheduleRef,
  scoreRef,
  tournamentInitChanges,
  uuid,
} from "../../support/records.ts";

const id = uuid(1);
const match = uuid(2);
const other = uuid(3);
const version = uuid(4);
const initial = tournamentInitChanges(id, match);
const observed = new Map(initial.map(({ target }) => [refKey(target), undefined]));

test("a complete tournament starts with a score per match", () => {
  validateClassroomDomain(initial, observed);
});
for (const kind of ["schedule", "occupancy", "score"]) {
  test(`a new tournament requires its ${kind}`, () => {
    assert.throws(
      () =>
        validateClassroomDomain(
          initial.filter((c) => c.target.kind !== kind),
          observed,
        ),
      new RegExp(kind),
    );
  });
}
for (const [name, change, reason] of [
  ["duplicate match", { target: scheduleRef(id), value: { matchIds: [match, match] } }, /once/],
  ["duplicate slot", { target: occupancyRef(id), value: { slotIndices: [0, 0] } }, /distinct/],
  ["single slot", { target: occupancyRef(id), value: { slotIndices: [0] } }, /distinct/],
  ["nonzero initial score", { target: scoreRef(id, match), value: { home: 1, away: 0 } }, /zero/],
  [
    "completion without a result",
    { target: playRef(id), value: { state: "completed" } },
    /frozen result/,
  ],
] as const) {
  test(`a new tournament rejects ${name}`, () => {
    const changes: RecordChange[] = initial.map((c) =>
      c.target.kind === change.target.kind ? { op: "put", expected: "absent", ...change } : c,
    );
    assert.throws(() => validateClassroomDomain(changes, observed), reason);
  });
}
test("a score outside the schedule cannot join the initial transaction", () => {
  const extra = scoreRef(id, other);
  const changes: RecordChange[] = [
    ...initial,
    { op: "put", expected: "absent", target: extra, value: { home: 0, away: 0 } },
  ];
  assert.throws(
    () => validateClassroomDomain(changes, new Map(observed).set(refKey(extra), undefined)),
    /outside its schedule/,
  );
});

const current = new Map<string, unknown>([
  [refKey(playRef(id)), { state: "open" }],
  [refKey(occupancyRef(id)), { slotIndices: [0, 1] }],
  [refKey(scheduleRef(id)), { matchIds: [match, other] }],
  [refKey(scoreRef(id, match)), { home: 0, away: 0 }],
]);
test("reordering a schedule keeps its match IDs and occupied slots", () => {
  validateClassroomDomain(
    [
      {
        op: "put",
        expected: version,
        target: scheduleRef(id),
        value: { matchIds: [other, match] },
      },
      { op: "put", expected: version, target: occupancyRef(id), value: { slotIndices: [1, 0] } },
    ],
    current,
  );
});
for (const [name, change, reason] of [
  [
    "replace a match",
    { target: scheduleRef(id), value: { matchIds: [match, uuid(8)] } },
    /membership/,
  ],
  ["change team slots", { target: occupancyRef(id), value: { slotIndices: [1, 2] } }, /indices/],
  [
    "complete without a result",
    { target: playRef(id), value: { state: "completed" } },
    /frozen result/,
  ],
] as const) {
  test(`an established tournament cannot ${name}`, () => {
    assert.throws(
      () => validateClassroomDomain([{ op: "put", expected: version, ...change }], current),
      reason,
    );
  });
}
test("a new score cannot be added after tournament creation", () => {
  assert.throws(
    () =>
      validateClassroomDomain(
        [
          {
            op: "put",
            expected: "absent",
            target: scoreRef(id, other),
            value: { home: 0, away: 0 },
          },
        ],
        current,
      ),
    /Late score/,
  );
});
test("a closed tournament cannot be reopened or scored", () => {
  const closed = new Map(current).set(refKey(playRef(id)), { state: "completed" });
  assert.throws(
    () =>
      validateClassroomDomain(
        [{ op: "put", expected: version, target: playRef(id), value: { state: "open" } }],
        closed,
      ),
    /terminal/,
  );
  assert.throws(
    () =>
      validateClassroomDomain(
        [
          {
            op: "put",
            expected: version,
            target: scoreRef(id, match),
            value: { home: 1, away: 0 },
          },
        ],
        closed,
      ),
    /open play/,
  );
});
