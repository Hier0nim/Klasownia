import { clock } from "../features/cyk/clock.ts";
import type { Student, Workspace } from "./workspace-schema.ts";

/** The example has a stable selector value ("demo") and a shared storage identity. */
export const sampleId = "e38e2144-e76d-47f6-b25f-82f6c287f6ee";

/** Create an identifier for a local student, list, class, or result set. */
export function id() {
  return globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
}
/** Split a roster into non-empty names. @param text One name per line. */
export function namesFrom(text: unknown) {
  return String(text)
    .split(/\r?\n/)
    .map((name) => name.trim())
    .filter(Boolean);
}
/** Make student records and retain IDs where possible. @param names Edited roster. @param previous Prior roster. */
export function studentsFrom(names: string[], previous: Student[] = []): Student[] {
  const claimed = new Set<string>();
  const exact = names.map((name) => {
    const match = previous.find((student) => student.name === name && !claimed.has(student.id));
    if (match) claimed.add(match.id);
    return match;
  });
  return names.map((name, index) => {
    const atIndex = previous[index];
    const existing =
      exact[index] ||
      (names.length === previous.length && atIndex && !claimed.has(atIndex.id) ? atIndex : null);
    if (existing) claimed.add(existing.id);
    return { id: existing?.id || id(), name };
  });
}
/** A new tournament with default rules and no teams or results. */
export function initialGame(): Workspace["game"] {
  return {
    teams: [],
    matches: [],
    courts: 1,
    duration: 30,
    minutes: 4,
    change: 1,
    score: true,
    stage: "setup",
  };
}

/** Create a workspace. @param sample Include the fictional class for first use. */
export function initialWorkspace(sample: boolean): Workspace {
  const names = namesFrom(
    "Ala\nBartek\nEmilia\nFilip\nFranek\nHania\nIgor\nJulia\nKacper\nKlara\nKuba\nLena\nMaja\nMaks\nNatalia\nOla\nOlek\nPiotr\nSara\nTomek\nWiktor\nZosia",
  );
  return {
    classes: sample ? [{ id: "demo", name: "7B · przykład", students: studentsFrom(names) }] : [],
    sources: {},
    picker: { mode: "single", drawn: [], queue: [], served: [], current: "" },
    groups: { mode: "count", count: 4, size: 2, teams: [], locked: [] },
    game: initialGame(),
    timer: {
      mode: "single",
      work: 5,
      workSeconds: 0,
      rest: 1,
      restSeconds: 0,
      rounds: 3,
      round: 1,
      phase: "work",
      clock: clock(300),
    },
  };
}

/** Copy the example class into both lessons before the first save, retaining pupil IDs. */
export function seedDemoRosters(workspace: Workspace) {
  const entry = workspace.classes[0];
  for (const tool of ["losik", "sklady"] as const) {
    workspace.sources[tool] = {
      classId: entry.id,
      label: entry.name,
      students: structuredClone(entry.students),
      excluded: [],
    };
  }
}
