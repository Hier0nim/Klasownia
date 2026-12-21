import { createSignal, createMemo, For, flush, untrack } from "solid-js";
import type { Student } from "../../app/workspace-schema.ts";
import { Button } from "../../ui/controls.tsx";
import { Icon } from "../../ui/icon.tsx";
import { duplicateNames, normalized, splitNames } from "./roster-model.ts";
import "./roster-editor.css";

import { personCount } from "./views.tsx";

function addedMessage(names: string[]) {
  if (names.length === 1) return "Dodano: " + names[0];
  return "Dodano: " + personCount(names.length);
}

/** Editable class or lesson list. @param props Initial pupils and optional class name. */
export function RosterEditor(props: { students: Student[]; className?: string }) {
  const saved = props.className !== undefined;
  // Rows only append. Each original slot stays bound to its record, even when hidden or removed.
  const originalCount = props.students.length;
  const [rows, setRows] = createSignal(props.students.map((student) => student.name));
  const [order, setOrder] = createSignal(props.students.map((_, slot) => slot));
  function move(slot: number, position: number) {
    if (order()[position] === slot) return;
    const next = order().filter((key) => key !== slot);
    next.splice(position, 0, slot);
    setOrder(next);
  }
  const [removed, setRemoved] = createSignal(new Set<number>());
  const [pending, setPending] = createSignal("");
  const [query, setQuery] = createSignal("");
  const [message, setMessage] = createSignal("");
  const additions = createMemo(() => splitNames(pending()));
  const active = createMemo(() => rows().filter((_, slot) => !removed().has(slot)));
  const duplicates = createMemo(() => duplicateNames([...active(), ...additions()]));
  // Freeze hits until the next search. Always include blank names so validation can focus them.
  const matches = createMemo(() => {
    const term = normalized(query());
    return term
      ? new Set(
          untrack(rows).flatMap((name, slot) =>
            !name.trim() || normalized(name).includes(term) ? [slot] : [],
          ),
        )
      : null;
  });
  let entry!: HTMLTextAreaElement;
  let grid!: HTMLDivElement;
  let filter!: HTMLInputElement;
  /** Correct a single row without losing its place. @param key Fixed slot. @param value New name. */
  function rename(key: number, value: string) {
    setRows(rows().map((name, slot) => (slot === key ? value : name)));
    setMessage("");
  }
  /** Toggle a reversible omission without shifting subsequent touch targets. @param key Fixed slot. */
  function toggle(key: number) {
    const next = new Set(removed());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setRemoved(next);
    setMessage("");
  }
  /** Append names in clipboard order and keep the add field ready. @param text Typed names or clipboard data. */
  function append(text: string) {
    const extra = splitNames(text);
    if (!extra.length) {
      entry.focus();
      return;
    }
    const first = rows().length;
    setRows([...rows(), ...extra]);
    setOrder([...order(), ...extra.map((_, index) => first + index)]);
    setPending("");
    entry.value = "";
    setQuery("");
    if (filter) filter.value = "";
    flush();
    setMessage(duplicates().size ? "" : addedMessage(extra));
    entry.focus({ preventScroll: true });
    entry.closest(".dialog-body")?.scrollTo(0, 0);
  }
  /** Move down the visible list on Enter. @param event Keyboard input from the current row. */
  function nextName(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    const inputs = Array.from(
      grid.querySelectorAll<HTMLInputElement>(".pupil-row:not([hidden]) input[type=text]:enabled"),
    );
    const next = inputs[inputs.indexOf(event.target as HTMLInputElement) + 1] ?? entry;
    next.focus();
    next.select();
  }
  return (
    <div class="roll-editor" data-filtered={!!matches()}>
      <div class="roll-tools">
        {saved && (
          <div class="roll-class">
            <label class="kl-label" for="class-name">
              Nazwa klasy
            </label>
            <input
              class="kl-field"
              id="class-name"
              data-testid="class-name-input"
              pattern={"\\s*\\S[\\s\\S]*"}
              name="class-name"
              value={props.className}
              required
              maxlength="60"
              placeholder="np. 7B"
              autofocus
              enterkeyhint="next"
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.isComposing) {
                  event.preventDefault();
                  entry.focus();
                }
              }}
            />
          </div>
        )}
        <div class="roll-entry">
          <label class="kl-label" for="roll-add">
            Dodaj osoby
          </label>
          <div class="roll-input">
            <textarea
              class="kl-field"
              ref={entry}
              id="roll-add"
              rows={1}
              name="add-names"
              data-testid="roster-names"
              aria-describedby="roll-hint"
              required={!active().length}
              placeholder="Imię lub lista imion"
              autofocus={!saved}
              enterkeyhint="next"
              autocomplete="off"
              onInput={(event) => {
                setPending(event.currentTarget.value);
                setMessage("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                  event.preventDefault();
                  append(entry.value);
                }
              }}
              onPaste={(event) => {
                const text = event.clipboardData?.getData("text/plain") ?? "";
                if (
                  splitNames(text).length > 1 &&
                  (!entry.value.trim() ||
                    entry.selectionEnd - entry.selectionStart === entry.value.length)
                ) {
                  event.preventDefault();
                  append(text);
                }
              }}
            />
            <Button
              data-testid="roster-add"
              onClick={() => append(entry.value)}
              disabled={!additions().length}
            >
              <Icon name="plus" />
              Dodaj{additions().length > 1 ? " (" + additions().length + ")" : ""}
            </Button>
          </div>
        </div>
      </div>
      <p class={rows().length ? "sr-only" : "kl-hint"} id="roll-hint">
        Wpisz imię i naciśnij Enter lub wklej całą listę. Każde imię w osobnym wierszu.
      </p>
      {!!rows().length && (
        <div class="roll-head">
          <strong>
            Osoby <span>{active().length + additions().length}</span>
          </strong>
          {rows().length >= 10 && (
            <label class="roll-find">
              <Icon name="search" />
              <input
                ref={filter}
                data-testid="roster-search"
                type="search"
                aria-label="Szukaj osoby"
                placeholder="Szukaj osoby"
                value={query()}
                onInput={(event) => {
                  setQuery(event.currentTarget.value);
                  setMessage("");
                  grid.closest(".dialog-body")?.scrollTo(0, 0);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.isComposing) {
                    event.preventDefault();
                    grid
                      .querySelector<HTMLInputElement>(
                        ".pupil-row:not([hidden]) input[type=text]:enabled",
                      )
                      ?.focus();
                  }
                }}
              />
            </label>
          )}
        </div>
      )}
      <div role="status" aria-atomic="false" data-testid="roster-status" class="roll-status">
        {message() && <p class="kl-hint">{message()}</p>}
      </div>
      <div class="roll-grid" ref={grid} style={{ "--pupil-total": String(rows().length) }}>
        {matches()?.size === 0 && (
          <p class="kl-hint">
            Brak wyników.{" "}
            <button
              type="button"
              class="kl-focus roll-clear"
              data-testid="roster-clear"
              onClick={() => {
                setQuery("");
                filter.focus();
              }}
            >
              Wyczyść wyszukiwanie
            </button>
          </p>
        )}
        <For each={order()}>
          {(slot, position) => {
            const name = () => rows()[slot];
            const excluded = () => removed().has(slot);
            const repeated = () => !excluded() && duplicates().has(normalized(name()));

            return (
              <div
                class="pupil-row"
                data-testid="roster-row"
                data-removed={excluded()}
                data-repeat={String(repeated())}
                hidden={matches()?.has(slot) === false}
              >
                <input
                  inputmode="numeric"
                  autocomplete="off"
                  class="pupil-index kl-focus"
                  data-testid="roster-position"
                  title="Zmień pozycję"
                  aria-label={"Pozycja: " + name()}
                  disabled={excluded()}
                  value={String(position() + 1)}
                  onFocus={(event) => event.currentTarget.select()}
                  onBlur={(event) => {
                    const input = event.currentTarget;
                    const target = Number(input.value);
                    if (Number.isInteger(target) && target >= 1 && target <= order().length)
                      move(slot, target - 1);
                    else input.value = String(position() + 1);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                  }}
                />
                {slot < originalCount && excluded() && (
                  <input type="hidden" name={`removed-${slot}`} value="1" />
                )}
                <input
                  type="text"
                  name={slot < originalCount ? `pupil-${slot}` : "new-pupil"}
                  data-testid="roster-pupil"
                  value={name()}
                  disabled={excluded()}
                  required
                  pattern={"\\s*\\S[\\s\\S]*"}
                  aria-label={"Imię osoby " + (position() + 1)}
                  autocomplete="off"
                  enterkeyhint="next"
                  onInput={(event) => rename(slot, event.currentTarget.value)}
                  onKeyDown={nextName}
                  onPaste={(event) => {
                    if (/[\r\n\t]/.test(event.clipboardData?.getData("text/plain") ?? "")) {
                      event.preventDefault();
                      setMessage("Listę wklej w polu Dodaj osoby.");
                    }
                  }}
                />
                <button
                  type="button"
                  class="kl-focus roll-remove"
                  data-testid="roster-toggle"
                  aria-label={(excluded() ? "Przywróć: " : "Usuń: ") + (name() || slot + 1)}
                  onClick={() => toggle(slot)}
                >
                  {excluded() ? <>Cofnij</> : <Icon name="trash" />}
                </button>
              </div>
            );
          }}
        </For>
      </div>
    </div>
  );
}
