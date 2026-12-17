#!/usr/bin/env bash
# Run from the repo root. A local shell stands in for the SSH server.
set -euo pipefail
export HOME
HOME=$(mktemp -d)
trap 'rm -rf -- "$HOME"' EXIT
export TMPDIR=$HOME/tmp MIKRUS_TARGET=demo@example.invalid MIKRUS_SSH_PORT=10001
export MIKRUS_KEY=$'fake-key\nline-two' MIKRUS_KNOWN_HOSTS='fake-pin'
export CYTRUS_ROOT=/mnt/cytrus KLASOWNIA_PORT=5187 KNOWN_PROXY=172.18.0.1
export BREVO_SENDER_EMAIL=noreply@example.invalid BREVO_API_KEY='fake-brevo_123+/='
root=$HOME/apps/klasownia
release=0123456789abcdef0123456789abcdef01234567
mkdir -p "$TMPDIR" "$root/upload.neighbor" "$HOME/files/web"
echo "touch \"$HOME/sourced\"" > "$root/.env"
touch "$HOME/files"/{api.tar.gz,compose.yaml,web.py,web/index.html}
cat > "$HOME/files/deploy.py" <<'DEPLOY'
import os, subprocess, sys
from pathlib import Path
stage = Path(__file__).parent
assert Path.cwd() == stage.parent == Path.home() / 'apps/klasownia'
assert stage.stat().st_mode & 0o777 == 0o700
assert sys.argv[1:] == ['0123456789abcdef0123456789abcdef01234567', '/mnt/cytrus']
settings = stage / '.env'
assert settings.stat().st_mode & 0o777 == 0o600
assert settings.read_text().splitlines() == [
    'KLASOWNIA_PORT=5187', 'KnownProxy=172.18.0.1',
    'Brevo__SenderEmail=noreply@example.invalid', 'Brevo__ApiKey=fake-brevo_123+/=',
]
assert (Path.cwd() / '.env').read_text().startswith('touch ')
subprocess.run(['diff', '-r', '-x', '.env', Path.home() / 'files', stage], check=True)
with (Path.home() / 'deployed').open('a') as log:
    print(stage, file=log)
sys.exit(int(os.environ.get('DEPLOY_STATUS', 0)))
DEPLOY
tar -cf "$HOME/release.tar" -C "$HOME/files" .

# Check the runner's credentials and replay the joined remote command with tar on stdin.
cat > "$HOME/ssh" <<'SSH'
#!/usr/bin/env bash
set -euo pipefail
echo call >> "$HOME/connections"
[[ ! -v MIKRUS_KEY && ! -v MIKRUS_KNOWN_HOSTS && ! -v BREVO_API_KEY ]]
[[ $* != *fake-brevo* ]]
[[ $* == *'-T -F /dev/null'* && $* == *'-p 10001 -- demo@example.invalid '* ]]
for option in BatchMode=yes IdentitiesOnly=yes IdentityAgent=none StrictHostKeyChecking=yes \
    UpdateHostKeys=no GlobalKnownHostsFile=/dev/null; do
    [[ $* == *"-o $option "* ]]
done
while [[ $1 != -- ]]; do
    case $1 in
        -i) key=$2 ;;
        UserKnownHostsFile=*) pins=${1#*=} ;;
    esac
    shift
done
[[ $(stat -c %a "$key") == 600 && $(cat "$key") == $'fake-key\nline-two' ]]
[[ $(cat "$pins") == fake-pin ]]
shift 2
{ cat; if [[ ${CORRUPT:-} ]]; then echo extra; fi; } | sh -c "$*"
SSH
cat > "$HOME/tar" <<'TAR'
#!/usr/bin/env bash
echo extract >> "$HOME/extractions"
exec "$REAL_TAR" "$@"
TAR
REAL_TAR=$(command -v tar)
export REAL_TAR PATH="$HOME:$PATH"
chmod +x "$HOME/ssh" "$HOME/tar"
upload=(bash infra/mikrus/upload.sh "$HOME/release.tar")

# Invalid inputs must never reach SSH.
reject() {
    if "${upload[@]}" "$@"; then exit 1; fi
    test ! -e "$HOME/connections"
}
reject "${release^^}"
reject "$release" extra
MIKRUS_TARGET=-oProxyCommand=x reject "$release"
MIKRUS_SSH_PORT=65536 reject "$release"
CYTRUS_ROOT=relative reject "$release"
CYTRUS_ROOT=/mnt/../other reject "$release"
CYTRUS_ROOT='/mount;true' reject "$release"
KLASOWNIA_PORT=1023 reject "$release"
KLASOWNIA_PORT=65536 reject "$release"
KNOWN_PROXY='proxy name' reject "$release"
BREVO_SENDER_EMAIL=$'test@example.invalid\nEXTRA=1' reject "$release"
BREVO_API_KEY=$'fake-brevo\nEXTRA=1' reject "$release"
BREVO_API_KEY="\${HOME}" reject "$release"
BREVO_API_KEY='' reject "$release" 2>/dev/null

"${upload[@]}" "$release" > "$HOME/log" 2>&1
if grep -Eq 'fake-key|fake-pin|fake-brevo' "$HOME/log"; then exit 1; fi
test "$(wc -l < "$HOME/connections")" = 1
# Appended bytes leave a readable tar. The checksum must still prevent deployment.
if CORRUPT=1 "${upload[@]}" "$release"; then exit 1; fi
test "$(wc -l < "$HOME/deployed")" = 1
test "$(wc -l < "$HOME/extractions")" = 1
status=0
DEPLOY_STATUS=42 "${upload[@]}" "$release" || status=$?
test "$status" = 42
test "$(sort -u "$HOME/deployed" | wc -l)" = 2
mv "$root" "$HOME/other"
ln -s "$HOME/other" "$root"
if "${upload[@]}" "$release"; then exit 1; fi
test ! -e "$HOME/sourced"
test "$(ls -A "$root")" = $'.env\nupload.neighbor'
test -z "$(ls -A "$TMPDIR")"
