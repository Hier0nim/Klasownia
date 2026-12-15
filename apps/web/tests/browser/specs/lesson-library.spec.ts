import { lessonBackup } from "../data/backup-data.ts";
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
          ],
        },
      };
    }),
  );
  await sklady.open();
  const library = await sklady.openLibraryByKeyboard();
  await library.expectCurrent("Pierwszy");
  await library.openOptions("Drugi");
  await library.expectRenameFocused("Drugi");
  await library.startFocusedRename();
  await library.expectNameFocused();
  await library.cancelRename("Niezapisana nazwa");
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
});
