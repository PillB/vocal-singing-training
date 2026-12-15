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
  // a browser arm whose unsuppressed takes did not match their files is not judged, however its numbers read
  const ns = registry.arms.find((a) => a.id === "chrome-ns");
  const captured = (offMinR) => ({ arms: { "chrome-ns": { ...passingDenoiser(), method: { alignment: { offMinR, minR: 0.2, retakes: 3, captures: 50, unverified: [] } } } } });
  assert.equal(armVerdict(ns, registry, captured(0.998)).verdict, "go", "captures that match their files: judged by the criteria");
  assert.deepEqual(armVerdict(ns, registry, captured(0.0287)), { verdict: "not judged", failed: ["capture check: an unsuppressed take of a clean recording matched its file at r 0.03, under 0.9; capture again before judging"] });
  assert.equal(armVerdict(ns, registry, captured(undefined)).verdict, "not judged", "no unsuppressed take at all is not a pass");
  assert.equal(armVerdict(ns, registry, captured(lowest([]))).verdict, "not judged", "every unsuppressed take set aside: the lowest of none is no match, not Infinity");
  const someFailed = captured(0.998);
  someFailed.arms["chrome-ns"].method.alignment.offFailed = 2;
  assert.deepEqual(armVerdict(ns, registry, someFailed).failed, ["capture check: 2 unsuppressed takes of the clean recordings never held, so the capture path is unverified; capture again before judging"]);
  assert.deepEqual([lowest([0.98, 0.31, 0.5]), lowest([])], [0.31, null]);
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
  // Negative controls: a planted import and a planted model are found while their arms lack a go
  const fake = { "js/x.js": 'import { RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";' };
  const noGo = { ...registry, arms: registry.arms.map((a) => ({ ...a, verdict: "no-go" })) };
  assert.deepEqual([...new Set(armsInShippedApp(noGo, Object.keys(fake), (f) => fake[f]).map((h) => h.arm))].sort(), ["gtcrn", "rnnoise", "speex"]);
  assert.deepEqual(armsInShippedApp(noGo, ["js/models/swift_f0.onnx"], () => "").map((h) => h.arm), ["swiftf0"]);
  // with the committed verdicts, an arm with a go (RNNoise, SwiftF0) is no longer refused; the package's other two still are
  const committedHits = [...new Set(armsInShippedApp(registry, Object.keys(fake), (f) => fake[f]).map((h) => h.arm))].sort();
  assert.deepEqual(committedHits, registry.arms.filter((a) => ["gtcrn", "speex", "rnnoise"].includes(a.id) && a.verdict !== "go").map((a) => a.id).sort());
  assert.deepEqual(processingOn("audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: { ideal: false } }"), ["noiseSuppression: true"]);
  assert.deepEqual(processingOn("{ voiceIsolation: { ideal: true }, echoCancellation: 'all' }"), ["voiceIsolation: { ideal: true }", "echoCancellation: 'all'"]);
  assert.deepEqual(processingOn("echoCancellation: { exact: false }"), []);
  // the minified bundles write false as !1 and true as !0
  assert.deepEqual(processingOn("{echoCancellation:!1,noiseSuppression:{ideal:!1},autoGainControl:!0}"), ["autoGainControl: !0"]);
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

/* ---------- the arms' runner (qa/eval/arms), without the packages ---------- */

import { measureDelay, advance, through, workletProcessor, ARM_SR } from "../../qa/eval/arms/runtime.mjs";
import { armJobs, armEntry, paired, lowest, LICENCES, DENOISERS, ARM_SNRS } from "../../qa/eval/arms/run-arms.mjs";
import { integrityOf, npmPackages, fetchArms } from "../../qa/eval/arms/fetch-arms.mjs";
import { trackCounts } from "../../qa/eval/noise-metrics.mjs";

const prngA = (s) => () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32) - 0.5;

