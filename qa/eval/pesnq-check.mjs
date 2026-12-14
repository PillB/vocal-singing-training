#!/usr/bin/env node
/**
 * A first outside check of a scorer: does the app's pitch scoring rank
 * singers the way 5 expert judges did, on the public PESnQ data (Gupta, Li &
 * Wang, APSIPA ASC 2017; APSIPA Trans. SIP 7:e11, 2018)?
 *
 * Pre-registered in docs/study/pesnq-check.md: PLAN below was committed before
 * any correlation with the judges was computed, and a change to it after the
 * run must be reported as a deviation.
 *
 * The scorer under test is the app's own code, loaded unchanged:
 * VTPitchUtils.detectPitch (js/pitch-visualizer.js) on 2048-sample frames at
 * 48 kHz, 60 a second, and VTPitchGame.tick (js/pitch-game.js), whose in-zone
 * share (perfect or good, 35 cents with its 200 ms centring and hysteresis)
 * is what a learner sees as accuracy. What is ours, not the app's: the
 * target. The app has no song-level scoring yet, so each frame's target is
 * the professional reference singer's pitch at the matching moment, found by
 * dynamic time warping (DTW) of MFCCs (what is sung, not at what pitch: the
 * alignment of Gupta et al.'s own framework), octave-folded as the app
 * folds it. Two brackets run beside it: DTW of the pitch contours themselves
 * (Molina et al., ICASSP 2013), which flatters poor singers because it can
 * warp a wrong note onto a matching one (the synthetic test shows a singer a
 * semitone sharp scoring like one 40 cents sharp), and a time-proportional
 * map, which punishes any tempo change. A wrong-reference control shows how
 * much the alignment alone explains.
 *
 * Data: github.com/chitralekha18/PESnQ_APSIPA2017 at a pinned commit, never
 * committed here (its licence covers the code, not the recordings). The
 * script clones it into .cache/pesnq (or uses PESNQ_DIR) and checks the
 * commit; every file it reads is hashed into the result.
 *
 *   node qa/eval/pesnq-check.mjs            run, print, write qa/eval/results/pesnq-check.json
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { pearson, spearman, icc21 } from "./agreement-stats.mjs";
import { checkSubgroupReport } from "./subgroups.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const SOURCE = {
  repo: "https://github.com/chitralekha18/PESnQ_APSIPA2017.git",
  commit: "4a4697a407631d88af2feb73b5f05de3c2f4f243",
  reference: "MCUR",
  songs: ["Edelweiss", "IHaveADream"],
  judgesFile: "groundtruthfiles/GT_overall_individual_judge_scores.csv",
  pitchFile: (song) => `groundtruthfiles/GT_${song}_pitch.txt`,
  paperInterJudgeR: 0.82
};

/** The analysis plan, frozen before the run (docs/study/pesnq-check.md). */
export const PLAN = Object.freeze({
  version: "1.0.0",
  sampleRate: 48000,
  upsample: { factor: 3, halfTaps: 72, cutoffHz: 7200, kaiserBeta: 8.6 },
  frame: 2048,
  hop: 800,
  peakDbfs: -3,
  band: 0.2,
  minVoicedFrames: 20,
  mfcc: { filters: 26, lowHz: 80, highHz: 7600, coefficients: 12, cepstralMeanNormalisation: true },
  alignment: "mfcc",
  primary: "pearson r between each singer's in-zone share (MFCC-DTW alignment) and the mean of the 5 judges' overall ratings (n = 20)",
  secondary: [
    "the same against the judges' mean pitch (intonation) rating",
    "pitch-contour DTW alignment (optimistic bracket: can warp a wrong note onto a matching one)",
    "time-proportional alignment (pessimistic bracket)",
    "the 'perfect' (15 c) share instead of in-zone"
  ],
  controls: ["wrong reference: segment k aligned to the reference's segment k+1", "voicing rate alone", "the reference aligned to itself"],
  interpretation:
    "comparable to one judge if the 95% CI of r(app, judges' mean) reaches the mean leave-one-judge-out r; below one judge if its upper bound does not; uninformative if the wrong-reference control's r is within 0.1 of the primary's"
});

