#!/usr/bin/env node
/**
 * Pitch benchmark on real, labelled singing: the shipped detector
 * (VTPitchUtils.detectPitch through the practice engine's gate) against
 * human-corrected F0 annotations, with clustered-bootstrap 95 % intervals,
 * breakdowns, a noise sweep, a latency-alignment comparison, stage ablations
 * and a voicing-threshold sweep. Everything the unit tests on synthetic
 * voices (tests/node/pitch-voices.test.mjs) cannot say: how the detector
 * does on real people.
 *
 * Data: Vocadito (Bittner, Pasalo, Bosch, Meseguer-Brocal & Rubinstein
 * 2021, CC BY 4.0, zenodo.org/records/5578807): 40 excerpts of solo singing,
 * 7 languages, 29 singers of mixed training, phone and other consumer
 * microphones, F0 every 256 samples at 44.1 kHz. It is not committed; the
 * nightly workflow (.github/workflows/pitch-benchmark.yml) downloads it
 * and checks its SHA-256.
 *
 *   node qa/eval/pitch-benchmark.mjs --data <vocadito dir> [--out report.json]
 *        [--gate docs/eval/pitch-benchmark-vocadito.json] [--headline-only | --quick]
 *        [--dump est.json] [--stride 1] [--extra-stride 2] [--devices]
 *
 * --headline-only: every recording, the headline condition only (what the
 * gate compares; about two minutes). --quick: the first eight recordings,
 * headline only (a local smoke run). Otherwise also the live alignment, the
 * noise sweep, plain YIN, the stage ablations and the voicing-threshold
 * sweep, every frame for the headline and every --extra-stride'th frame for
 * the rest. The full run also runs every corruption in qa/eval/degrade.cjs
 * (telephone band, narrowband call, clipping, rooms, automatic gain, lost
 * packets) into report.device; --devices adds just those rows to a quick or
 * headline-only run. They are reported, not gated, until a nightly run has
 * measured them (docs/eval/PITCH-DETECTOR-MODEL-CARD.md, "Devices and rooms").
 * --gate fails (exit 1) when a headline metric is worse than the committed
 * baseline by more than its tolerance (qa/eval/pitch-metrics.mjs DEFAULT_GATE).
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
import { countFrames, addCounts, metricsOf, bootstrapCI, gateBreaches, prng, pairedDeltaCI, falseAlarmsByDistance } from "./pitch-metrics.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** What a phone, a call or a room does to the voice (qa/eval/degrade.cjs; the model card's "Devices and rooms"). */
const DEGRADE = createRequire(import.meta.url)("./degrade.cjs");
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");

/* ---------- audio and annotations ---------- */

/** PCM 16/24-bit or 32-bit float WAV to mono Float32 in [-1, 1]. */
export function readWav(file) {
  const b = readFileSync(file);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error(`${file}: not a WAV file`);
  let fmt = null;
  for (let p = 12; p + 8 <= b.length; ) {
    const id = b.toString("ascii", p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === "fmt ") fmt = { format: b.readUInt16LE(p + 8), ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === "data") return { sr: fmt.sr, x: decodePcm(b.subarray(p + 8, p + 8 + size), fmt) };
    p += 8 + size + (size & 1);
  }
  throw new Error(`${file}: no data chunk`);
}

function sampleReader(fmt) {
  if (fmt.format === 3 && fmt.bits === 32) return (d, o) => d.readFloatLE(o);
  if (fmt.bits === 16) return (d, o) => d.readInt16LE(o) / 32768;
  if (fmt.bits === 24) return (d, o) => d.readIntLE(o, 3) / 8388608;
  throw new Error(`unsupported WAV: format ${fmt.format}, ${fmt.bits} bits`);
}

function decodePcm(d, fmt) {
  const get = sampleReader(fmt);
  const step = fmt.bits / 8;
  const n = Math.floor(d.length / (step * fmt.ch));
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < fmt.ch; c++) s += get(d, (i * fmt.ch + c) * step);
    x[i] = s / fmt.ch;
  }
  return x;
}

