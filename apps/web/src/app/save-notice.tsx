import { createSignal, Show } from "solid-js";
import { Button, DialogFrame } from "../ui/controls.tsx";
import { showSaveNotice } from "./tab-sync.ts";
import { adoptWorkspaceSave } from "./workspace.tsx";

/** Follow committed saves where the mounted view can safely accept them. */
export function SaveNotice() {
  const [loading, setLoading] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  let trigger!: HTMLButtonElement, cancel!: HTMLButtonElement, dialog!: HTMLDialogElement;
  async function reload() {
    if (loading()) return;
    setLoading(true);
    const updated = await adoptWorkspaceSave(() => dialog.open, true);
    setLoading(false);
    setFailed(!updated);
    if (updated) dialog.close();
  }

  function load() {
    setFailed(false);
    dialog.showModal();
    cancel.focus({ preventScroll: true });
  }

  return (
    <>
      <Show when={showSaveNotice()}>
        <aside class="alert save-notice" data-testid="save-notice" aria-label="Nowszy zapis">
          <span role="status">Inna karta zapisała nowsze dane.</span>
          <Button data-testid="save-notice-load" ref={trigger} variant="text" onClick={load}>
            Wczytaj nowszy zapis
          </Button>
        </aside>
      </Show>
      <dialog
        ref={dialog}
        data-testid="save-notice-dialog"
        class="kl-dialog dialog"
        aria-labelledby="newer-save-title"
        onCancel={(event) => {
          if (loading()) event.preventDefault();
        }}
        onClose={() => {
          if (trigger?.isConnected) trigger.focus({ preventScroll: true });
          else document.getElementById("main")?.focus({ preventScroll: true });
        }}
      >
        <div class="dialog-layout">
          <DialogFrame
            id="newer-save-title"
            title="Wczytać nowszy zapis?"
            actions={
              <>
                <Button ref={cancel} variant="text" onClick={() => !loading() && dialog.close()}>
                  Wróć do zmian
                </Button>
                <Button
                  variant="danger"
                  data-testid="save-notice-discard"
                  aria-disabled={loading() ? "true" : undefined}
                  onClick={reload}
                >
                  Odrzuć zmiany i wczytaj
                </Button>
              </>
            }
          >
            <p>Wczytanie zapisu z innej karty odrzuci niezapisane zmiany w tej karcie.</p>
            <Show when={failed()}>
              <p class="kl-error" role="status">
                Nie udało się wczytać zapisu. Spróbuj ponownie.
              </p>
            </Show>
          </DialogFrame>
        </div>
      </dialog>
    </>
  );
}
