#!/usr/bin/env bash
# Run from the repo root after npm ci. Only the disposable index is modified.
set -eu
root=$PWD
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
unset $(git rev-parse --local-env-vars)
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

# Stub npm to check command order and stop on failure without building the app.
cat > ../npm <<'STUB'
#!/bin/sh
echo "$*" >> ../calls
[ "$2" != "$FAIL" ]
STUB
chmod +x ../npm
export PATH="$tmp:$PATH"
FAIL= "$root/.githooks/pre-push"
printf 'run check\nrun build\n' | cmp ../calls -
: > ../calls
if FAIL=check "$root/.githooks/pre-push"; then exit 1; fi
printf 'run check\n' | cmp ../calls -
cmp ../config ../repo/.git/config
echo 'Hook tests passed.'
