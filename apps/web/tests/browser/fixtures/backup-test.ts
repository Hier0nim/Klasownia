import type { Page } from "@playwright/test";
import { databaseName } from "../../../src/app/indexed-storage.ts";
import { test as base } from "./journey-test.ts";
import { WorkspacePage } from "../pages/workspace-page.ts";

export const test = base.extend<{
  otherTab: WorkspacePage;
  corruptTimer: (contents: string) => Promise<void>;
}>({
  otherTab: async ({ context }, use) => use(new WorkspacePage(await context.newPage())),
  corruptTimer: async ({ page }, use) => use((contents) => corruptTimer(page, contents)),
});

/** Damage the teaching data without changing its revision. */
async function corruptTimer(page: Page, contents: string) {
  await page.evaluate(
    ({ name, contents }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const database = open.result;
          const transaction = database.transaction("documents", "readwrite");
          transaction.oncomplete = () => {
            database.close();
            resolve();
          };
          transaction.onabort = () => {
            database.close();
            reject(transaction.error);
          };
          const store = transaction.objectStore("documents");
          const timer = store.get("timer");
          timer.onsuccess = () => store.put({ ...timer.result, contents });
        };
      }),
    { name: databaseName, contents },
  );
}
