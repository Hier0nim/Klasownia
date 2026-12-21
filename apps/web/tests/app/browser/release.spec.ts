import { expect } from "@playwright/test";
import { test as base } from "../../support/browser/journey-test.ts";

const web = "https://klasownia.pl";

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

test("the release opens local backups without contacting the API", async ({
  page,
  workspace,
  requests,
}) => {
  await page.goto(web);
  await expect(page.getByTestId("launcher")).toBeVisible();
  await expect(page.getByTestId("save-warning")).toHaveCount(0);
  const dialog = await workspace.openDataByKeyboard();
  await expect(page.getByTestId("backup-download")).toBeEnabled();
  await expect(page.getByTestId("backup-choose-file")).toBeEnabled();
  await dialog.expectNoSyncActions();
  expect(requests).toEqual([]);
});
