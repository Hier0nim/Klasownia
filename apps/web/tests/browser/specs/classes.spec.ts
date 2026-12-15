import { lessonBackup } from "../data/backup-data.ts";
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
  await editor.saveChangesByKeyboard("8B", ["Ada", "Bartek"]);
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
