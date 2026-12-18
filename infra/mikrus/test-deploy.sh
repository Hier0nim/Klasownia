#!/usr/bin/env bash
# Disposable state, real SQLite and fake Docker, web publication and HTTP.
set -euo pipefail
umask 077
src=$(realpath "$(dirname "$0")")
HOME=$(mktemp -d)
export HOME PATH="$HOME/bin:$PATH"
trap 'rm -rf -- "$HOME"' EXIT
root=$HOME/apps/klasownia
stage=$root/upload
mkdir -p "$HOME/bin" "$stage/web" "$root"/{data,keys}
cp "$src"/{deploy.py,verify-restore.sh} "$stage"
cd "$root"
touch "$stage/api.tar.gz"
first=$(printf '%040d' 1)
next=$(printf '%040d' 2)
cat > "$stage/web.py" <<'WEB'
import os, sys
assert sys.argv[2:] == [os.getcwd() + '/upload/web', '/mount']
with open('log', 'a') as log:
    print(sys.argv[1], file=log)
if sys.argv[1] == 'publish':
    assert all(not os.path.exists('upload/' + name) for name in ['.env', 'image.id', 'compose.yaml'])
sys.exit(sys.argv[1] == os.environ.get('FAIL'))
WEB
cat > "$HOME/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
set -eu
case $* in
    "compose -p klasownia --project-directory $PWD --env-file $PWD/upload/.env -f "*)
        shift 9
        case $* in
            'config --format json')
                printf '{"services":{"api":{"ports":[{"published":"5187"}],"environment":{"KnownProxy":"127.0.0.1","Brevo__ApiKey":"test","Brevo__SenderEmail":"test@example.invalid"}}}}' ;;
            'ps -aq')
                if [[ -e running ]]; then echo writer; fi
                if [[ ${FAIL:-} == extra ]]; then echo other; fi ;;
            'ps -q')
                [[ ${FAIL:-} != inspect ]] || exit 1
                if [[ -e running ]]; then echo writer; fi ;;
            'start api')
                [[ -e pending ]]
                touch running
                echo restart >> log ;;
            'stop api'|'rm --stop --force api')
                [[ -e pending ]]
                echo stop >> log
                [[ ${FAIL:-} != stop ]] || exit 1
                [[ ${FAIL:-} == remaining ]] || rm -f running ;;
            'up -d --force-recreate --no-build --pull never api')
                [[ ! -e running && $(<pending) == "$RELEASE_ID" ]]
                echo start >> log
                touch running
                [[ ${FAIL:-} != start ]] ;;
            'port api 8080') echo 127.0.0.1:5187 ;;
            *) exit 2 ;;
        esac ;;
    "compose -p klasownia --env-file /dev/null -f $PWD/upload/compose.yaml run --rm --no-deps -T --volume "*)
        restore=("$PWD"/upload/restore.*)
        [[ $* == *"--volume ${restore[0]}:/restore restore" && $KLASOWNIA_PORT == 0 ]]
        echo restore >> log
        [[ -s ${restore[0]}/klasownia.db && -s ${restore[0]}/keys/key-old.xml ]]
        echo changed > "${restore[0]}/klasownia.db"
        [[ ${FAIL:-} != restore ]] ;;
    'container inspect writer')
        printf '[{"Config":{"Labels":{"com.docker.compose.service":"api"}},"State":{"Running":true},
                 "Image":"%s","Mounts":[{"Type":"bind","Destination":"/data","Source":"%s/data"},
                 {"Type":"bind","Destination":"/keys","Source":"%s/keys"}]}]' \
            "${WRITER_IMAGE:-$(<image.id)}" "${DATA_ROOT:-$PWD}" "${KEY_ROOT:-$PWD}" ;;
    'image tag sha256:'*' klasownia-api:previous') echo tag >> log ;;
    "image load -i $PWD/upload/api.tar.gz")
        echo load >> log
        [[ ${FAIL:-} != load && ! -e upload/image.id ]] || exit 1
        echo "Loaded image: klasownia-api:${TAG:-$RELEASE_ID}" ;;
    'image inspect -f {{.Id}} {{.Os}}/{{.Architecture}} klasownia-api:'"$RELEASE_ID")
        case $(uname -m) in x86_64) arch=amd64 ;; aarch64) arch=arm64 ;; esac
        printf '%s linux/%s\n' "${IMAGE:-$host_image}" "${ARCH:-$arch}" ;;
    *) exit 2 ;;
esac
DOCKER
cat > "$HOME/bin/curl" <<'CURL'
#!/usr/bin/env bash
set -eu
case $* in
    *' http://127.0.0.1:5187/api/health') echo health >> log; echo "${HEALTH:-Healthy}" ;;
    *' -o /dev/null -w %{http_code} -H Origin: https://klasownia.pl https://api.klasownia.pl/api/auth/csrf')
        echo proxy >> log
        if [[ ${FAIL:-} == metadata ]]; then rm upload/image.id; fi
        echo "${STATUS:-200}" ;;
    *) exit 2 ;;
