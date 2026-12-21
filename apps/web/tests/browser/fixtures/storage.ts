import type { Page } from "@playwright/test";

/** Database targeted by the legacy browser regression fixtures. */
const databaseName = "klasownia-app";

/** Read the committed revision independently of the visible game. */
export async function revision(page: Page) {
  return page.evaluate(
    (name) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction("snapshots").objectStore("snapshots").get("revision");
          read.onsuccess = () => resolve(read.result);
          read.onerror = () => reject(read.error);
          db.close();
        };
      }),
    databaseName,
  );
}

/** Keep a conflicting transaction active until the test releases it. */
export function holdWrites(page: Page) {
  return page.evaluateHandle(
    (name) =>
      new Promise<() => void>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const store = db.transaction("snapshots", "readwrite").objectStore("snapshots");
          let held = true;
          function keepAlive() {
            if (held) store.count().onsuccess = keepAlive;
          }
          keepAlive();
          db.close();
          resolve(() => {
            held = false;
          });
        };
      }),
    databaseName,
  );
}