// ---------------------------------------------------------------- audio

/** 16-bit PCM mono or stereo WAV (first channel) to Float32 samples. */
export function readWav(buf) {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a RIFF/WAVE file");
  let p = 12;
  let fmt = null;
  while (p + 8 <= buf.length) {
    const id = buf.toString("ascii", p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (id === "fmt ") fmt = { format: buf.readUInt16LE(p + 8), channels: buf.readUInt16LE(p + 10), sr: buf.readUInt32LE(p + 12), bits: buf.readUInt16LE(p + 22) };
    if (id === "data") {
      if (!fmt || fmt.format !== 1 || fmt.bits !== 16) throw new Error("only 16-bit PCM is read");
      const n = Math.floor(size / (2 * fmt.channels));
      const x = new Float32Array(n);
      for (let i = 0; i < n; i++) x[i] = buf.readInt16LE(p + 8 + i * 2 * fmt.channels) / 32768;
      return { sr: fmt.sr, x };
    }
    p += 8 + size + (size % 2);
  }
  throw new Error("no data chunk");
}

function besselI0(x) {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 50; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

/** A Kaiser-windowed sinc low-pass for upsampling by L (gain L). */
export function upsampleFilter({ factor: L, halfTaps: M, cutoffHz, kaiserBeta }, outRate) {
  const fc = cutoffHz / outRate;
  const h = new Float64Array(2 * M + 1);
  const i0b = besselI0(kaiserBeta);
  for (let n = -M; n <= M; n++) {
    const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
    const w = besselI0(kaiserBeta * Math.sqrt(1 - (n / M) ** 2)) / i0b;
    h[n + M] = L * sinc * w;
  }
  return h;
}

/** x at rate r to rate L·r: zero-stuffing and the low-pass, polyphase. */
export function upsample(x, plan = PLAN.upsample, outRate = PLAN.sampleRate) {
  const L = plan.factor;
  const M = plan.halfTaps;
  const h = upsampleFilter(plan, outRate);
  const y = new Float32Array(x.length * L);
  for (let m = 0; m < y.length; m++) {
    let s = 0;
    const lo = Math.max(0, Math.ceil((m - M) / L));
    const hi = Math.min(x.length - 1, Math.floor((m + M) / L));
    for (let i = lo; i <= hi; i++) s += h[m - L * i + M] * x[i];
    y[m] = s;
  }
  return y;
}

/** Peak-normalise to `dbfs` (the app sees a mic at some level; the files' levels differ). */
export function normalise(x, dbfs = PLAN.peakDbfs) {
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const g = peak > 0 ? 10 ** (dbfs / 20) / peak : 0;
  return x.map((v) => v * g);
}

// ---------------------------------------------------------------- the app's code

/** js/pitch-visualizer.js and js/pitch-game.js, unchanged, in a sandbox. */
export function loadApp(root = ROOT) {
  const win = {};
  const ctx = { window: win, Float32Array, Float64Array, Int32Array, Uint8Array, Math, Number, Array, Object, Map, Set, JSON, console, performance: { now: () => 0 } };
  runInNewContext(readFileSync(path.join(root, "js/pitch-visualizer.js"), "utf8"), ctx);
  runInNewContext(readFileSync(path.join(root, "js/pitch-game.js"), "utf8"), ctx);
  if (!win.VTPitchUtils?.detectPitch || !win.VTPitchGame) throw new Error("the app's detector or pitch game did not load");
  return { detectPitch: win.VTPitchUtils.detectPitch, PitchGame: win.VTPitchGame };
}

/** MIDI cents (6900 = A4) of each frame's detected pitch, NaN when the detector gives none. */
export function pitchTrack(x48, detectPitch, { frame = PLAN.frame, hop = PLAN.hop, sr = PLAN.sampleRate } = {}) {
  const out = [];
  for (let end = frame; end <= x48.length; end += hop) {
    const f = detectPitch(x48.subarray(end - frame, end), sr);
    out.push(f ? 1200 * Math.log2(f / 440) + 6900 : NaN);
  }
  return Float64Array.from(out);
}

/** The app's octave fold (js/pitch-visualizer.js, foldOctave): beyond ±600 c, the nearest octave. */
export function fold(c) {
  return Math.abs(c) > 600 ? ((((c + 600) % 1200) + 1200) % 1200) - 600 : c;
}

/** In-place radix-2 FFT of (re, im), length a power of 2. */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(a * k);
        const wi = Math.sin(a * k);
        const xr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const xi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k + len / 2] = re[i + k] - xr;
        im[i + k + len / 2] = im[i + k] - xi;
        re[i + k] += xr;
        im[i + k] += xi;
      }
    }
  }
}

