import { createSignal, flush } from "solid-js";
import { Button, DialogFrame } from "../ui/controls.tsx";
import { requireId } from "../ui/dom.ts";
import { parseBackup, type ParsedBackup } from "./backup.ts";
import { persistence } from "./browser-storage.ts";

/** Download JSON or the original bytes of a damaged save. */
function download(contents: string, prefix: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = prefix + "-" + new Date().toISOString().slice(0, 10) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Offer a backup or restore. The Ocenomat editor can block restore while it has unsaved work. */
export function BackupControl(props: {
  damaged: string | null;
  ocenomat: () => { isDirty: () => boolean; isSaving: () => boolean };
}) {
  const needsRecovery = props.damaged !== null;
  const [backup, setBackup] = createSignal<ParsedBackup | null>(null);
  const [message, setMessage] = createSignal("");
  const [dirty, setDirty] = createSignal(false);
  const [restoring, setRestoring] = createSignal(false);
  let dialog!: HTMLDialogElement, fileField!: HTMLInputElement, trigger!: HTMLButtonElement;
  let revision = 0;

  /** Refresh backup scope whenever the teacher opens the dialog. */
  function open() {
    setBackup(null);
    setMessage("");
    setDirty(props.ocenomat().isDirty() || props.ocenomat().isSaving());
    flush();
    dialog.showModal();
  }

  /** Download saved lessons and Ocenomat sets in one file. */
  async function exportFile() {
    try {
      const file = await persistence.exportBackup();
      download(JSON.stringify(file), "klasownia");
      setMessage("Rozpoczęto pobieranie kopii.");
    } catch {
      setMessage("Nie udało się pobrać kopii. Sprawdź dostęp przeglądarki do zapisu.");
    }
  }

  /** Ignore validation results if the dialog closed or a newer file was chosen. */
  async function chooseFile(event: Event & { currentTarget: HTMLInputElement }) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const request = ++revision;
    setMessage("");
    try {
      const result = parseBackup(await file.text());
      if (request !== revision || !dialog.open) return;
      setBackup(result);
      flush();
      requireId("backup-heading").focus();
    } catch (error) {
      if (request === revision && dialog.open)
        setMessage(
          error instanceof Error && !(error instanceof SyntaxError)
            ? error.message
            : "Nie można odczytać pliku. Wybierz kopię w formacie JSON.",
        );
    }
  }

  /** Replace the confirmed data and restart the app from the restored records. */
  async function restore() {
    const selected = backup();
    if (restoring() || !selected) return;
    setRestoring(true);
    try {
      const saved = await persistence.restore(selected);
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
      setMessage(
        "Brak miejsca lub dostępu do zapisu. Sprawdź ustawienia przeglądarki i spróbuj ponownie.",
      );
    } finally {
      setRestoring(false);
    }
  }

  /** Describe which records the selected file replaces. @param selected Validated backup. */
  function backupScope(selected: ParsedBackup | null) {
    if (!selected)
      return needsRecovery
        ? "Pobierz uszkodzone dane lub wczytaj poprawną kopię."
        : "Zapisz klasy, aktywności i skrytki w jednym pliku. Motyw zostaje w tej przeglądarce.";
    const sets = selected.ocenomat.machines.length;
    return `Ta kopia zastąpi klasy, aktywności i zestawy Ocenomatu. Klasy: ${selected.workspace.classes.length}. Zestawy: ${sets}. Motyw się nie zmieni.`;
  }

  return (
    <>
      <button
        class="backup-link kl-focus"
        data-testid="backup-open"
        type="button"
        ref={trigger}
        onClick={open}
        aria-haspopup="dialog"
      >
        Kopia zapasowa
      </button>
      <dialog
        ref={dialog}
        class="kl-dialog dialog"
        aria-labelledby="backup-heading"
        data-testid="backup-dialog"
        onCancel={(event) => {
          if (restoring()) event.preventDefault();
        }}
        onClose={() => {
          revision++;
          trigger.focus();
        }}
      >
        <div class="dialog-layout">
          <DialogFrame
            id="backup-heading"
            title={backup() ? "Wczytać kopię?" : "Kopia zapasowa"}
            actions={
              <>
                <Button
                  variant="text"
                  disabled={restoring()}
                  data-testid="backup-close"
                  onClick={() => dialog.close()}
                >
                  {backup() ? "Anuluj" : "Zamknij"}
                </Button>
                {backup() ? (
                  <Button
                    variant="primary"
                    disabled={restoring()}
                    data-testid="backup-restore"
                    onClick={restore}
                  >
                    Wczytaj kopię
                  </Button>
                ) : (
                  <>
                    <Button
                      disabled={dirty()}
                      data-testid="backup-choose-file"
                      onClick={() => fileField.click()}
                    >
                      Wybierz plik kopii
                    </Button>
                    {!needsRecovery && (
                      <Button variant="primary" onClick={exportFile} data-testid="backup-download">
                        Pobierz kopię
                      </Button>
                    )}
                  </>
                )}
              </>
            }
          >
            <p>{backupScope(backup())}</p>
            {dirty() && (
              <p class="muted">
                Kopia obejmuje zapisane zestawy. Zapisz lub odrzuć zmiany w edytorze, aby wczytać
                plik.
              </p>
            )}
            {needsRecovery && !backup() && (
              <>
                <p class="muted">
                  Nie można odczytać zapisu. Pobierz oryginał, a potem wczytaj pełną kopię Klasowni.
                </p>
                <Button
                  data-testid="backup-download-damaged"
                  onClick={() => {
                    if (props.damaged !== null) download(props.damaged, "klasownia-odzyskiwanie");
                  }}
                >
                  Pobierz uszkodzony zapis
                </Button>
              </>
            )}
            <p role="status" data-testid="backup-status" hidden={!message()}>
              {message()}
            </p>
            <input
              ref={fileField}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={chooseFile}
            />
          </DialogFrame>
        </div>
      </dialog>
    </>
  );
}
