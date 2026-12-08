#!/usr/bin/env node
/**
 * The study kit's mutation set ("study", ids ST1-ST56). Each mutant plants one
 * defect in the kit's code or documents; the test named with it must turn red.
 *
 * Mutants have the shape qa/mutate.mjs uses ({ name, file, from, to, cmd,
 * also }), so the per-set split of qa/mutate.mjs can import STUDY_MUTANTS
 * as is. Until then they run here, and in CI through
 * tests/node/study-kit-mutants.test.mjs: each mutant is applied to a copy of
 * the kit in a temporary folder, never to the working tree, so the set can run
 * in parallel with every other test file.
 *
 *   node qa/eval/mutate-study.mjs        every mutant; exit 1 if one survives or loses its anchor
 */
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { extractBlock, protocolHash, PROTOCOL_DOC } from "./pilot-protocol.mjs";

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** What a mutant's copy of the repository holds. */
export const STUDY_FILES = [
  "qa/eval",
  "tests/fixtures/study-kit",
  "docs/study",
  PROTOCOL_DOC,
  "data/study",
  "qa/usability",
  "js/pitch-visualizer.js",
  "js/pitch-game.js",
  "tests/helpers/pitch-sim.js",
  "tests/node/agreement-stats.test.mjs",
  "tests/node/pilot-protocol.test.mjs",
  "tests/node/study-kit.test.mjs",
  "tests/node/subgroups.test.mjs",
  "tests/node/usability-sheets.test.mjs",
  "tests/node/randomise.test.mjs",
  "tests/node/pesnq-check.test.mjs"
];

const node = (spec) => [process.execPath, "--test", "--test-timeout=30000", spec];
const T = {
  agree: "tests/node/agreement-stats.test.mjs",
  protocol: "tests/node/pilot-protocol.test.mjs",
  kit: "tests/node/study-kit.test.mjs",
  groups: "tests/node/subgroups.test.mjs",
  sheets: "tests/node/usability-sheets.test.mjs",
  random: "tests/node/randomise.test.mjs",
  pesnq: "tests/node/pesnq-check.test.mjs"
};

/**
 * ST: a protocol with an engagement primary whose amendment hash is re-sealed,
 * so only the engagement rule can catch it (not the hash check).
 */
function sealedEngagementPrimary() {
  const md = readFileSync(path.join(ROOT, PROTOCOL_DOC), "utf8");
  const p = extractBlock(md).value;
  const oldHash = p.amendments.at(-1).sha256;
  p.primaryOutcome.name = "weekly practice minutes";
  return { from: '"name": "mean absolute note error on the unaided pitch check"', to: '"name": "weekly practice minutes"', oldHash, newHash: protocolHash(p) };
}

const S = sealedEngagementPrimary();

