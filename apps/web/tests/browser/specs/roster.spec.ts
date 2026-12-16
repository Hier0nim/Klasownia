import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { lessonBackup, oneOffBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/journey-test.ts";

test("fresh lessons share pupil IDs but keep attendance separate", async ({
  workspace,
  losik,
  sklady,
}) => {
  await losik.open();
  const attendance = await losik.chooser.openAttendance();
  await attendance.markAbsent("Ala");
  await attendance.save();
  expect(await losik.draw()).not.toBe("Ala");
  await sklady.open();
  await sklady.draw();
  const teams = await sklady.expectDrawnTeams(4);
  expect(teams.flat()).toContain("Ala");

  await workspace.reload();
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  const [entry] = saved.classes;
  const pupil = entry.students.find(({ name }) => name === "Ala");
  expect(pupil?.id).toBeTruthy();
  const roster = { classId: entry.id, label: entry.name, students: entry.students, excluded: [] };
  expect(saved.sources.sklady).toEqual(roster);
  expect(saved.sources.losik).toEqual({ ...roster, excluded: [pupil!.id] });
});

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

for (const tool of ["losik", "sklady"] as const) {
  test(`${tool} keeps the current lesson and reconciles attendance after editing its list`, async ({
    workspace,
    losik,
    sklady,
  }) => {
    const data = oneOffBackup();
    const before: ReturnType<typeof createBackup> = JSON.parse(data);
    await workspace.open(data);
    const page = tool === "losik" ? losik : sklady;
    await page.open();
    const editor = await page.chooser.edit();
    await editor.correctPupil("Kaja", "Katarzyna");
    await editor.removePupil("Robert");
    await editor.draftRoster(["Ela"]);
    await editor.submitDraft();
    await editor.expectClosed();
    await page.chooser.expectEditFocused();
    await workspace.reload();
    const after: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
    const lesson = after.workspace.sources[tool];
    const added = lesson.students.find((person) => person.name === "Ela");
    expect(added?.id).toBeTruthy();
    expect(before.workspace.sources[tool].students.map((person) => person.id)).not.toContain(
      added?.id,
    );
    const expected = before.workspace;
    const roster = expected.sources[tool];
    roster.students = roster.students.filter((person) => person.id !== "r");
    const renamed = { id: "k", name: "Katarzyna" };
    const ela = { id: added!.id, name: "Ela" };
    roster.students = roster.students.map((person) => (person.id === "k" ? renamed : person));
    roster.students.push(ela);
    if (tool === "losik") {
      expected.picker.current = "";
      expected.picker.queue = ["k", "b", ela.id];
    } else {
      expected.groups.locked = ["k"];
      expected.groups.teams = [
        { name: "T1", members: [{ id: "b", name: "Ala" }, ela] },
        { name: "T2", members: [renamed, { id: "a", name: "Ala" }] },
      ];
    }
    expect(after.workspace).toEqual(expected);
    expect(after.ocenomat).toEqual(before.ocenomat);
  });
}

test("a competing save leaves an edited list in the dialog until reload discards it", async ({
  workspace,
  losik,
  otherClasses,
}) => {
  const data = oneOffBackup();
  const before: ReturnType<typeof createBackup> = JSON.parse(data);
  await workspace.open(data);
  await losik.open();
  const editor = await losik.chooser.edit();
  await editor.removePupil("Robert");
  await editor.draftRoster(["Ela"]);
  await otherClasses.open();
  await otherClasses.add("8A", ["Jan"]);
  await editor.submitDraft();
  await editor.expectSaveConflict();
  await workspace.expectNoReloadPrompt();
  await editor.cancelReload();
  await editor.expectPupilRemoved("Robert");
  await editor.expectRoster(["Ela"]);
  await editor.discardAndReload();
  await editor.expectClosed();
  await workspace.expectNoReloadPrompt();
  const after: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  expect(after.workspace.classes.map((entry) => entry.name)).toContain("8A");
  expect(after.workspace.sources).toEqual(before.workspace.sources);
  expect(after.workspace.picker).toEqual(before.workspace.picker);
  expect(after.workspace.activities).toEqual(before.workspace.activities);
});

test("starting a blank list keeps the previous lesson and gives namesakes fresh IDs", async ({
  workspace,
  sklady,
}) => {
  const data = oneOffBackup();
  const before: ReturnType<typeof createBackup> = JSON.parse(data);
  await workspace.open(data);
  await sklady.open();
  const editor = await sklady.chooser.startNew();
  await editor.expectBlankList();
  await editor.saveRosterByKeyboard(["Ala", "Ala"]);
  await editor.expectClosed();
  await sklady.chooser.expectSummaryFocused();
  await workspace.reload();
  const after: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  const previous = before.workspace.sources.sklady;
  const next = after.workspace.sources.sklady;
  expect(after.workspace.activities?.sklady?.saved).toEqual([
    {
      ...before.workspace.activities?.sklady?.active,
      roster: previous,
      data: before.workspace.groups,
    },
  ]);
  expect(next.label).not.toBe(previous.label);
  expect(next.students.map((person) => person.name)).toEqual(["Ala", "Ala"]);
  expect(new Set([...previous.students, ...next.students].map((person) => person.id)).size).toBe(8);
  expect(next.excluded).toEqual([]);
});

test("editing a linked class offers explicit refresh without replacing lesson snapshots", async ({
  workspace,
  sklady,
}) => {
  const data = lessonBackup();
  const before: ReturnType<typeof createBackup> = JSON.parse(data);
  await workspace.open(data);
  await sklady.open();
  const editor = await sklady.chooser.edit();
  await editor.expectName(before.workspace.classes[0].name);
  await editor.correctPupil("Ala", "Alicja");
  await editor.submitDraft();
  await editor.expectClosed();
  await sklady.chooser.expectEditFocused();
  await sklady.expectRefreshAvailable();
  await workspace.reload();
  await sklady.expectRefreshAvailable();
  const after: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  expect(after.workspace.sources).toEqual(before.workspace.sources);
  expect(after.workspace.classes[0].students).toEqual(
    before.workspace.classes[0].students.map((person) =>
      person.name === "Ala" ? { ...person, name: "Alicja" } : person,
    ),
  );
});

for (const tool of ["losik", "sklady"] as const) {
  test(`${tool} blocks ambiguous refresh and keeps the original lesson exportable`, async ({
    workspace,
    losik,
    sklady,
  }) => {
    const before: ReturnType<typeof createBackup> = JSON.parse(oneOffBackup());
    const lesson = before.workspace.sources[tool];
    const entry = before.workspace.classes[0];
    lesson.classId = entry.id;
    if (tool === "losik") lesson.students.push({ id: "g", name: "Jan", temporary: true });
    else entry.students.push({ ...entry.students[0], name: "Jan" });
    await workspace.open(JSON.stringify(before));
    const page = tool === "losik" ? losik : sklady;
    await page.open();
    const warning = await page.chooser.requestRefresh();
    await warning.expectEditingBlocked();
    await warning.escape();
    await warning.expectClosed();
    await page.chooser.expectRefreshFocused();
    await workspace.reload();
    const after: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
    expect(after.workspace).toEqual(before.workspace);
    expect(after.ocenomat).toEqual(before.ocenomat);
  });
}
