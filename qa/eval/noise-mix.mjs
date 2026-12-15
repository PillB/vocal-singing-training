/**
 * Signal tools for the noise benchmark (qa/eval/noise-benchmark.mjs): the
 * ITU-T P.56 active level, mixing at an active-level SNR, resampling,
 * filters, FFT convolution with a room response, and the interferer tracks
 * (noise beds, events laid end to end, babble). Plain Float32Array in and
 * out; nothing here knows about the detector.
 */
import { prng } from "./pitch-metrics.mjs";

/* ---------- ITU-T P.56 method B active level ---------- */

/** P.56's constants: envelope time constant, hangover and margin. */
export const P56 = { T: 0.03, H: 0.2, M: 15.9 };
const P56_THRESHOLDS = Array.from({ length: 16 }, (_, j) => 2 ** (j - 15)); // 2^-15 ... 1, 6 dB apart

/** Per threshold, how many samples count as active (envelope at or over it, plus the hangover). */
function activityCounts(x, sr) {
  const g = Math.exp(-1 / (sr * P56.T));
  const I = Math.ceil(P56.H * sr);
  const J = P56_THRESHOLDS.length;
  const a = new Float64Array(J);
  const h = new Float64Array(J).fill(I);
  let [p, q] = [0, 0];
  for (let i = 0; i < x.length; i++) {
    p = g * p + (1 - g) * Math.abs(x[i]);
    q = g * q + (1 - g) * p;
    for (let j = 0; j < J; j++) {
      if (q >= P56_THRESHOLDS[j]) [a[j], h[j]] = [a[j] + 1, 0];
      else if (h[j] < I) [a[j], h[j]] = [a[j] + 1, h[j] + 1];
    }
  }
  return a;
}

/**
 * The active level of `x` in dB re full scale (10 log10 of the mean power
 * over active samples) and its activity factor, by P.56 method B: the
 * threshold whose active level sits M dB above it, interpolated between
 * the two thresholds around it. Silence gives -Infinity.
 * @returns {{ db: number, activity: number }}
 */
export function activeLevel(x, sr) {
  let sq = 0;
  for (let i = 0; i < x.length; i++) sq += x[i] * x[i];
  if (!(sq > 0)) return { db: -Infinity, activity: 0 };
  const a = activityCounts(x, sr);
  const A = (j) => 10 * Math.log10(sq / a[j]);
  const delta = (j) => A(j) - 20 * Math.log10(P56_THRESHOLDS[j]);
  let j = 0;
  while (j < a.length && a[j] > 0 && delta(j) > P56.M) j++;
  if (j === 0) return { db: A(0), activity: a[0] / x.length };
  if (j === a.length || !(a[j] > 0)) return { db: A(j - 1), activity: a[j - 1] / x.length };
  const f = (delta(j - 1) - P56.M) / (delta(j - 1) - delta(j));
  const db = A(j - 1) + f * (A(j) - A(j - 1));
  return { db, activity: sq / 10 ** (db / 10) / x.length };
}

/** RMS level in dB re full scale (what P.56 gives for a steady signal). */
export function rmsDb(x) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return 10 * Math.log10(s / x.length);
}

/**
 * `voice + g * interferer` with g chosen so that the voice's active level
 * is `snrDb` over the interferer's; also returns g. The interferer is
 * already as long as the voice.
 */
export function mixAtSnr(voice, interferer, sr, snrDb) {
  const v = activeLevel(voice, sr).db;
  const n = activeLevel(interferer, sr).db;
  const g = Number.isFinite(n) ? 10 ** ((v - snrDb - n) / 20) : 0;
  const y = new Float32Array(voice.length);
  for (let i = 0; i < y.length; i++) y[i] = voice[i] + g * interferer[i];
  return { y, gain: g };
}

/* ---------- resampling ---------- */

function bessel0(x) {
  let [s, t] = [1, 1];
  for (let k = 1; k < 30; k++) {
    t *= (x / (2 * k)) ** 2;
    s += t;
  }
  return s;
}

const KERNEL_ZEROS = 24;
const KERNEL_RES = 512;
let kernelTable = null;

