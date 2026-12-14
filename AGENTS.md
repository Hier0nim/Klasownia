# Working on Klasownia

Use the [repo map](docs/development.md#repo-map) to find the code.

- Use strict TypeScript, TSX for Solid views, and CSS for layout. Reuse
  shared controls and tokens. Keep tool-specific styles with the tool.
- Write UI copy in Polish. Match button labels to their confirmation actions.
  Support touch and keyboard, return focus after dialogs, and respect
  reduced motion on the board.
- Document public contracts and details the types don't explain, such as
  time units, stable IDs, and save rules.
- Keep participant IDs when copying class rosters into lessons. Keep team
  indices fixed once play starts.
- Test persistence changes with a populated save. Keep local preferences such
  as theme out of backups. A restore must leave those preferences as they are
  in the receiving browser.
- Run `npm test`, `npm run check`, and `npm run build`. Keep `apps/web/dist`
  out of Git. Make a ZIP from it only when requested.
- Update [third-party notices](apps/web/public/THIRD-PARTY-NOTICES.txt) when
  bundled code or fonts change.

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