test("an arm's delay is the lag of its output's best match, found within the search and not beyond it", () => {
  const r = prngA(5);
  const x = Float32Array.from({ length: 30000 }, r);
  const late = new Float32Array(x.length);
  for (let i = 1323; i < x.length; i++) late[i] = 0.4 * x[i - 1323] + 0.01 * r();
  const d = measureDelay(x, late, 4410);
  assert.equal(d.lag, 1323, "30 ms at 44.1 kHz");
  assert.ok(d.r > 0.9);
  assert.equal(measureDelay(x, late, 1000).lag < 1323, true, "a delay past the search is not invented");
  assert.deepEqual([...advance(Float32Array.from([0, 0, 1, 2, 3]), 2)], [1, 2, 3, 0, 0]);
  // an output that runs ahead of its input has no delay to find: the search must not wrap round to it
  const x2 = Float32Array.from({ length: 8192 }, r);
  const ahead = Float32Array.from({ length: 8192 }, (_, i) => x2[i + 1000] || 0);
  assert.ok(measureDelay(x2, ahead, 8000).r < 0.3, `found ${measureDelay(x2, ahead, 8000).lag}`);
});

test("through an arm: 44.1 kHz in, the arm at 48 kHz, 44.1 kHz out of the same length, the arm's time counted", () => {
  const seen = [];
  const gain = { process: (x) => (seen.push(x.length), x.map((v) => v * 0.5)) };
  const sine = Float32Array.from({ length: 44100 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100));
  const { y, ms } = through(gain, sine, 44100);
  assert.equal(ARM_SR, 48000, "GTCRN takes 16 or 48 kHz, RNNoise and AEC3 48 kHz");
  assert.equal(seen[0], 48000, "the arm saw one second at 48 kHz");
  assert.equal(y.length, sine.length);
  const rms = (a) => Math.sqrt(a.slice(2000, -2000).reduce((s, v) => s + v * v, 0) / (a.length - 4000));
  assert.ok(Math.abs(rms(y) / rms(sine) - 0.5) < 0.01, "the arm's own change survives the round trip");
  assert.ok(ms >= 0);
  const withRef = { process: (x, ref) => x.map((v, i) => v - ref[i]) };
  assert.ok(rms(through(withRef, sine, 44100, sine).y) < 1e-3, "an echo canceller gets the reference on the same clock");
});

test("a published worklet processor runs in 128-sample quanta, after its async start, one channel in and out", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "worklet-"));
  try {
    const file = path.join(dir, "proc.js");
    writeFileSync(file, `class P extends AudioWorkletProcessor {
  constructor(o) { super(); this.port.start(); this.sizes = []; this.rate = sampleRate; (async () => { await new Promise((r) => setTimeout(r, 20)); this.processor = { gain: o.processorOptions.wasmBinary.byteLength }; })(); }
  process(inputs, outputs) { this.sizes.push(inputs[0][0].length); if (!this.processor) return true; const [i, o] = [inputs[0][0], outputs[0][0]]; for (let k = 0; k < i.length; k++) o[k] = i[k] * this.processor.gain; globalThis.__lastProc = this; return true; }
  destroy() {}
}
registerProcessor("test/proc", P);`);
    writeFileSync(path.join(dir, "fake.wasm"), Buffer.alloc(3));
    const p = await workletProcessor(file, "test/proc", path.join(dir, "fake.wasm"));
    const x = Float32Array.from({ length: 300 }, (_, i) => i / 300);
    const y = p.process(x);
    assert.equal(y.length, 300);
    assert.ok(Math.abs(y[299] - (3 * 299) / 300) < 1e-6, "the processor's output, not its input, and the last partial quantum kept");
    assert.deepEqual(globalThis.__lastProc.sizes, [128, 128, 128], "fed whole quanta only after its wasm started");
    assert.equal(globalThis.__lastProc.rate, ARM_SR);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the arms' jobs: denoisers on clean, real noise at 0, 5 and 10 dB and high voices; the echo canceller on clean and the piano", () => {
  const corpus = Object.fromEntries(["demand-living", "fsd-home-events"].map((f) => [f, { cal: [1], test: [1] }]));
  const jobs = armJobs(corpus, { high: true });
  const ids = (arm) => jobs.filter((j) => j.arms.includes(arm)).map((j) => j.id);
  assert.deepEqual(ARM_SNRS, [0, 5, 10]);
  assert.deepEqual(ids("rnnoise"), ["clean", "demand-living@0", "demand-living@5", "demand-living@10", "fsd-home-events@0", "fsd-home-events@5", "fsd-home-events@10", "high:clean"]);
  assert.deepEqual(ids("aec3"), ["clean", "piano-single+0@0", "piano-single+0@10", "piano-single-12@0", "piano-single+12@0", "piano-single+2@0", "piano-loop+0@0", "piano-loop+0@10", "piano-loop-12@0", "piano-loop+12@0", "piano-loop+2@0"]);
  assert.ok(jobs.find((j) => j.id === "demand-living@5").groups.includes("family:demand-living"));
  assert.deepEqual(jobs.filter((j) => j.groups.includes("pianoUnison10")).map((j) => j.id), ["piano-single+0@10", "piano-loop+0@10"]);
  assert.deepEqual(armJobs(corpus, { high: true, arms: ["aec3"] }).filter((j) => j.groups.includes("high")), [], "no high-voice job without a denoiser");
});

