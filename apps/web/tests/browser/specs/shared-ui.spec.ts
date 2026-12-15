import { test } from "../fixtures/journey-test.ts";

test.describe(() => {
  test.use({ colorScheme: "light", viewport: { width: 390, height: 844 } });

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

    const menu = workspace.toolMenu("gramy");
    const backup = await menu.openBackup();
    await backup.chooseFile("{");
    await backup.expectFileRejected();
    await backup.closeByEscape();
    await menu.expectClosedWithTriggerFocused();

    await losik.open();
    await losik.switchToQueueByKeyboard();
    await losik.expectQueueMode();
  });

  test("the compact tool menu returns focus after theme and board changes across a resize", async ({
    workspace,
    page,
  }) => {
    await workspace.openTimerForBoard();
    const menu = workspace.toolMenu("cyk");
    await menu.changeTheme();
    await workspace.expectTheme("dark");
    await menu.expectClosedWithTriggerFocused();
    await menu.enterBoard();
    await workspace.exitBoard();
    await menu.expectClosedWithTriggerFocused();
    const backup = await menu.openBackup();
    await page.setViewportSize({ width: 700, height: 900 });
    await backup.closeByEscape();
    await workspace.expectBackupFocused();
    await page.setViewportSize({ width: 844, height: 500 });
    await menu.expectClosedWithTriggerFocused();
    await menu.open();
    await page.setViewportSize({ width: 844, height: 501 });
    await workspace.expectHomeLinkFocused();
    await page.setViewportSize({ width: 699, height: 900 });
    await workspace.returnFromTimerByKeyboard();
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
