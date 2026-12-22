import { normalized } from "../classes/roster-model.ts";

/** A participant snapshot with an optional immutable ordinal assigned by classroom storage. */
export interface NamedParticipant {
  readonly id: string;
  readonly name: string;
  readonly label?: number;
}

export type DisplayNames = ReadonlyMap<string, string>;

function positiveLabel(label: unknown): label is number {
  return typeof label === "number" && Number.isSafeInteger(label) && label > 0;
}

/**
 * Build display names keyed by stable participant ID. Repeated names get their immutable label
 * as a suffix; unique names stay unchanged. Lists without stored labels receive deterministic
 * labels from the highest stored label, matching the order used to create new participants.
 */
export function displayNames(people: readonly NamedParticipant[]): DisplayNames {
  const merged = new Map<string, NamedParticipant>();
  let highest = 0;
  for (const person of people) {
    const existing = merged.get(person.id);
    if (!existing) merged.set(person.id, person);
    else if (!positiveLabel(existing.label) && positiveLabel(person.label))
      merged.set(person.id, { ...existing, label: person.label });
    if (positiveLabel(person.label)) highest = Math.max(highest, person.label);
  }
  const counts = new Map<string, number>();
  for (const person of merged.values()) {
    const key = normalized(person.name);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const names = new Map<string, string>();
  for (const person of merged.values()) {
    const key = normalized(person.name);
    const label = positiveLabel(person.label) ? person.label : ++highest;
    names.set(
      person.id,
      key && (counts.get(key) ?? 0) > 1 ? `${person.name} ${label}` : person.name,
    );
  }
  return names;
}

/** Resolve a display name, falling back to the raw name when the context omits the person. */
export function displayName(
  person: Pick<NamedParticipant, "id" | "name">,
  names: DisplayNames,
): string {
  const displayed = names.get(person.id);
  // A frozen team can still contain the spelling used before a roster correction.
  return displayed?.startsWith(person.name + " ") ? displayed : person.name;
}
