#!/usr/bin/env bash
# No real mounts or network. Fake curl reads only the disposable public tree.
set -euo pipefail
umask 077
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
script=$(dirname "$0")/web.py
build=$work/private/web
export storage=$work/cytrus
live=$storage/klasownia
mkdir -p "$work/bin" "$storage/other" "$build/assets"
echo untouched > "$storage/other/index.html"
cat > "$work/bin/mountpoint" <<'SH'
#!/usr/bin/env bash
[[ $* == "-q -- $storage" && ! ${UNMOUNTED:-} ]]
SH
cat > "$work/bin/curl" <<'SH'
#!/usr/bin/env bash
set -eu
[[ $* == *'--max-time 15 '* ]]
case ${!#} in
    https://klasownia.pl/) file=index.html ;;
    https://klasownia.pl/shell.js) file=shell.js ;;
    *) exit 2 ;;
esac
case ${FAULT:-} in
    timeout) exit 28 ;;
    "$file") echo stale ;;
    *) cat "$storage/klasownia/$file" ;;
esac
if [[ ${FAULT:-} == redirect ]]; then printf 302; else printf 200; fi
SH
chmod +x "$work/bin/"*
for tool in bash python3 cat; do ln -s "$(command -v "$tool")" "$work/bin/$tool"; done

# Generate the same manifest format as Vite, using small synthetic releases.
release() {
    rm -rf "$build/assets"
    mkdir "$build/assets"
    echo "$1" > "$build/index.html"
    echo "asset-$1" > "$build/assets/app-$1.js"
    echo icon > "$build/favicon.svg"
    python3 - "$build" "$1" <<'PY'
import base64, hashlib, json, pathlib, sys
root = pathlib.Path(sys.argv[1])
files = {}
for name in ['index.html', 'favicon.svg', f'assets/app-{sys.argv[2]}.js']:
    digest = hashlib.sha256((root / name).read_bytes()).digest()
    files['./' if name == 'index.html' else name] = 'sha256-' + base64.b64encode(digest).decode()
(root / 'shell.js').write_text('const manifest = ' + json.dumps(files) + ';\n')
PY
}

# A missing or non-executable fake must not fall through to a real curl.
web() { PATH="$work/bin" python3 -I "$script" "$1" "$build" "${2-$storage}"; }
reject() {
    if web "$@" 2> "$work/error"; then
        echo "Unexpected success: $*" >&2
        exit 1
    fi
}

release one
web check
test ! -e "$live"
UNMOUNTED=1 reject check
UNMOUNTED=1 reject publish
reject check /
reject check "$storage/../other"
ln -s "$storage" "$work/alias"
reject check "$work/alias"
ln -s "$storage/other" "$live"
reject publish
unlink "$live"
ln -s "$storage/other" "$build/link"
reject check
unlink "$build/link"
FAULT=timeout reject publish
test ! -e "$live"
web publish
diff -r "$build" "$live"
test "$(stat -c %a "$live")" = 755
test "$(stat -c %a "$live/index.html")" = 644
cp -r "$live" "$work/original"

release two
echo mismatch > "$build/index.html"
reject check
reject publish
release two
ln -s "$storage/other" "$live/assets/link"
reject publish
unlink "$live/assets/link"
ln -s "$work/missing" "$storage/.klasownia-pending"
reject check
unlink "$storage/.klasownia-pending"
echo conflict > "$build/assets/app-one.js"
reject publish
rm "$build/assets/app-one.js"
for fault in timeout redirect index.html shell.js; do
    FAULT=$fault reject publish
    diff -r "$work/original" "$live"
done
web check
web publish
diff -r "$work/original" "$storage/.klasownia-previous"
web publish
cmp "$build/index.html" "$live/index.html"
cmp "$build/shell.js" "$live/shell.js"
cmp "$build/assets/app-two.js" "$live/assets/app-two.js"
cmp "$work/original/assets/app-one.js" "$live/assets/app-one.js"
cp -r "$live" "$work/second"

release three
web check
web publish
cmp "$build/index.html" "$live/index.html"
cmp "$build/shell.js" "$live/shell.js"
cmp "$build/assets/app-three.js" "$live/assets/app-three.js"
cmp "$work/second/assets/app-two.js" "$live/assets/app-two.js"
test ! -e "$live/assets/app-one.js"
diff -r "$work/second" "$storage/.klasownia-previous"
test "$(cat "$storage/other/index.html")" = untouched
test ! -e "$storage/.klasownia-pending"
test ! -e "$storage/.klasownia-staging"
