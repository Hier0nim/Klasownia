#!/usr/bin/env bash
set -euo pipefail

# KLAS-0053 must verify a backup while the previous API is offline.
require_backup_support() {
    echo 'Deployment disabled: no verified backup.' >&2
    return 1
}
require_backup_support || exit 1

# Run at the repo root. MIKRUS_TARGET is user@host, MIKRUS_KNOWN_HOSTS a pinned file.
: "${MIKRUS_TARGET:?}" "${MIKRUS_KNOWN_HOSTS:?}" "${MIKRUS_SSH_PORT:?}" "${KLASOWNIA_PORT:?}"
bind=${KLASOWNIA_BIND:-127.0.0.1}
[[ $bind == 127.0.0.1 || $bind == 0.0.0.0 ]]
[[ $KLASOWNIA_PORT =~ ^[1-9][0-9]{3,4}$ && $MIKRUS_SSH_PORT =~ ^[1-9][0-9]{0,4}$ ]]
(( KLASOWNIA_PORT >= 1024 && KLASOWNIA_PORT <= 65535 && KLASOWNIA_PORT != MIKRUS_SSH_PORT ))

# Only committed build inputs may cross the SSH connection.
git archive HEAD global.json Directory.Build.props apps/api/Dockerfile{,.dockerignore} \
    apps/api/src/Klasownia.Api.csproj ':(glob)apps/api/src/**/*.cs' infra/mikrus/compose.yaml |
    ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no \
        -o GlobalKnownHostsFile=/dev/null -o "UserKnownHostsFile=$MIKRUS_KNOWN_HOSTS" \
        -p "$MIKRUS_SSH_PORT" -- "$MIKRUS_TARGET" \
        "export KLASOWNIA_PORT=$KLASOWNIA_PORT KLASOWNIA_BIND=$bind;" '
set -eu
umask 077
cd "$HOME/apps/klasownia"
for path in infra/mikrus/data infra/mikrus/keys; do
    test -d "$path" && test ! -L "$path" || exit 1
done
exec 9>deploy.lock
flock -n 9
stage=$(mktemp -d "$PWD/build.XXXXXXXX")
cleanup() { rm -rf -- "$stage"; }
trap cleanup EXIT
tar -xf - -C "$stage"
cd infra/mikrus
file="$stage/infra/mikrus/compose.yaml"
compose() { docker compose -p klasownia -f "$file" "$@"; }
compose build api
compose rm --stop --force api
remaining=$(docker ps -aq --filter label=com.docker.compose.project=klasownia)
test -z "$remaining"

# Verify the offline backup here before allowing startup migrations.
cp --remove-destination "$file" compose.yaml
file=compose.yaml
compose up -d --no-build api
health=$(curl --noproxy "*" -fsS --retry 10 --retry-connrefused --retry-delay 1 --max-time 5 \
    "http://127.0.0.1:$KLASOWNIA_PORT/api/health")
test "$health" = Healthy
'
