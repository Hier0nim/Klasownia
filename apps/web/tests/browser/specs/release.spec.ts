import { expect } from "@playwright/test";
import { test as base } from "../fixtures/journey-test.ts";

const web = "https://klasownia.pl";
const api = "https://api.klasownia.pl";

// Serve the checked dist under its public origin. Never forward a request to the network.
const test = base.extend<{ requests: string[] }>({
  requests: async ({ context }, use) => {
    const requests: string[] = [];
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === web) {
        return route.fulfill({
          path: url.pathname === "/" ? "dist/index.html" : `dist${url.pathname}`,
        });
      }
      requests.push(url.href);
      return route.fulfill({
        status: 503,
        headers: { "Access-Control-Allow-Origin": web, "Access-Control-Allow-Credentials": "true" },
      });
    });
    await use(requests);
  },
});

test.use({ serviceWorkers: "block" });

test("the release waits for the teacher to start pairing", async ({
  page,
  workspace,
  requests,
}) => {
  await page.goto(web);
  const dialog = await workspace.openDataByKeyboard();
  expect(requests).toEqual([]);
  if (!process.env.GITHUB_ACTIONS && process.env.VITE_SYNC_API_ORIGIN !== api) {
    await dialog.expectNoSyncActions();
    return;
  }
  await Promise.all([page.waitForResponse(`${api}/**`), dialog.startPairing()]);
  expect(requests).toEqual([`${api}/api/auth/csrf`]);
});
