import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { lessonBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/journey-test.ts";

/** A linked draft whose absent pupils and guest belong only to the game. */
function linkedDraft(): ReturnType<typeof createBackup> {
  return JSON.parse(
    lessonBackup((state) => {
      const students = [
        { id: "a", name: "Ala" },
        { id: "b", name: "Bartek" },
        { id: "c", name: "Celina" },
      ];
      state.classes = [{ id: "7b", name: "7B", students }];
      state.sources.gramy = {
        classId: "7b",
        label: "7B",
        students: [...students, { id: "g", name: "Ala", temporary: true }],
        excluded: ["a", "b"],
      };
      state.activities = { gramy: { active: { id: "cup", name: "Puchar" }, saved: [] } };
      state.game.minutes = 7;
      state.game.score = false;
    }),
  );
}

test("Gramy keeps a separate roster until explicit refresh of a teamless draft", async ({
  workspace,
  gramy,
}) => {
  const backup = linkedDraft();
  const before = backup.workspace;
  await workspace.open(JSON.stringify(backup));
  await gramy.open();
  await gramy.openClassSettings();
  await gramy.expectNoRosterRefresh();
  const editor = await gramy.editLinkedClass();
  await editor.expectName("7B");
  await editor.correctPupil("Ala", "Alicja");
  await editor.removePupil("Bartek");
  await editor.saveChangesByKeyboard("8B");
  await editor.expectClosed();
  await gramy.expectClassEditFocused();
  await gramy.expectRosterRefresh();
  const { workspace: edited }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  const students = [
    { id: "a", name: "Alicja" },
    { id: "c", name: "Celina" },
  ];
  expect(edited.classes).toEqual([{ id: "7b", name: "8B", students }]);
  expect(edited.sources).toEqual(before.sources);
  await workspace.reload();
  await gramy.openClassSettings();
  await gramy.expectRosterRefresh();
  await gramy.requestRosterRefresh();
  await gramy.expectNoRosterRefresh();
  await gramy.expectClassFocused();
  await workspace.reload();
  await gramy.expectDraftName("Puchar");
  await gramy.expectClass("7b");
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.sources).toEqual({
    ...before.sources,
    gramy: {
      classId: "7b",
      label: "8B",
      students: [...students, before.sources.gramy.students[3]],
      excluded: ["a"],
    },
  });
  expect(saved.activities).toEqual(before.activities);
  expect(saved.game).toEqual(before.game);
});

test("phone class edits leave existing teams and game settings intact", async ({
  workspace,
  gramy,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const backup = linkedDraft();
  const before = backup.workspace;
  const [, , celina, guest] = before.sources.gramy.students;
  before.game.teams = [
    { name: "Sowy", members: [celina] },
    { name: "Lisy", members: [guest] },
  ];
  await workspace.open(JSON.stringify(backup));
  await gramy.open();
  await gramy.openClassSettings();
  const cancel = await gramy.editLinkedClass();
  await cancel.draftName("8A");
  await cancel.cancelByKeyboard();
  await cancel.discard();
  await gramy.expectClassEditFocused();
  const editor = await gramy.editLinkedClass();
  await editor.expectName("7B");
  await editor.correctPupil("Celina", "Cecylia");
  await editor.submitDraft();
  await editor.expectClosed();
  await gramy.expectClassEditFocused();
  await gramy.expectNoRosterRefresh();
  await workspace.reload();
  await gramy.openClassSettings();
  await gramy.expectNoRosterRefresh();
  const dialog = await workspace.toolMenu("gramy").openBackup();
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await dialog.download("backup"),
  );
  expect(saved.classes[0].students[2]).toEqual({ id: "c", name: "Cecylia" });
  expect(saved.sources).toEqual(before.sources);
  expect(saved.game).toEqual(before.game);
  expect(saved.activities).toEqual(before.activities);
});

test("a competing archive closes the stale class editor only after discard", async ({
  workspace,
  otherGramy,
  classes,
  page,
}) => {
  const backup = linkedDraft();
  await workspace.open(JSON.stringify(backup));
  await otherGramy.open();
  await otherGramy.openClassSettings();
  const editor = await otherGramy.editLinkedClass();
  await editor.draftName("8A");
  await page.bringToFront();
  await classes.open();
  await classes.archiveByKeyboard("7B");
  await classes.expectOnlyArchive("7B");
  await editor.submitDraft();
  await editor.expectSaveConflict();
  await otherGramy.expectNoReloadPrompt();
  await editor.cancelReload();
  await editor.expectName("8A");
  await editor.discardAndReload();
  await editor.expectClosed();
  await otherGramy.expectClass("7b");
  await otherGramy.expectNoClassActions();
  await otherGramy.expectNoReloadPrompt();
});

test("a missing linked class offers neither edit nor refresh", async ({ workspace, gramy }) => {
  const backup = linkedDraft();
  backup.workspace.classes = [];
  await workspace.open(JSON.stringify(backup));
  await gramy.open();
  await gramy.openClassSettings();
  await gramy.expectClass("7b");
  await gramy.expectNoClassActions();
});

test("ambiguous pupil IDs block both edits and refresh without changing the saved roster", async ({
  workspace,
  gramy,
}) => {
  const backup = linkedDraft();
  backup.workspace.classes[0].students[1].id = "a";
  await workspace.open(JSON.stringify(backup));
  await gramy.open();
  await gramy.openClassSettings();
  const edit = await gramy.editLinkedClass();
  await edit.expectEditingBlocked();
  await edit.cancelByKeyboard();
  await edit.expectClosed();
  const refresh = await gramy.requestRosterRefresh();
  await refresh.expectEditingBlocked();
  await refresh.cancelByKeyboard();
  await refresh.expectClosed();
  await workspace.reload();
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.classes).toEqual(backup.workspace.classes);
  expect(saved.sources).toEqual(backup.workspace.sources);
});
