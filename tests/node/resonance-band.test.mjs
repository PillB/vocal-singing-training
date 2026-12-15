// A Bluetooth call microphone reaches the page at the context's 48 kHz, so a
// sample-rate guard (the old `sr < 16000` in js/scenes/resonance.js) never
// stops the brightness (2–4 kHz) and vowel (formants to 4.8 kHz) readings
// from being made out of a band that is not there. The guard is now the
// band the probe hears (js/noise-guard.js NarrowbandProbe). Here an 8 kHz
// call path is simulated on a sung vowel, brought up to 48 kHz by a good
// resampler and by linear interpolation; the probe must call both narrow,
// and the kit must then read nothing, while the full-band vowel keeps its
// readings. On all 40 Vocadito excerpts: qa/eval/narrowband-probe.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
import { sincRead, linearRead } from "../../qa/eval/narrowband-probe.mjs";

const require = createRequire(import.meta.url);
const { NarrowbandProbe, BAND } = require("../../js/noise-guard.js");
const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

/** The shipped resonance kit, with the page's VTNoiseGuard.input (its band) under the test's hand. */
function kit() {
  const input = { band: null };
  const win = { VTNoiseGuard: { input } };
  const ctx = { window: win, document: { documentElement: { lang: "en" } }, Math, console, performance, Float32Array, Float64Array };
  runInNewContext(read("js/exercise-viz.js"), ctx);
  runInNewContext(read("js/scenes/resonance.js"), ctx);
  return { K: win.VTViz.scenes.resonanceKit, input };
}

/** An /a/ at 165 Hz (F1 750, F2 1200, a singer's 3 kHz peak) and a faint floor, `sec` seconds at `sr`. */
function vowel(sr, sec = 2.5) {
  const n = Math.round(sr * sec);
  const x = new Float32Array(n);
  const f0 = 165;
  const peak = (f, c, bw) => 1 / (1 + ((f - c) / bw) ** 2);
  for (let h = 1; h * f0 < sr / 2 - 200; h++) {
    const f = h * f0;
    const g = (0.06 / Math.sqrt(h)) * (peak(f, 750, 110) + 0.7 * peak(f, 1200, 140) + 0.25 * peak(f, 3000, 400) + 0.01);
    const ph = (h * 2.39996) % (2 * Math.PI);
    for (let i = 0; i < n; i++) x[i] += g * Math.sin((2 * Math.PI * f * i) / sr + ph);
  }
  let s = 11;
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    x[i] += ((s / 2 ** 32) * 2 - 1) * 3e-5;
  }
  return x;
}

/** The three paths at 48 kHz, as frames the engine would hand the probe. */
function paths() {
  const src = vowel(44100);
  const nb = sincRead(src, 44100, 8000, 3400, 0, Math.floor((src.length / 44100) * 8000));
  const at = { full: (t) => sincRead(src, 44100, 48000, 20000, t, 2048), narrow: (t) => sincRead(nb, 8000, 48000, 3800, t, 2048), narrowLinear: (t) => linearRead(nb, 8000, 48000, t, 2048) };
  const frames = {};
  for (const [k, f] of Object.entries(at)) {
    frames[k] = [];
    for (let t = 0.1; t < 2.3; t += 1024 / 48000) frames[k].push({ buf: f(t), sampleRate: 48000, sounding: true, rawFreq: 165 });
  }
  return frames;
}
const PATHS = paths();

function heard(name) {
  const p = new NarrowbandProbe();
  PATHS[name].forEach((f) => p.feed(f));
  return p;
}

test("the probe: a full-band vowel is full; the 8 kHz call path is narrow, with a good resampler or linear interpolation", () => {
  assert.ok(PATHS.full.length >= BAND.minFrames * BAND.every, "enough voiced frames for a verdict");
  const full = heard("full");
  assert.equal(full.verdict, "full", `ratio ${full.ratioDb?.toFixed(1)} dB, notch ${full.notchDb?.toFixed(1)} dB`);
  const good = heard("narrow");
  assert.equal(good.verdict, "narrow", `ratio ${good.ratioDb?.toFixed(1)} dB`);
  assert.ok(good.ratioDb < BAND.narrowDb, "nothing above 4.5 kHz");
  const linear = heard("narrowLinear");
  assert.equal(linear.verdict, "narrow", `ratio ${linear.ratioDb?.toFixed(1)} dB, notch ${linear.notchDb?.toFixed(1)} dB`);
  assert.ok(linear.ratioDb > BAND.narrowDb, "its images fill 4.5–7 kHz: the notch is what tells it");
  assert.ok(linear.notchDb < BAND.notchDb);
});

test("the readings: on the call path's verdict the kit reads no brightness and no vowel; on full band it reads both", () => {
  const { K, input } = kit();
  const mid = (name) => PATHS[name][40].buf;
  for (const name of ["narrow", "narrowLinear"]) {
    const band = heard(name).verdict;
    assert.equal(K.brightnessDb(K.powerSpectrum(mid(name)), 48000, band), null, `${name}: brightness`);
    assert.equal(K.formants(mid(name), 48000, band), null, `${name}: formants`);
    // As the modes call them: the band the app heard, not an argument
    input.band = band;
    assert.equal(K.brightnessDb(K.powerSpectrum(mid(name)), 48000), null, `${name}: brightness from the page's band`);
    assert.equal(K.formants(mid(name), 48000), null, `${name}: formants from the page's band`);
  }
  input.band = heard("full").verdict;
  const b = K.brightnessDb(K.powerSpectrum(mid("full")), 48000);
  assert.equal(typeof b, "number", "full band keeps its brightness");
  const f = K.formants(mid("full"), 48000);
  assert.ok(f && Math.abs(f.f1 - 750) < 150 && Math.abs(f.f2 - 1200) < 250, `full band keeps its vowel: ${JSON.stringify(f)}`);
  // Before any verdict (no band yet) the readings go on as they always did
  input.band = null;
  assert.equal(typeof K.brightnessDb(K.powerSpectrum(mid("full")), 48000), "number");
});

test("the rate still bounds the band: nothing over half of it is read, whatever the probe says", () => {
  const { K } = kit();
  const x = vowel(8000, 0.3).subarray(0, 2048);
  assert.equal(K.brightnessDb(K.powerSpectrum(x), 8000, "full"), null, "an 8 kHz context has no 2–4 kHz band to speak of");
  assert.equal(K.formants(x, 9000, "full"), null, "nor 4.8 kHz under a 9 kHz rate");
  assert.equal(K.bandReadable(48000, "full", 4000), true);
  assert.equal(K.bandReadable(48000, "narrow", 4000), false);
});
