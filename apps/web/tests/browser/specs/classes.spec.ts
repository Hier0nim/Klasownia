import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { classBackup, lessonBackup, scoredGameBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/journey-test.ts";

test("manages a class by keyboard and keeps its lesson after deletion", async ({
  classes,
  losik,
}) => {
  await classes.open();
  await classes.add("8A", ["Ala", "Bartek"]);
  await classes.expectAddFocused();
  await classes.expectSaveFeedback();
  const editor = await classes.editByKeyboard("8A");
  await editor.expectNameFocused();
  await editor.correctPupil("Ala", "Ada");
  await editor.saveChangesByKeyboard("8B");
  await classes.expectOptionsFocused("8B");

  await classes.launchLosikByKeyboard("8B");
  await losik.expectPresentStudents(["Ada", "Bartek"]);
  await classes.open();
  await classes.launchLosikByKeyboard("8B");
  await losik.expectLessonLibrary();
  await losik.dismissLibraryByEscape();

  await classes.open();
  await classes.archiveByKeyboard("8B");
  await classes.expectArchiveToast();
  await classes.expectAddFocused();
  await classes.inspectArchiveByKeyboard("8B");
  await classes.expectArchivedRoster(["Ada", "Bartek"]);
  await classes.dismissDetailsByEscape();
  await classes.expectDetailsFocused("8B");
  await classes.restoreByKeyboard("8B");
  await classes.expectAddFocused();

  await classes.deleteByKeyboard("8B");
  await classes.expectDeleted("8B");
  await losik.open();
  await losik.expectPresentStudents(["Ada", "Bartek"]);
});

for (const name of ["", "Quiz"]) {
  const scenario = name ? "preserves a named draft" : "clears a blank draft's old queue";
  test(`Losik ${scenario} when a class has only archived draws`, async ({
    workspace,
    classes,
    losik,
  }) => {
    const active = { id: "open", name };
    const backup = lessonBackup((state) => {
      const roster = state.sources.losik;
      const [first, second] = roster.students;
      state.activities = {
        losik: {
          active,
          saved: [{ id: "past", name: "Runda", roster, archived: true, data: state.picker }],
        },
      };
      state.sources = name
        ? {}
        : { losik: { classId: roster.classId, label: "", students: [], excluded: [] } };
      state.picker = {
        mode: "queue",
        queue: [first.id],
        served: [second.id],
        drawn: [second.id],
        current: second.id,
      };
    });
    const original: ReturnType<typeof createBackup> = JSON.parse(backup);
    const [entry] = original.workspace.classes;
    await workspace.open(backup);
    await classes.open();
    await classes.launchLosikByKeyboard(entry.name);
    await losik.expectQueueMode();
    await workspace.reload();
    await losik.expectQueueMode();
    const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
      await workspace.downloadBackup(),
    );
    expect(saved.sources.losik).toEqual({
      classId: entry.id,
      label: entry.name,
      students: entry.students,
      excluded: [],
    });
    expect(saved.picker).toEqual({ mode: "queue", queue: [], served: [], drawn: [], current: "" });
    const history = original.workspace.activities?.losik?.saved ?? [];
    if (name) history.unshift({ ...active, data: original.workspace.picker });
    else expect(saved.activities?.losik?.active).toEqual(active);
    expect(saved.activities?.losik?.saved).toEqual(history);
  });
}

