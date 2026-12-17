import { DataSummary } from "../../../app/data-summary.tsx";
import type { DataFlow } from "../../../app/data-dialog.tsx";
import { createSignal, For } from "solid-js";
import { downloadCopy } from "../../../app/backup-dialog.tsx";
import { persistence, wakeDelivery } from "../../../app/browser-storage.ts";
import { anotherTabHasDraft, otherDraft } from "../transport/draft-lock.ts";
import { Button } from "../../../ui/controls.tsx";
import type { Action, Enrollment } from "./commands.ts";
import { activate, current as isCurrent, destination, pull } from "../transport/http.ts";
import { setSyncStatus } from "../transport/delivery.ts";

type State = Awaited<ReturnType<typeof persistence.sync.read>>;
function explain(action?: Action) {
  switch (action?.kind) {
    case undefined:
      return "Zachowaliśmy kopię lokalnych zmian. Porównaj ją z danymi z serwera.";
    case "deleteClass":
    case "deleteLesson":
      return "Nie usunięto danych. Przejrzyj aktualną wersję i potwierdź usunięcie ponownie.";
    case "timer":
      return "Inne urządzenie zmieniło odliczanie. Obowiązuje czas przyjęty na serwerze.";
    case "draw":
    case "turn":
      return "Tego losowania nie przyjęto. Sprawdź wspólny wynik.";
    case "renamePupil":
      return `Nie zapisano zmiany imienia z „${action.student.name}” na „${action.name}”. Porównaj z aktualną listą przed ponowną edycją.`;
    case "attendance":
      return "Nie zmieniono obecności. Sprawdź listę, utworzone drużyny i przypięte osoby.";
    default:
      return "Serwer nie przyjął zmian. Porównaj własną kopię z aktualnymi danymi.";
  }
}
/** An explicit refresh preserves the rejected save separately and never resends it. */
export function Reconciliation(props: {
  flow: DataFlow;
  scope: Enrollment;
  run: (work: () => Promise<void>) => Promise<void>;
}) {
  const [state, setState] = createSignal<State>();
  const [discard, setDiscard] = createSignal<string>();
  const { sync } = persistence;
  const scope = props.scope;
  const load = async () => setState(await sync.read());
  void load().catch(() => setSyncStatus("attention"));
  async function refresh() {
    const current = await sync.read();
    if (
      current.revision !== state()?.revision ||
      current.replica.restore ||
      (current.first?.attempt && !current.replica.blocked)
    )
      throw new Error("Unconfirmed save");
    const target = await destination();
    if (scope.workspaceId !== target.workspaceId || scope.deviceId !== target.deviceId)
      throw new Error("Different session");
    const next = { ...scope, generation: target.generation };
    const incoming = await pull(next);
    if (!isCurrent(scope)) throw new Error("Enrollment changed");
    if (!props.flow.active()) return;
    props.flow.setBusy(true, true);
    if (await anotherTabHasDraft(scope)) return props.flow.notify("sync", otherDraft);
    await sync.refresh(next, incoming, current.revision);
    activate(next, scope);
    location.reload();
  }
  async function dismiss(id: string) {
    props.flow.setBusy(true, true);
    await sync.dismiss(id);
    const current = await sync.read();
    setState(current);
    if (!current.first && !current.replica.blocked && !current.replica.rejected?.length)
      setSyncStatus("pending");
    wakeDelivery();
  }
  const unsupported = () => state()?.first && !state()?.first?.attempt;
  const unsaved = () =>
    state() && !state()?.first && !state()?.replica.restore && persistence.hasUnsavedWorkspace();
  return (
    <>
      {(unsupported() || state()?.replica.blocked || unsaved()) && (
        <section class="sync-steps" data-testid="sync-attention">
          <DataSummary icon="alert" title="Zmiany wymagają uwagi" warning>
            {unsaved()
              ? "Masz niezapisane zmiany."
              : unsupported()
                ? "Część zmian jest tylko na tym urządzeniu. Kolejne czekają."
                : "Na serwerze zastąpiono dane lub brakuje historii. Nie wyślemy poprzednich zmian."}{" "}
            Po wczytaniu wspólnych danych zachowamy niewysłane zmiany w osobnej kopii.
          </DataSummary>
          <Button
            data-testid="sync-export-local"
            disabled={props.flow.busy()}
            onClick={() => downloadCopy(props.flow)}
          >
            Pobierz bieżący zapis
          </Button>
          <Button
            variant="primary"
            data-testid="sync-refresh"
            disabled={props.flow.busy()}
            onClick={() => props.run(refresh)}
          >
            Zachowaj kopię i wczytaj dane z serwera
          </Button>
        </section>
      )}
      <For each={state()?.replica.rejected ?? []}>
        {(item) => (
          <div class="sync-steps" data-testid="sync-rejected">
            <DataSummary icon="alert" warning title={new Date(item.when).toLocaleString("pl-PL")}>
              {explain(item.action)}
            </DataSummary>
            <Button
              data-testid="sync-recovery-export"
              disabled={props.flow.busy()}
              onClick={() => downloadCopy(props.flow, item.id)}
            >
              Pobierz niewysłaną wersję
            </Button>
            {discard() === item.id ? (
              <Button
                data-testid="sync-discard-confirm"
                variant="danger"
                disabled={props.flow.busy()}
                onClick={() => props.run(() => dismiss(item.id))}
              >
                Usuń tę kopię z przeglądarki
              </Button>
            ) : (
              <Button
                variant="text"
                data-testid="sync-discard"
                disabled={props.flow.busy()}
                onClick={() => setDiscard(item.id)}
              >
                Usuń kopię
              </Button>
            )}
          </div>
        )}
      </For>
    </>
  );
}