/** The Kaiser-windowed sinc (beta 8.6) tabulated at KERNEL_RES points per zero crossing, over KERNEL_ZEROS crossings. */
function kernel() {
  if (kernelTable) return kernelTable;
  const n = KERNEL_ZEROS * KERNEL_RES + 2;
  const norm = bessel0(8.6);
  kernelTable = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const d = i / KERNEL_RES;
    const w = d / KERNEL_ZEROS;
    kernelTable[i] = w >= 1 ? 0 : (d === 0 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d)) * (bessel0(8.6 * Math.sqrt(1 - w * w)) / norm);
  }
  return kernelTable;
}

/**
 * Band-limited resampling by a Kaiser-windowed sinc (beta 8.6, 24 zero
 * crossings each side at the lower of the two Nyquist frequencies, cut at
 * 0.95 of it). Good to about -80 dB aliasing: far below any noise level here.
 */
export function resample(x, srIn, srOut) {
  if (srIn === srOut) return Float32Array.from(x);
  const K = kernel();
  const ratio = srOut / srIn;
  const fc = 0.95 * Math.min(1, ratio); // cut-off in input-sample units
  const half = Math.ceil(KERNEL_ZEROS / fc);
  const y = new Float32Array(Math.floor(x.length * ratio));
  for (let i = 0; i < y.length; i++) {
    const t = i / ratio;
    const k0 = Math.floor(t);
    let s = 0;
    for (let k = Math.max(0, k0 - half + 1); k <= Math.min(x.length - 1, k0 + half); k++) {
      const pos = Math.abs(t - k) * fc * KERNEL_RES;
      const p0 = Math.floor(pos);
      if (p0 + 1 >= K.length) continue;
      s += x[k] * (K[p0] + (K[p0 + 1] - K[p0]) * (pos - p0));
    }
    y[i] = s * fc;
  }
  return y;
}

/* ---------- filters ---------- */

/** RBJ cookbook biquad coefficients, normalised: [b0, b1, b2, a1, a2]. */
export function biquad(type, f, sr, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * f) / sr;
  const [cs, al] = [Math.cos(w), Math.sin(w) / (2 * q)];
  const a0 = 1 + al;
  const b = type === "highpass" ? [(1 + cs) / 2, -(1 + cs), (1 + cs) / 2] : [(1 - cs) / 2, 1 - cs, (1 - cs) / 2];
  return [b[0] / a0, b[1] / a0, b[2] / a0, (-2 * cs) / a0, (1 - al) / a0];
}

/** `x` through a cascade of biquads. */
export function filter(x, sections) {
  let y = Float32Array.from(x);
  for (const [b0, b1, b2, a1, a2] of sections) {
    const out = new Float32Array(y.length);
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    for (let i = 0; i < y.length; i++) {
      const v = b0 * y[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      [x2, x1, y2, y1] = [x1, y[i], y1, v];
      out[i] = v;
    }
    y = out;
  }
  return y;
}

/**
 * The phone bands: a phone's MEMS mic (2nd-order high-pass at 150 Hz), a
 * Bluetooth headset's wideband voice link (16 kHz, 50-7000 Hz) and its
 * narrowband one (8 kHz, 300-3400 Hz), each back at `sr` afterwards.
 */
export function phoneBand(x, sr, kind) {
  if (kind === "mems") return filter(x, [biquad("highpass", 150, sr)]);
  const [rate, lo, hi] = kind === "bt16k" ? [16000, 50, 7000] : [8000, 300, 3400];
  const down = resample(x, sr, rate);
  const band = filter(down, [biquad("highpass", lo, rate), biquad("highpass", lo, rate), biquad("lowpass", hi, rate), biquad("lowpass", hi, rate)]);
  const up = resample(band, rate, sr);
  const y = new Float32Array(x.length);
  y.set(up.subarray(0, Math.min(up.length, y.length)));
  return y;
}

/* ---------- FFT convolution (rooms) ---------- */

/** In-place iterative radix-2 FFT on separate real and imaginary arrays (length a power of two). */
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) swap(re, im, i, j);
  }
  for (let len = 2; len <= n; len <<= 1) butterflies(re, im, len, inverse);
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

