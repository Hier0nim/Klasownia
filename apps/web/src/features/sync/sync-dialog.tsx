import { createSignal, Show } from "solid-js";
import type { DataFlow } from "../../app/data-dialog.tsx";
import { DataSummary } from "../../app/data-summary.tsx";
import { Button } from "../../ui/controls.tsx";
import { Pairing } from "./pairing/pairing.tsx";
import { Account } from "./account/account.tsx";
import { createClock, rememberLimit } from "./shared/countdown.tsx";
import {
  activate,
  adoption,
  ApiError,
  apiOrigin,
  clearEnrollment,
  destination,
  enrollment,
  exclusive,
  expireAdoption,
  logoutPending,
  post,
} from "./transport/http.ts";
import "./sync.css";

function canResume() {
  try {
    return !logoutPending() && !!adoption();
  } catch {
    return false;
  }
}

/** Rebind all account controls together when this browser signs in or out. */
export function SyncPanel(props: { flow: DataFlow }) {
  const { flow } = props;
  const [binding, setBinding] = createSignal({ scope: enrollment() });
  const [resume, setResume] = createSignal(canResume());
  const clock = createClock();
  const message = (text: string) => flow.notify("sync", text);

  // Authentication alone never authorizes sending or replacing the local classroom.
  async function connected() {
    // The cookie may already be set even if reading the device list fails.
    setResume(canResume());
    flow.go("home");
    const target = await destination();
    const scope = {
      origin: apiOrigin,
      workspaceId: target.workspaceId,
      generation: target.generation,
      deviceId: target.deviceId,
      enrollmentId: crypto.randomUUID(),
    };
    activate(scope);
    if (!flow.active()) return;
    setResume(false);
    setBinding({ scope });
    message("Połączono urządzenie.");
  }

  return (
    <Show when={binding()} keyed>
      {({ scope }) => {
        const [canManage, setCanManage] = createSignal(!scope);
        async function run(work: () => Promise<void>) {
          if (flow.busy() || !flow.active()) return;
          flow.setBusy(true);
          message("");
          try {
            await exclusive(scope, async () => {
              if (!flow.active()) return;
              try {
                await work();
              } catch (error) {
                if (!(error instanceof ApiError)) throw error;
                if (error.status === 401) {
                  if (scope) clearEnrollment(scope, false);
                  else {
                    const pending = adoption();
                    if (pending) expireAdoption(pending);
                  }
                  setBinding({ scope: enrollment() });
                  setResume(false);
                  flow.go("home");
                  message("Sesja wygasła. Połącz urządzenia ponownie.");
                  return;
                }
                if (
                  !scope &&
                  error.status === 409 &&
                  !error.code &&
                  error.path?.startsWith("auth/")
                ) {
                  await connected();
                  return;
                }
                throw error;
              }
            });
          } catch (error) {
            if (!flow.active()) return;
            if (error instanceof ApiError && error.status === 429 && error.retryAt && error.path)
              rememberLimit(error.path, error.retryAt);
            const status = error instanceof ApiError ? error.status : 0;
            message(
              error instanceof ApiError && error.code === "deviceLimitExceeded"
                ? "Osiągnięto limit połączonych urządzeń. Odłącz inne urządzenie przed ponowną próbą."
                : status === 429
                  ? "Zbyt wiele prób. Spróbuj ponownie później."
                  : status === 404
                    ? "Sprawdź kod. Mógł już wygasnąć."
                    : "Nie udało się połączyć. Sprawdź połączenie i spróbuj ponownie.",
            );
          } finally {
            flow.setBusy(false);
            if (flow.status().text) flow.focus();
          }
        }
        return (
          <>
            {flow.page() === "home" && scope && (
              <DataSummary icon="devices" title="Połączone urządzenie">
                Synchronizacja danych lekcji nie jest jeszcze dostępna.
              </DataSummary>
            )}
            {flow.page() === "home" && !scope && resume() && (
              <Button
                data-testid="sync-resume"
                disabled={flow.busy()}
                onClick={() => run(connected)}
              >
                Dokończ łączenie
              </Button>
            )}
            <Pairing
              canManage={canManage()}
              scope={scope}
              flow={flow}
              clock={clock}
              run={run}
              join={connected}
            />
            <Account
              canManage={canManage()}
              setCanManage={setCanManage}
              scope={scope}
              flow={flow}
              clock={clock}
              run={run}
              join={connected}
              message={message}
              signOut={async () => flow.go("logout")}
            />
            {scope && flow.page() === "logout" && (
              <div class="sync-steps">
                <DataSummary icon="logout" title="Wylogować się z tego urządzenia?">
                  Dane lokalne zostaną w tej przeglądarce.
                  {canManage() &&
                    " Jeśli to ostatnie urządzenie, które może udostępnić dane, pozostałe urządzenia też zostaną wylogowane."}
                </DataSummary>
                <Button
                  variant="danger"
                  data-testid="sync-logout-confirm"
                  disabled={flow.busy()}
                  onClick={() =>
                    run(async () => {
                      const target = await destination();
                      if (!flow.active() || target.deviceId !== scope.deviceId) return;
                      flow.setBusy(true, true);
                      await post("auth/logout");
                      clearEnrollment(scope, false);
                      flow.go("home");
                      setBinding({ scope: undefined });
                      message("Wylogowano.");
                    })
                  }
                >
                  Wyloguj
                </Button>
              </div>
            )}
          </>
        );
      }}
    </Show>
  );
}