/** "t,f0" lines (no header) to [{ t, f0 }]. */
export function readF0Csv(file) {
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((l) => /^\s*[\d.]/.test(l))
    .map((l) => {
      const [t, f0] = l.split(",").map(Number);
      return { t, f0: f0 > 0 ? f0 : 0 };
    });
}

/** Vocadito's layout: Audio/vocadito_N.wav, Annotations/F0/vocadito_N_f0.csv, vocadito_metadata.csv. */
export function loadVocadito(dir) {
  const meta = readFileSync(path.join(dir, "vocadito_metadata.csv"), "utf8").trim().split(/\r?\n/).slice(1);
  return meta.map((line) => {
    const [id, singer, avgMidi, language] = line.split(",");
    return {
      id: `vocadito_${id}`,
      singer,
      language,
      avgMidi: Number(avgMidi),
      wav: path.join(dir, "Audio", `vocadito_${id}.wav`),
      f0: path.join(dir, "Annotations", "F0", `vocadito_${id}_f0.csv`)
    };
  });
}

/* ---------- the detector under test ---------- */

/** Edits of the detector's source for an ablation: each anchor must occur exactly once (a refactor cannot silently retire one). */
export function patchSource(src, edits = []) {
  let out = src;
  for (const [from, to] of edits) {
    if (out.split(from).length !== 2) throw new Error(`ablation anchor not found exactly once: ${from}`);
    out = out.replace(from, to);
  }
  return out;
}

/**
 * The engine with the real detector, as tests/node/pitch-voices.test.mjs loads
 * it, at the default sensitivity's microphone gain. Returns
 * (frame, sampleRate) => Hz or null: VTPitchUtils.detectPitch through the
 * engine's own band gate (PITCH_MIN–PITCH_MAX, read back as _latestRawPitch).
 * Its `ageSec()` says how long before the frame's end the moment of the last
 * reading is (the engine's _latestPitchAgeMs; null when it gives none), and
 * its `clarity()` how periodic the last frame was, as the engine's _loop
 * reads it beside each pitch (VTPitchUtils.clarity on the same samples; the
 * finder drops frames under 0.6).
 */
export function shippedDetector(edits = []) {
  const win = { addEventListener() {}, removeEventListener() {} };
  const ctx = { window: win, Float32Array, Math, performance, console, setTimeout, clearTimeout };
  runInNewContext(patchSource(read("js/pitch-visualizer.js"), edits), ctx);
  runInNewContext(read("js/practice-engine.js"), ctx);
  const eng = new win.VTPracticeEngine();
  const gain = eng._gainFromSens(eng.sensitivity);
  const scratch = new Map();
  let last = null;
  const det = (frame, sr) => {
    let buf = scratch.get(frame.length);
    if (!buf) scratch.set(frame.length, (buf = new Float32Array(frame.length)));
    for (let i = 0; i < frame.length; i++) buf[i] = frame[i] * gain;
    eng._detectPitch(buf, sr);
    last = { buf, sr };
    return eng._latestRawPitch;
  };
  det.ageSec = () => (eng._latestPitchAgeMs != null ? eng._latestPitchAgeMs / 1000 : null);
  // The engine's own confidence for the last frame (js/practice-engine.js _clarity): how periodic it is, 0-1.
  // The rate defaults to the frame's own; the noise benchmark passes it, the voice-type replay does not.
  det.clarity = (sr) => (last && win.VTPitchUtils.clarity ? win.VTPitchUtils.clarity(last.buf, sr || last.sr) : null);
  return det;
}

/** The engine's frame length (js/practice-engine.js frameSize). */
export function frameSize(sr) {
  let n = 2048;
  while (n < 32768 && n < sr * 0.04) n *= 2;
  return n;
}

/**
 * Plain YIN (de Cheveigné & Kawahara 2002: difference function, cumulative
 * mean normalisation, absolute threshold 0.1, parabolic interpolation) over
 * the same frame and band, voiced when the dip is under 0.25 and the frame
 * over the engine's silence floor. A textbook baseline, not a tuned one.
 */