function swap(re, im, i, j) {
  const [r, m] = [re[i], im[i]];
  re[i] = re[j];
  im[i] = im[j];
  re[j] = r;
  im[j] = m;
}

function butterflies(re, im, len, inverse) {
  const half = len >> 1;
  const ang = ((inverse ? 2 : -2) * Math.PI) / len;
  for (let k = 0; k < half; k++) {
    const cr = Math.cos(ang * k);
    const ci = Math.sin(ang * k);
    for (let i = k; i < re.length; i += len) {
      const b = i + half;
      const tr = re[b] * cr - im[b] * ci;
      const ti = re[b] * ci + im[b] * cr;
      re[b] = re[i] - tr;
      im[b] = im[i] - ti;
      re[i] += tr;
      im[i] += ti;
    }
  }
}

/** `x` convolved with `h`, cut to x's length (overlap-add, blocks of 2^16). */
export function convolve(x, h) {
  let n = 1;
  while (n < 2 * h.length) n <<= 1;
  n = Math.max(n, 1 << 16);
  const step = n - h.length + 1;
  const [hr, hi] = [new Float64Array(n), new Float64Array(n)];
  hr.set(h);
  fft(hr, hi);
  const y = new Float32Array(x.length);
  for (let s = 0; s < x.length; s += step) {
    const [br, bi] = [new Float64Array(n), new Float64Array(n)];
    br.set(x.subarray(s, Math.min(x.length, s + step)));
    fft(br, bi);
    for (let k = 0; k < n; k++) {
      const r = br[k] * hr[k] - bi[k] * hi[k];
      bi[k] = br[k] * hi[k] + bi[k] * hr[k];
      br[k] = r;
    }
    fft(br, bi, true);
    for (let k = 0; k < n && s + k < y.length; k++) y[s + k] += br[k];
  }
  return y;
}

/** A room response with its direct path (its largest peak) moved to lag 0 and its level set so the direct path is 1. */
export function alignRir(h) {
  let at = 0;
  for (let i = 1; i < h.length; i++) if (Math.abs(h[i]) > Math.abs(h[at])) at = i;
  const g = 1 / h[at];
  return Float32Array.from(h.subarray(at), (v) => v * g);
}

/* ---------- interferer tracks ---------- */

/** `n` samples of a long noise bed from a seeded offset inside [from, to), wrapping around inside that window. */
export function bedSlice(bed, n, { from = 0, to = bed.length, seed = 1 } = {}) {
  const len = to - from;
  const off = Math.floor(prng(seed)() * len);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) y[i] = bed[from + ((off + i) % len)];
  return y;
}

/**
 * Event clips laid end to end with seeded gaps of `gapSec` [lo, hi] seconds
 * until `n` samples are filled; each clip normalised to the same RMS so no
 * one event dominates. Clips are taken in a seeded order.
 */
export function eventTrack(clips, n, sr, { seed = 1, gapSec = [0.5, 3] } = {}) {
  const rnd = prng(seed);
  const y = new Float32Array(n);
  const order = clips.map((c, i) => [rnd(), i]).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
  let [at, k] = [Math.floor(rnd() * gapSec[1] * sr), 0];
  while (at < n && clips.length) {
    const c = clips[order[k++ % clips.length]];
    const g = 10 ** (-20 / 20) / Math.sqrt(10 ** (rmsDb(c) / 10) || 1);
    for (let i = 0; i < c.length && at + i < n; i++) y[at + i] += c[i] * g;
    at += c.length + Math.floor((gapSec[0] + rnd() * (gapSec[1] - gapSec[0])) * sr);
  }
  return y;
}

/** Talkers summed at equal active level (each from its own seeded offset): babble with `talkers.length` voices. */
export function babble(talkers, n, sr, seed = 1) {
  const y = new Float32Array(n);
  talkers.forEach((t, k) => {
    const s = bedSlice(t, n, { seed: seed * 31 + k });
    const g = 10 ** ((-26 - activeLevel(s, sr).db) / 20);
    for (let i = 0; i < n; i++) y[i] += s[i] * g;
  });
  return y;
}
