import { expect } from "@playwright/test";
import { test } from "../fixtures/sync-test.ts";
import { classBackup, scoredGameBackup } from "../data/backup-data.ts";

test("explicit pairing and upload share a live score, then replay an offline point once", async ({
  laptop,
  phone,
}) => {
  test.setTimeout(75000);
  const lesson = JSON.parse(scoredGameBackup("live", { id: "cup", name: "Puchar" }));
  lesson.workspace.game.score = true;
  lesson.workspace.game.matches[0].clock.ends = 0;
  Object.assign(lesson.workspace.timer, {
    mode: "interval",
    work: 0,
    workSeconds: 4,
    clock: { seconds: 4, left: 4, ends: 0 },
    sound: false,
  });
  await laptop.workspace.open(JSON.stringify(lesson));
  await phone.workspace.open();
  expect(laptop.requests() + phone.requests()).toBe(0);
  const pin = await laptop.sync.requestPairing();
  const comparison = await phone.sync.join(pin, undefined, true);
  expect(await laptop.sync.comparison()).toBe(comparison);
  expect(laptop.uploads() + phone.uploads()).toBe(0);
  await laptop.sync.approve();
  await phone.sync.expectWaiting();
  expect(laptop.uploads() + phone.uploads()).toBe(0);
  await laptop.sync.enter("upload");
  await phone.sync.expectStatus("confirmed");
  expect(phone.uploads()).toBe(0);
  expect(laptop.uploads()).toBe(1);
  await laptop.timer.open();
  await phone.timer.open();
  await laptop.timer.start();
  await phone.timer.expectRunning();
  await phone.jumpClock();
  await laptop.timer.expectRest(1, 3);
  await phone.timer.expectRest(1, 3);
  await phone.sync.expectStatus("confirmed");
  await laptop.sync.expectStatus("confirmed");
  expect(phone.timerWrites() + laptop.timerWrites()).toBeLessThanOrEqual(3);
  await laptop.game.open();
  await phone.game.open();
  const home = laptop.game.followFirstCourt(),
    away = phone.game.followFirstCourt();
  await away.expectHomeScore(2);
  await home.scoreHomePoint();
  await away.expectHomeScore(3);
  await phone.offline();
  await phone.saveOffline(() => away.scoreHomePoint());
  await phone.sync.expectStatus("offline");
  await phone.workspace.reload();
  await away.expectHomeScore(4);
  const attempts = await phone.loseScoreReply();
  await phone.reconnect();
  await phone.sync.expectStatus("confirmed");
  await home.expectHomeScore(4);
  const bodies = await attempts();
  expect(bodies.length).toBeGreaterThanOrEqual(2);
  expect(new Set(bodies).size).toBe(1);
  await phone.offline();
  await laptop.offline();
  await phone.saveOffline(() => away.scoreHomePoint());
  await laptop.saveOffline(() => home.scoreHomePoint());
  await away.expectHomeScore(5);
  await home.expectHomeScore(5);
  await Promise.all([phone.reconnect(), laptop.reconnect()]);
  await laptop.sync.expectStatus("confirmed");
  await phone.sync.expectStatus("confirmed");
  await home.expectHomeScore(6);
  await away.expectHomeScore(6);
});

test("recover once, replace the key, sign out offline and revoke another device", async ({
  laptop,
  phone,
  third,
}) => {
  test.setTimeout(65000);
  await laptop.workspace.open(classBackup("Wspólna"));
  await phone.workspace.open(classBackup("Lokalna"));
  await phone.sync.join(await laptop.sync.requestPairing(), "Tablet w klasie");
  await laptop.sync.approve();
  await laptop.sync.cancelAndResume();
  await laptop.sync.enter("upload");
  await phone.sync.enter("switch");
  await phone.sync.renameDevice(true, "Tablet w klasie", "  Telefon  ");
  await laptop.sync.renameDevice(false, "Telefon", "Telefon służbowy");
  await phone.sync.renameDevice(true, "Telefon służbowy", "");
  const keyName = /^klasownia(?: ?\(\d+\))?\.key$/;
  const key = await laptop.sync.downloadKey();
  expect(key.suggestedFilename()).toMatch(keyName);
  await third.workspace.open();
  await third.sync.recover(key, "klasownia.klucz.klucz");
  await third.sync.expectStatus("confirmed");
  const replacement = await third.sync.downloadKey();
  expect(replacement.suggestedFilename()).toMatch(keyName);
  await phone.offline();
  await phone.timer.open();
  await phone.saveOffline(() => phone.timer.start());
  await phone.workspace.open();
  await phone.sync.signOutWithPending();
  await phone.workspace.reload();
  await phone.sync.expectLocal();
  expect(JSON.parse(await phone.workspace.downloadBackup()).workspace.classes[0].name).toBe(
    "Lokalna",
  );
  expect(await phone.logoutOnReconnect()).toBe(204);
  await phone.sync.recover(key);
  await phone.sync.expectRefusal();
  const draft = await third.timer.open();
  await draft.draftWorkSeconds(7);
  await laptop.sync.revokeOther();
  await third.sync.discardAfterRevocation();
});

