import assert from "node:assert/strict";
import test from "node:test";
import { displayName, displayNames } from "../../../src/features/participants/names.ts";

test("unique names stay raw even when they have stored labels", () => {
  const people = [
    { id: "a", name: "Ola", label: 3 },
    { id: "b", name: "Jan" },
  ];
  const names = displayNames(people);
  assert.equal(names.get("a"), "Ola");
  assert.equal(names.get("b"), "Jan");
});

test("duplicate names use their immutable labels and leave unique names unchanged", () => {
  const people = [
    { id: "a", name: "Ala", label: 2 },
    { id: "b", name: "Ala", label: 5 },
    { id: "c", name: "Ola", label: 1 },
  ];
  const names = displayNames(people);
  assert.equal(names.get("a"), "Ala 2");
  assert.equal(names.get("b"), "Ala 5");
  assert.equal(names.get("c"), "Ola");
  assert.equal(people[0]!.name, "Ala");
});

test("duplicate detection normalizes case but keeps the raw spelling in the label", () => {
  const names = displayNames([
    { id: "a", name: "Ala", label: 1 },
    { id: "b", name: "ALA", label: 2 },
  ]);
  assert.equal(names.get("a"), "Ala 1");
  assert.equal(names.get("b"), "ALA 2");
});

test("missing labels continue from the highest stored label without reusing ordinals", () => {
  const names = displayNames([
    { id: "a", name: "Ola", label: 4 },
    { id: "b", name: "Ola" },
    { id: "c", name: "Ala" },
    { id: "d", name: "Ala", label: 1 },
  ]);
  assert.equal(names.get("a"), "Ola 4");
  assert.equal(names.get("b"), "Ola 5");
  assert.equal(names.get("c"), "Ala 6");
  assert.equal(names.get("d"), "Ala 1");
});

test("a legacy list without labels uses roster order for short duplicate numbers", () => {
  const names = displayNames([
    { id: "a", name: "Ala" },
    { id: "b", name: "Ala" },
    { id: "c", name: "Ola" },
    { id: "d", name: "Ala" },
  ]);
  assert.equal(names.get("a"), "Ala 1");
  assert.equal(names.get("b"), "Ala 2");
  assert.equal(names.get("c"), "Ola");
  assert.equal(names.get("d"), "Ala 4");
});

test("overlapping roster snapshots count each participant once and merge labels", () => {
  const names = displayNames([
    { id: "a", name: "Ala" },
    { id: "b", name: "Ala" },
    { id: "a", name: "Ala", label: 7 },
  ]);
  assert.equal(names.get("a"), "Ala 7");
  assert.equal(names.get("b"), "Ala 8");
});

test("blank names are not treated as duplicates", () => {
  const names = displayNames([
    { id: "a", name: "", label: 1 },
    { id: "b", name: " ", label: 2 },
  ]);
  assert.equal(names.get("a"), "");
  assert.equal(names.get("b"), " ");
});

test("resolving a person missing from the map keeps the raw name", () => {
  const names = displayNames([{ id: "a", name: "Ala", label: 1 }]);
  assert.equal(displayName({ id: "missing", name: "Ola" }, names), "Ola");
  assert.equal(displayName({ id: "a", name: "Ala" }, names), "Ala");
});
