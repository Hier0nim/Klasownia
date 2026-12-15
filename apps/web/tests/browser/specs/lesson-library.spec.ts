import { expect, type Page } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { lessonBackup, oneOffBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/journey-test.ts";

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
  const original: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await losik.open();
  const library = await losik.openLibraryByKeyboard();
  await library.expectCurrent("Lista A");
  await library.openLesson("Lista A");
  await losik.expectLibraryTriggerFocused();
  const saved: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  expect(saved.workspace).toEqual(original.workspace);
});

test("a new Losik draw uses today's class and reopening the old draw restores its result", async ({
  workspace,
  losik,
  drawFollower,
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
  await drawFollower.losik.open();
  await drawFollower.losik.expectWinner(guest.name);
  const library = await losik.openLibraryByKeyboard();
  await library.create();
  await losik.expectPresentStudents([first.name, "Jan"]);
  await losik.expectNoWinner();
  await drawFollower.losik.expectNoWinner();
  await drawFollower.workspace.expectNoReloadPrompt();
  await workspace.reload();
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

test("Losik keeps the current draw when creation fails and saves only the retry", async ({
  page,
  workspace,
  losik,
}) => {
  await workspace.open(
    lessonBackup((state) => {
      state.classes[0].name = "8A";
      state.sources.losik.label = "7A";
      const winner = state.sources.losik.students[0];
      winner.name = "Kaja";
      state.picker.current = winner.id;
      state.picker.drawn = [winner.id];
    }),
  );
  await losik.open();
  const library = await losik.openLibraryByKeyboard();
  await abortNextSave(page);
  await library.requestCreation();
  await library.expectCreationFailed();
  await library.expectCurrent("7A");
  await losik.expectWinner("Kaja");
  await library.create();
  await workspace.reload();
  const history = await losik.openLibraryByKeyboard();
  await history.expectLessons(["8A", "7A"]);
  await history.expectCurrent("8A");
  await losik.expectNoWinner();
});

test("Składy copies a division intact but starts a new one-off lesson without attendance or teams", async ({
  workspace,
  sklady,
}) => {
  const backup = oneOffBackup();
  const { workspace: original }: ReturnType<typeof createBackup> = JSON.parse(backup);
  const teams = original.groups.teams.map((team) => team.members.map((member) => member.name));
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
  await workspace.reload();
  await sklady.expectPreviewTeamCount(original.groups.count);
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

/** Abort one IndexedDB write after the revision request succeeds but before commit. */
async function abortNextSave(page: Page) {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = put.call(this, value, key);
      if (this.name === "snapshots" && key === "revision") {
        IDBObjectStore.prototype.put = put;
        request.addEventListener("success", () => this.transaction.abort());
      }
      return request;
    };
  });
}
