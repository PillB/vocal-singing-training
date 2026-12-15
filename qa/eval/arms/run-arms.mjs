#!/usr/bin/env node
/**
 * The arms against the shipped detector on the test fold, paired, with
 * singer-clustered intervals, scored by the pre-registered criteria
 * (docs/eval/NOISE-BENCHMARK-PLAN.md section 7, docs/eval/noise-arms.v1.json).
 *
 * A denoiser or the echo canceller transforms the mixture; the shipped
 * detector then reads it, frame by frame, exactly as it reads the mixture
 * without it. Each arm's own delay is measured on the clean recordings
 * (cross-correlation, the median over recordings) and compensated before
 * scoring; the delay itself is criterion D5.
 *
 *   node qa/eval/arms/fetch-arms.mjs --out .arms
 *   node qa/eval/arms/run-arms.mjs --data <vocadito> --corpus <built corpus> --arms-dir .arms \
 *        --report docs/eval/noise-benchmark.json [--arms gtcrn,speex,rnnoise,aec3,swiftf0,pesto] [--workers 4] \
 *        [--python .venv-arms/bin/python]   # the second trackers' environment (qa/eval/requirements-arms.txt)
 *
 * Writes report.arms.<id> into the report and prints each arm's verdict.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { loadSinging, loadHigh, loadCorpus, mixFor, liveFrames, selectTracks, hasFamily, REAL_FAMILIES, PIANO_INTERVALS, SR, VOCALSET_TRACKERS, reportJson } from "../noise-benchmark.mjs";
import { shippedDetector, readWav } from "../pitch-benchmark.mjs";
import { trackCounts, bySinger, singerBootstrap, addTrackCounts, allMetricsOf, secondOpinion } from "../noise-metrics.mjs";
import { resample, activeLevel } from "../noise-mix.mjs";
import { armVerdict } from "../noise-arms.mjs";
import { workletProcessor, rnnoise, aec3, measureDelay, advance, through, floatWav } from "./runtime.mjs";
import { pcm16Wav, captureAll } from "./chrome-ns.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
const REGISTRY = path.join(ROOT, "docs/eval/noise-arms.v1.json");

/** The noise levels D2 and D3 pool (plan section 7). */
export const ARM_SNRS = [0, 5, 10];
export const DENOISERS = ["gtcrn", "speex", "rnnoise"];
export const TRACKERS = ["swiftf0", "pesto"];
/** Arms measured in Chromium itself (qa/eval/arms/chrome-ns.mjs). */
export const BROWSER_ARMS = ["chrome-ns"];
/** Each tracker's voicing bar: SwiftF0's documented 0.5; PESTO documents none, so 0.5, fixed before any result (plan section 11). */
export const TRACKER_VOICED = { swiftf0: 0.5, pesto: 0.5 };
/** Look-ahead the package documents (ms): SwiftF0's stream makes a frame final 176 ms after it. The larger of this and the measured one is the delay. */
export const DOCUMENTED_LOOKAHEAD_MS = { swiftf0: 176, pesto: 0 };
const NSP = "@sapphi-red/web-noise-suppressor@0.4.2";

/** How to build each in-process arm from its unpacked package. */
const BUILDERS = {
  gtcrn: (d) => workletProcessor(path.join(d[NSP], "dist/gtcrn/workletProcessor.js"), "@sapphi-red/web-noise-suppressor/gtcrn", path.join(d[NSP], "dist/gtcrn.wasm")),
  speex: (d) => workletProcessor(path.join(d[NSP], "dist/speex/workletProcessor.js"), "@sapphi-red/web-noise-suppressor/speex", path.join(d[NSP], "dist/speex.wasm")),
  rnnoise: (d) => rnnoise(d["@jitsi/rnnoise-wasm@0.2.1"]),
  aec3: (d) => aec3(d["@ennuicastr/webrtcaec3.js@0.3.0"])
};

/**
 * The jobs: each a mixture condition on the test fold, the criteria groups
 * its recordings count toward, and the arms that run on it. Denoisers: clean,
 * the real families at 0, 5 and 10 dB, VocalSet clean. The echo canceller:
 * clean, every piano family at 0 dB, the unison piano at +10 dB.
 */
