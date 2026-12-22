import { DataSummary } from "./data-summary.tsx";
import { createSignal } from "solid-js";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/icon.tsx";
import type { DataFlow } from "./data-dialog.tsx";
import {
  exportSession,
  importSession,
  previewSession,
  restoreRequiresReload,
  storageDescription,
} from "./workspace.tsx";
import { isShared } from "./account-store.ts";
import { ApiError } from "../features/sync/transport/http.ts";

function download(contents: string, prefix: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = prefix + "-" + new Date().toISOString().slice(0, 10) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadCopy(flow: DataFlow) {
  if (!flow.active() || flow.busy()) return;
  flow.setBusy(true);
  flow.notify("backup", "");
  try {
    const copy = await exportSession();
    if (!flow.active()) return;
    download(JSON.stringify(copy), "klasownia");
    flow.notify("backup", "Rozpoczęto pobieranie kopii.");
    return true;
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
  const notice = storageDescription();
  const reload = restoreRequiresReload();
  const [backup, setBackup] = createSignal<Awaited<ReturnType<typeof previewSession>>>();
  const setMessage = (text: string) => flow.notify("backup", text);
  let fileField!: HTMLInputElement;
  let revision = 0;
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
      const result = await previewSession(await file.text());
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

  async function restore() {
    const selected = backup();
    if (!selected || !flow.active() || flow.busy() || props.dirty) return;
    flow.setBusy(true, true);
    try {
      if (!(await importSession(selected))) {
        setMessage("Kopia zawiera nieprawidłowy czas odliczania. Wybierz inną kopię.");
        return;
      }
    } catch (error) {
      setMessage(
        error instanceof ApiError && error.status === 413
          ? "Kopia jest za duża. Wspólne dane pozostały bez zmian."
          : "Nie udało się wczytać kopii. Sprawdź bieżące dane i wybierz plik ponownie.",
      );
      return;
    } finally {
      flow.setBusy(false);
    }
    flow.close();
  }

  return (
    <>
      {flow.page() === "home" && (
        <section class="data-group">
          <h3>Kopia zapasowa</h3>
          {notice && <p class="muted">{notice}</p>}
          {props.dirty && <p class="muted">Kopia pomija niezapisane zmiany.</p>}
          <div class="data-pair">
            <Button
              data-testid="backup-download"
              disabled={reload || flow.busy()}
              onClick={() => downloadCopy(flow)}
            >
              <Icon name="download" />
              Pobierz kopię
            </Button>
            <Button
              data-testid="backup-choose-file"
              disabled={reload || props.dirty || flow.busy()}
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
            disabled={reload || props.dirty}
            hidden
            onChange={chooseFile}
          />
        </section>
      )}
      {flow.page() === "restore" && (
        <section class="sync-steps">
          <DataSummary icon="upload" title="Zawartość kopii">
            {backup()?.replacement
              ? `Klasy i listy: ${backup()?.replacement?.preview.groups} · Osoby: ${backup()?.replacement?.preview.people}`
              : `Klasy: ${backup()?.classes}`}{" "}
            · Zestawy: {backup()?.sets}
          </DataSummary>
          {backup()?.migrated && (
            <p>
              W Losiku i Składach wczytamy wyniki do bieżących list. Pominiemy puste lekcje, nazwy
              lekcji, oznaczenia archiwum i osobne listy uczestników z tych lekcji. Zachowaj
              oryginalny plik.
            </p>
          )}
          <p>
            {isShared()
              ? "Kopia zastąpi dane wspólne na wszystkich połączonych urządzeniach. Motyw zostanie bez zmian."
              : backup()?.classroom
                ? "Kopia zastąpi dane w tej przeglądarce."
                : "Starszą kopię otworzysz tylko w tej karcie do odświeżenia strony. Zapisane klasy i listy pozostaną bez zmian."}
          </p>
          <Button
            variant="danger"
            disabled={flow.busy()}
            data-testid="backup-restore"
            onClick={restore}
          >
            {isShared() ? "Zastąp dane na wszystkich urządzeniach" : "Wczytaj kopię"}
          </Button>
        </section>
      )}
    </>
  );
}
