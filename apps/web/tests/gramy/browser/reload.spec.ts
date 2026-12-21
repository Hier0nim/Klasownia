import { test } from "../../support/browser/journey-test.ts";
import { GramyPage } from "./gramy-page.ts";
import { TeamEditor } from "./team-editor.ts";
import { expect } from "@playwright/test";

test("a score update in another tab leaves a stale team editor open", async ({
  page,
  gramy,
  context,
}) => {
  await gramy.open();
  await gramy.quickMatch("keyboard");
  await gramy.startGame();
  const editor = await TeamEditor.openLiveByKeyboard(page);
  const second = await context.newPage();
  const other = new GramyPage(second);
  await other.open();
  await second.getByTestId("court-add-point").first().click();
  await gramy.expectScores(1, 0);
  await page.bringToFront();
  await editor.submitDraft();
  await expect(page.getByTestId("workspace-dialog").getByTestId("form-message")).toContainText(
    "Turniej się zmienił",
  );
  await other.expectScores(1, 0);
});

test("reloading keeps the live score", async ({ page, workspace, gramy }) => {
  await gramy.open();
  await gramy.quickMatch("keyboard");
  await gramy.startGame();
  await page.getByTestId("court-add-point").first().click();
  await gramy.expectScores(1, 0);
  await workspace.reload();
  await gramy.expectScores(1, 0);
  const other = new GramyPage(await page.context().newPage());
  await other.open();
  await other.expectScores(1, 0);
});
