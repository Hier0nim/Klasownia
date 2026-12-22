import { splitNames } from "../classes/roster-model.ts";
import "./team-editor.css";
import { For, Show, createMemo, createSignal, flush } from "solid-js";
import { displayNames } from "../participants/names.ts";
import { render, type JSX } from "@solidjs/web";
import { trackDraft } from "../../ui/dismiss.ts";
import { Icon } from "../../ui/icon.tsx";
import { Button, DialogFrame } from "../../ui/controls.tsx";
import { teamPaint } from "./team-colors.ts";
import type { Student, Team } from "../../app/workspace-schema.ts";

type TeamEditorProps = {
  roster: Student[];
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
  const names = createMemo(() =>
    displayNames([...props.roster, ...teams().flatMap((team) => team.members)]),
  );
  const nameOf = (person: Student) => names().get(person.id) ?? person.name;
  const [locked, setLocked] = createSignal(new Set(props.locked));
  const [selection, select] = createSignal<string | null>(null);
  const [drag, setDrag] = createSignal<Drag | null>(null);
  const [message, setMessage] = createSignal("");
  const [rename, setRename] = createSignal<number | null>(null);
  const [adding, setAdding] = createSignal<number | null>(null);
  const session = props.mode === "session";
  const [active, setActive] = createSignal(0);
  const phone = matchMedia("(max-width: 699px)");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  let host!: HTMLFormElement;
  let pointer: { id: number; student: Student; x: number; y: number } | null = null;
  let nameDraft = "";
  let guestDraft = "";

  /** Keep short pairs together on phones. */
  const tabbed = () =>
    teams().length > 2 || (teams().length === 2 && teams().some((team) => team.members.length > 4));

  /** Show the selected team and keep the active tab within reach. @param index Team position. */
  function showTeam(index: number) {
    setActive(index);
    setMessage("");
    select(null);
    flush();
    if (!phone.matches) return;
    const pane = host.querySelector(".dialog-body");
    if (pane && tabbed()) pane.scrollTop = 0;
    host
      .querySelector<HTMLElement>(".team-tabs [aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /** Resolve the name displayed above the destination buttons. */
  function selectedName() {
    return names().get(selection() ?? "");
  }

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

  /** Cancel a pending move and restore keyboard focus to the selected pupil. */
  function cancelMove() {
    const id = selection();
    select(null);
    flush();
    if (id) focusMember(id);
  }

  /** A move can replace the chip and reveal a different phone tab. */
  function focusMember(id: string) {
    const member = host.querySelector<HTMLButtonElement>(
      '[data-student="' + CSS.escape(id) + '"] .student-name',
    );
    member?.focus({ preventScroll: true });
    member?.scrollIntoView({ block: "nearest" });
  }

  /** Look up the current team. @param id Participant ID or null. */
  function teamOf(id: string | null) {
    return teams().findIndex((team) => team.members.some((member) => member.id === id));
  }

  /** Move a pupil and keep their new placement when drawing groups again. */
  function move(id: string | null, target: number) {
    if (id === null) return;
    const source = teamOf(id);
    if (source < 0 || !teams()[target] || source === target) return;
    const before =
      phone.matches || reducedMotion.matches
        ? null
        : new Map(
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
    // The workspace pins new guests when it adds them to the roster.
    if (!session && props.teams.some((team) => team.members.some((member) => member.id === id)))
      setLocked(new Set([...locked(), id]));
    showTeam(target);
    setMessage(
      nameOf(student) + " → " + teams()[target].name + (session ? "" : " · Miejsce przypięte"),
    );
    flush();
    focusMember(id);
    if (!before) return;
    for (const node of host.querySelectorAll<HTMLElement>("[data-student]")) {
      const old = before.get(node.dataset.student);
      if (!old) continue;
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
    setDrag({ x: event.clientX, y: event.clientY, target, name: nameOf(pointer.student) });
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

  /** Apply an edit. @param index Team position. @param update Immutable transformation. */
  function updateTeam(index: number, update: (team: Team) => Team) {
    setTeams(teams().map((team, position) => (position === index ? update(team) : team)));
    flush();
  }

  /** Finish an existing field of the same kind before opening another team's field. */
  function openField(index: number, guest: boolean) {
    select(null);
    if (guest) {
      const current = adding();
      if (current !== null && guestDraft.trim()) addGuest(current);
      guestDraft = "";
      setActive(index);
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

  /** Stage guests until the entire lineup is saved. */
  function guestsFrom(text: string) {
    return splitNames(text).map((name) => ({ id: props.newId(), name, temporary: true }));
  }

  /** Add guests only to this team. @param index Team position. */
  function addGuest(index: number) {
    const input = host.querySelector<HTMLTextAreaElement>("#guest-" + index);
    const guests = guestsFrom(guestDraft);
    if (!guests.length) return input?.focus();
    updateTeam(index, (team) => ({ ...team, members: [...team.members, ...guests] }));
    setAdding(null);
    setActive(index);
    setMessage(
      (guests.length === 1 ? guests[0].name : "Dodano osób: " + guests.length) +
        " · " +
        teams()[index].name,
    );
    flush();
    host.querySelector<HTMLElement>("#add-guest-" + index)?.focus({ preventScroll: true });
  }

  /** Set match attendance. @param index Team position. @param id Pupil ID. @param absent Exclude from play. */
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
    const pending = rename();
    if (pending !== null) saveName(pending, nameDraft);
    let number = start + 1;
    while (teams().some((team) => team.name === "Drużyna " + number)) number++;
    setTeams([...teams(), { name: "Drużyna " + number, color, members: [] }]);
    flush();
    showTeam(start);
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
    showTeam(neighbor);
    host.querySelector<HTMLElement>(`#team-name-${neighbor}, #rename-${neighbor}`)?.focus();
  }

  /** Enter commits the field without submitting the entire editor. */
  function fieldKeys(event: KeyboardEvent, submit: () => void) {
    if (
      event.key === "Enter" &&
      !event.isComposing &&
      !(event.shiftKey && event.target instanceof HTMLTextAreaElement)
    ) {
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
        members: guest ? [...team.members, ...guestsFrom(guest)] : team.members,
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
        id="team-dialog-title"
        dismissible
        title={session ? "Edytuj drużyny" : "Edytuj składy"}
        actions={
          <>
            {selection() && (
              <div class="team-move" role="group" aria-label="Przenieś do drużyny">
                <div class="move-heading">
                  <strong>Przenieś: {selectedName()}</strong>
                  <Button variant="text" data-testid="team-editor-cancel-move" onClick={cancelMove}>
                    Anuluj ruch
                  </Button>
                </div>
                <div class="destinations">
                  <For each={teams()}>
                    {(team, index) => (
                      <Show when={index() !== teamOf(selection())}>
                        <button
                          class="destination kl-focus"
                          data-testid="team-editor-destination"
                          type="button"
                          style={{ "--team-paint": teamPaint(team.color ?? index()) }}
                          onClick={() => move(selection(), index())}
                        >
                          <span data-testid="team-editor-destination-name">{team.name}</span>{" "}
                          <small aria-hidden="true">({team.members.length})</small>
                        </button>
                      </Show>
                    )}
                  </For>
                </div>
              </div>
            )}
            {!selection() && message() && (
              <div role="status" class="move-result">
                {message()}
              </div>
            )}
            {props.saveActions(session ? "Zapisz drużyny" : "Zapisz składy")}
          </>
        }
      >
        {props.structure && (
          <Button
            class="add-team"
            aria-label="Dodaj drużynę"
            data-testid="team-editor-add"
            onClick={appendTeam}
            disabled={teams().length >= 40}
          >
            + <span>Dodaj drużynę</span>
          </Button>
        )}
        <div class="team-tools">
          <div class="team-tabs" role="group" aria-label="Drużyny" hidden={!tabbed()}>
            <For each={teams()}>
              {(team, index) => (
                <button
                  type="button"
                  class="team-tab kl-focus"
                  data-testid="team-editor-tab"
                  aria-label={team.name}
                  aria-pressed={active() === index() ? "true" : "false"}
                  style={{ "--team-paint": teamPaint(team.color ?? index()) }}
                  onClick={() => showTeam(index())}
                >
                  {/^Drużyna \d+$/.test(team.name) ? (
                    team.name.slice(8)
                  ) : (
                    <span class="named-tab" data-testid="team-editor-tab-name">
                      {team.name}
                    </span>
                  )}
                </button>
              )}
            </For>
          </div>
        </div>
        <div class="team-edit-grid" data-count={teams().length} data-tabs={tabbed() ? "yes" : "no"}>
          <For each={teams()}>
            {(team, index) => (
              <section
                class="team-editor-card"
                data-testid="team-editor-card"
                onFocusIn={() => setActive(index())}
                data-team-target={index()}
                data-current={active() === index() ? "yes" : "no"}
                data-target={drag()?.target === index() ? "true" : undefined}
                style={{ "--team-paint": teamPaint(team.color ?? index()) }}
              >
                <div class="team-editor-heading">
                  <Show
                    when={rename() === index()}
                    fallback={
                      <>
                        <h3>
                          <span data-testid="team-editor-name">{team.name}</span>{" "}
                          <small class={session ? "team-present" : ""}>
                            {session
                              ? team.members.length
                                ? "Obecni: " +
                                  team.members.filter((member) => !member.absent).length +
                                  " z " +
                                  team.members.length
                                : "Bez listy osób"
                              : "(" + team.members.length + ")"}
                          </small>
                        </h3>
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
                        data-testid="team-editor-row"
                        data-student={student.id}
                        data-absent={student.absent ? "true" : undefined}
                      >
                        {session && (
                          <label class="attendance-target">
                            <input
                              type="checkbox"
                              class="team-attendance"
                              data-testid="team-editor-attendance"
                              checked={!student.absent}
                              aria-label={"Obecność: " + nameOf(student)}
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
                          disabled={teams().length === 1}
                          aria-expanded={selection() === student.id ? "true" : "false"}
                          data-hint="Wybierz osobę do przeniesienia"
                          onClick={() => {
                            select(selection() === student.id ? null : student.id);
                            flush();
                            host
                              .querySelector<HTMLElement>(".destination")
                              ?.focus({ preventScroll: true });
                          }}
                        >
                          <span>{nameOf(student)}</span>
                          <span class="move-icon" aria-hidden="true" />
                        </button>
                        {locked().has(student.id) && (
                          <button
                            class="team-unlock kl-focus"
                            data-testid="team-editor-unlock"
                            type="button"
                            data-hint="Zwolnij miejsce przy kolejnym losowaniu"
                            aria-label={"Odblokuj miejsce: " + nameOf(student)}
                            onClick={() => {
                              setLocked(new Set([...locked()].filter((id) => id !== student.id)));
                              setMessage("");
                              focusMember(student.id);
                            }}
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
                        <textarea
                          rows={1}
                          class="kl-field team-name-field"
                          id={"guest-" + index()}
                          data-testid="team-editor-guest-input"
                          placeholder="Imię lub lista"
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
        {drag() && (
          <div
            class="drag-ghost"
            aria-hidden="true"
            style={{ left: drag()?.x + "px", top: drag()?.y + "px" }}
          >
            {drag()?.name}
          </div>
        )}
      </DialogFrame>
    </form>
  );
}

/** Mount the team editor without taking over the caller's dialog lifecycle. */
export function mountTeamEditor(dialog: HTMLDialogElement, props: TeamEditorProps) {
  return render(() => <TeamEditor {...props} />, dialog);
}
