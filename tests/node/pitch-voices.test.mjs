/**
 * The pitch detector on synthetic voices, in Node: the cases of
 * tests/pitch-range.spec.js that decide each stage of
 * VTPitchUtils.detectPitch (js/pitch-visualizer.js), run on the frames the
 * practice engine reads and through the engine's own gate on them
 * (PITCH_MIN–PITCH_MAX, read back as `_latestRawPitch`).
 *
 * Why here as well as in the browser: `node qa/mutate.mjs pitch` plants a
 * defect in one stage of the detector at a time and needs a test that turns
 * red on it in seconds, not a browser run per mutant. Each block below names
 * the stage it holds.
 *
 * The voices are tests/helpers/pitch-sim.js (Rosenberg pulses through five
 * formants for a man, a woman or a child). A case reads its steady frames,
 * those whose samples are all voiced (95 %), and asks the share within
 * 50 cents of the true pitch, an octave above it, more than a semitone off,
 * or with any pitch at all.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const Sim = require("../helpers/pitch-sim.js");
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

/** The engine with the real detector: `_detectPitch` and the gate it applies. */
function engine() {
  const win = { addEventListener() {}, removeEventListener() {} };
  const ctx = { window: win, Float32Array, Math, performance, console, setTimeout, clearTimeout };
  runInNewContext(read("js/pitch-visualizer.js"), ctx);
  runInNewContext(read("js/practice-engine.js"), ctx);
  return new win.VTPracticeEngine();
}

const eng = engine();

/**
 * The true pitch of the samples a reading describes: the mean log F0 of the
 * voiced samples in the newest `ageMs` × 2 of the frame ending at `end`
 * (the detector reads its pitch again over the newest periods and says how
 * far back that is), or of the whole frame with no age.
 */
function truthOf(sig, f, ageMs, sr) {
  if (ageMs == null) return f.truth;
  const from = Math.max(0, f.end - Math.round((2 * ageMs * sr) / 1000));
  let v = 0;
  let lg = 0;
  for (let i = from; i < f.end; i++) {
    if (sig.f0[i] > 0 && sig.env[i] > 0.1) {
      v++;
      lg += Math.log(sig.f0[i]);
    }
  }
  return v ? Math.exp(lg / v) : f.truth;
}

function measure(spec, sr) {
  return stats(readings(Sim.render(spec, sr), sr, { noise: spec.kind === "noise" }));
}

/**
 * The engine's reading of each frame of `sig` (its steady frames unless it is
 * noise), with the truth it is judged by: "own", the samples the reading
 * describes (truthOf); "now", the F0 of the frame's last sample, the moment
 * the screen shows it.
 */
function readings(sig, sr, { noise = false, judge = "own" } = {}) {
  const rows = [];
  for (const f of Sim.frames(sig, sr)) {
    if (!noise && f.voiced < 0.95) continue;
    eng._detectPitch(f.buf, sr);
    const truth = judge === "now" ? sig.f0[f.end - 1] : truthOf(sig, f, eng._latestPitchAgeMs, sr);
    rows.push({ truth, est: eng._latestRawPitch, ageMs: eng._latestPitchAgeMs });
  }
  return rows;
}

function stats(rows) {
  const n = rows.length;
  const cents = (r) => 1200 * Math.log2(r.est / r.truth);
  const est = rows.filter((r) => r.est != null);
  const sorted = est.map((r) => r.est).sort((a, b) => a - b);
  return {
    frames: n,
    pitched: est.length / n,
    within: est.filter((r) => Math.abs(cents(r)) <= 50).length / n,
    w3c: est.filter((r) => Math.abs(cents(r)) <= 3).length / n,
    w1c: est.filter((r) => Math.abs(cents(r)) <= 1).length / n,
    up: est.filter((r) => Math.abs(cents(r) - 1200) <= 100).length / n,
    off: est.filter((r) => r.truth > 0 && Math.abs(cents(r)) > 100).length / n,
    /** Of the frames that read a pitch, the share 50 cents or more off: a wrong note named. */
    wrongNamed: est.length ? est.filter((r) => !(Math.abs(cents(r)) < 50)).length / est.length : 0,
    /** Of the frames that read a pitch, the share an octave or a twelfth under the truth. */
    downNamed: est.length ? est.filter((r) => Math.abs(cents(r) + 1200) <= 100 || Math.abs(cents(r) + 1902) <= 100).length / est.length : 0,
    maxAgeMs: Math.max(0, ...est.map((r) => r.ageMs ?? Infinity)),
    median: sorted.length ? Math.round(sorted[sorted.length >> 1] * 10) / 10 : null
  };
}