/** A recording's counts with `right` of 10 notes within 45 c and the rest a semitone off. */
function noteRows(singer, right, groups, who) {
  const frames = [];
  const notes = [];
  for (let k = 0; k < 10; k++) {
    notes.push({ start: k, dur: 0.6, f0: 220 });
    for (let t = k + 0.01; t < k + 0.6; t += 0.02) frames.push({ t, ref: 220, est: k < right ? 220 : 233.08, clar: 0.9, intf: null });
  }
  return { singer, groups, counts: { shipped: trackCounts(frames.map((f) => ({ ...f, est: 220 })), notes), [who]: trackCounts(frames, notes) } };
}

test("an arm's entry: paired differences by singer, the worst family by its lower bound, and its own cost and licence", () => {
  const rows = [];
  for (const s of ["a", "b", "c", "d", "e", "f"]) {
    rows.push(noteRows(s, 10, ["clean"], "x"));
    rows.push(noteRows(s, 7, ["noise", "family:kitchen"], "x"));
    rows.push(noteRows(s, 10, ["noise", "family:bus"], "x"));
  }
  const e = armEntry("x", rows, { delayMs: 12, realTimeFactor: 0.1, licence: { ok: true }, boot: { reps: 200, seed: 7 } });
  assert.equal(e.clean.noteAcc45.point, 0, "no harm on clean");
  assert.ok(Math.abs(e.noise.noteAcc45.point - -0.15) < 1e-9, "3 of 20 noisy notes lost, every singer alike");
  assert.equal(e.noise.worstFamilyNoteWrong.family, "kitchen");
  assert.ok(Math.abs(e.noise.worstFamilyNoteWrong.lo95 - 0.3) < 1e-9, "the kitchen's wrong share rose 30 points for every singer");
  assert.deepEqual([e.cost.delayMs.point, e.cost.realTimeFactor.point, e.licence.ok], [12, 0.1, true]);
  assert.equal(e.high, null, "no high-voice rows, no high-voice entry: D4 then fails rather than passes");
  // a recording set aside for the arm (its capture slipped on every take) leaves both sides of the pairing
  const setAside = noteRows("a", 0, ["clean"], "x");
  setAside.counts.shipped = setAside.counts.x;
  delete setAside.counts.x;
  const kept = armEntry("x", [...rows, setAside], { delayMs: 12, realTimeFactor: 0.1, licence: { ok: true }, boot: { reps: 200, seed: 7 } });
  assert.equal(kept.pooled.clean.shipped.noteAcc45, 1, "the shipped detector is not scored on a recording the arm has no capture of");
  assert.equal(kept.clean.noteAcc45.point, 0, "set aside on both sides of the pairing");
  assert.equal(paired([], "x", { reps: 10, seed: 1 }), null);
  // four takes of one singer are one singer: no spread to resample
  const one = [10, 9, 8, 7].map((right) => noteRows("solo", right, ["clean"], "x"));
  const p = paired(one, "x", { reps: 200, seed: 7 });
  assert.equal(p.noteAcc45.lo95, p.noteAcc45.hi95, "an interval over one singer has no width");
});

