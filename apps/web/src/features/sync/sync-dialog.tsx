import { Pairing } from "./pairing/pairing.tsx";
import { createClock, rememberLimit } from "./shared/countdown.tsx";
import { createEnrollment } from "./enrollment/enrollment.tsx";
import { Reconciliation } from "./replica/reconciliation.tsx";
import type { DataFlow } from "../../app/data-dialog.tsx";
import { Icon } from "../../ui/icon.tsx";
import { Account } from "./account/account.tsx";
import { enrolled } from "../../app/browser-storage.ts";
import { ApiError, exclusive } from "./transport/http.ts";
import { syncStatus, unsupported } from "./transport/delivery.ts";
import "./sync.css";

const messages = {
  confirmed: "Zsynchronizowano",
  pending: "Trwa synchronizacja",
  offline: "Brak połączenia",
  attention: "Nie wysłano zmian",
  rejected: "Nie przyjęto zmian",
};
/** Show the live delivery state only for a connected workspace. */
export function SyncStatus(props: { detail?: boolean }) {
  const state = () => (unsupported() ? "attention" : syncStatus());
  function label() {
    if (!props.detail) return messages[state()];
    if (unsupported()) return "Zmiana tylko na tym urządzeniu. Kolejne zmiany czekają.";
    switch (state()) {
      case "offline":
        return "Brak połączenia. Wyślemy zmiany po powrocie do sieci.";
      case "attention":
        return "Nie wysłano zmian. Pobierz kopię zapasową.";
      case "rejected":
        return "Nie przyjęto zmian. Pobierz niewysłaną wersję.";
      default:
        return messages[state()];
    }
  }
  return (
    <span
      role="status"
      class="sync-state"
      data-testid={props.detail ? "sync-dialog-status" : "sync-status"}
      data-state={state()}
      data-warning={state() !== "confirmed" && state() !== "pending" ? "" : undefined}
    >
      {state() === "confirmed" && <Icon name="check" />}
      {label()}
    </span>
  );
}

/** Pairing authenticates both browsers. It never grants permission to copy local work. */
export function SyncPanel(props: { flow: DataFlow }) {
  const { flow } = props;
  const { page: step, busy, setBusy } = flow;
  const clock = createClock();
  const setMessage = (text: string) => flow.notify("sync", text);
  const { choose, recoverSession, Enrollment } = createEnrollment(flow, run);
  /** Waiting for the browser lock or a read never prevents Back or Close. */
  async function run(work: () => Promise<void>) {
    if (busy() || !flow.active()) return;
    setBusy(true);
    setMessage("");
    try {
      await exclusive(enrolled, async () => {
        if (!flow.active()) return;
        try {
          await work();
        } catch (error) {
          if (!(await recoverSession(error))) throw error;
        }
      });
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 429 &&
        error.retryAt &&
        error.path?.startsWith("auth/")
      ) {
        rememberLimit(error.path, error.retryAt);
        return;
      }
      if (!flow.active()) return;
      const status = error instanceof ApiError ? error.status : 0;
      setMessage(
        error instanceof ApiError && error.code === "deviceLimitExceeded"
          ? "Osiągnięto limit połączonych urządzeń. Odłącz inne urządzenie przed ponowną próbą."
          : status === 503
            ? "Nie udało się wysłać wiadomości. Spróbuj ponownie później."
            : status === 429
              ? "Zbyt wiele prób. Spróbuj ponownie później."
              : status === 404
                ? "Sprawdź kod. Mógł już wygasnąć."
                : status === 409
                  ? "Nie można połączyć urządzeń. Sprawdź sesję i limit urządzeń."
                  : "Nie udało się połączyć. Sprawdź połączenie i spróbuj ponownie.",
      );
    } finally {
      setBusy(false);

      if (flow.status().text) flow.focus();
    }
  }
  return (
    <>
      <Enrollment />
      {enrolled && (step() === "home" || step() === "logout") && (
        <Reconciliation flow={flow} scope={enrolled} run={run} />
      )}
      <Pairing flow={flow} clock={clock} run={run} join={choose} />
      <Account
        clock={clock}
        scope={enrolled}
        flow={flow}
        run={run}
        join={choose}
        message={setMessage}
      />
    </>
  );
}
