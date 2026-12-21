import { render } from "@solidjs/web";
import { Button, DialogFrame } from "../ui/controls.tsx";
import { hasDialogDraft } from "../ui/dismiss.ts";
import { requireId } from "../ui/dom.ts";
import { current } from "../features/sync/transport/http.ts";
import { activeSession, hasPendingSession, stopDelivery } from "./account-store.ts";

/** Hide shared data when a revocation or another tab's logout wins a race with a draft. */
export function guardEnrollment(unsaved: () => boolean) {
  const session = activeSession();
  if (!session || session.kind !== "shared") return;
  const shared = session;
  let stale = false;
  let checking = false;

  async function check() {
    if (stale || checking) return;
    if (current(shared.scope)) return;
    checking = true;
    try {
      const hasOpenDraft = Array.from(
        document.querySelectorAll<HTMLDialogElement>("dialog[open]"),
      ).some(hasDialogDraft);
      const pending = await hasPendingSession().catch(() => true);
      if (!unsaved() && !hasOpenDraft && !pending) {
        location.reload();
        return;
      }
      stale = true;
      stopDelivery();
      const app = requireId("app");
      app.hidden = true;
      let dialog!: HTMLDialogElement;
      render(
        () => (
          <dialog
            ref={(node) => {
              dialog = node;
            }}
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
                    Wróć do danych lokalnych
                  </Button>
                }
              >
                <p>
                  Sesja się zmieniła. Po odświeżeniu niezapisane wpisy z tej karty znikną.
                  {pending &&
                    " Aby sprawdzić niewysłane zmiany, połącz się ponownie z tym samym kontem."}
                </p>
              </DialogFrame>
            </div>
          </dialog>
        ),
        document.body.appendChild(document.createElement("div")),
      );
      dialog.showModal();
    } finally {
      checking = false;
    }
  }

  window.addEventListener("storage", check);
  window.addEventListener("pageshow", check);
  window.addEventListener("klasownia-enrollment-changed", check);
  void check();
}
