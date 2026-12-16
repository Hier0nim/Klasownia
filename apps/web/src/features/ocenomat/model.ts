import qrcode from "qrcode-generator";
import type { CabinetRound, CabinetSet, CabinetState, CabinetTask } from "./types.ts";

/** Narrow objects from both backup formats before reading their fields. @param value Parsed backup field. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const utf8 = new TextEncoder();
qrcode.stringToBytes = (value) => Array.from(utf8.encode(value));

/** Maximum task count per set and maximum number of sets. */
export const MAX_TASKS = 24,
  MAX_MACHINES = 30;
/** Palette indices are stored with each set. */
export const COLORS = [
  {
    color: "var(--kl-paint-locker)",
    name: "Żółty",
  },
  {
    color: "var(--kl-paint-sage)",
    name: "Zielony",
  },
  {
    color: "var(--kl-paint-lilac)",
    name: "Fioletowy",
  },
  {
    color: "var(--kl-paint-peach)",
    name: "Brzoskwiniowy",
  },
  {
    color: "var(--kl-paint-sky)",
    name: "Niebieski",
  },
];
/** Generate an ID on HTTP preview origins where `crypto.randomUUID` is unavailable. */
export function uid() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export function blankTask(): CabinetTask {
  return {
    id: uid(),
    title: "",
    url: "",
  };
}
/** Include a labelled example on first use. */
export function initialState(): CabinetState {
  const m = {
    id: uid(),
    name: "Przykładowy Ocenomat",
    color: 0,
    demo: true,
    tasks: Array.from({ length: 12 }, (_, i) => ({
      id: uid(),
      title: "",
      url: "https://example.org/?zadanie=" + (i + 1),
    })),
    round: null,
  };
  return {
    activeId: m.id,
    machines: [m],
  };
}
/** Encode a link locally. @returns The QR encoder, or null if it cannot encode the link. */
export function makeQR(value: string) {
  try {
    const qr = qrcode(0, "M");
    qr.addData(value, "Byte");
    qr.make();
    return qr;
  } catch {
    return null;
  }
}
/** Accept HTTP(S) links without credentials that fit in a QR code. */
export function validURL(value: string) {
  try {
    const u = new URL(value);
    return (
      ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      value.length <= 1800 &&
      makeQR(value) !== null
    );
  } catch {
    return false;
  }
}
/** Use HTTPS for pasted domains without a scheme. */
export function normalizeURL(value: string) {
  const s = value.trim();
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/:?#]|$)/i.test(s) ? "https://" + s : s;
}
function validID(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}
// Retain only the last successful library, bounded by MAX_MACHINES * MAX_TASKS.
let encodedLinks = new Set<string>();

/** Fully encode every link on import and legacy snapshot conversion. */
export function validateState(data: unknown): CabinetState {
  return validateLibrary(data);
}

/** Recheck teaching documents, reusing only exact links that passed the encoder. */
export function validateCabinetDocuments(data: unknown): CabinetState {
  return validateLibrary(data, encodedLinks);
}

function validateLibrary(data: unknown, previous?: ReadonlySet<string>): CabinetState {
  if (!isRecord(data) || !Array.isArray(data.machines) || data.machines.length > MAX_MACHINES)
    throw new Error("Ten plik nie jest poprawną kopią Ocenomatu.");
  const links = new Set<string>();
  const ids = new Set<string>();
  const machines = data.machines.map((m: unknown) => {
    if (
      !isRecord(m) ||
      !validID(m.id) ||
      ids.has(m.id) ||
      typeof m.name !== "string" ||
      !m.name.trim() ||
      m.name.length > 45 ||
      typeof m.color !== "number" ||
      !Number.isInteger(m.color) ||
      !COLORS[m.color] ||
      !Array.isArray(m.tasks) ||
      m.tasks.length > MAX_TASKS
    )
      throw new Error("Kopia zawiera nieprawidłowy Ocenomat.");
    ids.add(m.id);
    const taskIds = new Set<string>();
    const tasks = m.tasks.map((t: unknown) => {
      if (!isRecord(t)) throw new Error("Kopia zawiera nieprawidłowe zadanie lub link.");
      const { id, title, url } = t;
      if (
        !validID(id) ||
        taskIds.has(id) ||
        typeof title !== "string" ||
        title.length > 100 ||
        typeof url !== "string" ||
        (!previous?.has(url) && !validURL(url))
      )
        throw new Error("Kopia zawiera nieprawidłowe zadanie lub link.");
      taskIds.add(id);
      links.add(url);
      return { id, title, url };
    });
    let round: CabinetRound | null = null;
    if (m.round !== null) {
      if (
        !isRecord(m.round) ||
        typeof m.round.number !== "number" ||
        !Number.isSafeInteger(m.round.number) ||
        m.round.number < 1 ||
        !Array.isArray(m.round.boxes) ||
        m.round.boxes.length !== tasks.length ||
        !tasks.length
      )
        throw new Error("Kopia zawiera nieprawidłowe losowanie.");
      const boxIds = new Set<string>(),
        assigned = new Set<string>();
      const boxes = m.round.boxes.map((b: unknown) => {
        if (
          !isRecord(b) ||
          !validID(b.id) ||
          boxIds.has(b.id) ||
          typeof b.taskId !== "string" ||
          !taskIds.has(b.taskId) ||
          assigned.has(b.taskId) ||
          typeof b.opened !== "boolean"
        )
          throw new Error("Kopia zawiera nieprawidłową skrytkę.");
        boxIds.add(b.id);
        assigned.add(b.taskId);
        return {
          id: b.id,
          taskId: b.taskId,
          opened: b.opened,
        };
      });
      round = {
        number: m.round.number,
        boxes,
      };
    }
    return {
      id: m.id,
      name: m.name.trim(),
      color: m.color,
      demo: m.demo === true,
      tasks,
      round,
    };
  });
  encodedLinks = links;
  return {
    activeId: machines.find((m) => m.id === data.activeId)?.id ?? machines[0]?.id ?? null,
    machines,
  };
}
/** Format the task count with the Polish noun ending. */
export function taskCount(n: number) {
  return (
    n +
    " " +
    (n === 1
      ? "zadanie"
      : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)
        ? "zadania"
        : "zadań")
  );
}
/** Reject out-of-range random numbers so each shuffle index is equally likely. */
function shuffled<T>(values: T[]) {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const limit = Math.floor(4294967296 / (i + 1)) * (i + 1);
    let n;
    do {
      n = crypto.getRandomValues(new Uint32Array(1))[0];
    } while (n >= limit);
    const j = n % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
/** Assign each task once to a closed locker. Generate new locker IDs for the round. */
export function makeRound(machine: CabinetSet, number = 1): CabinetRound {
  return {
    number,
    boxes: shuffled(machine.tasks).map((t) => ({
      id: uid(),
      taskId: t.id,
      opened: false,
    })),
  };
}
/** Link and ID changes reset the round. Titles and task order do not. */
export function contentSignature(tasks: CabinetTask[]) {
  return JSON.stringify(tasks.map((t) => [t.id, t.url]).sort((a, b) => a[0].localeCompare(b[0])));
}