esac
CURL
chmod +x "$HOME/bin"/*
printf -v host_image 'sha256:%064d' 42
export host_image
deploy() {
    : > log
    printf 'Brevo__ApiKey=fake-%s\n' "${1:-$next}" > "$stage/.env"
    chmod "${ENV_MODE:-600}" "$stage/.env"
    cp "$src/compose.yaml" "$stage/"
    rm -f "$stage/image.id"
    python3 -I "$stage/deploy.py" "${1:-$next}" /mount
}
reject() {
    if deploy "$@" 2> error; then echo 'Unexpected success.' >&2; exit 1; fi
    ! grep -qx publish log || exit 1
}
# A first install requires empty mounts and no other evidence of deployment.
reject not-a-sha
ENV_MODE=644 reject
[[ ! -e .env ]]
(flock -n 8; reject) 8>deploy.lock
[[ ! -s log ]]
FAIL=check reject
[[ $(<log) == check ]]
mkdir -p infra/mikrus/data
reject
rmdir infra/mikrus/data
touch keys/.hidden
reject
rm keys/.hidden
touch running
reject
rm running
deploy "$first"
[[ $(<image.id) == "$host_image" ]]
[[ $(stat -c %a .env) == 600 && $(<.env) == "Brevo__ApiKey=fake-$first" ]]
[[ $(<log) == $'check\nload\nstart\nhealth\nproxy\npublish' && ! -d backups ]]
reject
# Simulate a stopped process which left committed pages in the WAL.
python3 - <<'PY'
import os, sqlite3
conn = sqlite3.connect('data/klasownia.db')
conn.executescript('''
PRAGMA journal_mode=WAL;
CREATE TABLE EmailLookupKeys(WrappedKey BLOB);
CREATE TABLE Workspaces(WrappedKey BLOB);
PRAGMA wal_checkpoint(TRUNCATE);
INSERT INTO EmailLookupKeys VALUES (x'09F0C9F0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABCD');
INSERT INTO Workspaces VALUES (x'09F0C9F0BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBABCD');
''')
os._exit(0)
PY
reject
echo '<key id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"/>' > keys/key-old.xml
echo '<key id="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"/>' > keys/key-current.xml
before_stop() {
    reject
    [[ -e running && $(<log) == $'check\ntag\nload' ]]
}
FAIL=load before_stop
TAG=wrong before_stop
ARCH=wrong before_stop
IMAGE=unknown before_stop
FAIL=extra reject
DATA_ROOT=/other reject
KEY_ROOT=/other reject
WRITER_IMAGE=unknown reject
[[ ! -s log && -e running ]]
FAIL=stop reject
FAIL=inspect reject
[[ $(tail -2 log) == $'stop\nrestart' && -e running && ! -e pending ]]
FAIL=remaining reject
[[ -e running && $(<release) == "$first" ]]
[[ -s data/klasownia.db-wal && $(<.env) == "Brevo__ApiKey=fake-$first" ]]
deploy
[[ $(<.env) == "Brevo__ApiKey=fake-$next" && ! -e $stage/.env ]]
[[ $(<log) == $'check\ntag\nload\nstop\nrestore\nstart\nhealth\nproxy\npublish' ]]
verified=(backups/*/verified)
snapshot=${verified[0]%/*}
[[ ${#verified[@]} == 1 && -f ${verified[0]} && $(<"$snapshot/release") == "$first" ]]
[[ ! -e $snapshot/.env ]]
cmp "$snapshot/compose.yaml" compose.yaml
diff -r keys "key-backups/${snapshot##*/}"
python3 - "$snapshot/klasownia.db" <<'PY'
import sqlite3, sys
backup = sqlite3.connect(f'file:{sys.argv[1]}?immutable=1', uri=True)
assert backup.execute('SELECT WrappedKey FROM EmailLookupKeys').fetchone()[0].endswith(b'\xab\xcd')
PY
[[ $(<release) == "$next" && ! -e pending ]]
# Reset only the disposable fixture after proving that a retry is blocked.
failed_activation() {
    if deploy "$first" 2> error; then exit 1; fi
    [[ $(<pending) == "$first" && $(<release) == "$next" ]]
    if [[ $1 == stopped ]]; then
        [[ ! -e running && $(tail -1 log) == stop && $(<.env) == "Brevo__ApiKey=fake-$next" ]]
    else
        [[ -e running && $(<.env) == "Brevo__ApiKey=fake-$first" ]]
        if [[ $FAIL == publish ]]; then
            [[ $(tail -1 log) == publish && $(<image.id) == "$IMAGE" ]]
            cmp "$src/compose.yaml" compose.yaml
        else
            [[ $(tail -1 log) == proxy ]]
        fi
    fi
    reject
    [[ ! -s log ]]
    if [[ ${FAIL:-} == publish ]]; then
        # After verifying the healthy API's metadata, record it as installed.
        mv pending release
    else
        rm pending
        touch running
    fi
}
FAIL=start failed_activation stopped
HEALTH=Unhealthy failed_activation stopped
STATUS=302 failed_activation stopped
FAIL=metadata failed_activation running
IMAGE=$(printf 'sha256:%064d' 43) FAIL=publish failed_activation running
deploy "$first"
[[ $(<release) == "$first" && $(<image.id) == "$host_image" && ! -e pending ]]
FAIL=restore reject
[[ $(tail -2 log) == $'restore\nrestart' && -e running && $(<.env) == "Brevo__ApiKey=fake-$first" ]]
mv keys/key-old.xml "$HOME"
reject
[[ $(tail -2 log) == $'restore\nrestart' && -e running ]]
mv "$HOME/key-old.xml" keys/
ln -s .env keys/bad
reject
[[ $(tail -2 log) == $'stop\nrestart' && -e running ]]
rm keys/bad
printf broken > data/klasownia.db
reject
[[ $(tail -2 log) == $'stop\nrestart' && -e running ]]