const LIST = [
  // agreement statistics
  ["ST1 ICC(2,1) with the within-target mean square swapped for the residual (MSE/MSW)", "qa/eval/agreement-stats.mjs", "    EMS: ssError / ((n - 1) * (k - 1)),\n    WMS: (ssCols + ssError) / (n * (k - 1))", "    EMS: (ssCols + ssError) / (n * (k - 1)),\n    WMS: ssError / ((n - 1) * (k - 1))", T.agree],
  ["ST2 ICC(2,1) loses the judges' term (becomes ICC(3,1))", "qa/eval/agreement-stats.mjs", "const denom = BMS + (k - 1) * EMS + (k * (JMS - EMS)) / n;", "const denom = BMS + (k - 1) * EMS;", T.agree],
  ["ST3 the ICC interval uses alpha instead of alpha/2", "qa/eval/agreement-stats.mjs", "const fLow = fQuantile(1 - alpha / 2, n - 1, v);", "const fLow = fQuantile(1 - alpha, n - 1, v);", T.agree],
  ["ST4 weighted kappa's SE drops its last term", "qa/eval/agreement-stats.mjs", "const v = (acc - (kappa - s.pe * (1 - kappa)) ** 2) / (s.n * (1 - s.pe) ** 2);", "const v = acc / (s.n * (1 - s.pe) ** 2);", T.agree],
  ["ST5 quadratic weights silently linear", "qa/eval/agreement-stats.mjs", 'return scheme === "linear" ? 1 - d : 1 - d * d;', "return 1 - d;", T.agree],
  ["ST6 an undefined kappa printed as a number", "qa/eval/agreement-stats.mjs", "if (s.pe >= 1 - 1e-12) return", "if (false) return", T.agree],
  ["ST7 MDC95 without the root 2", "qa/eval/agreement-stats.mjs", "value: Z975 * Math.SQRT2 * sem", "value: Z975 * sem", T.agree],
  ["ST8 Spearman ties ranked by position", "qa/eval/agreement-stats.mjs", "out[order[t][1]] = (s + e) / 2 + 1;", "out[order[t][1]] = t + 1;", T.agree],
  ["ST9 Fisher interval with 1/sqrt(n)", "qa/eval/agreement-stats.mjs", "fisherInterval(r, 1 / Math.sqrt(x.length - 3), alpha)", "fisherInterval(r, 1 / Math.sqrt(x.length), alpha)", T.agree],
  ["ST10 F quantile bisection stops early", "qa/eval/distributions.mjs", "for (let i = 0; i < 200 && hi - lo > 1e-12 * hi; i++) {", "for (let i = 0; i < 8 && hi - lo > 1e-12 * hi; i++) {", T.agree],
  ["ST11 ragged ratings accepted", "qa/eval/agreement-stats.mjs", 'if (!Array.isArray(row) || row.length !== k) return "every subject needs the same number of ratings";', "", T.agree],
  // the pilot protocol validator
  ["ST12 an engagement primary passes the validator (hash re-sealed)", "qa/eval/pilot-protocol.mjs", 'if (ENGAGEMENT.test(outcomeText(o))) fail("primary"', 'if (false) fail("primary"', T.protocol],
  ["ST13 the planted engagement primary in docs/69 itself, hash re-sealed", PROTOCOL_DOC, S.from, S.to, T.protocol, [{ file: PROTOCOL_DOC, from: S.oldHash, to: S.newHash }]],
  ["ST14 the detectable effect is not recomputed", "qa/eval/pilot-protocol.mjs", "if (Math.abs(d - w.mdesD) > 0.005)", "if (false)", T.protocol],
  ["ST15 the effect is computed with z instead of t", "qa/eval/pilot-protocol.mjs", "const df = 2 * n - 3;", "const df = 1e7;", T.protocol],
  ["ST16 a missing power block passes", "qa/eval/pilot-protocol.mjs", "if (!w || need.some((k) => !isNum(w[k]))) return fail(", "if (!w) return; if (false) return fail(", T.protocol],
  ["ST17 a non-written consent passes", "qa/eval/pilot-protocol.mjs", "if (c.written !== true) fail(", "if (false) fail(", T.protocol],
  ["ST18 no control arm passes", "qa/eval/pilot-protocol.mjs", 'if (!controls.length) return fail("control", "no control arm");', "if (!controls.length) return;", T.protocol],
  ["ST19 randomising before the retest passes", "qa/eval/pilot-protocol.mjs", "if (!(s.randomiseAfterDay >= s.retestDay)) fail(", "if (false) fail(", T.protocol],
  ["ST20 a missing retention follow-up passes", "qa/eval/pilot-protocol.mjs", 'if (!isNum(s.retentionFollowUpDay)) fail("retention", "no retention follow-up day");\n  else {', "if (!isNum(s.retentionFollowUpDay)) {\n  } else {", T.protocol],
  ["ST21 a missing data-retention window passes", "qa/eval/pilot-protocol.mjs", 'if (!r || !isNum(r.rawAudioDaysAfterStudyEnd)) return fail("retention", "no data-retention window for the recordings");', "if (!r || !isNum(r.rawAudioDaysAfterStudyEnd)) return;", T.protocol],
  ["ST22 a silent edit after registration passes", "qa/eval/pilot-protocol.mjs", "if (last.sha256 !== h) fail(", "if (false) fail(", T.protocol],
  // documents that must agree
  ["ST23 the consent form keeps raw audio 730 days while the protocol says 365", "docs/study/consent-form.es.md", "| 365 días después del fin del estudio, salvo la casilla 5 |", "| 730 días después del fin del estudio, salvo la casilla 5 |", T.kit, [{ file: "docs/study/consent-form.es.md", from: "| 365 días después del fin del estudio |", to: "| 730 días después del fin del estudio |" }]],
  ["ST24 the datasheet keeps optional recordings 4 years", "docs/study/datasheet-voice-recordings.md", '"optionalEvaluationKeepDays": 1095', '"optionalEvaluationKeepDays": 1460', T.kit],
  ["ST25 the form loses the transfer-abroad item of art. 6.1", "docs/study/consent-form.es.md", "## 6. ¿Salen sus datos del Perú? (art. 6.1.7)", "## 6. ¿Salen sus datos del Perú?", T.kit],
  // subgroups
  ["ST26 a cell under 10 people shows its estimate", "qa/eval/subgroups.mjs", "if (cell.nPeople < min) fail(", "if (false) fail(", T.groups],
  ["ST27 a hidden count recoverable by subtraction passes", "qa/eval/subgroups.mjs", "if (hidden === 1 && entry.totalPeople != null) fail(", "if (false) fail(", T.groups],
  ["ST28 clips counted as people pass", "qa/eval/subgroups.mjs", 'if (report.countUnit !== "people") fail(', 'if (false) fail(', T.groups],
  ["ST29 a dropped dimension passes", "qa/eval/subgroups.mjs", "if (!entry) return fail(`${dim.id}: missing; report it, or say why it was not recorded`);", "if (!entry) return;", T.groups],
  // session sheets
  ["ST30 a phone number in a public sheet passes", "qa/eval/usability-sheets.mjs", '  ["a phone number", /(\\+?51[\\s-]?)?\\b9\\d{2}[\\s-]?\\d{3}[\\s-]?\\d{3}\\b/],\n', "", T.sheets],
  ["ST31 a session before the protocol's registration passes", "qa/eval/usability-sheets.mjs", "if (s.date < WAVE0.registered) fail(", "if (false) fail(", T.sheets],
  ["ST32 an unsigned consent passes", "qa/eval/usability-sheets.mjs", 'if (c.signed !== true) fail("consent is not signed");', "", T.sheets],
  ["ST33 wave 0 is done without two people aged 55 or over", "qa/eval/usability-sheets.mjs", "&& older.size >= WAVE0.minAge55Plus", "", T.sheets],
  // randomisation
  ["ST34 blocks are never shuffled (app always first)", "qa/eval/randomise.mjs", "for (let i = size - 1; i > 0; i--) {", "for (let i = 0; i > 0; i--) {", T.random],
  ["ST35 a single block size, so the next arm can be guessed", "qa/eval/randomise.mjs", "const size = next() < 0.5 ? 2 : 4;", "const size = 4;", T.random],
  ["ST36 the strata share one sequence", "qa/eval/randomise.mjs", "const next = stream(seed, stratum);", 'const next = stream(seed, "accurate");', T.random],
  // the PESnQ check's pipeline
  ["ST37 deviations without the app's octave fold", "qa/eval/pesnq-check.mjs", "if (js.length) out[i] = median(js.map((j) => fold(test[i] - ref[j])));", "if (js.length) out[i] = median(js.map((j) => test[i] - ref[j]));", T.pesnq],
  ["ST38 the MFCC alignment silently proportional", "qa/eval/pesnq-check.mjs", 'const match = mode === "mfcc" ? dtwPath(', 'const match = mode === "none" ? dtwPath(', T.pesnq],
  ["ST39 inter-judge agreement counts each judge against itself", "qa/eval/pesnq-check.mjs", "for (let b = a + 1; b < k; b++) pairs.push(", "for (let b = a; b < k; b++) pairs.push(", T.pesnq],
  ["ST40 the upsampler loses its gain", "qa/eval/pesnq-check.mjs", "h[n + M] = L * sinc * w;", "h[n + M] = sinc * w;", T.pesnq],
  ["ST41 WAV samples read unsigned", "qa/eval/pesnq-check.mjs", "x[i] = buf.readInt16LE(p + 8 + i * 2 * fmt.channels) / 32768;", "x[i] = buf.readUInt16LE(p + 8 + i * 2 * fmt.channels) / 32768;", T.pesnq],
  ["ST42 the wrong-reference control falls back to the right reference", "qa/eval/pesnq-check.mjs", "if (wrong) arms.wrongRef.push(wrong);", "arms.wrongRef.push(wrong || main);", T.pesnq],
  ["ST43 the pitch-game tick ignores unvoiced frames' silence", "qa/eval/pesnq-check.mjs", "if (Number.isNaN(d)) g.tick(null, false, hopMs);", "if (Number.isNaN(d)) continue;", T.pesnq],
  ["ST44 cepstral mean normalisation off", "qa/eval/pesnq-check.mjs", "if (opts.cepstralMeanNormalisation && out.length) {", "if (false) {", T.pesnq],
  // the PESnQ write-up and its post hoc key check
  ["ST45 the key's sine term on a 2400-cent circle", "qa/eval/pesnq-check.mjs", "sin += Math.sin((2 * Math.PI * v) / 1200);", "sin += Math.sin((2 * Math.PI * v) / 2400);", T.pesnq],
  ["ST46 the key found but never removed", "qa/eval/pesnq-check.mjs", "d.map((v) => (Number.isNaN(v) ? v : fold(v - offset)))", "d.map((v) => (Number.isNaN(v) ? v : fold(v)))", T.pesnq],
  ["ST47 targetless counted against all frames, not the singer's voiced ones", "qa/eval/pesnq-check.mjs", 'targetless: sung ? 1 - t("voicedFrames") / sung : null,', 'targetless: sung ? 1 - t("voicedFrames") / t("frames") : null,', T.pesnq],
  ["ST48 the write-up claims the verdict its numbers do not reach", "docs/study/pesnq-check.md", "**Verdict (pre-registered rule): below one judge.**", "**Verdict (pre-registered rule): comparable to one judge.**", T.pesnq],
  ["ST49 the post hoc wrong-reference control uses the right reference", "qa/eval/pesnq-check.mjs", "if (wrongDevs) kept.wrong.push([wrongDevs, t]);", "kept.wrong.push([devs, t]);", T.pesnq],
  ["ST50 the result file hides that the key check came after the run", "qa/eval/results/pesnq-check.json", '"addedAfterRun": true', '"addedAfterRun": false', T.pesnq],
  ["ST51 the pilot's app-vs-teacher comparison switched back to the absolute share", "docs/study/labelling-guide.md", "uses the **key-removed in-zone\nshare**", "uses the **absolute in-zone\nshare**", T.pesnq],
  ["ST52 result-file paths keep the singers' codes", "qa/eval/pesnq-check.mjs", "(code) => names[code] ?? code)", "(code) => code)", T.pesnq],
  ["ST53 the consent form drops the read-aloud and take-home offer", "docs/study/consent-form.es.md", "Si prefiere, se lo leemos en voz alta, y puede\nllevárselo a casa y firmarlo otro día. ", "", T.kit],
  // the consent switch (Pablo, 7 Dec 2026: the form is approved but inactive while testing)
  ["ST54 a testing session without a spoken OK passes", "qa/eval/usability-sheets.mjs", '  if (c.verbalOk !== true) fail("ask aloud whether they agree to take part, and note it (verbalOk: true)");\n', "", T.sheets],
  ["ST55 the testing exception still passes after the form is switched on", "qa/eval/usability-sheets.mjs", 'if (status !== "inactive") fail("the consent form is active', 'if (false) fail("the consent form is active', T.sheets],
  ["ST56 the protocol switches consent on while the form still says inactive", "docs/study/wave0-usability-protocol.md", '"consent": { "status": "inactive",', '"consent": { "status": "active",', T.sheets]
];

