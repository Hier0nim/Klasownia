import { id, initialGame } from "./storage.ts";
import type { Workspace } from "./workspace-schema.ts";
import type { Activity } from "../features/activities/model.ts";
import type { GameRecord } from "../storage/types.ts";

/** The selected game belongs to this tab. The records contain only teaching data. */
export function activeGame(state: Workspace): GameRecord {
  const active = state.activities?.gramy?.active ?? { id: "initial", name: "" };
  const roster = state.sources.gramy;
  return { header: active, data: state.game, ...(roster && { roster }) };
}

export function encodeGame({ id, name, ...item }: Activity<"gramy">): GameRecord {
  return { header: { id, name }, ...item };
}

export function encodeGames(state: Workspace): GameRecord[] {
  return [activeGame(state), ...(state.activities?.gramy?.saved ?? []).map(encodeGame)];
}

/** Take ownership of a detached read. Archived games never become the active draft. */
export function decodeGames(
  state: Workspace,
  records: readonly GameRecord[],
  activeId?: string,
  unchanged?: ReadonlySet<string>,
) {
  // Editors keep the edited object as their version guard across unrelated updates.
  const current = state.activities?.gramy;
  const available = records.filter((record) => !record.archived);
  const active =
    available.find((record) => record.header.id === activeId) ??
    available.find((record) => record.data.stage === "live") ??
    available[0];
  const previous = new Map(current?.saved.map((item) => [item.id, item]));
  const saved = records
    .filter((record) => record !== active)
    .map(({ header, ...item }) => {
      const existing = previous.get(header.id);
      return existing && unchanged?.has(header.id) ? existing : { ...header, ...item };
    });
  if (current && current.active.id === active?.header.id && unchanged?.has(current.active.id)) {
    current.saved = saved;
    return;
  }
  (state.activities ??= {}).gramy = { active: active?.header ?? { id: id(), name: "" }, saved };
  state.game = active?.data ?? initialGame();
  if (active?.roster) state.sources.gramy = active.roster;
  else delete state.sources.gramy;
}
