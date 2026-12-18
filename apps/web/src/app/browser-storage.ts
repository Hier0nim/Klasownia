import {
  apiOrigin,
  clearEnrollment,
  current,
  enrollment,
  exclusive,
  key,
  logoutPending,
} from "../features/sync/transport/http.ts";
import {
  startDelivery,
  setSyncStatus,
  setUnsupported,
} from "../features/sync/transport/delivery.ts";
import { committedScope, openReplica, openPersistence } from "./indexed-storage.ts";

const changes =
  typeof BroadcastChannel === "function" ? new BroadcastChannel("klasownia-storage") : null;
const settled = new EventTarget();

/** The database is authoritative; the notification carries no teaching data. */
async function resumeEnrollment() {
  const scope = enrollment();
  if (!scope) return;
  // Normal offline startup must not wait behind another tab's network request.
  const local = await committedScope(scope);
  if (local?.generation === scope.generation && current(scope)) return scope;
  if (!current(scope)) return enrollment();
  return exclusive(scope, async () => {
    const saved = await committedScope(scope);
    if (!saved) {
      clearEnrollment(scope, true);
      return;
    }
    if (saved.generation !== scope.generation) localStorage.setItem(key, JSON.stringify(saved));
    return saved;
  });
}
/** Re-resolve once if another tab replaced the binding between opening and reading it. */
async function openStorage() {
  const enrolled = await resumeEnrollment();
  if (!enrolled) return { enrolled, persistence: await openPersistence({ onChange }) };
  const persistence = await openReplica(enrolled, onChange, undefined, current);
  setUnsupported(!!(await persistence.sync.read()).replica.unsupported);
  if (!current(enrolled)) throw new Error("Enrollment changed");
  return { enrolled, persistence };
}
export const { enrolled, persistence } = await openStorage()
  .catch(openStorage)
  .catch((error) => {
    const app = document.getElementById("app")!;
    app.setAttribute("role", "alert");
    app.textContent =
      "Nie udało się otworzyć wspólnych danych. Odśwież stronę. Nie usuwaj danych przeglądarki.";
    throw error;
  });
if (apiOrigin) {
  let logoutRetry: number | undefined;
  function resumeLogout() {
    clearTimeout(logoutRetry);
    if (!logoutPending()) return;
    function later() {
      logoutRetry = window.setTimeout(resumeLogout, 15000);
    }
    if (!navigator.onLine) return later();
    void exclusive(undefined, async () => {}).catch(later);
  }
  window.addEventListener("online", resumeLogout);
  resumeLogout();
}
let wake: (() => void) | undefined;
/** Recheck the outbox without simulating a browser focus change. */
export function wakeDelivery() {
  wake?.();
}
function onChange() {
  changes?.postMessage("saved");
  if (enrolled) {
    setSyncStatus("pending");
    wake?.();
  }
}
if (enrolled) {
  void exclusive(enrolled, () => persistence.sync.recover()).catch(() =>
    setSyncStatus("attention"),
  );
  wake = startDelivery(enrolled, persistence, () => {
    changes?.postMessage("pull");
    recheckStorage();
  });
  changes?.addEventListener("message", (event) => {
    if (event.data === "unsupported") setUnsupported(true);
    if (event.data === "saved") setSyncStatus("pending");
    wake?.();
  });
}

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
