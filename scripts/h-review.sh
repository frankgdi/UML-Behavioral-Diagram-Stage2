#!/usr/bin/env bash
# Run from repo root after npm ci and npm install --no-save --package-lock=false playwright@1.66.1 and pip install playwright.
set -eu
: "${CHROME_PATH:?Set CHROME_PATH to a Chromium executable usable by CDP and Playwright}"
out=$(realpath -m "${1:-review-logs}")
mkdir -p "$out"
export PLAYWRIGHT_PATH=playwright-core AFO_BROWSER_EXECUTABLE="$CHROME_PATH" AFO_BROWSER_ARTIFACT_PREFIX="$out/afo" GHIP_ACTIVITY_URL=http://127.0.0.1:5173
: >"$out/results"
run() {
 local name=$1 code=0
 shift
 timeout 600 "$@" >"$out/$name" 2>&1 || code=$?
 printf '%s %s\n' "$name" "$code" >>"$out/results"
}
job() {
 run "$@" &
 if [ "$(jobs -rp | wc -l)" -ge 5 ]; then wait -n; fi
}
git rev-parse HEAD >"$out/base"
node -v >>"$out/base"
"$CHROME_PATH" --version >>"$out/base"
run typecheck npm run typecheck & typepid=$!
run vitest npm test -- --maxWorkers=4 & vitpid=$!
run node node --test $(git ls-files '*.test.mjs')
run probes node_modules/.bin/vitest run tests/integration/revisedPaGeneration.test.ts --reporter=verbose
wait "$typepid" "$vitpid"
run build npm run build
grep -qx 'build 0' "$out/results" || exit 1
node_modules/.bin/vite preview --host 127.0.0.1 --strictPort --port 5173 >"$out/server" 2>&1 & web=$!
python3 -m http.server 8000 --bind 127.0.0.1 >"$out/static" 2>&1 & static=$!
trap 'kill "$web" "$static" 2>/dev/null || true' EXIT
sleep 1
kill -0 "$web" "$static"
job semantic node tests/browser/activity-semantic-integration.cjs
job hierarchy python3 scripts/e2e_activity_hierarchy.py "$GHIP_ACTIVITY_URL" "$out/navigation"
CHROMIUM_PATH="$CHROME_PATH" job structure-sync python3 tests/browser/member3_structure.py "$GHIP_ACTIVITY_URL"
for f in tests/browser/*.mjs tests/{integration,m,s-group}/*.browser.mjs tests/browser/{activity-phase5,afo-a}.cjs scripts/check-*views.cjs;do job "$(basename "$f")" node "$f";done
for flag in --phase3 --phase3-extra --phase4 --lanes --collections --partition-demo --edge-constraint --decision-input-behavior --transformation --structural-link-actions --selection --action-parameters --actions --accept-event --data-demo;do job "semantic$flag" node tests/browser/activity-semantic-integration.cjs $flag;done
for flag in '' --loop --conditional;do job "structured$flag" node tests/browser/activity-structured-activity.cjs $flag;done
while [ "$(jobs -rp|wc -l)" -gt 2 ];do wait -n;done
cat "$out/results"
! grep -v ' 0$' "$out/results"
