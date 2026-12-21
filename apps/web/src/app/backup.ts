import { decodeWorkspace, parseSavedJson, record } from "./workspace-data.ts";
import { validateState as validateCabinets } from "../features/ocenomat/model.ts";
import type { CabinetState } from "../features/ocenomat/types.ts";
import type { Workspace } from "./workspace-schema.ts";
import type { ParticipantStore } from "./participant-store.ts";
import { sampleId } from "./storage.ts";
import { reviewBackup } from "../classroom/backup.ts";
import type { GameRecord, TimerRecord } from "../storage/types.ts";
import { advanceTimer } from "../features/cyk/domain.ts";
import { encodeTimer } from "./timer-record.ts";
import { encodeGames } from "./game-work.ts";
import { encodeDraw, encodeDivision } from "./group-work.ts";
import { activityRecord } from "../features/activities/model.ts";

interface FullBackup {
  format: "klasownia";
  version: 1;
  savedAt: string;
  workspace: Workspace;
  ocenomat: CabinetState;
}

export type ParsedBackup = {
  workspace: Workspace;
  ocenomat: CabinetState;
  savedAt: number;
  classroom?: string;
};

/** Back up teaching data without browser preferences. @param state Current workspace. @param cabinets Saved cabinets. */
export function createBackup(state: Workspace, cabinets: CabinetState): FullBackup {
  return {
    format: "klasownia",
    version: 1,
    savedAt: new Date().toISOString(),
    workspace: state,
    ocenomat: cabinets,
  };
}

/** Native files contain one consistent classroom snapshot, without tab selections. */
export async function exportTools(
  state: Workspace,
  cabinets: CabinetState,
  db: ParticipantStore | undefined,
) {
  if (!db) return createBackup(state, cabinets);
  const savedAt = new Date().toISOString();
  const classroom: unknown = JSON.parse(await db.admin.exportBackup());
  return { format: "klasownia", version: 4, savedAt, classroom };
}

function checkDirectory(workspace: Workspace, preview: { readonly classIds: readonly string[] }) {
  const ids = new Set(workspace.classes.map(({ id }) => (id === "demo" ? sampleId : id)));
  if (ids.size !== preview.classIds.length || preview.classIds.some((id) => !ids.has(id)))
    throw new Error("Class directory does not match the backup.");
}

export async function previewTools(
  text: string,
  db: ParticipantStore | undefined,
  options: { readonly shared?: boolean } = {},
) {
  const data = parseSavedJson(text);
  const file =
    record(data) && data.format === "klasownia" && data.version === 4
      ? { savedAt: backupTime(data.savedAt), classroom: JSON.stringify(data.classroom) }
      : parseLegacy(data);
  if ("workspace" in file && !file.classroom) {
    if (options.shared)
      throw new Error(
        "Ta kopia nie zawiera zapisanych klas dla wspólnej przestrzeni. Wybierz kopię zapisaną w tej wersji.",
      );
    return {
      ...file,
      migrated: false,
      replacement: undefined,
      sets: file.ocenomat.machines.length,
      classes: file.workspace.classes.length,
    };
  }
  if (!db) throw new Error("Otwórz ponownie stronę z dostępem do zapisu i wybierz kopię.");
  try {
    if (!file.classroom) throw new Error();
    const preview = options.shared
      ? reviewBackup(JSON.parse(file.classroom))
      : db.admin.previewBackup(file.classroom);
    if ("workspace" in file) checkDirectory(file.workspace, preview);
    const revision = options.shared ? 0 : await db.store.getRevision();
    return {
      savedAt: file.savedAt,
      migrated: "workspace" in file,
      classroom: file.classroom,
      sets: preview.cabinets,
      classes: preview.classIds.length,
      replacement: options.shared ? undefined : { db, preview, revision },
    };
  } catch {
    throw new Error("Nie można odczytać danych klas z tej kopii.");
  }
}

