// The Spanish catalog lines for the first load (js/exercises-catalog-es.js), written by qa/build-exercise-catalog.mjs
// from js/exercises-locale-es.js, whose whole comes with the exercise runtime. Wrong behaviours rejected:
//   - a catalog file that drifts from the locale file (an edit made in one only), or that is edited by hand;
//   - an exercise whose Spanish line is missing from the first load, so a Spanish catalog shows its English line until
//     the runtime has come;
//   - the steps, tips, mistakes or research carried in the first load after all, which is what the split is for.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { FIELDS, OUT, SOURCE, catalogLines, catalogText } from "../../qa/build-exercise-catalog.mjs";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const run = (src, win = {}) => (vm.runInNewContext(src, { window: win }), win);

test("the catalog file is what the locale file writes, so an edit in one only is seen", () => {
  assert.equal(read(OUT), catalogText(read(SOURCE)), "run npm run assets:bump");
  const edited = read(SOURCE).replace("Cuenta del 1 al 10", "Cuenta del 1 al 12");
  assert.notEqual(edited, read(SOURCE), "control: the edit lands");
  assert.notEqual(catalogText(edited), read(OUT), "control: an edit to the locale file alone is a drift");
});

test("every exercise's Spanish catalog line is in the first load, and nothing the catalog does not draw", () => {
  const full = run(read(SOURCE)).VT_EXERCISE_LOCALE_ES;
  const first = run(read(OUT)).VT_EXERCISE_LOCALE_ES;
  assert.deepEqual(FIELDS, ["summary", "original"], "what js/app.js summarySource reads");
  assert.deepEqual(Object.keys(first), Object.keys(full), "every exercise, in order");
  for (const [id, copy] of Object.entries(full)) {
    for (const f of FIELDS) assert.equal(first[id][f], copy[f], `${id}.${f}`);
    assert.deepEqual(Object.keys(first[id]).filter((k) => !FIELDS.includes(k)), [], `${id} carries only the catalog's fields`);
  }
  assert.ok(Object.values(full).every((c) => Array.isArray(c.steps) && c.steps.length), "control: the locale file has the steps the first load leaves out");
  const lines = catalogLines(read(SOURCE));
  assert.ok(Object.values(lines).every((c) => c.original), "every exercise has its teacher's line, the catalog's fallback");
});

test("the runtime's whole file takes the first load's place, and a page that ran the whole file first keeps it", () => {
  const win = run(read(OUT));
  assert.equal(win.VT_EXERCISE_LOCALE_ES["v2-volume"].steps, undefined);
  run(read(SOURCE), win);
  assert.ok(win.VT_EXERCISE_LOCALE_ES["v2-volume"].steps.length > 0, "the runtime's copy has the steps");
  const whole = run(read(SOURCE));
  run(read(OUT), whole);
  assert.ok(whole.VT_EXERCISE_LOCALE_ES["v2-volume"].steps.length > 0, "the catalog lines do not replace a whole copy");
});
