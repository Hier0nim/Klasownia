import assert from "node:assert/strict";
import test from "node:test";
import { cloneJsonValue, parseRecordValue } from "../../../src/classroom/records.ts";
import { ValidationError } from "../../../src/storage/errors.ts";
import { prepareTransaction } from "../../../src/storage/validation.ts";
import {
  profileRef,
  groupDrawGuards,
  drawRef,
  scopeRef,
  orderRef,
  scoreRef,
  tournamentScoreGuards,
  uuid,
} from "../../support/records.ts";

const group = uuid(1);
const version = uuid(2);
const profile = profileRef(group, uuid(3));
const edit = {
  op: "put",
  target: profile,
  expected: version,
  value: { displayName: "Ola", label: 1, guest: false },
};
const fence = { generation: uuid(4) };

test("durable timer and quick slots cannot be deleted", () => {
  for (const target of [{ kind: "timer" }, { kind: "quick", tool: "losik" }]) {
    assert.throws(
      () =>
        prepareTransaction({
          fence,
          guards: [],
          changes: [{ op: "remove", target, expected: version }],
        }),
      /remove|removable/i,
    );
  }
});

test("mandatory group reads must belong to the edited group", () => {
  for (const [target, value, required] of [
    [profile, edit.value, ["scope", "lifecycle", "membership"]],
    [drawRef(group), { status: "empty" }, ["scope", "lifecycle", "membership", "order", "session"]],
    [orderRef(group), { participantIds: [] }, ["membership"]],
    [scopeRef(group), { scope: "class", tool: null }, ["lifecycle"]],
  ] as const) {
    const changes = [{ ...edit, target, value }];
    const guards = groupDrawGuards(group, version).filter((g) => g.target.kind !== target.kind);
    assert.doesNotThrow(() => prepareTransaction({ fence, changes, guards }));
    for (const kind of required) {
      const wrong = guards.map((g) =>
        g.target.kind === kind ? { ...g, target: { ...g.target, groupId: uuid(20) } } : g,
      );
      assert.throws(
        () => prepareTransaction({ fence, changes, guards: wrong }),
        /Missing mandatory read/,
        kind,
      );
    }
  }
});

for (const [name, change, reason] of [
  ["unexpected profile field", { ...edit, value: { ...edit.value, order: 0 } }, /order/],
  ["unexpected change field", { ...edit, extra: true }, /extra/],
  [
    "deletion without a version",
    { op: "remove", target: profile, expected: "absent" },
    /UUID|version|absent/i,
  ],
  [
    "negative score",
    { ...edit, target: scoreRef(uuid(5), uuid(6)), value: { home: -1, away: 2 } },
    /home/,
  ],
] as const) {
  test(`rejects ${name}`, () => {
    assert.throws(() => prepareTransaction({ fence, guards: [], changes: [change] }), reason);
  });
}
test("a guard cannot also be a write target", () => {
  assert.throws(
    () =>
      prepareTransaction({
        fence,
        guards: [{ target: profile, expected: version }],
        changes: [edit],
      }),
    /Duplicate target/,
  );
});

const tournament = uuid(10);
const score = scoreRef(tournament, uuid(11));
const guards = tournamentScoreGuards(tournament, version);
const changes = [{ op: "put", target: score, expected: version, value: { home: 2, away: 1 } }];
for (const parent of ["play", "occupancy", "schedule"]) {
  test(`a score needs its own tournament's ${parent} guard`, () => {
    const wrongOwner = guards.map((g) =>
      g.target.kind === parent ? { ...g, target: { ...g.target, tournamentId: uuid(12) } } : g,
    );
    assert.throws(
      () => prepareTransaction({ fence, guards: wrongOwner, changes }),
      /Missing mandatory read/,
    );
    assert.doesNotThrow(() => prepareTransaction({ fence, guards, changes }));
  });
}

for (const kind of ["score", "play", "schedule", "occupancy"] as const) {
  test(`cannot delete a tournament ${kind} independently`, () => {
    const target = kind === "score" ? score : { kind, tournamentId: tournament };
    assert.throws(
      () =>
        prepareTransaction({
          fence,
          guards: [],
          changes: [{ op: "remove", target, expected: version }],
        }),
      /remove|removable/i,
    );
  });
}

const hole = Array<string>(1);
for (const [kind, value] of [
  ["membership", { participantIds: hole }],
  ["session", { absentIds: [], guestIds: hole }],
  ["draw", { status: "realized", winnerId: null, queue: hole, noRepeat: 0 }],
  ["schedule", { matchIds: hole }],
  ["occupancy", { slotIndices: Array<number>(2) }],
] as const) {
  test(`${kind} rejects missing array elements`, () => {
    assert.throws(() => parseRecordValue(kind, value, kind), ValidationError);
  });
}
test("recovery data rejects nested sparse arrays", () => {
  assert.throws(() => cloneJsonValue({ names: hole }, "draft"), ValidationError);
});
