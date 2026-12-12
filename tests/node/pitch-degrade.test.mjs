/**
 * What a cheap phone, a call or a room does to a voice, and what the shipped
 * detector makes of it (qa/eval/degrade.cjs; docs/eval/PITCH-DETECTOR-MODEL-CARD.md,
 * "Devices and rooms").
 *
 * The first block checks each corruption is the one it is named for, against
 * a stated property of the real thing (a telephone band's edges, mu-law's
 * level-independent error, a room's decay time, a gain control's level, a
 * packet-loss rate), and checks each check against a stand-in that lacks the
 * property, so a check that passes anything is caught. The second runs sung
 * lines through each corruption and the real detector: the device-side ones
 * must change almost nothing, and the same rule must turn red on a hard room,
 * the corruption that does break it today. The third pins that known weakness
 * as a ceiling, so it can only get better.
 * `node qa/mutate.mjs pitch` plants defects in the corruptions (DEV1-DEV9).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const D = require("../../qa/eval/degrade.cjs");
const Sim = require("../helpers/pitch-sim.js");
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const SR = 48000;

const sine = (f, amp = 0.5, n = SR) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / SR));
const rms = (x, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
/** Level change in dB of a sine through fn, read after the filters settle. */
const gainDb = (fn, f) => {
  const x = sine(f);
  return 20 * Math.log10(rms(fn(x, SR), 12000, 40000) / rms(x, 12000, 40000));
};
const snrDb = (x, y) => {
  let s = 0;
  let e = 0;
  for (let i = 0; i < x.length; i++) {
    s += x[i] * x[i];
    e += (y[i] - x[i]) ** 2;
  }
  return 10 * Math.log10(s / e);
};

/* —— the corruptions are what they are named —— */

/** What a telephone band must do: a man's fundamental at 100 Hz cut, speech at 1 kHz kept, 5 kHz cut. */
function bandProblems(fn) {
  const out = [];
  if (!(gainDb(fn, 100) <= -30)) out.push(`100 Hz at ${gainDb(fn, 100).toFixed(1)} dB`);
  if (!(Math.abs(gainDb(fn, 1000)) <= 0.5)) out.push(`1 kHz at ${gainDb(fn, 1000).toFixed(1)} dB`);
  if (!(gainDb(fn, 5000) <= -12)) out.push(`5 kHz at ${gainDb(fn, 5000).toFixed(1)} dB`);
  return out;
}

test("telephone band: the low fundamental and the top are cut, the middle kept", () => {
  assert.deepEqual(bandProblems(D.bandLimit), []);
  // Wrong: no filter at all, and a filter whose high-pass is gone (a man's fundamental left in).
  assert.ok(bandProblems((x) => x).length >= 2, "an untouched signal must fail the band check");
  assert.match(bandProblems((x, sr) => D.bandLimit(x, sr, { lo: 20 })).join(), /100 Hz/);
});

/** 8-bit mu-law (G.711): about 38 dB SNR loud, and still about that 40 dB down, where 8-bit linear falls apart. */
function muLawProblems(q) {
  const out = [];
  const loud = sine(440, 0.5);
  const quiet = sine(440, 0.005);
  const a = snrDb(loud, loud.map(q));
  const b = snrDb(quiet, quiet.map(q));
  if (!(a >= 33 && a <= 43)) out.push(`loud SNR ${a.toFixed(1)} dB`);
  if (!(b >= 25)) out.push(`-46 dBFS SNR ${b.toFixed(1)} dB`);
  return out;
}

test("narrowband call: 8-bit mu-law keeps its error near 38 dB under the signal at any level, and nothing over 4 kHz passes", () => {
  assert.deepEqual(muLawProblems(D.muLaw), []);
  // Wrong: 8-bit linear (fine loud, ruined quiet) and 16-bit (no codec at all).
  assert.match(muLawProblems((v) => Math.round(v * 127) / 127).join(), /-46 dBFS/);
  assert.match(muLawProblems((v) => Math.round(v * 32767) / 32767).join(), /loud SNR/);
  assert.ok(gainDb(D.narrowband, 5000) <= -25, `5 kHz through the call at ${gainDb(D.narrowband, 5000).toFixed(1)} dB`);
  assert.ok(Math.abs(gainDb(D.narrowband, 1000)) <= 1, `1 kHz through the call at ${gainDb(D.narrowband, 1000).toFixed(1)} dB`);
  assert.equal(D.narrowband(sine(440), SR).length, SR, "the call comes back at the original length and rate");
});

