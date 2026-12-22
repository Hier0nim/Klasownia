import { expect } from "@playwright/test";
import { failNextWrite } from "../../support/browser/write-failure.ts";
import { ClassesPage } from "../../classes/browser/classes-page.ts";
import { test } from "../../support/browser/journey-test.ts";
import { nativeRecords } from "../../support/browser/native-backup.ts";
import { RosterDialog } from "./roster-dialog.ts";

test("naming and promoting a quick list preserves pupil order and sends the same teams to Gramy", async ({
  page,
  workspace,
  sklady,
  gramy,
  losik,
}) => {
  await sklady.open();
  const editor = await sklady.chooser.startNew();
  await editor.draftRoster(["Ola", "Jan", "Marta", "Jan", "Kamil", "Iga", "Ada", "Adam"]);
  await editor.submitDraft();
  await editor.expectClosed();
  await sklady.draw();
  const teams = await sklady.expectDrawnTeams(4);
  const before = nativeRecords(await workspace.downloadBackup());
  const groupId = before("quick").find((row) => row.target.tool === "sklady")!.value.groupId!;
  expect(groupId).toBeTruthy();
  await page.getByTestId("roster-summary").click();
  await page.getByRole("button", { name: "Nazwij listę" }).click();
  await page.getByLabel("Nazwa listy").fill("Kółko");
  await page.getByRole("button", { name: "Zapisz listę" }).click();
  await expect(page.getByTestId("workspace-dialog")).toBeHidden();
  await workspace.reload();
  await sklady.expectLinkedClass(groupId);
  const named = nativeRecords(await workspace.downloadBackup());
  expect(named("scope").find((row) => row.target.groupId === groupId)?.value.scope).toBe("named");
  expect(named("quick").find((row) => row.target.tool === "sklady")?.value.groupId).toBeNull();
  await page.getByTestId("roster-summary").click();
  await page.getByTestId("roster-save-class").click();
  const promote = new RosterDialog(page.getByTestId("workspace-dialog"));
  await promote.saveName("6B");
  await promote.expectClosed();
  await workspace.reload();
  await sklady.expectLinkedClass(groupId);
  expect(await sklady.expectDrawnTeams(4)).toEqual(teams);
  await sklady.sendToGramy();
  await gramy.expectDraftTeams(teams);
  const after = nativeRecords(await workspace.downloadBackup());
  expect(after("scope").find((row) => row.target.groupId === groupId)?.value.scope).toBe("class");
  for (const kind of ["order", "profile", "division"] as const)
    expect(after(kind)).toEqual(before(kind));
  expect(after("game")[0].value.roster?.classId).toBe(groupId);
  await losik.open();
  await page.getByTestId("roster-summary").click();
  await page.getByTestId("roster-class-select").selectOption(groupId);
  await losik.draw();
});

test("Gramy keeps a new quick list without another game action", async ({
  gramy,
  page,
  workspace,
}) => {
  await gramy.open();
  await gramy.openClassSettings();
  for (const names of [
    ["Ola", "Jan"],
    ["Ada", "Ewa"],
  ]) {
    await page.getByTestId("roster-paste").click();
    const editor = new RosterDialog(page.getByTestId("workspace-dialog"));
    await editor.draftRoster(names);
    await failNextWrite(page);
    await editor.submitDraft();
    await expect(page.getByTestId("workspace-dialog").getByTestId("form-message")).toContainText(
      "Nie udało się",
    );
    await expect(page.getByTestId("roster-names")).toHaveValue(names.join("\n"));
    await editor.submitDraft();
    await editor.expectClosed();
    await workspace.reload();
    await gramy.openClassSettings();
    await expect(page.getByTestId("game-class")).not.toHaveValue("");
    await page.getByTestId("attendance-open").click();
    await expect(page.getByTestId("attendance-name")).toHaveText(names);
    await page.keyboard.press("Escape");
  }
});

test("deleted classes stay out of Gramy setup and locker turns after reload", async ({
  classes,
  gramy,
  ocenomat,
  page,
  workspace,
}) => {
  await gramy.open();
  await gramy.openClassSettings();
  await page.getByTestId("game-class").selectOption("demo");
  await gramy.expectClass("demo");
  await workspace.downloadBackup();
  await ocenomat.open();
  await ocenomat.configureQueue("demo");
  await classes.open();
  await classes.deleteByKeyboard("7B · przykład");
  await classes.expectClassAbsent("7B · przykład");
  await workspace.reload();
  await gramy.open();
  await gramy.openClassSettings();
  await gramy.expectClass("");
  await page.getByTestId("roster-paste").click();
  const editor = new RosterDialog(page.getByTestId("workspace-dialog"));
  await editor.draftRoster(["Ola", "Jan"]);
  await editor.submitDraft();
  await editor.expectClosed();
  await workspace.reload();
  await gramy.openClassSettings();
  await expect(page.getByTestId("game-class")).not.toHaveValue("");
  await ocenomat.open();
  await ocenomat.openTurnSettings();
  await expect(page.getByTestId("locker-roster")).toHaveValue("");
});

