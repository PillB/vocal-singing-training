/**
 * The arms of the noise benchmark (docs/eval/noise-arms.v1.json) and the
 * gate's integrity (docs/eval/NOISE-BENCHMARK-PLAN.md, sections 5 and 7).
 * Wrong behaviours rejected:
 * - a verdict written by hand that the report's numbers do not support, or a
 *   "go" when a number is missing;
 * - an arm without a "go" reaching the shipped app (its package, wasm or
 *   model, or browser noise suppression, gain control, echo cancellation or
 *   voice isolation switched on in a capture constraint);
 * - a change that edits the detector and the numbers it is gated against
 *   together.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { armVerdict, criterionHolds, armsInShippedApp, shippedFiles, processingOn } from "../../qa/eval/noise-arms.mjs";
import { guardBreaches, changedFiles, DETECTOR_FILES, GATE_FILES } from "../../qa/eval/gate-guard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const registry = JSON.parse(readFileSync(path.join(ROOT, "docs/eval/noise-arms.v1.json"), "utf8"));
const REPORT = path.join(ROOT, "docs/eval/noise-benchmark.json");
const report = existsSync(REPORT) ? JSON.parse(readFileSync(REPORT, "utf8")) : null;

/** A report row that meets every denoiser criterion, by a margin. */
const passingDenoiser = () => ({
  clean: { noteAcc45: { point: 0, lo95: -0.002 }, medianAbsCents: { point: 0.1, hi95: 0.5 }, verdict: { point: 0, lo95: -0.005 } },
  noise: { noteAcc45: { point: 0.06, lo99: 0.01 }, noteWrong: { point: -0.01, hi95: 0 }, worstFamilyNoteWrong: { point: 0, lo95: 0 } },
  high: { noteAcc45: { point: 0, lo95: -0.01 } },
  cost: { delayMs: 12, realTimeFactor: 0.05 },
  licence: { ok: true }
});

test("every arm is registered with its package, licence, criteria it can be judged by, and a verdict", () => {
  assert.deepEqual(registry.arms.map((a) => a.id).sort(), ["aec3", "chrome-ns", "gtcrn", "pesto", "rnnoise", "speex", "swiftf0"]);
  for (const a of registry.arms) {
    assert.ok(["pending", "go", "no-go"].includes(a.verdict), `${a.id}: verdict ${a.verdict}`);
    assert.ok(a.package && a.licence, `${a.id}: package and licence`);
    for (const use of a.use) for (const id of use) assert.ok(registry.criteria[id], `${a.id}: criterion ${id} is defined`);
  }
  assert.equal(registry.preRegistered, "2026-12-07");
});

test("each verdict is the one the report's numbers give, and an arm the report lacks is pending", () => {
  for (const a of registry.arms) {
    const want = armVerdict(a, registry, report);
    assert.equal(a.verdict, want.verdict, `${a.id}: the registry says ${a.verdict}, the report gives ${want.verdict}${want.failed.length ? ` (failed: ${want.failed.join("; ")})` : ""}`);
  }
});

test("a verdict: go only when every criterion of one use holds; one bound short, or a missing number, is no-go", () => {
  const arm = registry.arms.find((a) => a.id === "gtcrn");
  const rep = (row) => ({ arms: { gtcrn: row } });
  assert.equal(armVerdict(arm, registry, rep(passingDenoiser())).verdict, "go");
  const short = passingDenoiser();
  short.noise.noteAcc45.lo99 = -0.001; // the Bonferroni-adjusted gain crosses zero
  assert.deepEqual(armVerdict(arm, registry, rep(short)), { verdict: "no-go", failed: ["D2 noise.noteAcc45 lo99 > 0"] });
  const missing = passingDenoiser();
  delete missing.high;
  assert.equal(armVerdict(arm, registry, rep(missing)).verdict, "no-go", "no high-voice number is not a pass");
  const slow = passingDenoiser();
  slow.cost.delayMs = 41;
  assert.equal(armVerdict(arm, registry, rep(slow)).verdict, "no-go");
  assert.equal(armVerdict(arm, registry, { arms: {} }).verdict, "pending");
  assert.equal(criterionHolds({ x: { lo95: NaN } }, { metric: "x", bound: "lo95", op: ">=", value: 0 }), false);
  // A second tracker passes by either of its uses: as a second opinion alone here
  const pesto = registry.arms.find((a) => a.id === "pesto");
  const second = { secondOpinion: { noiseNoteWrong: { hi95: -0.01 }, cleanCoverage: { lo95: -0.02 } }, licence: { ok: true } };
  assert.equal(armVerdict(pesto, registry, { arms: { pesto: second } }).verdict, "go");
  assert.equal(armVerdict(pesto, registry, { arms: { pesto: { ...second, licence: { ok: false } } } }).verdict, "no-go", "an unresolved licence stops either use");
});

