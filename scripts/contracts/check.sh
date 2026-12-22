#!/bin/sh
set -eu
umask 077
lab=$(mktemp -d)
trap 'rm -rf "$lab"' EXIT
npm ci --prefix scripts/contracts --ignore-scripts
KLASOWNIA_CONTRACT_OUTPUT="$lab/api.json" dotnet test apps/api/tests \
  --filter FullyQualifiedName~ClassroomContractContainsOnlyClassroomEndpoints
scripts/contracts/node_modules/.bin/openapi-typescript "$lab/api.json" -o "$lab/contract.d.ts"
node_modules/.bin/prettier --config .prettierrc.json --write "$lab/contract.d.ts"
target=apps/web/src/sync/contract.d.ts
if [ "${1:-}" = "--update" ]; then
  cp "$lab/contract.d.ts" "$target"
else
  diff -u "$target" "$lab/contract.d.ts"
fi