export function armJobs(corpus, { high = false, arms = [...DENOISERS, "aec3"] } = {}) {
  const den = arms.filter((a) => DENOISERS.includes(a) || BROWSER_ARMS.includes(a));
  const trk = arms.filter((a) => TRACKERS.includes(a));
  const echo = arms.filter((a) => a === "aec3");
  const jobs = [{ id: "clean", family: "clean", groups: ["clean"], arms: [...den, ...echo, ...trk] }];
  for (const family of REAL_FAMILIES.filter((f) => hasFamily(corpus, f))) {
    for (const snrDb of ARM_SNRS) jobs.push({ id: `${family}@${snrDb}`, family, snrDb, groups: ["noise", `family:${family}`], arms: [...den, ...trk] });
  }
  if (high) jobs.push({ id: "high:clean", family: "clean", set: "high", groups: ["high"], arms: [...den, ...trk] });
  jobs.push({ id: "second-singer@0", family: "second-singer", snrDb: 0, groups: ["interferer0"], arms: trk });
  for (const mode of ["single", "loop"]) {
    for (const iv of PIANO_INTERVALS) {
      const family = `piano-${mode}${iv >= 0 ? "+" : ""}${iv}`;
      jobs.push({ id: `${family}@0`, family, snrDb: 0, groups: ["piano0", "interferer0"], arms: [...echo, ...trk] });
      if (iv === 0) jobs.push({ id: `${family}@10`, family, snrDb: 10, groups: ["pianoUnison10"], arms: echo });
    }
  }
  return jobs.filter((j) => j.arms.length);
}

/* ---------- one job, in a worker ---------- */

/**
 * `fn` on a newly built arm, which is then freed: each recording is its own
 * session and starts from the arm's initial state, so no result depends on
 * which recordings a worker happened to process before it.
 */
export async function onFreshArm(build, fn) {
  const arm = await build();
  try {
    return fn(arm);
  } finally {
    arm.destroy?.();
  }
}

/** One recording of a job: the shipped detector's counts and each in-process arm's, plus what the trackers and the browser need. */
async function recordingCounts(job, t, set, { corpus, stride, delays, dirs, wavDir, ms }) {
  const mix = mixFor(job, t, corpus, set);
  const shipped = liveFrames(mix.x, t.ann, shippedDetector(), { stride, at: mix.at });
  const counts = { shipped: trackCounts(shipped, t.notesA1) };
  const wav = job.arms.some((a) => TRACKERS.includes(a)) ? dumpForTrackers(wavDir, job, t, mix.x) : null;
  const browser = job.arms.some((a) => BROWSER_ARMS.includes(a)) ? dumpForBrowser(wavDir, job, t, mix.x) : null;
  for (const a of job.arms.filter((x) => BUILDERS[x])) {
    const out = await onFreshArm(() => BUILDERS[a](dirs), (arm) => through(arm, mix.x, SR, a === "aec3" ? mix.ref || new Float32Array(mix.x.length) : null));
    ms[a] += out.ms;
    counts[a] = trackCounts(liveFrames(advance(out.y, delays[a] || 0), t.ann, shippedDetector(), { stride, at: mix.at }), t.notesA1);
  }
  return { id: t.id, singer: t.singer, counts, ...(browser ? { browser } : {}), ...(wav ? { wav, frames: shipped.map((f) => [f.t, f.ref, f.est, f.intf]), notes: t.notesA1 } : {}) };
}

async function workerMain() {
  const { data, corpusDir, trackers, stride, quick, jobs, dirs, delays, wavDir, capDir } = workerData;
  const corpus = corpusDir ? loadCorpus(corpusDir) : {};
  const test = (list) => selectTracks(list, quick).filter((t) => t.fold === "test");
  const tracks = test(loadSinging(data));
  const high = jobs.some((j) => j.set === "high") ? test(loadHigh(corpusDir, trackers)) : [];
  for (const job of jobs) {
    if (job.kind === "score-browser") {
      parentPort.postMessage({ id: job.id, counts: scoreCaptures(job, job.set === "high" ? high : tracks, capDir, stride) });
      continue;
    }
    if (job.kind === "delay") {
      const lags = [];
      for (const t of tracks) lags.push(await onFreshArm(() => BUILDERS[job.arm](dirs), (arm) => measureDelay(t.x, through(arm, t.x, SR, job.arm === "aec3" ? new Float32Array(t.x.length) : null).y, Math.round(0.2 * SR)).lag));
      parentPort.postMessage({ id: job.id, delays: lags });
      continue;
    }
    const set = job.set === "high" ? high : tracks;
    const ms = Object.fromEntries(job.arms.map((a) => [a, 0]));
    const perTrack = [];
    for (const t of set) perTrack.push(await recordingCounts(job, t, set, { corpus, stride, delays, dirs, wavDir, ms }));
    parentPort.postMessage({ id: job.id, perTrack, ms, sec: set.reduce((s, t) => s + t.x.length / SR, 0) });
  }
}