test("clipping: nothing past the threshold, and a fifth of the peak flattens a real share of a vowel", () => {
  const v = Sim.render({ kind: "vowel", voice: "female", vowel: "a", f0: 330, sec: 0.5, seed: 2 }, SR).x;
  let peak = 0;
  for (const s of v) peak = Math.max(peak, Math.abs(s));
  const y = D.clip(v, { ratio: 0.2 });
  const flat = y.filter((s) => Math.abs(Math.abs(s) - 0.2 * peak) < 1e-6).length / y.length;
  assert.ok(Math.max(...y.map(Math.abs)) <= 0.2 * peak + 1e-7);
  assert.ok(flat > 0.1, `only ${(flat * 100).toFixed(1)} % of samples at the rail`);
  assert.equal(D.clip(v, { ratio: 1 }).every((s, i) => s === v[i]), true, "a threshold at the peak changes nothing");
});

/** RT60 from the impulse's Schroeder decay curve (T20: -5 to -25 dB, times 3), and its direct-to-reverberant ratio. */
function roomOf(h) {
  const e = new Float64Array(h.length);
  let acc = 0;
  for (let i = h.length - 1; i >= 0; i--) e[i] = acc += h[i] * h[i];
  const level = (i) => 10 * Math.log10(e[i] / e[0]);
  const at = (db) => e.findIndex((_, i) => level(i) <= db);
  return { rt60: ((at(-25) - at(-5)) / SR) * 3, drr: 10 * Math.log10((h[0] * h[0]) / (e[1] || 1e-12)) };
}

test("rooms: the impulse decays 60 dB in the RT60 asked for and has the direct-to-reverberant ratio asked for", () => {
  for (const [rt60, drrDb] of [[0.3, 0], [0.8, -5]]) {
    const r = roomOf(D.roomImpulse(SR, { rt60, drrDb, seed: 3 }));
    assert.ok(Math.abs(r.rt60 - rt60) / rt60 < 0.1, `RT60 ${r.rt60.toFixed(3)} s, asked ${rt60}`);
    assert.ok(Math.abs(r.drr - drrDb) < 0.5, `DRR ${r.drr.toFixed(2)} dB, asked ${drrDb}`);
  }
  // Wrong: a tail that falls 20 dB, not 60, in the same time reads three times longer.
  const slow = D.roomImpulse(SR, { rt60: 0.3, seed: 3 }).map((v, i) => (i < 96 ? v : v * Math.exp(((2 * Math.LN10) * i) / SR / 0.3)));
  assert.ok(roomOf(slow).rt60 > 0.6, "the decay check must catch a 20 dB tail");
});

test("rooms: the convolution is a true linear convolution (FFT result equals the direct sum)", () => {
  const rnd = D.prng(11);
  // 256 + 70 - 1 samples need a 512-point transform; a 256-point one would wrap the tail onto the start.
  const x = Float32Array.from({ length: 256 }, () => rnd() - 0.5);
  const h = Float32Array.from({ length: 70 }, () => rnd() - 0.5);
  const y = D.convolve(x, h);
  for (let n = 0; n < x.length; n += 17) {
    let s = 0;
    for (let k = 0; k <= Math.min(n, h.length - 1); k++) s += h[k] * x[n - k];
    assert.ok(Math.abs(y[n] - s) < 1e-4, `sample ${n}: ${y[n]} against ${s}`);
  }
});

