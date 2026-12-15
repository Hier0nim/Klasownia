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
    const changed = await gramy.editTeamsByKeyboard();
    await changed.addTeam();
    await changed.expectCount(3);
    await changed.discardChanges();
    await gramy.expectEditTeamsFocused();
    const reopened = await gramy.editTeamsByKeyboard();
    await reopened.expectCount(2);
    await reopened.cancel();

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

  test("a reopened class editor focuses the first field above phone width", async ({ classes }) => {
    await classes.open({ width: 600, height: 640 });
    const phone = await classes.startClassByKeyboard();
    await phone.expectHeadingFocused();
    await classes.resize({ width: 601, height: 640 });
    await phone.cancelByKeyboard();
    const desktop = await classes.startClassByKeyboard();
    await desktop.expectNameFocused();
    await desktop.draftName("8D");
    await desktop.submitDraft();
    await desktop.expectRosterFocused();
    await desktop.requestClose();
    await desktop.expectDiscardChoice();
    await desktop.keepEditing();
    await desktop.expectName("8D");
    await desktop.submitDraft();
    await desktop.expectRosterFocused();
  });

  test.describe(() => {
    test.use({ hasTouch: async ({ browserName }, use) => use(browserName === "chromium") });

    test("a backdrop click dismisses a clean class editor but protects unsaved changes", async ({
      classes,
      workspace,
      browserName,
    }) => {
      if (browserName === "firefox") {
        test.info().annotations.push({
          type: "input",
          description: "Web: mouse only until the local Firefox runner supports touch emulation.",
        });
      }
      await classes.open();
      const clean = await classes.startClass();
      await clean.expectHeadingFocused();
      await clean.dragAcrossBackdrop();
      await clean.expectOpen();
      await clean.interruptBackdropPress("cancel");
      await clean.expectOpen();
      await clean.interruptBackdropPress("different pointer");
      await clean.expectOpen();
      await clean.clickBackdrop();
      await clean.expectClosed();
      if (browserName === "chromium") {
        const touch = await classes.startClass();
        await touch.tapBackdrop();
        await touch.expectClosed();
      }
      await classes.expectAddFocused();

      const editor = await classes.startClass();
      await editor.draftName("8D");
      await editor.draftRoster(["Ada"]);
      await editor.clickBackdrop();
      await editor.expectDismissible();
      if (browserName === "chromium") {
        await editor.tapBackdrop();
        await editor.expectDismissible();
      }
      await editor.requestClose();
      await editor.expectDiscardChoice();
      await editor.expectDraftIsolated();
      await editor.escape();
      await editor.expectCloseFocused();
      await editor.requestClose();
      await editor.expectDiscardChoice();
      await editor.keepEditing();
      await editor.expectCloseFocused();
      await editor.expectName("8D");
      await editor.expectRoster(["Ada"]);
      await editor.escape();
      await editor.expectDiscardChoice();
      await editor.discard();
      await classes.expectAddFocused();
      await classes.expectClassAbsent("8D");
      await workspace.reload();
      await classes.expectClassVisible("7B · przykład");
      await classes.expectClassAbsent("8D");
    });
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
