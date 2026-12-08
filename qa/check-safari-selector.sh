#!/usr/bin/env bash
# Run Playwright directly from the CI shell, as the successful layout suite does.
set -euo pipefail
record_dir="test-results/safari-selector-mutation"
mkdir -p "$record_dir"
selector_original=$(mktemp)
cp css/site-version.css "$selector_original"
trap 'cp "$selector_original" css/site-version.css; rm -f "$selector_original"' EXIT
run_case() {
  npx playwright test tests/site-version-devices.spec.js --project=webkit-layout --workers=1 --reporter=json -g 'iPhone 12-16'
}
# A clean baseline must pass; a server or browser failure cannot kill a mutant.
# Playwright clears test-results at startup, so keep reports outside that tree.
baseline_report=$(mktemp)
mutant_report=$(mktemp)
finish() {
  cp "$selector_original" css/site-version.css
  mkdir -p "$record_dir"
  cp "$baseline_report" "$record_dir/baseline.json"
  cp "$mutant_report" "$record_dir/mutant.json"
  rm -f "$selector_original" "$baseline_report" "$mutant_report"
  # The page runs css/bundles/app.css, built from css/site-version.css: build it back from the restored source.
  node qa/build-bundles.mjs > /dev/null || { echo 'the bundles did not build back after SL1' >&2; exit 1; }
}
trap finish EXIT
run_case > "$baseline_report"
# Planted as qa/mutate.mjs plants a browser mutant: the edit, then the stylesheet bundle the page runs rebuilt from it.
node --input-type=module <<'JS'
import {MUTANTS,plantMutant} from './qa/mutate.mjs';
if(!plantMutant(MUTANTS['safari-layout'][0]))throw Error('SL1 lost its unique CSS anchor');
JS
if run_case > "$mutant_report"; then
  echo 'SURVIVED: the original native selector rule was not detected'
  exit 1
fi
node --input-type=module - "$mutant_report" <<'JS'
import {readFileSync} from 'node:fs';
import {selectorSizeFailure} from './qa/safari-selector-result.mjs';
const report=JSON.parse(readFileSync(process.argv[2],'utf8'));
if(!selectorSizeFailure(report))throw Error('SL1 failed for something other than the measured selector tap size; inspect mutant.json');
console.log('KILLED: SL1 original native selector is below the touch target in both designs');
JS
