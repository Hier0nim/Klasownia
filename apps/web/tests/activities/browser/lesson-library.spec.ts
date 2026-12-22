import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { GramyPage } from "../../gramy/browser/gramy-page.ts";
import { lessonBackup, oneOffBackup } from "../../support/browser/backup-data.ts";
import { freshSavedRecords } from "../../support/browser/native-backup.ts";
import { failNextWriteTo } from "../../support/browser/write-failure.ts";
import { test } from "../../support/browser/journey-test.ts";

async function openNamedGame(gramy: GramyPage, name: string) {
  await gramy.open();
  await gramy.typeDraftName(name);
  await gramy.quickMatch("keyboard");
  await gramy.expectDraftName(name);
  await gramy.startGame();
}

test("a stale Gramy rename cannot overwrite a newer lesson name", async ({
  context,
  gramy,
  page,
}) => {
  await openNamedGame(gramy, "Turniej");
  const library = await gramy.openLibrary();
  await library.draftRename("Turniej", "Rename A");
  const secondPage = await context.newPage();
  try {
    const other = new GramyPage(secondPage);
    await other.open();
    const otherLibrary = await other.openLibrary();
    await otherLibrary.draftRename("Turniej", "Rename B");
    await otherLibrary.submitRename();
    await otherLibrary.expectLessons(["Rename B"]);
    await page.bringToFront();
    await library.submitRename();
    await library.expectFormError();
    await library.expectRenameDraft("Rename A");
  } finally {
    await secondPage.close();
  }
  const after = await freshSavedRecords(page);
  expect(after("game")[0]!.value.header.name).toBe("Rename B");
});

test("an old deletion prompt cannot remove a revised and rearchived game", async ({
  gramy,
  page,
  context,
}) => {
  await openNamedGame(gramy, "Turniej");
  const library = await gramy.openLibrary();
  await library.archive("Turniej");
  await library.expectLessons([]);
  await library.requestArchivedDeletion("Turniej");
  await library.expectCancelFocused();
  const tab = await context.newPage();
  try {
    const other = new GramyPage(tab);
    await other.open();
    const games = await other.openLibrary();
    await games.restoreArchived("Turniej");
    await games.draftRename("Turniej", "Finał");
    await games.submitRename();
    await games.expectLessons(["Finał"]);
    await games.archive("Finał");
    await games.expectLessons([]);
    await games.requestArchivedDeletion("Finał");
    const saved = await freshSavedRecords(page);
    expect(saved("game").some(({ value }) => value.archived && value.header.name === "Finał")).toBe(
      true,
    );
    await library.tabToConfirm();
    await library.expectConfirmFocused();
    await library.confirmDeletion();
    await library.expectLessons(["Finał"]);
    expect((await freshSavedRecords(page))("game")).toEqual(saved("game"));
  } finally {
    await tab.close();
  }
});

test("a failed Gramy rename keeps the editor and retries in the same dialog", async ({
  gramy,
  page,
}) => {
  await openNamedGame(gramy, "Turniej");
  const library = await gramy.openLibrary();
  await library.draftRename("Turniej", "Rename C");
  await failNextWriteTo(page, "games");
  await library.submitRename();
  await library.expectFormError();
  await library.expectRenameDraft("Rename C");
  const failed = await freshSavedRecords(page);
  expect(failed("game")[0]!.value.header.name).toBe("Turniej");
  await library.submitRename();
  await library.expectLessons(["Rename C"]);
  const after = await freshSavedRecords(page);
  expect(after("game")[0]!.value.header.name).toBe("Rename C");
});

test("a failed archive leaves the current tournament available for retry", async ({
  gramy,
  page,
}) => {
  await openNamedGame(gramy, "Turniej");
  const library = await gramy.openLibrary();
  await failNextWriteTo(page, "games");
  await library.archive("Turniej");
  await library.expectLessonFocused("Turniej");
  await library.expectCurrent("Turniej");
  await library.archive("Turniej");
  await library.expectLessons([]);
  await library.requestArchivedDeletion("Turniej");
  await library.expectCancelFocused();
});

