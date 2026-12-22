import { For, createMemo } from "solid-js";
import { Button, Segmented } from "../../ui/controls.tsx";
import { Illustration } from "../../ui/art.tsx";
import { Roster } from "../classes/views.tsx";
import { displayName, displayNames } from "../participants/names.ts";

/** Display a single draw or an ordered queue for the current lesson. */
export function Picker(
  props: import("../classes/views.tsx").RosterProps & {
    picker: import("../../app/workspace-schema.ts").Picker;
    students: import("../../app/workspace-schema.ts").Student[];
    setMode: (mode: "single" | "queue") => void;
  },
) {
  // Route focus follows this ID when the queue swaps its primary button.
  const queueActionId = "picker-queue-action";
  const picker = props.picker;
  const labels = createMemo(() => displayNames([...props.roster.students, ...props.students]));
  const names = createMemo(
    () => new Map(props.students.map((person) => [person.id, displayName(person, labels())])),
  );
  const queue = createMemo(() => picker.queue.filter((id) => names().has(id)));
  const queueMode = () => picker.mode === "queue";
  const winner = createMemo(() => names().get(queueMode() ? queue()[0] : picker.current));
  const remaining = createMemo(
    () => props.students.filter((person) => !picker.drawn.includes(person.id)).length,
  );
  const done = () => Boolean(queueMode() && !queue().length && picker.served.length);
  return (
    <div class={"columns picker-layout" + (props.count ? " running-layout" : "")}>
      <aside class="stack setup">
        <Roster {...props} />
        <section class="panel" id="picker-mode">
          <Segmented
            name="picker-mode"
            value={picker.mode}
            label="Tryb losowania"
            options={[
              { value: "single", label: "Jedna osoba" },
              { value: "queue", label: "Kolejka" },
            ]}
            onChange={props.setMode}
          />
        </section>
      </aside>
      <div class="stack workspace-result">
        <section class="instrument kl-activity picker-instrument">
          <div class="picker-stage" data-draw-stage="">
            <div class="draw-result" data-testid="draw-result" aria-live="polite">
              <div class="draw-winner">
                {winner() ? (
                  <div class="draw-name" data-testid="draw-winner">
                    {winner()}
                  </div>
                ) : (
                  <>
                    <Illustration tool="losik" />
                    <h2>
                      {done() ? "Koniec kolejki" : queueMode() ? "Kto po kim?" : "Kto zaczyna?"}
                    </h2>
                  </>
                )}
              </div>
            </div>
            {queueMode() && queue().length > 1 && (
              <div class="queue-preview">
                <span>Następni</span>
                <ol>
                  <For each={queue().slice(1, 4)}>{(id) => <li>{names().get(id)}</li>}</For>
                </ol>
              </div>
            )}
            {!props.count && (
              <p>
                {props.roster.students.length
                  ? "Zaznacz obecnych w sekcji Obecność."
                  : "Wybierz klasę albo wklej listę imion."}
              </p>
            )}
            {!queueMode() && !!props.count && (
              <p>
                Pozostało w rundzie: {remaining()} z {props.count}
              </p>
            )}
            <div class="kl-actions stage-actions">
              {queueMode() ? (
                queue().length ? (
                  <>
                    <Button
                      id={queueActionId}
                      variant="primary"
                      data-action="next-person"
                      data-testid="next-person"
                    >
                      {queue().length === 1 ? "Zakończ kolejkę" : "Następna osoba"}
                    </Button>
                    <Button variant="text" data-action="defer-person" disabled={queue().length < 2}>
                      Na koniec kolejki
                    </Button>
                    <Button variant="text" data-action="show-picker-queue">
                      Pokaż kolejkę
                    </Button>
                  </>
                ) : (
                  <Button
                    id={queueActionId}
                    variant="primary"
                    data-action="draw-queue"
                    data-testid="draw-queue"
                    disabled={!props.count}
                  >
                    {done() ? "Ułóż nową kolejkę" : "Ułóż kolejkę"}
                  </Button>
                )
              ) : (
                <>
                  <Button
                    variant="primary"
                    data-action="draw-person"
                    data-testid="draw-person"
                    disabled={!props.count}
                    title={
                      remaining() ? "Losuj bez powtórek" : "Wszyscy obecni wracają do losowania"
                    }
                  >
                    {!remaining() && props.count
                      ? "Zacznij nową rundę"
                      : winner()
                        ? "Losuj następną osobę"
                        : "Losuj"}
                  </Button>
                  {winner() && remaining() > 0 && (
                    <Button
                      variant="text"
                      class="board-hide"
                      data-action="redraw-person"
                      title="Wróć z wylosowaną osobą do puli i wybierz inną"
                    >
                      Losuj ponownie
                    </Button>
                  )}
                  {winner() && (
                    <Button
                      variant="text"
                      class="board-hide"
                      data-action="skip-person"
                      title="Pomiń tę osobę i losuj dalej"
                    >
                      {props.students.find((person) => person.id === picker.current)?.temporary
                        ? "Usuń gościa"
                        : "Oznacz nieobecność"}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