/** Rebase durable deadlines at confirmation, including games outside the active tab. */
export function restoredClassroom(text: string, savedAt: number, now: number) {
  const { records } = reviewBackup(JSON.parse(text));
  for (const [index, { target, value }] of records.entries()) {
    if (target.kind === "timer") {
      const timer = value as TimerRecord;
      if (timer.status === "running") {
        const settled = advanceTimer(timer, savedAt, false).timer;
        records[index] = {
          target,
          value:
            settled.status === "running"
              ? { ...settled, deadlineMs: now + (settled.deadlineMs - savedAt) }
              : settled,
        };
      }
    }
    if (target.kind === "game") {
      for (const { clock } of (value as GameRecord).data.matches)
        if (clock.ends) clock.ends = now + Math.max(0, clock.ends - savedAt);
    }
  }
  return JSON.stringify({ format: "klasownia", version: 2, records });
}

/** Version 3 stored tool work separately from the durable participant records. */
function migrateTools(classroom: unknown, state: Workspace, cabinets: CabinetState) {
  const { records } = reviewBackup(classroom);
  const replaced = new Set<number>();
  function replace(kind: "timer" | "draw" | "division", value: unknown, key?: string) {
    const index = records.findIndex(
      ({ target }) =>
        target.kind === kind &&
        (target.kind === "timer" || target.groupId === (key === "demo" ? sampleId : key)),
    );
    if (index < 0 || replaced.has(index))
      throw new Error(
        "Kopia zawiera lekcje bez osobnych list. Nie można ich bezpiecznie połączyć.",
      );
    records[index] = { target: records[index].target, value };
    replaced.add(index);
  }
  replace("timer", encodeTimer(state.timer));
  for (const item of [activityRecord(state, "losik"), ...(state.activities?.losik?.saved ?? [])]) {
    const draw = encodeDraw(item.data);
    if (draw.status === "realized") replace("draw", draw, item.roster?.classId);
  }
  for (const item of [
    activityRecord(state, "sklady"),
    ...(state.activities?.sklady?.saved ?? []),
  ]) {
    if (item.roster?.classId || item.data.teams.length)
      replace("division", encodeDivision(item.data), item.roster?.classId);
  }
  for (const value of encodeGames(state))
    records.push({ target: { kind: "game", gameId: value.header.id }, value });
  for (const machine of cabinets.machines) {
    const session = state.lockerSessions?.[machine.id];
    records.push({
      target: { kind: "cabinet", cabinetId: machine.id },
      value: { machine, session },
    });
  }
  return { format: "klasownia", version: 2, records };
}

function backupTime(value: unknown) {
  const savedAt = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(savedAt)) throw new Error("Nieprawidłowa data zapisania kopii.");
  return savedAt;
}

/** Read historical files that contain a mounted workspace. */
export function parseBackup(contents: string): ParsedBackup {
  return parseLegacy(parseSavedJson(contents));
}

function parseLegacy(data: unknown): ParsedBackup {
  if (!record(data)) throw new Error("Wybierz kopię Klasowni w formacie JSON.");
  if (data.format !== "klasownia" || (data.version !== 1 && data.version !== 3))
    throw new Error("Nieobsługiwana wersja kopii. Wybierz kopię Klasowni.");
  if (data.version !== 1 && !record(data.classroom)) throw new Error("Brak danych klas w kopii.");
  const savedAt = backupTime(data.savedAt);
  const workspace = decodeWorkspace(data.workspace);
  const ocenomat = validateCabinets(data.ocenomat);
  const classroom =
    data.version === 3 ? migrateTools(data.classroom, workspace, ocenomat) : data.classroom;
  return {
    workspace,
    ocenomat,
    savedAt,
    ...(data.version !== 1 ? { classroom: JSON.stringify(classroom) } : {}),
  };
}

/** Rebase active deadlines, or reject a backup that would produce an invalid deadline.
 * @param workspace Validated workspace. @param savedAt Time of export in milliseconds.
 */
export function resumeBackupClocks(
  workspace: Workspace,
  savedAt: number,
  now = Date.now(),
): Workspace | null {
  const restored = structuredClone(workspace);
  for (const clock of [
    restored.timer.clock,
    ...restored.game.matches.map((match) => match.clock),
  ]) {
    if (!clock.ends) continue;
    const deadline = now + Math.max(0, clock.ends - savedAt);
    if (!Number.isSafeInteger(deadline) || deadline < 0) return null;
    clock.ends = deadline;
  }
  return restored;
}
