import { Show, createMemo } from "solid-js";
import type { LockerSession } from "../../app/workspace-schema.ts";
import { Button } from "../../ui/controls.tsx";
import { displayName, displayNames } from "../participants/names.ts";

type TurnActions = { draw: () => void; next: () => void; defer: () => void; queue: () => void };

/** Show the optional turn strip for the current round. */
export function LockerTurns(props: { session?: LockerSession; actions: TurnActions }) {
  const session = () => props.session;
  let host!: HTMLDivElement;
  const labels = createMemo(() => {
    const saved = session();
    return displayNames([
      ...(saved?.roster ?? []),
      ...(saved?.students ?? []),
      ...(saved?.guests ?? []),
    ]);
  });
  const names = createMemo(
    () =>
      new Map(session()?.students.map((student) => [student.id, displayName(student, labels())])),
  );
  const queue = () => session()?.queue ?? [];
  const inQueue = () => session()?.mode === "queue";
  const hasQueue = () => inQueue() && queue().length > 0;
  const current = () => names().get((inQueue() ? queue()[0] : session()?.current) ?? "");
  const finished = () => inQueue() && !current() && !!session()?.served.length;
  const next = () => (inQueue() ? names().get(queue()[1]) : undefined);
  const remaining = () => {
    const saved = session();
    return saved?.students.some((student) => !saved.drawn.includes(student.id));
  };

  /** Ignore repeated actions while the result animation is playing. @param action Turn command. */
  function run(action: keyof TurnActions) {
    if (!host.querySelector(".draw-result[aria-busy=true]")) props.actions[action]();
  }

  return (
    <div
      class="lesson-picker-slot"
      id="lesson-picker"
      data-testid="locker-turns"
      ref={host}
      hidden={!session()?.students.length}
    >
      <Show when={session()?.students.length}>
        <section class="lesson-picker" aria-label="Losik">
          <div
            class="lesson-picker-reading"
            data-waiting={!current() && !finished() ? "" : undefined}
          >
            <div aria-live="polite">
              <div class="draw-result locker-draw-result">
                <p
                  class="lesson-picker-name draw-winner"
                  data-testid={finished() ? "locker-queue-finished" : "locker-turn-result"}
                >
                  <Show
                    when={current()}
                    fallback={finished() ? "Koniec kolejki" : inQueue() ? "Kolejka" : "Losowanie"}
                  >
                    {(name) => <strong>{name()}</strong>}
                  </Show>
                </p>
              </div>
              <Show when={next()}>{(name) => <p class="muted">Następna osoba: {name()}</p>}</Show>
            </div>
          </div>
          <div class="kl-actions stage-actions">
            {hasQueue() ? (
              <>
                <Button
                  id="locker-next"
                  data-testid={queue().length === 1 ? "locker-finish-queue" : "locker-next-person"}
                  variant="primary"
                  title="Zakończ kolej tej osoby"
                  onClick={() => run("next")}
                >
                  {queue().length === 1 ? "Zakończ kolejkę" : "Następna osoba"}
                </Button>
                {next() && (
                  <Button
                    id="locker-defer"
                    data-testid="locker-defer"
                    variant="text"
                    title="Przenieś tę osobę na koniec kolejki"
                    onClick={() => run("defer")}
                  >
                    Na koniec kolejki
                  </Button>
                )}
                <Button
                  id="locker-queue"
                  data-testid="locker-queue"
                  variant="text"
                  onClick={() => run("queue")}
                >
                  Pokaż kolejkę
                </Button>
              </>
            ) : (
              <Button
                id="locker-draw"
                data-testid={inQueue() ? "locker-draw-queue" : "locker-draw-person"}
                variant="primary"
                title={
                  !inQueue() && !remaining()
                    ? "Wszyscy obecni wracają do losowania"
                    : "Wybierz osobę, która podejdzie do skrytki"
                }
                onClick={() => run("draw")}
              >
                {inQueue()
                  ? "Ułóż kolejkę"
                  : !remaining()
                    ? "Losuj od nowa"
                    : current()
                      ? "Losuj następną osobę"
                      : "Losuj osobę"}
              </Button>
            )}
          </div>
        </section>
      </Show>
    </div>
  );
}
