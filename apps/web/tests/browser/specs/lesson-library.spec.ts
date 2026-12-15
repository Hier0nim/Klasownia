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
