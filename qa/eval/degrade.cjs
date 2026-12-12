/**
 * What a cheap phone, a call or a room does to a voice before the detector
 * hears it, as deterministic transforms on mono Float32 samples. The pitch
 * benchmark (qa/eval/pitch-benchmark.mjs) runs real singing through them, and
 * tests/node/pitch-degrade.test.mjs runs the synthetic voices through them
 * with the real detector (docs/eval/PITCH-DETECTOR-MODEL-CARD.md, "Devices
 * and rooms"). The list follows the audio-robustness literature's usual
 * corruptions (band-limiting and codecs, clipping, reverberation, automatic
 * gain, packet loss; e.g. Ko et al. 2017 for room impulses, the ITU-T G.711
 * and G.712 telephone channel, Hendrycks & Dietterich 2019 for the idea of a
 * fixed corruption suite with graded severities). Mains hum is already in
 * the synthetic voices (tests/helpers/pitch-sim.js humKind).
 *
 * Every transform returns a new Float32Array the length of its input; none
 * changes the input. Seeded ones take a `seed`; same seed, same samples.
 * Works in Node only (module.exports).
 */
"use strict";

/** mulberry32: small, seeded, the same sequence everywhere. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal from a uniform source (Box-Muller). */
function gauss(rnd) {
  const u = Math.max(rnd(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
}

/** RBJ cookbook biquad coefficients, normalised (a0 = 1). */
function biquad(type, f0, sr, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * f0) / sr;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b = type === "lowpass" ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
  return { b: b.map((v) => v / a0), a: [-2 * cos / a0, (1 - alpha) / a0] };
}

/** x through one biquad (direct form I). */
function filter(x, c) {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = c.b[0] * x[i] + c.b[1] * x1 + c.b[2] * x2 - c.a[0] * y1 - c.a[1] * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** Butterworth of order 2 * stages: `stages` biquads at Q = 1/sqrt(2) (a Linkwitz-Riley-like cascade, steep enough). */
function cascade(x, type, f0, sr, stages) {
  let y = x;
  for (let s = 0; s < stages; s++) y = filter(y, biquad(type, f0, sr));
  return y;
}

/**
 * The telephone channel's band (ITU-T G.712: 300-3400 Hz): high-pass and
 * low-pass, 24 dB per octave each. A man's fundamental under 300 Hz is cut
 * and has to be heard from its harmonics (the "missing fundamental").
 */
function bandLimit(x, sr, { lo = 300, hi = 3400 } = {}) {
  return cascade(cascade(x, "highpass", lo, sr, 2), "lowpass", Math.min(hi, sr * 0.45), sr, 2);
}

/** Linear-interpolation resampling (used after an anti-alias low-pass, or before an anti-image one). */
function resample(x, from, to) {
  const n = Math.max(1, Math.round((x.length * to) / from));
  const y = new Float32Array(n);
  const step = from / to;
  for (let i = 0; i < n; i++) {
    const p = i * step;
    const k = Math.floor(p);
    const w = p - k;
    const a = x[Math.min(k, x.length - 1)];
    const b = x[Math.min(k + 1, x.length - 1)];
    y[i] = a + (b - a) * w;
  }
  return y;
}

const MU = 255;

/** One sample through 8-bit mu-law (ITU-T G.711), encode then decode, input clipped to [-1, 1]. */
function muLaw(v) {
  const s = Math.max(-1, Math.min(1, v));
  const c = (Math.sign(s) * Math.log1p(MU * Math.abs(s))) / Math.log1p(MU);
  const q = Math.round(c * 127) / 127;
  return (Math.sign(q) * (Math.pow(1 + MU, Math.abs(q)) - 1)) / MU;
}

/**
 * A narrowband call: down to 8 kHz behind a 3.4 kHz anti-alias filter,
 * 8-bit mu-law, and back up to the original rate behind the same filter, so
 * the result is the original length and rate.
 */
function narrowband(x, sr) {
  const down = resample(cascade(x, "lowpass", 3400, sr, 3), sr, 8000);
  for (let i = 0; i < down.length; i++) down[i] = muLaw(down[i]);
  const up = cascade(resample(down, 8000, sr), "lowpass", 3400, sr, 3);
  const y = new Float32Array(x.length);
  y.set(up.subarray(0, Math.min(up.length, x.length)));
  return y;
}

/** Hard clipping at `ratio` of the input's peak (0.3: a level a phone's ADC overloads at, with gain too high). */
function clip(x, { ratio = 0.3 } = {}) {
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const t = peak * ratio;
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = Math.max(-t, Math.min(t, x[i]));
  return y;
}

/* —— reverberation: an exponentially decaying noise tail, convolved by FFT —— */

/** In-place radix-2 FFT of (re, im), length a power of two; inverse when `inv`. */
function fft(re, im, inv = false) {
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
  for (let len = 2; len <= n; len <<= 1) butterflies(re, im, len, inv);
  if (inv) for (let i = 0; i < n; i++) (re[i] /= n), (im[i] /= n);
}

function butterflies(re, im, len, inv) {
  const ang = ((inv ? 2 : -2) * Math.PI) / len;
  const wr = Math.cos(ang);
  const wi = Math.sin(ang);
  for (let i = 0; i < re.length; i += len) {
    let cr = 1;
    let ci = 0;
    for (let k = 0; k < len / 2; k++) {
      const a = i + k;
      const b = a + len / 2;
      const tr = re[b] * cr - im[b] * ci;
      const ti = re[b] * ci + im[b] * cr;
      re[b] = re[a] - tr;
      im[b] = im[a] - ti;
      re[a] += tr;
      im[a] += ti;
      const nr = cr * wr - ci * wi;
      ci = cr * wi + ci * wr;
      cr = nr;
    }
  }
}

/** Linear convolution of x and h, truncated to x's length. */
function convolve(x, h) {
  let n = 1;
  while (n < x.length + h.length - 1) n <<= 1;
  const xr = new Float64Array(n);
  const xi = new Float64Array(n);
  const hr = new Float64Array(n);
  const hi = new Float64Array(n);
  xr.set(x);
  hr.set(h);
  fft(xr, xi);
  fft(hr, hi);
  for (let i = 0; i < n; i++) {
    const r = xr[i] * hr[i] - xi[i] * hi[i];
    xi[i] = xr[i] * hi[i] + xi[i] * hr[i];
    xr[i] = r;
  }
  fft(xr, xi, true);
  return Float32Array.from(xr.subarray(0, x.length));
}

/**
 * A room's impulse response: the direct sound, then from 2 ms Gaussian noise
 * whose energy falls 60 dB in `rt60` seconds, scaled so the direct-to-
 * reverberant energy ratio is `drrDb` (0 dB: a phone held at arm's length in
 * a living room; negative: across a hard room). Lasts 1.2 * rt60.
 */
function roomImpulse(sr, { rt60 = 0.5, drrDb = 0, seed = 1 } = {}) {
  const n = Math.max(2, Math.round(1.2 * rt60 * sr));
  const h = new Float32Array(n);
  const rnd = prng(seed);
  const decay = (3 * Math.LN10) / rt60; // amplitude e^(-decay t): energy -60 dB at rt60
  const start = Math.round(0.002 * sr);
  let tail = 0;
  for (let i = start; i < n; i++) {
    h[i] = gauss(rnd) * Math.exp((-decay * i) / sr);
    tail += h[i] * h[i];
  }
  const scale = Math.sqrt(1 / (tail * 10 ** (drrDb / 10)));
  for (let i = start; i < n; i++) h[i] *= scale;
  h[0] = 1;
  return h;
}

/** x in a room (see roomImpulse). */
function reverb(x, sr, opts = {}) {
  return convolve(x, roomImpulse(sr, opts));
}

/**
 * A phone's automatic gain control: a peak follower (attack, release) and a
 * gain that brings it to `targetDb` dBFS, never past `maxGainDb`. In a pause
 * it turns the background up, which is what makes a quiet room's hiss look
 * like a voice.
 */
function agc(x, sr, { attackMs = 5, releaseMs = 300, targetDb = -12, maxGainDb = 30 } = {}) {
  const att = Math.exp(-1 / ((attackMs / 1000) * sr));
  const rel = Math.exp(-1 / ((releaseMs / 1000) * sr));
  const target = 10 ** (targetDb / 20);
  const maxGain = 10 ** (maxGainDb / 20);
  const y = new Float32Array(x.length);
  let env = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    env = a > env ? att * env + (1 - att) * a : rel * env + (1 - rel) * a;
    y[i] = x[i] * Math.min(maxGain, target / Math.max(env, 1e-9));
  }
  return y;
}

/** Packet loss: each `ms`-long block silenced with probability `rate` (a lost packet with no concealment). */
function dropouts(x, sr, { rate = 0.05, ms = 20, seed = 1 } = {}) {
  const y = Float32Array.from(x);
  const len = Math.max(1, Math.round((ms / 1000) * sr));
  const rnd = prng(seed);
  for (let i = 0; i < y.length; i += len) if (rnd() < rate) y.fill(0, i, Math.min(y.length, i + len));
  return y;
}

/**
 * The fixed suite, mild to severe within each kind: name -> (x, sr, seed) => y.
 * The benchmark and the synthetic test both read this list, so they test the
 * same corruptions.
 */
const SUITE = [
  ["telephone band (300-3400 Hz)", (x, sr) => bandLimit(x, sr)],
  ["narrowband call (8 kHz, 8-bit mu-law)", (x, sr) => narrowband(x, sr)],
  ["clipped at half the peak", (x) => clip(x, { ratio: 0.5 })],
  ["clipped at a fifth of the peak", (x) => clip(x, { ratio: 0.2 })],
  ["room, RT60 0.3 s, DRR 0 dB", (x, sr, seed) => reverb(x, sr, { rt60: 0.3, drrDb: 0, seed })],
  ["room, RT60 0.8 s, DRR -5 dB", (x, sr, seed) => reverb(x, sr, { rt60: 0.8, drrDb: -5, seed })],
  ["automatic gain control", (x, sr) => agc(x, sr)],
  ["5 % of 20 ms packets lost", (x, sr, seed) => dropouts(x, sr, { rate: 0.05, ms: 20, seed })]
];

module.exports = { prng, bandLimit, narrowband, muLaw, clip, roomImpulse, reverb, convolve, agc, dropouts, SUITE };
