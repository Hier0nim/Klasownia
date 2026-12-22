import { test } from "../../support/browser/journey-test.ts";
import { GramyPage } from "./gramy-page.ts";
import { TeamEditor } from "./team-editor.ts";
import { expect } from "@playwright/test";
import { nativeRecords } from "../../support/browser/native-backup.ts";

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

test("a restored live match without team IDs keeps scoring but cannot swap its teams", async ({
  page,
  gramy,
  workspace,
}) => {
  await gramy.open();
  await gramy.quickMatch("keyboard");
  await gramy.startGame();
  const backup = JSON.parse(await workspace.downloadBackup());
  const game = backup.classroom.records.find(
    (row: { target: { kind: string } }) => row.target.kind === "game",
  );
  for (const team of game.value.data.teams) delete team.teamId;
  await workspace.restoreBackup(JSON.stringify(backup));
  await workspace.reload();
  await expect(page.getByTestId("game-edit-teams")).toHaveCount(0);
  await expect(page.getByText(/nie można zmieniać drużyn/)).toBeVisible();
  await page.getByTestId("court-add-point").first().click();
  await gramy.expectScores(1, 0);
  await workspace.reload();
  await gramy.expectScores(1, 0);
});

test("reloading keeps the live score and the quick match team IDs", async ({
  page,
  workspace,
  gramy,
}) => {
  await gramy.open();
  await gramy.quickMatch("keyboard");
  await gramy.startGame();
  async function liveIds() {
    const game = nativeRecords(await workspace.downloadBackup())("game").find(
      ({ value }) => value.data.stage === "live",
    );
    return game?.value.data.teams.map((team) => team.teamId);
  }
  const ids = await liveIds();
  expect(ids).toHaveLength(2);
  expect(ids?.every(Boolean)).toBe(true);
  expect(new Set(ids).size).toBe(2);
  await page.getByTestId("court-add-point").first().click();
  await gramy.expectScores(1, 0);
  await workspace.reload();
  await gramy.expectScores(1, 0);
  expect(await liveIds()).toEqual(ids);
  const other = new GramyPage(await page.context().newPage());
  await other.open();
  await other.expectScores(1, 0);
});
