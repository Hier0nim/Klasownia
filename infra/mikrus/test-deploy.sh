#!/usr/bin/env bash
# Run from the repo root. All transport and service commands are local fakes.
set -euo pipefail
export HOME
HOME=$(mktemp -d)
trap 'rm -rf -- "$HOME"' EXIT
root=$HOME/apps/klasownia
mkdir -p "$root"/infra/mikrus/{data,keys}
export MIKRUS_TARGET=demo@example.invalid MIKRUS_SSH_PORT=10001 KLASOWNIA_PORT=20001
export MIKRUS_KNOWN_HOSTS="$HOME/known_hosts"

ssh() {
    echo "$*" > "$HOME/ssh"
    tee "$HOME/upload.tar" | bash -eu -c "${*: -2}"
}
docker() {
    echo "$*" >> "$HOME/docker"
    case $* in
        'compose -p klasownia -f '*' rm --stop --force api') return "${STOP_STATUS:-0}" ;;
        'compose -p klasownia -f '*) ;;
        'ps -aq --filter label=com.docker.compose.project=klasownia') echo "${REMAINING:-}" ;;
        *) return 1 ;;
    esac
}
curl() {
    [[ ${!#} == http://127.0.0.1:20001/api/health ]] || return 1
    echo "${HEALTH:-Healthy}"
}
export -f ssh docker curl

# The shipped script must refuse even valid inputs before opening a connection.
script=infra/mikrus/deploy.sh
if bash "$script" 2> "$HOME/error"; then exit 1; fi
grep -q 'Deployment disabled' "$HOME/error"
test ! -e "$HOME/ssh"

# Exercise the dormant transport in a disposable copy only.
sed '/^require_backup_support || exit 1$/d' "$script" > "$HOME/test.sh"
if flock "$root/deploy.lock" bash "$HOME/test.sh"; then exit 1; fi
test ! -e "$HOME/docker"
if STOP_STATUS=1 bash "$HOME/test.sh"; then exit 1; fi
if REMAINING=writer bash "$HOME/test.sh"; then exit 1; fi
grep -q ' rm --stop --force api$' "$HOME/docker"
if grep -q ' up ' "$HOME/docker"; then exit 1; fi
if HEALTH=Unhealthy bash "$HOME/test.sh"; then exit 1; fi
bash "$HOME/test.sh"
grep -q ' up -d --no-build api$' "$HOME/docker"
test -f "$root/infra/mikrus/compose.yaml"
grep -q 'StrictHostKeyChecking=yes' "$HOME/ssh"
grep -Fq "UserKnownHostsFile=$MIKRUS_KNOWN_HOSTS" "$HOME/ssh"
grep -q 'GlobalKnownHostsFile=/dev/null' "$HOME/ssh"
tar -tf "$HOME/upload.tar" | grep -v '/$' > "$HOME/files"
grep -qx 'apps/api/src/Program.cs' "$HOME/files"
git ls-files global.json Directory.Build.props apps/api/Dockerfile apps/api/Dockerfile.dockerignore \
    apps/api/src/Klasownia.Api.csproj 'apps/api/src/*.cs' infra/mikrus/compose.yaml |
    diff -u - "$HOME/files"
