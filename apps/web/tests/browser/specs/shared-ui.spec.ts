import { test } from "../fixtures/journey-test.ts";

test.describe(() => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("shared dialogs still validate and return focus at phone width", async ({
    gramy,
    workspace,
    losik,
  }) => {
    await gramy.open();
    const teams = await gramy.editTeamsByKeyboard();
    const hint = await teams.focusRenameByKeyboard();
    await hint.dismissByEscape();
    await hint.expectControlFocused();
    await teams.expectOpen();
    await teams.closeByEscape();
    await gramy.expectEditTeamsFocused();

    const backup = await workspace.openBackupByKeyboard();
    await backup.chooseFile("{");
    await backup.expectFileRejected();
    await backup.closeByEscape();
    await workspace.expectBackupFocused();

    await losik.open();
    await losik.switchToQueueByKeyboard();
    await losik.expectQueueMode();
  });
});

test("keeps action hints open on hover and dismisses them with Escape", async ({
  page,
  workspace,
}) => {
  await page.clock.install();
  const hint = await workspace.openTimerForBoard();
  await hint.hoverControl();
  await hint.expectVisible();
  await hint.hoverHint();
  await hint.expectVisible();
  await hint.dismissByEscape();
  await hint.focusWithoutHover();
  await hint.expectVisible();
  await hint.dismissByEscape();
  await hint.expectControlFocused();
});
