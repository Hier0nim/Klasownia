import { downloadCopy } from "../../../app/backup-dialog.tsx";
import type { DataFlow } from "../../../app/data-dialog.tsx";
import { DataSummary } from "../../../app/data-summary.tsx";
import type { TeachingData } from "../../../app/teaching-documents.ts";
import { Button } from "../../../ui/controls.tsx";
import { Icon } from "../../../ui/icon.tsx";

/** Never infer consent to upload from pairing, authentication or an empty shared workspace. */
export function WorkspaceChoice(props: {
  flow: DataFlow;
  local: TeachingData;
  join: (mode: "upload" | "switch" | "empty") => void;
}) {
  const { flow } = props;
  const switching = () => flow.page() === "switch";
  return (
    <section class="sync-steps">
      <DataSummary icon="data" title="W tej przeglądarce">
        Klasy: {props.local.workspace.classes.length} · Zestawy:{" "}
        {props.local.ocenomat.machines.length} · Mecze: {props.local.workspace.game.matches.length}
      </DataSummary>
      <p>
        {switching()
          ? "Wspólne dane otworzą się zamiast lokalnych. Dane lokalne zostaną tu osobno."
          : "Możesz udostępnić kopię lub zacząć od zera. Oryginał zostanie w tej przeglądarce."}
      </p>
      <Button
        variant="text"
        disabled={flow.busy()}
        data-testid="sync-local-export"
        onClick={() => downloadCopy(flow)}
      >
        <Icon name="download" />
        Pobierz kopię lokalną
      </Button>
      <p>Każde połączone urządzenie ma pełny dostęp do wspólnych danych.</p>
      <p class="muted">Na wspólnym komputerze wyloguj się po pracy.</p>
      {switching() ? (
        <Button
          variant="primary"
          data-testid="sync-switch"
          disabled={flow.busy()}
          onClick={() => props.join("switch")}
        >
          Przejdź do wspólnych danych
        </Button>
      ) : (
        <>
          <Button
            variant="primary"
            data-testid="sync-upload"
            disabled={flow.busy()}
            onClick={() => props.join("upload")}
          >
            Udostępnij kopię moich danych
          </Button>
          <Button
            data-testid="sync-empty"
            disabled={flow.busy()}
            onClick={() => props.join("empty")}
          >
            Zacznij bez danych lokalnych
          </Button>
        </>
      )}
    </section>
  );
}
