import { decodeWorkspace, parseSavedJson, record } from "./workspace-data.ts";
import { validateState as validateCabinets } from "../features/ocenomat/model.ts";
import type { CabinetState } from "../features/ocenomat/types.ts";
import type { Workspace } from "./workspace-schema.ts";

interface FullBackup {
  format: "klasownia";
  version: 1;
  savedAt: string;
  workspace: Workspace;
  ocenomat: CabinetState;
}

export type ParsedBackup = { workspace: Workspace; ocenomat: CabinetState; savedAt: number };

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

/** Read the current full-app backup format. */
export function parseBackup(contents: string): ParsedBackup {
  const data = parseSavedJson(contents);
  if (!record(data)) throw new Error("Wybierz kopię Klasowni w formacie JSON.");
  if (data.format !== "klasownia" || data.version !== 1)
    throw new Error("Nieobsługiwana wersja kopii. Wybierz kopię Klasowni.");
  const savedAt = typeof data.savedAt === "string" ? Date.parse(data.savedAt) : NaN;
  if (!Number.isFinite(savedAt)) throw new Error("Nieprawidłowa data zapisania kopii.");
  return {
    workspace: decodeWorkspace(data.workspace),
    ocenomat: validateCabinets(data.ocenomat),
    savedAt,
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