test("restore fences queued delivery in a second tab while another device is offline", async ({
  laptop,
  phone,
}) => {
  test.setTimeout(65000);
  const data = JSON.parse(classBackup("Przed"));
  data.workspace.classes = [];
  await laptop.workspace.open(JSON.stringify(data));
  await phone.workspace.open();
  await phone.sync.join(await laptop.sync.requestPairing());
  await laptop.sync.approve();
  await laptop.sync.enter("upload");
  await phone.sync.expectStatus("confirmed");
  await phone.classes.open();
  await laptop.game.open();
  await laptop.offline();
  await laptop.sync.expectStatus("offline");
  await laptop.saveOffline(() => laptop.game.quickMatch("keyboard"));
  await laptop.groups.open();
  await laptop.saveOffline(() => laptop.groups.switchMode("size"));
  await laptop.saveOffline(() => laptop.groups.setTeamCount(5));
  await laptop.classes.open();
  await laptop.classes.add("Przed", ["Ala"]);
  await laptop.reconnect();
  await laptop.sync.expectStatus("confirmed");
  await phone.sync.expectStatus("confirmed");
  await phone.classes.expectClassVisible("Przed");
  await phone.groups.open();
  await phone.groups.expectQuantity(5);
  await phone.game.open();
  await phone.game.expectSingleMatch(4);
  await laptop.lockers.open();
  await phone.lockers.open();
  await phone.sync.expectStatus("confirmed");
  await (await phone.lockers.revealDoor(2, "mouse")).close();
  await laptop.lockers.expectDoors({ opened: 2, closed: 0 });
  await laptop.offline();
  await laptop.sync.expectStatus("offline");
  await laptop.lockers.startNewRound();
  await laptop.lockers.expectDoors({ opened: 0, closed: 2 });
  await (await laptop.lockers.revealDoor(1, "keyboard")).close();
  await laptop.lockers.reload();
  await laptop.lockers.expectDoors({ opened: 1, closed: 1 });
  await laptop.reconnect();
  await laptop.sync.expectStatus("confirmed");
  await phone.lockers.expectDoors({ opened: 1, closed: 1 });
  await laptop.workspace.open();
  await phone.offline();
  await phone.timer.open();
  await phone.saveOffline(() => phone.timer.start());
  await phone.sync.expectStatus("offline");
  await phone.workspace.open();
  const tab = await laptop.anotherTab();
  await tab.classes.open();
  await tab.classes.expectClassVisible("Przed");
  const draft = await tab.timer.open();
  await draft.draftWorkSeconds(7);
  await laptop.sync.expectLogoutBlocked();
  await draft.expectWorkSeconds(7);
  const backup = await laptop.workspace.openDataByKeyboard();
  await backup.reviewRestore(classBackup("Po"));
  await backup.expectRestoreBlocked();
  await backup.closeByEscape();
  await draft.expectWorkSeconds(7);
  await draft.draftWorkSeconds(0);
  await tab.classes.open();
  await laptop.sync.expectStatus("confirmed");
  await laptop.workspace.restoreBackup(classBackup("Po"));
  await tab.classes.expectClassVisible("Po");
  await laptop.sync.expectStatus("confirmed");
  await phone.reconnect();
  await phone.sync.expectStatus("attention");
  await phone.sync.refresh();
  const local = await phone.sync.rejectedAtLogout();
  expect(local.classes[0].name).toBe("Przed");
  expect(local.timer.clock.ends).toBeGreaterThan(0);
  expect(JSON.parse(await phone.workspace.downloadBackup()).workspace.classes[0].name).toBe("Po");
  expect(laptop.errors).toEqual([]);
});

test("a changed local save needs confirmation and an interrupted upload cannot replace start empty", async ({
  laptop,
  phone,
}) => {
  test.setTimeout(50000);
  await laptop.workspace.open(classBackup("Pierwsza"));
  await phone.workspace.open(classBackup("Na telefonie"));
  await phone.sync.join(await laptop.sync.requestPairing());
  await laptop.loseApprovalReply();
  await laptop.sync.resumeLostApproval();
  const tab = await laptop.anotherTab();
  await tab.workspace.open(classBackup("Druga"));
  await laptop.sync.expectUploadNotCompleted();
  expect(laptop.uploads()).toBe(0);
  await laptop.interruptUpload();
  await laptop.sync.expectUploadNotCompleted();
  await laptop.sync.cancelAndResume();
  await laptop.sync.enter("empty");
  expect(JSON.parse(await laptop.workspace.downloadBackup()).workspace.classes).toEqual([]);
  await phone.sync.cancelAndLogout();
  expect(await phone.logoutOnReconnect()).toBe(204);
  expect(laptop.errors).toEqual([]);
});