for (const stage of ["finished", "live"] as const) {
  const scenario =
    stage === "live" ? "pauses another class's live game" : "keeps the class's finished game";
  test(`launching Gramy ${scenario} and starts with the latest roster`, async ({
    workspace,
    classes,
    gramy,
  }) => {
    const live = stage === "live";
    const active = { id: "cup", name: "Puchar" };
    const backup = scoredGameBackup(stage, active);
    const original: ReturnType<typeof createBackup> = JSON.parse(backup);
    const [entry] = original.workspace.classes;
    await workspace.open(backup);
    await classes.open();
    await classes.launchGramyByKeyboard(entry.name);
    await gramy.expectSetupVisible();
    await workspace.reload();
    await gramy.expectSetupVisible();

    const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
      await workspace.downloadBackup(),
    );
    expect(saved.sources.gramy).toEqual({
      classId: entry.id,
      label: entry.name,
      students: entry.students,
      excluded: [],
    });
    const { courtChoices = {}, ...setup } = saved.game;
    expect(courtChoices).toEqual({});
    expect(setup).toEqual({
      stage: "setup",
      courts: 1,
      duration: 30,
      minutes: 4,
      change: 1,
      score: true,
      teams: [],
      matches: [],
    });
    expect(saved.activities?.gramy?.active.id).not.toBe(active.id);
    const history = saved.activities?.gramy?.saved;
    const data = original.workspace.game;
    if (live) {
      const [match] = data.matches;
      data.stage = "paused";
      match.resumeOnSession = true;
      match.clock.ends = 0;
      const left = history
        ?.find((game) => game.id === active.id)
        ?.data.matches.find((item) => item.started)?.clock.left;
      expect(left).toBeGreaterThan(0);
      expect(left).toBeLessThanOrEqual(300);
      match.clock.left = left ?? 0;
    }
    expect(history).toEqual([{ ...active, roster: original.workspace.sources.gramy, data }]);
  });
}

test("Losik distinguishes a class ID of * from all classes and unassigned lessons without changing draws", async ({
  workspace,
  classes,
  losik,
}) => {
  const backup = lessonBackup((state) => {
    const other = state.sources.losik;
    const pupil = { id: "old", name: "Ela" };
    const roster = { classId: "*", label: "6A", students: [pupil], excluded: [] };
    state.classes.push({ id: "*", name: "7A", students: [{ id: "new", name: "Jan" }] });
    state.sources = { losik: roster };
    const data = state.picker;
    state.picker = { ...data, drawn: [pupil.id], current: pupil.id };
    state.activities = {
      losik: {
        active: { id: "today", name: "Dzisiaj" },
        saved: [
          { id: "past", name: "Wczoraj", roster, data },
          { id: "other", name: "Inna", roster: other, data },
          { id: "free", name: "Próba", data },
        ],
      },
    };
  });
  const original: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await classes.open();
  await classes.launchLosikByKeyboard("7A");
  const library = await losik.expectLessonLibrary();
  const matching = ["Dzisiaj", "Wczoraj"];
  await library.expectLessons(matching);
  await library.expectCurrent("Dzisiaj");
  await library.showAllClasses();
  await library.expectLessons([...matching, "Inna", "Próba"]);
  await library.filterUnassigned();
  await library.expectLessons(["Próba"]);
  await library.filterClass("*");
  await library.expectLessons(matching);
  await library.close();

  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.sources.losik).toEqual(original.workspace.sources.losik);
  expect(saved.picker).toEqual(original.workspace.picker);
  expect(saved.activities?.losik).toEqual(original.workspace.activities?.losik);
});

test("phone search includes archived pupils and resets after class changes", async ({
  workspace,
  classes,
}) => {
  const longName = "ĄckiZespółBardzoDługaNazwaBezSpacji";
  const backup = lessonBackup((state) => {
    state.classes = ["10B", "Łąka", "2A", longName, "Las"].map((name) => ({
      id: name,
      name,
      archived: name === "Las",
      students: [{ id: "pupil", name: name === "Las" ? "Jan Łódź" : "Ewa" }],
    }));
    state.sources = {};
  });
  await workspace.open(backup);
  await classes.open({ width: 320, height: 640 });
  const ordered = ["2A", "10B", longName, "Łąka", "Las"];
  await classes.expectDirectory(ordered);
  await classes.searchClasses("lodz");
  await classes.clearNoMatches();
  await classes.expectDirectory(ordered);
  await classes.searchClasses("jan   łódź");
  await classes.expectDirectory(["Las"]);
  await classes.restoreByKeyboard("Las");
  await classes.expectAddFocused();
  await classes.expectSearchCleared();
  await classes.searchClasses("zespo\u0301ł");
  await classes.expectDirectory([longName]);
  await classes.expectRowControlsInView(longName);
  await classes.archiveByKeyboard(longName);
  await classes.expectAddFocused();
  await classes.expectSearchCleared();
  await classes.searchClasses("10b");
  await classes.resize({ width: 320, height: 480 });
  const editor = await classes.editSummary("10B");
  await editor.expectHeadingFocused();
  await editor.draftName("Żyrafa");
  await editor.escape();
  await editor.expectDiscardChoice();
  await editor.keepEditing();
  await editor.expectName("Żyrafa");
  await editor.submitDraft();
  await classes.expectSummaryFocused("Żyrafa");
  await classes.expectSearchCleared();
  await classes.expectDirectory(["2A", "Las", "Łąka", "Żyrafa", longName]);
});

