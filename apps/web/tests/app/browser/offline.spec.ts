import { readdir } from "node:fs/promises";
import type { createBackup } from "../../../src/app/backup.ts";
import { expect } from "@playwright/test";
import { classBackup } from "../../support/browser/backup-data.ts";
import { test } from "./offline-test.ts";

test("the school opens offline and restores an edited backup in the current session", async ({
  school,
}) => {
  test.slow(); // Two launches of a persistent browser profile.
  await school.workspace.open();
  const offline = await school.restartOffline();
  await offline.workspace.open(classBackup("6A"));
  await offline.classes.open();
  await offline.classes.expectDirectory(["6A"]);
  await offline.classes.rename("6A", "6B");
  await offline.classes.expectDirectory(["6B"]);
  const saved: ReturnType<typeof createBackup> = JSON.parse(
    await offline.workspace.downloadBackup(),
  );
  expect(saved.workspace.classes.map((entry) => entry.name)).toEqual(["6B"]);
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
  await school.workspace.open();
  await school.classes.open();
  await school.classes.expectDirectory(["7B · przykład"]);
  expect(await school.reloadWithEntry("rollback")).toBe("rollback");
  expect(await school.reloadWithEntry("unavailable")).toBeUndefined();
  await school.classes.expectDirectory(["7B · przykład"]);
  await school.evictEntry();
  expect(await school.reloadWithEntry("rollback")).toBe("rollback");
});
