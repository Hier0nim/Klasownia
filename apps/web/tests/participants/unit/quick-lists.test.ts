import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRemoveChange,
  initialTimerValue,
  refKey,
  timerRef,
} from "../../../src/classroom/records.ts";
import { validateClassroomDomain } from "../../../src/classroom/rules/transaction.ts";
import type { RecordChange, ToolOwner } from "../../../src/storage/types.ts";
import { groupInitChanges, quickRef, scopeValue, uuid } from "../../support/records.ts";

const expected = uuid(1);
const original = uuid(2);
const replacement = uuid(3);
const slot = quickRef("losik");
function link(groupId: string | null, tool: ToolOwner = "losik"): RecordChange {
  return { op: "put", target: quickRef(tool), expected, value: { groupId } };
}
const oldRows = groupInitChanges(original, uuid(4), "Ola", scopeValue("quick"));
const newRows = groupInitChanges(replacement, uuid(5), "Jan", scopeValue("quick"));

test("a quick slot must change and point to a complete new list owned by its tool", () => {
  const rows = new Map<string, unknown>(newRows.map(({ target }) => [refKey(target), undefined]));
  rows.set(refKey(slot), { groupId: null });
  rows.set(refKey(quickRef("sklady")), { groupId: null });
  const create = [...newRows, link(replacement)];
  validateClassroomDomain(create, rows);
  assert.throws(() => validateClassroomDomain([link(null)], rows), /must change/);
  assert.throws(() => validateClassroomDomain([link(replacement)], rows), /newly created/);
  assert.throws(() => validateClassroomDomain(newRows, rows), /quick slot/);
  assert.throws(
    () => validateClassroomDomain([...newRows, link(replacement, "sklady")], rows),
    /matching quick scope/,
  );
  assert.throws(
    () => validateClassroomDomain([...create, link(original, "sklady")], rows),
    /only one slot/,
  );
  assert.throws(
    () =>
      validateClassroomDomain(
        [...create, { op: "put", target: timerRef(), expected, value: initialTimerValue() }],
        rows,
      ),
    /unrelated/,
  );
});

test("replacing a quick list requires its own slot and every reviewed removal", () => {
  const rows = new Map<string, unknown>(newRows.map(({ target }) => [refKey(target), undefined]));
  rows.set(refKey(slot), { groupId: original });
  const remove: RecordChange[] = oldRows.map((change) => {
    assert.equal(change.op, "put");
    rows.set(refKey(change.target), change.value);
    if (!("groupId" in change.target)) throw new Error("Expected a group record");
    return buildRemoveChange(change.target, expected);
  });
  const replace = [...remove, ...newRows, link(replacement)];
  validateClassroomDomain(replace, rows);
  validateClassroomDomain([...remove, link(null)], rows);
  assert.throws(() => validateClassroomDomain(remove, rows), /quick slot transition/);
  assert.throws(
    () => validateClassroomDomain([...remove, link(null, "sklady")], rows),
    /quick slot transition/,
  );
  assert.throws(
    () => validateClassroomDomain([...remove, ...newRows, link(null)], rows),
    /delete only/,
  );
  for (const omitted of remove) {
    assert.throws(
      () =>
        validateClassroomDomain(
          replace.filter((change) => change !== omitted),
          rows,
        ),
      /deletion|orphan/i,
      omitted.target.kind,
    );
  }
});