test("automatic gain: a voice 30 dB quieter comes out at the same level once the gain has settled", () => {
  const x = new Float32Array(3 * SR);
  for (let i = 0; i < x.length; i++) x[i] = (i < 1.5 * SR ? 0.01 : 0.316) * Math.sin((2 * Math.PI * 1000 * i) / SR);
  const y = D.agc(x, SR);
  const a = 20 * Math.log10(rms(y, 1.0 * SR, 1.5 * SR));
  const b = 20 * Math.log10(rms(y, 2.5 * SR, 3 * SR));
  assert.ok(Math.abs(a - b) < 2, `quiet half at ${a.toFixed(1)} dB, loud half at ${b.toFixed(1)} dB`);
  // Wrong: no gain control keeps the 30 dB step.
  const c = 20 * Math.log10(rms(x, 1.0 * SR, 1.5 * SR) / rms(x, 2.5 * SR, 3 * SR));
  assert.ok(Math.abs(c) > 25);
});

test("lost packets: about the asked share of 20 ms blocks goes silent, the same ones for the same seed", () => {
  const x = new Float32Array(60 * SR).fill(0.5);
  const y = D.dropouts(x, SR, { rate: 0.05, ms: 20, seed: 4 });
  const lost = y.filter((v) => v === 0).length / y.length;
  assert.ok(Math.abs(lost - 0.05) < 0.01, `${(lost * 100).toFixed(1)} % lost, asked 5 %`);
  assert.deepEqual(Array.from(D.dropouts(x, SR, { rate: 0.05, seed: 4 }).subarray(0, 48000)), Array.from(y.subarray(0, 48000)));
  assert.equal(x[0], 0.5, "the input is not changed");
});

/* —— the detector through each corruption —— */

function engine() {
  const win = { addEventListener() {}, removeEventListener() {} };
  const ctx = { window: win, Float32Array, Math, performance, console, setTimeout, clearTimeout };
  runInNewContext(read("js/pitch-visualizer.js"), ctx);
  runInNewContext(read("js/practice-engine.js"), ctx);
  return new win.VTPracticeEngine();
}
const eng = engine();

/** A sung line: a scale up a fifth and an octave, back down, then a high note and a low note alone (two gaps a room fills). */
function line(base) {
  const steps = [0, 2, 4, 5, 7, 12, 7, 0];
  const path = steps.map((s, i) => [0.1 + i * 0.35, 0.45 + i * 0.35, base * 2 ** (s / 12)]);
  path.push([3.4, 3.8, base * 2], [4.4, 4.8, base]);
  return path;
}

/**
 * The detector's frames on the line: the share of sung frames with a reading
 * (pitched), the share of readings 50 cents or more off (wrong), and the
 * share of silent frames with a reading (falseAlarm).
 */
function score(sig) {
  let sung = 0;
  let pitched = 0;
  let wrong = 0;
  let silent = 0;
  let falseAlarm = 0;
  for (const f of Sim.frames(sig, SR)) {
    eng._detectPitch(f.buf, SR);
    const est = eng._latestRawPitch;
    if (f.voiced === 0) {
      silent++;
      if (est != null) falseAlarm++;
    } else if (f.voiced >= 0.95) {
      sung++;
      if (est == null) continue;
      pitched++;
      if (!(Math.abs(1200 * Math.log2(est / f.truth)) < 50)) wrong++;
    }
  }
  return { pitched: pitched / sung, wrong: pitched ? wrong / pitched : 0, falseAlarm: falseAlarm / silent };
}

/** A pink background 40 dB under the voice: the hiss an automatic gain turns up in the gaps. */
function withBed(sig) {
  const nz = Sim.noise("pink", sig.x.length, SR, Sim.prng(9));
  let s = 0;
  let k = 0;
  for (let i = 0; i < sig.x.length; i++) if (sig.env[i] > 0.5) (s += sig.x[i] ** 2), k++;
  const scale = (Math.sqrt(s / k) / rms(nz)) * 10 ** (-40 / 20);
  return { ...sig, x: sig.x.map((v, i) => v + nz[i] * scale) };
}

