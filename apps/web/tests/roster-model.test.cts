const test = require("node:test");
const assert = require("node:assert/strict");

test("refresh replaces a promoted guest by ID and keeps another guest with the same name", async () => {
  const { refreshedStudents } = await import("../src/features/classes/roster-model.ts");
  const saved = [{ id: "promoted", name: "Anna" }];
  const lesson = [
    { id: "removed", name: "Jan" },
    { id: "promoted", name: "Ania", temporary: true },
    { id: "guest", name: "Anna", temporary: true },
  ];
  const expected = [
    { id: "promoted", name: "Anna" },
    { id: "guest", name: "Anna", temporary: true },
  ];

  const refreshed = refreshedStudents(saved, lesson);
  assert.deepEqual(refreshed, expected);
  assert.deepEqual(refreshedStudents(saved, refreshed), expected);

  refreshed[0].name = "Ania";
  assert.deepEqual(saved, [{ id: "promoted", name: "Anna" }]);
});
