import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { ClassesPage } from "../../classes/browser/classes-page.ts";
import { CykPage } from "../../cyk/browser/cyk-page.ts";
import { GramyPage } from "../../gramy/browser/gramy-page.ts";
import { TeamEditor } from "../../gramy/browser/team-editor.ts";
import { LosikPage } from "../../losik/browser/losik-page.ts";
import { OcenomatPage } from "../../ocenomat/browser/ocenomat-page.ts";
import { SkladyPage } from "../../sklady/browser/sklady-page.ts";
import { WorkspacePage } from "../../support/browser/workspace-page.ts";
import { nativeRecords } from "../../support/browser/native-backup.ts";

/** Both devices have approved pairing. Neither has selected classroom data yet. */
export async function shareClassroom(page: Page, other: Page) {
  page.setDefaultTimeout(12000);
  other.setDefaultTimeout(12000);
  const classes = new ClassesPage(page);
  const remote = new ClassesPage(other);
  await page.bringToFront();
  // Keep the content valid and cross the HTTP size limit with trailing JSON whitespace.
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (input, init) => {
      if (!String(input).endsWith("/api/sync/replace")) return send(input, init);
      window.fetch = send;
      const body = await new Request(input, init).text();
      return send(input, { ...init, body: body.padEnd(16 * 1024 * 1024 + 1) });
    };
  });
  const [refused] = await Promise.all([
    page.waitForResponse("**/api/sync/replace"),
    page.getByTestId("sync-upload").click(),
  ]);
  expect(refused.status()).toBe(413);
  await expect(page.getByTestId("sync-message")).toContainText("za duża");
  const [copy] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("sync-local-export").click(),
  ]);
  expect(
    nativeRecords(await readFile(await copy.path(), "utf8"))("profile").length,
  ).toBeGreaterThan(0);
  await page.getByTestId("sync-upload").click();
  await expect(page.getByTestId("data-close")).toHaveCount(0);
  await other.bringToFront();
  // Observe native frames because Firefox may omit Playwright's websocket event.
  await other.addInitScript(() => {
    const hints: string[] = [];
    Object.assign(window, { hints });
    window.WebSocket = class extends WebSocket {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        if (!this.url.endsWith("/api/changes")) return;
        this.addEventListener("message", ({ data }) => {
          for (const frame of String(data).split("\x1e")) {
            if (!frame) continue;
            const message = JSON.parse(frame);
            if (message.type === 1 && message.arguments.length === 0) hints.push(message.target);
          }
        });
      }
    };
  });
  const hints = () => other.evaluate(() => (window as Window & { hints?: string[] }).hints ?? []);
  await other.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (input, init) => {
      const response = await send(input, init);
      if (!String(input).includes("/api/sync/pull?")) return response;
      window.fetch = send;
      const snapshot = await response.json();
      snapshot.records = snapshot.records.filter((row: { kind: string }) => row.kind !== "profile");
      return new Response(JSON.stringify(snapshot));
    };
  });
  await other.getByTestId("sync-switch").click({ timeout: 15000 });
  await expect(other.getByTestId("sync-message")).toBeVisible();
  expect(await other.evaluate(() => localStorage.getItem("klasownia-enrollment"))).toBeNull();
  await other.getByTestId("sync-switch").click();
  await expect(other.getByTestId("data-close")).toHaveCount(0);
  await remote.open();
  await remote.expectClassVisible("7B · przykład");
  await expect.poll(hints).toContain("ready");
  await classes.open();
  // Keep the browser's real upload and cookie handling. Lose only the first committed reply.
  const attempts = await page.evaluateHandle(() => {
    const send = window.fetch;
    const writes: { bytes: string; status: number }[] = [];
    window.fetch = async (input, init) => {
      if (!String(input).endsWith("/api/sync/write")) return send(input, init);
      const request = new Request(input, init);
      const bytes = await request.clone().text();
      const result = await send(request);
      writes.push({ bytes, status: result.status });
      if (writes.length === 1) throw new TypeError("Lost reply");
      window.fetch = send;
      return result;
    };
    return writes;
  });
  await classes.add("5A", ["Ola", "Piotr"]);
  await classes.expectClassVisible("5A");
  await expect.poll(hints).toContain("changed");
  await expect.poll(() => attempts.evaluate((rows) => rows.length), { timeout: 25000 }).toBe(2);
  const writes = await attempts.jsonValue();
  expect(writes[0].status).toBe(200);
  expect(writes[1]).toEqual(writes[0]);
  expect((await hints()).filter((hint) => hint === "changed")).toHaveLength(1);
  await attempts.dispose();
  await other.bringToFront();
  await expect(other.getByTestId("class-name").filter({ hasText: "5A" })).toHaveCount(1, {
    timeout: 25000,
  });

  await page.bringToFront();
  await page.context().setOffline(true);
  const local = new WorkspacePage(page);
  const losik = new LosikPage(page);
  await losik.open();
  await losik.draw();
  const sklady = new SkladyPage(page);
  await sklady.open();
  await sklady.draw();
  await sklady.expectDrawnTeams(4);
  const editor = await TeamEditor.openDivision(page);
  await editor.draftGuest(0, "Renata");
  await editor.save();
  expect((await sklady.expectDrawnTeams(4)).flat()).toContain("Renata");
  const gramy = new GramyPage(page);
  await gramy.open();
  await gramy.quickMatch("keyboard");
  await gramy.startGame();
  await page.getByTestId("court-add-point").first().click();
  await gramy.expectScores(1, 0);
  const ocenomat = new OcenomatPage(page);
  await ocenomat.open();
  for (const names of ["Klara Pierwsza\nAda", "Karol\nBasia"]) {
    const turns = await ocenomat.openTurnSettings();
    await page.getByTestId("locker-roster").selectOption("new:ocenomat");
    await page.getByTestId("roster-names").fill(names);
    await turns.attendance.save();
  }
  await (await ocenomat.revealDoor(1)).close();
  const cyk = new CykPage(page);
  const settings = await cyk.open();
  await settings.selectPreset(30);
  await cyk.start();
  await cyk.expectReading("00:29");
  await cyk.pause();
  await cyk.expectPaused();
  const saved = await local.downloadBackup();
  const expected = nativeRecords(saved);
  expect(expected("timer")[0].value.status).toBe("paused");
  const quickId = expected("quick").find((row) => row.target.tool === "ocenomat")?.value.groupId;
  expect(quickId).toBeTruthy();
  expect(expected("cabinet")[0].value.session?.rosterKey).toBe("class:" + quickId);
  expect(
    expected("profile")
      .filter((row) => row.target.groupId === quickId)
      .map((row) => row.value.displayName)
      .sort(),
  ).toEqual(["Basia", "Karol"]);
  expect(expected("profile").map((row) => row.value.displayName)).not.toContain("Klara Pierwsza");
  await local.reload();
  await cyk.expectPaused();
  await page.context().setOffline(false);
  await page.getByTestId("data-open").click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "confirmed", {
    timeout: 30000,
  });
  await page.getByTestId("data-close").click();
  await other.bringToFront();
  const remoteTimer = new CykPage(other);
  await remoteTimer.open();
  await remoteTimer.expectPaused();
  const receiving = new WorkspacePage(other);
  await receiving.open();
  await receiving.enableDarkTheme();
  await receiving.expectTheme("dark");
  await other.getByTestId("data-open").click({ timeout: 5000 });
  await expect(other.getByTestId("sync-status")).toHaveAttribute("data-state", "confirmed");
  await other.getByTestId("data-close").click();
  const actual = nativeRecords(await receiving.downloadBackup());
  for (const kind of [
    "timer",
    "draw",
    "division",
    "game",
    "cabinet",
    "quick",
    "profile",
    "session",
    "order",
  ] as const) {
    expect(actual(kind)).toEqual(expected(kind));
  }
  await remote.open();
  await remote.expectClassVisible("5A");
  await other.context().setOffline(true);
  await remote.rename("5A", "5B");
  await remote.expectClassVisible("5B");
  await page.bringToFront();
  await classes.open();
  await classes.rename("5A", "5C");
  await classes.expectClassVisible("5C");
  await page.getByTestId("data-open").click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "confirmed");
  await page.getByTestId("data-close").click();
  await other.bringToFront();
  await receiving.open();
  await other.context().setOffline(false);
  const enrollmentBefore = await other.evaluate(
    () => JSON.parse(localStorage.getItem("klasownia-enrollment") ?? "{}").enrollmentId,
  );
  await recover(other, "attention", "5B");
  await remote.open();
  await remote.expectClassVisible("5C");
  expect(
    await other.evaluate(
      () => JSON.parse(localStorage.getItem("klasownia-enrollment") ?? "{}").enrollmentId,
    ),
  ).not.toBe(enrollmentBefore);
  await remote.deleteByKeyboard("5C");
  await remote.expectDeleted("5C");
  await receiving.open();
  await page.bringToFront();
  await classes.expectClassVisible("7B · przykład");
  await expect(page.getByTestId("class-name").filter({ hasText: "5C" })).toHaveCount(0, {
    timeout: 25000,
  });
  await local.restoreBackup(saved);
  await classes.open();
  await classes.expectClassVisible("5A");
  await other.bringToFront();
  await recover(other, "generation");
  await receiving.expectTheme("dark");
  await remote.open();
  await remote.expectClassVisible("5A");
  await receiving.open();
}

async function recover(page: Page, state: "attention" | "generation", name?: string) {
  await page.getByTestId("data-open").click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", state, {
    timeout: 20000,
  });
  const refresh = page.getByTestId("sync-refresh");
  await expect(refresh).toBeDisabled();
  const [backup] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("sync-export-local").click(),
  ]);
  const rows = nativeRecords(await readFile(await backup.path(), "utf8"));
  if (name) expect(rows("name").map((row) => row.value.name)).toContain(name);
  await refresh.click();
  await expect(page.getByTestId("data-close")).toHaveCount(0);
}