/** The active level (P.56) a tracker's input is scaled to. */
export const TRACKER_LEVEL_DB = -26;

/**
 * A mixture as a tracker reads it: 16 kHz, scaled to an active level of
 * -26 dBov. PESTO's voicing is a classifier on the input's energy, so its
 * 0.5 bar is a level gate: at Vocadito's own levels it drops most notes of
 * its quieter singers (amendment 13). A live use would need a gain stage
 * to deliver this level; both trackers get it, the detector does not.
 */
export function trackerInput(x, sr = SR) {
  const y = resample(x, sr, 16000);
  const { db } = activeLevel(y, 16000);
  const g = Number.isFinite(db) ? 10 ** ((TRACKER_LEVEL_DB - db) / 20) : 1;
  return y.map((v) => v * g);
}

/** A mixture as the trackers read it: a float WAV of trackerInput, in one of four folders (one tracker process each). */
function dumpForTrackers(dir, job, t, x) {
  const name = `${job.id}__${t.id}`.replace(/[^\w.@+-]+/g, "_") + ".wav";
  const part = path.join(dir, `part${[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 4}`);
  mkdirSync(part, { recursive: true });
  writeFileSync(path.join(part, name), floatWav(trackerInput(x), 16000));
  return name;
}

/** A mixture as Chromium's fake microphone plays it: 16-bit PCM at 48 kHz, scaled down only if it would clip. */
function dumpForBrowser(dir, job, t, x) {
  const name = `${job.id}__${t.id}`.replace(/[^\w.@+-]+/g, "_") + ".wav";
  mkdirSync(path.join(dir, "browser"), { recursive: true });
  const { bytes, gain } = pcm16Wav(resample(x, SR, 48000), 48000);
  writeFileSync(path.join(dir, "browser", name), bytes);
  return { name, gain };
}

/** Each recording's counts from its aligned capture, back at 44.1 kHz and at its mixture's level. */
function scoreCaptures(job, set, capDir, stride) {
  const out = {};
  for (const t of set) {
    const name = job.names[t.id];
    if (!name) continue;
    const y48 = readWav(path.join(capDir, name.name)).x.map((v) => v / name.gain);
    const y = resample(y48, 48000, SR).subarray(0, t.x.length);
    out[t.id] = trackCounts(liveFrames(y, t.ann, shippedDetector(), { stride }), t.notesA1);
  }
  return out;
}

if (!isMainThread && workerData?.jobs) workerMain();

function runJobs(jobs, opts) {
  const lists = Array.from({ length: opts.workers }, () => []);
  jobs.forEach((j, i) => lists[i % opts.workers].push(j));
  const out = new Map();
  return Promise.all(
    lists.filter((l) => l.length).map(
      (list) =>
        new Promise((resolve, reject) => {
          const w = new Worker(fileURLToPath(import.meta.url), { workerData: { ...opts, jobs: list } });
          w.on("message", (m) => {
            out.set(m.id, m);
            process.stderr.write(`  ${out.size} of ${jobs.length} jobs (${m.id})\n`);
          });
          w.on("error", reject);
          w.on("exit", (code) => (code ? reject(new Error(`worker exited ${code}`)) : resolve()));
        })
    )
  ).then(() => out);
}

/* ---------- metrics and verdicts ---------- */

const KEYS = ["noteAcc45", "noteAcc15", "noteWrong", "notMeasured", "longNoteVR", "RPA", "VR", "VFA", "gross", "medianAbsCents", "verdict", "lock"];

/** singerBootstrap's interval names as the registry's bounds name them, for the keys kept. */
function bounds(b) {
  return Object.fromEntries(KEYS.filter((k) => b[k]).map((k) => [k, { point: b[k].point, lo95: b[k].lo, hi95: b[k].hi, lo99: b[k].lo99, hi99: b[k].hi99 }]));
}