export function yinDetector({ lo = 50, hi = 1500, threshold = 0.1, voicedMax = 0.25 } = {}) {
  return (frame, sr) => {
    const N = frame.length;
    const W = Math.floor(N / 2);
    const tMin = Math.max(2, Math.floor(sr / hi));
    const tMax = Math.min(W - 1, Math.ceil(sr / lo));
    if (rms(frame) * 5.12 < 0.01) return null;
    const d = yinCmnd(frame, W, tMax);
    const tau = yinPick(d, tMin, tMax, threshold);
    if (tau < 0 || d[tau] > voicedMax) return null;
    return sr / parabolic(d, tau);
  };
}

function rms(x) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
}

function yinCmnd(x, W, tMax) {
  const d = new Float32Array(tMax + 2);
  let run = 0;
  d[0] = 1;
  for (let tau = 1; tau <= tMax + 1; tau++) {
    let s = 0;
    for (let j = 0; j < W; j++) {
      const v = x[j] - x[j + tau];
      s += v * v;
    }
    run += s;
    d[tau] = run > 0 ? (s * tau) / run : 1;
  }
  return d;
}

function yinPick(d, tMin, tMax, threshold) {
  let best = -1;
  for (let tau = tMin; tau <= tMax; tau++) {
    if (d[tau] < threshold) {
      while (tau + 1 <= tMax && d[tau + 1] < d[tau]) tau++;
      return tau;
    }
    if (best < 0 || d[tau] < d[best]) best = tau;
  }
  return best;
}

function parabolic(d, t) {
  if (t < 1 || t + 1 >= d.length) return t;
  const a = d[t - 1];
  const b = d[t];
  const c = d[t + 1];
  const den = a - 2 * b + c;
  return den > 0 ? t + (0.5 * (a - c)) / den : t;
}

/* ---------- conditions ---------- */

/** Noise of `kind` ("white" | "pink") at `snrDb` under the voiced part of x, seeded per recording. */
export function addNoise(x, ann, sr, { kind, snrDb, seed }) {
  const sig = voicedRms(x, ann, sr);
  const rnd = prng(seed);
  const n = new Float32Array(x.length);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < x.length; i++) {
    const w = rnd() * 2 - 1;
    if (kind === "pink") {
      // Paul Kellet's economy pink filter
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      n[i] = b0 + b1 + b2 + w * 0.1848;
    } else n[i] = w;
  }
  const scale = (sig / rms(n)) * 10 ** (-snrDb / 20);
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] + n[i] * scale;
  return y;
}

/** The RMS of the samples inside annotated voiced frames (the "signal" of the SNR). */
export function voicedRms(x, ann, sr) {
  let s = 0;
  let c = 0;
  const hop = ann.length > 1 ? ann[1].t - ann[0].t : 0.01;
  for (const a of ann) {
    if (!(a.f0 > 0)) continue;
    const from = Math.max(0, Math.round((a.t - hop / 2) * sr));
    const to = Math.min(x.length, Math.round((a.t + hop / 2) * sr));
    for (let i = from; i < to; i++) {
      s += x[i] * x[i];
      c++;
    }
  }
  return c ? Math.sqrt(s / c) : rms(x);
}

/**
 * The detector's reading at each annotation time. `align` "center": the frame
 * is centred on the annotation, and each reading is judged against the
 * reference at the moment it describes (the estimator's accuracy, as mir_eval
 * scores an offline tracker at each estimate's own time stamp): the
 * annotation itself for a reading of the whole frame, later for one read over
 * the frame's newest periods (refAtOwnTime). "live": the frame ends at the
 * annotation and is judged against it (what the screen shows at that moment,
 * however old the reading). Samples outside the recording are zeros.
 */
export function framesFor(x, sr, ann, detect, { align = "center", stride = 1 } = {}) {
  const N = frameSize(sr);
  const frame = new Float32Array(N);
  const out = [];
  for (let k = 0; k < ann.length; k += stride) {
    const end = Math.round(ann[k].t * sr) + (align === "center" ? N / 2 : 0);
    fillFrame(frame, x, end - N);
    const est = detect(frame, sr);
    const ref = align === "center" ? refAtOwnTime(ann, k, est, detect, N / 2 / sr) : ann[k].f0;
    out.push({ t: ann[k].t, ref, est });
  }
  return out;
}

