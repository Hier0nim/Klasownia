import test from "node:test";
import assert from "node:assert/strict";
import {
  contentSignature,
  makeRound,
  normalizeURL,
  validateState,
  validURL,
} from "../../../src/features/ocenomat/model.ts";

const library = {
  activeId: "m",
  machines: [
    {
      id: "m",
      name: "Klasa 3",
      color: 2,
      demo: false,
      tasks: [
        { id: "a", title: "Ułamki", url: "https://example.org/a" },
        { id: "b", title: "Geometria", url: "https://example.org/b" },
      ],
      round: {
        number: 7,
        boxes: [
          { id: "a", taskId: "a", opened: true },
          { id: "b", taskId: "b", opened: false },
        ],
      },
    },
  ],
};

test("saved sets retain their round and an empty library stays empty", () => {
  assert.deepEqual(validateState(library), library);
  assert.deepEqual(validateState({ activeId: null, machines: [] }).machines, []);
});

test("task links reject executable schemes and credentials and accept Polish text", () => {
  for (const url of [
    "javascript:alert(1)",
    "data:text/html,hello",
    "https://user:secret@example.org",
  ]) {
    assert.equal(validURL(url), false);
  }
  const url = "https://example.org/?zadanie=żółć";
  assert.equal(validURL(url), true);
  assert.equal(normalizeURL("forms.office.com/test"), "https://forms.office.com/test");
});

test("every round assigns each task exactly once, with no previously opened doors", () => {
  const [machine] = library.machines;
  const round = makeRound(machine, 8);
  assert.deepEqual(round.boxes.map((box) => box.taskId).sort(), ["a", "b"]);
  assert.equal(round.number, 8);
  assert.ok(round.boxes.every((box) => !box.opened));
  assert.equal(new Set(round.boxes.map((box) => box.id)).size, 2);
});

test("invalid duplicate sets or repeated task assignments are rejected", () => {
  const [machine] = structuredClone(library.machines);
  assert.throws(() => validateState({ machines: [machine, machine] }));
  machine.round.boxes[1].taskId = "a";
  assert.throws(() => validateState({ machines: [machine] }));
});

test("renaming a task does not invalidate its active round content signature", () => {
  const task = { id: "a", url: "https://example.org/1", title: "Old" };
  assert.equal(contentSignature([task]), contentSignature([{ ...task, title: "New" }]));
  assert.notEqual(
    contentSignature([task]),
    contentSignature([{ ...task, url: "https://example.org/2" }]),
  );
});
