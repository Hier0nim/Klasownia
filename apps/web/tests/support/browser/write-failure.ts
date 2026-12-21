import type { Page } from "@playwright/test";

/** Fail one write and let the next attempt use the original browser implementation. */
export function failNextWrite(page: Page) {
  return page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      IDBObjectStore.prototype.put = original;
      throw new DOMException("Test write failure", "QuotaExceededError");
    };
  });
}