/**
 * The reference for a centred reading: at the annotation when the reading
 * describes the frame's middle (half a frame before its end, or no age
 * given), else `half − ageSec` after it.
 */
function refAtOwnTime(ann, k, est, detect, half) {
  const age = est != null && detect.ageSec ? detect.ageSec() : null;
  return age == null || Math.abs(half - age) < 1e-9 ? ann[k].f0 : refAt(ann, ann[k].t + half - age);
}

/**
 * The annotated F0 at time t on an evenly spaced grid: interpolated in log
 * frequency between the two annotations around it when both are voiced, else
 * the nearer one's (0 when that one is unvoiced), as mir_eval resamples a
 * series to another time base. Outside the grid, the end annotation.
 */
export function refAt(ann, t) {
  const hop = ann.length > 1 ? ann[1].t - ann[0].t : 1;
  const raw = Math.min(ann.length - 1, Math.max(0, (t - ann[0].t) / hop));
  const pos = Math.abs(raw - Math.round(raw)) < 1e-6 ? Math.round(raw) : raw; // on an annotation, rounding aside
  const k0 = Math.floor(pos);
  const k1 = Math.min(ann.length - 1, k0 + 1);
  const w = pos - k0;
  const a = ann[k0].f0;
  const b = ann[k1].f0;
  if (w < 1e-9) return a;
  if (a > 0 && b > 0) return Math.exp(Math.log(a) * (1 - w) + Math.log(b) * w);
  return w < 0.5 ? a : b;
}

function fillFrame(frame, x, from) {
  for (let i = 0; i < frame.length; i++) {
    const j = from + i;
    frame[i] = j >= 0 && j < x.length ? x[j] : 0;
  }
}

/* ---------- the run ---------- */

const BANDS = [
  ["under 160 Hz (most men's speaking and low singing)", 0, 160],
  ["160-320 Hz", 160, 320],
  ["320-640 Hz", 320, 640],
  ["640 Hz and up", 640, Infinity]
];

/**
 * The pitch game's verdict (js/pitch-game.js): the mean deviation of the
 * readings over the last VERDICT_MS, the window starting again after a frame
 * with no reading; "perfect" within VERDICT_CENTS. The app's narrowest
 * judgement of a sung note, at its own alignment (the live frames).
 */
export const VERDICT_MS = 200;
export const VERDICT_CENTS = 15;

/**
 * One recording's live frames as the game would judge them: of the moments
 * whose whole VERDICT_MS before them is sung (every annotation voiced), how
 * many (n) have a verdict window (the readings back to the last frame with
 * none) whose mean is within VERDICT_CENTS of the annotations' mean over the
 * same frames (agree). A moment with no reading gives no verdict: a miss.
 */
export function verdictCounts(frames) {
  const hop = frames.length > 1 ? frames[1].t - frames[0].t : 1;
  const span = Math.max(1, Math.round(VERDICT_MS / 1000 / hop));
  let [n, agree] = [0, 0];
  for (let k = span - 1; k < frames.length; k++) {
    if (!sungThrough(frames, k - span + 1, k)) continue;
    n++;
    let [d, m] = [0, 0];
    for (let j = k; j > k - span && frames[j].est != null; j--, m++) d += Math.log2(frames[j].est / frames[j].ref);
    if (m && Math.abs((1200 * d) / m) <= VERDICT_CENTS) agree++;
  }
  return { n, agree };
}

function sungThrough(frames, from, to) {
  for (let j = from; j <= to; j++) if (!(frames[j].ref > 0)) return false;
  return true;
}

/** The share of verdicts that agree, pooled over recordings, with a percentile bootstrap over recordings. */
export function verdictShare(perTrack, { reps = 2000, seed = 7 } = {}) {
  const share = (list) => {
    const [n, a] = list.reduce(([n, a], c) => [n + c.n, a + c.agree], [0, 0]);
    return n ? a / n : null;
  };
  const rnd = prng(seed);
  const draws = [];
  for (let r = 0; r < reps; r++) draws.push(share(perTrack.map(() => perTrack[Math.floor(rnd() * perTrack.length)])));
  draws.sort((a, b) => a - b);
  const n = perTrack.reduce((s, c) => s + c.n, 0);
  return { windowMs: VERDICT_MS, cents: VERDICT_CENTS, moments: n, point: share(perTrack), lo: draws[Math.floor(0.025 * reps)], hi: draws[Math.ceil(0.975 * reps) - 1] };
}

