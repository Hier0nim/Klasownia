import "./team-editor.css";
import { For, Show, createSignal, flush } from "solid-js";
import { render, type JSX } from "@solidjs/web";
import { trackDraft } from "../../ui/dismiss.ts";
import { Icon } from "../../ui/icon.tsx";
import { Button, DialogFrame } from "../../ui/controls.tsx";
import { teamPaint } from "./team-colors.ts";
import type { Student, Team } from "../../app/workspace-schema.ts";

type TeamEditorProps = {
  teams: Team[];
  locked: string[];
  mode: "session" | "groups";
  structure?: boolean;
  newId: () => string;
  save: (form: HTMLFormElement, teams: Team[], locks: string[]) => void;
  saveActions: (label: string) => JSX.Element;
};
type Drag = { x: number; y: number; target: number; name: string };

/** Keep team edits in the dialog draft until the teacher saves. */
function TeamEditor(props: TeamEditorProps) {
  const [teams, setTeams] = createSignal(structuredClone(props.teams));
  const [locked, setLocked] = createSignal(new Set(props.locked));
  const [selection, select] = createSignal<string | null>(null);
  const [drag, setDrag] = createSignal<Drag | null>(null);
  const [message, setMessage] = createSignal("");
  const [rename, setRename] = createSignal<number | null>(null);
  const [adding, setAdding] = createSignal<number | null>(null);
  const session = props.mode === "session";
  let host!: HTMLFormElement;
  let pointer: { id: number; student: Student; x: number; y: number } | null = null;
  let nameDraft = "";
  let guestDraft = "";

  // Dragging, unlocking and changing team count need not produce any form input.
  function snapshot() {
    return JSON.stringify([
      teams().map((team) => [
        team.name,
        team.color,
        team.members.map((member) => [member.id, !!member.absent]),
      ]),
      [...locked()].sort(),
    ]);
  }
  const initial = snapshot();
  function changed() {
    const index = rename();
    return (
      snapshot() !== initial ||
      (index !== null && nameDraft !== teams()[index].name) ||
      (adding() !== null && guestDraft !== "")
    );
  }

  function teamOf(id: string | null) {
    return teams().findIndex((team) => team.members.some((member) => member.id === id));
  }

  /** Move a pupil and keep their new placement when drawing groups again. */
  function move(id: string | null, target: number) {
    if (id === null) return;
    const source = teamOf(id);
    if (source < 0 || target < 0 || source === target) return;
    const before = new Map(
      Array.from(host.querySelectorAll<HTMLElement>("[data-student]"), (node) => [
        node.dataset.student,
        node.getBoundingClientRect(),
      ]),
    );
    const student = teams()[source].members.find((member) => member.id === id);
    if (!student) return;
    setTeams(
      teams().map((team, index) => {
        if (index === source)
          return { ...team, members: team.members.filter((member) => member.id !== id) };
        if (index === target) return { ...team, members: [...team.members, student] };
        return team;
      }),
    );
    if (!session) setLocked(new Set([...locked(), id]));
    select(null);
    setMessage(student.name + " → " + teams()[target].name);
    flush();
    for (const node of host.querySelectorAll<HTMLElement>("[data-student]")) {
      if (node.dataset.student === id)
        node.querySelector<HTMLElement>(".student-name")?.focus({ preventScroll: true });
      const old = before.get(node.dataset.student);
      if (!old || matchMedia("(prefers-reduced-motion: reduce)").matches) continue;
      const rect = node.getBoundingClientRect();
      if (old.x !== rect.x || old.y !== rect.y) {
        node.animate(
          [
            { transform: "translate(" + (old.x - rect.x) + "px," + (old.y - rect.y) + "px)" },
            { transform: "none" },
          ],
          { duration: 210, easing: "cubic-bezier(.2,.8,.2,1)" },
        );
      }
    }
  }

  /** Capture the pointer on its drag handle so the move survives leaving it. */
  function grab(event: PointerEvent & { currentTarget: HTMLElement }, student: Student) {
    if (event.button !== 0 || pointer) return;
    pointer = { id: event.pointerId, student, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  /** Track the proposed destination and scroll the dialog near its edges. */
  function follow(event: PointerEvent) {
    if (
      pointer?.id !== event.pointerId ||
      (!drag() && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 6)
    )
      return;
    const team = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-team-target]");
    const target = team && host.contains(team) ? Number(team.dataset.teamTarget) : -1;
    setDrag({ x: event.clientX, y: event.clientY, target, name: pointer.student.name });
    const pane = host.querySelector(".dialog-body");
    if (!pane) return;
    const bounds = pane.getBoundingClientRect();
    if (event.clientY < bounds.top + 44) pane.scrollTop -= 14;
    if (event.clientY > bounds.bottom - 44) pane.scrollTop += 14;
  }

  /** Move the pupil only on pointer release. Cancellation clears the drag. */
  function release(event: PointerEvent) {
    if (pointer?.id !== event.pointerId) return;
    const active = drag();
    const id = pointer.student.id;
    pointer = null;
    setDrag(null);
    if (event.type === "pointerup" && active) move(id, active.target);
  }

  function updateTeam(index: number, update: (team: Team) => Team) {
    setTeams(teams().map((team, position) => (position === index ? update(team) : team)));
    flush();
  }

  /** Finish an existing field of the same kind before opening another team's field. */
  function openField(index: number, guest: boolean) {
    if (guest) {
      const current = adding();
      if (current !== null && guestDraft.trim()) addGuest(current);
      guestDraft = "";
      setAdding(index);
    } else {
      const current = rename();
      if (current !== null) saveName(current, nameDraft);
      nameDraft = teams()[index].name;
      setRename(index);
    }
    flush();
    host.querySelector<HTMLElement>("#" + (guest ? "guest-" : "team-name-") + index)?.focus();
  }

  /** A blank name leaves the existing team name in place. */
  function saveName(index: number, value: string) {
    const name = value.trim();
    if (name) updateTeam(index, (team) => ({ ...team, name }));
    setRename(null);
    flush();
    host.querySelector<HTMLElement>("#rename-" + index)?.focus({ preventScroll: true });
  }

  /** Add a guest to this team without adding them to the class list. */
  function addGuest(index: number) {
    const input = host.querySelector<HTMLInputElement>("#guest-" + index);
    const name = guestDraft.trim();
    if (!name) return input?.focus();
    const guest = { id: props.newId(), name, temporary: true };
    updateTeam(index, (team) => ({ ...team, members: [...team.members, guest] }));
    setAdding(null);
    setMessage(name + " · " + teams()[index].name);
    flush();
    host.querySelector<HTMLElement>("#add-guest-" + index)?.focus({ preventScroll: true });
  }

  function markAttendance(index: number, id: string, absent: boolean) {
    updateTeam(index, (team) => ({
      ...team,
      members: team.members.map((member) => (member.id === id ? { ...member, absent } : member)),
    }));
    host
      .querySelector<HTMLInputElement>('[data-student="' + CSS.escape(id) + '"] input')
      ?.focus({ preventScroll: true });
  }

  /** Add one team during setup and focus its name. */
  function appendTeam() {
    const start = teams().length;
    const color = Math.max(-1, ...teams().map((team, index) => team.color ?? index)) + 1;
    setTeams([...teams(), { name: "Drużyna " + (start + 1), color, members: [] }]);
    flush();
    openField(start, false);
  }

  /** Remove an empty team during setup and keep open fields with surviving teams. */
  function removeTeam(index: number) {
    /** Keep an open field on its surviving team. @param current Team index of the field. */
    function remainingIndex(current: number | null) {
      if (current === null || current === index) return null;
      return current > index ? current - 1 : current;
    }
    setRename(remainingIndex);
    setAdding(remainingIndex);
    setTeams(teams().filter((_, position) => position !== index));
    flush();
    const neighbor = Math.min(index, teams().length - 1);
    host.querySelector<HTMLElement>(`#team-name-${neighbor}, #rename-${neighbor}`)?.focus();
  }

  /** Enter commits the field without submitting the entire editor. */
  function fieldKeys(event: KeyboardEvent, submit: () => void) {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  }

  /** Include text from any name or guest field that is still open. */
  function submit(event: SubmitEvent) {
    event.preventDefault();
    const pending = rename();
    const pendingGuest = adding();
    const draft = teams().map((team, index) => {
      const name = pending === index ? nameDraft.trim() || team.name : team.name;
      const guest = pendingGuest === index ? guestDraft.trim() : "";
      return {
        ...team,
        name,
        members: guest
          ? [...team.members, { id: props.newId(), name: guest, temporary: true }]
          : team.members,
      };
    });
    props.save(host, draft, [...locked()]);
  }

  return (
    <form
      ref={(form) => {
        host = form;
        trackDraft(form, changed);
      }}
      onSubmit={submit}
    >
      <DialogFrame
        dismissible
        id="team-dialog-title"
        title={session ? "Edytuj drużyny" : "Edytuj składy"}
        actions={
          <>
            {selection() && (
              <label class="team-move">
                Przenieś do drużyny
                <select
                  id="move-person"
                  class="kl-field"
                  value=""
                  onChange={(event) => move(selection(), Number(event.currentTarget.value))}
                >
                  <option value="" disabled>
                    Wybierz drużynę
                  </option>
                  <For each={teams()}>
                    {(team, index) => (
                      <option value={index()} disabled={teamOf(selection()) === index()}>
                        {team.name}
                      </option>
                    )}
                  </For>
                </select>
              </label>
            )}
            {props.saveActions(session ? "Zapisz drużyny" : "Zapisz składy")}
          </>
        }
      >
        <div class="team-edit-grid">
          <For each={teams()}>
            {(team, index) => (
              <section
                class="team-editor-card"
                data-testid="team-editor-card"
                data-team-target={index()}
                data-target={drag()?.target === index() ? "true" : undefined}
                style={{ "--team-paint": teamPaint(team.color ?? index()) }}
              >
                <div class="team-editor-heading">
                  <Show
                    when={rename() === index()}
                    fallback={
                      <>
                        <h3 data-testid="team-editor-name">{team.name}</h3>
                        <button
                          type="button"
                          class="team-icon-action kl-focus"
                          id={"rename-" + index()}
                          data-testid="team-editor-rename"
                          data-hint="Zmień nazwę drużyny"
                          aria-label={"Zmień nazwę: " + team.name}
                          onClick={() => openField(index(), false)}
                        >
                          <Icon name="edit" />
                        </button>
                      </>
                    }
                  >
                    <label class="sr-only" for={"team-name-" + index()}>
                      Nazwa drużyny {index() + 1}
                    </label>
                    <input
                      class="kl-field team-name-field"
                      id={"team-name-" + index()}
                      data-testid="team-editor-name-input"
                      maxlength="60"
                      value={nameDraft}
                      onInput={(event) => {
                        nameDraft = event.currentTarget.value;
                      }}
                      onKeyDown={(event) =>
                        fieldKeys(event, () => saveName(index(), event.currentTarget.value))
                      }
                    />
                    <button
                      type="button"
                      class="team-icon-action kl-focus"
                      aria-label="Zatwierdź nazwę"
                      data-hint="Zatwierdź nazwę"
                      onClick={() => saveName(index(), nameDraft)}
                    >
                      <Icon name="check" />
                    </button>
                  </Show>
                </div>
                <ul class="team-members">
                  <For each={team.members}>
                    {(student) => (
                      <li
                        class="student-chip"
                        data-student={student.id}
                        data-absent={student.absent ? "true" : undefined}
                      >
                        {session && (
                          <label class="attendance-target">
                            <input
                              type="checkbox"
                              class="team-attendance"
                              checked={!student.absent}
                              aria-label={"Obecność: " + student.name}
                              data-hint="Obecność w tej sesji"
                              onChange={(event) =>
                                markAttendance(index(), student.id, !event.currentTarget.checked)
                              }
                            />
                          </label>
                        )}
                        <span
                          class="drag-handle"
                          data-testid="team-drag"
                          data-hint="Przeciągnij do drużyny"
                          onPointerDown={(event) => grab(event, student)}
                          onPointerMove={follow}
                          onPointerUp={release}
                          onPointerCancel={release}
                          onLostPointerCapture={release}
                          aria-hidden="true"
                        >
                          <Icon name="grip" />
                        </span>
                        <button
                          type="button"
                          class="student-name kl-focus"
                          data-testid="team-editor-member"
                          aria-pressed={selection() === student.id ? "true" : "false"}
                          data-hint="Wybierz osobę do przeniesienia"
                          onClick={() => {
                            select(selection() === student.id ? null : student.id);
                            flush();
                            host
                              .querySelector<HTMLElement>("#move-person")
                              ?.focus({ preventScroll: true });
                          }}
                        >
                          {student.name}
                        </button>
                        {locked().has(student.id) && (
                          <button
                            class="team-unlock kl-focus"
                            type="button"
                            data-hint="Zwolnij miejsce przy kolejnym losowaniu"
                            aria-label={"Odblokuj miejsce: " + student.name}
                            onClick={() =>
                              setLocked(new Set([...locked()].filter((id) => id !== student.id)))
                            }
                          >
                            <Icon name="pin" />
                          </button>
                        )}
                      </li>
                    )}
                  </For>
                  <li class="team-add-row">
                    <Show
                      when={adding() === index()}
                      fallback={
                        <button
                          class="team-add-pill kl-focus"
                          type="button"
                          id={"add-guest-" + index()}
                          data-testid="team-editor-add-guest"
                          data-hint={session ? "Dodaj na te rozgrywki" : "Dodaj do tego podziału"}
                          aria-label={"Dodaj osobę do drużyny: " + team.name}
                          onClick={() => openField(index(), true)}
                        >
                          ＋ Dodaj osobę
                        </button>
                      }
                    >
                      <div class="team-editor-heading">
                        <label class="sr-only" for={"guest-" + index()}>
                          Imię gościa: {team.name}
                        </label>
                        <input
                          class="kl-field team-name-field"
                          id={"guest-" + index()}
                          data-testid="team-editor-guest-input"
                          maxlength="80"
                          placeholder="Imię"
                          value={guestDraft}
                          onInput={(event) => {
                            guestDraft = event.currentTarget.value;
                          }}
                          onKeyDown={(event) => fieldKeys(event, () => addGuest(index()))}
                        />
                        <button
                          type="button"
                          class="team-icon-action kl-focus"
                          aria-label="Dodaj osobę"
                          data-hint="Dodaj osobę"
                          onClick={() => addGuest(index())}
                        >
                          <Icon name="check" />
                        </button>
                      </div>
                    </Show>
                  </li>
                </ul>
                {props.structure && teams().length > 2 && !team.members.length && (
                  <Button
                    variant="text"
                    data-hint="Usuń pustą drużynę"
                    data-testid="team-editor-remove"
                    onClick={() => removeTeam(index())}
                  >
                    Usuń drużynę
                  </Button>
                )}
              </section>
            )}
          </For>
        </div>
        {props.structure && (
          <div>
            <Button
              data-testid="team-editor-add"
              onClick={appendTeam}
              disabled={teams().length >= 40}
            >
              Dodaj drużynę
            </Button>
          </div>
        )}
        {drag() && (
          <div
            class="drag-ghost"
            aria-hidden="true"
            style={{ left: drag()?.x + "px", top: drag()?.y + "px" }}
          >
            {drag()?.name}
          </div>
        )}
        <p class="sr-only" role="status">
          {message()}
        </p>
      </DialogFrame>
    </form>
  );
}

/** Mount the team editor without taking over the caller's dialog lifecycle. */
export function mountTeamEditor(dialog: HTMLDialogElement, props: TeamEditorProps) {
  return render(() => <TeamEditor {...props} />, dialog);
}