/** `sig` with noise of `kind` (rms 1, seeded) added at `snrDb` under its voiced part, as the real-singing benchmark mixes it. */
function noisy(sig, kind, snrDb, seed) {
  const n = sig.x.length;
  const nz = Sim.noise(kind, n, sig.sr, Sim.prng(seed));
  let s = 0;
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (sig.env[i] > 0.5) {
      s += sig.x[i] * sig.x[i];
      k++;
    }
  }
  const g = Math.sqrt(s / k) * Math.pow(10, -snrDb / 20);
  return { ...sig, x: sig.x.map((v, i) => v + nz[i] * g) };
}

/**
 * `sig` with its cycles alternately louder and softer by ±m: x·(1 + m·cos(π∫F0)),
 * a subharmonic at half its pitch, m/2 of each harmonic's level (−26 dB at
 * m = 0.1). Real voices do this a little (shimmer, a creak at an onset); at
 * 10 % it is the lower bound of audible period doubling, not a lower note.
 */
function alternating(sig, m) {
  let ph = 0;
  const x = new Float32Array(sig.x.length);
  for (let i = 0; i < x.length; i++) {
    ph += (Math.PI * sig.f0[i]) / sig.sr;
    x[i] = sig.x[i] * (1 + m * Math.cos(ph));
  }
  return { ...sig, x };
}

const RATES = [48000, 44100];
const pct = (x) => `${Math.round(x * 100)}%`;

/** Every case at both rates; the ones `fails` names, with what they read. */
function failing(cases, fails) {
  const bad = [];
  for (const sr of RATES) {
    for (const [label, spec] of cases) {
      const r = measure(spec, sr);
      const why = fails(r);
      if (why) bad.push(`${label} at ${sr / 1000} kHz: ${why} (${r.frames} frames, median ${r.median ?? "nothing"} Hz)`);
    }
  }
  return bad;
}

const within = (share) => (r) => (r.within < share ? `${pct(r.within)} within 50 c` : null);

test("a woman's and a child's C5 to C6 read within 50 cents on open, front and back vowels (the search band and MPM's K)", () => {
  const cases = [];
  for (const voice of ["female", "child"])
    for (const [note, f0] of [["C5", 523.25], ["A5", 880], ["C6", 1046.5]])
      for (const vowel of "aiu") cases.push([`${voice} /${vowel}/ ${note}`, { kind: "vowel", voice, vowel, f0, sec: 0.7 }]);
  assert.deepEqual(failing(cases, within(0.9)), []);
});

test("a man's E2 to C3 with his second harmonic 12 dB over the first never reads the octave up (the octave-down rule)", () => {
  const cases = [];
  for (const [note, f0] of [["E2", 82.41], ["A2", 110], ["C3", 130.81]])
    for (const vowel of "ao") cases.push([`male /${vowel}/ ${note}, H2 +12 dB`, { kind: "vowel", voice: "male", vowel, f0, h2Db: 12, sec: 0.8 }]);
  assert.deepEqual(failing(cases, (r) => (r.up > 0 ? `${pct(r.up)} an octave up` : within(0.95)(r))), []);
});

test("a baritone's G2 and A2 through a microphone that cuts his fundamental, with ±60 cents of vibrato, never reads the octave up (the odd-harmonic test under 320 Hz)", () => {
  // A phone's or a laptop's low cut leaves H2 some 20 dB over H1: the half
  // period passes K, and the vibrato keeps 2L from being five times as
  // periodic as L, so only the odd-harmonic test takes the octave down
  const cases = [["G2", 98], ["A2", 110]].map(([note, f0]) => [`male /a/ ${note}, H2 +24 dB, ±60 c`, { kind: "vowel", voice: "male", vowel: "a", f0, h2Db: 24, vibCents: 60, sec: 0.8 }]);
  assert.deepEqual(failing(cases, (r) => (r.up > 0 ? `${pct(r.up)} an octave up` : within(0.95)(r))), []);
});

test("a breathy high voice whose first formant sits near half her pitch is not read an octave down (the spectrum's say on an octave down)", () => {
  // Breath filtered by F1 differs from itself one period later and not two,
  // like an odd harmonic; in the spectrum it is a band, not a line
  const cases = [
    ["female breathy /e/ 1064 Hz (F1 536 Hz)", { kind: "vowel", voice: "female", vowel: "e", f0: 1064, tilt: "breathy", sec: 0.8 }],
    ["female breathy /i/ 605 Hz (F1 310 Hz)", { kind: "vowel", voice: "female", vowel: "i", f0: 605, tilt: "breathy", sec: 0.8 }]
  ];
  assert.deepEqual(failing(cases, within(0.85)), []);
});

