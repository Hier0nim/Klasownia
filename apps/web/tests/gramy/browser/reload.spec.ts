import { test } from "../../support/browser/journey-test.ts";

test("reloading keeps the live score", async ({ page, workspace, gramy }) => {
  await gramy.open();
  await gramy.quickMatch("keyboard");
  await gramy.startGame();
  await page.getByTestId("court-add-point").first().click();
  await gramy.expectScores(1, 0);
  await workspace.reload();
  await gramy.expectScores(1, 0);
});