test("deleting the last archived class reveals the first-class action", async ({
  workspace,
  classes,
}) => {
  const example = "2C";
  await workspace.open(classBackup(example));
  await classes.open();
  await classes.archiveByKeyboard(example);
  await classes.expectOnlyArchive(example);
  await classes.cancelDeletion(example);
  await classes.deleteArchived(example);
  await classes.expectClassAbsent(example);
  await classes.expectAddFocused();
  const cancelled = await classes.startFirstClass();
  await cancelled.escape();
  await classes.expectFirstClassFocused();
  const editor = await classes.startFirstClass();
  await editor.saveClass("3B", ["Ala"]);
  await classes.expectDirectory(["3B"]);
  await classes.expectAddFocused();
});

test("a filtered phone edit keeps pupil IDs and leaves lesson copies unchanged", async ({
  workspace,
  classes,
}) => {
  const backup = lessonBackup((state) => {
    // This hidden field must remain valid and round-trip exactly when a different pupil changes.
    Object.assign(state.classes[0].students[1], {
      id: " x=?/\r\n",
      name: "  Jan\u2028Nowak  ",
      note: "8A",
    });
  });
  const original: ReturnType<typeof createBackup> = JSON.parse(backup);
  const [entry] = original.workspace.classes;
  await workspace.open(backup);
  await classes.open({ width: 390, height: 844 });
  const editor = await classes.editByKeyboard(entry.name);
  await editor.searchPupils("Ala");
  await editor.expectOnlyPupil("Ala", "active");
  await editor.correctPupil("Ala", "");
  await editor.searchPupils("Żaneta");
  await editor.submitDraft();
  await editor.expectBlankPupilFocused();
  await editor.correctPupil("", "Ala");
  await editor.searchPupils("Ala");
  await editor.correctPupil("Ala", "Ola");
  await editor.expectOnlyPupil("Ola", "active");
  await editor.expectFilteredRepeat(true);
  await editor.toggleFilteredPupil();
  await editor.expectOnlyPupil("Ola", "removed");
  await editor.expectFilteredRepeat(false);
  await editor.toggleFilteredPupil();
  await editor.expectOnlyPupil("Ola", "active");
  await editor.expectFilteredRepeat(true);
  await editor.correctPupil("Ola", "Żaneta");
  await editor.expectFilteredRepeat(false);
  await editor.submitDraft();
  await editor.expectClosed();
  await classes.expectSaveFeedback();

  await workspace.reload();
  const reopened = await classes.editByKeyboard(entry.name);
  await reopened.searchPupils("Żaneta");
  await reopened.expectOnlyPupil("Żaneta", "active");
  await reopened.requestClose();
  await reopened.expectClosed();
  await classes.expectOptionsFocused(entry.name);

  await workspace.open();
  const saved: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  const expected = entry.students.map((student) =>
    student.name === "Ala" ? { ...student, name: "Żaneta" } : student,
  );
  expect(expected).toHaveLength(22);
  expect(saved.workspace.classes.find(({ id }) => id === entry.id)?.students).toEqual(expected);
  expect(saved.workspace.sources).toEqual(original.workspace.sources);
});