test("a steady tone reads within 3 cents of its pitch (the fractional lag between samples)", () => {
  // A tuner's job: a lag rounded to the sample is up to 7 cents off at
  // 300–380 Hz, enough to move a note across a ±40 c scoring edge
  const cases = [155.56, 293.66, 365].map((f0) => [`a tone at ${f0} Hz`, { kind: "tone", f0, partials: 8, tiltDb: -6, sec: 0.8 }]);
  assert.deepEqual(failing(cases, (r) => (r.w3c < 1 ? `${pct(r.w3c)} within 3 c` : null)), []);
});

test("a bass tone whose period falls half-way between samples, too long for the newest-period reading, reads within 1 cent (the whole frame's fractional lag)", () => {
  // Four periods of 600.5 samples do not fit in the 2048-sample frame, so the
  // whole frame's lag is the reading: rounded to the sample it is 1.4 cents off
  // on every frame, interpolated it is within a cent on 96-98 % of them
  const bad = [];
  for (const sr of RATES) {
    for (const period of [560.5, 600.5, 640.5]) {
      const f0 = sr / period;
      const r = measure({ kind: "tone", f0, partials: 8, tiltDb: -6, sec: 0.8 }, sr);
      if (!(r.w1c >= 0.9)) bad.push(`${f0.toFixed(2)} Hz at ${sr / 1000} kHz: ${pct(r.w1c)} within 1 c (median ${r.median} Hz)`);
    }
  }
  assert.deepEqual(bad, []);
});

test("a pressed /a/ at C5 and E5 with ±80 or ±100 cents of vibrato never reads the octave above (odd harmonics against vibrato)", () => {
  const cases = [];
  for (const voice of ["child", "female"])
    for (const [note, f0] of [["C5", 523.25], ["E5", 659.26]])
      for (const vib of [80, 100]) cases.push([`${voice} pressed /a/ ${note} ±${vib} c`, { kind: "vowel", voice, vowel: "a", f0, tilt: "pressed", vibCents: vib, sec: 1.0 }]);
  assert.deepEqual(failing(cases, (r) => (r.up > 0 ? `${pct(r.up)} an octave up` : within(0.9)(r))), []);
});

test("a dark bass at B1 and C2 and a bass's A1, even 47 cents flat, read their note (the bottom of the band)", () => {
  const cases = [
    ["dark male /o/ B1", { kind: "vowel", voice: "male", vowel: "o", f0: 61.74, dark: 150, sec: 0.8 }],
    ["dark male /u/ C2", { kind: "vowel", voice: "male", vowel: "u", f0: 65.41, dark: 150, sec: 0.8 }],
    ["soft dark male /u/ C2 at −45 dBFS", { kind: "vowel", voice: "male", vowel: "u", f0: 65.41, dark: 200, levelDb: -45, sec: 0.8 }],
    ["male /o/ A1", { kind: "vowel", voice: "male", vowel: "o", f0: 55, sec: 0.8 }],
    ["male /o/ A1 47 c flat", { kind: "vowel", voice: "male", vowel: "o", f0: 53.5, sec: 0.8 }]
  ];
  assert.deepEqual(failing(cases, within(0.9)), []);
});

test("a whistle over the top reads nothing, not an octave of it; a bright tone at the top reads its note (lags under the search)", () => {
  const whistles = [[1568, 0], [1700, 40], [2000, 0], [2637, 40], [3136, 0]].map(([f0, vib]) => [
    `a whistle at ${f0} Hz${vib ? ` ±${vib} c` : ""}`,
    { kind: "tone", f0, partials: 1, vibCents: vib, sec: 0.8 }
  ]);
  assert.deepEqual(failing(whistles, (r) => (r.pitched > 0.05 ? `a pitch on ${pct(r.pitched)}` : null)), []);
  const tones = [1175, 1397, 1480].map((f0) => [`a bright tone at ${f0} Hz`, { kind: "tone", f0, partials: 30, tiltDb: -6, sec: 0.8 }]);
  assert.deepEqual(failing(tones, within(0.9)), []);
});

test("a man's voice over a 50 or 60 Hz sine 12 dB under him reads his note, not a period they share (the hum rules)", () => {
  const cases = [["o", "A2", 110, "sine60"], ["a", "C3", 130.81, "sine60"], ["o", "A2", 110, "sine50"]].map(([vowel, note, f0, hum]) => [
    `male /${vowel}/ ${note} over a ${hum.slice(4)} Hz sine`,
    { kind: "vowel", voice: "male", vowel, f0, humDb: 12, humKind: hum, sec: 0.8 }
  ]);
  assert.deepEqual(failing(cases, within(0.9)), []);
});

