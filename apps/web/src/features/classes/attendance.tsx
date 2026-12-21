import { createEffect, createMemo, createSignal, flush, For } from "solid-js";
import { Button } from "../../ui/controls.tsx";
import { Icon } from "../../ui/icon.tsx";
import type { createAttendance } from "./attendance-model.ts";
import { normalized } from "./roster-model.ts";
import { displayName, displayNames } from "../participants/names.ts";
import "./attendance.css";

/** Search and edit one roster. The caller owns the draft and its save rules. */
export function Attendance(props: {
  draft: NonNullable<ReturnType<typeof createAttendance>>;
  heading?: boolean;
  shared?: boolean;
}) {
  const draft = props.draft;
  const [query, setQuery] = createSignal("");
  const [adding, setAdding] = createSignal(!!draft.pending());
  const rows = createMemo(() => [...draft.guests(), ...draft.students]);
  const names = createMemo(() => displayNames([...draft.students, ...draft.guests()]));
  const term = createMemo(() => normalized(query()));
  const visible = createMemo(() =>
    rows().filter((person) => normalized(displayName(person, names())).includes(term())),
  );
  const allPresent = () => visible().every((person) => draft.present().has(person.id));
  const extra = createMemo(() => draft.names()?.length);
  let host!: HTMLDivElement;
  let input!: HTMLTextAreaElement;
  let error!: HTMLParagraphElement;
  const guestError = "Każde imię może mieć najwyżej 80 znaków.";
  createEffect(extra, (count) => {
    input.setCustomValidity(count === undefined ? guestError : "");
  });

  /** Show the inline error above the footer instead of a native validation bubble. */
  function showGuestError() {
    input.focus();
    error.scrollIntoView({ block: "nearest" });
  }

  /** Keep the controls in place when filtering down to a short list. */
  function search(text: string) {
    const body = host.closest<HTMLElement>(".dialog-body");
    if (!text) host.style.removeProperty("min-height");
    else if (body && !host.style.minHeight) {
      host.style.minHeight = Math.min(host.offsetHeight, body.clientHeight - 32) + "px";
    }
    // Locker settings precede attendance and can fill the entire body on short screens.
    if (body) {
      const offset = host.getBoundingClientRect().top - body.getBoundingClientRect().top;
      if (offset < 0) body.scrollTop += offset;
    }
    setQuery(text);
  }

  function add() {
    if (!adding()) {
      setAdding(true);
      flush();
      input.focus();
      return;
    }
    const hasNames = !!extra();
    if (!draft.stage()) return showGuestError();
    if (hasNames) search("");
    setAdding(false);
    flush();
    host.querySelector<HTMLButtonElement>(".guest-toggle")?.focus();
  }

  return (
    <div class="attendance" data-testid="attendance-editor" ref={host}>
      <div class="attendance-head">
        <div class="attend-summary">
          <strong aria-live="polite">
            {props.heading ? "Obecność" : "Obecni"}{" "}
            <span class="attendance-total">
              <span data-testid="attendance-count">{draft.present().size + (extra() ?? 0)}</span> z{" "}
              <span data-testid="attendance-total">{rows().length + (extra() ?? 0)}</span>
            </span>
          </strong>
          <Button
            data-testid="attendance-bulk"
            variant="text"
            disabled={!visible().length}
            onClick={() => draft.select(visible(), !allPresent())}
          >
            {allPresent() && visible().length ? "Odznacz" : "Zaznacz"}
            {term() ? " wyniki" : " wszystkich"}
          </Button>
        </div>
        <div class="attendance-tools">
          {props.shared && (
            <Button variant="text" onClick={draft.newLesson}>
              Nowa lekcja
            </Button>
          )}
          {rows().length >= 10 && (
            <label class="attendance-find">
              <Icon name="search" />
              <input
                class="kl-field"
                data-testid="attendance-search"
                type="search"
                aria-label="Szukaj osoby"
                placeholder="Szukaj osoby"
                autocomplete="off"
                value={query()}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.preventDefault();
                }}
                onInput={(event) => search(event.currentTarget.value)}
              />
            </label>
          )}
          <Button
            class="guest-toggle"
            data-testid="attendance-guest-toggle"
            aria-expanded={adding() ? "true" : "false"}
            aria-controls="guest-entry"
            onClick={add}
          >
            <Icon name={adding() ? "check" : "plus"} />
            {adding() ? (draft.pending().trim() ? "Dodaj" : "Gotowe") : "Dodaj gościa"}
          </Button>
        </div>
        <textarea
          ref={input}
          hidden={!adding()}
          class="kl-field guest-names"
          rows={1}
          id="guest-entry"
          data-testid="attendance-guest-input"
          aria-label="Dodaj osoby na dziś"
          placeholder="Imię lub lista imion na dziś"
          value={draft.pending()}
          aria-invalid={extra() === undefined ? "true" : "false"}
          aria-describedby="guest-error"
          onInvalid={(event) => {
            event.preventDefault();
            showGuestError();
          }}
          onInput={(event) => draft.setPending(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
              event.preventDefault();
              add();
            }
          }}
        />
        <p
          ref={error}
          id="guest-error"
          data-testid="attendance-guest-error"
          class="kl-error"
          role="alert"
          hidden={extra() !== undefined}
        >
          {guestError}
        </p>
      </div>
      <div class="checklist">
        <For each={rows()}>
          {(student) => (
            <label
              class="kl-choice"
              data-testid="attendance-student"
              hidden={!normalized(student.name).includes(term())}
            >
              <input
                type="checkbox"
                data-testid="attendance-present"
                checked={draft.present().has(student.id)}
                onChange={(event) => draft.select([student], event.currentTarget.checked)}
              />
              <span>
                <span data-testid="attendance-name">{displayName(student, names())}</span>
                {student.temporary && (
                  <small>
                    {props.shared && !draft.present().has(student.id)
                      ? "Gość do usunięcia"
                      : "Gość"}
                  </small>
                )}
              </span>
            </label>
          )}
        </For>
      </div>
      {!visible().length && (
        <p class="muted" role="status" data-testid="attendance-empty">
          Nie znaleziono osoby.
        </p>
      )}
    </div>
  );
}
