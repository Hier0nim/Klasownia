# Mikrus setup and recovery

## Prepare the host

Use a dedicated non-root account on x86-64 Linux with Docker Compose v2,
Python 3 with SQLite, Bash, GNU tar, `mountpoint` and curl. Docker must
preserve the account's UID and GID on bind mounts.

Create `~/apps/klasownia/` with empty `data/` and `keys/` directories (all
`0700`). Manage API settings in GitHub, not in the generated `.env`.
The rendered Compose config contains the Brevo key.

- Proxy `https://api.klasownia.pl` to `127.0.0.1:$KLASOWNIA_PORT`. Preserve
  `Origin`, cookies and preflight requests. Forward WebSocket upgrades for
  `/api/changes` to the same API instance. Set
  `X-Forwarded-For` and `X-Forwarded-Proto`. Omit query strings, cookies and
  bodies from logs.
- Mount Cytrus outside the project. Test directory renames. Serve `klasownia/`
  at `https://klasownia.pl` without rewriting or caching `/` or `/shell.js`.
  The public site always offers pairing through `https://api.klasownia.pl`.
  No build variable is required. Check that an unpaired browser can open
  "Moje dane" without contacting the API.
- Restrict GitHub's `production` environment to `main`. Add the variables and
  secrets listed in the [deploy job](../.github/workflows/ci.yml) to that
  environment. Set `KNOWN_PROXY` to the trusted proxy IP as seen by the API
  container. Recheck it if you recreate the Compose network. Set `CYTRUS_ROOT`
  to the mount point. Use a dedicated SSH key and verify the host fingerprint
  in the provider console.

## Recover a failed release

- If `~/apps/klasownia/pending` exists, check the running image and database
  schema before retrying. Never start the old API against a migrated database.
- If `klasownia/` is missing on Cytrus, rename the intact `.klasownia-pending/`
  back to `klasownia/`.
- If only web publishing failed, verify that the API is healthy, its image ID
  matches `image.id` and its tag matches the commit in `pending`. Check that
  `compose.yaml` and `.env` match the running API. Only then rename `pending`
  to `release` and retry the deployment.
- Restoring a snapshot discards newer edits and can revive revoked sessions.
  Stop the writer and preserve its files first. Restore `klasownia.db` from a
  `backups/upgrade.*` marked `verified` and the matching `key-backups/upgrade.*`
  into empty `data/` and `keys/` directories. Never reuse old WAL files.

Keep encrypted backups off the host. Store the complete key ring separately.
