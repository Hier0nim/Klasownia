import assert from "node:assert/strict";
import test from "node:test";
import { ensureTeamIds, quickTeams } from "../../../src/features/gramy/draft.ts";
import type { Team } from "../../../src/app/workspace-schema.ts";

test("kickoff gives every team a unique stable ID and preserves existing unique IDs", () => {
  const teams: Team[] = [
    { name: "A", members: [] },
    { teamId: "keep", name: "B", members: [] },
    { teamId: "keep", name: "C", members: [] },
  ];
  ensureTeamIds(teams);
  assert.equal(teams[1].teamId, "keep");
  assert.ok(teams[0].teamId);
  assert.ok(teams[2].teamId);
  assert.notEqual(teams[0].teamId, teams[2].teamId);
  assert.equal(new Set(teams.map((team) => team.teamId)).size, teams.length);
  const assigned = teams.map((team) => team.teamId);
  ensureTeamIds(teams);
  assert.deepEqual(
    teams.map((team) => team.teamId),
    assigned,
  );
});

test("quick match teams receive unique IDs at kickoff", () => {
  const teams = quickTeams();
  ensureTeamIds(teams);
  const ids = teams.map((team) => team.teamId);
  assert.ok(ids.every(Boolean));
  assert.equal(new Set(ids).size, teams.length);
});
