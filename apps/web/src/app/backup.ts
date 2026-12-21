import { decodeWorkspace, parseSavedJson, record } from "./workspace-data.ts";
import { validateState as validateCabinets } from "../features/ocenomat/model.ts";
import type { CabinetState } from "../features/ocenomat/types.ts";
import type { Workspace } from "./workspace-schema.ts";
import type { ParticipantStore } from "./participant-store.ts";
import type { BackupPreview } from "../storage/types.ts";
import { sampleId } from "./storage.ts";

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

/** A full file combines the transactionally exported classroom with the current tool work. */
export async function exportTools(
  state: Workspace,
  cabinets: CabinetState,
  db: ParticipantStore | undefined,
) {
  if (!db) return createBackup(state, cabinets);
  const revision = await db.store.getRevision();
  const file = createBackup(structuredClone(state), cabinets);
  const text = await db.admin.exportBackup();
  if (revision !== (await db.store.getRevision()))
    throw new Error("Classroom changed during export.");
  checkDirectory(file.workspace, db.admin.previewBackup(text));
  const classroom: unknown = JSON.parse(text);
  return { ...file, version: 3, classroom };
}

function checkDirectory(workspace: Workspace, preview: BackupPreview) {
  const ids = new Set(workspace.classes.map(({ id }) => (id === "demo" ? sampleId : id)));
  if (ids.size !== preview.classIds.length || preview.classIds.some((id) => !ids.has(id)))
    throw new Error("Class directory does not match the backup.");
}

export async function previewTools(text: string, db: ParticipantStore | undefined) {
  const file = parseBackup(text);
  if (!file.classroom) return { ...file, replacement: undefined };
  if (!db) throw new Error("Otwórz ponownie stronę z dostępem do zapisu i wybierz kopię.");
  try {
    const preview = db.admin.previewBackup(file.classroom);
    checkDirectory(file.workspace, preview);
    const revision = await db.store.getRevision();
    return { ...file, replacement: { db, preview, revision } };
  } catch {
    throw new Error("Nie można odczytać danych klas z tej kopii.");
  }
}

/** Read the current full-app backup format. */
export function parseBackup(contents: string): ParsedBackup {
  const data = parseSavedJson(contents);
  if (!record(data)) throw new Error("Wybierz kopię Klasowni w formacie JSON.");
  if (data.format !== "klasownia" || (data.version !== 1 && data.version !== 3))
    throw new Error("Nieobsługiwana wersja kopii. Wybierz kopię Klasowni.");
  if (data.version === 3 && !record(data.classroom)) throw new Error("Brak danych klas w kopii.");
  const savedAt = typeof data.savedAt === "string" ? Date.parse(data.savedAt) : NaN;
  if (!Number.isFinite(savedAt)) throw new Error("Nieprawidłowa data zapisania kopii.");
  return {
    workspace: decodeWorkspace(data.workspace),
    ocenomat: validateCabinets(data.ocenomat),
    savedAt,
    ...(data.version === 3 ? { classroom: JSON.stringify(data.classroom) } : {}),
  };
}

/** Rebase active deadlines, or reject a backup that would produce an invalid deadline.
 * @param workspace Validated workspace. @param savedAt Time of export in milliseconds.
 */
export function resumeBackupClocks(workspace: Workspace, savedAt: number): Workspace | null {
  const restored = structuredClone(workspace);
  const now = Date.now();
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