const mel = (f) => 2595 * Math.log10(1 + f / 700);
const unmel = (m) => 700 * (10 ** (m / 2595) - 1);

/** Triangular mel filters over the bins of an N-point FFT. */
export function melFilters({ filters, lowHz, highHz }, N = PLAN.frame, sr = PLAN.sampleRate) {
  const pts = Array.from({ length: filters + 2 }, (_, i) => unmel(mel(lowHz) + ((mel(highHz) - mel(lowHz)) * i) / (filters + 1)));
  const bin = pts.map((f) => (f * N) / sr);
  return Array.from({ length: filters }, (_, m) => {
    const w = new Float64Array(N / 2 + 1);
    for (let k = Math.floor(bin[m]); k <= Math.ceil(bin[m + 2]) && k <= N / 2; k++) {
      const up = (k - bin[m]) / (bin[m + 1] - bin[m]);
      const down = (bin[m + 2] - k) / (bin[m + 2] - bin[m + 1]);
      w[k] = Math.max(0, Math.min(up, down));
    }
    return w;
  });
}

function frameMfcc(frame, hann, bank, C) {
  const re = Float64Array.from(frame, (v, i) => v * hann[i]);
  const im = new Float64Array(re.length);
  fft(re, im);
  const logE = bank.map((w) => {
    let e = 1e-10;
    for (let k = 0; k < w.length; k++) if (w[k]) e += w[k] * (re[k] * re[k] + im[k] * im[k]);
    return Math.log(e);
  });
  const M = logE.length;
  return Float64Array.from({ length: C }, (_, c) => logE.reduce((s, v, m) => s + v * Math.cos((Math.PI * (c + 1) * (m + 0.5)) / M), 0));
}

/**
 * MFCCs c1..cC of each frame, on the same frames as pitchTrack, with the
 * file's mean removed (cepstral mean normalisation: a voice's and a
 * microphone's constant colour cancel, the phonemes stay).
 */
export function mfccTrack(x48, { frame = PLAN.frame, hop = PLAN.hop } = {}, opts = PLAN.mfcc) {
  const hann = Float64Array.from({ length: frame }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frame - 1)));
  const bank = melFilters(opts, frame);
  const out = [];
  for (let end = frame; end <= x48.length; end += hop) out.push(frameMfcc(x48.subarray(end - frame, end), hann, bank, opts.coefficients));
  if (opts.cepstralMeanNormalisation && out.length) {
    const mean = new Float64Array(opts.coefficients);
    for (const v of out) v.forEach((x, c) => (mean[c] += x / out.length));
    for (const v of out) v.forEach((x, c) => (v[c] = x - mean[c]));
  }
  return out;
}

// ---------------------------------------------------------------- alignment

const voicedIndex = (track) => track.reduce((a, v, i) => (Number.isNaN(v) ? a : (a.push(i), a)), []);

function dtwCost(N, M, cost, band) {
  const D = new Float64Array(N * M).fill(Infinity);
  const inBand = (i, j) => Math.abs(i / Math.max(1, N - 1) - j / Math.max(1, M - 1)) <= band;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < M; j++) {
      if (!inBand(i, j)) continue;
      const best = i === 0 && j === 0 ? 0 : Math.min(i > 0 && j > 0 ? D[(i - 1) * M + j - 1] : Infinity, i > 0 ? D[(i - 1) * M + j] : Infinity, j > 0 ? D[i * M + j - 1] : Infinity);
      D[i * M + j] = cost(i, j) + best;
    }
  }
  return D;
}

