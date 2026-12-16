import { readdir } from "node:fs/promises";
import type { createBackup } from "../../../src/app/backup.ts";
import { expect } from "@playwright/test";
import { classBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/offline-test.ts";

test("the school reopens offline and retains the edited roster across browser restarts", async ({
  school,
}) => {
  test.slow(); // Three launches of a persistent browser profile.
  await school.workspace.open(classBackup("6A"));
  const offline = await school.restartOffline();
  await offline.classes.open();
  await offline.classes.expectDirectory(["6A"]);
  await offline.classes.rename("6A", "6B");
  await offline.classes.expectDirectory(["6B"]);

  const reopened = await school.restartOffline();
  await reopened.workspace.open();
  const saved: ReturnType<typeof createBackup> = JSON.parse(
    await reopened.workspace.downloadBackup(),
  );
  const expected: ReturnType<typeof createBackup> = JSON.parse(classBackup("6B"));
  expect(saved.workspace).toEqual(expected.workspace);
  expect(saved.ocenomat).toEqual(expected.ocenomat);
});

test("only static build files enter the school cache", async ({ school }) => {
  await school.workspace.open();
  const { cached, anonymous } = await school.cachedAfterRequests([
    "/api/health",
    "./api/account",
    "./auth/callback?code=example",
    "./uploads/example.svg",
    "./?token=example",
    "./favicon.svg?token=example",
  ]);
  const assets = await readdir("dist/assets");
  const expected = [
    "/school/",
    ...assets.map((file) => `/school/assets/${file}`),
    "/school/favicon.svg",
  ].sort();
  expect(cached).toEqual(expected);
  expect(anonymous).toEqual(expected);
});

test("a retained worker follows an online rollback but falls back on a server error", async ({
  school,
}) => {
  await school.workspace.open(classBackup("6A"));
  await school.classes.open();
  expect(await school.reloadWithEntry("rollback")).toBe("rollback");
  expect(await school.reloadWithEntry("unavailable")).toBeUndefined();
  await school.classes.expectDirectory(["6A"]);
  await school.evictEntry();
  expect(await school.reloadWithEntry("rollback")).toBe("rollback");
});
