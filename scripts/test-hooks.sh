#!/usr/bin/env bash
# Run from the repo root after npm ci. Only the disposable index is modified.
set -eu
root=$PWD
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
while IFS= read -r name; do unset "$name"; done < <(git rev-parse --local-env-vars)
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

git clone -q --no-checkout --no-hardlinks . "$tmp/repo"
git -C "$tmp/repo" worktree add -q --detach "$tmp/tree" "$(git rev-parse HEAD)"
cd "$tmp/tree"
cp ../repo/.git/config ../config
mkdir -p node_modules/.bin
ln -s "$root/node_modules/.bin/prettier" node_modules/.bin/prettier

# Compare the index and working files before and after each check.
check_commit() {
  git diff --cached --binary > ../staged
  git diff --binary > ../unstaged
  result=pass
  "$root/.githooks/pre-commit" || result=fail
  [[ $result == "$1" ]]
  git diff --cached --binary | cmp ../staged -
  git diff --binary | cmp ../unstaged -
}

file='two words.ts'
echo 'const n = 1;' > "$file"
git add "$file"
echo 'const n=1' > "$file"
check_commit pass
git add "$file"
echo 'const n = 1;' > "$file"
check_commit fail

# Only the staged ignore rules should apply.
echo "$file" >> .prettierignore
git add .prettierignore
git restore --source=HEAD --worktree .prettierignore
echo 'const ignored=1' > ignored.ts
echo 'ignored.ts' >> .gitignore
git add -f ignored.ts .gitignore
git restore --source=HEAD --worktree .gitignore
check_commit pass
printf 'trailing space \n' > sample.unknown
git add sample.unknown
check_commit fail

# Exercise the current API script even before it appears in the cloned HEAD.
cp "$root/scripts/check-api.sh" scripts/
cat > ../npm <<'STUB'
#!/bin/sh
command="${0##*/} $*"
echo "$command" >> ../calls
[ "$command" != "$FAIL" ]
STUB
chmod +x ../npm
ln -s npm ../dotnet
export PATH="$tmp:$PATH"

commands=(
  'npm run check'
  'npm run build'
  'dotnet tool restore'
  'dotnet restore'
  'dotnet build --no-restore -warnaserror'
  'dotnet format --verify-no-changes --severity warn --no-restore'
  'dotnet test --no-build'
)
FAIL="" "$root/.githooks/pre-push"
printf '%s\n' "${commands[@]}" | cmp ../calls -

# Each failure must stop the hook before it runs another command.
for command in "${commands[@]}"; do
  echo "$command" >> ../expected
  : > ../calls
  if FAIL="$command" "$root/.githooks/pre-push"; then exit 1; fi
  cmp ../expected ../calls
done
cmp ../config ../repo/.git/config
echo 'Hook tests passed.'