/** Counts per frequency band of the annotation (a voiced frame belongs to its band; unvoiced frames to none). */
function bandCounts(frames) {
  return BANDS.map(([label, lo, hi]) => ({ label, counts: countFrames(frames.filter((f) => f.ref >= lo && f.ref < hi && f.ref > 0)) }));
}

/** Read every track once (audio decoded and annotations parsed). */
function loadTracks(dir, quick) {
  const all = loadVocadito(dir);
  return (quick ? all.slice(0, 8) : all).map((t) => ({ ...t, audio: readWav(t.wav), ann: readF0Csv(t.f0) }));
}

/** One condition over every track: per-track counts, pooled metrics with CIs, and the frames when asked. */
function runCondition(tracks, detect, opts = {}) {
  const perTrack = [];
  const allFrames = [];
  const t0 = performance.now();
  for (const t of tracks) {
    const clean = opts.noise ? addNoise(t.audio.x, t.ann, t.audio.sr, { ...opts.noise, seed: hashSeed(t.id) }) : t.audio.x;
    const x = opts.degrade ? opts.degrade(clean, t.audio.sr, hashSeed(t.id)) : clean;
    const frames = framesFor(x, t.audio.sr, t.ann, detect, opts);
    perTrack.push({ id: t.id, singer: t.singer, language: t.language, counts: countFrames(frames), frames: opts.keepFrames ? frames : null });
    if (opts.keepFrames) allFrames.push(...frames.map((f) => ({ ...f, id: t.id })));
  }
  const ms = performance.now() - t0;
  const frameCount = perTrack.reduce((s, p) => s + p.counts.n, 0);
  return { perTrack, frames: allFrames, ci: bootstrapCI(perTrack.map((p) => p.counts), opts.boot), msPerFrame: ms / frameCount };
}

function hashSeed(s) {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Pooled metrics grouped by a track field (language, singer). */
function byField(perTrack, field) {
  const groups = new Map();
  for (const p of perTrack) groups.set(p[field], (groups.get(p[field]) || []).concat(p.counts));
  return [...groups].map(([key, list]) => ({ [field]: key, tracks: list.length, ...pick(metricsOf(addCounts(list))) })).sort((a, b) => b.tracks - a.tracks);
}

const pick = (m) => ({ frames: m.frames, voicedFrames: m.voicedFrames, VR: m.VR, VFA: m.VFA, RPA: m.RPA, RCA: m.RCA, OA: m.OA, octaveUp: m.octaveUp, octaveDown: m.octaveDown, medianAbsCents: m.medianAbsCents });

/** Stage ablations: the same anchors as the pitch mutants in qa/mutate.mjs (PD6-PD23), applied to real singing. */
export const ABLATIONS = [
  ["no odd-harmonic octave-down rule", [["const OCT_ODD = 0.6;", "const OCT_ODD = 2;"], ["const OCT_ODD_HI = 0.45;", "const OCT_ODD_HI = 2;"]]],
  ["no spectral line check on an octave down", [["const LINE_H1 = 30;", "const LINE_H1 = 0;"]]],
  ["no spectral check on a candidate (FUND_REL)", [["const FUND_REL = 0.063;", "const FUND_REL = 0;"]]],
  ["no aperiodicity test (APER_C x100)", [["const APER_C = 3;", "const APER_C = 100;"]]],
  ["no fast-pitch guards (HI_MIN_BEST, APER_CAP)", [["const HI_MIN_BEST = 0.7;", "const HI_MIN_BEST = 0;"], ["const APER_CAP = 0.25;", "const APER_CAP = 1;"]]],
  ["no mains-hum rule", [["const MAINS_TOL = 0.01;", "const MAINS_TOL = 0;"]]],
  ["no sub-sample lag (rounded to the sample)", [["const sh = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;", "const sh = 0;"]]],
  ["no noise rule (a refused part of the pick as periodic as it)", [["const AMBIG_C = 1.25;", "const AMBIG_C = -1;"]]],
  ["no subharmonic-to-harmonic check on an octave down under 320 Hz", [["const SHR_MIN = 0.25;", "const SHR_MIN = 0;"]]],
  ["no second reading over the newest periods (the whole frame's)", [["const TAIL_PERIODS = 4;", "const TAIL_PERIODS = 1e9;"]]],
  ["MPM K 0.9 -> 0.8", [["const MPM_K = 0.9;", "const MPM_K = 0.8;"]]],
  ["MPM K 0.9 -> 0.95", [["const MPM_K = 0.9;", "const MPM_K = 0.95;"]]]
];

export const CLARITY_SWEEP = [0.35, 0.45, 0.55, 0.65, 0.75, 0.85];

const BOOT = { reps: 2000, seed: 7 };
const LIVE_CONDITION = "shipped, live alignment (frame ends at the annotation)";

function headline(r) {
  return Object.fromEntries(Object.entries(r.ci).map(([k, v]) => [k, v.point]));
}

function summary(name, r) {
  return { condition: name, msPerFrame: round(r.msPerFrame, 3), ...r.ci };
}

const round = (x, d) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);

