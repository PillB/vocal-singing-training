/**
 * Calibrates and checks the narrowband probe (js/noise-guard.js
 * NarrowbandProbe) on real singing: the 40 excerpts of Vocadito (Bittner et
 * al. 2021, CC BY 4.0: 29 singers, phone and consumer microphones, 44.1 kHz),
 * each heard three ways at the page's 48 kHz:
 *
 *   full    44.1 kHz → 48 kHz (windowed sinc): the phone's own microphone;
 *   narrow  → 300–3400 Hz at 8 kHz → 48 kHz: a Bluetooth headset's call
 *           microphone (HFP CVSD), brought up to the context's rate by a
 *           good resampler (windowed sinc), and by the worst one in use
 *           (linear interpolation, `narrowLinear`), whose images of 1–3.4 kHz
 *           land at 4.6–7 kHz;
 *   wide    → 16 kHz (50–7000 Hz) → 48 kHz: a wideband headset (HFP mSBC),
 *           reported only: it does reach 4.8 kHz, so it is not narrow.
 *
 * Over each excerpt's voiced frames (Vocadito's own F0 annotation, as the
 * engine's `sounding && rawFreq`) with sound under the call edge (BAND.reachDb),
 * the probe's 4.5–7 kHz against 2–3.4 kHz ratio and its band-edge notch (3.6–4.4 kHz against 4.5–7 kHz), at its first
 * verdict (BAND.minFrames frames) and over the whole excerpt; and whether the resonance kit's brightness (2–4 kHz) and formants
 * read anything once the probe has spoken. Pass: every full excerpt reads
 * full and keeps its readings, every narrow one (both resamplers) reads
 * narrow and gives none. Restoring the old `sr < 16000` guard in
 * js/scenes/resonance.js (which a 48 kHz context always passes) fails it.
 *
 *   node qa/eval/narrowband-probe.mjs <vocadito dir> [--write docs/eval/narrowband-vocadito.json]
 *
 * The dataset is not in the repository (zenodo.org/record/5578807); the
 * result it gave is, and tests/node/narrowband-calibration.test.mjs holds
 * BAND.narrowDb inside the gap it measured.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const NG = require(path.join(ROOT, "js/noise-guard.js"));
const OUT_SR = 48000;
const FRAME = 2048;
const HOP = 1024;

/** The page's resonance kit (js/scenes/resonance.js), as shipped. */
export function resonanceKit() {
  const win = {};
  const ctx = { window: win, document: { documentElement: { lang: "en" } }, Math, console, performance, Float32Array, Float64Array };
  runInNewContext(readFileSync(path.join(ROOT, "js/exercise-viz.js"), "utf8"), ctx);
  runInNewContext(readFileSync(path.join(ROOT, "js/scenes/resonance.js"), "utf8"), ctx);
  return win.VTViz.scenes.resonanceKit;
}

/** A 16-bit PCM WAV's first channel, as floats, and its rate. */
export function readWav(file) {
  const b = readFileSync(file);
  let off = 12;
  let fmt = null;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === "fmt ") fmt = { ch: b.readUInt16LE(off + 10), sr: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    if (id === "data") {
      if (!fmt || fmt.bits !== 16) throw new Error(`${file}: 16-bit PCM only`);
      const n = Math.floor(size / (2 * fmt.ch));
      const x = new Float32Array(n);
      for (let i = 0; i < n; i++) x[i] = b.readInt16LE(off + 8 + i * 2 * fmt.ch) / 32768;
      return { x, sr: fmt.sr };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error(`${file}: no data chunk`);
}

const sinc = (v) => (v === 0 ? 1 : Math.sin(Math.PI * v) / (Math.PI * v));
/** Blackman window over |u| <= 1. */
const blackman = (u) => (Math.abs(u) >= 1 ? 0 : 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u));

/**
 * x (at `sr`) read at times `t0 + i / outSr`, i < n, through a windowed-sinc
 * low-pass at `fc` Hz (16 zero crossings either side): resampling with
 * anti-aliasing (or anti-imaging) in one step.
 */
export function sincRead(x, sr, outSr, fc, t0, n) {
  const y = new Float32Array(n);
  const zc = 16;
  const half = (zc / (2 * fc)) * sr; // input samples either side
  const scale = (2 * fc) / sr;
  for (let i = 0; i < n; i++) {
    const pos = (t0 + i / outSr) * sr;
    const a = Math.max(0, Math.ceil(pos - half));
    const b = Math.min(x.length - 1, Math.floor(pos + half));
    let acc = 0;
    for (let k = a; k <= b; k++) acc += x[k] * scale * sinc(scale * (pos - k)) * blackman((pos - k) / half);
    y[i] = acc;
  }
  return y;
}

