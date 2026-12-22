const test: typeof import("node:test").test = require("node:test");
const assert: typeof import("node:assert/strict") = require("node:assert/strict");

function savedClass(name: string, archived = false, pupils: string[] = []) {
  const students = pupils.map((name, index) => ({ id: String(index), name }));
  return { id: name, name, archived, students };
}

test("four classes ignore a stale query and keep their saved order intact", async () => {
  const { selectClasses } = await import("../../../src/features/classes/directory.ts");
  const ten = savedClass("10B");
  const two = savedClass("2A");
  const yellow = savedClass("Żółta", true);
  const foals = savedClass("Źrebaki", true);
  const classes = Object.freeze([ten, yellow, two, foals]);

  assert.deepEqual(selectClasses(classes, "10B"), {
    active: [two, ten],
    archived: [foals, yellow],
    searchable: false,
  });
});

test("a fifth archived class enables substring search across class and pupil names", async () => {
  const { selectClasses } = await import("../../../src/features/classes/directory.ts");
  const active = savedClass("Klasa Żółta   Łąka");
  const archived = savedClass("2A", true, ["Jan", "Ewa Z\u0307ółta Łącka"]);
  const classes = [active, savedClass("3B"), archived, savedClass("4C"), savedClass("5D")];

  assert.deepEqual(selectClasses(classes, "  ŻÓŁTA\t ŁĄ  "), {
    active: [active],
    archived: [archived],
    searchable: true,
  });
});

test("a query without accents leaves search visible when no class matches", async () => {
  const { selectClasses } = await import("../../../src/features/classes/directory.ts");
  const classes = ["Żaneta", "2B", "3C", "4D", "5E"].map((name) => savedClass(name));

  assert.deepEqual(selectClasses(classes, "zaneta"), {
    active: [],
    archived: [],
    searchable: true,
  });
});