function runExtras(tracks, report, args) {
  const shipped = shippedDetector();
  const stride = args.extraStride;
  for (const kind of ["white", "pink"]) {
    for (const snrDb of [20, 10, 0]) {
      const r = runCondition(tracks, shipped, { noise: { kind, snrDb }, stride, boot: BOOT });
      report.noise.push({ kind, snrDb, ...headline(r), RPA_ci: [r.ci.RPA.lo, r.ci.RPA.hi], VFA_ci: [r.ci.VFA.lo, r.ci.VFA.hi] });
    }
  }
  runDevices(tracks, report, stride);
  const yin = runCondition(tracks, yinDetector(), { stride, boot: BOOT });
  report.conditions.push(summary("baseline: textbook YIN (threshold 0.1)", yin));
  const base = runCondition(tracks, shipped, { stride, boot: { reps: 1, seed: 7 } }).perTrack.map((p) => p.counts);
  for (const [name, edits] of ABLATIONS) {
    const r = runCondition(tracks, shippedDetector(edits), { stride, boot: { reps: 1, seed: 7 } });
    report.ablations.push({ ablation: name, ...headline(r), deltaVsShipped: pairedDeltaCI(base, r.perTrack.map((p) => p.counts), BOOT) });
  }
  for (const c of CLARITY_SWEEP) {
    const r = runCondition(tracks, shippedDetector(c === 0.55 ? [] : [["const MIN_CLARITY = 0.55;", `const MIN_CLARITY = ${c};`]]), { stride, boot: { reps: 200, seed: 7 } });
    report.claritySweep.push({ minClarity: c, ...headline(r) });
  }
}

/** Every corruption in qa/eval/degrade.cjs's suite, one row each, seeded per recording. */
function runDevices(tracks, report, stride) {
  for (const [name, degrade] of DEGRADE.SUITE) {
    const r = runCondition(tracks, shippedDetector(), { degrade, stride, boot: { reps: 200, seed: 7 } });
    report.device.push({ corruption: name, ...headline(r), RPA_ci: [r.ci.RPA.lo, r.ci.RPA.hi], VFA_ci: [r.ci.VFA.lo, r.ci.VFA.hi] });
  }
}

function parseArgs(argv) {
  const args = { stride: 1, extraStride: 2, quick: false, headlineOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--quick") args.quick = true;
    else if (a === "--headline-only") args.headlineOnly = true;
    else if (a === "--devices") args.devices = true;
    else if (a.startsWith("--")) args[a.slice(2)] = argv[++i];
  }
  args.stride = Number(args.stride) || 1;
  args.extraStride = Number(args.extraStride || args["extra-stride"]) || 2;
  args.data = args.data || process.env.VOCADITO_DIR;
  return args;
}

function gitSha() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return process.env.GITHUB_SHA || "unknown";
  }
}

/**
 * The measured source by content: each file's git blob id and whether it
 * differs from HEAD (a run on uncommitted changes says so, instead of
 * naming a commit that did not hold them).
 */