/** The arm-minus-shipped difference over the recordings of `rows`, singers resampled together. */
export function paired(rows, arm, boot) {
  if (!rows.length) return null;
  const base = bySinger(rows.map((r) => ({ singer: r.singer, counts: r.counts.shipped })));
  const alt = bySinger(rows.map((r) => ({ singer: r.singer, counts: r.counts[arm] })));
  return bounds(singerBootstrap(base, alt, boot));
}

/** Pooled values (not differences) of `who` over `rows`, for the card. */
function pooled(rows, who) {
  if (!rows.length) return null;
  const m = allMetricsOf(addTrackCounts(rows.map((r) => r.counts[who])));
  return Object.fromEntries(KEYS.map((k) => [k, m[k]]));
}

/**
 * One arm's report entry from its jobs' recordings (`rows`: { group,
 * singer, counts: { shipped, [arm] } }), in the shape the criteria read.
 */
export function armEntry(arm, rows, { delayMs, realTimeFactor, licence, boot }) {
  const of = (g) => rows.filter((r) => r.groups.includes(g) && r.counts[arm]);
  const families = [...new Set(rows.flatMap((r) => r.groups.filter((g) => g.startsWith("family:"))))];
  const byFamily = families.map((f) => ({ family: f.slice(7), ...paired(of(f), arm, boot)?.noteWrong })).filter((f) => f.point != null);
  const worst = byFamily.sort((a, b) => b.lo95 - a.lo95)[0] || null;
  const piano0 = paired(of("piano0"), arm, boot);
  const lockBase = pooled(of("piano0"), "shipped")?.lock;
  const lockArm = pooled(of("piano0"), arm)?.lock;
  return {
    clean: paired(of("clean"), arm, boot),
    noise: paired(of("noise"), arm, boot) ? { ...paired(of("noise"), arm, boot), worstFamilyNoteWrong: worst } : null,
    high: paired(of("high"), arm, boot),
    piano0: piano0 ? { ...piano0, lockRel: lockBase > 0 ? { point: lockArm / lockBase - 1 } : null } : null,
    pianoUnison10: paired(of("pianoUnison10"), arm, boot),
    cost: { delayMs: { point: delayMs }, realTimeFactor: { point: realTimeFactor } },
    licence,
    pooled: Object.fromEntries(["clean", "noise", "high", "piano0", "pianoUnison10"].map((g) => [g, of(g).length ? { shipped: pooled(of(g), "shipped"), arm: pooled(of(g), arm) } : null]))
  };
}

/** The nearest tracker frame to each of the detector's frame times, voiced at the tracker's bar. */
export function trackerFrames(frames, out, bar) {
  let j = 0;
  return frames.map(([t, ref, , intf]) => {
    while (j + 1 < out.t.length && Math.abs(out.t[j + 1] - t) <= Math.abs(out.t[j] - t)) j++;
    const ok = out.t.length && out.conf[j] >= bar && out.hz[j] > 0;
    return { t, ref, est: ok ? out.hz[j] : null, clar: null, intf };
  });
}

/** A recording's counts for a tracker used instead of the detector, and as its second opinion after each note. */
export function trackerCounts(p, tracker, out, bar) {
  const shipped = p.frames.map(([t, ref, est, intf]) => ({ t, ref, est, clar: null, intf }));
  const tf = trackerFrames(p.frames, out, bar);
  return { [tracker]: trackCounts(tf, p.notes), [`${tracker}:second`]: trackCounts(secondOpinion(shipped, tf, p.notes), p.notes) };
}

/**
 * A second tracker's entry: armEntry's (used instead of the detector), its
 * lock onto a second singer or the piano at 0 dB (T3), and the
 * second-opinion use: the wrong share of measured notes under noise (S1) and
 * the share of clean notes still measured (S2), both against the detector alone.
 */
export function trackerEntry(arm, rows, opts) {
  const e = armEntry(arm, rows, opts);
  const of = (g) => rows.filter((r) => r.groups.includes(g) && r.counts[arm]);
  const second = `${arm}:second`;
  const noise = paired(of("noise"), second, opts.boot);
  const clean = paired(of("clean"), second, opts.boot);
  const nm = clean?.notMeasured;
  return {
    ...e,
    interferer0: paired(of("interferer0"), arm, opts.boot),
    secondOpinion: { noiseNoteWrong: noise?.noteWrong ?? null, cleanCoverage: nm ? { point: -nm.point, lo95: -nm.hi95, hi95: -nm.lo95 } : null, noise, clean }
  };
}

