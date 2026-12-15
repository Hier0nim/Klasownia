import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { test } from "../fixtures/journey-test.ts";

test("a stale roster form keeps its text until the teacher chooses to reload", async ({
  sklady,
  otherClasses,
}) => {
  await sklady.open();
  const roster = await sklady.draftRoster(["Ala", "Bartek"]);
  await otherClasses.open();
  await otherClasses.add("Nowszy zapis", ["Ala", "Bartek"]);
  await roster.submitDraft();
  await roster.expectSaveConflict();
  await roster.expectRoster(["Ala", "Bartek"]);
  await roster.cancelReload();
  await roster.expectRoster(["Ala", "Bartek"]);
  await roster.discardAndReload();
  await roster.expectClosed();
  await sklady.expectClassAvailable("Nowszy zapis");
});

test("saving a reusable class keeps the drawn lesson intact until roster refresh", async ({
  workspace,
  sklady,
}) => {
  await sklady.open();
  await sklady.drawFromRoster(["Ala", "Bartek", "Celina"]);
  const before = await sklady.expectDrawnTeams(3);
  await sklady.saveAsClass("Klasa 8A", { Ala: "Alicja", Celina: "Daniel" });
  await sklady.expectRefreshAvailable();
  await sklady.expectTeamsUnchanged(before);

  const backup: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  const lesson = backup.workspace.sources.sklady;
  const saved = backup.workspace.classes.find((entry) => entry.name === "Klasa 8A");
  expect(saved?.id).toBeTruthy();
  expect(lesson?.classId).toBe(saved?.id);
  expect(lesson?.students.map((student) => student.name)).toEqual(["Ala", "Bartek", "Celina"]);
  expect(saved?.students.map((student) => student.name)).toEqual(["Alicja", "Bartek", "Daniel"]);
  expect(saved?.students.map((student) => student.id)).toEqual(
    lesson?.students.map((student) => student.id),
  );

  await sklady.refreshRoster();
  await sklady.expectRefreshedStudents(["Alicja", "Daniel"]);
});
