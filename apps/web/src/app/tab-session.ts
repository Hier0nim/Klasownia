import { createBackup, parseBackup } from "./backup.ts";
import type { Workspace } from "./workspace-schema.ts";
import type { CabinetState } from "../features/ocenomat/types.ts";
import type { ActivityTool } from "../features/activities/model.ts";

const selectionPrefix = "klasownia:group:";
const selected = new Map<ActivityTool, string>();
const reloadKey = "klasownia:reload";

export function initialSelection(tool: ActivityTool) {
  try {
    return sessionStorage.getItem(selectionPrefix + tool);
  } catch {
    return null;
  }
}

export function rememberSelections(state: Workspace) {
  for (const tool of ["losik", "sklady", "gramy"] as const) {
    const key = state.sources[tool]?.classId ?? "";
    if (selected.get(tool) === key) continue;
    selected.set(tool, key);
    try {
      sessionStorage.setItem(selectionPrefix + tool, key);
    } catch {
      // The selection remains usable when tab storage is unavailable.
    }
  }
}

/** Carry in-memory tool work through a reload until each tool has durable commands.
 * The directory always comes from the classroom store. Deadlines keep running.
 */
export function saveForReload(state: Workspace, cabinets: CabinetState) {
  try {
    const tools = createBackup({ ...state, classes: [] }, cabinets);
    sessionStorage.setItem(reloadKey, JSON.stringify(tools));
  } catch {
    // The browser may deny storage or lack space while unloading.
  }
}

export function takeReload() {
  try {
    const text = sessionStorage.getItem(reloadKey);
    sessionStorage.removeItem(reloadKey);
    const navigation = performance.getEntriesByType("navigation")[0];
    if (text && navigation instanceof PerformanceNavigationTiming && navigation.type === "reload")
      return parseBackup(text);
  } catch {
    // An invalid or unavailable tab snapshot must never prevent startup.
  }
}
