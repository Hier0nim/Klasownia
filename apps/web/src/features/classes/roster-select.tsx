import { For } from "solid-js";

/** Resolve the choice by position so native string conversion cannot change an opaque ID. */
export function RosterSelect(props: {
  id: string;
  testId: string;
  empty: string;
  selected: string;
  options: readonly { id: string; name: string }[];
  tool?: string;
  onPick?: (id: string, field: HTMLSelectElement) => void;
}) {
  return (
    <select
      class="kl-field"
      id={props.id}
      data-testid={props.testId}
      data-change={props.tool ? "roster" : undefined}
      data-tool={props.tool}
      onChange={(event) => {
        const field = event.currentTarget;
        props.onPick?.(props.options[field.selectedIndex - 1]?.id ?? "", field);
      }}
    >
      <option value="" selected={!props.selected}>
        {props.empty}
      </option>
      <For each={props.options}>
        {(entry) => (
          <option
            value={entry.id}
            data-testid="roster-class-option"
            selected={entry.id === props.selected}
          >
            {entry.name}
          </option>
        )}
      </For>
    </select>
  );
}