test("the lesson library retains keyboard focus after rename, archive and deletion", async ({
  workspace,
  sklady,
}) => {
  await workspace.open(
    lessonBackup((state) => {
      state.activities = {
        sklady: {
          active: { id: "first", name: "Pierwszy" },
          saved: [
            { id: "second", name: "Drugi", data: state.groups },
            { id: "third", name: "Trzeci", data: state.groups },
            { id: "fourth", name: "Nowy", data: state.groups },
          ],
        },
      };
    }),
  );
  await sklady.open();
  const filtered = await sklady.openLibraryByKeyboard();
  await filtered.filterUnassigned();
  await filtered.search("Nowy");
  await filtered.expectLessons(["Nowy"]);
  await filtered.close();

  const library = await sklady.openLibraryByKeyboard();
  await library.search("i");
  await library.expectLessons(["Pierwszy", "Drugi", "Trzeci"]);
  await library.expectCurrent("Pierwszy");
  await library.openOptions("Drugi");
  await library.expectRenameFocused("Drugi");
  await library.dismissOptions("Drugi");
  await library.openOptions("Drugi");
  await library.expectRenameFocused("Drugi");
  await library.startFocusedRename();
  await library.expectNameFocused();
  await library.expectListControlsDisabled();
  await library.keepRenameAfterClose("Niezapisana nazwa");
  await library.cancelRename();
  await library.expectOptionsFocused("Drugi");

  await library.archive("Drugi");
  await library.expectLessonFocused("Trzeci");
  await library.archive("Trzeci");
  await library.expectLessonFocused("Pierwszy");

  await library.requestArchivedDeletion("Drugi");
  await library.expectCancelFocused();
  await library.tabToConfirm();
  await library.expectConfirmFocused();
  await library.confirmDeletion();
  await library.expectLessonFocused("Trzeci");
  await library.deleteFocusedLesson();
  await library.expectEmptyArchiveFocused();
  await library.showCurrent();
  await library.expectLessons(["Pierwszy"]);
  await library.search("");
  await library.expectLessons(["Pierwszy", "Nowy"]);
});

test("opening the current lesson returns focus and leaves the exported workspace unchanged", async ({
  workspace,
  losik,
}) => {
  const backup = lessonBackup((state) => {
    state.sources.losik.label = "Lista A";
  });
  await workspace.open(backup);
  await losik.open();
  const before: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  const library = await losik.openLibraryByKeyboard();
  await library.expectCurrent("Lista A");
  await library.openLesson("Lista A");
  await losik.expectLibraryTriggerFocused();
  const after: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  expect(after.workspace).toEqual(before.workspace);
  expect(after.ocenomat).toEqual(before.ocenomat);
});

test("a new Losik draw uses today's class and reopening the old draw restores its result", async ({
  workspace,
  losik,
}) => {
  const first = { id: "a", name: "Ada" };
  const guest = { id: "g", name: "Iga", temporary: true };
  const entry = { id: "*", name: "8A", students: [first, { id: "b", name: "Jan" }] };
  const backup = lessonBackup((state) => {
    state.classes = [entry];
    state.sources.losik = {
      classId: entry.id,
      label: "7A",
      students: [first, guest],
      excluded: [first.id],
    };
    state.picker.current = guest.id;
    state.picker.drawn = [guest.id];
  });
  await workspace.open(backup);
  await losik.open();
  await losik.expectWinner(guest.name);
  const library = await losik.openLibraryByKeyboard();
  await library.create();
  await losik.expectPresentStudents([first.name, "Jan"]);
  await losik.expectNoWinner();
  const history = await losik.openLibraryByKeyboard();
  await history.expectCurrent(entry.name);
  await history.openLesson("7A");
  await losik.expectWinner(guest.name);
  const original: ReturnType<typeof createBackup> = JSON.parse(backup);
  const saved: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  expect(saved.workspace.sources.losik).toEqual(original.workspace.sources.losik);
  expect(saved.workspace.picker).toEqual(original.workspace.picker);
  const next = saved.workspace.activities?.losik?.saved[0];
  expect(next?.roster).toEqual({
    classId: entry.id,
    label: entry.name,
    students: entry.students,
    excluded: [],
  });
  expect(next?.data).toEqual({ mode: "single", current: "", drawn: [], queue: [], served: [] });
});

test("Składy copies a division intact but starts a new one-off lesson without attendance or teams", async ({
  workspace,
  sklady,
}) => {
  const backup = oneOffBackup();
  const { workspace: original }: ReturnType<typeof createBackup> = JSON.parse(backup);
  const teams = [
    ["Ala 2", "Robert"],
    ["Kaja", "Ala 1"],
  ];
  await workspace.open(backup);
  await sklady.open();
  const library = await sklady.openLibraryByKeyboard();
  await library.copyDivision();
  await sklady.expectSavedDraw(teams);
  const copy = await sklady.openLibraryByKeyboard();
  await copy.filterUnassigned();
  await copy.create();
  await sklady.expectPreviewTeamCount(original.groups.count);
  await sklady.expectNoDraw();
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  const roster = original.sources.sklady;
  expect(saved.sources.sklady).toEqual({
    ...roster,
    students: roster.students.filter((student) => !student.temporary),
    excluded: [],
  });
  expect(saved.groups).toEqual({ ...original.groups, teams: [], locked: [] });
  const history = saved.activities?.sklady?.saved;
  expect(history).toHaveLength(2);
  for (const lesson of history ?? []) {
    expect(lesson.roster).toEqual(roster);
    expect(lesson.data).toEqual(original.groups);
  }
  const previous = await sklady.openLibraryByKeyboard();
  await previous.openLesson("Próba 2");
  await sklady.expectSavedDraw(teams);
});
