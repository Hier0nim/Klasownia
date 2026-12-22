import { test as base, expect, type Page } from "@playwright/test";
import { createServer } from "vite";

/** Serve the storage entry point only to these tests; it never enters the offline build. */
export const test = base.extend<{ openClassroom: (page: Page) => Promise<void> }>({
  openClassroom: async ({}, use) => {
    const server = await createServer({
      server: { host: "127.0.0.1", port: 0, hmr: false },
      logLevel: "error",
    });
    try {
      await server.listen();
      const origin = server.resolvedUrls?.local[0];
      if (!origin) throw new Error("Missing test server address");
      await use(async (page) => {
        await page.goto(new URL("tests/storage/browser/classroom.html", origin).href);
        await page.evaluate(async () => {
          await window.classroom;
        });
      });
    } finally {
      await server.close();
    }
  },
});
export { expect };
