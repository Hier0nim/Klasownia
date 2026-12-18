#!/usr/bin/env bash
# Package the checked web build and the exact image that survived recreation.
set -euo pipefail

export RELEASE_ID=${1:?Expected a Git commit SHA}
[[ $RELEASE_ID =~ ^[0-9a-f]{40}$ ]]
test -s apps/web/dist/index.html
test -s apps/web/dist/shell.js
image="klasownia-api:$RELEASE_ID"
docker build -f apps/api/Dockerfile -t "$image" .

work=$(mktemp -d)
files=(compose.yaml deploy.py verify-restore.sh web.py)
cp "${files[@]/#/infra/mikrus/}" "$work/"
mkdir -m 700 "$work/data" "$work/keys"
touch "$work/.env"
export KLASOWNIA_PORT=0 KLASOWNIA_UID=$EUID
KLASOWNIA_GID=$(id -g)
export KLASOWNIA_GID
unset KnownProxy Brevo__ApiKey Brevo__SenderEmail
compose() {
    docker compose -p "klasownia-test-$$" -f "$work/compose.yaml" "$@"
}
cleanup() {
    compose down || return 1
    rm -rf -- "$work"
}
trap cleanup EXIT

start() {
    compose up -d --force-recreate --no-build --pull never api
    local address
    address=$(compose port api 8080)
    [[ $address =~ ^127\.0\.0\.1:[0-9]+$ ]]
    curl -qfsS --noproxy '*' --max-time 5 --retry 15 --retry-delay 1 --retry-max-time 40 --retry-all-errors \
        "http://$address/api/health" | grep -qx Healthy
}

start
test -s "$work/data/klasownia.db"
# Startup decrypts the persisted email lookup key using the mounted key ring.
identity=$(stat -c '%d:%i' "$work/data/klasownia.db" "$work"/keys/key-*.xml)
start
test "$identity" = "$(stat -c '%d:%i' "$work/data/klasownia.db" "$work"/keys/key-*.xml)"

compose stop api
verify() {
    bash "$work/verify-restore.sh" "klasownia-test-$$" "$work/data/klasownia.db" "$1"
}
verify "$work/keys"
mkdir "$work/empty"
if verify "$work/empty" > /dev/null 2>&1; then
    echo 'Restore unexpectedly accepted a missing key ring.' >&2
    exit 1
fi
docker image save "$image" | gzip -1 > "$work/api.tar.gz"
cp -R apps/web/dist "$work/web"
tar -C "$work" -cf release.tar api.tar.gz "${files[@]}" web
