import type { Workspace } from "./workspace-schema.ts";
import type { ActivityTool } from "../features/activities/model.ts";

type Selection = ActivityTool | "game";
const prefix = "klasownia:group:";
const selected = new Map<Selection, string>();

export function initialSelection(tool: Selection) {
  try {
    return sessionStorage.getItem(prefix + tool);
  } catch {
    return null;
  }
}

export function rememberSelection(tool: Selection, key: string) {
  if (selected.get(tool) === key) return;
  selected.set(tool, key);
  try {
    sessionStorage.setItem(prefix + tool, key);
  } catch {
    // The selection remains usable when tab storage is unavailable.
  }
}

export function rememberSelections(state: Workspace) {
  for (const tool of ["losik", "sklady", "gramy"] as const)
    rememberSelection(tool, state.sources[tool]?.classId ?? "");
  rememberSelection("game", state.activities?.gramy?.active.id ?? "");
}