test("a voice at three or four times the mains frequency over a hum 9 dB under it reads its own note, not the hum (the mains rule's way back to the voice)", () => {
  // Voice and hum then share the hum's period, the most periodic lag in the
  // frame: the pick lands on 50 or 60 Hz, and only the mains rule's search for
  // a shorter period brings the voice back
  const cases = [["male", 150, "sine50"], ["female", 200, "sine50"], ["male", 180, "sine60"], ["female", 240, "sine60"]].map(([voice, f0, hum]) => [
    `${voice} /a/ ${f0} Hz over a ${hum.slice(4)} Hz sine 9 dB under`,
    { kind: "vowel", voice, vowel: "a", f0, humDb: 9, humKind: hum, sec: 0.8 }
  ]);
  assert.deepEqual(failing(cases, within(0.9)), []);
});

test("a woman's /i/ with a harmonic on her second formant reads her note, not a whole tone, a fourth or a fifth above (aperiodicity and the line under the candidate)", () => {
  const cases = [
    ["bright pressed female /i/ D♯4", { kind: "vowel", voice: "female", vowel: "i", f0: 311.13, tilt: "pressed", bright: true, bwScale: 0.6, sec: 0.8 }],
    ["bright pressed female /i/ F4", { kind: "vowel", voice: "female", vowel: "i", f0: 349.23, tilt: "pressed", bright: true, bwScale: 0.6, sec: 0.8 }],
    ["female modal /i/ 940 Hz ±60 c", { kind: "vowel", voice: "female", vowel: "i", f0: 940, tilt: "modal", vibCents: 60, sec: 0.8 }],
    ["female pressed /i/ 720 Hz ±60 c", { kind: "vowel", voice: "female", vowel: "i", f0: 720, tilt: "pressed", vibCents: 60, sec: 0.8 }],
    ["child pressed /i/ 800 Hz ±60 c", { kind: "vowel", voice: "child", vowel: "i", f0: 800, tilt: "pressed", vibCents: 60, sec: 0.8 }]
  ];
  assert.deepEqual(failing(cases, within(0.9)), []);
});

test("speech gliding up to 9 semitones a syllable rarely reads its first formant (the caps on a fast-moving frame)", () => {
  // tests/pitch-range.spec.js: five syllables a second, each gliding to the
  // next offset from the speaker's base, falling 2 semitones every 3 s
  const offs = [-5, -3.9, 4, 2.1, 1.6, -0.1, -4.4, -3.2, -1.3, -4.2, 4, -3.5, -0.7, 0.4, -1.2, 3.2, 2.3, 3.9, -0.5, -1.1, -3.8, 0.4, 4.2, 2.8];
  const speech = (base) => {
    const p = [];
    for (let k = 0; k + 1 < offs.length; k++) {
      const t0 = 0.1 + k / 5;
      const st = (u) => offs[k] + (offs[k + 1] - offs[k]) * u * u * (3 - 2 * u) - (2 * (t0 + (0.72 * u) / 5)) / 3;
      for (let j = 0; j < 8; j++) p.push([t0 + (0.72 * j) / 8 / 5, t0 + (0.72 * (j + 1)) / 8 / 5, base * 2 ** (st(j / 8) / 12), base * 2 ** (st((j + 1) / 8) / 12)]);
    }
    return p;
  };
  const cases = [["male", 120, "o", 0.02], ["female", 210, "a", 0.02], ["child", 300, "a", 0.05]].map(([voice, base, vowel, max]) => [
    `${voice} /${vowel}/ around ${base} Hz`,
    { kind: "path", voice, vowel, path: speech(base), sec: 5, max }
  ]);
  const bad = [];
  for (const sr of RATES)
    for (const [label, spec] of cases) {
      const r = measure(spec, sr);
      if (r.off > spec.max) bad.push(`${label} at ${sr / 1000} kHz: ${pct(r.off)} of ${r.frames} frames more than a semitone off`);
    }
  assert.deepEqual(bad, []);
});

test("noise, a hiss and a 50 or 60 Hz buzz give no pitch (clarity and the mains rule)", () => {
  const cases = [["white", -40], ["white", -30], ["pink", -40], ["fan", -35], ["breath", -35], ["sss", -30], ["buzz60", -34], ["buzz50", -34], ["square60", -30]].map(([noise, levelDb]) => [
    `${noise} at ${levelDb} dBFS`,
    { kind: "noise", noise, levelDb, sec: 1.5, seed: 5 }
  ]);
  assert.deepEqual(failing(cases, (r) => (r.pitched > 0.05 ? `a pitch on ${pct(r.pitched)}` : null)), []);
});

