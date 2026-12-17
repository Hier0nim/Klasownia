#!/usr/bin/env bash
# Migrate and open a disposable restore. Never mount live data or the backup.
set -euo pipefail
project=${1:?Expected a Compose project}
[[ $project == klasownia || $project =~ ^klasownia-test-[0-9]+$ ]]
stage=$(dirname "$(realpath "$0")")
database=${2:?Expected a SQLite backup}
keys=${3:?Expected the matching key directory}
restore=$(mktemp -d "$stage/restore.XXXXXXXX")
trap 'rm -rf -- "$restore"' EXIT
cp "$database" "$restore/klasownia.db"
cp -R "$keys" "$restore/keys"
# The API's required port is unused. Do not pass the host's .env to the probe.
KLASOWNIA_PORT=0 timeout 180 docker compose -p "$project" --env-file /dev/null -f "$stage/compose.yaml" \
    run --rm --no-deps -T --volume "$restore:/restore" restore
