#!/usr/bin/env bash
# Send the checked release tar and its Git SHA to the shared Mikrus host.
set +x
set -euo pipefail
export LC_ALL=C
: "${MIKRUS_TARGET:?}" "${MIKRUS_SSH_PORT:?}" "${MIKRUS_KEY:?}" "${MIKRUS_KNOWN_HOSTS:?}"
: "${CYTRUS_ROOT:?}"
: "${KLASOWNIA_PORT:?}" "${KNOWN_PROXY:?}" "${BREVO_SENDER_EMAIL:?}" "${BREVO_API_KEY:?}"
export -n MIKRUS_KEY MIKRUS_KNOWN_HOSTS BREVO_API_KEY BREVO_SENDER_EMAIL KLASOWNIA_PORT KNOWN_PROXY
[[ $# == 2 && -f $1 && $2 =~ ^[0-9a-f]{40}$ ]]
[[ $MIKRUS_TARGET =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]
[[ $MIKRUS_SSH_PORT =~ ^[1-9][0-9]{0,4}$ && $MIKRUS_SSH_PORT -le 65535 ]]
# SSH joins command arguments into shell text. Allow only literal path components.
[[ $CYTRUS_ROOT =~ ^(/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)+$ ]]

# Only literal, single-line Compose values may precede the tar on SSH stdin.
[[ $KLASOWNIA_PORT =~ ^[1-9][0-9]{3,4}$ && $KLASOWNIA_PORT -ge 1024 && $KLASOWNIA_PORT -le 65535 ]]
[[ $KNOWN_PROXY =~ ^[0-9a-fA-F:.]+$ ]]
[[ $BREVO_SENDER_EMAIL =~ ^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+$ ]]
[[ $BREVO_API_KEY =~ ^[a-zA-Z0-9_./+=-]+$ ]]

digest=$(sha256sum < "$1")
umask 077
private=$(mktemp -d)
trap 'rm -rf -- "$private"' EXIT
printf '%s\n' "$MIKRUS_KEY" > "$private/key"
printf '%s\n' "$MIKRUS_KNOWN_HOSTS" > "$private/known_hosts"
unset MIKRUS_KEY MIKRUS_KNOWN_HOSTS

{
    printf '%s\n' "$KLASOWNIA_PORT" "$KNOWN_PROXY" "$BREVO_SENDER_EMAIL" "$BREVO_API_KEY"
    cat "$1"
} | ssh -T -F /dev/null -o BatchMode=yes -o IdentitiesOnly=yes -o IdentityAgent=none \
    -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o GlobalKnownHostsFile=/dev/null \
    -o "UserKnownHostsFile=$private/known_hosts" -i "$private/key" \
    -p "$MIKRUS_SSH_PORT" -- "$MIKRUS_TARGET" \
    "set -- ${digest%% *} $2 $CYTRUS_ROOT;" '
set +x
set -eu
umask 077
cd -P "$HOME/apps/klasownia"
test "$PWD" = "$HOME/apps/klasownia"
stage=$(mktemp -d "$PWD/upload.XXXXXXXX")
cleanup() { rm -rf -- "$stage"; }
trap cleanup EXIT
for name in KLASOWNIA_PORT KnownProxy Brevo__SenderEmail Brevo__ApiKey; do
    IFS= read -r line
    printf "%s=%s\n" "$name" "$line"
done > "$stage/.env"
unset line
cat > "$stage/release.tar"
printf "%s  %s\n" "$1" "$stage/release.tar" | sha256sum --check --status
tar --no-overwrite-dir -xf "$stage/release.tar" -C "$stage"
rm -- "$stage/release.tar"
python3 -I "$stage/deploy.py" "$2" "$3"
'
