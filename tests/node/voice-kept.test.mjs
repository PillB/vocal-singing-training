// What the home keeps of the voice finder before the runtime (js/voice-kept.js, window.VTVoiceKept and
// window.VT_VOICE_SETS), written by qa/build-voice-kept.mjs from js/voice-type.js, whose whole comes with the runtime.
// Wrong behaviours rejected:
//   - the kept file drifting from js/voice-type.js (an edit in one only, or by hand);
//   - a piece that reads otherwise than js/voice-type.js's: a note named, or a kept result read back, differently
//     on the home than in the finder, which would show one voice type in the hero and another in the dialog;
//   - the plans missing from the first load: a running voice plan's banner says "Rutina por objetivo" until the
//     runtime has come (seen on this branch before the plans were kept);
//   - a piece js/voice-type.js no longer declares, copied from nowhere: the build must fail, not write a stub;
//   - js/voice-type.js run in the first load after all, or the kept file missing from it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { EXPORTS, OUT, PIECES, SOURCE, keptFile, selfCheck } from "../../qa/build-voice-kept.mjs";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const run = (src) => {
  const win = {};
  vm.runInNewContext(src, { window: win, globalThis: win });
  return win;
};
const here = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const BUNDLES = JSON.parse(read("qa/bundles.json"));
const membersOf = (name) => BUNDLES.bundles.find((b) => b.name === name).members;

test("the kept file is what js/voice-type.js writes, so an edit in one only is seen", () => {
  assert.equal(read(OUT), keptFile(read(SOURCE)), "run npm run assets:bump");
  const edited = read(SOURCE).replace('const SOLFEGE = ["Do"', 'const SOLFEGE = ["Ut"');
  assert.notEqual(edited, read(SOURCE), "control: the edit lands");
  assert.notEqual(keptFile(edited), read(OUT), "control: a note name edited in the source alone is a drift");
});

/** Kept results to read back: well formed, damaged, foreign, and edges of every rule sanitize has. */
function rawResults() {
  const statuses = ["labelled", "manual", "developing", "unclear", "insufficient", "nonsense", undefined];
  const bands = [{ low: 45, high: 64 }, { low: 10, high: 200 }, { low: "x", high: 60 }, {}, null, { low: 60, high: 45 }];
  const candidates = [["baritone"], ["tenor", "baritone", "bass", "mezzo"], ["nonsense"], [], "tenor", undefined];
  const out = [null, undefined, 0, "labelled", [], { status: "labelled" }];
  let i = 0;
  for (const status of statuses) {
    for (const band of bands) {
      for (const c of candidates) {
        i += 1;
        out.push({
          status,
          band,
          candidates: c,
          confidence: ["low", "medium", "self", "high"][i % 4],
          center: i % 3 ? 40 + (i % 40) : undefined,
          sung: i % 2 === 0,
          shift: i % 5 ? { consistent: i % 2 === 0, estimate: 50 + (i % 20) } : undefined,
          shiftAt: i % 7 ? 55 + (i % 9) : "x",
          noisy: i % 3 === 0,
          at: i % 4 ? 1700000000000 + i : "x"
        });
      }
    }
  }
  return out;
}

test("every piece reads as the finder's own: the same names, notes, kept results and plans", () => {
  const full = run(read(SOURCE));
  const kept = run(read(OUT));
  const V = full.VTVoiceType;
  const K = kept.VTVoiceKept;
  assert.deepEqual(Object.keys(K).sort(), [...EXPORTS].sort());
  assert.deepEqual(here(K.ORDER), here(V.ORDER));
  assert.deepEqual(here(K.NAMES), here(V.NAMES));
  for (let m = 0; m <= 127; m += 1) for (const lang of ["es", "en", undefined]) assert.equal(K.noteName(m, lang), V.noteName(m, lang), `${m} ${lang}`);
  for (const m of [45.4, 45.6, NaN, -1, 200]) assert.equal(K.noteName(m, "es"), V.noteName(m, "es"), `${m}`);
  const raws = rawResults();
  const finder = raws.map((r) => here(V.sanitize(r)));
  assert.ok(finder.filter(Boolean).length > 20 && finder.filter((r) => r === null).length > 20, "control: the results include ones kept and ones refused");
  raws.forEach((r, i) => assert.deepEqual(here(K.sanitize(r)), finder[i], `result ${i}`));
  assert.deepEqual(here(kept.VT_VOICE_SETS), here(full.VT_VOICE_SETS), "the plans, as js/session-sets.js resolve reads them");
  assert.ok(kept.VT_VOICE_SETS.length >= 5, "control: the plans are there");
});

test("a piece js/voice-type.js no longer declares fails the build, as does a kept file without the plans", () => {
  const src = read(SOURCE);
  const renamed = src.replace("\n  const LETTERS = ", "\n  const NOTE_LETTERS = ");
  assert.notEqual(renamed, src, "control: the plant lands");
  assert.throws(() => keptFile(renamed), /expected one declaration of LETTERS/);
  assert.ok(PIECES.includes("VOICE_SETS"), "the plans are copied");
  const noPlans = keptFile(src).replace("  global.VT_VOICE_SETS = VOICE_SETS;\n", "");
  assert.notEqual(noPlans, keptFile(src), "control: the plant lands");
  assert.throws(() => selfCheck(noPlans), /no VT_VOICE_SETS/);
  assert.doesNotThrow(() => selfCheck(keptFile(src)));
});

test("the first load runs the kept file, not the finder's measurement, and the runtime runs the whole of it", () => {
  const core = membersOf("core");
  assert.ok(core.includes(OUT) && !core.includes(SOURCE));
  assert.ok(membersOf("practice").includes(SOURCE));
  const mark = (f) => `/*! vt:member ${f} */`;
  const bundle = read("js/bundles/core.js");
  assert.ok(!bundle.includes(mark(SOURCE)) && bundle.includes(mark(OUT)), "the first load's bundle as built");
  assert.ok(read("js/bundles/practice.js").includes(mark(SOURCE)), "control: the runtime's has the measurement");
});