/** Run trackers.py on each folder at once; the merged { files, seconds, audioSeconds, lookaheadMs }. */
async function runTrackers(python, wavDir) {
  const parts = ["part0", "part1", "part2", "part3"].filter((p) => existsSync(path.join(wavDir, p)));
  const outs = await Promise.all(
    parts.map(
      (p, i) =>
        new Promise((resolve, reject) => {
          const out = path.join(wavDir, `${p}.json`);
          const args = ["-I", path.join(HERE, "trackers.py"), "--wavs", path.join(wavDir, p), "--out", out, ...(i === 0 ? ["--lookahead"] : [])];
          spawn(python, args, { stdio: ["ignore", "ignore", "inherit"] }).on("close", (code) => (code ? reject(new Error(`trackers.py exited ${code}`)) : resolve(JSON.parse(readFileSync(out, "utf8")))));
        })
    )
  );
  const merged = { files: {}, seconds: {}, audioSeconds: 0, lookaheadMs: outs[0]?.lookaheadMs || {} };
  for (const o of outs) {
    Object.assign(merged.files, o.files);
    merged.audioSeconds += o.audioSeconds;
    for (const [k, v] of Object.entries(o.seconds)) merged.seconds[k] = (merged.seconds[k] || 0) + v;
  }
  return merged;
}

/** The registry's licence judgement per arm (plan section 7, D6). */
export const LICENCES = {
  gtcrn: { ok: true, note: "MIT (package, GTCRN model and code); pffft BSD-style" },
  speex: { ok: true, note: "MIT (package); speexdsp BSD-3-Clause" },
  rnnoise: { ok: true, note: "Apache-2.0 (Jitsi's build); rnnoise BSD-3-Clause" },
  aec3: { ok: true, note: "BSD-3-Clause (WebRTC), Apache-2.0 components, 0BSD glue" },
  swiftf0: { ok: true, note: "MIT (code and bundled ONNX model)" },
  pesto: { ok: true, conditional: true, note: "LGPL-3.0 (code and bundled MIR-1K checkpoint): compatible only if its source ships with it and it stays a separately loaded module a user can replace (LGPL-3.0 section 4); MIR-1K's own terms to be read before any weights ship" },
  "chrome-ns": { ok: true, note: "a browser feature: nothing is shipped" }
};

function parseArgs(argv) {
  const a = { stride: 2, workers: Math.max(1, Math.min(4, os.cpus().length)), arms: [...DENOISERS, "aec3", ...TRACKERS].join(","), quick: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--quick") a.quick = true;
    else if (argv[i].startsWith("--")) a[argv[i].slice(2)] = argv[++i];
  }
  return { ...a, stride: Number(a.stride), workers: Number(a.workers), arms: a.arms.split(",") };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const registry = JSON.parse(readFileSync(REGISTRY, "utf8"));
  const dirs = JSON.parse(readFileSync(path.join(args["arms-dir"], "dirs.json"), "utf8"));
  const corpus = args.corpus ? loadCorpus(args.corpus) : {};
  const trackers = existsSync(VOCALSET_TRACKERS) ? VOCALSET_TRACKERS : null;
  const jobs = armJobs(corpus, { high: !!(trackers && corpus.vocalsetHigh), arms: args.arms });
  const opts = { data: args.data, corpusDir: args.corpus, trackers, stride: args.stride, quick: args.quick, workers: args.workers, dirs };
  const t0 = performance.now();
  const delays = await armDelays(args.arms.filter((a) => BUILDERS[a]), opts);
  const wavDir = mkdtempSync(path.join(os.tmpdir(), "arm-wavs-"));
  const results = await runJobs(jobs, { ...opts, delays, wavDir });
  const trk = args.arms.filter((a) => TRACKERS.includes(a));
  const tout = trk.length ? await runTrackers(args.python || ".venv/bin/python", wavDir) : null;
  const bout = args.arms.includes("chrome-ns") ? await runBrowser(jobs, results, wavDir, { ...opts, parallel: Number(args.browsers || 8) }) : null;
  rmSync(wavDir, { recursive: true, force: true });
  const boot = { reps: args.quick ? 200 : 2000, seed: 7 };
  const report = existsSync(args.report) ? JSON.parse(readFileSync(args.report, "utf8")) : {};
  report.arms ||= {};
  for (const arm of args.arms) {
    const armJobsOf = jobs.filter((j) => j.arms.includes(arm));
    const rows = armJobsOf.flatMap((j) => results.get(j.id).perTrack.map((p) => ({ ...p, groups: j.groups, counts: countsFor(arm, j, p, tout, bout) })));
    report.arms[arm] = reportFor(arm, rows, { armJobsOf, results, delays, tout, bout, boot, args });
    const v = armVerdict(registry.arms.find((x) => x.id === arm), registry, report);
    console.log(`${arm}: ${v.verdict}${v.failed.length ? ` (${v.failed.join("; ")})` : ""}`);
  }
  report.armsMinutes = Math.round((performance.now() - t0) / 600) / 100;
  writeFileSync(args.out || args.report, reportJson(report));
}

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

