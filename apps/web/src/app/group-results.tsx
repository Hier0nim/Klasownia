import { For } from "solid-js";
import { activityProgress, type RosterEntry } from "../features/activities/model.ts";
import type { GroupSnapshot, StoredRecordFor } from "../storage/types.ts";
import { decodeDivision, decodeDraw } from "./group-work.ts";
import { directoryEntry, sessionRoster } from "./participant-store.ts";

type Copy = StoredRecordFor<"arrangement">;

export function GroupResults(props: {
  tool: "losik" | "sklady";
  groups: GroupSnapshot[];
  current: GroupSnapshot | undefined;
  copies: readonly Copy[];
  select(entry: RosterEntry): void;
  inspect(copy: Copy): void;
}) {
  return (
    <ul class="lesson-list">
      <For each={props.groups}>
        {(group) => {
          const entry = directoryEntry(group);
          const current = group === props.current;
          const progress = activityProgress(props.tool, {
            id: entry.id,
            name: entry.name,
            roster: sessionRoster(group),
            data: props.tool === "losik" ? decodeDraw(group) : decodeDivision(group),
          });
          return (
            <li class="lesson-row">
              <button
                type="button"
                class="lesson-open kl-focus"
                data-testid="lesson-open"
                aria-current={current ? "true" : undefined}
                onClick={() => props.select(entry)}
              >
                <strong>{entry.name}</strong>
                <span>{progress}</span>
              </button>
              {current && <small>Otwarte</small>}
            </li>
          );
        }}
      </For>
      <For each={props.copies}>
        {(copy) => (
          <li class="lesson-row">
            <button
              type="button"
              class="lesson-open kl-focus"
              data-testid="lesson-open"
              onClick={() => props.inspect(copy)}
            >
              <strong>{copy.value.name}</strong>
            </button>
          </li>
        )}
      </For>
    </ul>
  );
}