function sourceIds(files = ["js/pitch-visualizer.js", "js/practice-engine.js"]) {
  const git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  try {
    return Object.fromEntries(files.map((f) => [f, { blob: git(["hash-object", f]), changedFromHead: git(["status", "--porcelain", "--", f]) !== "" }]));
  } catch {
    return null;
  }
}

export function runBenchmark(args) {
  const tracks = loadTracks(args.data, args.quick);
  const main = runCondition(tracks, shippedDetector(), { stride: args.stride, boot: BOOT, keepFrames: true });
  const report = {
    dataset: { name: "Vocadito", version: "zenodo 5578807", license: "CC BY 4.0", tracks: tracks.length, seconds: round(tracks.reduce((s, t) => s + t.audio.x.length / t.audio.sr, 0), 1) },
    detector: { source: "js/pitch-visualizer.js detectPitch via js/practice-engine.js _detectPitch", frame: frameSize(tracks[0].audio.sr), sampleRate: tracks[0].audio.sr, gain: "default sensitivity 7", sources: sourceIds() },
    method: { alignment: "frame centred on each annotation, each reading judged at the moment it describes (its ageSec); live: the frame ends at the annotation", stride: args.stride, extraStride: args.extraStride, bootstrap: "percentile, 2000 resamples of recordings, seed 7", centTolerance: 50 },
    sha: gitSha(),
    headline: summary("shipped detector (centred)", main),
    conditions: [],
    byBand: bandCounts(main.frames).map((b) => ({ band: b.label, ...pick(metricsOf(b.counts)) })),
    byLanguage: byField(main.perTrack, "language"),
    bySinger: byField(main.perTrack, "singer"),
    perTrack: main.perTrack.map((p) => ({ id: p.id, singer: p.singer, language: p.language, ...pick(metricsOf(p.counts)) })),
    falseAlarms: falseAlarmsByDistance(main.perTrack.map((p) => p.frames), [frameSize(tracks[0].audio.sr) / 2 / tracks[0].audio.sr, 0.1, Infinity]),
    noise: [],
    device: [],
    ablations: [],
    claritySweep: []
  };
  // What the screen shows at each moment: gated with the headline
  const live = runCondition(tracks, shippedDetector(), { align: "live", stride: args.stride, boot: BOOT, keepFrames: true });
  report.live = { ...summary(LIVE_CONDITION, live), verdict: verdictShare(live.perTrack.map((p) => verdictCounts(p.frames))) };
  report.conditions.push(report.live);
  if (!args.quick && !args.headlineOnly) runExtras(tracks, report, args);
  else if (args.devices) runDevices(tracks, report, args.extraStride);
  return { report, frames: main.frames };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.data || !existsSync(path.join(args.data, "vocadito_metadata.csv"))) {
    console.error("pitch-benchmark: --data <dir> must hold Vocadito (vocadito_metadata.csv, Audio/, Annotations/F0/)");
    process.exit(2);
  }
  args.dump = args.dump || null;
  const { report, frames } = runBenchmark(args);
  if (args.dump) writeFileSync(args.dump, JSON.stringify(frames));
  if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 1) + "\n");
  printHeadline(report);
  if (args.gate) process.exit(checkGate(args.gate, report) ? 0 : 1);
}

function printHeadline(r) {
  const h = r.headline;
  const pct = (v) => `${(v.point * 100).toFixed(1)}% [${(v.lo * 100).toFixed(1)}, ${(v.hi * 100).toFixed(1)}]`;
  console.log(`Vocadito, ${r.dataset.tracks} recordings, ${r.headline.RPA ? "" : "no "}shipped detector at ${r.sha.slice(0, 7)}`);
  for (const k of ["RPA", "RCA", "OA", "VR", "VFA", "octaveUp", "octaveDown"]) console.log(`  ${k.padEnd(11)} ${pct(h[k])}`);
  console.log(`  median |cents| (within 50) ${h.medianAbsCents.point.toFixed(1)} [${h.medianAbsCents.lo.toFixed(1)}, ${h.medianAbsCents.hi.toFixed(1)}]`);
  if (r.live) console.log(`  live RPA    ${pct(r.live.RPA)} (frame ending at the moment shown), median |cents| ${r.live.medianAbsCents.point.toFixed(1)}`);
  if (r.live?.verdict) console.log(`  game verdict ${pct(r.live.verdict)} of sung moments: the ${VERDICT_MS} ms mean within ${VERDICT_CENTS} cents of the voice's`);
  for (const n of r.noise.filter((x) => x.snrDb === 0)) console.log(`  ${n.kind} 0 dB: wrong note on ${fmtPct(n.gross)} of answered frames, RPA ${fmtPct(n.RPA)}`);
}

