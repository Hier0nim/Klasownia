import { expect } from "@playwright/test";
import { test } from "../../support/browser/journey-test.ts";
import { SkladyPage } from "./sklady-page.ts";

test("a saved team copy survives a redraw and opens independently in another tab", async ({
  context,
  sklady,
}) => {
  await sklady.open();
  await sklady.draw();
  const original = await sklady.expectDrawnTeams(4);
  const library = await sklady.openLibraryByKeyboard();
  await library.copyDivision();
  await sklady.setTeamCount(3);
  await sklady.draw();
  const current = await sklady.expectDrawnTeams(3);
  const page = await context.newPage();
  const other = new SkladyPage(page);
  await other.open();
  await other.expectSavedDraw(current);
  await other.openLibraryByKeyboard();
  await page.getByTestId("lesson-open").filter({ hasText: "(kopia)" }).click();
  const teams = page.getByTestId("workspace-dialog").locator(".roster-list li");
  await expect(teams).toHaveCount(4);
  for (const [index, names] of original.entries())
    for (const name of names) await expect(teams.nth(index)).toContainText(name);
});
