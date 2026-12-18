import { createSignal, flush, Show } from "solid-js";
import { installBackdrop } from "../ui/backdrop.ts";
import { Icon } from "../ui/icon.tsx";
import { apiOrigin, logoutPending } from "../features/sync/transport/http.ts";
import { SyncPanel, SyncStatus } from "../features/sync/sync-dialog.tsx";
import { BackupPanel } from "./backup-dialog.tsx";
import { enrolled, persistence } from "./browser-storage.ts";
import { saveState } from "./save-state.ts";
import { focusNavigation } from "./navigation.ts";
import "./data-dialog.css";

const headings = {
  home: "Moje dane",
  restore: "Wczytać kopię?",
  pin: "Kod do połączenia",
  code: "Połącz urządzenia",
  comparing: "Czekamy na zgodę",
  review: "Połączyć urządzenie?",
  waiting: "Czekamy na dane",
  switch: "Wspólne dane",
  upload: "Co udostępnić?",
  key: "Plik odzyskiwania",
  email: enrolled ? "Dodaj e-mail" : "Zaloguj się",
  collision: "Adres jest już zajęty",
  devices: "Połączone urządzenia",
  logout: "Wylogować się?",
  leave: "Wylogować się?",
};

/** Shared navigation and transaction guard for the current dialog visit. */
export interface DataFlow {
  invitationId?: string;
  page: () => keyof typeof headings;
  go: (page: keyof typeof headings) => void;
  busy: () => boolean;
  locked: () => boolean;
  setBusy: (busy: boolean, lock?: boolean) => void;
  status: () => { kind: "backup" | "sync"; text: string };
  notify: (kind: "backup" | "sync", text: string) => void;
  focus: () => void;
  active: () => boolean;
}

/** Match reading order to the available actions when a save needs immediate attention. */
function DataBody(props: { flow: DataFlow; dirty: boolean }) {
  const { flow, dirty } = props;
  const backupFirst = saveState() !== "saved";
  return (
    <div class="dialog-body data-body">
      {flow.locked() && (
        <p role="status" class="muted">
          Trwa zapisywanie…
        </p>
      )}
      <p
        role="status"
        class="data-message"
        data-testid={flow.status().kind === "backup" ? "backup-status" : "sync-message"}
        hidden={!flow.status().text}
      >
        {flow.status().text}
      </p>
      {enrolled && flow.page() === "home" && <SyncStatus detail />}
      {backupFirst && <BackupPanel flow={flow} dirty={dirty} />}
      {apiOrigin && persistence.damaged === null && !dirty && <SyncPanel flow={flow} />}
      {!backupFirst && <BackupPanel flow={flow} dirty={dirty} />}
    </div>
  );
}

/** Back and Close dispose the entire visit, including file inputs, camera and timers. */
export function createDataDialog(hasDraft: () => boolean) {
  const [visit, setVisit] = createSignal<DataFlow>();
  let dialog!: HTMLDialogElement, opener!: HTMLElement;
  function reset(invitationId?: string) {
    const [page, go] = createSignal<keyof typeof headings>("home");
    const [busy, setBusy] = createSignal(false);
    const [locked, setLocked] = createSignal(false);
    const [status, setStatus] = createSignal<ReturnType<DataFlow["status"]>>({
      kind: "sync",
      text:
        apiOrigin && logoutPending()
          ? "Wylogowano lokalnie. Po połączeniu z internetem zakończymy sesję na serwerze."
          : "",
    });
    let focusPending = false;
    const flow: DataFlow = {
      invitationId,
      page,
      busy,
      locked,
      status,
      notify(kind, text) {
        setStatus({ kind, text });
      },
      setBusy(value, lock = false) {
        setBusy(value);
        setLocked(value && lock);
        if (value && lock) focusPending = true;
        if (!flow.active()) return;
        // Solid batches both fields; expiry and deferred focus read the settled state.
        flush();
        if (!value && focusPending) flow.focus();
      },
      active: () => dialog.open && visit() === flow,
      go(next) {
        if (!flow.active() || next === page()) return;
        flow.notify("sync", "");
        go(next);
        flush();
        flow.focus();
      },
      focus() {
        if (!flow.active()) return;
        focusPending = busy();
        if (focusPending) return;
        flush();
        const body = dialog.querySelector(".dialog-body");
        if (body) body.scrollTop = 0;
        const field = dialog.querySelector<HTMLInputElement>("input[required]:enabled");
        (field ?? dialog.querySelector("h2"))?.focus({ preventScroll: true });
      },
    };
    setVisit(flow);
    flush();
    return flow;
  }
  function open(trigger: HTMLElement) {
    opener = trigger;
    const flow = reset();
    dialog.showModal();
    flow.focus();
  }
  function close() {
    if (!visit()?.locked()) dialog.close();
  }
  return {
    open,
    openInvitation(id: string) {
      if (
        !apiOrigin ||
        document.querySelector("dialog[open]") ||
        document.body.classList.contains("board")
      )
        return;
      opener = document.querySelector<HTMLElement>(".data-link")!;
      const flow = reset(id);
      dialog.showModal();
      if (enrolled || hasDraft() || persistence.damaged !== null || logoutPending()) {
        flow.notify(
          "sync",
          enrolled ? "To urządzenie jest już połączone." : "Nie można teraz połączyć urządzeń.",
        );
        flow.focus();
      } else flow.go("code");
    },
    Dialog: () => (
      <dialog
        ref={(node) => {
          dialog = node;
          installBackdrop(node, close);
        }}
        class="kl-dialog data-dialog"
        data-testid="data-dialog"
        aria-labelledby="data-heading"
        onCancel={(event) => {
          if (visit()?.locked()) event.preventDefault();
        }}
        onClose={() => {
          if (dialog.open) return;
          setVisit(undefined);
          focusNavigation(opener, "data");
        }}
      >
        <Show when={visit()} keyed>
          {(flow) => (
            <div class="data-layout">
              <header class="dialog-heading">
                {flow.page() !== "home" && (
                  <button
                    type="button"
                    class="dialog-dismiss kl-focus data-back"
                    aria-label="Wróć do moich danych"
                    data-testid="data-back"
                    disabled={flow.locked()}
                    onClick={() => reset().focus()}
                  >
                    <Icon name="back" />
                  </button>
                )}
                <h2 tabindex="-1" data-testid="data-heading" id="data-heading">
                  {headings[flow.page()]}
                </h2>
                <button
                  type="button"
                  class="dialog-dismiss kl-focus"
                  aria-label="Zamknij"
                  data-testid="data-close"
                  disabled={flow.locked()}
                  onClick={close}
                >
                  <Icon name="close" />
                </button>
              </header>
              <DataBody flow={flow} dirty={hasDraft()} />
            </div>
          )}
        </Show>
      </dialog>
    ),
  };
}
