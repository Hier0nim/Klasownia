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

/** A scored tournament, either finished for the target class or running for another class. */
export function scoredGameBackup(stage: "live" | "finished", active: { id: string; name: string }) {
  const live = stage === "live";
  return lessonBackup((state) => {
    const [a, b, absent] = state.classes[0].students;
    state.sources = {
      gramy: {
        ...state.sources.losik,
        label: "6B",
        students: [a, b, absent],
        excluded: [absent.id],
      },
    };
    if (live) {
      state.sources.gramy.classId = "other";
      state.classes.push({ id: "other", name: "6B", students: [a, b, absent] });
    }
    state.activities = { gramy: { active, saved: [] } };
    state.game = {
      stage,
      courts: 2,
      duration: 47,
      minutes: 6,
      change: 4,
      score: false,
      teams: [
        { name: "A", members: [a] },
        { name: "B", members: [b] },
      ],
      courtChoices: { 1: 0 },
      matches: [
        {
          a: 0,
          b: 1,
          slot: 1,
          court: 1,
          started: true,
          done: !live,
          clock: { seconds: 360, left: live ? 300 : 0, ends: live ? Date.now() + 300_000 : 0 },
          score: [2, 1],
        },
      ],
    };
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

/** Parallel snapshots with namesakes, absences, draw history and a pinned team member. */
export function oneOffBackup() {
  return lessonBackup((state) => {
    const a = { id: "a", name: "Ala" };
    const b = { id: "b", name: "Ala" };
    const guest = { id: "g", name: "Gość", temporary: true, extra: "old" };
    const pola = { id: "p", name: "Pola" };
    const robert = { id: "r", name: "Robert" };
    const kaja = { id: "k", name: "Kaja" };
    const roster = {
      classId: "",
      label: "Lista 5",
      students: [a, b, guest, pola, robert, kaja],
      excluded: ["g", "p"],
    };
    state.sources = { losik: roster, sklady: roster };
    state.picker = {
      mode: "queue",
      drawn: ["a", "r"],
      current: "r",
      served: ["a"],
      queue: ["k", "r", "b"],
    };
    state.groups = {
      mode: "count",
      count: 2,
      size: 2,
      teams: [
        { name: "T1", members: [b, robert] },
        { name: "T2", members: [kaja, a] },
      ],
      locked: ["k", "r"],
    };
    state.lockerSessions = {};
    state.activities = {
      gramy: { active: { id: "gramy1", name: "Turniej" }, saved: [] },
      losik: { active: { id: "losik1", name: "Próba 1" }, saved: [] },
      sklady: { active: { id: "sklady1", name: "Próba 2" }, saved: [] },
    };
  });
}

/** Ten pupils make the Losik search field available. */
export function searchableLesson() {
  return lessonBackup((state) => {
    const names = [
      "Ada",
      "Borys",
      "Cezary",
      "Daria",
      "Ewa",
      "Iwo",
      "Mila",
      "Mirek",
      "Nina",
      "Tola",
    ];
    const students = names.map((name) => ({ id: `pupil-${name}`, name }));
    state.sources.losik = { classId: "", label: "Lista 4", students, excluded: [] };
  });
}
