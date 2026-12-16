import type { Page } from "@playwright/test";
import { test } from "../fixtures/journey-test.ts";

async function pauseHintClock(page: Page) {
  const start = Date.UTC(2026, 11, 9);
  await page.clock.install({ time: start - 1_000 });
  await page.clock.pauseAt(start);
}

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
    await hint.expectVisible();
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

  test("confirming a team name restores focus without reopening its hint", async ({
    page,
    gramy,
  }) => {
    await pauseHintClock(page);
    await gramy.open();
    const teams = await gramy.editTeamsByKeyboard();
    const hint = await teams.focusRenameByKeyboard();
    await page.clock.runFor(400);
    await hint.expectVisible();
    await teams.editFirstTeamName("keyboard");
    await teams.confirmFirstTeamName();
    await page.clock.runFor(651);
    await hint.expectHidden();
    await hint.expectControlFocused();
    await teams.closeByEscape();
    await gramy.expectEditTeamsFocused();
  });

  test("a stationary pointer does not open the replacement team action hint", async ({
    page,
    gramy,
  }) => {
    await pauseHintClock(page);
    await gramy.open();
    const teams = await gramy.editTeams();
    const hint = await teams.editFirstTeamName("mouse");
    await page.clock.runFor(651);
    await hint.expectPopoverHidden();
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

test("mouse hints allow crossing to the popover before the leave delay", async ({
  page,
  workspace,
}) => {
  await pauseHintClock(page);
  const hint = await workspace.openTimerForBoard();
  await hint.hoverControl();
  await page.clock.runFor(649);
  await hint.expectHidden();
  await page.clock.runFor(1);
  await hint.expectVisible();
  await hint.moveAway();
  await page.clock.runFor(179);
  await hint.hoverHint();
  await page.clock.runFor(180);
  await hint.expectVisible();
  await hint.moveAway();
  await page.clock.runFor(179);
  await hint.expectVisible();
  await page.clock.runFor(1);
  await hint.expectHidden();
  await hint.hoverControl();
  await page.clock.runFor(650);
  await hint.expectVisible();
  await hint.dismissByEscape();
  await hint.moveWithinControl();
  await page.clock.runFor(650);
  await hint.expectHidden();
  await hint.moveAway();
  await hint.hoverControl();
  await page.clock.runFor(650);
  await hint.expectVisible();
});

test("resize dismisses a keyboard hint without losing board control focus", async ({
  page,
  workspace,
}) => {
  await page.setViewportSize({ width: 1366, height: 820 });
  await pauseHintClock(page);
  const hint = await workspace.openTimerForBoard();
  await hint.returnByKeyboard();
  await page.clock.runFor(399);
  await hint.expectHidden();
  await page.clock.runFor(1);
  await hint.expectVisible();
  await page.keyboard.press("Shift");
  await hint.expectVisible();
  await page.setViewportSize({ width: 768, height: 1024 });
  await hint.expectHidden();
  await hint.expectControlFocused();
  await hint.returnByKeyboard();
  await page.clock.runFor(400);
  await hint.expectVisible();
  await hint.dismissByEscape();
  await hint.expectControlFocused();
});
