#!/usr/bin/env bash
# Smoke test of a release binary on the current platform (ARCH-11): start, query, stop.
# Usage: scripts/smoke.sh <binary>
set -euo pipefail
bin="$1"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

git init -q --bare -b main "$work/remote.git"
git clone -q "$work/remote.git" "$work/docs" 2>/dev/null
(
  cd "$work/docs"
  printf '= Smoke\n\nHello.\n' > index.adoc
  git add index.adoc
  git -c user.name=ci -c user.email=ci@example.invalid commit -qm init
  git push -q -u origin HEAD:main
)

"$bin" --version
"$bin" serve --project "$work/docs" --port 0 --doc index.adoc >"$work/out.txt" 2>"$work/err.txt" &
pid=$!
for _ in $(seq 1 150); do
  grep -q 'Editor:' "$work/out.txt" && break
  sleep 0.2
done
url="$(grep -o 'http://[^ ]*' "$work/out.txt")" || { cat "$work/err.txt"; exit 1; }
base="${url%%/#*}"
token="${url#*token=}"
token="${token%%&*}"

status="$(curl -sf -H "Authorization: Bearer $token" "$base/api/v1/status")"
echo "status: $status"
grep -q '"name":"docs"' <<<"$status"
test "$(curl -s -o /dev/null -w '%{http_code}' "$base/api/v1/status")" = 401
test "$(curl -s -o /dev/null -w '%{http_code}' "$base/")" = 200
test "$(curl -s -o /dev/null -w '%{http_code}' "$base/app.js")" = 200

kill "$pid"
wait "$pid" || true
echo "smoke test passed"