test("a pasted list and a pending name survive validation and save once", async ({
  classes,
  workspace,
}) => {
  await classes.open();
  const editor = await classes.startClass();
  await editor.pasteNames("Żaneta\tAla;Ala\r\nJan Nowak");
  await editor.expectAdded(4);
  await editor.draftRoster(["Ew"]);
  await editor.pasteNames("a;Tomek");
  await editor.submitDraft();
  await editor.expectNameFocused();
  await editor.expectRoster(["Ewa;Tomek"]);
  await editor.saveName("8D");
  await editor.expectClosed();
  const saved: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  const pupils = saved.workspace.classes.find((entry) => entry.name === "8D")?.students;
  expect(pupils?.map((pupil) => pupil.name)).toEqual([
    "Żaneta",
    "Ala",
    "Ala",
    "Jan Nowak",
    "Ewa",
    "Tomek",
  ]);
  expect(new Set(pupils?.map((pupil) => pupil.id)).size).toBe(6);
});

test("a class with ambiguous pupil IDs stays available for backup without rewriting its roster", async ({
  classes,
  workspace,
}) => {
  const backup = lessonBackup((state) => {
    state.classes[0].students = [
      { id: "same", name: "Ala" },
      { id: "same", name: "Adam" },
    ];
  });
  const original: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await classes.open();
  const editor = await classes.editByKeyboard(original.workspace.classes[0].name);
  await editor.expectEditingBlocked();
  await editor.requestClose();
  await editor.expectClosed();
  const saved: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  expect(saved.workspace.classes).toEqual(original.workspace.classes);
});

test("a clean class list follows a save from another tab", async ({ classes, otherClasses }) => {
  await classes.open();
  await otherClasses.open();
  await otherClasses.focusOptions("7B · przykład");
  await classes.add("Nowszy zapis", ["Ala", "Bartek"]);
  await otherClasses.expectClassVisible("Nowszy zapis");
  await otherClasses.expectOptionsFocused("7B · przykład");
  await otherClasses.add("Następny zapis", ["Ala", "Bartek"]);
  await classes.expectClassVisible("Następny zapis");
});

test("a conflicting class can load the newer version without leaving the editor", async ({
  workspace,
  classes,
  otherClasses,
}) => {
  await workspace.open(lessonBackup());
  await classes.open();
  await classes.expectClassVisible("7B · przykład");
  await otherClasses.open();
  await otherClasses.expectClassVisible("7B · przykład");
  const editor = await otherClasses.draftRename("7B · przykład", "Robocza klasa");
  await classes.rename("7B · przykład", "Nowszy zapis");
  await classes.expectClassVisible("Nowszy zapis");

  await editor.submitDraft();
  await editor.expectSaveConflict();
  await otherClasses.expectNoSaveFeedback();
  await editor.expectName("Robocza klasa");
  await editor.cancelReload();
  await editor.expectReloadFocused();
  await editor.expectName("Robocza klasa");
  await editor.requestReload();
  await otherClasses.resize({ width: 360, height: 320 });
  await editor.escape();
  await editor.expectReloadFocused();
  await editor.escape();
  await editor.expectDiscardChoice();
  await editor.keepEditing();
  await editor.expectName("Robocza klasa");
  await editor.expectSaveConflict();
  await otherClasses.expectNoReloadPrompt();
  await editor.discardAndReload();
  await editor.expectName("Nowszy zapis");
  await otherClasses.expectNoReloadPrompt();
  await editor.expectSaveEnabled();
  await editor.saveName("Poprawiona klasa");
  await classes.expectClassVisible("Poprawiona klasa");
});

test("class options flip inward at the viewport edge and return focus on Escape", async ({
  classes,
}) => {
  const width = 360;
  await classes.open({ width, height: 320 });
  const options = await classes.openOptionsAtViewportEdge("7B · przykład");
  await options.expectOpenAboveTrigger(width);
  await options.dismissByEscape();
  await options.expectClosedWithTriggerFocused();
});
