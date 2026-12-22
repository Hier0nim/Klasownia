import { createMemo, createSignal, For } from "solid-js";
import { Button, DialogFrame } from "../../ui/controls.tsx";
import { Icon } from "../../ui/icon.tsx";
import { normalized } from "../classes/roster-model.ts";
import { COLORS, setName, taskCount } from "./model.ts";
import type { CabinetSet, CabinetRound } from "./types.ts";

/** List saved sets with separate controls for opening and editing. */
export function MachineList(props: {
  machines: CabinetSet[];
  currentId?: string;
  open: (id: string) => void;
  edit: (id: string) => void;
}) {
  const searchable = () => props.machines.length >= 6;
  const [query, setQuery] = createSignal("");
  const filtered = createMemo(() => {
    const term = searchable() && normalized(query());
    return term
      ? props.machines.filter((machine) => normalized(setName(machine)).includes(term))
      : props.machines;
  });
  let list!: HTMLDivElement;

  /** Keep the picker still when a short result list replaces the full list. */
  function search(text: string) {
    const body = list.closest<HTMLElement>(".dialog-body");
    if (!text) list.style.removeProperty("min-height");
    else if (body && !list.style.minHeight) {
      const room = body.getBoundingClientRect().bottom - list.getBoundingClientRect().top;
      list.style.minHeight = Math.min(list.offsetHeight, room) + "px";
    }
    setQuery(text);
  }

  return (
    <div ref={list}>
      {searchable() && (
        <label class="class-search">
          <Icon name="search" />
          <input
            type="search"
            class="kl-field"
            data-testid="set-search"
            aria-label="Szukaj zestawu"
            placeholder="Szukaj zestawu"
            autocomplete="off"
            value={query()}
            onInput={(event) => search(event.currentTarget.value)}
          />
        </label>
      )}
      {searchable() && !filtered().length && (
        <p class="muted" role="status" data-testid="set-no-matches">
          Nie znaleziono zestawu.
        </p>
      )}
      <For each={filtered()} keyed={(machine) => machine.id}>
        {(machine) => {
          const opened = () => machine().round?.boxes.filter((box) => box.opened).length || 0;
          const count = () => machine().tasks.length;
          return (
            <article class="kl-row set-row" data-testid="set-row">
              <button
                type="button"
                class="lesson-open kl-focus"
                data-testid="set-open"
                aria-current={props.currentId === machine().id ? "true" : undefined}
                onClick={() => props.open(machine().id)}
              >
                <svg
                  class="set-symbol"
                  aria-hidden="true"
                  viewBox="0 0 36 36"
                  fill={COLORS[machine().color].color}
                  stroke="#303b42"
                  stroke-width="1.7"
                  stroke-linecap="round"
                >
                  <rect x="3" y="3" width="30" height="29" rx="4" />
                  <path d="M3 11h30M3 21h30M18 11v21M13 16v1m15-1v1m-15 9v1m15-1v1M8 7h6" />
                </svg>
                <strong data-testid="set-name">{setName(machine())}</strong>
                <span data-testid="set-count">
                  {opened()
                    ? "Otwarte skrytki: " + opened() + " z " + count()
                    : count()
                      ? taskCount(count())
                      : "Dodaj zadania"}
                </span>
                {props.currentId === machine().id && (
                  <span class="set-check" aria-hidden="true">
                    <Icon name="check" />
                  </span>
                )}
              </button>
              <Button
                variant="text"
                aria-label={"Edytuj zestaw " + setName(machine())}
                data-testid="set-edit"
                onClick={() => props.edit(machine().id)}
              >
                Edytuj
              </Button>
            </article>
          );
        }}
      </For>
    </div>
  );
}

/** Key buttons by locker ID to retain focus when a door opens. */
export function Lockers(props: {
  boxes: CabinetRound["boxes"];
  open: (id: string, button: HTMLButtonElement) => void;
}) {
  return (
    <For each={props.boxes} keyed={(box) => box.id}>
      {(box, index) => (
        <button
          type="button"
          class={["locker", { opened: box().opened }]}
          data-testid="locker-door"
          aria-haspopup="dialog"
          data-box={box().id}
          data-hint={box().opened ? "Pokaż kod ponownie" : undefined}
          aria-label={
            "Skrytka " +
            (index() + 1) +
            (box().opened ? ", otwarta. Pokaż kod ponownie" : ", zamknięta")
          }
          onClick={(event) => props.open(box().id, event.currentTarget)}
        >
          <span class="locker-face">
            <span class="locker-number">{String(index() + 1).padStart(2, "0")}</span>
            <span class="locker-handle" aria-hidden="true" />
            <span class="locker-vent" aria-hidden="true">
              <i />
              <i />
            </span>
          </span>
          {box().opened && (
            <span class="locker-check" data-testid="locker-opened" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="m5 12 4 4L19 6" />
              </svg>
            </span>
          )}
        </button>
      )}
    </For>
  );
}

export type RevealedTask = { number: number; title: string; url: string; qr: string };

/** Show the assigned task and the SVG supplied by the QR generator. */
export function RevealDialog(props: { task?: RevealedTask; close: () => void }) {
  return (
    <div class="dialog-layout">
      <DialogFrame
        dismissible
        id="reveal-heading"
        title={props.task ? "Skrytka " + props.task.number : ""}
        actions={
          <>
            <a
              id="task-link"
              data-testid="locker-task-link"
              class="kl-button kl-button--text"
              href={props.task?.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Otwórz zadanie
            </a>
            <Button
              variant="primary"
              id="reveal-done"
              data-testid="locker-reveal-close"
              onClick={props.close}
            >
              Zamknij
            </Button>
          </>
        }
      >
        <p id="reveal-name" data-testid="locker-task-name">
          {props.task?.title}
        </p>
        <div
          class="qr-container"
          data-testid="locker-task-qr"
          role="img"
          aria-label={"Kod QR do zadania ze skrytki " + props.task?.number}
          innerHTML={props.task?.qr ?? ""}
        />
        <p class="scan-hint">Zeskanuj kod, aby otworzyć zadanie.</p>
      </DialogFrame>
    </div>
  );
}
