#!/usr/bin/env bash
# Run from the repo root. Keep the HTTPS build and every browser's API state out of dist.
set -euo pipefail
umask 077
lab=$(mktemp -d)
web=
api=
stop() {
  if [[ -n "$1" ]]; then
    kill "$1" 2>/dev/null || true
    wait "$1" || true
  fi
}
cleanup() {
  stop "$api"
  stop "$web"
  rm -rf -- "$lab"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

# Only our one-run certificate can satisfy the readiness checks.
ready() {
  for ((i=0; i<150; i++)); do
    kill -0 "$1" || return 1
    if curl -qfs --max-time 2 --noproxy '*' --cacert "$lab/cert.pem" "$2" -o /dev/null; then return; fi
    sleep 0.2
  done
  echo "Timed out waiting for $2" >&2
  return 1
}

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc \
  -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -keyout "$lab/key.pem" -out "$lab/cert.pem"
export KLASOWNIA_SYNC_WEB=https://localhost:58440
origin=https://localhost:58439
dotnet build apps/api/src -o "$lab/api"
VITE_SYNC_API_ORIGIN="$origin" npm run build -w apps/web -- --outDir "$lab/web" --emptyOutDir
LAB="$lab" node --input-type=module <<'JS' &
import { preview } from 'vite';
import { readFileSync } from 'node:fs';
const file = name => readFileSync(`${process.env.LAB}/${name}.pem`);
await preview({ root: 'apps/web', base: '/school/', build: {outDir: `${process.env.LAB}/web`},
  preview: { host: 'localhost', port: 58440, strictPort: true, https: {cert: file('cert'), key: file('key')} } });
JS
web=$!
ready "$web" "$KLASOWNIA_SYNC_WEB/school/"

# Restart Kestrel between engines. Each suite uses the full per-IP pairing allowance.
for browser in chromium firefox; do
  state="$lab/$browser"
  mkdir -p "$state/keys" "$state/mail"
  env -i PATH="$PATH" HOME="$state" DOTNET_ENVIRONMENT=Devenv \
    ASPNETCORE_URLS="$origin" WebOrigin="$KLASOWNIA_SYNC_WEB" \
    Kestrel__Certificates__Default__Path="$lab/cert.pem" \
    Kestrel__Certificates__Default__KeyPath="$lab/key.pem" \
    ConnectionStrings__Klasownia="Data Source=$state/test.db" \
    DataProtection__KeysPath="$state/keys" MailPickupPath="$state/mail" \
    Logging__LogLevel__Default=Error dotnet "$lab/api/Klasownia.Api.dll" &
  api=$!
  ready "$api" "$origin/api/health"
  node_modules/.bin/playwright test -c apps/web/playwright.config.ts \
    --project="$browser" --workers=1 --output="$state/results" "$@"
  stop "$api"
  api=
done
