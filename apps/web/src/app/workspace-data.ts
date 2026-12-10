import { safeParse } from "valibot";
import { hasPlayableFixtures } from "../features/gramy/session.ts";
import { workspaceSchema, type Workspace } from "./workspace-schema.ts";

/** Test for a JSON record. @param value Imported field. */
export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Parse saved JSON without accepting prototype keys. @param contents Stored JSON. */
export function parseSavedJson(contents: string): unknown {
  return JSON.parse(contents, (key, value) => {
    if (["__proto__", "prototype", "constructor"].includes(key))
      throw new Error("Nieprawidłowe pole w zapisie.");
    return value;
  });
}

/** Validate classroom data and reject conflicting started matches. */
export function decodeWorkspace(data: unknown): Workspace {
  const parsed = safeParse(workspaceSchema, data, { abortEarly: true });
  if (!parsed.success) throw new Error("Zapis zawiera nieprawidłowe dane lekcji.");
  const workspace = parsed.output;
  const games = [
    workspace.game,
    ...(workspace.activities?.gramy?.saved || []).map((activity) => activity.data),
  ];
  for (const game of games) {
    if (!hasPlayableFixtures(game))
      throw new Error(
        "Nie można wczytać rozgrywek. Rozpoczęte mecze mają sprzeczne przydziały boisk lub drużyn.",
      );
  }
  return workspace;
}