test("same-pupil rejection preserves the rejected copy and a sibling's independent queued rename", async ({
  laptop,
  phone,
}) => {
  test.setTimeout(65000);
  const data = JSON.parse(classBackup("6A"));
  data.workspace.classes[0].students.push({ id: "jan", name: "Jan" });
  await laptop.workspace.open(JSON.stringify(data));
  await phone.workspace.open();
  await phone.sync.join(await laptop.sync.requestPairing());
  await laptop.sync.approve();
  await laptop.sync.enter("upload");
  await phone.sync.expectStatus("confirmed");
  await phone.classes.open();
  await laptop.classes.open();
  await phone.offline();
  async function rename(device: typeof laptop, old: string, name: string) {
    const editor = await device.classes.editSummary("6A");
    await editor.expectOpen();
    await editor.correctPupil(old, name);
    await editor.submitDraft();
    await editor.expectClosed();
  }
  await rename(phone, "Ala", "Ola");
  await rename(phone, "Ola", "Ula");
  await rename(phone, "Jan", "Adam");
  await rename(phone, "Adam", "Piotr");
  await laptop.sync.expectStatus("confirmed");
  await rename(laptop, "Ala", "Ewa");
  await laptop.sync.expectStatus("confirmed");
  await phone.reconnect();
  await phone.sync.expectStatus("rejected");
  await phone.workspace.open();
  await phone.sync.expectStatus("rejected");
  const rejected = await phone.sync.rejectedAtLogout();
  expect(rejected.classes[0].students[0].name).toBe("Ula");
  const accepted = JSON.parse(await phone.workspace.downloadBackup()).workspace.classes[0].students;
  expect(accepted.map((p: { name: string }) => p.name)).toEqual(["Ewa", "Piotr"]);
});

test("one data dialog clears pairing codes and keeps backup available after Back", async ({
  phone,
}) => {
  const advance = await phone.mockAuthTimers();
  await phone.workspace.open();
  await phone.sync.limitedPairing();
  await advance(4);
  const code = await phone.sync.requestPairing();
  expect(code).toBe("001234");
  await phone.sync.expectPinTime("1:05");
  await advance(5);
  await phone.sync.expectPinTime("1:00");
  await phone.sync.backFromPin();
  await phone.sync.enterCodeAndDismiss(code);
  const calls = await phone.authCalls();
  expect(calls.at(-1)).toEqual({
    path: "/api/auth/pairing/cancel",
    body: { invitationId: expect.any(String) },
  });
  await phone.sync.requestPairing();
  await phone.sync.reissue("003456");
  expect((await phone.authCalls()).slice(-2).map((call) => call.path)).toEqual([
    "/api/auth/pairing/cancel",
    "/api/auth/pairing/start",
  ]);
  await advance(65);
  await phone.sync.expectPairingEnded();
  expect(phone.uploads()).toBe(0);
  expect(phone.errors).toEqual([]);
});

test("a timer draft keeps its fields and permits download but not restore or sign-in", async ({
  laptop,
}) => {
  const settings = await laptop.timer.open();
  await settings.draftWorkSeconds(7);
  const dialog = await laptop.workspace.openDataByKeyboard();
  await dialog.expectDraftProtected();
  await dialog.closeByEscape();
  await settings.expectWorkSeconds(7);
  expect(laptop.requests()).toBe(0);
});

test("the phone menu protects unsaved locker edits from workspace changes", async ({ phone }) => {
  await phone.workspace.open(classBackup("Klasa"));
  await phone.lockers.open();
  const editor = await phone.lockers.editCurrentSet();
  await editor.draftName("Wersja robocza");
  const dialog = await editor.menu.openBackup();
  await dialog.expectDraftProtected();
  const copy = JSON.parse(await dialog.download("backup"));
  expect(copy.ocenomat.machines[0].name).toBe("Ułamki");
  await editor.menu.expectClosedWithTriggerFocused();
  await editor.expectName("Wersja robocza");
  expect(phone.requests()).toBe(0);
});

