import { createMemo, createSignal, onCleanup, Show } from "solid-js";
import { DataSummary } from "../../../app/data-summary.tsx";
import { downloadCopy } from "../../../app/backup-dialog.tsx";
import type { DataFlow } from "../../../app/data-dialog.tsx";
import { Button } from "../../../ui/controls.tsx";
import { Icon } from "../../../ui/icon.tsx";
import {
  activeAdmin,
  activeScope,
  deliveryState,
  hasPendingSession,
  refreshSharedSnapshot,
  resumePendingLogout,
  signOutShared,
  syncTransport,
  activateFreshEnrollment,
  type DeliveryState,
  type SyncSnapshot,
} from "../../../app/account-store.ts";
import {
  emptyRecords,
  readSnapshotRecords,
  summarizeRecords,
  type RecordSummary,
} from "../../../app/account-snapshot.ts";
import {
  ApiError,
  adoption,
  apiOrigin,
  clearEnrollment,
  current,
  destination,
  devices,
  exclusive,
  expireAdoption,
  fenceAdoptionLogout,
  logoutPending,
  rememberAdoption,
  type Destination,
  type Enrollment,
} from "../transport/http.ts";
import { createClock, rememberLimit } from "../shared/countdown.tsx";
import { Pairing } from "../pairing/pairing.tsx";
import { Account } from "./account.tsx";
import "../sync.css";

type DeviceListData = Awaited<ReturnType<typeof devices>>;
type Proposal = {
  target: Destination;
  revision: number;
  records: Awaited<ReturnType<typeof readSnapshotRecords>>["records"];
  summary: RecordSummary;
  provisional: Enrollment;
};

const statusMessages: Record<Exclude<DeliveryState, "revoked">, string> = {
  confirmed: "Zsynchronizowano",
  pending: "Trwa synchronizacja",
  offline: "Brak połączenia. Wyślemy zmiany po powrocie do sieci.",
  attention: "Nie wysłano części zmian.",
  generation: "Wspólne dane zostały zastąpione.",
};

/** Live delivery state belongs only to the data dialog. */
function SyncStatus() {
  const state = () => {
    const value = deliveryState();
    return value === "local" || value === "revoked" ? "pending" : value;
  };
  return (
    <Show when={deliveryState() !== "revoked"}>
      <span
        role="status"
        class="sync-state"
        data-testid="sync-status"
        data-state={state()}
        data-warning={state() !== "confirmed" && state() !== "pending" ? "" : undefined}
      >
        <span
          data-testid="sync-dialog-status"
          data-state={state()}
          data-warning={state() !== "confirmed" && state() !== "pending" ? "" : undefined}
        >
          {state() === "confirmed" && <Icon name="check" />}
          {statusMessages[state()]}
        </span>
      </span>
    </Show>
  );
}

function canResume() {
  try {
    return !logoutPending() && !!adoption();
  } catch {
    return false;
  }
}

function Logout(props: {
  flow: DataFlow;
  confirm: (discard: boolean, revision: number, review: () => void) => void;
  exportCopy: () => void;
}) {
  const [pending, setPending] = createSignal<boolean | undefined>();
  let disposed = false;
  let revision = 0;
  function review() {
    void (async () => {
      revision = (await activeAdmin()?.store.getRevision()) ?? 0;
      const value = await hasPendingSession();
      if (!disposed) setPending(value);
    })().catch(() => {
      if (!disposed) props.flow.notify("sync", "Nie udało się sprawdzić zmian. Odśwież stronę.");
    });
  }
  function retryReview() {
    setPending(undefined);
    review();
  }
  review();
  onCleanup(() => {
    disposed = true;
  });
  return (
    <section class="sync-steps">
      <DataSummary icon="logout" title="Tylko w tej przeglądarce">
        Usuniemy stąd wspólne dane. Dane lokalne i motyw zostaną.
      </DataSummary>
      <p class="muted">Bez internetu sesja na serwerze zakończy się po odzyskaniu połączenia.</p>
      <Show when={pending()}>
        <p class="kl-error">Masz niewysłane zmiany. Pobierz kopię lub poczekaj na zapis.</p>
        <Button data-testid="sync-export" disabled={props.flow.busy()} onClick={props.exportCopy}>
          Pobierz kopię zmian
        </Button>
      </Show>
      <Button
        data-testid="sync-logout-confirm"
        variant="danger"
        disabled={props.flow.busy() || pending() === undefined}
        onClick={() => props.confirm(!!pending(), revision, retryReview)}
      >
        {pending() ? "Odrzuć zmiany i wyloguj" : "Wyloguj"}
      </Button>
    </section>
  );
}

