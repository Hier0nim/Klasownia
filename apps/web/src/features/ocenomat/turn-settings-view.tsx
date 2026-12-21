import { For, Show } from "solid-js";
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
  return (
    <>
      <div class="locker-source">
        <Field id="locker-roster" label="Lista uczestników">
          <select
            class="kl-field"
            id="locker-roster"
            data-testid="locker-roster"
            onChange={(event) => {
              // Resolve by option slot so native string conversion cannot change an opaque key.
              const slot = event.currentTarget.selectedIndex - 1;
              settings.setKey(
                slot === settings.sources.length
                  ? "new:ocenomat"
                  : (settings.sources[slot]?.[0] ?? ""),
              );
            }}
          >
            <option value="" selected={!settings.key()}>
              Bez losowania
            </option>
            <For each={settings.sources}>
              {([key, source]) => (
                <option value={key} selected={settings.key() === key}>
                  {source.option ?? source.label}
                </option>
              )}
            </For>
            {props.quickList !== undefined && <option value="new:ocenomat">Nowa lista</option>}
          </select>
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
          <summary>
            {props.listScope === "quick"
              ? "Nazwij listę lub zapisz jako klasę"
              : "Zapisz jako klasę"}
          </summary>
          <label class="kl-label">
            {props.listScope === "quick" ? "Nazwa listy lub klasy" : "Nazwa klasy"}
            <input
              class="kl-field"
              name="list-name"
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
