import type { Page } from "@playwright/test";

/** Fail one put on the next write and let the next attempt use the original implementation. */
function failNextTablePut(page: Page, table?: string) {
  return page.evaluate((table) => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (table && this.name !== table) return original.apply(this, args);
      IDBObjectStore.prototype.put = original;
      throw new DOMException("Test write failure", "QuotaExceededError");
    };
  }, table);
}

/** Fail the next write to any table. */
export function failNextWrite(page: Page) {
  return failNextTablePut(page);
}

/** Fail the next write to a named IndexedDB object store. */
export function failNextWriteTo(page: Page, table: string) {
  return failNextTablePut(page, table);
}
