import { openPersistence } from "./indexed-storage.ts";

const changes =
  typeof BroadcastChannel === "function" ? new BroadcastChannel("klasownia-storage") : null;
const settled = new EventTarget();

/** The database is authoritative; the notification carries no teaching data. */
export const persistence = await openPersistence({
  onChange: () => changes?.postMessage("saved"),
});

window.addEventListener("beforeunload", (event) => {
  if (!persistence.hasPendingWrite()) return;
  event.preventDefault();
  event.returnValue = true;
});

/** Recheck deferred changes after a local interaction or route change finishes. */
export function recheckStorage() {
  settled.dispatchEvent(new Event("settled"));
}

/** Check for newer saves on notification or when returning to this tab. */
export function watchStorage(action: () => void) {
  function afterClose(event: Event) {
    if (event.type === "close" || (event as ToggleEvent).newState === "closed")
      requestAnimationFrame(action);
  }
  changes?.addEventListener("message", action);
  window.addEventListener("focus", action);
  settled.addEventListener("settled", action);
  document.addEventListener("close", afterClose, true);
  document.addEventListener("toggle", afterClose, true);
  action();
  return () => {
    changes?.removeEventListener("message", action);
    window.removeEventListener("focus", action);
    settled.removeEventListener("settled", action);
    document.removeEventListener("close", afterClose, true);
    document.removeEventListener("toggle", afterClose, true);
  };
}