test("Ocenomat shares class eligibility and keeps its quick list across reload", async ({
  losik,
  ocenomat,
  page,
  workspace,
}) => {
  await losik.open();
  const attendance = await losik.chooser.openAttendance();
  await attendance.markAbsent("Ala");
  await attendance.save();
  await ocenomat.open();
  const settings = await ocenomat.openTurnSettings();
  await settings.selectClass("demo");
  await settings.attendance.expectPresence("Ala", false);
  await page.getByTestId("locker-roster").selectOption("new:ocenomat");
  await page.getByTestId("roster-names").fill("Iga\nAdam");
  await settings.attendance.save();
  await workspace.reload();
  const next = await ocenomat.openTurnSettings();
  await page.getByTestId("locker-roster").selectOption({ label: "Szybka lista" });
  await next.expectPresentCount(2);
  await next.attendance.expectPresence("Iga", true);
});

test("a stale class form retains its draft and cannot partially rename the winner", async ({
  page,
  classes,
  context,
  workspace,
}) => {
  await classes.open();
  await classes.add("8A", ["Jan", "Ala"]);
  const draft = await classes.editByKeyboard("8A");
  await draft.expectOpen();
  await draft.correctPupil("Jan", "Janek");
  const other = new ClassesPage(await context.newPage());
  await other.open();
  const winner = await other.editByKeyboard("8A");
  await winner.expectOpen();
  await winner.correctPupil("Jan", "Janusz");
  await winner.submitDraft();
  await winner.expectClosed();
  await page.bringToFront();
  await draft.saveName("8B");
  await expect(page.getByTestId("workspace-dialog").getByTestId("form-message")).toContainText(
    "innej karcie",
  );
  await draft.expectName("8B");
  await expect(page.getByTestId("roster-pupil").first()).toHaveValue("Janek");
  await workspace.reload();
  await classes.launchLosikByKeyboard("8A");
  await expect(page.getByTestId("roster-summary")).toContainText("8A");
  await page.getByTestId("attendance-open").click();
  await expect(page.getByTestId("attendance-name")).toHaveText(["Janusz", "Ala"]);
});

test("a failed class write keeps all inputs for retry", async ({ page, classes, workspace }) => {
  await classes.open();
  await classes.add("5C", ["Jan", "Ala"]);
  const editor = await classes.editByKeyboard("5C");
  await editor.expectOpen();
  await editor.correctPupil("Jan", "Janek");
  await failNextWrite(page);
  await editor.saveName("5D");
  await expect(page.getByTestId("workspace-dialog").getByTestId("form-message")).toContainText(
    "Nie udało się",
  );
  await editor.expectName("5D");
  await expect(page.getByTestId("roster-pupil").first()).toHaveValue("Janek");
  await editor.submitDraft();
  await editor.expectClosed();
  await workspace.reload();
  await classes.launchLosikByKeyboard("5D");
  await page.getByTestId("attendance-open").click();
  await expect(page.getByTestId("attendance-name")).toHaveText(["Janek", "Ala"]);
});

test("reordering a class retains the absent pupil and guests until Nowa lekcja", async ({
  page,
  classes,
  workspace,
  losik,
}) => {
  await classes.open();
  await classes.add("6A", ["Adam", "Ela"]);
  await classes.launchLosikByKeyboard("6A");
  const attendance = await losik.chooser.openAttendance();
  await attendance.markAbsent("Adam");
  await attendance.draftGuest("Iga");
  await attendance.save();
  await classes.open();
  const editor = await classes.editByKeyboard("6A");
  await editor.expectOpen();
  const position = page.getByLabel("Pozycja: Ela");
  await position.fill("1");
  await position.press("Enter");
  await expect(page.getByTestId("roster-pupil").first()).toHaveValue("Ela");
  await editor.correctPupil("Adam", "Adaś");
  await editor.submitDraft();
  await editor.expectClosed();
  await workspace.reload();
  await classes.launchLosikByKeyboard("6A");
  const next = await losik.chooser.openAttendance();
  await expect(page.getByTestId("attendance-name")).toHaveText(["Ela", "Adaś", "Iga"]);
  await next.expectPresence("Adaś", false);
  await page.getByRole("button", { name: "Nowa lekcja", exact: true }).click();
  await next.save();
  await workspace.reload();
  await classes.open();
  await classes.launchLosikByKeyboard("6A");
  const reset = await losik.chooser.openAttendance();
  await expect(page.getByTestId("attendance-name")).toHaveText(["Ela", "Adaś"]);
  await reset.expectPresence("Adaś", true);
});

test("a quick list survives reload and naming frees its tool slot", async ({
  page,
  workspace,
  losik,
  sklady,
}) => {
  await losik.open();
  const editor = await losik.chooser.startNew();
  await editor.draftRoster(["Ola", "Jan"]);
  await editor.submitDraft();
  await editor.expectClosed();
  await workspace.reload();
  await losik.expectPresentStudents(["Ola", "Jan"]);
  await page.getByTestId("roster-summary").click();
  await page.getByRole("button", { name: "Nazwij listę" }).click();
  await page.getByLabel("Nazwa listy").fill("Kółko");
  await page.getByRole("button", { name: "Zapisz listę" }).click();
  await expect(page.getByTestId("workspace-dialog")).toBeHidden();
  await workspace.reload();
  const next = await losik.chooser.startNew();
  await next.draftRoster(["Ada", "Ala"]);
  await next.submitDraft();
  await next.expectClosed();
  await workspace.reload();
  await losik.expectPresentStudents(["Ada", "Ala"]);
  await page.getByTestId("roster-summary").click();
  await page.getByTestId("roster-class-select").selectOption({ label: "Kółko" });
  await losik.expectPresentStudents(["Ola", "Jan"]);
  await sklady.open();
  await expect(page.getByTestId("roster-class-option").filter({ hasText: "Kółko" })).toHaveCount(0);
});