/**
 * DTW of sequences of lengths N and M under cost(i, j), steps (1,1), (1,0),
 * (0,1), inside a band of `band` around the length-normalised diagonal.
 * Returns, for each index of the first, the indices of the second it is
 * matched to.
 */
export function dtwPath(N, M, cost, band = PLAN.band) {
  const D = dtwCost(N, M, cost, band);
  if (!Number.isFinite(D[N * M - 1])) throw new Error("no DTW path inside the band");
  const match = Array.from({ length: N }, () => []);
  let i = N - 1;
  let j = M - 1;
  match[i].push(j);
  while (i > 0 || j > 0) {
    const diag = i > 0 && j > 0 ? D[(i - 1) * M + j - 1] : Infinity;
    const up = i > 0 ? D[(i - 1) * M + j] : Infinity;
    const left = j > 0 ? D[i * M + j - 1] : Infinity;
    if (diag <= up && diag <= left) [i, j] = [i - 1, j - 1];
    else if (up <= left) i -= 1;
    else j -= 1;
    match[i].push(j);
  }
  return match;
}

/** DTW of two cents sequences (no NaN) under the cost |fold(a − b)|. */
export function dtw(a, b, band = PLAN.band) {
  return dtwPath(a.length, b.length, (i, j) => Math.abs(fold(a[i] - b[j])), band);
}

function euclid(u, v) {
  let s = 0;
  for (let c = 0; c < u.length; c++) s += (u[c] - v[c]) ** 2;
  return Math.sqrt(s);
}

