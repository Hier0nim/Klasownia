import { test } from "../../support/browser/journey-test.ts";
import { LosikPage } from "./losik-page.ts";
import { expect } from "@playwright/test";
import { failNextWrite } from "../../support/browser/write-failure.ts";
import { nativeRecords } from "../../support/browser/native-backup.ts";

test("queue attendance keeps the same leader after reload", async ({ losik, workspace }) => {
  await losik.open();
  await losik.switchToQueueByKeyboard();
  await losik.startQueueByKeyboard();
  const first = await losik.expectQueueTurnFocused();
  const attendance = await losik.chooser.openAttendance();
  await attendance.markAbsent(first);
  await attendance.save();
  const returned = await losik.chooser.openAttendance();
  await returned.expectPresence(first, false);
  await returned.markPresent(first);
  await returned.save();
  const live = await losik.visibleWinner();
  await workspace.reload();
  const saved = await losik.visibleWinner();
  expect(saved).toBe(live);
});

test("a failed draw returns to the saved winner on screen, in backup and on reload", async ({
  page,
  workspace,
  losik,
}) => {
  await losik.open();
  const first = await losik.draw();
  await losik.expectWinner(first!);
  const saved = nativeRecords(await workspace.downloadBackup())("draw");
  await page.evaluate(() => {
    Math.random = () => 0;
  });
  await failNextWrite(page);
  await page.getByTestId("draw-person").click();
  await expect(page.getByTestId("workspace-status")).toContainText("Nie udało się");
  await losik.expectWinner(first!);
  expect(nativeRecords(await workspace.downloadBackup())("draw")).toEqual(saved);
  await page.evaluate(() => {
    Math.random = () => 0.99;
  });
  const retried = await losik.draw();
  expect(retried).toBe(first === "Ala" ? "Bartek" : "Ala");
  await workspace.reload();
  await losik.expectWinner(retried!);
});

test("redrawing returns the winner to the pool without changing attendance", async ({
  page,
  workspace,
  losik,
}) => {
  await losik.open();
  const first = await losik.draw();
  await expect(page.getByTestId("draw-result")).not.toHaveAttribute("aria-busy", "true");
  await page.getByRole("button", { name: "Losuj ponownie" }).click();
  await expect(page.getByTestId("draw-winner")).not.toHaveText(first!);
  const records = nativeRecords(await workspace.downloadBackup());
  const draw = records("draw")[0].value;
  if (draw.status !== "realized") throw new Error("Missing draw");
  expect(draw.drawnIds).toEqual([draw.winnerId]);
  expect(
    records("profile").find((p) => p.target.participantId === draw.winnerId)?.value.displayName,
  ).not.toBe(first);
  expect(records("session")[0].value.absentIds).toEqual([]);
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