test("each in-process arm has a licence judgement, and fetching checks the pre-registered integrity", () => {
  for (const id of [...DENOISERS, "aec3"]) assert.equal(typeof LICENCES[id].ok, "boolean", id);
  assert.equal(integrityOf(Buffer.from("abc")), "sha512-3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw==");
  const pkgs = npmPackages(registry);
  assert.deepEqual([...pkgs.keys()].sort(), ["@ennuicastr/webrtcaec3.js@0.3.0", "@jitsi/rnnoise-wasm@0.2.1", "@sapphi-red/web-noise-suppressor@0.4.2"]);
  assert.ok([...pkgs.values()].every((v) => /^sha512-[A-Za-z0-9+/]{86}==$/.test(v)));
  const dir = mkdtempSync(path.join(tmpdir(), "arms-"));
  try {
    const one = { arms: [{ id: "x", package: "@a/b@1.0.0", integrity: integrityOf(Buffer.from("the real tarball")) }] };
    const pack = (pkg, out) => (writeFileSync(path.join(out, "b.tgz"), "a tampered tarball"), path.join(out, "b.tgz"));
    assert.throws(() => fetchArms(dir, one, { pack }), /integrity .* pre-registered/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

import { trackerFrames, trackerEntry, trackerInput, TRACKER_LEVEL_DB, onFreshArm } from "../../qa/eval/arms/run-arms.mjs";
import { activeLevel } from "../../qa/eval/noise-mix.mjs";
import { pcm16Wav, alignCapture, captureSlips, EARLY_SAMPLES, takeAll, CAPTURE_TRIES, takeFault, blockMatches, MIN_MATCHED_SHARE, acceptTake } from "../../qa/eval/arms/chrome-ns.mjs";
import { secondOpinion, noteCounts, noteMetricsOf } from "../../qa/eval/noise-metrics.mjs";

test("a tracker is read at each annotation's time: its nearest frame, voiced only at its bar", () => {
  const frames = [[0.1, 220, 220, null], [0.2, 220, 220, null], [0.3, 0, null, 330]];
  const out = { t: [0, 0.096, 0.112, 0.208, 0.304], hz: [100, 221, 300, 222, 330], conf: [0.9, 0.9, 0.9, 0.4, 0.95] };
  const f = trackerFrames(frames, out, 0.5);
  assert.deepEqual(f.map((x) => x.est), [221, null, 330], "0.1 s reads the 0.096 frame, 0.2 s is below the bar, 0.3 s reads 0.304");
  assert.deepEqual(f.map((x) => [x.t, x.ref, x.intf]), [[0.1, 220, null], [0.2, 220, null], [0.3, 0, 330]], "times, labels and the interferer are the detector's");
});

test("each recording meets a fresh arm, so no result depends on what a worker ran before it", async () => {
  let built = 0;
  let freed = 0;
  const build = async () => {
    built++;
    let carried = 0; // an adaptive arm: its output depends on everything it has heard
    return { process: (x) => x.map((v) => (carried += v)), destroy: () => freed++ };
  };
  const x = Float32Array.from([1, 1, 1]);
  const first = await onFreshArm(build, (arm) => arm.process(x));
  const second = await onFreshArm(build, (arm) => arm.process(x));
  assert.deepEqual([...second], [...first], "the second recording reads as the first did");
  assert.deepEqual([built, freed], [2, 2], "one arm built and freed per recording");
  await assert.rejects(onFreshArm(build, () => { throw new Error("arm failed"); }), /arm failed/);
  assert.equal(freed, 3, "freed even when the recording fails");
});

test("a tracker hears every recording at -26 dBov, so an energy-gated voicing cannot drop a quiet singer", () => {
  const sr = 44100;
  const tone = (amp) => Float32Array.from({ length: sr }, (_, i) => (i < sr / 2 ? amp * Math.sin((2 * Math.PI * 220 * i) / sr) : 0));
  const quiet = trackerInput(tone(0.01), sr);
  const loud = trackerInput(tone(0.5), sr);
  assert.equal(quiet.length, 16000, "resampled to 16 kHz");
  for (const y of [quiet, loud]) assert.ok(Math.abs(activeLevel(y, 16000).db - TRACKER_LEVEL_DB) < 0.5, `active level ${activeLevel(y, 16000).db.toFixed(2)} dB is -26`);
  assert.ok(Math.abs(Math.max(...quiet) / Math.max(...loud) - 1) < 0.01, "34 dB apart in, the same out");
  assert.deepEqual([...trackerInput(new Float32Array(sr), sr)].slice(0, 3), [0, 0, 0], "silence stays silence, not NaN");
});

test("second opinion: a note keeps the detector's reading only when the tracker reads it within 45 cents", () => {
  const notes = [0, 1, 2].map((k) => ({ start: k, dur: 0.8, f0: 220 }));
  const mk = (ests) => notes.flatMap((n, k) => Array.from({ length: 30 }, (_, i) => ({ t: n.start + 0.06 + i * 0.02, ref: 220, est: ests[k], clar: 0.9, intf: null })));
  const det = mk([220, 233.08, 220]);
  const tracker = mk([224, 233.08, null]);
  const m = noteMetricsOf(noteCounts(secondOpinion(det, tracker, notes), notes));
  assert.equal(m.notes, 3);
  assert.ok(Math.abs(m.notMeasured - 1 / 3) < 1e-9, "the note the tracker cannot read is not measured");
  assert.equal(m.noteWrong, 0.5, "agreeing on a wrong note does not hide it: one of two measured notes is wrong");
  const alone = noteMetricsOf(noteCounts(det, notes));
  assert.ok(Math.abs(alone.noteWrong - 1 / 3) < 1e-9);
  const disagree = mk([220, 220, 220]).map((f, i) => (i >= 30 && i < 60 ? { ...f, est: 262 } : f));
  assert.ok(Math.abs(noteMetricsOf(noteCounts(secondOpinion(mk([220, 220, 220]), disagree, notes), notes)).notMeasured - 1 / 3) < 1e-9, "a disagreement of 300 c drops the note");
});

test("a tracker's entry: S2's coverage is minus the change in not-measured notes, and T3's lock is paired", () => {
  const notes = [0, 1, 2, 3].map((k) => ({ start: k, dur: 0.8, f0: 220 }));
  const frames = (ests) => notes.flatMap((n, k) => Array.from({ length: 30 }, (_, i) => ({ t: n.start + 0.06 + i * 0.02, ref: 220, est: ests[k], clar: 0.9, intf: 330 })));
  const rows = ["a", "b", "c", "d", "e"].flatMap((singer) => [
    { singer, groups: ["clean"], counts: { shipped: trackCounts(frames([220, 220, 220, 220]), notes), t: trackCounts(frames([220, 220, 220, 220]), notes), "t:second": trackCounts(frames([220, 220, 220, null]), notes) } },
    { singer, groups: ["interferer0"], counts: { shipped: trackCounts(frames([220, 330, 220, 220]), notes), t: trackCounts(frames([220, 220, 220, 220]), notes) } }
  ]);
  const e = trackerEntry("t", rows, { delayMs: 10, realTimeFactor: 0.01, licence: { ok: true }, boot: { reps: 100, seed: 7 } });
  assert.equal(e.secondOpinion.cleanCoverage.point, -0.25, "a quarter of clean notes no longer measured");
  assert.equal(e.secondOpinion.cleanCoverage.lo95, -0.25);
  assert.ok(e.interferer0.lock.point < 0, "the tracker locks less onto the interferer than the detector did");
});

test("Chromium's fake microphone gets 16-bit audio scaled only to avoid clipping, and the capture is cut at its lag", () => {
  const quiet = pcm16Wav(Float32Array.from([0.5, -0.5]), 48000);
  assert.equal(quiet.gain, 1);
  assert.equal(quiet.bytes.readInt16LE(44), Math.round(0.5 * 32767));
  const loud = pcm16Wav(Float32Array.from([1.96, -0.2]), 48000);
  assert.ok(Math.abs(loud.gain - 0.5) < 1e-6);
  assert.equal(loud.bytes.readInt16LE(44), Math.round(0.98 * 32767), "the peak lands at 0.98, not clipped");
  const r = prngA(11);
  const x = Float32Array.from({ length: 6000 }, r);
  const y = new Float32Array(9000);
  y.set(x.map((v) => v * 0.3), 1234);
  const a = alignCapture(x, y, 3000);
  assert.equal(a.lag, 1234);
  assert.equal(a.y.length, x.length);
  assert.ok(Math.abs(a.y[10] - 0.3 * x[10]) < 1e-7);
  // a capture that started 509 samples into the file (seen in Chromium): a negative lag, its missed head silent
  const late = alignCapture(x, x.subarray(509), 3000);
  assert.equal(late.lag, -509);
  assert.deepEqual([late.y[508], late.y[509], late.y[2000]], [0, x[509], x[2000]]);
  assert.ok(EARLY_SAMPLES >= 2400, "50 ms early is still found");
});

test("a capture is taken again when it slips; one that never holds is set aside and counted, never stops the run", async () => {
  const fails = { a: 0, b: 2, c: Infinity };
  const seen = { a: 0, b: 0, c: 0 };
  const take = async (f) => {
    if (seen[f]++ < fails[f]) throw new Error(`${f} slipped`);
    return { lag: 7 };
  };
  const out = await takeAll(["a", "b", "c"], take, 2);
  assert.deepEqual(out.map((r) => [r.tries, r.failed || false]), [[1, false], [3, false], [CAPTURE_TRIES, true]]);
  assert.equal(out[2].error, "c slipped");
  assert.equal(seen.c, CAPTURE_TRIES, "no take past the limit");
});

test("a capture that drops a 10 ms buffer is caught from the second it slips; a whole one, or one whose noise was removed, is not", () => {
  const sr = 48000;
  const r = prngA(5);
  const voice = Float32Array.from({ length: 8 * sr }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / sr) * (1 + 0.5 * Math.sin((2 * Math.PI * 3 * i) / sr)) + 0.05 * r());
  const noise = Float32Array.from({ length: 8 * sr }, () => 0.3 * r());
  const x = voice.map((v, i) => v + noise[i]);
  assert.deepEqual(captureSlips(x, x), [], "the mixture itself");
  assert.deepEqual(captureSlips(x, voice.map((v) => 0.8 * v)), [], "the voice alone, its noise suppressed, scaled down");
  const dropped = new Float32Array(x.length);
  dropped.set(x.subarray(0, 5 * sr));
  dropped.set(x.subarray(5 * sr + 480), 5 * sr);
  const slips = captureSlips(x, dropped);
  assert.ok(slips.length >= 1, "the dropped buffer is seen");
  assert.ok(slips.every((g) => g.sec >= 4 && g.offset === -480), `every slip is after 4 s and 480 samples early: ${JSON.stringify(slips)}`);
  assert.deepEqual(captureSlips(x, new Float32Array(x.length)), [], "an empty capture has no block that matches anywhere");
  // a suppressor's phase changes move single blocks to a neighbouring pitch period, never two in a row by the same amount
  const scattered = Float32Array.from(x);
  for (const [sec, by] of [[1, 240], [3, 237], [4, 120], [5, -300]]) scattered.set(x.subarray(sec * sr + 2400 + by, (sec + 1) * sr + 2400 + by), sec * sr + 2400);
  const seen = captureSlips(x, scattered);
  assert.deepEqual(seen, [], `single blocks off by different amounts are not a slip: ${JSON.stringify(seen)}`);
  // a held note: several seconds a pitch period (243 samples) off, every take alike; not whole buffers, so not a slip
  const held = (by) => {
    const y = Float32Array.from(x);
    y.set(x.subarray(3 * sr + by, 8 * sr), 3 * sr);
    return captureSlips(x, y);
  };
  assert.deepEqual(held(243), [], "a held note's period is not a slip");
  assert.ok(held(256).length >= 2 && held(256).every((g) => g.offset === -256), "two render quanta lost from 3 s on is one");
});

test("a take that matches the mixture nowhere is refused, though it has no slip to find; a suppressed or a whole take is scored", () => {
  const sr = 48000;
  const r = prngA(9);
  // breathy syllables: no stretch repeats, so a take shifted by any amount matches nothing (a pure tone would match itself a period on)
  const voice = Float32Array.from({ length: 10 * sr }, (_, i) => (0.6 + 0.4 * Math.sin((2 * Math.PI * 3 * i) / sr)) * r());
  const noise = Float32Array.from({ length: 10 * sr }, () => 0.3 * r());
  const x = voice.map((v, i) => v + noise[i]);
  assert.equal(takeFault(x, x), null, "the mixture itself");
  assert.equal(takeFault(x, voice.map((v) => 0.7 * v)), null, "the voice with its noise removed is a real take");
  // a take aligned 300 ms off (a start later than the lag search), or one that recorded silence
  const off = new Float32Array(x.length);
  off.set(x.subarray(Math.round(0.3 * sr)));
  assert.deepEqual(captureSlips(x, off), [], "the slip check alone passes it: no block matches, so none slips");
  assert.match(takeFault(x, off), /^only 0 of its 9 sounding seconds match the file, under the 25 % a take needs: it is misaligned or broken$/);
  assert.match(takeFault(x, new Float32Array(x.length)), /^only 0 of its \d+ sounding seconds match/, "a take of silence");
  // half the take is the voice and half silence: still a real take, as a 0 dB take that kept 54 % was
  const half = Float32Array.from(x);
  half.fill(0, 5 * sr);
  const m = blockMatches(x, half);
  assert.ok(m.matched.length >= MIN_MATCHED_SHARE * m.sounding && m.matched.length < m.sounding, `${m.matched.length} of ${m.sounding}`);
  assert.equal(takeFault(x, half), null);
  // a slip is still caught, and named
  const dropped = new Float32Array(x.length);
  dropped.set(x.subarray(0, 5 * sr));
  dropped.set(x.subarray(5 * sr + 480), 5 * sr);
  assert.match(takeFault(x, dropped), /^the capture slipped at .* by -480/);
  // what a take goes through after Chromium: aligned, then refused with its file named, so takeAll takes it again
  const late = new Float32Array(x.length + 900);
  late.set(x, 900);
  assert.equal(acceptTake("babble@0__vocadito_7.wav", x, late, 4800).lag, 900);
  assert.throws(() => acceptTake("babble@0__vocadito_7.wav", x, new Float32Array(x.length), 4800), /^Error: babble@0__vocadito_7\.wav: only 0 of its \d+ sounding seconds match the file.*; taken again, at most \d+ times$/);
});