function median(xs) {
  const s = [...xs].sort((p, q) => p - q);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Proportional alignment: the test's voiced span stretched onto the reference's. */
function proportional(a, b) {
  return a.map((_, i) => [Math.round((i / Math.max(1, a.length - 1)) * (b.length - 1))]);
}

/** Frame-level matches for the voiced-only modes (pitch DTW, proportional), mapped back to frame indices. */
function voicedMatches(test, ref, mode, band) {
  const ti = voicedIndex(test);
  const ri = voicedIndex(ref);
  const a = ti.map((i) => test[i]);
  const b = ri.map((j) => ref[j]);
  const match = mode === "pitch" ? dtw(a, b, band) : proportional(a, b);
  const out = Array.from({ length: test.length }, () => []);
  ti.forEach((i, k) => {
    out[i] = match[k].map((j) => ri[j]);
  });
  return out;
}

/**
 * Per frame of the test track: its signed, octave-folded deviation from the
 * voiced reference frame(s) matched to it; NaN where the test frame is
 * unvoiced or no voiced reference frame is matched to it.
 *  mode "mfcc": DTW of the MFCC tracks (feats = { test, ref }), every frame;
 *  mode "pitch": DTW of the voiced pitch contours; "proportional": a linear map.
 */
export function deviations(test, ref, mode = PLAN.alignment, band = PLAN.band, feats = null) {
  const match = mode === "mfcc" ? dtwPath(test.length, ref.length, (i, j) => euclid(feats.test[i], feats.ref[j]), band) : voicedMatches(test, ref, mode, band);
  const out = new Float64Array(test.length).fill(NaN);
  for (let i = 0; i < test.length; i++) {
    if (Number.isNaN(test[i])) continue;
    const js = match[i].filter((j) => !Number.isNaN(ref[j]));
    if (js.length) out[i] = median(js.map((j) => fold(test[i] - ref[j])));
  }
  return out;
}

// ---------------------------------------------------------------- scoring

/**
 * The app's pitch game over a deviation track, one tick per frame. A frame
 * with no deviation (unvoiced, or no voiced target matched) is silence to
 * the game, as an unvoiced frame is in the app.
 */
export function gameScore(devs, PitchGame, hopMs = (PLAN.hop / PLAN.sampleRate) * 1000) {
  const g = new PitchGame();
  let voiced = 0;
  for (const d of devs) {
    if (Number.isNaN(d)) g.tick(null, false, hopMs);
    else {
      voiced++;
      g.tick(d, true, hopMs);
    }
  }
  return { inZoneMs: g.inZoneMs, perfectMs: g.perfects * (1000 / 60), totalMs: g.totalMs, voicedFrames: voiced, frames: devs.length };
}

/**
 * Sum segment scores into one singer score (time-weighted shares).
 * targetless: the share of the singer's voiced frames that the alignment
 * matched to no voiced reference frame (the game hears them as silence).
 */
export function pool(scores) {
  const t = (k) => scores.reduce((s, x) => s + (x[k] ?? 0), 0);
  const total = t("totalMs");
  const sung = t("testVoicedFrames");
  return {
    inZone: total ? t("inZoneMs") / total : null,
    perfect: total ? t("perfectMs") / total : null,
    voicing: t("frames") ? t("voicedFrames") / t("frames") : null,
    targetless: sung ? 1 - t("voicedFrames") / sung : null,
    segments: scores.length
  };
}

/**
 * EXPLORATORY, added after the pre-registered run (docs/study/pesnq-check.md,
 * Deviations): the singer's key, the circular mean of all their matched
 * deviations (cents on a 1200-cent circle, so -590 and +590 average to 600,
 * not 0), removed from every frame before the game. PESnQ singers sang
 * unaccompanied and chose their own key, which the judges do not penalise
 * (Gupta et al. 2018 subtract the median pitch for this reason).
 */
export function keyNormalise(devTracks) {
  let sin = 0;
  let cos = 0;
  for (const d of devTracks) {
    for (const v of d) {
      if (Number.isNaN(v)) continue;
      sin += Math.sin((2 * Math.PI * v) / 1200);
      cos += Math.cos((2 * Math.PI * v) / 1200);
    }
  }
  const offset = sin || cos ? (Math.atan2(sin, cos) * 1200) / (2 * Math.PI) : 0;
  return { offset, tracks: devTracks.map((d) => d.map((v) => (Number.isNaN(v) ? v : fold(v - offset)))) };
}

// ---------------------------------------------------------------- judges

/** The judges' CSV (CR line endings): singer code then five integer ratings. */
export function parseJudges(text) {
  const rows = {};
  for (const line of text.split(/\r\n|\r|\n/)) {
    const cells = line.split(",").map((c) => c.trim());
    if (/^[A-Z]{4}$/.test(cells[0]) && cells.length >= 6) {
      const r = cells.slice(1, 6).map(Number);
      if (r.every((v) => Number.isInteger(v) && v >= 1 && v <= 5)) rows[cells[0]] = r;
    }
  }
  return rows;
}

/** "CODE<TAB>number" lines. */
export function parseMeans(text) {
  const out = {};
  for (const line of text.split(/\r\n|\r|\n/)) {
    const [k, v] = line.split("\t");
    if (k && Number.isFinite(Number(v))) out[k.trim()] = Number(v);
  }
  return out;
}

/** Inter-judge agreement: mean pairwise Pearson r, each judge against the mean of the others, ICC(2,1). */
export function judgeAgreement(matrix) {
  const k = matrix[0].length;
  const col = (j) => matrix.map((r) => r[j]);
  const pairs = [];
  for (let a = 0; a < k; a++) for (let b = a + 1; b < k; b++) pairs.push(pearson(col(a), col(b)).value);
  const loo = Array.from({ length: k }, (_, j) => pearson(col(j), matrix.map((r) => (r.reduce((s, v) => s + v, 0) - r[j]) / (k - 1))).value);
  const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
  return { pairs: pairs.length, meanPairwiseR: mean(pairs), minPairwiseR: Math.min(...pairs), maxPairwiseR: Math.max(...pairs), meanLeaveOneOutR: mean(loo), leaveOneOutR: loo, icc21: icc21(matrix) };
}

/** Correlations of a per-singer score with a per-singer criterion, over the singers both have. */
export function against(scores, criterion) {
  const ids = Object.keys(scores).filter((s) => scores[s] != null && criterion[s] != null).sort();
  const x = ids.map((s) => scores[s]);
  const y = ids.map((s) => criterion[s]);
  return { n: ids.length, pearson: pearson(x, y), spearman: spearman(x, y) };
}

// ---------------------------------------------------------------- the run

function ensureData() {
  const dir = process.env.PESNQ_DIR || path.join(ROOT, ".cache/pesnq");
  if (!existsSync(path.join(dir, ".git"))) {
    mkdirSync(path.dirname(dir), { recursive: true });
    execFileSync("git", ["clone", "--quiet", SOURCE.repo, dir], { stdio: "inherit" });
  }
  const head = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (head !== SOURCE.commit) execFileSync("git", ["-C", dir, "checkout", "--quiet", SOURCE.commit]);
  return dir;
}

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

function trackOf(file, app, hashes, dir) {
  const buf = readFileSync(file);
  hashes[path.relative(dir, file)] = sha(buf);
  const w = readWav(buf);
  if (w.sr * PLAN.upsample.factor !== PLAN.sampleRate) throw new Error(`${file}: ${w.sr} Hz, expected ${PLAN.sampleRate / PLAN.upsample.factor}`);
  const x48 = upsample(normalise(w.x));
  return { pitch: pitchTrack(x48, app.detectPitch), mfcc: mfccTrack(x48) };
}

/** One segment's deviation track under one alignment, or null when either side has too little voice. */
export function segmentDevs(test, ref, mode) {
  if (!ref || voicedIndex(test.pitch).length < PLAN.minVoicedFrames || voicedIndex(ref.pitch).length < PLAN.minVoicedFrames) return null;
  return deviations(test.pitch, ref.pitch, mode, PLAN.band, { test: test.mfcc, ref: ref.mfcc });
}

/** The game's score of a deviation track, with how many frames the singer voiced. */
function scored(devs, test, PitchGame) {
  return { ...gameScore(devs, PitchGame), testVoicedFrames: voicedIndex(test.pitch).length };
}

/** One segment's score under one alignment, or null when either side has too little voice. */
export function segmentScore(test, ref, mode, PitchGame) {
  const devs = segmentDevs(test, ref, mode);
  return devs && scored(devs, test, PitchGame);
}

/** A singer's segments ([k, tracks]) scored under every alignment and the wrong-reference control. */
export function singerArms(segs, refs, app) {
  const K = Object.keys(refs).length;
  const arms = { mfcc: [], pitch: [], proportional: [], wrongRef: [], skipped: 0 };
  const kept = { right: [], wrong: [] };
  for (const [k, t] of segs) {
    const devs = segmentDevs(t, refs[k], "mfcc");
    if (!devs) {
      arms.skipped++;
      continue;
    }
    const main = scored(devs, t, app.PitchGame);
    kept.right.push([devs, t]);
    arms.mfcc.push(main);
    arms.pitch.push(segmentScore(t, refs[k], "pitch", app.PitchGame));
    arms.proportional.push(segmentScore(t, refs[k], "proportional", app.PitchGame));
    // The control never falls back to the right reference: a missing wrong one is left out
    const wrongDevs = K > 1 ? segmentDevs(t, refs[(k + 1) % K], "mfcc") : null;
    const wrong = wrongDevs && scored(wrongDevs, t, app.PitchGame);
    if (wrong) arms.wrongRef.push(wrong);
    if (wrongDevs) kept.wrong.push([wrongDevs, t]);
  }
  const key = keyArm(kept.right, app.PitchGame);
  return {
    mfcc: pool(arms.mfcc),
    pitch: pool(arms.pitch),
    proportional: pool(arms.proportional),
    wrongRef: pool(arms.wrongRef),
    keyNormalised: key.pooled,
    keyNormalisedWrongRef: keyArm(kept.wrong, app.PitchGame).pooled,
    keyOffsetCents: key.offset,
    skipped: arms.skipped
  };
}

/** EXPLORATORY: segments ([devs, test]) re-scored after removing the singer's key. */
function keyArm(kept, PitchGame) {
  const key = keyNormalise(kept.map(([d]) => d));
  return { offset: key.offset, pooled: pool(key.tracks.map((d, i) => scored(d, kept[i][1], PitchGame))) };
}

function scoreSong(dir, song, app, hashes) {
  const base = path.join(dir, "WavfileDataset", song);
  const segNo = (f) => Number(f.match(/_(\d+)\.wav$/)[1]);
  const segFiles = (singer) => readdirSync(path.join(base, singer)).filter((f) => /_\d+\.wav$/.test(f)).sort((p, q) => segNo(p) - segNo(q));
  const tracks = (singer) => segFiles(singer).map((f) => [segNo(f), trackOf(path.join(base, singer, f), app, hashes, dir)]);
  const refs = Object.fromEntries(tracks(SOURCE.reference));
  const out = {};
  for (const singer of readdirSync(base).filter((s) => s !== SOURCE.reference).sort()) out[singer] = singerArms(tracks(singer), refs, app);
  const self = Object.values(refs).map((r) => segmentScore(r, r, "mfcc", app.PitchGame));
  return { singers: out, referenceSelf: pool(self) };
}

const r3 = (v) => (v == null ? null : Math.round(v * 1000) / 1000);
const corr = (c) => ({ n: c.n, r: r3(c.pearson.value), rLower: r3(c.pearson.lower), rUpper: r3(c.pearson.upper), rho: r3(c.spearman.value), rhoLower: r3(c.spearman.lower), rhoUpper: r3(c.spearman.upper) });

/**
 * Pseudonyms S01-S20 in sorted order of the dataset's singer codes (the
 * reference singer is REF), so the result file does not repeat the codes.
 * Pseudonymous, not anonymous: the dataset is public and the order is known.
 */
export function pseudonyms(codes) {
  return { ...Object.fromEntries([...codes].sort().map((c, i) => [c, `S${String(i + 1).padStart(2, "0")}`])), [SOURCE.reference]: "REF" };
}

/** A dataset path with every singer code in it (a folder, or a file name's prefix) replaced by its pseudonym. */
export function pseudonymisePath(p, names) {
  return p
    .split("/")
    .map((seg) => seg.replace(/^([A-Z]{4})(?=_|$)/, (code) => names[code] ?? code))
    .join("/");
}

const PESNQ_SUBGROUPS = {
  countUnit: "people",
  dimensions: {
    sex: { notRecorded: "the PESnQ release does not record singers' sex" },
    ageBand: { notRecorded: "the PESnQ release does not record age" },
    phoneTier: { notRecorded: "16 kHz recordings; the release does not say what device made them" },
    browserFamily: { notRecorded: "offline run in Node, no browser" },
    snrClass: { notRecorded: "the release has no noise or SNR measurement" }
  }
};

/** One singer's line in the result file. */
function singerRow(v) {
  return {
    inZone: r3(v.mfcc.inZone),
    inZonePitchDtw: r3(v.pitch.inZone),
    inZoneProportional: r3(v.proportional.inZone),
    inZoneWrongRef: r3(v.wrongRef.inZone),
    perfect: r3(v.mfcc.perfect),
    voicing: r3(v.mfcc.voicing),
    targetless: r3(v.mfcc.targetless),
    keyOffsetCents: Math.round(v.keyOffsetCents),
    inZoneKeyNormalised: r3(v.keyNormalised.inZone),
    inZoneKeyNormalisedWrongRef: r3(v.keyNormalisedWrongRef.inZone),
    segments: v.mfcc.segments,
    skipped: v.skipped
  };
}

function summarise(songs, judges, pitchMeans) {
  const singers = Object.assign({}, ...songs.map((s) => s.singers));
  const judgeMean = Object.fromEntries(Object.entries(judges).map(([s, r]) => [s, r.reduce((a, v) => a + v, 0) / r.length]));
  const pick = (arm, key) => Object.fromEntries(Object.entries(singers).map(([s, v]) => [s, v[arm][key]]));
  const agreement = judgeAgreement(Object.keys(singers).sort().map((s) => judges[s]));
  const perJudge = Array.from({ length: 5 }, (_, j) => against(pick("mfcc", "inZone"), Object.fromEntries(Object.entries(judges).map(([s, r]) => [s, r[j]]))).pearson.value);
  const names = pseudonyms(Object.keys(singers));
  return {
    primary: corr(against(pick("mfcc", "inZone"), judgeMean)),
    appVsEachJudgeMeanR: r3(perJudge.reduce((a, v) => a + v, 0) / perJudge.length),
    secondary: {
      vsPitchRating: corr(against(pick("mfcc", "inZone"), pitchMeans)),
      pitchDtw: corr(against(pick("pitch", "inZone"), judgeMean)),
      proportional: corr(against(pick("proportional", "inZone"), judgeMean)),
      perfectShare: corr(against(pick("mfcc", "perfect"), judgeMean))
    },
    controls: {
      wrongReference: corr(against(pick("wrongRef", "inZone"), judgeMean)),
      voicingRate: corr(against(pick("mfcc", "voicing"), judgeMean)),
      referenceSelf: songs.map((s) => r3(s.referenceSelf.inZone))
    },
    exploratory: {
      addedAfterRun: true,
      note: "post hoc, not pre-registered: each singer's own key (circular mean of their deviations) removed before the game; hypothesis-generating only, this data cannot confirm it",
      keyNormalised: corr(against(pick("keyNormalised", "inZone"), judgeMean)),
      keyNormalisedVsPitchRating: corr(against(pick("keyNormalised", "inZone"), pitchMeans)),
      keyNormalisedWrongReference: corr(against(pick("keyNormalisedWrongRef", "inZone"), judgeMean)),
      absKeyOffset: corr(against(Object.fromEntries(Object.entries(singers).map(([s, v]) => [s, Math.abs(v.keyOffsetCents)])), judgeMean))
    },
    judges: {
      n: agreement.pairs,
      paperMeanPairwiseR: SOURCE.paperInterJudgeR,
      meanPairwiseR: r3(agreement.meanPairwiseR),
      pairwiseRange: [r3(agreement.minPairwiseR), r3(agreement.maxPairwiseR)],
      meanLeaveOneOutR: r3(agreement.meanLeaveOneOutR),
      icc21: { value: r3(agreement.icc21.value), lower: r3(agreement.icc21.lower), upper: r3(agreement.icc21.upper) }
    },
    perSinger: Object.fromEntries(
      Object.entries(singers)
        .sort()
        .map(([s, v]) => [names[s], singerRow(v)])
    ),
    subgroups: PESNQ_SUBGROUPS,
    subgroupCheck: checkSubgroupReport(PESNQ_SUBGROUPS)
  };
}

/** The hash of every file read, keyed by its path with the singer codes pseudonymised. */
function pseudonymousInputs(hashes, songs) {
  const names = pseudonyms(songs.flatMap((s) => Object.keys(s.singers)));
  return Object.fromEntries(Object.entries(hashes).map(([p, h]) => [pseudonymisePath(p, names), h]).sort());
}

function main() {
  const dir = ensureData();
  const app = loadApp();
  const hashes = {};
  const judgesText = readFileSync(path.join(dir, SOURCE.judgesFile));
  hashes[SOURCE.judgesFile] = sha(judgesText);
  const judges = parseJudges(judgesText.toString("utf8"));
  const pitchMeans = {};
  for (const song of SOURCE.songs) {
    const t = readFileSync(path.join(dir, SOURCE.pitchFile(song)));
    hashes[SOURCE.pitchFile(song)] = sha(t);
    Object.assign(pitchMeans, parseMeans(t.toString("utf8")));
  }
  const songs = SOURCE.songs.map((s) => scoreSong(dir, s, app, hashes));
  const appCommit = execFileSync("git", ["-C", ROOT, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  // appCommit pins the app's code; the script's own hash pins this file, which may be ahead of that commit
  const script = { path: "qa/eval/pesnq-check.mjs", sha256: sha(readFileSync(fileURLToPath(import.meta.url))) };
  const result = { plan: PLAN, source: { repo: SOURCE.repo, commit: SOURCE.commit }, appCommit, script, ranAt: new Date().toISOString(), ...summarise(songs, judges, pitchMeans), inputs: pseudonymousInputs(hashes, songs) };
  mkdirSync(path.join(ROOT, "qa/eval/results"), { recursive: true });
  writeFileSync(path.join(ROOT, "qa/eval/results/pesnq-check.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({ primary: result.primary, appVsEachJudgeMeanR: result.appVsEachJudgeMeanR, secondary: result.secondary, controls: result.controls, exploratory: result.exploratory, judges: result.judges }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
