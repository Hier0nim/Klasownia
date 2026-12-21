import { DataSummary } from "./data-summary.tsx";
import { createSignal } from "solid-js";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/icon.tsx";
import type { DataFlow } from "./data-dialog.tsx";
import { parseBackup, type ParsedBackup } from "./backup.ts";
import { exportSession, importSession } from "./workspace.tsx";

function download(contents: string, prefix: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = prefix + "-" + new Date().toISOString().slice(0, 10) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCopy(flow: DataFlow) {
  if (!flow.active() || flow.busy()) return;
  flow.setBusy(true);
  flow.notify("backup", "");
  try {
    download(JSON.stringify(exportSession()), "klasownia");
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
  const [backup, setBackup] = createSignal<ParsedBackup>();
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
      const result = parseBackup(await file.text());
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

  function restore() {
    const selected = backup();
    if (!selected || !flow.active() || flow.busy() || props.dirty) return;
    if (!importSession(selected)) {
      setMessage("Kopia zawiera nieprawidłowy czas odliczania. Wybierz inną kopię.");
      return;
    }
    flow.close();
  }

  return (
    <>
      {flow.page() === "home" && (
        <section class="data-group">
          <h3>Kopia zapasowa</h3>
          {props.dirty && (
            <p class="muted">
              Kopia zawiera tylko zapisane dane. Zapisz lub odrzuć zmiany w narzędziu, aby
              skorzystać z pozostałych opcji.
            </p>
          )}
          <div class="data-pair">
            <Button
              data-testid="backup-download"
              disabled={flow.busy()}
              onClick={() => downloadCopy(flow)}
            >
              <Icon name="download" />
              Pobierz kopię
            </Button>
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
          <p>Kopia zastąpi dane w tej karcie do odświeżenia strony. Motyw się nie zmieni.</p>
          <Button
            variant="danger"
            disabled={flow.busy()}
            data-testid="backup-restore"
            onClick={restore}
          >
            Wczytaj kopię
          </Button>
        </section>
      )}
    </>
  );
}
