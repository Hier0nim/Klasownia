import { For } from "solid-js";
import { Button, DialogFrame } from "../../ui/controls.tsx";
import { COLORS, taskCount } from "./model.ts";
import type { CabinetSet, CabinetRound } from "./types.ts";

/** List saved sets with separate controls for opening and editing. */
export function MachineList(props: {
  machines: CabinetSet[];
  open: (id: string) => void;
  edit: (id: string) => void;
}) {
  return (
    <For each={props.machines} keyed={(machine) => machine.id}>
      {(machine) => {
        const opened = () => machine().round?.boxes.filter((box) => box.opened).length || 0;
        const count = () => machine().tasks.length;
        return (
          <article class="kl-row set-row" data-testid="set-row">
            <span
              class="set-color"
              style={{ "--set-color": COLORS[machine().color].color }}
              aria-hidden="true"
            />
            <button
              type="button"
              class="lesson-open kl-focus"
              data-testid="set-open"
              onClick={() => props.open(machine().id)}
            >
              <strong data-testid="set-name">{machine().name}</strong>
              <span>
                {opened()
                  ? "Otwarte skrytki: " + opened() + " z " + count()
                  : count()
                    ? taskCount(count())
                    : "Dodaj zadania"}
              </span>
            </button>
            <Button
              variant="text"
              aria-label={"Edytuj zestaw " + machine().name}
              data-testid="set-edit"
              onClick={() => props.edit(machine().id)}
            >
              Edytuj
            </Button>
          </article>
        );
      }}
    </For>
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
          data-box={box().id}
          data-hint={box().opened ? "Pokaż kod ponownie" : "Otwórz skrytkę"}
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
