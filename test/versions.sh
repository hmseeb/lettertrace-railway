#!/usr/bin/env bash
# Every place that names a version agrees on the one being shipped. A bump that
# updates the Dockerfile but not the CI tag (or the template) ships an image
# nobody deploys, or a template pointing at a tag that was never built.
#
# Usage:  ./test/versions.sh
set -uo pipefail
cd "$(dirname "$0")/.."

REF=50bc934e510ca08b25ceb738709b391027bc85fb
TAG=0.1.0-r6
GOTRUE=v2.199.0
POSTGREST=v16.6

pass=0; fail=0
check() { if grep -qF -- "$2" "$1"; then echo "  PASS  $1 has $2"; pass=$((pass+1)); else echo "  FAIL  $1 lacks $2"; fail=$((fail+1)); fi; }

check image/Dockerfile "ARG LETTERTRACE_REF=$REF"
check image/Dockerfile "ARG GOTRUE_VERSION=$GOTRUE"
check image/Dockerfile "ARG POSTGREST_VERSION=$POSTGREST"
check .github/workflows/build.yml "lettertrace-railway:$TAG"
check template.json "\"commit\": \"$REF\""
check template.json "lettertrace-railway:$TAG"
check build_source.py "lettertrace-railway:$TAG"
check image/Dockerfile "node /tmp/strip-tracking.mjs"
check .github/workflows/build.yml "bash test/versions.sh"
check .github/workflows/build.yml "bash test/contract.sh lettertrace-railway:test"

stale=$(grep -rn "0\.1\.0-r5\|abeb926" image .github template.json build_source.py README.md TEMPLATE_OVERVIEW.md 2>/dev/null)
if [ -z "$stale" ]; then echo "  PASS  no stale version left"; pass=$((pass+1))
else echo "  FAIL  stale version left:"; echo "$stale" | sed 's/^/        /'; fail=$((fail+1)); fi

echo "== $pass passed, $fail failed =="
[ "$fail" -eq 0 ]