export const STUDY_MUTANTS = LIST.map(([name, file, from, to, spec, also]) => ({ name, file, from, to, also, spec, cmd: node(spec) }));

/** Copy the kit into a fresh folder. */
export function makeCopy(root = ROOT) {
  const dir = mkdtempSync(path.join(tmpdir(), "study-mutant-"));
  for (const f of STUDY_FILES) {
    if (existsSync(path.join(root, f))) cpSync(path.join(root, f), path.join(dir, f), { recursive: true });
  }
  return dir;
}

/** Apply a mutant's edits to a copy; false when an anchor does not occur exactly once. */
export function applyMutant(m, dir) {
  const edits = [{ file: m.file, from: m.from, to: m.to }, ...(m.also || [])];
  for (const e of edits) {
    const f = path.join(dir, e.file);
    const src = readFileSync(f, "utf8");
    if (src.split(e.from).length !== 2) return false;
    writeFileSync(f, src.replace(e.from, e.to));
  }
  return true;
}

/**
 * A child `node --test` started from inside a test run inherits NODE_TEST_CONTEXT
 * and then reports to the parent instead of exiting with its own status: every
 * mutant would "survive". The child gets an environment without it.
 */
function childEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

export async function passes(dir, spec) {
  try {
    await run(process.execPath, ["--test", "--test-timeout=30000", path.join(dir, spec)], { cwd: dir, env: childEnv(), timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
    return true;
  } catch {
    return false;
  }
}

/** "KILLED", "SURVIVED" or "ANCHOR" for one mutant, in its own copy. */
export async function judge(m, root = ROOT) {
  const dir = makeCopy(root);
  try {
    if (!applyMutant(m, dir)) return "ANCHOR";
    return (await passes(dir, m.spec)) ? "SURVIVED" : "KILLED";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Each test file the set uses, green on an unmutated copy (else every mutant "dies" for nothing). */
export async function baseline(root = ROOT) {
  const dir = makeCopy(root);
  try {
    const specs = [...new Set(STUDY_MUTANTS.map((m) => m.spec))];
    const results = await Promise.all(specs.map(async (s) => [s, await passes(dir, s)]));
    return Object.fromEntries(results);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Judge mutants with at most `limit` running at once. */
export async function judgeAll(mutants = STUDY_MUTANTS, limit = 6) {
  const out = new Array(mutants.length);
  let next = 0;
  async function worker() {
    while (next < mutants.length) {
      const i = next++;
      out[i] = await judge(mutants[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, mutants.length) }, worker));
  return mutants.map((m, i) => ({ name: m.name, result: out[i] }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const began = performance.now();
  const base = await baseline();
  const red = Object.entries(base).filter(([, ok]) => !ok);
  if (red.length) {
    for (const [s] of red) console.log(`RED      [study] ${s} fails unmutated; no mutant can be judged`);
    process.exitCode = 1;
  } else {
    const results = await judgeAll();
    for (const r of results) console.log(`${r.result.padEnd(8)} [study] ${r.name}`);
    const bad = results.filter((r) => r.result !== "KILLED").length;
    console.log(`TIME     [study] ${results.length} mutants, ${((performance.now() - began) / 1000 / results.length).toFixed(2)} s each`);
    console.log(bad ? `FAIL: ${bad} mutant(s) survived or lost their anchor.` : "PASS: every mutant was killed.");
    process.exitCode = bad ? 1 : 0;
  }
}
