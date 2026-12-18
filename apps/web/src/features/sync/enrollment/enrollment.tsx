import { createSignal, flush, onCleanup } from "solid-js";
import { Button } from "../../../ui/controls.tsx";
import { DataSummary } from "../../../app/data-summary.tsx";
import type { DataFlow } from "../../../app/data-dialog.tsx";
import { enrolled, persistence } from "../../../app/browser-storage.ts";
import { openReplica } from "../../../app/indexed-storage.ts";
import { initialWorkspace } from "../../../app/storage.ts";
import { sameJson } from "../../../app/teaching-documents.ts";
import { clearUpload, upload } from "../transport/transfer.ts";
import {
  activate,
  ApiError,
  expireAdoption,
  adoption,
  rememberAdoption,
  cancelAdoption,
  apiOrigin,
  destination,
  devices,
  logoutPending,
  pull,
  type Destination,
} from "../transport/http.ts";
import { WorkspaceChoice } from "./workspace-choice.tsx";

/** A browser session and consent to share a local save are separate decisions. */
export function createEnrollment(
  flow: DataFlow,
  run: (work: () => Promise<void>) => Promise<void>,
) {
  const { page: step, go: setStep, busy, setBusy } = flow;
  const [leaving, setLeaving] = createSignal<ReturnType<typeof adoption>>();
  let timer: number | undefined;
  onCleanup(() => clearTimeout(timer));
  let target: Destination | undefined;
  const setMessage = (text: string) => flow.notify("sync", text);
  const [expired, setExpired] = createSignal(false, { equals: false });
  /** Only a conflicting sign-in can discover a session without a local marker. */
  async function recoverSession(error: unknown) {
    if (
      enrolled ||
      !flow.active() ||
      !(error instanceof ApiError) ||
      error.status !== 409 ||
      error.code ||
      ![
        "auth/pairing/start",
        "auth/pairing/join",
        "auth/email/request",
        "auth/email/verify",
      ].includes(error.path ?? "")
    )
      return false;
    const found = await destination().catch(() => undefined);
    if (!found || !flow.active()) return false;
    rememberAdoption(found.canInitialUpload, found.deviceId);
    setExpired(false);
    setStep("home");
    setMessage("Ta przeglądarka jest już zalogowana. Dokończ łączenie lub wyloguj się.");
    return true;
  }
  function canResume() {
    try {
      return !expired() && !enrolled && !logoutPending() && !!adoption();
    } catch {
      return false;
    }
  }
  const [local, setLocal] = createSignal<Awaited<ReturnType<typeof persistence.localCopy>>>();
  async function choose(approver?: boolean) {
    if (!flow.active()) return;
    if (approver !== undefined) {
      setExpired(false);
      rememberAdoption(approver);
      setStep("waiting");
    }
    const pending = adoption();
    if (!pending) return;
    let next: Destination;
    try {
      next = await destination();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
      expireAdoption(pending);
      if (flow.active()) {
        setExpired(true);
        setStep("home");
        setMessage("Sesja wygasła. Połącz urządzenia ponownie.");
      }
      return;
    }
    if (!flow.active()) return;
    if (pending.deviceId && pending.deviceId !== next.deviceId)
      throw new Error("Different session");
    target = next;
    if (!pending.deviceId) rememberAdoption(pending.owner, target.deviceId);
    if (!target.cursor && !target.canInitialUpload) {
      setStep("waiting");
      clearTimeout(timer);
      timer = window.setTimeout(() => void run(() => choose()), 5000);
      return;
    }
    if (!target.cursor && !pending.owner) throw new Error("Not an initial publisher");
    const snapshot = await persistence.localCopy();
    if (!flow.active()) return;
    setLocal(snapshot);
    flush();
    if (snapshot.data) {
      setStep(target.cursor ? "switch" : "upload");
      return;
    }
    // Only the marked, untouched examples can skip a decision. Never copy them.
    setStep("waiting");
    await join(target.cursor ? "switch" : "empty");
  }
  async function join(mode: "upload" | "empty" | "switch") {
    const saved = local();
    if (
      !saved ||
      !target ||
      !sameJson(await destination(), target) ||
      (await persistence.localCopy()).revision !== saved.revision
    ) {
      await choose();
      setMessage("Dane zmieniły się w trakcie potwierdzania. Sprawdź je jeszcze raz.");
      return;
    }
    if (!flow.active()) return;
    const { cursor, canInitialUpload, ...identity } = target;
    const scope = { ...identity, origin: apiOrigin, enrollmentId: crypto.randomUUID() };
    if (!cursor) {
      if (
        !canInitialUpload ||
        mode === "switch" ||
        (step() !== "upload" && (saved.data || mode !== "empty"))
      )
        return;
      const data =
        mode === "upload"
          ? saved.data
          : { workspace: initialWorkspace(false), ocenomat: { activeId: null, machines: [] } };
      if (!data) return;
      setBusy(true, true);
      await upload(target, data, mode);
      if (!flow.active()) return;
    }
    const incoming = await pull(scope);
    if (!flow.active()) return;
    if ((await persistence.localCopy()).revision !== saved.revision) {
      await choose();
      setMessage("W innej karcie zapisano zmiany. Sprawdź je jeszcze raz.");
      return;
    }
    if (!flow.active()) return;
    setBusy(true, true);
    await clearUpload(scope.deviceId);
    await openReplica(scope, undefined, incoming);

    activate(scope);
    location.reload();
  }
  function Enrollment() {
    return (
      <>
        {step() === "home" && (
          <>
            {canResume() && (
              <div class="data-pair">
                <Button
                  variant="primary"
                  data-testid="sync-resume"
                  disabled={busy()}
                  onClick={() => run(() => choose())}
                >
                  Dokończ łączenie
                </Button>
                <Button
                  data-testid="sync-logout"
                  disabled={busy()}
                  onClick={() =>
                    run(async () => {
                      const saved = adoption();
                      if (!saved) return;
                      if (saved.deviceId) setLeaving(saved);
                      else {
                        const device = (await devices()).find((d) => d.isCurrent);
                        if (!flow.active()) return;
                        if (!device) throw new Error("Different session");
                        setLeaving(rememberAdoption(saved.owner, device.id));
                      }
                      setStep("leave");
                    })
                  }
                >
                  Wyloguj
                </Button>
              </div>
            )}
          </>
        )}
        {step() === "leave" && (
          <div class="sync-steps">
            <DataSummary icon="logout" title="Dane lokalne zostaną na urządzeniu">
              Sesja na serwerze zakończy się po połączeniu z internetem.
            </DataSummary>
            <Button
              variant="danger"
              data-testid="sync-logout-confirm"
              disabled={busy()}
              onClick={() =>
                run(async () => {
                  const saved = leaving();
                  if (!saved) return;
                  setBusy(true, true);
                  if (saved.deviceId) await clearUpload(saved.deviceId);
                  cancelAdoption(saved);
                })
              }
            >
              Wyloguj
            </Button>
          </div>
        )}
        {step() === "waiting" && (
          <div class="sync-steps" data-testid="sync-waiting" aria-busy={busy() ? "true" : "false"}>
            <DataSummary icon="sync" title="Połączono urządzenie">
              Czekamy na wspólne dane.
            </DataSummary>
            {flow.status().text && (
              <Button disabled={busy()} onClick={() => run(() => choose())}>
                Spróbuj ponownie
              </Button>
            )}
          </div>
        )}
        {(step() === "upload" || step() === "switch") && (
          <WorkspaceChoice
            flow={flow}
            local={local()!.data!}
            join={(mode) => run(() => join(mode))}
          />
        )}
      </>
    );
  }
  return { choose, recoverSession, Enrollment };
}
