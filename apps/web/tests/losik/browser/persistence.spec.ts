import { test } from "../../support/browser/journey-test.ts";
import { LosikPage } from "./losik-page.ts";
import { expect } from "@playwright/test";
import { failNextWrite } from "../../support/browser/write-failure.ts";
import { nativeRecords } from "../../support/browser/native-backup.ts";

test("a failed draw returns to the saved winner on screen, in backup and on reload", async ({
  page,
  workspace,
  losik,
}) => {
  await losik.open();
  const first = await losik.draw();
  await losik.expectWinner(first!);
  const saved = nativeRecords(await workspace.downloadBackup())("draw");
  await failNextWrite(page);
  await page.getByTestId("draw-person").click();
  await expect(page.getByTestId("workspace-status")).toContainText("Nie udało się");
  await losik.expectWinner(first!);
  expect(nativeRecords(await workspace.downloadBackup())("draw")).toEqual(saved);
  await workspace.reload();
  await losik.expectWinner(first!);
});

test("a second tab resumes the group's draw and both tabs see the next winner", async ({
  context,
  losik,
}) => {
  await losik.open();
  const first = await losik.draw();
  const other = new LosikPage(await context.newPage());
  await other.open();
  await other.expectWinner(first!);
  const next = await other.draw();
  await losik.expectWinner(next!);
});