/** The lowest of a list, or null when it is empty (Math.min of nothing is Infinity, which would pass any floor). */
export const lowest = (a) => (a.length ? Math.min(...a) : null);

/** Each in-process arm's own delay: the median over the clean test recordings (samples at SR). */
async function armDelays(transforms, opts) {
  const runs = await runJobs(transforms.map((arm) => ({ id: `delay:${arm}`, kind: "delay", arm, arms: [arm] })), { ...opts, delays: {} });
  const delays = Object.fromEntries(transforms.map((a) => [a, median(runs.get(`delay:${a}`).delays)]));
  console.log("delays (ms):", Object.fromEntries(Object.entries(delays).map(([a, d]) => [a, ((d / SR) * 1000).toFixed(1)])));
  return delays;
}

function reportFor(arm, rows, { armJobsOf, results, delays, tout, bout, boot, args }) {
  if (TRACKERS.includes(arm)) return trackerReport(arm, rows, tout, boot, args);
  if (BROWSER_ARMS.includes(arm)) return browserReport(arm, rows, bout, boot, args);
  return transformReport(arm, rows, armJobsOf, results, delays, boot, args);
}

/** A recording's counts with the arm's own, wherever the arm ran. */
function countsFor(arm, job, p, tout, bout) {
  if (TRACKERS.includes(arm) && tout) return { ...p.counts, ...trackerCounts(p, arm, tout.files[p.wav][arm], TRACKER_VOICED[arm]) };
  if (BROWSER_ARMS.includes(arm) && bout) return { ...p.counts, [arm]: bout.counts.get(job.id)?.[p.id] };
  return p.counts;
}

/** The suppressor's own delay: NS-on lag minus NS-off lag per clean recording, both takes whole. */
function lagDiffsMs(on, off, clean) {
  return clean.map(([, k], i) => (on[k].failed || off[i].failed ? null : ((on[k].lag - off[i].lag) / 48000) * 1000)).filter((d) => d != null);
}

/** Chromium's CPU with NS on minus off over the takes that were whole, per second of audio; null when none was. */
function nsRealTimeFactor(cpuOn, cpuOff) {
  const ok = cpuOn.map((c, i) => [c, cpuOff[i]]).filter(([a, b]) => !a.failed && !b.failed);
  if (!ok.length) return null;
  const sum = (k, j) => ok.reduce((s, pair) => s + pair[j][k], 0);
  return Math.max(0, sum("cpuSec", 0) - sum("cpuSec", 1)) / sum("audioSec", 0);
}

/**
 * Chrome's noise suppression: every dumped mixture captured through
 * Chromium (NS on), the clean ones also with NS off for the baseline lag,
 * a few clean ones one at a time for the CPU cost, then scored in workers.
 * A recording whose capture still slipped after every take is left out of
 * both sides of the comparison and counted (alignment.unverified).
 */
