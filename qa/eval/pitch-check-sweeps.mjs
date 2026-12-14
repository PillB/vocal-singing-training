/**
 * The pitch check's measurement on the singing a learner brings, as the tables
 * of docs/74 section 3 give it: wide vibrato and long scoops, sung by the
 * synthetic voices of tests/helpers/pitch-check-sim.js and read by the app's
 * own detector. Prints Markdown; writes nothing.
 *
 *   node qa/eval/pitch-check-sweeps.mjs
 *
 * Vibrato: 6 patterns x apart/legato x 8 seeds (the seed sets the vibrato's
 * phase), 0.6 s notes, a woman at 62; single notes 5, 45 and -100 c off at
 * the same 8 seeds. Scoops: 6 patterns x apart/legato x 2 seeds, 0.6 s notes,
 * a man at 50 and a woman at 62. A note is off when it is unmeasured or over
 * 25 c from what was sung.
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = new URL("../../", import.meta.url).pathname;
const PC = require("../../js/pitch-check.js");
const { makeSinger } = require("../../tests/helpers/pitch-check-sim.js");

const man = makeSinger({ root: ROOT, voice: "male" });
const woman = makeSinger({ root: ROOT, voice: "female" });
const OFFS = [30, -45, 60, -20];

/** Each pattern note's error (c), or null when it was not measured. */
function patternErrors(who, base, opts, seeds) {
  const out = [];
  for (const p of PC.PATTERNS) {
    const targets = p.map((d) => base + d);
    for (const gapSec of [0.08, 0]) {
      for (const seed of seeds) {
        const r = PC.scoreTrial({ kind: "pattern", targets }, who.answer(targets, OFFS, { ...opts, seed, gapSec, noteSec: 0.6 }));
        r.notes.forEach((n, i) => out.push(n.status === "ok" ? Math.abs(n.cents - OFFS[i]) : null));
      }
    }
  }
  return out;
}

function summary(errs) {
  const got = errs.filter((e) => e !== null);
  const off = errs.filter((e) => e === null || e > 25).length;
  const worst = got.length ? Math.max(...got) : NaN;
  const mean = got.reduce((t, e) => t + e, 0) / (got.length || 1);
  return { n: errs.length, measured: got.length, off, worst, mean };
}

const c = (x) => `${x.toFixed(1)} c`;
const SEEDS8 = [1, 2, 3, 4, 5, 6, 7, 8];

console.log("Vibrato (woman at 62)\n");
console.log("| Vibrato | Pattern notes measured | Off by over 25 c | Worst / mean | Single notes, worst |");
console.log("|---|---|---|---|---|");
for (const [vibCents, vibHz] of [[50, 5], [50, 6.5], [80, 5], [80, 6.5], [100, 5], [100, 6.5]]) {
  const s = summary(patternErrors(woman, 62, { vibCents, vibHz }, SEEDS8));
  let single = 0;
  for (const seed of SEEDS8) {
    for (const off of [5, 45, -100]) {
      const n = PC.scoreTrial({ kind: "voice", targets: [62] }, woman.answer([62], [off], { seed, vibCents, vibHz })).notes[0];
      single = Math.max(single, n.status === "ok" ? Math.abs(n.cents - off) : Infinity);
    }
  }
  console.log(`| ±${vibCents} c, ${vibHz} Hz | ${s.measured}/${s.n} | ${s.off} | ${c(s.worst)} / ${c(s.mean)} | ${c(single)} |`);
}

console.log("\nScoops (a glide onto each note)\n");
console.log("| Scoop | Singer | Pattern notes measured | Off by over 25 c | Worst / mean |");
console.log("|---|---|---|---|---|");
for (const [scoopSec, scoopCents] of [[0.15, -200], [0.15, 150], [0.2, -200], [0.25, -200], [0.25, -150], [0.25, 150], [0.3, -150], [0.3, 150]]) {
  for (const [who, base, name] of [[man, 50, "man"], [woman, 62, "woman"]]) {
    const s = summary(patternErrors(who, base, { scoopSec, scoopCents }, [4, 5]));
    console.log(`| ${scoopSec * 1000} ms from ${scoopCents} c | ${name} | ${s.measured}/${s.n} | ${s.off} | ${c(s.worst)} / ${c(s.mean)} |`);
  }
}