test("no arm without a go is in the shipped app, and no capture constraint switches browser processing on", () => {
  const files = shippedFiles(ROOT);
  assert.ok(files.some((f) => f.endsWith(path.join("js", "practice-engine.js"))), "the scan reaches the engine");
  assert.deepEqual(armsInShippedApp(registry, files), []);
  for (const f of files.filter((x) => /\.(m?js|html)$/.test(x))) assert.deepEqual(processingOn(readFileSync(f, "utf8")), [], path.relative(ROOT, f));
  // Negative controls: a planted import and a planted constraint are found
  const fake = { "js/x.js": 'import { RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";' };
  assert.deepEqual([...new Set(armsInShippedApp(registry, Object.keys(fake), (f) => fake[f]).map((h) => h.arm))].sort(), ["gtcrn", "rnnoise", "speex"]);
  assert.deepEqual(armsInShippedApp(registry, ["js/models/swift_f0.onnx"], () => "").map((h) => h.arm), ["swiftf0"]);
  assert.deepEqual(processingOn("audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: { ideal: false } }"), ["noiseSuppression: true"]);
  assert.deepEqual(processingOn("{ voiceIsolation: { ideal: true }, echoCancellation: 'all' }"), ["voiceIsolation: { ideal: true }", "echoCancellation: 'all'"]);
  assert.deepEqual(processingOn("echoCancellation: { exact: false }"), []);
});

test("the gate guard refuses a change to the detector and its gate together, and only that", () => {
  assert.deepEqual(guardBreaches(["js/pitch-visualizer.js", "tests/node/pitch-voices.test.mjs"]), []);
  assert.deepEqual(guardBreaches(["docs/eval/pitch-benchmark-vocadito.json", "docs/eval/PITCH-DETECTOR-MODEL-CARD.md"]), []);
  assert.equal(guardBreaches(["js/pitch-visualizer.js", "docs/eval/pitch-benchmark-vocadito.json"]).length, 1);
  assert.equal(guardBreaches(["./js/practice-modes.js", "qa/eval/pitch-metrics.mjs"]).length, 1, "the tolerances are part of the gate");
  assert.equal(guardBreaches(["js/practice-engine.js", "docs/eval/noise-arms.v1.json"]).length, 1, "the arms' criteria are part of the gate");
  for (const f of [...DETECTOR_FILES, ...GATE_FILES]) assert.ok(existsSync(path.join(ROOT, f)) || f === "docs/eval/noise-benchmark.json", `${f} exists`);
});

test("the gate guard reads a branch's changes from its merge base, as a pull request's", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "guard-"));
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  try {
    git("init", "-q", "-b", "main");
    mkdirSync(path.join(dir, "js"));
    mkdirSync(path.join(dir, "docs/eval"), { recursive: true });
    writeFileSync(path.join(dir, "js/pitch-visualizer.js"), "a");
    writeFileSync(path.join(dir, "docs/eval/pitch-benchmark-vocadito.json"), "{}");
    git("add", ".");
    git("commit", "-qm", "base");
    git("checkout", "-qb", "pr");
    writeFileSync(path.join(dir, "js/pitch-visualizer.js"), "b");
    git("commit", "-qam", "detector");
    assert.deepEqual(guardBreaches(changedFiles("main", dir)), []);
    // main moves on with its own report: not this PR's change
    git("checkout", "-q", "main");
    writeFileSync(path.join(dir, "docs/eval/pitch-benchmark-vocadito.json"), '{"x":1}');
    git("commit", "-qam", "re-measure on main");
    git("checkout", "-q", "pr");
    assert.deepEqual(guardBreaches(changedFiles("main", dir)), [], "a report changed on the base branch is not the PR's");
    writeFileSync(path.join(dir, "docs/eval/pitch-benchmark-vocadito.json"), '{"y":2}');
    git("commit", "-qam", "and the gate");
    assert.equal(guardBreaches(changedFiles("main", dir)).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
