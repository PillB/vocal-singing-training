/**
 * Synthetic test-retest of the pitch check (js/pitch-check.js): how far
 * apart two checks of the same singer land when nothing about the singer has
 * changed, and so the smallest change the check can report as real (MDC95).
 *
 * Each synthetic singer has a fixed tendency (a bias in cents) and a fixed
 * note-to-note scatter; three tiers after the accurate / inaccurate split of
 * Pfordresher & Brown (2007): accurate (scatter 20 c), moderate (50 c) and
 * poor-pitch (120 c). A session draws every note's true offset afresh from
 * the singer's own distribution, renders the audio (tests/helpers/pitch-sim.js),
 * reads it with the app's detector and scores it with the check's own code,
 * exactly as the browser does. Two sessions per singer.
 *
 *   SEM   = SD(session 2 − session 1) / √2           (Weir 2005)
 *   MDC95 = 1.96 · √2 · SEM
 *   ICC(2,1), two-way random, absolute agreement     (Shrout & Fleiss 1979)
 *
 * What it does not model, and why the number is provisional: a learner's
 * day-to-day change (fatigue, warm-up, the room, the phone), learning from
 * the first check, and real voices. The pilot with real learners (docs/69 section 10)
 * measures those; until then MDC95_CENTS in js/pitch-check.js must be at
 * least this run's pooled MDC95 (tests/node/pitch-check.test.mjs holds that).
 *
 *   node qa/eval/pitch-check-retest.mjs            # writes qa/eval/pitch-check-retest.json
 *   node qa/eval/pitch-check-retest.mjs --quick    # 6 singers, prints only
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PC = require(path.join(ROOT, "js/pitch-check.js"));
const { makeSinger, detector } = require(path.join(ROOT, "tests/helpers/pitch-check-sim.js"));
const Sim = require(path.join(ROOT, "tests/helpers/pitch-sim.js"));

export const TIERS = [
  { name: "accurate", scatter: 20, bias: 10 },
  { name: "moderate", scatter: 50, bias: 25 },
  { name: "poor", scatter: 120, bias: 60 }
];

function gauss(rnd) {
  return Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
}

/** One session of one singer: every trial of the check sung and scored. */
export function session(singer, person, rnd, tonic) {
  const trials = PC.planTrials(tonic).filter((t) => !t.practice);
  return trials.map((trial, k) => {
    const offs = trial.targets.map(() => person.bias + person.scatter * gauss(rnd));
    const samples = singer.answer(trial.targets, offs, { vibCents: person.vib, seed: Math.floor(rnd() * 1e6) + k });
    return PC.scoreTrial(trial, samples, { timedOut: false });
  });
}

/** ICC(2,1) for n subjects × k sessions (Shrout & Fleiss 1979, case 2). */
export function icc21(rows) {
  const n = rows.length;
  const k = rows[0].length;
  const grand = rows.flat().reduce((a, b) => a + b, 0) / (n * k);
  const rowM = rows.map((r) => r.reduce((a, b) => a + b, 0) / k);
  const colM = [...Array(k).keys()].map((j) => rows.reduce((a, r) => a + r[j], 0) / n);
  const ssr = k * rowM.reduce((a, m) => a + (m - grand) ** 2, 0);
  const ssc = n * colM.reduce((a, m) => a + (m - grand) ** 2, 0);
  const sst = rows.flat().reduce((a, x) => a + (x - grand) ** 2, 0);
  const sse = sst - ssr - ssc;
  const msr = ssr / (n - 1);
  const msc = ssc / (k - 1);
  const mse = sse / ((n - 1) * (k - 1));
  return (msr - mse) / (msr + (k - 1) * mse + (k * (msc - mse)) / n);
}

/** SEM and MDC95 from paired sessions. */
export function mdc(pairs) {
  const d = pairs.map(([a, b]) => b - a);
  const m = d.reduce((a, b) => a + b, 0) / d.length;
  const sdd = Math.sqrt(d.reduce((a, x) => a + (x - m) ** 2, 0) / (d.length - 1));
  const sem = sdd / Math.SQRT2;
  return { sdDiff: sdd, sem, mdc95: 1.96 * Math.SQRT2 * sem, meanDiff: m };
}

export function run({ perTier = 10, seed = 20261207 } = {}) {
  const rnd = Sim.prng(seed);
  const eng = detector(ROOT);
  const out = { protocol: PC.PROTOCOL, seed, perTier, tiers: {}, pooled: null };
  const all = [];
  for (const tier of TIERS) {
    const pairs = [];
    for (let i = 0; i < perTier; i++) {
      const voice = i % 2 ? "female" : "male";
      const singer = makeSinger({ voice, eng });
      const tonic = voice === "male" ? 48 + (i % 5) : 57 + (i % 5);
      const person = { bias: tier.bias * gauss(rnd), scatter: tier.scatter, vib: 10 + 20 * rnd() };
      const s1 = PC.summarize(session(singer, person, rnd, tonic));
      const s2 = PC.summarize(session(singer, person, rnd, tonic));
      if (s1.valid && s2.valid) pairs.push([s1.meanAbs, s2.meanAbs]);
    }
    out.tiers[tier.name] = { n: pairs.length, ...round(mdc(pairs)), meanAbs: round1(pairs.flat().reduce((a, b) => a + b, 0) / (2 * pairs.length)) };
    all.push(...pairs);
  }
  out.pooled = { n: all.length, ...round(mdc(all)), icc21: Math.round(icc21(all) * 1000) / 1000 };
  return out;
}

const round1 = (x) => Math.round(x * 10) / 10;
function round(o) {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round1(v)]));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const quick = process.argv.includes("--quick");
  const began = Date.now();
  const r = run({ perTier: quick ? 2 : 10 });
  r.seconds = Math.round((Date.now() - began) / 1000);
  console.log(JSON.stringify(r, null, 2));
  if (!quick) writeFileSync(path.join(ROOT, "qa/eval/pitch-check-retest.json"), `${JSON.stringify(r, null, 2)}\n`);
}
