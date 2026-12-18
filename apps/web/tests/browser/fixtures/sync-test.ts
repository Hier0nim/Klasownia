import { authTimers } from "./auth-timers.ts";
import { OcenomatPage } from "../pages/ocenomat-page.ts";
import { ClassesPage } from "../pages/classes-page.ts";
import { CykPage } from "../pages/cyk-page.ts";
import {
  test as base,
  type Page,
  type Browser,
  type BrowserContextOptions,
} from "@playwright/test";
import { WorkspacePage } from "../pages/workspace-page.ts";
import { SkladyPage } from "../pages/sklady-page.ts";
import { GramyPage } from "../pages/gramy-page.ts";
import { SyncDialog } from "../components/sync-dialog.ts";

function device(page: Page) {
  const context = page.context();
  const errors: string[] = [];
  context.on("weberror", (event) => errors.push(event.error().name));
  let timerWrites = 0,
    requests = 0,
    uploads = 0;
  context.on("request", (request) => {
    if (request.url().includes("/api/")) requests++;
    if (request.method() === "POST" && request.url().endsWith("/api/sync/teaching/cyk/command"))
      timerWrites++;
    if (request.url().includes("/api/sync/teaching/initial-upload")) uploads++;
  });
  return {
    workspace: new WorkspacePage(page),
    errors,
    ...authTimers(page),
    async anotherTab() {
      const tab = await context.newPage();
      return {
        workspace: new WorkspacePage(tab),
        classes: new ClassesPage(tab),
        timer: new CykPage(tab),
      };
    },
    async interruptUpload() {
      await page.evaluate(() => {
        const original = window.fetch;
        window.fetch = async (input, init) => {
          if (typeof input === "string" && input.includes("/api/sync/teaching/initial-upload?")) {
            window.fetch = original;
            throw new TypeError("Interrupted before send");
          }
          return original(input, init);
        };
      });
    },
    sync: new SyncDialog(page),
    game: new GramyPage(page),
    groups: new SkladyPage(page),
    classes: new ClassesPage(page),
    timer: new CykPage(page),
    lockers: new OcenomatPage(page),
    timerWrites: () => timerWrites,
    async jumpClock() {
      await page.evaluate(() => {
        const original = Date.now;
        Date.now = () => original() + 12500;
      });
    },
    async loseApprovalReply() {
      await page.evaluate(() => {
        const original = window.fetch;
        window.fetch = async (input, init) => {
          const response = await original(input, init);
          if (response.ok && response.url.endsWith("/auth/pairing/approve"))
            throw new TypeError("Lost response");
          return response;
        };
      });
    },
    async logoutOnReconnect() {
      const logout = page.waitForResponse(
        (response) => response.url().endsWith("/api/auth/logout"),
        { timeout: 22000 },
      );
      await context.setOffline(false);
      return (await logout).status();
    },
    requests: () => requests,
    uploads: () => uploads,
    offline: async () => {
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await context.setOffline(true);
    },
    reconnect: () => context.setOffline(false),
    async saveOffline(edit: () => Promise<void>) {
      // "offline" predates the click. Only the post-commit channel proves durability.
      const commit = await page.evaluateHandle(() => {
        const channel = new BroadcastChannel("klasownia-storage");
        const saved = new Promise<void>((resolve) => {
          channel.onmessage = (event) => {
            if (event.data !== "saved") return;
            channel.close();
            resolve();
          };
        });
        return { saved };
      });
      try {
        await edit();
        await commit.evaluate(({ saved }) => saved);
      } finally {
        await commit.dispose();
      }
    },
    async loseScoreReply() {
      // BiDi does not expose POST data on every route. Drop only the response after a real commit.
      const calls = await page.evaluateHandle(() => {
        const bodies: string[] = [];
        const original = window.fetch;
        window.fetch = async (input, init) => {
          if (
            typeof input !== "string" ||
            !input.endsWith("/api/sync/teaching/gramy/score") ||
            typeof init?.body !== "string"
          )
            return original(input, init);
          bodies.push(init.body);
          const response = await original(input, init);
          if (response.ok && bodies.length === 1) throw new TypeError("Lost response");
          return response;
        };
        return bodies;
      });
      return () => calls.jsonValue();
    },
  };
}
type Device = ReturnType<typeof device>;
/** Each device has its own cookies, storage, network state and tabs. */
async function withDevice(
  browser: Browser,
  use: (device: Device) => Promise<void>,
  options: BrowserContextOptions,
) {
  const context = await browser.newContext({ ...options, ignoreHTTPSErrors: true });
  try {
    await use(device(await context.newPage()));
  } finally {
    await context.close();
  }
}
export const test = base.extend<{ laptop: Device; phone: Device; third: Device }>({
  laptop: async ({ page }, use) => use(device(page)),
  third: async ({ browser, baseURL }, use) => withDevice(browser, use, { baseURL }),
  phone: async ({ browser, baseURL }, use) =>
    withDevice(browser, use, {
      baseURL,
      viewport: { width: 390, height: 840 },
      hasTouch: true,
    }),
});
