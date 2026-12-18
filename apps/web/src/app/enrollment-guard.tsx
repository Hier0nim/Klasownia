import { Button, DialogFrame } from "../ui/controls.tsx";
import { hasDialogDraft } from "../ui/dismiss.ts";
import { render } from "@solidjs/web";
import { enrolled, persistence, watchStorage } from "./browser-storage.ts";
import { current, enrollment } from "../features/sync/transport/http.ts";
import { markDraft } from "../features/sync/transport/draft-lock.ts";

/** Protect edits before a local replacement, and fence a late restore or revocation. */
export function guardEnrollment(unsaved: () => boolean) {
  const scope = enrolled;
  if (!scope) return;
  const dirty = () =>
    unsaved() ||
    persistence.hasUnsavedWorkspace() ||
    Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).some(hasDialogDraft);
  let release: (() => void) | undefined;
  let stale = false;
  function update() {
    if (stale) return;
    if (!dirty()) {
      release?.();
      release = undefined;
    } else release ??= markDraft(scope!);
  }
  for (const event of ["input", "change", "click"]) document.addEventListener(event, update);
  // A revocation in this tab changes the binding without a storage event.
  watchStorage(() => {
    check();
    update();
  });

  function check() {
    if (current(enrolled)) return;
    const signedOut = enrollment()?.enrollmentId !== enrolled?.enrollmentId;
    const app = document.getElementById("app")!;
    if (signedOut) app.hidden = true;
    if (stale) return;
    stale = true;
    release?.();
    if (!dirty() && !persistence.hasPendingWrite()) return location.reload();
    // The change won the race with a new draft. The old database binding is no longer writable.
    let dialog!: HTMLDialogElement;
    render(
      () => (
        <dialog
          ref={dialog}
          class="kl-dialog dialog"
          aria-labelledby="stale-title"
          data-testid="stale-dialog"
          onCancel={(event) => event.preventDefault()}
        >
          <div class="dialog-layout">
            <DialogFrame
              id="stale-title"
              title="Wspólne dane są już niedostępne"
              actions={
                <Button
                  variant="danger"
                  data-testid="stale-reload"
                  onClick={() => location.reload()}
                >
                  Odrzuć zmiany i odśwież
                </Button>
              }
            >
              <p>
                W innej karcie zmieniono dane lub zakończono sesję. Nie można zapisać zmian z tej
                karty.
              </p>
            </DialogFrame>
          </div>
        </dialog>
      ),
      document.body.appendChild(document.createElement("div")),
    );
    dialog.showModal();
  }
  window.addEventListener("storage", check);
  window.addEventListener("pageshow", check);
}
