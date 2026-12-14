# Working on Klasownia

Use the [repo map](docs/development.md#repo-map) to find the code.
Follow the [web guide](apps/web/AGENTS.md) or [API guide](apps/api/AGENTS.md)
for the app you change. Both apps use the same [testing policy](docs/testing.md).
Follow the [writing rules](docs/AGENTS.md) when editing docs.

- Use strict TypeScript.
- Document public contracts and details the types don't explain, such as
  time units, stable IDs, and save rules.
- Keep participant IDs when copying class rosters into lessons. Keep team
  indices fixed once play starts.
- Test persistence changes with a populated save. Keep local preferences such
  as theme out of backups. A restore must leave those preferences as they are
  in the receiving browser.
- Run `npm test`, `npm run check`, and `npm run build`.

## Review and approval

- Follow the [commit and PR conventions](docs/development.md#commits-and-pull-requests).
- Before every agent-made commit, including fixes, amendments, and merges,
  get explicit user approval for the exact diff and commit subject. Ask again
  if either changes. Approval of a plan or earlier commit never counts.
- Get separate user permission before pushing or publishing a PR.
- During orchestration, only the main manager talks to the user, records
  approval and verification evidence on the Progress ticket, and integrates
  changes. Task leads never commit. Assign one writer per file and start
  parallel worktrees only from approved commits.
