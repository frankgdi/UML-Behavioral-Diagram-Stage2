#!/usr/bin/env bash
# Run from repository root after npm ci, installing Playwright (Node + Python) and setting CHROME_PATH.
set -eu
: "${CHROME_PATH:?Set CHROME_PATH to your Chromium executable}"
out=$(realpath -m "${1:-h-review-logs}")
mkdir -p "$out"
: >"$out/results"
export CHROMIUM_PATH="$CHROME_PATH" AFO_BROWSER_EXECUTABLE="$CHROME_PATH" GHIP_ACTIVITY_URL=http://127.0.0.1:5193 O3_URL=http://127.0.0.1:5193
git rev-parse HEAD >"$out/base"
node -v >>"$out/base"
"$CHROME_PATH" --version >>"$out/base"
# Several suites hard-code Windows browser channels.
cat >"$out/launcher.cjs" <<'JS'
const {createRequire}=require('node:module');
const local=createRequire(process.cwd()+'/package.json');
for (const pkg of ['playwright-core','playwright']) {
  const c=local(pkg).chromium;
  if (!c.patched) {
    const launch=c.launch.bind(c);
    c.launch=(opts={})=>launch({...opts,channel:undefined,executablePath:process.env.CHROME_PATH});
    c.patched=true;
  }
}
JS
run(){
 local name=$1 code=0 start=$SECONDS
 shift
 timeout 1200 "$@" >"$out/$name" 2>&1 || code=$?
 printf '%s %d %d %s\n' "$name" "$code" "$((SECONDS-start))" "$*" | tee -a "$out/results"
}
run vitest npm test -- --maxWorkers=4
run node node --test $(git ls-files '*.test.mjs')
run build npm run build
grep -q '^build 0 ' "$out/results" || exit 1
export NODE_OPTIONS="--require=\"$out/launcher.cjs\""
pids=()
trap 'kill "${pids[@]}" 2>/dev/null || true' EXIT
for port in 5173 5193;do
 mode=preview
 if [[ "$port" == 5193 ]]; then mode=""; fi
 node_modules/.bin/vite $mode --host 127.0.0.1 --strictPort --port "$port" >"$out/server$port" 2>&1 & pids+=($!)
done
python3 -m http.server 8000 --bind 127.0.0.1 >"$out/static" 2>&1 & pids+=($!)
sleep 2
kill -0 "${pids[@]}"
run static env A1_CHROMIUM="$CHROME_PATH" python3 tests/browser/a1_static.py "$out/static-evidence"
run member2 python3 tests/browser/member2_interactions.py "$GHIP_ACTIVITY_URL"
run hierarchy python3 scripts/e2e_activity_hierarchy.py "$GHIP_ACTIVITY_URL" "$out/navigation"
run structure python3 tests/browser/member3_structure.py "$GHIP_ACTIVITY_URL"
run interactions python3 tests/afo/group-f/interaction/browser_acceptance.py --url "$O3_URL" --chromium "$CHROME_PATH" --output "$out/F"
for f in tests/browser/*.mjs tests/{integration,m,s-group}/*.browser.mjs tests/browser/{activity-phase5,activity-library-drafts,afo-a,verify-phase*-evidence,activity-flow-rates,activity-combined-join-fork,activity-parallel-branches}.cjs scripts/check-*views.cjs tests/afo/group-o/*/browser.cjs;do
 run "${f//\//_}" node "$f"
done
for f in scripts/check-{named,portable}-views.cjs;do
 sed 's/height:1060/height:1073/g;s/setDefaultTimeout(4600)/setDefaultTimeout(18000)/' "$f" >"$out/$(basename "$f")"
 run "matched-$(basename "$f")" env PLAYWRIGHT_PATH="$(node -p 'require.resolve("playwright")')" node "$out/$(basename "$f")"
done
for flag in '' --phase3 --phase3-extra --phase4 --lanes --collections --partition-demo --edge-constraint --decision-input-behavior --transformation --structural-link-actions --selection --action-parameters --actions --accept-event --data-demo;do run "semantic$flag" node tests/browser/activity-semantic-integration.cjs $flag;done
run bc-parameters node tests/browser/activity-semantic-integration.cjs --actions --bc-parameters
for flag in '' --loop --conditional;do run "structured$flag" node tests/browser/activity-structured-activity.cjs $flag;done
for flag in '' --strict --loop --bare;do run "continuation$flag" node tests/browser/activity-decision-continuation.cjs $flag;done
for arg in regeneration edit startup guards matrix references mixed upgraded decision advanced special expansion;do run "$arg" node tests/browser/activity-phase6.cjs "--$arg";done
awk '$2!=0 {print; failed=1} END{exit failed}' "$out/results"
