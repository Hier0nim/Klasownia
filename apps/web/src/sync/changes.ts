import type { ChangeEvent } from "./delivery.ts";

/** Only the visible lock holder listens. All tabs can still save and deliver pending writes. */
export function listenForChanges(
  origin: string,
  workspace: string,
  notify: (event: ChangeEvent) => void,
) {
  let controller: AbortController | undefined;

  async function listen(signal: AbortSignal) {
    if (signal.aborted) return;
    notify("polling");
    const { HubConnectionBuilder, HttpTransportType, LogLevel } =
      await import("@microsoft/signalr");
    if (signal.aborted) return;
    const connection = new HubConnectionBuilder()
      .withUrl(`${origin}/api/changes`, {
        transport: HttpTransportType.WebSockets,
        skipNegotiation: true,
      })
      .configureLogging(LogLevel.None)
      .build();
    let timer: number | undefined;
    let delay = 1000;
    let ready = false;
    function retry() {
      if (signal.aborted || timer !== undefined) return;
      if (ready) notify("disconnected");
      ready = false;
      timer = window.setTimeout(start, delay + Math.random() * delay * 0.25);
      delay = Math.min(30000, delay * 2);
    }
    function start() {
      timer = undefined;
      if (!signal.aborted) void connection.start().catch(retry);
    }
    connection.on("ready", () => {
      if (signal.aborted) return;
      delay = 1000;
      ready = true;
      notify("ready");
    });
    connection.on("changed", () => {
      if (!signal.aborted) notify("changed");
    });
    connection.onclose(retry);
    const stopped = new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    start();
    await stopped;
    clearTimeout(timer);
    await connection.stop();
  }

  function update() {
    if (document.hidden || !navigator.onLine) {
      controller?.abort();
      controller = undefined;
      notify("polling");
      return;
    }
    if (controller) return;
    controller = new AbortController();
    const { signal } = controller;
    const run = () => listen(signal);
    // The active tab updates the shared replica. Waiting tabs keep a slower safety poll.
    notify("waiting");
    const task = navigator.locks
      ? navigator.locks.request(`klasownia-changes:${workspace}`, { signal }, run)
      : run();
    void task.catch(() => {
      if (!signal.aborted) notify("polling");
    });
  }
  document.addEventListener("visibilitychange", update);
  window.addEventListener("offline", update);
  window.addEventListener("online", update);
  update();
  return () => {
    document.removeEventListener("visibilitychange", update);
    window.removeEventListener("offline", update);
    window.removeEventListener("online", update);
    controller?.abort();
  };
}
