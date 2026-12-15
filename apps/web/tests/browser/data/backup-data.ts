import { createBackup } from "../../../src/app/backup.ts";
import { initialWorkspace } from "../../../src/app/storage.ts";

const cabinet = {
  activeId: "fractions",
  machines: [
    {
      id: "fractions",
      name: "Ułamki",
      color: 1,
      demo: false,
      tasks: [
        { id: "add", title: "Dodawanie", url: "https://example.org/dodawanie" },
        { id: "divide", title: "Dzielenie", url: "https://example.org/dzielenie" },
      ],
      round: {
        number: 3,
        boxes: [
          { id: "opened", taskId: "add", opened: true },
          { id: "closed", taskId: "divide", opened: false },
        ],
      },
    },
  ],
};

/** A populated lesson and locker round for journeys that start with saved data. */
export function lessonBackup(setup?: (state: ReturnType<typeof initialWorkspace>) => void) {
  const state = initialWorkspace(true);
  const entry = state.classes[0];
  const roster = { classId: entry.id, label: entry.name, students: entry.students, excluded: [] };
  state.sources = { sklady: roster, losik: roster };
  setup?.(state);
  return JSON.stringify(createBackup(state, cabinet));
}

/** A replacement workspace with one class and a partially opened locker round. */
export function classBackup(name: string) {
  const replacement = initialWorkspace(false);
  replacement.classes = [{ id: "restored", name, students: [{ id: "ala", name: "Ala" }] }];
  return JSON.stringify(createBackup(replacement, cabinet));
}

/** A tournament draft with named teams and no players. */
export function gameBackup(names: string[]) {
  return lessonBackup((state) => {
    state.game.teams = names.map((name) => ({ name, members: [] }));
  });
}

/** Two independently editable sets with the same initial tasks. */
export function twoSetBackup() {
  return JSON.stringify(
    createBackup(initialWorkspace(true), {
      ...cabinet,
      machines: [
        ...cabinet.machines,
        { ...cabinet.machines[0], id: "geometry", name: "Geometria" },
      ],
    }),
  );
}