async function runBrowser(jobs, results, wavDir, opts) {
  const capDir = path.join(wavDir, "captured");
  mkdirSync(capDir, { recursive: true });
  const items = jobs.filter((j) => j.arms.includes("chrome-ns")).flatMap((j) => results.get(j.id).perTrack.filter((p) => p.browser).map((p) => ({ job: j, p })));
  const files = items.map(({ p }) => ({ wav: path.join(wavDir, "browser", p.browser.name), out: path.join(capDir, p.browser.name) }));
  const on = await captureAll(files, { ns: true, parallel: opts.parallel });
  const clean = items.map((it, k) => [it, k]).filter(([it]) => it.job.id === "clean");
  const off = await captureAll(clean.map(([it]) => ({ wav: path.join(wavDir, "browser", it.p.browser.name), out: path.join(wavDir, `off-${it.p.browser.name}`) })), { ns: false, parallel: opts.parallel });
  const lagDiff = lagDiffsMs(on, off, clean);
  const few = clean.slice(0, 3).map(([it]) => ({ wav: path.join(wavDir, "browser", it.p.browser.name), out: path.join(wavDir, "cpu.wav") }));
  const [cpuOn, cpuOff] = [await captureAll(few, { ns: true, parallel: 1 }), await captureAll(few, { ns: false, parallel: 1 })];
  const lost = new Set(items.filter((_, k) => on[k].failed).map(({ p }) => p.browser.name));
  const kept = (perTrack) => Object.fromEntries(perTrack.filter((p) => p.browser && !lost.has(p.browser.name)).map((p) => [p.id, p.browser]));
  const scoreJobs = jobs.filter((j) => j.arms.includes("chrome-ns")).map((j) => ({ ...j, id: `score:${j.id}`, kind: "score-browser", names: kept(results.get(j.id).perTrack) }));
  const scored = await runJobs(scoreJobs, { ...opts, capDir });
  const whole = (list) => list.filter((x) => !x.failed);
  return {
    counts: new Map(jobs.filter((j) => j.arms.includes("chrome-ns")).map((j) => [j.id, scored.get(`score:${j.id}`).counts])),
    delayMs: median(lagDiff),
    lagDiffMs: { min: Math.min(...lagDiff), max: Math.max(...lagDiff) },
    realTimeFactor: nsRealTimeFactor(cpuOn, cpuOff),
    alignment: { minR: lowest(whole(on).map((x) => x.r)), medianR: median(whole(on).map((x) => x.r)), offMinR: lowest(whole(off).map((x) => x.r)), offFailed: off.length - whole(off).length, retakes: [...on, ...off].reduce((n, x) => n + x.tries - 1, 0), captures: on.length + off.length, unverified: [...lost] },
    settings: whole(on)[0]?.settings
  };
}

function browserReport(arm, rows, bout, boot, args) {
  const entry = armEntry(arm, rows, { delayMs: bout.delayMs, realTimeFactor: bout.realTimeFactor, licence: LICENCES[arm], boot });
  return { ...entry, method: { fold: "test", stride: args.stride, runAs: "Chromium's fake capture device, getUserMedia noiseSuppression true (echoCancellation and autoGainControl false), recorded by an AudioWorklet at 48 kHz, aligned by cross-correlation; a capture that slips a buffer is taken again", delayMs: "NS-on capture lag minus NS-off, median over the clean recordings", lagDiffMs: bout.lagDiffMs, realTimeFactor: "Chromium CPU seconds with NS on minus off, over three clean recordings, per second of audio", alignment: bout.alignment, settings: bout.settings } };
}

function transformReport(arm, rows, armJobsOf, results, delays, boot, args) {
  const [ms, sec] = armJobsOf.reduce(([m, s], j) => [m + results.get(j.id).ms[arm], s + results.get(j.id).sec], [0, 0]);
  const entry = armEntry(arm, rows, { delayMs: (delays[arm] / SR) * 1000, realTimeFactor: ms / 1000 / sec, licence: LICENCES[arm], boot });
  return { ...entry, method: { fold: "test", stride: args.stride, delayCompensatedSamples: delays[arm], runAs: arm === "aec3" ? "wasm in Node, the piano as reference" : "published worklet or wasm, in Node, at 48 kHz" } };
}

function trackerReport(arm, rows, tout, boot, args) {
  const measured = tout.lookaheadMs[arm];
  const delayMs = measured == null ? null : Math.max(measured, DOCUMENTED_LOOKAHEAD_MS[arm]);
  const entry = trackerEntry(arm, rows, { delayMs, realTimeFactor: tout.seconds[arm] / tout.audioSeconds, licence: LICENCES[arm], boot });
  return { ...entry, method: { fold: "test", stride: args.stride, voicedAt: TRACKER_VOICED[arm], inputLevelDb: TRACKER_LEVEL_DB, lookaheadMeasuredMs: measured, lookaheadDocumentedMs: DOCUMENTED_LOOKAHEAD_MS[arm], runAs: "its Python package at 16 kHz, each frame read at the annotation's time (its look-ahead is the delay)" } };
}

if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