const LINES = [
  ["a low man's /a/ from G2", { voice: "male", vowel: "a" }, 98],
  ["a man's /o/ from C3", { voice: "male", vowel: "o" }, 130.81],
  ["a woman's /a/ from A3", { voice: "female", vowel: "a" }, 220],
  ["a woman's /a/ from G4", { voice: "female", vowel: "a" }, 392]
].map(([label, v, base]) => [label, withBed(Sim.render({ kind: "path", path: line(base), sec: 5.4, seed: 5, ...v }, SR))]);
const CLEAN = new Map(LINES.map(([label, sig]) => [label, score(sig)]));
const BY_NAME = new Map(D.SUITE);
const DEVICE_SIDE = D.SUITE.filter(([name]) => !name.startsWith("room"));

/** The rule a device-side corruption must meet: at most 5 points fewer readings, 2 more wrong notes, 2 more false alarms than clean. */
function harmProblems(name, fn) {
  const out = [];
  for (const [label, sig] of LINES) {
    const c = CLEAN.get(label);
    const d = score({ ...sig, x: fn(sig.x, SR, 7) });
    if (!(d.pitched >= c.pitched - 0.05 - EPS)) out.push(`${name}, ${label}: readings ${pct(d.pitched)} against ${pct(c.pitched)} clean`);
    if (!(d.wrong <= c.wrong + 0.02 + EPS)) out.push(`${name}, ${label}: wrong notes ${pct(d.wrong)} against ${pct(c.wrong)} clean`);
    if (!(d.falseAlarm <= c.falseAlarm + 0.02 + EPS)) out.push(`${name}, ${label}: false alarms ${pct(d.falseAlarm)} against ${pct(c.falseAlarm)} clean`);
  }
  return out;
}
/** Shares are counts over counts: a tie on the line must not turn on the last bit of a float. */
const EPS = 1e-9;
const pct = (v) => `${(v * 100).toFixed(1)} %`;

test("the device side (telephone band, a call, clipping, automatic gain, lost packets) leaves the detector's readings almost as clean", () => {
  assert.equal(DEVICE_SIDE.length, 6, "six device-side corruptions in the suite");
  for (const [label, c] of CLEAN) assert.ok(c.pitched > 0.9 && c.wrong < 0.08 && c.falseAlarm < 0.02, `${label} clean: ${JSON.stringify(c)}`);
  const problems = DEVICE_SIDE.flatMap(([name, fn]) => harmProblems(name, fn));
  assert.deepEqual(problems, []);
});

test("the same rule turns red on a hard room: the detector's known weakness is real, not missed by the check", () => {
  const problems = harmProblems("hard room", BY_NAME.get("room, RT60 0.8 s, DRR -5 dB"));
  assert.ok(problems.some((p) => /wrong notes/.test(p)), problems.join("\n"));
  assert.ok(problems.some((p) => /false alarms/.test(p)), problems.join("\n"));
});

test("rooms, as they stand: a small room stays under 12 % wrong notes, a hard room under 40 %, and neither may get worse", () => {
  // Measured on 2026-12-11 (docs/eval/PITCH-DETECTOR-MODEL-CARD.md, Devices and rooms): RT60 0.3 s at most 9.8 %
  // wrong and 18 % of silent frames read (the tail), RT60 0.8 s at most 36.9 % wrong (mostly an octave down after
  // the leap, the lower note still ringing) and 68 % of silent frames read.
  const ceilings = [["room, RT60 0.3 s, DRR 0 dB", 0.12, 0.22], ["room, RT60 0.8 s, DRR -5 dB", 0.4, 0.72]];
  for (const [name, wrongMax, alarmMax] of ceilings) {
    for (const [label, sig] of LINES) {
      const d = score({ ...sig, x: BY_NAME.get(name)(sig.x, SR, 7) });
      assert.ok(d.wrong <= wrongMax, `${name}, ${label}: wrong notes ${pct(d.wrong)}, ceiling ${pct(wrongMax)}`);
      assert.ok(d.falseAlarm <= alarmMax, `${name}, ${label}: false alarms ${pct(d.falseAlarm)}, ceiling ${pct(alarmMax)}`);
    }
  }
});