/** x (at `sr`) read at `t0 + i / outSr` by straight lines between samples. */
export function linearRead(x, sr, outSr, t0, n) {
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const pos = (t0 + i / outSr) * sr;
    const k = Math.floor(pos);
    const f = pos - k;
    y[i] = k + 1 < x.length && k >= 0 ? x[k] * (1 - f) + x[k + 1] * f : 0;
  }
  return y;
}

/** The whole excerpt at `rate`, band-limited to `lo`..`hi` Hz (a codec's band). */
function bandAt(x, sr, rate, lo, hi) {
  const n = Math.floor((x.length / sr) * rate);
  const y = sincRead(x, sr, rate, hi, 0, n);
  if (!lo) return y;
  // Its low edge: a second-order high-pass (RBJ biquad), as a codec's input filter
  const w = (2 * Math.PI * lo) / rate;
  const q = Math.SQRT1_2;
  const al = Math.sin(w) / (2 * q);
  const cw = Math.cos(w);
  const a0 = 1 + al;
  const b0 = (1 + cw) / 2 / a0;
  const b1 = -(1 + cw) / a0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - al) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < n; i++) {
    const v = y[i];
    const out = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = out;
    y[i] = out;
  }
  return y;
}

/** Vocadito's F0 annotation: [time s, Hz] rows. */
function readF0(file) {
  return readFileSync(file, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(",").map(Number))
    .filter((r) => r.length === 2 && Number.isFinite(r[0]));
}

/** Pitch at time t (the nearest annotation), 0 when unvoiced. */
function f0At(rows, t) {
  const hop = rows.length > 1 ? rows[1][0] - rows[0][0] : 0.0058;
  const i = Math.min(rows.length - 1, Math.max(0, Math.round(t / hop)));
  return rows[i][1] > 0 ? rows[i][1] : 0;
}

/** The 48 kHz frames' start times whose centre is voiced, in order, up to what the probe reads. */
function voicedStarts(rows, seconds) {
  const out = [];
  const limit = NG.BAND.maxFrames * NG.BAND.every;
  for (let t = 0; t + FRAME / OUT_SR <= seconds && out.length < limit; t += HOP / OUT_SR) {
    const hz = f0At(rows, t + FRAME / OUT_SR / 2);
    if (hz > 0) out.push({ t, hz });
  }
  return out;
}

/** The probe over one path's frames, its first verdict, and what the resonance kit then reads. */
function probePath(frameAt, starts, K) {
  const probe = new NG.NarrowbandProbe();
  let first = null;
  let bright = 0;
  let formant = 0;
  for (const { t, hz } of starts) {
    const buf = frameAt(t);
    probe.feed({ buf, sampleRate: OUT_SR, sounding: true, rawFreq: hz });
    if (first == null && probe.verdict) first = { verdict: probe.verdict, ratioDb: probe.ratioDb, notchDb: probe.notchDb };
    if (!probe.verdict) continue;
    if (K.brightnessDb(K.powerSpectrum(buf), OUT_SR, probe.verdict) != null) bright += 1;
    if (hz < 300 && K.formants(buf, OUT_SR, probe.verdict)) formant += 1;
  }
  const examined = Math.floor(probe._seen / NG.BAND.every);
  return { first, verdict: probe.verdict, ratioDb: probe.ratioDb, notchDb: probe.notchDb, frames: probe.frames, examined, bright, formant };
}

const round = (v) => (v == null ? null : Math.round(v * 10) / 10);

/** One excerpt, three paths. */
export function evalTrack(wav, f0, K) {
  const { x, sr } = readWav(wav);
  const starts = voicedStarts(readF0(f0), x.length / sr);
  const nb = bandAt(x, sr, 8000, 300, 3400);
  const wb = bandAt(x, sr, 16000, 50, 7000);
  const paths = {
    full: (t) => sincRead(x, sr, OUT_SR, 0.95 * Math.min(sr, OUT_SR) / 2, t, FRAME),
    narrow: (t) => sincRead(nb, 8000, OUT_SR, 3800, t, FRAME),
    narrowLinear: (t) => linearRead(nb, 8000, OUT_SR, t, FRAME),
    wide: (t) => sincRead(wb, 16000, OUT_SR, 7600, t, FRAME)
  };
  const out = { voicedFrames: starts.length };
  for (const [name, at] of Object.entries(paths)) {
    const r = probePath(at, starts, K);
    out[name] = {
      verdict: r.verdict,
      ratioDb: round(r.ratioDb),
      notchDb: round(r.notchDb),
      firstVerdict: r.first?.verdict ?? null,
      firstRatioDb: round(r.first?.ratioDb),
      firstNotchDb: round(r.first?.notchDb),
      frames: r.frames,
      examined: r.examined,
      bright: r.bright,
      formant: r.formant
    };
  }
  return out;
}

