import { DataSummary } from "../../../app/data-summary.tsx";
import { Email } from "./email.tsx";
import { DeviceList } from "./devices.tsx";
import { Countdown, type createClock } from "../shared/countdown.tsx";
import type { DataFlow } from "../../../app/data-dialog.tsx";
import { DataRow } from "../shared/data-row.tsx";
import { Icon } from "../../../ui/icon.tsx";
import { createSignal } from "solid-js";
import { Button } from "../../../ui/controls.tsx";
import { ApiError, current, devices, head } from "../transport/http.ts";
import { downloadKey, useKey } from "./access.ts";
import type { Enrollment } from "../transport/http.ts";

type Run = (work: () => Promise<void>) => Promise<void>;

/** Keep OTPs and recovery credentials in the dialog only, never in the saved workspace. */
export function Account(props: {
  scope?: Enrollment;
  canManage: boolean;
  setCanManage: (allowed: boolean) => void;
  flow: DataFlow;
  clock: ReturnType<typeof createClock>;
  run: Run;
  join: (owner: boolean) => Promise<void>;
  message: (text: string) => void;
  devices?: () => Awaited<ReturnType<typeof devices>>;
}) {
  const { page, go: setPage } = props.flow;
  const { cooldown } = props.clock;
  const [linked, setLinked] = createSignal<boolean | undefined>(props.scope ? undefined : false);
  const [list, setList] = createSignal<Awaited<ReturnType<typeof devices>>>([]);
  let file!: HTMLInputElement;
  const scope = props.scope;
  async function checkSession() {
    const all = await devices();
    if (!scope || !all.some((d) => d.id === scope.deviceId && d.isCurrent))
      throw new Error("Different session");
    return all;
  }
  // A slow status read must not hold the authentication lock needed for logout.
  if (scope && current(scope))
    void head()
      .then((status) => {
        if (status.workspaceId === scope.workspaceId && props.flow.active() && current(scope)) {
          props.setCanManage(status.cursor > 0 || status.canInitialUpload);
          setLinked(status.emailLinked);
        }
      })
      .catch(() => {}); // The local copy stays available offline.
  return (
    <>
      {page() === "home" && (
        <>
          <section class="data-group">
            <h3>{scope ? "Dostęp do danych" : "Logowanie i odzyskiwanie"}</h3>
            <div class="data-rows access">
              {scope && (
                <DataRow
                  icon="devices"
                  label="Połączone urządzenia"
                  testId="sync-devices"
                  disabled={props.flow.busy()}
                  action={() =>
                    props.run(async () => {
                      setList(await checkSession());
                      setPage("devices");
                    })
                  }
                />
              )}
              {linked() === undefined || !props.canManage ? null : linked() ? (
                <div class="sync-linked" data-testid="sync-email-linked">
                  <Icon name="check" />
                  E-mail potwierdzony
                </div>
              ) : (
                <DataRow
                  icon="mail"
                  label={scope ? "Dodaj e-mail" : "Zaloguj się przez e-mail"}
                  testId="sync-email"
                  disabled={props.flow.busy()}
                  action={() => {
                    props.message("");
                    setPage("email");
                  }}
                />
              )}
              {scope ? (
                props.canManage && (
                  <DataRow
                    icon="key"
                    label="Pobierz plik odzyskiwania"
                    testId="sync-key"
                    disabled={props.flow.busy()}
                    action={() => {
                      props.message("");
                      setPage("key");
                    }}
                  />
                )
              ) : (
                <>
                  <input
                    ref={file}
                    hidden
                    type="file"
                    accept=".key,.klucz"
                    onChange={(event) => {
                      const selected = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (selected && !cooldown("auth/recovery/use"))
                        void props.run(async () => {
                          try {
                            const used = await useKey(selected, () => {
                              if (!props.flow.active()) return false;
                              props.flow.setBusy(true, true);
                              return true;
                            });
                            if (!used) return;
                          } catch (error) {
                            if (error instanceof ApiError && error.status !== 404) throw error;
                            props.message(
                              "Wybierz ważny, nieużyty plik klasownia.key lub starszy plik .klucz. Kopia JSON nie służy do logowania.",
                            );
                            return;
                          }
                          await props.join(false);
                        });
                    }}
                  />
                  <DataRow
                    icon="key"
                    label="Odzyskaj dostęp z pliku"
                    testId="sync-recovery"
                    cooldown={cooldown("auth/recovery/use")}
                    disabled={props.flow.busy()}
                    action={() => file.click()}
                  />
                </>
              )}
            </div>
            {scope && (
              <Button
                variant="text"
                data-testid="sync-logout"
                disabled={props.flow.busy()}
                onClick={() => setPage("logout")}
              >
                <Icon name="logout" />
                Wyloguj
              </Button>
            )}
          </section>
        </>
      )}
      {page() === "key" && (
        <section class="sync-steps">
          <DataSummary icon="key" title="klasownia.key">
            Daje jednorazowy, pełny dostęp do danych. Przechowuj go bezpiecznie.
          </DataSummary>
          <p>Nowy plik unieważni poprzedni, nawet jeśli pobieranie się nie uda.</p>
          {cooldown("auth/recovery/generate") > 0 && (
            <Countdown seconds={cooldown("auth/recovery/generate")} />
          )}
          <Button
            disabled={props.flow.busy() || !!cooldown("auth/recovery/generate")}
            variant="primary"
            data-testid="sync-key-download"
            onClick={() =>
              props.run(async () => {
                await checkSession();
                if (!props.flow.active()) return;
                props.flow.setBusy(true, true);
                if (scope) await downloadKey(scope);
                setPage("home");
                props.message("Sprawdź, czy plik został zapisany.");
              })
            }
          >
            <Icon name="download" />
            Pobierz nowy plik
          </Button>
        </section>
      )}
      {page() === "email" && (
        <Email
          flow={props.flow}
          clock={props.clock}
          run={props.run}
          link={!!scope}
          checkSession={checkSession}
          linked={() => setLinked(true)}
          signIn={() => props.join(true)}
        />
      )}
      {page() === "collision" && (
        <>
          <DataSummary icon="mail" title="Ten adres jest już w użyciu" warning>
            Nie połączymy danych z obu kont. Wyloguj się, aby otworzyć drugie konto.
          </DataSummary>
          <Button
            data-testid="sync-separate-login"
            disabled={props.flow.busy()}
            onClick={() => setPage("logout")}
          >
            Przejdź do wylogowania
          </Button>
        </>
      )}
      {page() === "devices" && (
        <DeviceList
          canManage={props.canManage}
          initial={props.devices ? props.devices() : list()}
          flow={props.flow}
          checkSession={checkSession}
          run={props.run}
        />
      )}
    </>
  );
}
