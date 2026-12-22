import { Show } from "solid-js";
import { RosterSelect } from "../classes/roster-select.tsx";
import { Segmented } from "../../ui/controls.tsx";
import { Field } from "../../ui/patterns.tsx";
import { Attendance } from "../classes/attendance.tsx";
import { RosterEditor } from "../classes/roster-editor.tsx";
import type { createTurnSettings } from "./turn-settings.ts";

/** Only switching sources replaces the editor. Mode changes leave the draft mounted. */
export function TurnSettings(props: {
  settings: ReturnType<typeof createTurnSettings>;
  quickList?: string;
  listScope?: "quick" | "named";
}) {
  const settings = props.settings;
  const options = settings.sources.map(([id, source]) => ({
    id,
    name: source.option ?? source.label ?? "",
  }));
  if (props.quickList !== undefined) options.push({ id: "new:ocenomat", name: "Nowa lista" });
  return (
    <>
      <div class="locker-source">
        <Field id="locker-roster" label="Lista uczestników">
          <RosterSelect
            id="locker-roster"
            testId="locker-roster"
            empty="Bez losowania"
            selected={settings.key()}
            options={options}
            onPick={(id) => settings.setKey(id)}
          />
        </Field>
        {settings.key() && (
          <Segmented
            name="locker-turn-mode"
            label="Tryb losowania"
            value={settings.mode()}
            options={[
              { value: "single", label: "Jedna osoba" },
              { value: "queue", label: "Kolejka" },
            ]}
            onChange={settings.setMode}
          />
        )}
      </div>
      {settings.resetsProgress() && (
        <p role="alert" data-testid="locker-reset-warning">
          Zapisanie zmian wyczyści kolejkę i wyniki losowania uczestników.
        </p>
      )}
      {props.quickList !== undefined && (
        <fieldset
          disabled={settings.key() !== "new:ocenomat"}
          hidden={settings.key() !== "new:ocenomat"}
        >
          {props.quickList && <p class="kl-hint">Zamiast: {props.quickList}</p>}
          <RosterEditor students={[]} />
        </fieldset>
      )}
      {props.listScope && (
        <details>
          <summary data-testid="locker-name-options">
            {props.listScope === "quick"
              ? "Nazwij listę lub zapisz jako klasę"
              : "Zapisz jako klasę"}
          </summary>
          <label class="kl-label">
            {props.listScope === "quick" ? "Nazwa listy lub klasy" : "Nazwa klasy"}
            <input
              class="kl-field"
              name="list-name"
              data-testid="locker-list-name"
              maxlength="60"
              onInput={(event) => settings.setListName(event.currentTarget.value)}
              value={settings.listName()}
            />
          </label>
          {props.listScope === "quick" && (
            <label class="kl-choice">
              <input
                type="checkbox"
                name="promote"
                checked={settings.promote()}
                onChange={(event) => settings.setPromote(event.currentTarget.checked)}
              />
              Zapisz jako klasę
            </label>
          )}
        </details>
      )}
      <Show
        when={settings.attendance()}
        keyed
        fallback={
          settings.key() === "new:ocenomat" ? null : settings.key() ? (
            <p role="alert" data-testid="attendance-warning">
              Lista zawiera powtórzone identyfikatory. Wybierz inną listę albo wyłącz losowanie.
            </p>
          ) : (
            <p class="kl-hint">
              {settings.sources.length || props.quickList !== undefined
                ? "Wybierz listę, aby wylosować osobę albo ułożyć kolejkę."
                : "Dodaj klasę w Moich klasach albo wklej listę w Losiku."}
            </p>
          )
        }
      >
        {(draft) => <Attendance draft={draft} shared={settings.shared()} heading />}
      </Show>
    </>
  );
}