/** Account and explicit enrollment flow for the data dialog. */
export function SyncPanel(props: { flow: DataFlow }) {
  const { flow } = props;
  const [scope] = createSignal(activeScope());
  const [resume, setResume] = createSignal(canResume());
  const [canManage, setCanManage] = createSignal(!scope());
  const [proposal, setProposal] = createSignal<Proposal>();
  const [deviceList, setDeviceList] = createSignal<DeviceListData>([]);
  const clock = createClock();
  const message = (text: string) => flow.notify("sync", text);
  const effectiveScope = () => scope() ?? proposal()?.provisional;
  const binding = createMemo(() => ({ scope: effectiveScope() }));
  let waitingTimer: number | undefined;
  const [exportedRevision, setExportedRevision] = createSignal<number>();

  function clearWaiting() {
    if (waitingTimer !== undefined) {
      clearTimeout(waitingTimer);
      waitingTimer = undefined;
    }
  }
  onCleanup(clearWaiting);

  function scheduleWaiting(delay = 2000) {
    clearWaiting();
    if (!flow.active() || flow.page() !== "waiting") return;
    waitingTimer = window.setTimeout(() => void pollWaiting(), delay);
  }

  async function exportLocal() {
    const revision = await activeAdmin()
      ?.store.getRevision()
      .catch(() => undefined);
    if (await downloadCopy(flow)) setExportedRevision(revision);
  }

  function provisionalScope(target: Destination): Enrollment {
    return {
      origin: apiOrigin,
      workspaceId: target.workspaceId,
      generation: target.generation,
      deviceId: target.deviceId,
      enrollmentId: crypto.randomUUID(),
    };
  }

  function rememberDevice(target: Destination) {
    const pending = adoption();
    if (pending) {
      if (pending.deviceId && pending.deviceId !== target.deviceId)
        throw new Error("Different session");
      if (!pending.deviceId) rememberAdoption(pending.owner, target.deviceId);
    } else {
      rememberAdoption(target.canInitialUpload, target.deviceId);
    }
  }

  async function prepareEnrollment() {
    setResume(canResume());
    flow.go("home");
    const target = await destination();
    if (!flow.active()) return;
    rememberDevice(target);
    const admin = activeAdmin();
    if (!admin) throw new Error("Local storage unavailable");
    const snapshot = await readSnapshotRecords(admin);
    if (!flow.active()) return;
    const next: Proposal = {
      target,
      records: snapshot.records,
      revision: snapshot.revision,
      summary: summarizeRecords(snapshot.records),
      provisional: provisionalScope(target),
    };
    setResume(false);
    showChoice(next);
  }

  function showChoice(next: Proposal) {
    const { target } = next;
    setProposal(next);
    if (target.cursor === 0 && target.canInitialUpload) {
      flow.go("upload");
      return;
    }
    if (target.cursor === 0) {
      flow.go("waiting");
      scheduleWaiting();
      return;
    }
    flow.go("switch");
  }

  async function completeEnrollment(current: Proposal, mode: "upload" | "empty" | "remote") {
    if (!flow.active()) return;
    const workspaceId = current.target.workspaceId;
    const target = await destination();
    if (!flow.active()) return;
    if (
      target.workspaceId !== workspaceId ||
      target.deviceId !== current.target.deviceId ||
      current.revision !== (await activeAdmin()?.store.getRevision())
    ) {
      await prepareEnrollment();
      return;
    }
    if (mode === "remote" && target.cursor === 0) {
      await prepareEnrollment();
      return;
    }
    if (mode !== "remote" && (target.cursor !== 0 || !target.canInitialUpload)) {
      await prepareEnrollment();
      return;
    }
    const tx = syncTransport(workspaceId);
    let snapshot: SyncSnapshot;
    if (mode === "remote") {
      snapshot = await tx.snapshot();
    } else {
      if (!flow.active()) return;
      const records = mode === "upload" ? current.records : emptyRecords();
      snapshot = await tx.replace(target.generation, target.cursor, records, current.revision);
    }
    if (!flow.active()) return;
    await activateFreshEnrollment(workspaceId, target.deviceId, snapshot);
    location.reload();
  }

  async function pollWaiting() {
    waitingTimer = undefined;
    if (!flow.active() || flow.page() !== "waiting") return;
    await run(async () => {
      const current = proposal();
      if (!current) return;
      const target = await destination();
      if (!flow.active() || flow.page() !== "waiting") return;
      if (
        target.workspaceId !== current.target.workspaceId ||
        target.deviceId !== current.target.deviceId
      ) {
        await prepareEnrollment();
        return;
      }
      if (
        target.cursor === 0 &&
        target.generation === current.target.generation &&
        target.canInitialUpload === current.target.canInitialUpload
      )
        return;
      showChoice({
        ...current,
        target,
        provisional: { ...current.provisional, generation: target.generation },
      });
    });
    if (flow.active() && flow.page() === "waiting") scheduleWaiting();
  }

  function showDevices() {
    const bound = effectiveScope();
    if (!bound) return;
    return run(async () => {
      const all = await devices();
      if (!flow.active() || !current(scope()) || bound !== effectiveScope()) return;
      if (!all.some((device) => device.isCurrent && device.id === bound.deviceId))
        throw new Error("Different session");
      setDeviceList(all);
      flow.go("devices");
    }, "read");
  }

  async function run(work: () => Promise<void>, mode: "read" | "change" = "change") {
    if (flow.busy() || !flow.active()) return;
    flow.setBusy(true);
    message("");
    try {
      // Reading the device list must not block logout in this or another tab.
      if (mode === "read") {
        if (current(scope())) await work();
        return;
      }
      await exclusive(scope(), async () => {
        if (!flow.active()) return;
        try {
          await work();
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          if (error.status === 401) {
            const bound = scope();
            if (bound) {
              if (clearEnrollment(bound))
                window.dispatchEvent(new Event("klasownia-enrollment-changed"));
            } else {
              const pending = adoption();
              if (pending) expireAdoption(pending);
              setResume(false);
            }
            flow.go("home");
            message("Sesja wygasła. Połącz urządzenia ponownie.");
            return;
          }
          if (!scope() && error.status === 409 && !error.code && error.path?.startsWith("auth/")) {
            await prepareEnrollment();
            return;
          }
          throw error;
        }
      });
    } catch (error) {
      if (!flow.active() || (mode === "read" && !current(scope()))) return;
      if (error instanceof ApiError && error.status === 429 && error.retryAt && error.path)
        rememberLimit(error.path, error.retryAt);
      const status = error instanceof ApiError ? error.status : 0;
      message(
        error instanceof ApiError && error.code === "deviceLimitExceeded"
          ? "Osiągnięto limit połączonych urządzeń. Odłącz inne urządzenie przed ponowną próbą."
          : status === 413
            ? "Kopia jest za duża. Pobierz ją i zmniejsz przed udostępnieniem."
            : status === 429
              ? "Zbyt wiele prób. Spróbuj ponownie później."
              : status === 404
                ? "Sprawdź kod. Mógł już wygasnąć."
                : "Nie udało się połączyć. Sprawdź połączenie i spróbuj ponownie.",
      );
    } finally {
      flow.setBusy(false);
      if (!scope() && flow.page() === "home") setResume(canResume());
      if (flow.status().text) flow.focus();
    }
  }

  async function confirmLogout(discard: boolean, revision: number, review: () => void) {
    const bound = scope();
    if (bound) {
      if (!(await signOutShared(discard, revision))) {
        message("Dane zmieniły się w innej karcie. Sprawdź je przed wylogowaniem.");
        review();
      }
      return;
    }
    const pending = adoption();
    if (pending?.deviceId) fenceAdoptionLogout(pending);
    else if (pending) expireAdoption(pending);
    setProposal(undefined);
    setDeviceList([]);
    setCanManage(true);
    flow.go("home");
    message("Wylogowano.");
    void resumePendingLogout();
  }

  function tools(bound: Enrollment | undefined) {
    return (
      <>
        <Pairing
          canManage={canManage()}
          scope={bound}
          flow={flow}
          clock={clock}
          run={run}
          join={prepareEnrollment}
        />
        <Account
          canManage={canManage()}
          setCanManage={setCanManage}
          scope={bound}
          flow={flow}
          clock={clock}
          run={run}
          join={prepareEnrollment}
          message={message}
          devices={deviceList()}
          showDevices={showDevices}
        />
      </>
    );
  }

  return (
    <>
      {scope() && flow.page() === "home" && (
        <>
          <SyncStatus />
          {(deliveryState() === "attention" || deliveryState() === "generation") && (
            <section class="sync-steps" data-testid="sync-attention" data-state={deliveryState()}>
              <DataSummary icon="alert" title="Zmiany wymagają uwagi" warning>
                Pobierz kopię, zanim wczytasz wspólne dane z serwera. Niewysłane zmiany zostaną
                tylko w pliku.
              </DataSummary>
              <Button data-testid="sync-export-local" disabled={flow.busy()} onClick={exportLocal}>
                Pobierz kopię lokalną
              </Button>
              <Button
                variant="primary"
                data-testid="sync-refresh"
                disabled={flow.busy() || exportedRevision() === undefined}
                onClick={() =>
                  run(async () => {
                    const revision = exportedRevision();
                    if (
                      revision === undefined ||
                      revision !== (await activeAdmin()?.store.getRevision())
                    ) {
                      setExportedRevision(undefined);
                      message("Dane zmieniły się. Pobierz nową kopię.");
                      return;
                    }
                    flow.setBusy(true, true);
                    await refreshSharedSnapshot(revision);
                    location.reload();
                  })
                }
              >
                Zastąp dane w tej przeglądarce danymi z serwera
              </Button>
            </section>
          )}
        </>
      )}
      {effectiveScope() && flow.page() === "logout" && (
        <Logout
          flow={flow}
          confirm={(discard, revision, review) =>
            run(() => confirmLogout(discard, revision, review))
          }
          exportCopy={exportLocal}
        />
      )}
      {!scope() && !proposal() && flow.page() === "home" && resume() && (
        <Button
          data-testid="sync-resume"
          disabled={flow.busy()}
          onClick={() => run(prepareEnrollment)}
        >
          Dokończ łączenie
        </Button>
      )}
      {(flow.page() === "upload" || flow.page() === "switch") && proposal() && (
        <section class="sync-steps" data-testid={`sync-${flow.page()}-choice`}>
          <DataSummary icon="data" title="Na tym urządzeniu">
            Klasy: {proposal()!.summary.classes} · Zestawy: {proposal()!.summary.machines} · Mecze:{" "}
            {proposal()!.summary.matches}
          </DataSummary>
          <p class="sync-hint">Dane lokalne zostaną w tej przeglądarce.</p>
          <div class="data-group">
            {flow.page() === "upload" ? (
              <>
                <Button
                  variant="primary"
                  data-testid="sync-upload"
                  disabled={flow.busy()}
                  onClick={() => run(() => completeEnrollment(proposal()!, "upload"))}
                >
                  Udostępnij kopię
                </Button>
                <Button
                  data-testid="sync-empty"
                  disabled={flow.busy()}
                  onClick={() => run(() => completeEnrollment(proposal()!, "empty"))}
                >
                  Zacznij od zera
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                data-testid="sync-switch"
                disabled={flow.busy()}
                onClick={() => run(() => completeEnrollment(proposal()!, "remote"))}
              >
                Przejdź do wspólnych danych
              </Button>
            )}
            <Button
              variant="text"
              data-testid="sync-local-export"
              disabled={flow.busy()}
              onClick={exportLocal}
            >
              <Icon name="download" />
              Pobierz kopię
            </Button>
          </div>
        </section>
      )}
      {flow.page() === "waiting" && (
        <div
          class="sync-steps"
          data-testid="sync-waiting"
          aria-busy={flow.busy() ? "true" : "false"}
        >
          <DataSummary icon="sync" title="Połączono urządzenie">
            Wybierz dane na pierwszym urządzeniu.
          </DataSummary>
          {flow.status().text && (
            <Button disabled={flow.busy()} onClick={() => run(prepareEnrollment)}>
              Spróbuj ponownie
            </Button>
          )}
        </div>
      )}
      {proposal() &&
        (flow.page() === "upload" || flow.page() === "switch" || flow.page() === "waiting") && (
          <section class="sync-connected" data-testid="sync-connected">
            <Button
              variant="text"
              data-testid="sync-devices"
              disabled={flow.busy()}
              onClick={showDevices}
            >
              <Icon name="devices" /> Urządzenia
            </Button>
            <Button
              variant="text"
              data-testid="sync-logout"
              disabled={flow.busy()}
              onClick={() => flow.go("logout")}
            >
              <Icon name="logout" /> Wyloguj
            </Button>
          </section>
        )}
      <Show when={binding()} keyed>
        {({ scope: bound }) => tools(bound)}
      </Show>
      {scope() && flow.page() === "home" && deliveryState() === "revoked" && (
        <section class="sync-steps" data-testid="sync-revoked">
          <DataSummary icon="alert" title="Urządzenie zostało odłączone" warning>
            Wczytaj stronę ponownie, aby wrócić do danych lokalnych.
          </DataSummary>
        </section>
      )}
    </>
  );
}