test("a voice at 262 to 392 Hz under pink noise as loud as itself reads its note or nothing, never an octave down (noise over a refused part of the pick)", () => {
  // Noise lowers every key maximum alike; the cap from 250 Hz refused the
  // true pitch and its octave below, under the cap's reach, was named: on
  // these voices 21-44 % of the frames read were a wrong note. Reading
  // nothing on every such frame is not the fix either (the period is there):
  // together the frames must read right on most of the voice.
  const cases = [["female", "a", 330], ["female", "o", 392], ["male", "a", 262]];
  const bad = [];
  for (const sr of RATES) {
    let right = 0;
    for (const [voice, vowel, f0] of cases) {
      const sig = noisy(Sim.render({ kind: "vowel", voice, vowel, f0, sec: 1.2, vibCents: 30 }, sr), "pink", 0, 11);
      const r = stats(readings(sig, sr));
      right += r.within / cases.length;
      if (r.wrongNamed > 0.1) bad.push(`${voice} /${vowel}/ ${f0} Hz at ${sr / 1000} kHz: a wrong note on ${pct(r.wrongNamed)} of the frames read (${pct(r.downNamed)} an octave or a twelfth down)`);
      const clean = stats(readings(noisy(Sim.render({ kind: "vowel", voice, vowel, f0, sec: 1.2, vibCents: 30 }, sr), "white", 10, 11), sr));
      if (clean.within < 0.95) bad.push(`control: ${voice} ${f0} Hz under white noise 10 dB down reads right on only ${pct(clean.within)}`);
    }
    if (right < 0.72) bad.push(`at ${sr / 1000} kHz the three voices read right on ${pct(right)} of their frames: the noise rule says nothing where the period is plain`);
  }
  assert.deepEqual(bad, []);
});

test("a voice under 320 Hz whose cycles alternate by ±10 % reads its note, not an octave down (the subharmonic-to-harmonic ratio on the odd-harmonic test)", () => {
  // The odd-harmonic test read such voices an octave down on 23-67 % of
  // their frames, as it took real singers down on Vocadito; the baritone
  // whose microphone cuts his fundamental must still go down (the test above
  // on G2 and A2 holds that).
  const cases = [["male", "a", 190], ["male", "o", 165], ["female", "a", 220], ["female", "e", 262]];
  const bad = [];
  for (const sr of RATES) {
    let down = 0;
    for (const [voice, vowel, f0] of cases) {
      const r = stats(readings(alternating(Sim.render({ kind: "vowel", voice, vowel, f0, sec: 1.0, vibCents: 30 }, sr), 0.1), sr));
      down += r.downNamed / cases.length;
      if (r.pitched < 0.95) bad.push(`${voice} ${f0} Hz at ${sr / 1000} kHz reads a pitch on only ${pct(r.pitched)}`);
    }
    if (down > 0.2) bad.push(`at ${sr / 1000} kHz ${pct(down)} of the frames read were an octave down`);
  }
  assert.deepEqual(bad, []);
});

test("with vibrato the pitch read with a frame is the voice's at the moment shown, from a few ms back (the newest periods), not the frame's middle 21-23 ms back", () => {
  // ±80-100 cents at 5.5 Hz moves the pitch up to 3000 cents a second: read
  // at the frame's middle, 38-60 % of these frames were 50 cents or more off
  // the voice at the moment the screen shows them.
  const cases = [["female", "a", 440, 100], ["female", "o", 330, 80], ["male", "a", 220, 80], ["child", "a", 587, 100]];
  const bad = [];
  for (const sr of RATES) {
    for (const [voice, vowel, f0, vibCents] of cases) {
      const r = stats(readings(Sim.render({ kind: "vowel", voice, vowel, f0, sec: 1.2, vibCents }, sr), sr, { judge: "now" }));
      if (r.within < 0.95) bad.push(`${voice} ${f0} Hz ±${vibCents} c at ${sr / 1000} kHz: ${pct(r.within)} within 50 c of the voice at the moment shown`);
      if (!(r.maxAgeMs <= 10)) bad.push(`${voice} ${f0} Hz at ${sr / 1000} kHz says its reading is from up to ${r.maxAgeMs} ms back`);
    }
  }
  assert.deepEqual(bad, []);
});
