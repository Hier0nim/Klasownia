import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { lessonBackup, oneOffBackup } from "../../support/browser/backup-data.ts";
import { test } from "../../support/browser/journey-test.ts";
import { nativeRecords } from "../../support/browser/native-backup.ts";

test("Losik and Składy share pupil IDs and attendance across reload", async ({
  workspace,
  losik,
  sklady,
}) => {
  await losik.open();
  const attendance = await losik.chooser.openAttendance();
  await attendance.markAbsent("Ala");
  await attendance.save();
  expect(await losik.draw()).not.toBe("Ala");
  await workspace.reload();
  await sklady.open();
  await sklady.draw();
  const teams = await sklady.expectDrawnTeams(4);
  expect(teams.flat()).not.toContain("Ala");

  const records = nativeRecords(await workspace.downloadBackup());
  const pupil = records("profile").find((row) => row.value.displayName === "Ala")!;
  expect(records("session")).toHaveLength(1);
  expect(records("session")[0].value.absentIds).toEqual([pupil.target.participantId]);
  for (const kind of ["draw", "division"] as const) {
    expect(records(kind)[0].target.groupId).toBe(pupil.target.groupId);
    expect(records(kind)[0].value.status).toBe("realized");
  }
  const returning = await sklady.chooser.openAttendance();
  await returning.search("Ala");
  await returning.toggleMatches();
  await returning.save();
  await workspace.reload();
  await sklady.expectRefreshedStudents(["Ala"]);
});

test("a permanent addition leaves drawn teams unchanged across reload until refresh", async ({
  sklady,
  classes,
  workspace,
}) => {
  await sklady.open();
  await sklady.draw();
  const before = await sklady.expectDrawnTeams(4);
  await classes.open();
  const editor = await classes.editByKeyboard("7B · przykład");
  await editor.draftRoster(["Renata"]);
  await editor.submitDraft();
  await editor.expectClosed();
  await sklady.open();
  await sklady.expectTeamsUnchanged(before);
  await workspace.reload();
  await sklady.expectSavedDraw(before);
  await sklady.expectRefreshAvailable();
  await sklady.refreshRoster();
  await sklady.expectRefreshedStudents(["Renata"]);
  await workspace.downloadBackup();
  await workspace.reload();
  await sklady.expectRefreshedStudents(["Renata"]);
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

  const records = nativeRecords(await workspace.downloadBackup());
  const group = records("name").find((row) => row.value.name === "Klasa 8A")!.target.groupId;
  const division = records("division").find((row) => row.target.groupId === group)!.value;
  if (division.status !== "realized") throw new Error("Missing division");
  const names = new Map(
    records("profile").map((row) => [row.target.participantId, row.value.displayName]),
  );
  const ids = records("order").find((row) => row.target.groupId === group)!.value.participantIds;
  expect(ids.map((id) => names.get(id))).toEqual(["Alicja", "Bartek", "Daniel"]);
  expect(division.teams.flatMap((team) => team.participantIds).sort()).toEqual([...ids].sort());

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
    const after: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
    expect(after.workspace).toEqual(before.workspace);
    expect(after.ocenomat).toEqual(before.ocenomat);
  });
}
