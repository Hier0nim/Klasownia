import { DataSummary } from "./data-summary.tsx";
import { saveState } from "./save-state.ts";
import { createSignal } from "solid-js";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/icon.tsx";
import type { DataFlow } from "./data-dialog.tsx";
import { parseBackup, type ParsedBackup } from "./backup.ts";
import { otherDraft } from "../features/sync/transport/draft-lock.ts";
import { restoreShared } from "../features/sync/transport/transfer.ts";
import { enrolled, persistence } from "./browser-storage.ts";

/** Download JSON or the original bytes of a damaged save. */
function download(contents: string, prefix: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = prefix + "-" + new Date().toISOString().slice(0, 10) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Export current work or a specific rejected save only for the active view. */
export async function downloadCopy(flow: DataFlow, rejectedId?: string) {
  if (!flow.active() || flow.busy()) return;
  const page = flow.page();
  flow.setBusy(true);
  flow.notify("backup", "");
  try {
    const contents = rejectedId
      ? await persistence.sync.recovery(rejectedId)
      : JSON.stringify(await persistence.exportBackup());
    if (!flow.active() || flow.page() !== page) return;
    download(contents, rejectedId ? "klasownia-odzyskiwanie" : "klasownia");
    flow.notify("backup", "Rozpoczęto pobieranie kopii.");
  } catch {
    flow.notify("backup", "Nie udało się pobrać kopii. Sprawdź dostęp przeglądarki do zapisu.");
    flow.focus();
  } finally {
    flow.setBusy(false);
  }
}

/** Draft inputs are not in the file. Keep export available, but don't replace their workspace. */
export function BackupPanel(props: { flow: DataFlow; dirty: boolean }) {
  const { flow } = props;
  const damaged = persistence.damaged;
  const [backup, setBackup] = createSignal<ParsedBackup>();
  const setMessage = (text: string) => flow.notify("backup", text);
  let fileField!: HTMLInputElement;
  let revision = 0;
  let cursor = 0;
  const current = (request: number) =>
    request === revision && flow.active() && flow.page() === "home";

  /** Ignore validation results if the dialog closed or a newer file was chosen. */
  async function chooseFile(event: Event & { currentTarget: HTMLInputElement }) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || flow.busy() || !flow.active()) return;
    flow.setBusy(true);
    const request = ++revision;
    setMessage("");
    try {
      const result = parseBackup(await file.text());
      if (enrolled) {
        const state = await persistence.sync.read();
        if (!current(request)) return;
        if (state.first || state.replica.blocked || state.replica.restore) {
          setMessage("Przed zastąpieniem danych rozwiąż oczekujące zmiany w synchronizacji.");
          flow.focus();
          return;
        }
        cursor = state.cursor;
      }
      if (!current(request)) return;
      setBackup(result);
      flow.go("restore");
    } catch (error) {
      if (current(request)) {
        setMessage(
          error instanceof Error && !(error instanceof SyntaxError)
            ? error.message
            : "Nie można odczytać pliku. Wybierz kopię w formacie JSON.",
        );
        flow.focus();
      }
    } finally {
      flow.setBusy(false);
    }
  }

  /** Replace the confirmed data and restart the app from the restored records. */
  async function restore() {
    const selected = backup();
    if (flow.busy() || !selected) return;
    flow.setBusy(true, true);
    setMessage("");
    try {
      const saved = enrolled
        ? await restoreShared(enrolled, persistence, selected, cursor)
        : await persistence.restore(selected);
      if (saved === "draft") return setMessage(otherDraft);
      if (saved === "saved") {
        location.reload();
        return;
      }
      if (saved === "stale") {
        setMessage("Inna karta zapisała nowsze dane. Odśwież stronę przed wczytaniem kopii.");
        return;
      }
      if (saved === "invalid") {
        setMessage("Kopia zawiera nieprawidłowy czas odliczania. Wybierz inną kopię.");
        return;
      }
      setMessage(
        "Nie udało się wczytać kopii. Sprawdź dostęp przeglądarki do zapisu i spróbuj ponownie.",
      );
    } catch {
      if (enrolled) {
        setMessage(
          "Nie potwierdzono wczytania. Sprawdź połączenie i stan synchronizacji przed następną próbą.",
        );
        return;
      }
      setMessage(
        "Brak miejsca lub dostępu do zapisu. Sprawdź ustawienia przeglądarki i spróbuj ponownie.",
      );
    } finally {
      flow.setBusy(false);
      flow.focus();
    }
  }

  return (
    <>
      {flow.page() === "home" && (
        <section class="data-group">
          <h3>Kopia zapasowa</h3>
          {damaged !== null && (
            <p class="kl-error">
              Nie można odczytać zapisu. Pobierz oryginał, zanim wczytasz kopię.
            </p>
          )}
          {saveState() === "unavailable" && (
            <p class="kl-error">Nie zapisano zmian. Pobierz kopię i zostaw tę kartę otwartą.</p>
          )}
          {saveState() === "stale" && (
            <p class="kl-error">
              Inna karta ma nowsze dane. Pobierz kopię tej karty przed odświeżeniem.
            </p>
          )}
          {props.dirty && (
            <p class="muted">
              Kopia zawiera tylko zapisane dane. Zapisz lub odrzuć zmiany w narzędziu, aby
              skorzystać z pozostałych opcji.
            </p>
          )}
          <div class="data-pair">
            {damaged !== null ? (
              <Button
                data-testid="backup-download-damaged"
                onClick={() => download(damaged, "klasownia-odzyskiwanie")}
              >
                <Icon name="download" />
                Pobierz uszkodzony zapis
              </Button>
            ) : (
              <Button
                data-testid="backup-download"
                disabled={flow.busy()}
                onClick={() => downloadCopy(flow)}
              >
                <Icon name="download" />
                Pobierz kopię
              </Button>
            )}
            <Button
              data-testid="backup-choose-file"
              disabled={props.dirty || flow.busy()}
              onClick={() => fileField.click()}
            >
              <Icon name="upload" />
              Wczytaj z pliku
            </Button>
          </div>
          <input
            ref={fileField}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={chooseFile}
          />
        </section>
      )}
      {flow.page() === "restore" && (
        <section class="sync-steps">
          <DataSummary icon="upload" title="Zawartość kopii" warning>
            Klasy: {backup()?.workspace.classes.length} · Zestawy:{" "}
            {backup()?.ocenomat.machines.length}
          </DataSummary>
          <p>
            Kopia zastąpi klasy, aktywności i zestawy Ocenomatu
            {enrolled ? " na wszystkich urządzeniach" : " w tej przeglądarce"}. Motyw się nie
            zmieni.
          </p>
          <Button
            variant="danger"
            disabled={flow.busy()}
            data-testid="backup-restore"
            onClick={restore}
          >
            {enrolled ? "Zastąp dane na wszystkich urządzeniach" : "Wczytaj kopię"}
          </Button>
        </section>
      )}
    </>
  );
}
