import type { SavedClass } from "../../app/workspace-schema.ts";
import { normalized } from "./roster-model.ts";

const classOrder = new Intl.Collator("pl", { numeric: true, sensitivity: "base" });

/** Return matching classes in Polish numeric order without changing the saved list.
 * @param classes All saved classes, including archived ones.
 * @param query Class or pupil name fragment. Ignore it when search is hidden.
 */
export function selectClasses(classes: readonly SavedClass[], query: string) {
  const searchable = classes.length >= 5;
  const term = searchable ? normalized(query) : "";
  const matches = classes.filter(
    (entry) =>
      !term ||
      normalized(entry.name).includes(term) ||
      entry.students.some((student) => normalized(student.name).includes(term)),
  );
  matches.sort((a, b) => classOrder.compare(a.name, b.name));
  return {
    active: matches.filter((entry) => !entry.archived),
    archived: matches.filter((entry) => entry.archived),
    searchable,
  };
}
