import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base, type BrowserContext } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { ClassesPage } from "../../classes/browser/classes-page.ts";
import { WorkspacePage } from "../../support/browser/workspace-page.ts";

type Session = { classes: ClassesPage; workspace: WorkspacePage };
type Entry = "rollback" | "unavailable";
type School = Session & {
  reloadWithEntry: (entry: Entry) => Promise<string | undefined>;
  evictEntry: () => Promise<void>;
  restartOffline: () => Promise<Session>;
  cachedAfterRequests: (paths: string[]) => Promise<{ cached: string[]; anonymous: string[] }>;
};

/** Restart the whole browser on the same profile, with the origin shut down. */
export const test = base.extend<{ school: School }>({
  school: async ({ playwright, browserName, launchOptions, channel }, use) => {
    const profile = await mkdtemp(join(tmpdir(), "klasownia-school-"));
    let context: BrowserContext | undefined;
    let server: PreviewServer | undefined;
    let entry: Entry | undefined;
    const anonymousPrecache: string[] = [];
    let workerRequestedWithCookie = false;
    try {
      server = await preview({
        base: "/school/",
        plugins: [
          {
            name: "school-deploy",
            configurePreviewServer(server) {
              server.middlewares.use((request, response, next) => {
                const path = request.url;
                if (path === "/school/shell.js" && request.headers.cookie)
                  workerRequestedWithCookie = true;
                if (workerRequestedWithCookie && path && !request.headers.cookie)
                  anonymousPrecache.push(path);
                if (path === "/school/") {
                  if (entry) {
                    response.writeHead(entry === "rollback" ? 200 : 503, {
                      "Content-Type": "text/html",
                      "Cache-Control": "no-store",
                      "X-Entry": entry,
                    });
                    response.end("<!doctype html><title>Standalone</title>");
                    return;
                  }
                  response.setHeader(
                    "Set-Cookie",
                    "school-marker=present; Path=/school/; HttpOnly",
                  );
                }
                next();
              });
            },
          },
        ],
        preview: { port: 0, headers: { "Cache-Control": "no-store" } },
      });
      const baseURL = server.resolvedUrls!.local[0];
      async function launch() {
        context = await playwright[browserName].launchPersistentContext(profile, {
          ...launchOptions,
          channel,
          baseURL,
        });
        const page = context.pages()[0] ?? (await context.newPage());
        return { page, classes: new ClassesPage(page), workspace: new WorkspacePage(page) };
      }
      const { page, classes, workspace } = await launch();
      const ready = () =>
        page.evaluate(async () => {
          await navigator.serviceWorker.ready;
        });
      await use({
        classes,
        workspace,
        async reloadWithEntry(replacement) {
          await ready();
          entry = replacement;
          const response = await page.reload();
          return response?.headers()["x-entry"];
        },
        async evictEntry() {
          await page.evaluate(async () => {
            for (const name of await caches.keys())
              await (await caches.open(name)).delete("/school/");
          });
        },
        async restartOffline() {
          if (server?.httpServer.listening) {
            await ready();
            await server.close();
          }
          await context!.close();
          return launch();
        },
        async cachedAfterRequests(paths) {
          await ready();
          const anonymous = [...anonymousPrecache].sort();
          await page.reload();
          const cached = await page.evaluate(async (paths) => {
            if (!navigator.serviceWorker.controller) throw new Error("Uncontrolled page");
            for (const path of paths) await fetch(path);
            const urls = [];
            for (const name of await caches.keys()) {
              const cache = await caches.open(name);
              for (const request of await cache.keys()) urls.push(request.url);
            }
            return urls.sort().map((url) => url.replace(location.origin, ""));
          }, paths);
          return { cached, anonymous };
        },
      });
    } finally {
      await context?.close();
      if (server?.httpServer.listening) await server.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
});
