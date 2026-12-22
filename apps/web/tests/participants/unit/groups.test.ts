import assert from "node:assert/strict";
import test from "node:test";
import { parseProfileValue, parseScopeValue, refKey } from "../../../src/classroom/records.ts";
import { validateClassroomDomain } from "../../../src/classroom/rules/transaction.ts";
import type { RecordChange, RecordRef } from "../../../src/storage/types.ts";
import {
  divisionRef,
  drawRef,
  drawValue,
  groupInitChanges,
  lifecycleRef,
  membershipRef,
  orderRef,
  profileRef,
  profileValue,
  scopeRef,
  scopeValue,
  sessionRef,
  uuid,
} from "../../support/records.ts";

const group = uuid(1);
const member = uuid(2);
const guest = uuid(3);
const other = uuid(4);
const expected = uuid(5);
const initial = groupInitChanges(group, member, "Ola");
const pupil = profileRef(group, member);
const visitor = profileRef(group, guest);
const session = sessionRef(group);
const draw = drawRef(group);
const scope = scopeRef(group);
const lifecycle = lifecycleRef(group);

function roster() {
  const rows = new Map<string, unknown>();
  for (const change of initial) {
    assert.equal(change.op, "put");
    rows.set(refKey(change.target), change.value);
  }
  rows.set(refKey(session), { absentIds: [], guestIds: [guest] });
  rows.set(refKey(visitor), profileValue("Jan", true, 2));
  return rows;
}

test("a new group needs all core records and starts without a drawn winner", () => {
  const empty = new Map(initial.map(({ target }) => [refKey(target), undefined]));
  validateClassroomDomain(initial, empty);
  for (const kind of ["name", "membership", "order", "session", "draw", "division"]) {
    assert.throws(
      () =>
        validateClassroomDomain(
          initial.filter((c) => c.target.kind !== kind),
          empty,
        ),
      new RegExp(kind),
    );
  }
  assert.throws(
    () =>
      validateClassroomDomain(
        [
          ...initial.filter((c) => c.target.kind !== "draw"),
          { op: "put", target: draw, expected: "absent", value: drawValue(member) },
        ],
        empty,
      ),
    /empty draw slot/,
  );
});

test("a draw slot cannot be added late or removed independently", () => {
  const rows = roster();
  assert.throws(
    () => validateClassroomDomain([{ op: "remove", target: draw, expected }], rows),
    /complete group deletion/,
  );
  rows.set(refKey(draw), undefined);
  assert.throws(
    () =>
      validateClassroomDomain(
        [{ op: "put", target: draw, expected: "absent", value: { status: "empty" } }],
        rows,
      ),
    /Late draw initialization/,
  );
});

test("archived groups allow restoration but reject classroom edits", () => {
  const rows = roster().set(refKey(lifecycle), { state: "archived" });
  const edits: RecordChange[] = [
    { op: "put", target: pupil, expected, value: profileValue("Ala") },
    { op: "put", target: session, expected, value: { guestIds: [guest], absentIds: [member] } },
    { op: "put", target: draw, expected, value: { status: "empty" } },
    { op: "put", target: scope, expected, value: scopeValue("class") },
  ];
  for (const edit of edits) {
    assert.throws(
      () => validateClassroomDomain([edit], rows),
      /active group lifecycle/,
      edit.target.kind,
    );
  }
  validateClassroomDomain(
    [{ op: "put", target: lifecycle, expected, value: { state: "active" } }],
    rows,
  );
});

test("a list keeps its owner and a promoted class cannot be demoted", () => {
  const rows = roster();
  function changeOwner(value: ReturnType<typeof scopeValue>) {
    validateClassroomDomain([{ op: "put", target: scope, expected, value }], rows);
  }
  assert.throws(() => changeOwner(scopeValue("named", "sklady")), /list owner/);
  assert.throws(() => changeOwner(scopeValue("quick")), /quick/);
  changeOwner(scopeValue("class"));
  rows.set(refKey(scope), scopeValue("class"));
  assert.throws(() => changeOwner(scopeValue("named")), /cannot be demoted/);
});

test("promotion rejects unrelated attendance, guest and draw edits", () => {
  const rows = roster();
  const promotion: RecordChange = {
    op: "put",
    target: scope,
    expected,
    value: scopeValue("class"),
  };
  const unrelated: RecordChange[] = [
    { op: "put", target: session, expected, value: { absentIds: [member], guestIds: [guest] } },
    { op: "put", target: visitor, expected, value: profileValue("Janek", true, 2) },
    { op: "put", target: draw, expected, value: drawValue(member) },
  ];
  for (const edit of unrelated) {
    assert.throws(() => validateClassroomDomain([promotion, edit], rows), /cannot be combined/);
  }
});

test("only tool lists have an owner", () => {
  assert.throws(
    () => parseScopeValue(scopeValue("named", "unknown"), "scope"),
    /tool owner|must be one of/i,
  );
  for (const value of [scopeValue("quick", null), scopeValue("class", "losik")]) {
    const changes = groupInitChanges(group, member, "Ola", value);
    assert.throws(
      () =>
        validateClassroomDomain(
          changes,
          new Map(changes.map((c) => [refKey(c.target), undefined])),
        ),
      /tool owner/,
    );
  }
});