/** What must hold for the probe to ship: full stays full and keeps its readings, narrow reads narrow and gives none. */
export function failures(tracks) {
  const bad = [];
  for (const [id, r] of Object.entries(tracks)) {
    if (r.full.verdict !== "full" || r.full.firstVerdict !== "full") bad.push(`${id}: full band read ${r.full.firstVerdict}/${r.full.verdict}`);
    if (!r.full.bright) bad.push(`${id}: full band lost its brightness readings`);
    for (const p of ["narrow", "narrowLinear"]) {
      if (r[p].verdict !== "narrow" || r[p].firstVerdict !== "narrow") bad.push(`${id}: ${p} read ${r[p].firstVerdict}/${r[p].verdict}`);
      if (r[p].bright || r[p].formant) bad.push(`${id}: ${p} still gave ${r[p].bright} brightness and ${r[p].formant} formant readings`);
    }
  }
  return bad;
}

/** The gap between the two: the quietest full-band ratio and the loudest narrow one, first verdicts included. */
export function summarize(tracks) {
  const all = Object.values(tracks);
  const vals = (p, k = "ratioDb", f = "firstRatioDb") => all.flatMap((r) => [r[p][k], r[p][f]]).filter((v) => v != null);
  const notch = (p) => vals(p, "notchDb", "firstNotchDb");
  return {
    fullMinDb: Math.min(...vals("full")),
    narrowMaxDb: Math.max(...vals("narrow")),
    narrowLinearMaxDb: Math.max(...vals("narrowLinear")),
    wideMinDb: Math.min(...vals("wide")),
    narrowDb: NG.BAND.narrowDb,
    fullNotchMinDb: Math.min(...notch("full")),
    wideNotchMinDb: Math.min(...notch("wide")),
    narrowLinearNotchMaxDb: Math.max(...notch("narrowLinear")),
    notchDb: NG.BAND.notchDb,
    // The frames with sound under the edge (BAND.reachDb) the verdict rested on, of those the probe examined
    fullMinFrames: Math.min(...all.map((r) => r.full.frames)),
    fullKeptShare: Math.round((1000 * all.reduce((a, r) => a + r.full.frames, 0)) / Math.max(1, all.reduce((a, r) => a + r.full.examined, 0))) / 1000,
    reachDb: NG.BAND.reachDb
  };
}

async function main() {
  const [dir, flag, out] = process.argv.slice(2);
  if (!dir) {
    console.error("usage: node qa/eval/narrowband-probe.mjs <vocadito dir> [--write file.json]");
    process.exit(2);
  }
  const K = resonanceKit();
  const ids = readdirSync(path.join(dir, "Audio"))
    .map((f) => /^vocadito_(\d+)\.wav$/.exec(f)?.[1])
    .filter(Boolean)
    .sort((a, b) => a - b);
  const tracks = {};
  for (const id of ids) {
    tracks[id] = evalTrack(path.join(dir, "Audio", `vocadito_${id}.wav`), path.join(dir, "Annotations/F0", `vocadito_${id}_f0.csv`), K);
    const r = tracks[id];
    const line = ["full", "narrow", "narrowLinear", "wide"].map((p) => `${p} ${r[p].ratioDb}/${r[p].notchDb} [${r[p].firstVerdict}→${r[p].verdict}]`);
    console.log(`${id.padStart(2)}  ${line.join("  ")}`);
  }
  const summary = summarize(tracks);
  const bad = failures(tracks);
  console.log(summary);
  if (flag === "--write" && out) {
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ dataset: "Vocadito (40 excerpts, 44.1 kHz)", band: NG.BAND, summary, tracks }, null, 2) + "\n");
  }
  if (ids.length !== 40) bad.push(`expected 40 excerpts, found ${ids.length}`);
  if (bad.length) {
    console.error(`FAIL: ${bad.length}\n` + bad.join("\n"));
    process.exit(1);
  }
  console.log(`PASS: ${ids.length} excerpts`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
