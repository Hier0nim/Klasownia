import { For, Show } from "solid-js";
import { Segmented } from "../../ui/controls.tsx";
import { Field } from "../../ui/patterns.tsx";
import { Attendance } from "../classes/attendance.tsx";
import type { createTurnSettings } from "./turn-settings.ts";

/** Only switching sources replaces the editor. Mode changes leave the draft mounted. */
export function TurnSettings(props: { settings: ReturnType<typeof createTurnSettings> }) {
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
              settings.setKey(settings.sources[slot]?.[0] ?? "");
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
      {settings.warnReset() && (
        <p class="kl-hint" data-testid="locker-reset-warning">
          Po zapisaniu zmiany listy lub trybu losowanie zacznie się od nowa.
        </p>
      )}
      <Show
        when={settings.attendance()}
        keyed
        fallback={
          settings.key() ? (
            <p role="alert" data-testid="attendance-warning">
              Lista zawiera powtórzone identyfikatory. Wybierz inną listę albo wyłącz losowanie.
            </p>
          ) : (
            <p class="kl-hint">
              {settings.sources.length
                ? "Wybierz klasę lub listę z Losika, aby wylosować osobę albo ułożyć kolejkę."
                : "Dodaj klasę w Moich klasach albo wklej listę w Losiku."}
            </p>
          )
        }
      >
        {(draft) => <Attendance draft={draft} heading />}
      </Show>
    </>
  );
}
