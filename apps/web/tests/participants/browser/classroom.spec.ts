import { expect } from "@playwright/test";
import { TeamEditor } from "../../gramy/browser/team-editor.ts";
import { LosikPage } from "../../losik/browser/losik-page.ts";
import { test } from "../../support/browser/journey-test.ts";

test("attendance opened during a redraw returns a pupil to the new teams", async ({
  sklady,
  workspace,
}) => {
  await sklady.open();
  const first = await sklady.chooser.openAttendance();
  await first.markAbsent("Ala");
  await first.save();
  await sklady.draw();
  expect((await sklady.expectDrawnTeams(4)).flat()).not.toContain("Ala");
  // Finish the first save so only the second draw can overlap the editor.
  await workspace.downloadBackup();

  await sklady.setTeamCount(2);
  const next = await sklady.drawAndOpenAttendanceImmediately();
  await next.expectPresence("Ala", false);
  await next.search("Ala");
  await next.expectVisiblePupils(1);
  await next.toggleMatches();
  await next.save();
  const teams = await sklady.expectDrawnTeams(2);
  expect(teams.flat().filter((name) => name === "Ala")).toHaveLength(1);
  await workspace.reload();
  await sklady.expectSavedDraw(teams);
});

test("Składy attendance keeps the same team placement after reload", async ({
  sklady,
  workspace,
}) => {
  await sklady.open();
  await sklady.setTeamCount(2);
  await sklady.draw();
  const original = await sklady.expectDrawnTeams(2);
  const absent = [original[0][0], original[1][0]];
  const first = await sklady.chooser.openAttendance();
  for (const name of absent) await first.markAbsent(name);
  await first.save();
  const next = await sklady.chooser.openAttendance();
  await next.expectPresence(absent[1], false);
  await next.markPresent(absent[1]);
  await next.save();
  const live = await sklady.expectDrawnTeams(2);
  await workspace.reload();
  const saved = await sklady.expectDrawnTeams(2);
  expect(saved).toEqual(live);
});

test("team guests survive shared attendance changes and a reload", async ({
  page,
  sklady,
  losik,
  workspace,
}) => {
  await sklady.open();
  await sklady.draw();
  const editor = await TeamEditor.openDivision(page);
  await editor.draftGuest(0, "Renata");
  await editor.save();
  await losik.open();
  const attendance = await losik.chooser.openAttendance();
  await attendance.expectPresence("Renata", true);
  await attendance.markAbsent("Ala");
  await attendance.save();
  await sklady.open();
  await workspace.reload();
  const teams = await sklady.expectDrawnTeams(4);
  expect(teams[0]).toContain("Renata");
  expect(teams.flat()).not.toContain("Ala");
});

test("a named class, its namesake numbers and the draw survive reload", async ({
  page,
  classes,
  losik,
  workspace,
  ocenomat,
}) => {
  await classes.open();
  await classes.add("6A", ["Ola", "Ola"]);
  await classes.launchLosikByKeyboard("6A");
  const attendance = await losik.chooser.openAttendance();
  await attendance.markAbsent("Ola 1");
  await attendance.save();
  expect(await losik.draw()).toBe("Ola 2");
  await workspace.reload();
  await losik.expectWinner("Ola 2");
  await expect(page.getByTestId("roster-summary")).toContainText("6A");
  await ocenomat.open();
  await ocenomat.openTurnSettings();
  await expect(
    page.getByTestId("locker-roster").locator("option").filter({ hasText: "6A" }),
  ).toHaveCount(1);
});

test("a concurrent quick replacement can be reviewed and retried without retyping", async ({
  page,
  context,
  losik,
  workspace,
}) => {
  await losik.open();
  const initial = await losik.chooser.startNew();
  await initial.draftRoster(["Ola", "Jan"]);
  await initial.submitDraft();
  await initial.expectClosed();
  const draft = await losik.chooser.startNew();
  await draft.draftRoster(["Ewa", "Maja"]);
  const other = new LosikPage(await context.newPage());
  await other.open();
  const winner = await other.chooser.startNew();
  await winner.draftRoster(["Kuba", "Ada"]);
  await winner.submitDraft();
  await winner.expectClosed();
  await other.expectPresentStudents(["Kuba", "Ada"]);
  await draft.submitDraft();
  await expect(page.getByTestId("roster-conflict")).toContainText("Kuba, Ada");
  await expect(page.getByTestId("roster-names")).toHaveValue("Ewa\nMaja");
  await draft.submitDraft();
  await draft.expectClosed();
  await losik.expectPresentStudents(["Ewa", "Maja"]);
  const copy = JSON.parse(await workspace.downloadBackup());
  expect(copy).not.toHaveProperty("workspace");
  expect(JSON.stringify(copy.classroom)).not.toContain("Szybka lista");
});

test("a cleared selection stays empty in this tab", async ({ page, losik, workspace }) => {
  await losik.open();
  await page.getByTestId("roster-summary").click();
  await page.getByTestId("roster-class-select").selectOption("");
  await workspace.reload();
  await expect(page.getByTestId("roster-class-select")).toHaveValue("");
  await expect(page.getByTestId("draw-person")).toBeDisabled();
});