/** The live condition of a report: its own field, or (in a report from before it had one) the conditions row. */
export function liveOf(report) {
  return report.live || (report.conditions || []).find((c) => c.condition === LIVE_CONDITION) || null;
}

/**
 * At 0 dB SNR a frame the detector answers names a wrong note (50 cents or
 * more off) on at most this share of them, under white and pink noise: past
 * it, saying nothing is the better answer (docs/eval/PITCH-DETECTOR-MODEL-CARD.md).
 */
export const NOISE_WRONG_MAX = 0.1;

/**
 * Under the ceiling by answering less is no gain: at 0 dB, RPA (frames named
 * right out of all voiced ones) may fall at most this far under the committed
 * baseline's same row, so that saying nothing everywhere cannot pass.
 */
export const NOISE_RPA_DROP = 0.02;

/**
 * Breaches at 0 dB among a full run's noise rows (none in a headline-only
 * run): a wrong-note share over NOISE_WRONG_MAX, or nothing answered to judge;
 * and, given the baseline report, RPA more than NOISE_RPA_DROP under its row.
 */
export function noiseBreaches(report, base = null) {
  const out = [];
  for (const n of (report.noise || []).filter((x) => x.snrDb === 0)) {
    if (!(typeof n.gross === "number" && n.gross <= NOISE_WRONG_MAX)) out.push(`${n.kind} noise at 0 dB: a wrong note on ${fmtPct(n.gross)} of answered frames, allowed ${fmtPct(NOISE_WRONG_MAX)}`);
    const b = ((base && base.noise) || []).find((x) => x.kind === n.kind && x.snrDb === 0);
    if (b && !(n.RPA >= b.RPA - NOISE_RPA_DROP)) out.push(`${n.kind} noise at 0 dB: RPA ${fmtPct(n.RPA)} against ${fmtPct(b.RPA)} in the baseline, allowed ${fmtPct(NOISE_RPA_DROP)} less`);
  }
  return out;
}

/** The game's verdict may agree on at most this much less of the sung moments than in the committed report. */
export const VERDICT_DROP = 0.01;

/** A drop in the live verdict's agreement past VERDICT_DROP, or a run without it against a baseline with it. */
export function verdictBreaches(base, report) {
  const b = base.live?.verdict;
  const c = report.live?.verdict;
  if (!b || (c && c.point >= b.point - VERDICT_DROP)) return [];
  return [`live verdict: ${fmtPct(c ? c.point : null)} of sung moments within ${VERDICT_CENTS} cents over ${VERDICT_MS} ms, against ${fmtPct(b.point)} in the baseline, allowed ${fmtPct(VERDICT_DROP)} less`];
}

const fmtPct = (x) => (x == null ? "nothing" : `${(x * 100).toFixed(1)} %`);

export function checkGate(baselineFile, report) {
  const base = JSON.parse(readFileSync(baselineFile, "utf8"));
  const point = (h) => Object.fromEntries(Object.entries(h).filter(([, v]) => v && typeof v === "object").map(([k, v]) => [k, v.point]));
  const breaches = gateBreaches(point(base.headline), point(report.headline));
  const [bl, cl] = [liveOf(base), liveOf(report)];
  if (bl) breaches.push(...(cl ? gateBreaches(point(bl), point(cl)).map((b) => `live ${b}`) : ["live: the run has no live condition"]));
  breaches.push(...noiseBreaches(report, base), ...verdictBreaches(base, report));
  for (const b of breaches) console.error(`GATE: ${b}`);
  if (!breaches.length) console.log("GATE: no headline metric is worse than the committed baseline beyond its tolerance");
  return breaches.length === 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
