import type { Page } from "@playwright/test";

/** Mock auth deadlines without changing teaching requests or sending email. */
export function authTimers(page: Page) {
  const context = page.context();
  return {
    async mockAuthTimers(
      scenario: "default" | "pending" | "session" | "late" | "full" = "default",
    ) {
      const start = Date.UTC(2026, 11, 9);
      await context.clock.install({ time: start - 1000 });
      await context.clock.pauseAt(start);
      await page.addInitScript((scenario) => {
        const workspaceId = "a8587119-cd65-48a5-b44d-1cd69d05a7ff";
        const deviceId = "072e382d-1f91-4bc3-8383-f4bdc67df45a";
        let reads = 0;
        let issued = 0;
        const calls: { path: string; body: unknown }[] = [];
        Object.assign(window, { authCalls: calls });
        const original = window.fetch;
        let firstEmail = true;
        let firstPairing = true;
        window.fetch = async (input, init) => {
          if (
            typeof input === "string" &&
            input.endsWith("/api/sync/") &&
            (scenario === "session" || scenario === "late")
          ) {
            calls.push({ path: "/api/sync/", body: null });
            if (scenario === "late" && ++reads > 1) return new Response(null, { status: 401 });
            return Response.json({
              workspaceId,
              generation: 0,
              cursor: 0,
              canInitialUpload: scenario === "session",
              emailLinked: false,
            });
          }
          if (typeof input !== "string" || !input.includes("/api/auth/"))
            return original(input, init);
          const wait = (delay: number, status = 429) =>
            new Response(null, { status, headers: { "Retry-After": String(delay) } });
          const expiry = () => new Date(Date.now() + 65000).toISOString();
          const path = new URL(input).pathname;
          if (init?.method === "POST") calls.push({ path, body: JSON.parse(String(init.body)) });
          switch (path) {
            case "/api/auth/devices":
              return Response.json([
                { id: deviceId, isCurrent: true, createdAt: new Date().toISOString(), name: null },
              ]);
            case "/api/auth/csrf":
              return Response.json({ token: "fixture" });
            case "/api/auth/pairing/start":
              if (firstPairing) {
                firstPairing = false;
                return wait(4);
              }
              return Response.json({
                invitationId: crypto.randomUUID(),
                createsWorkspace: true,
                code: ["001234", "002345", "003456"][issued++],
                expiresAt: expiry(),
              });
            case "/api/auth/pairing/pending":
              if (scenario !== "pending") return wait(11, 202);
              return Response.json({
                requestId: crypto.randomUUID(),
                comparisonCode: "004321",
                deviceName: null,
                expiresAt: expiry(),
              });
            case "/api/auth/pairing/join":
              if (scenario === "session") return new Response(null, { status: 409 });
              return Response.json({
                requestId: crypto.randomUUID(),
                comparisonCode: "004321",
                expiresAt:
                  scenario === "late" ? new Date(Date.now() + 4000).toISOString() : expiry(),
              });
            case "/api/auth/pairing/cancel":
              return new Response(null, { status: 204 });
            case "/api/auth/pairing/complete":
              return new Response(null, { status: scenario === "late" ? 204 : 404 });
            case "/api/auth/email/verify":
              if (scenario === "full")
                return Response.json({ code: "deviceLimitExceeded" }, { status: 409 });
              return new Response(null, { status: 404 });
            case "/api/auth/email/request":
              if (!JSON.parse(String(init?.body)).email) return new Response(null, { status: 400 });
              if (firstEmail) {
                firstEmail = false;
                return wait(3);
              }
              if (JSON.parse(String(init?.body)).email.toLowerCase() === "timer@example.invalid")
                return Response.json(
                  { code: "emailDeliveryLimited" },
                  { status: 429, headers: { "Retry-After": "17" } },
                );
              return Response.json({ id: crypto.randomUUID(), expiresUtc: expiry() });
            default:
              throw new Error("Unexpected auth request");
          }
        };
      }, scenario);
      return (seconds: number) => context.clock.fastForward(seconds * 1000);
    },
    async authCalls() {
      return page.evaluate(
        () =>
          (window as Window & { authCalls?: { path: string; body: unknown }[] }).authCalls ?? [],
      );
    },
  };
}