test("a profile label is a positive, immutable integer", () => {
  for (const label of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "1"]) {
    assert.throws(
      () => parseProfileValue({ ...profileValue("Ola"), label }, "profile"),
      /positive integer/,
    );
  }
  assert.throws(
    () =>
      validateClassroomDomain(
        [{ op: "put", target: pupil, expected, value: profileValue("Ola", false, 3) }],
        roster(),
      ),
    /immutable/,
  );
});

test("two new profiles in one batch cannot share a label", () => {
  const rows = roster();
  const additions = [other, uuid(6)];
  const participantIds = [member, ...additions];
  const changes: RecordChange[] = [
    { op: "put", target: membershipRef(group), expected, value: { participantIds } },
    { op: "put", target: orderRef(group), expected, value: { participantIds } },
  ];
  for (const id of additions) {
    const target = profileRef(group, id);
    rows.set(refKey(target), undefined);
    changes.push({ op: "put", target, expected: "absent", value: profileValue("Ala", false, 3) });
  }
  assert.throws(() => validateClassroomDomain(changes, rows), /unique within the group/);
});

test("roster order must contain exactly the final members", () => {
  const membership: RecordChange = {
    op: "put",
    target: membershipRef(group),
    expected,
    value: { participantIds: [member, other] },
  };
  const order: RecordChange = {
    op: "put",
    target: orderRef(group),
    expected,
    value: { participantIds: [other, member] },
  };
  const rows = roster().set(refKey(profileRef(group, other)), undefined);
  assert.throws(() => validateClassroomDomain([order], rows), /exactly the membership IDs/);
  assert.throws(() => validateClassroomDomain([membership], rows), /exact roster order/);
  assert.throws(
    () => validateClassroomDomain([membership, order], rows),
    /explicit profile change/,
  );
});

test("attendance and profiles must agree on who is a guest", () => {
  const rows = roster();
  const update = (guestIds: string[], absentIds: string[] = []) =>
    validateClassroomDomain(
      [{ op: "put", target: session, expected, value: { guestIds, absentIds } }],
      rows,
    );
  assert.throws(() => update([guest], [other]), /outside the final membership/);
  assert.throws(() => update([guest, other]), /Added guest|guest profile/);
  assert.throws(() => update([]), /Removed guest|profile change/);
  assert.throws(
    () =>
      validateClassroomDomain(
        [{ op: "put", target: pupil, expected, value: profileValue("Ola", true) }],
        rows,
      ),
    /guestIds/,
  );
  assert.throws(
    () =>
      validateClassroomDomain(
        [{ op: "put", target: visitor, expected, value: profileValue("Jan", false, 2) }],
        rows,
      ),
    /final membership/,
  );
  for (const target of [visitor, pupil]) {
    assert.throws(
      () => validateClassroomDomain([{ op: "remove", target, expected }], rows),
      /Deleted profile/,
    );
  }
});

test("guest edits require a session read, and removals also require reviewed results", () => {
  function without(ref: RecordRef) {
    const rows = roster();
    rows.delete(refKey(ref));
    return rows;
  }
  assert.throws(
    () =>
      validateClassroomDomain(
        [{ op: "put", target: visitor, expected, value: profileValue("Janek", true, 2) }],
        without(session),
      ),
    /guest profile edit/,
  );
  const remove: RecordChange[] = [
    { op: "put", target: session, expected, value: { guestIds: [], absentIds: [] } },
    { op: "remove", target: visitor, expected },
  ];
  validateClassroomDomain(remove, roster());
  for (const ref of [draw, divisionRef(group)]) {
    assert.throws(() => validateClassroomDomain(remove, without(ref)), new RegExp(ref.kind));
  }
});

test("only eligible people can enter a new draw, but absence preserves an earlier result", () => {
  const rows = roster().set(refKey(session), { absentIds: [member], guestIds: [guest] });
  const select = (winner: string, queue: string[] = []) =>
    validateClassroomDomain(
      [{ op: "put", target: draw, expected, value: drawValue(winner, queue) }],
      rows,
    );
  assert.throws(() => select(member), /not eligible/);
  assert.throws(() => select(guest, [member]), /not eligible/);
  rows.set(refKey(draw), drawValue(member));
  select(member);
  for (const kind of ["named", "quick"] as const) {
    rows.set(refKey(scope), scopeValue(kind, "sklady"));
    assert.throws(() => select(guest), /class or Losik list/);
  }
});

test("a removed winner needs an accurate capture; live and unrelated people cannot be captured", () => {
  const rows = roster().set(refKey(draw), drawValue(guest));
  const remove: RecordChange[] = [
    { op: "put", target: session, expected, value: { guestIds: [], absentIds: [] } },
    { op: "remove", target: visitor, expected },
  ];
  const capture = { participantId: guest, displayName: "Jan", label: 2 };
  const save = (person: typeof capture, changes: RecordChange[] = []) =>
    validateClassroomDomain(
      [...changes, { op: "put", target: draw, expected, value: drawValue(guest, [], 0, [person]) }],
      rows,
    );
  assert.throws(() => validateClassroomDomain(remove, rows), /captured display info/);
  assert.throws(() => save({ ...capture, displayName: "Ola" }, remove), /match/);
  assert.throws(() => save(capture), /removed participant/);
  assert.throws(() => save({ ...capture, participantId: other }), /referenced by the draw/);
  save(capture, remove);
});