test("email retry survives Back and OTP expiry keeps the focused input stable", async ({
  laptop,
}) => {
  const advance = await laptop.mockAuthTimers();
  await laptop.workspace.open();
  await laptop.sync.limitedEmail("timer@example.invalid");
  await advance(3);
  await laptop.sync.changeLimitedAddress("TIMER@example.invalid", "other@example.invalid");
  await laptop.sync.requestEmailCode();
  await laptop.sync.expectOtpTime("1:05");
  await advance(6);
  await laptop.sync.expectOtpTime("0:59");
  await advance(59);
  await laptop.sync.expectOtpExpired();
  await laptop.sync.resend();
  await laptop.sync.expectOtpTime("1:05");
  await laptop.sync.changeAddress("new@example.invalid", "Tablet");
  await laptop.sync.pasteOtp("012 345");
  const attempts = (await laptop.authCalls()).filter((call) => call.path.endsWith("/verify"));
  expect(attempts.map((call) => call.body)).toEqual([
    { id: expect.any(String), code: "012345", deviceName: "Tablet" },
  ]);
  expect(laptop.requests()).toBe(0);
});

test("a public invitation requires a request and a refused device stays local", async ({
  phone,
}) => {
  const advance = await phone.mockAuthTimers();
  const invitationId = "250f13b9-f845-4ee2-8437-f216d81ee431";
  await phone.sync.openInvitation(invitationId);
  expect(await phone.authCalls()).toEqual([]);
  expect(await phone.sync.joinInvitation("Telefon")).toBe("004321");
  expect(await phone.authCalls()).toEqual([
    { path: "/api/auth/pairing/join", body: { invitationId, deviceName: "Telefon" } },
  ]);
  await advance(5);
  await phone.sync.expectPairingEnded();
  expect(phone.uploads()).toBe(0);
});

test("the origin rejects a different comparison without granting access", async ({ laptop }) => {
  const advance = await laptop.mockAuthTimers("pending");
  await laptop.workspace.open();
  await laptop.sync.limitedPairing();
  await advance(4);
  expect(await laptop.sync.requestPairing()).toBe("001234");
  await advance(5);
  expect(await laptop.sync.comparison()).toBe("004321");
  await laptop.sync.reject();
  const calls = await laptop.authCalls();
  expect(calls.at(-1)).toEqual({
    path: "/api/auth/pairing/cancel",
    body: calls.find((call) => call.path.endsWith("/pending"))?.body,
  });
  expect(laptop.requests()).toBe(0);
});

test("cancelling the comparison withdraws only the current request", async ({ phone }) => {
  const advance = await phone.mockAuthTimers();
  await phone.sync.openInvitation("250f13b9-f845-4ee2-8437-f216d81ee431");
  await phone.sync.joinInvitation("");
  await phone.sync.cancelComparison();
  await advance(70);
  expect(await phone.authCalls()).toEqual([
    { path: "/api/auth/pairing/join", body: expect.objectContaining({ deviceName: "" }) },
    { path: "/api/auth/pairing/cancel", body: { requestId: expect.any(String) } },
  ]);
});

test("late approval completes before the owner signs out without uploading", async ({ phone }) => {
  const advance = await phone.mockAuthTimers("late");
  await phone.sync.openInvitation("250f13b9-f845-4ee2-8437-f216d81ee431");
  await phone.sync.joinInvitation("Telefon");
  await advance(5);
  await phone.sync.expectWaiting();
  await advance(5);
  await phone.sync.expectSessionEnded();
  await advance(10);
  expect((await phone.authCalls()).map((call) => call.path)).toEqual([
    "/api/auth/pairing/join",
    "/api/auth/pairing/complete",
    "/api/sync/",
    "/api/sync/",
  ]);
  expect(phone.uploads()).toBe(0);
});

test("a conflicting join recovers the cookie session without sharing the local save", async ({
  phone,
}) => {
  await phone.mockAuthTimers("session");
  await phone.workspace.open(classBackup("Na urządzeniu"));
  await phone.sync.openInvitation("250f13b9-f845-4ee2-8437-f216d81ee431");
  expect(await phone.authCalls()).toEqual([]);
  await phone.sync.resumeConflictingSession();
  expect((await phone.authCalls()).map((call) => call.path)).toEqual([
    "/api/auth/pairing/join",
    "/api/sync/",
    "/api/sync/",
  ]);
  expect(phone.uploads()).toBe(0);
});

test("a device limit consumes the OTP and requires another code", async ({ laptop }) => {
  const advance = await laptop.mockAuthTimers("full");
  await laptop.workspace.open();
  await laptop.sync.limitedEmail("full@example.invalid");
  await advance(3);
  await laptop.sync.requestEmailCode();
  await laptop.sync.expectNewChallengeRequired("012345");
  expect(laptop.requests()).toBe(0);
});
