// Twang with Ney and Hey (s35, js/modes/twang-compare.js): the pure decisions
// of the lesson — the demo schedule, when a take opens and ends, which frames
// are the learner's, the neutral calibration (brightness against level), and
// the verdict on a bright take, which must compare at the SAME level.
//
// The oracles are the scenario, never the code's formula: frames are built
// here from synthetic power spectra of a voice whose brightness (energy at
// 2–4 kHz against 0.1–1 kHz) rises 1 dB per dB of level when it only gets
// louder (the spectral-tilt confound), and a take is "twang" in this test
// when it carries extra 2–4 kHz energy at the level the learner sang their
// neutral. Each positive case has a negative control that must fail: louder
// only, louder AND brighter, softer, a narrowband link, automatic gain, off
// the note, clipping, frames heard while the reference sounds, a Stop with
// nothing compared, a spread /i/ whose F1 cannot be read from C4 up.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

function load() {
  const win = { VTViz: { C: {}, L: (es) => es, clamp: (x, a, b) => Math.min(b, Math.max(a, x)), scenes: {} } };
  const ctx = { window: win, console, Math, Float32Array, Float64Array };
  runInNewContext(read("js/scenes/resonance.js"), ctx);
  runInNewContext(read("js/modes/class-kit.js"), ctx);
  runInNewContext(read("js/modes/twang-compare.js"), ctx);
  return { T: win.VTClassLogic.twangCompare, S: win.VTClassScoring, R: win.VTViz.scenes.resonanceKit };
}
const { T, R } = load();
const plain = (o) => JSON.parse(JSON.stringify(o));

/* —— A synthetic voice, as power spectra —— */

const SR = 48000;
const N = 2048;
/**
 * A power spectrum: 0.1–1 kHz at `lowDb` per bin, 1–2 kHz 10 dB under it,
 * 2–4 kHz at `highDb`, 4–5 kHz 6 dB under that, the rest 20 dB under. The
 * edges sit half a bin past the bands' own (23.4 Hz bins), so each band
 * reads exactly its level. `narrow`: a Bluetooth hands-free link, nothing
 * above 3.4 kHz.
 */
function spectrum(lowDb, highDb, narrow = false) {
  const pow = new Float64Array(N / 2);
  for (let k = 0; k < pow.length; k++) {
    const hz = (k * SR) / N;
    let db = highDb - 20;
    if (hz < 90) db = -200;
    else if (hz < 1050) db = lowDb;
    else if (hz < 1950) db = lowDb - 10;
    else if (hz < 4050) db = highDb;
    else if (hz < 5000) db = highDb - 6;
    if (narrow && hz > 3400) db = -200;
    pow[k] = Math.pow(10, db / 10);
  }
  return { n: N, pow };
}

/** The learner's neutral: brightness −22 dB at −26 dBFS, rising `slope` dB per dB of level (louder alone brightens). */
const NORMAL = -26;
function neutralRing(level, slope) {
  return -22 + slope * (level - NORMAL);
}

/** Rough adult male formants (Hz) of the vowels a learner may drift to: the neutral is the /e/ of "ney". */
const VOWEL = { e: [530, 1840], i: [270, 2290], a: [730, 1090] };

/**
 * A sung take as frames at 60 fps, with 0.3 s of quiet before and 0.8 s after:
 * `level` dBFS (±0.4 dB of natural wobble), `slope` of the learner's neutral,
 * `boost` dB of extra energy at 2–4 kHz at that level (0 = neutral), pitch
 * `cents` off the note with ±8 cents of vibrato, and the vowel's formants
 * `fm` [F1, F2] (±3 % frame to frame; null = no reading, as above 300 Hz),
 * kept as the browser keeps them (formantRead at the frame's own pitch: an
 * F1 under 1.8·F0 is no reading).
 * `manualEvery`: every n-th frame is held "sounding" by the Space key, whose
 * level is the engine's own floor (−24 dBFS), not the voice's.
 */
const TAKE = { slope: 1, boost: 0, cents: 0, sec: 1.6, note: 48, narrow: false, trusted: true, clipEvery: 0, fm: VOWEL.e, manualEvery: 0 };

/** Frame i of a sung take (see takeFrames), at time t. */
function voicedRow(o, i, t) {
  const db = o.level + 0.4 * Math.sin(i * 0.9);
  const low = db - 30;
  const high = low + neutralRing(db, o.slope) + o.boost;
  const f = T.specFacts(spectrum(low, high, o.narrow), SR);
  const midi = o.note + (o.cents + 8 * Math.sin(i * 0.37)) / 100;
  const wob = 1 + 0.03 * Math.sin(i * 1.3);
  const manual = o.manualEvery > 0 && i % o.manualEvery === 0;
  const row = { t, sounding: true, midi, db: T.levelOf(manual ? -24 : db, { manualSound: manual }), ring: f.ring, band: f.band, clip: o.clipEvery > 0 && i % o.clipEvery === 0, trusted: o.trusted };
  const hz = 440 * Math.pow(2, (midi - 69) / 12);
  if (o.lpc) return Object.assign(row, T.formantRead(o.lpc[i % o.lpc.length], hz));
  const fm = o.fm && Array.isArray(o.fm[0]) ? o.fm[i % o.fm.length] : o.fm;
  return Object.assign(row, fm ? T.formantRead({ f1: fm[0] * wob, f2: fm[1] * wob }, hz) : { f1: null, f2: null, under: null });
}

/**
 * The app's own formant reader (resonanceKit.formants, LPC) on a sung vowel:
 * a sawtooth on `note` with 8 cents of vibrato through a cascade of four
 * resonators (Klatt) on the vowel's formants `fm` [F1..F4], bandwidths 90,
 * 120, 160 and 200 Hz times `bw`. Returns its raw readings, one per 2048
 * samples every 800, as the browser reads its frames.
 */
function lpcReads(note, fm, bw = 1) {
  const sr = 48000;
  const res = fm.map((f, k) => {
    const b = [90, 120, 160, 200][k] * bw;
    const c = -Math.exp((-2 * Math.PI * b) / sr);
    const bc = 2 * Math.exp((-Math.PI * b) / sr) * Math.cos((2 * Math.PI * f) / sr);
    const st = { a: 1 - bc - c, bc, c, y1: 0, y2: 0 };
    return (x) => {
      const y = st.a * x + st.bc * st.y1 + st.c * st.y2;
      st.y2 = st.y1;
      st.y1 = y;
      return y;
    };
  });
  const f0 = 440 * Math.pow(2, (note - 69) / 12);
  const out = new Float32Array(Math.round(sr * 1.2));
  let ph = 0;
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    ph += (f0 * Math.pow(2, (8 / 1200) * Math.sin((2 * Math.PI * 5.5 * i) / sr))) / sr;
    ph -= Math.floor(ph);
    out[i] = res.reduce((x, r) => r(x), 2 * ph - 1);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  for (let i = 0; i < out.length; i++) out[i] *= 0.3 / peak;
  const reads = [];
  for (let s = 9600; s + 2048 < out.length; s += 800) reads.push(R.formants(out.subarray(s, s + 2048), sr));
  return reads.map((r) => r || { f1: null, f2: null });
}

function takeFrames(opts) {
  const o = Object.assign({}, TAKE, opts);
  const out = [];
  const dt = 1 / 60;
  let t = 100;
  const quiet = (s) => {
    for (let k = 0; k < Math.round(s * 60); k++) out.push({ t: (t += dt), sounding: false, midi: null, db: -80, ring: null, band: null, clip: false, trusted: o.trusted });
  };
  quiet(0.3);
  const n = Math.round(o.sec * 60);
  for (let i = 0; i < n; i++) out.push(voicedRow(o, i, (t += dt)));
  quiet(0.8);
  return out;
}

/** Run frames through a fresh capture; `refOn(i)` says whether frame i is heard while the reference sounds. */
function capture(frames, refOn = () => false) {
  const cap = T.captureNew();
  frames.forEach((s, i) => T.captureFeed(cap, s, refOn(i)));
  return cap;
}
function facts(opts) {
  const cap = capture(takeFrames(opts));
  assert.equal(cap.phase, "done", `the take did not end: ${JSON.stringify(opts)}`);
  return T.takeFacts(cap.frames, opts.note || 48);
}
/** The learner's three neutral Neys (soft, normal, a bit stronger) and the model they give. */
function calibration(levels, slope = 1) {
  return T.calibrate(levels.map((level) => facts({ level, slope })));
}

/* —— The demo —— */

test("demo: the note on the piano, then a neutral Ney, then a bright one on the same note, vowel and gain", () => {
  const d = T.listenEvents(48);
  const piano = d.events.filter((e) => e.kind === "piano");
  const voice = d.events.filter((e) => e.kind === "voice");
  assert.equal(piano.length, 1);
  assert.equal(piano[0].midi, 48);
  assert.ok(piano[0].at + piano[0].dur <= voice[0].at, "the note overlaps the voice");
  assert.equal(voice.length, 2);
  const [neutral, bright] = voice;
  assert.equal(neutral.twang, false, "the first Ney is not the neutral one");
  assert.equal(bright.twang, true, "the second Ney is not the bright one");
  assert.ok(bright.at >= neutral.at + neutral.dur, "the bright Ney does not come after the neutral");
  assert.deepEqual([neutral.midi, bright.midi], [48, 48]);
  assert.deepEqual([neutral.vowel, bright.vowel], ["e", "e"]);
  // "Brighter, not louder": the bright one is not given more gain (the kit lowers its peak itself)
  assert.equal(bright.gain, neutral.gain);
  assert.equal(T.listenEvents(60).events[0].midi, 60);
  assert.equal(T.partAt(0.5, d.parts), "note");
  assert.equal(T.partAt(2, d.parts), "neutral");
  assert.equal(T.partAt(4, d.parts), "bright");
  assert.equal(T.partAt(9, d.parts), "end");
  assert.equal(T.partAt(-1, d.parts), null);
});

test("noteFor: C3, moved by whole octaves (a 0.4 shift is not a quarter-tone)", () => {
  assert.equal(T.noteFor(0), 48);
  assert.equal(T.noteFor(1), 60);
  assert.equal(T.noteFor(-1), 36);
  assert.equal(T.noteFor(0.4), 48);
  assert.equal(T.noteFor("x"), 48);
});

/* —— Takes —— */

test("capture: a take opens on 0.15 s of sound and ends after 0.6 s of quiet; a short cough is not a take", () => {
  const cap = T.captureNew();
  let t = 0;
  const feed = (sec, sounding) => {
    for (let k = 0; k < Math.round(sec * 60); k++) T.captureFeed(cap, { t: (t += 1 / 60), sounding, midi: sounding ? 48 : null, db: sounding ? -26 : -80, ring: -22, band: true, trusted: true }, false);
  };
  feed(0.1, true);
  assert.equal(cap.phase, "wait", "0.1 s of sound opened a take");
  feed(0.1, true);
  assert.equal(cap.phase, "rec");
  feed(0.1, true);
  feed(0.7, false);
  // 0.3 s of sound then quiet: a cough, so the capture waits for the next take with nothing kept
  assert.equal(cap.phase, "wait", "a 0.3 s cough was taken as a take");
  assert.equal(cap.frames.length, 0);
  feed(1.2, true);
  feed(0.5, false);
  assert.equal(cap.phase, "rec", "0.5 s of quiet ended the take");
  feed(0.15, false);
  assert.equal(cap.phase, "done");
  assert.ok(cap.frames.length >= 55 && cap.frames.length <= 72, `${cap.frames.length} frames kept for about 1.05 s of take`);
});

test("capture: frames heard while the reference sounds are not the learner's", () => {
  const frames = takeFrames({ level: NORMAL });
  const all = capture(frames, () => true);
  assert.equal(all.phase, "wait", "the piano heard through the speaker opened a take");
  assert.equal(all.frames.length, 0);
  assert.equal(T.captureFeed(T.captureNew(), frames[30], true), false);
  assert.equal(capture(frames).phase, "done");
});

test("control: the piano heard through the speaker, taken for the learner's neutral, would credit a plain Ney as twang", () => {
  // Each neutral take as the lesson listens to it: the reference note (pressed
  // again, or its tail through the speaker) sounds 1 s at the note while the
  // learner is silent, then a pause, then the learner's own Ney. Piano
  // partials are dark: the microphone reads its ring about −45 dB.
  const stream = (level) => {
    const piano = [];
    let t = 50;
    for (let k = 0; k < 60; k++) piano.push({ t: (t += 1 / 60), sounding: true, midi: 48, db: -27, ring: -45, band: true, clip: false, trusted: true });
    for (let k = 0; k < 42; k++) piano.push({ t: (t += 1 / 60), sounding: false, midi: null, db: -80, ring: null, band: null, clip: false, trusted: true });
    const voice = takeFrames({ level }).map((s) => Object.assign({}, s, { t: s.t - 100 + t + 0.02 }));
    return { frames: piano.concat(voice), ref: piano.length - 42 };
  };
  const neutralOf = (gated) =>
    T.calibrate(
      [-32, NORMAL, -21].map((level) => {
        const { frames, ref } = stream(level);
        const cap = capture(frames, (i) => gated && i < ref);
        return T.takeFacts(cap.frames, 48);
      })
    );
  const plainNey = facts({ level: NORMAL });
  // Wrong: the piano is the first sound the take hears, so the piano becomes "the neutral"
  assert.equal(T.judge(neutralOf(false), plainNey).kind, "brighter", "the control did not reproduce the bleed defect");
  // Right: the reference's frames are dropped, the learner's Ney is the neutral, and a plain Ney is a plain Ney
  const m = neutralOf(true);
  assert.equal(m.prior, false);
  assert.equal(T.judge(m, plainNey).kind, "same");
});

test("refGate: the reference's tail counts as the reference only when the speaker was heard", () => {
  assert.equal(T.refGate(true, null, 10, false), true);
  assert.equal(T.refGate(false, 10.0, 10.3, true), true, "0.3 s after the note, with the speaker in the mic, was taken as the learner");
  assert.equal(T.refGate(false, 10.0, 10.3, false), false, "with headphones the tail was dropped too");
  assert.equal(T.refGate(false, 10.0, 10.0 + T.BLEED_TAIL + 0.05, true), false, "the tail never ends");
  assert.equal(T.refGate(false, null, 10.3, true), false);
});

test("off the note: within ±50 cents is compared, 60 cents off or an octave up is not, and says which way", () => {
  const m = calibration([-32, NORMAL, -20]);
  assert.equal(T.judge(m, facts({ level: NORMAL, cents: 35, boost: 6 })).kind, "brighter");
  assert.equal(T.judge(m, facts({ level: NORMAL, cents: -35, boost: 6 })).kind, "brighter");
  const sharp = facts({ level: NORMAL, cents: 60, boost: 6 });
  assert.equal(T.judge(m, sharp).kind, "offNote", "60 cents sharp was compared");
  assert.ok(sharp.cents >= 55 && sharp.cents <= 65);
  const flat = facts({ level: NORMAL, cents: -60, boost: 6 });
  assert.equal(T.judge(m, flat).kind, "offNote");
  assert.ok(flat.cents < 0);
  const octave = facts({ level: NORMAL, note: 60, boost: 6 });
  // The take sung at C4 against the C3 note
  assert.equal(T.judge(m, T.takeFacts(capture(takeFrames({ level: NORMAL, note: 60, boost: 6 })).frames, 48)).kind, "offNote", "an octave up was compared");
  assert.equal(T.judge(m, octave).kind, "brighter", "the same take judged at its own note");
  assert.equal(T.onNote(48.49, 48), true);
  assert.equal(T.onNote(48.51, 48), false);
});

/* —— Calibration —— */

test("calibration: three neutral Neys draw the learner's own line; takes too close in level use 0.5 dB per dB", () => {
  const m = calibration([-32, NORMAL, -20], 1);
  assert.equal(m.prior, false);
  assert.ok(Math.abs(m.k - 1) < 0.08, `slope ${m.k}, the learner's is 1 dB/dB`);
  assert.ok(Math.abs(m.lo + 32) < 0.5 && Math.abs(m.hi + 20) < 0.5, `range ${m.lo}..${m.hi}`);
  assert.ok(Math.abs(m.mid - NORMAL) < 0.5, "the normal level is not the middle take");
  const close = calibration([-27, NORMAL, -25], 1);
  assert.equal(close.prior, true, "a 2 dB span set a slope of its own");
  assert.equal(close.k, T.PRIOR);
  // A take that cannot be used (off the note) is left out of the line
  const one = T.calibrate([facts({ level: -32 }), facts({ level: NORMAL, cents: 80 }), facts({ level: -20 })]);
  assert.equal(one.n, 2);
  assert.equal(T.calibrate([facts({ level: NORMAL, cents: 80 })]), null);
  assert.equal(T.calibrate([]), null);
});

/* —— The falsifiable pair —— */

test("louder is not twang: a neutral Ney 6 dB louder, inside the calibrated range, with only the brightening loudness brings", () => {
  const m = calibration([-32, NORMAL, -20], 1);
  const louder = facts({ level: NORMAL + 6, slope: 1 });
  assert.ok(louder.ring - facts({ level: NORMAL }).ring > 5, "the control voice did not brighten with level (it must, to test the confound)");
  const v = T.judge(m, louder);
  assert.equal(v.kind, "same", `louder alone read ${v.kind} (residual ${v.residual})`);
  assert.equal(v.counted, false);
  assert.ok(Math.abs(v.residual) < 1);
});

test("twang counts: the same note and level with +6 dB at 2–4 kHz is brighter at the same level", () => {
  const m = calibration([-32, NORMAL, -20], 1);
  const v = T.judge(m, facts({ level: NORMAL, boost: 6 }));
  assert.equal(v.kind, "brighter");
  assert.equal(v.counted, true);
  assert.ok(Math.abs(v.residual - 6) < 0.8, `residual ${v.residual}, the boost was 6 dB`);
  assert.ok(Math.abs(v.dLevel) < 0.5);
  // +2 dB is within what the microphone and the voice vary: not counted
  assert.equal(T.judge(m, facts({ level: NORMAL, boost: 2 })).kind, "same");
  // Darker than the neutral is said, and never counted
  const dark = T.judge(m, facts({ level: NORMAL, boost: -5 }));
  assert.equal(dark.kind, "darker");
  assert.equal(dark.counted, false);
});

test("louder and brighter never counts: above the calibrated range it is 'louder', whatever the brightness", () => {
  // A narrower calibration: soft −30, normal −26, stronger −23 (the range ends at −21)
  const m = calibration([-30, NORMAL, -23], 1);
  const v = T.judge(m, facts({ level: NORMAL + 6, boost: 8 }));
  assert.equal(v.kind, "louder");
  assert.equal(v.counted, false);
  assert.equal(v.residual, null, "a louder take was given a brightness verdict");
  // Just inside the range +2 dB it is compared again
  assert.equal(T.judge(m, facts({ level: -21.6, boost: 8 })).kind, "brighter");
});

test("the same twang 6 dB louder, inside the calibrated range, does not outscore it at the normal level", () => {
  // The neutral spans −32..−18 dB, so +6 dB is still compared (no "louder" gate to hide behind)
  const m = calibration([-32, NORMAL, -18], 1);
  const atNormal = T.judge(m, facts({ level: NORMAL, boost: 6 }));
  const pushed = T.judge(m, facts({ level: NORMAL + 6, boost: 6 }));
  assert.equal(pushed.kind, "brighter");
  assert.ok(pushed.residual <= atNormal.residual + 0.5, `6 dB louder scored ${pushed.residual} against ${atNormal.residual} at the normal level`);
  // Raw brightness would have rewarded the push by the 6 dB loudness brings (the oracle: the voice's own slope, 1 dB/dB)
  assert.ok(facts({ level: NORMAL + 6, boost: 6 }).ring - facts({ level: NORMAL, boost: 6 }).ring > 5);
});

test("softer than the calibrated range: no comparison and no count", () => {
  const m = calibration([-30, NORMAL, -23], 1);
  const v = T.judge(m, facts({ level: -36, boost: 8 }));
  assert.equal(v.kind, "softer");
  assert.equal(v.counted, false);
  const t = T.tally(undefined, v.kind);
  assert.equal(t.judged, 0, "a take that could not be compared was counted as compared");
});

test("narrowband link (Bluetooth hands-free): no brightness verdict, even with a strong 2–4 kHz boost", () => {
  const m = calibration([-32, NORMAL, -20], 1);
  const f = facts({ level: NORMAL, boost: 10, narrow: true });
  assert.equal(f.bandOk, false);
  assert.equal(T.judge(m, f).kind, "narrow");
  assert.equal(T.judge(m, f).counted, false);
  // A narrowband calibration take is not used either
  assert.equal(T.takeIssue(facts({ level: NORMAL, narrow: true })), "narrow");
});

test("another vowel is not compared: an /i/ that reads brighter, an /a/; twang's own rise of F1 and F2 is still the neutral's /e/", () => {
  const m = calibration([-32, NORMAL, -20], 1);
  assert.ok(Math.abs(m.f1 - 530) < 20 && Math.abs(m.f2 - 1840) < 60, `the neutral's vowel read ${m.f1}/${m.f2}`);
  // "Nii" instead of "ney": F2 and F3 move into 2–4 kHz, so the ring rises by itself (boost 5)
  const nii = facts({ level: NORMAL, boost: 5, fm: VOWEL.i });
  // Wrong: with no vowel check the /i/ is credited as twang (the defect this guards)
  assert.equal(T.judge(Object.assign({}, m, { f1: null, f2: null }), nii).kind, "brighter", "the control did not reproduce the /i/ false positive");
  // Right: another vowel, not compared, not counted, and not a compared take for Stop
  const v = T.judge(m, nii);
  assert.equal(v.kind, "vowel");
  assert.equal(v.counted, false);
  assert.equal(v.residual, null);
  assert.equal(T.tally(undefined, v.kind).judged, 0);
  assert.equal(T.judge(m, facts({ level: NORMAL, boost: -4, fm: VOWEL.a })).kind, "vowel", "Ney opened into A was compared with the /e/ line");
  // Twang raises F1 and F2: a bright /e/ with F1 +13 % and F2 +11 %, or F1 +40 %, is the same vowel
  assert.equal(T.judge(m, facts({ level: NORMAL, boost: 6, fm: [600, 2050] })).kind, "brighter");
  assert.equal(T.judge(m, facts({ level: NORMAL, boost: 6, fm: [740, 1840] })).kind, "brighter", "twang's F1 rise was called another vowel");
  // The boundary: F2 20 % lower is the same vowel, 30 % lower is not
  assert.equal(T.judge(m, facts({ level: NORMAL, boost: 6, fm: [530, 1840 * 0.8] })).kind, "brighter");
  assert.equal(T.judge(m, facts({ level: NORMAL, boost: 6, fm: [530, 1840 * 0.7] })).kind, "vowel");
  // No reading (a voice above 300 Hz): no vowel check, the take is still compared (stated trade-off)
  const unread = facts({ level: NORMAL, boost: 6, fm: null });
  assert.equal(unread.f1, null);
  assert.equal(T.judge(m, unread).kind, "brighter");
});

test("from C4 up, through the app's own LPC: an /i/'s F1 falls under 1.8·F0 and is another vowel; twang's /e/ keeps F1 over it and is compared, though its F2 can read two harmonics up", () => {
  const C4 = T.noteFor(1);
  const neutralAt = (note, opts) => T.calibrate([-32, NORMAL, -20].map((level) => facts(Object.assign({ level, note }, opts))));
  // A woman's /e/ and spread /i/, the twang /e/ (F1 +8 %, F2 +8 %), and the browser singer's (a man's) /e/ and /i/
  const voices = [
    { e: [520, 2300, 2900, 3500], i: [360, 2700, 3200, 3700], tw: [560, 2484, 2950, 3500] },
    { e: [530, 1840, 2480, 3500], i: [270, 2290, 3010, 3500], tw: [570, 1990, 2600, 3500] }
  ];
  let f2Overlap = false;
  for (const v of voices) {
    for (const bw of [1, 1.6, 2.2]) {
      const at = `${v.e[0]}/${v.i[0]} Hz, bandwidths ×${bw}`;
      const m = neutralAt(C4, { lpc: lpcReads(C4, v.e, bw) });
      // The neutral /e/'s F1 is read over the line (1.8·F0 = 471 Hz), near the 2nd harmonic
      assert.ok(m.f1 > 471 && m.f1Under <= 0.25, `${at}: the neutral read F1 ${m.f1}, under the line ${m.f1Under}`);
      const nii = facts({ level: NORMAL, note: C4, boost: 5, lpc: lpcReads(C4, v.i, bw) });
      // The gap: the /i/'s F1 is never read over the line, so the F1 drop rule cannot see it ...
      assert.equal(nii.f1, null, `${at}: the /i/'s F1 was read at C4: the scenario does not test the gap`);
      assert.ok(nii.f1Under >= 0.9, `${at}: the /i/'s F1 sat under the line in only ${nii.f1Under}`);
      // ... and with no other check it is credited as twang (the defect this guards)
      assert.equal(T.judge(Object.assign({}, m, { f1Under: null }), nii).kind, "brighter", `${at}: the control did not reproduce the /i/ false positive`);
      // Right: another vowel, not compared, not counted
      const vi = T.judge(m, nii);
      assert.equal(vi.kind, "vowel", `${at}: a spread /i/ at C4 read ${vi.kind}`);
      assert.equal(vi.counted, false);
      assert.equal(T.tally(undefined, vi.kind).judged, 0);
      // Twang's /e/ keeps its F1 over the line: compared and counted
      const tw = facts({ level: NORMAL, note: C4, boost: 5, lpc: lpcReads(C4, v.tw, bw) });
      const vt = T.judge(m, tw);
      assert.equal(vt.kind, "brighter", `${at}: twang's /e/ read ${vt.kind}`);
      assert.equal(vt.counted, true);
      // Why F2 is not used: as the LPC reads it, twang's own F2 rise can reach or pass the /i/'s (at ×2.2, +0.195 against +0.143)
      if (Math.log(tw.f2 / m.f2) >= Math.log(nii.f2 / m.f2) - 0.02) f2Overlap = true;
    }
  }
  assert.ok(f2Overlap, "the LPC's F2 separated twang from the /i/ in every case: the reason given for not using F2 does not hold");
  // Control: at C3 the same /i/'s F1 is read (over 236 Hz) and its drop catches it; the line is not what does
  const m3 = neutralAt(48, { lpc: lpcReads(48, voices[0].e) });
  const nii3 = facts({ level: NORMAL, boost: 5, lpc: lpcReads(48, voices[0].i) });
  assert.ok(nii3.f1 > 300 && nii3.f1Under === 0, `at C3 the /i/ read F1 ${nii3.f1}, under ${nii3.f1Under}`);
  assert.equal(T.judge(m3, nii3).kind, "vowel");
});

test("the F1 line: most of the take's readings under it and most of the neutral's over it; a take half under, or a neutral already under, is still compared", () => {
  const C4 = T.noteFor(1);
  const neutralAt = (fm) => T.calibrate([-32, NORMAL, -20].map((level) => facts({ level, note: C4, fm })));
  const m = neutralAt([520, 2300]);
  assert.equal(m.f1Under, 0);
  const take = (fm) => T.judge(m, facts({ level: NORMAL, note: C4, boost: 5, fm }));
  // 6 frames in 7 under the line (about 86 %): the F1 fell, another vowel
  assert.equal(take([[360, 2300], [360, 2300], [360, 2300], [360, 2300], [360, 2300], [360, 2300], [520, 2300]]).kind, "vowel", "a take 86 % under the line was compared");
  // Half under, half over: the median of the readings over the line decides, and it is the /e/
  assert.equal(take([[360, 2300], [520, 2300]]).kind, "brighter", "a take half under the line was refused as another vowel");
  // A singer whose neutral /e/ already sits under the line at C4 (F1 about 400 Hz): no F1 check, the take is compared (stated trade-off)
  const low = neutralAt([400, 1900]);
  assert.equal(low.f1, null);
  assert.equal(low.f1Under, 1);
  const twang = T.judge(low, facts({ level: NORMAL, note: C4, boost: 5, fm: [430, 2050] }));
  assert.equal(twang.kind, "brighter", `a low-F1 singer's twang read ${twang.kind}`);
});

test("formants are read only where LPC is not just the harmonics: at or below 300 Hz, F1 at 1.8·F0 or more", () => {
  assert.deepEqual(plain(T.formantRead({ f1: 270, f2: 2290 }, 131)), { f1: 270, f2: 2290, under: false });
  // C3's second harmonic (262 Hz) is above 1.8·F0, its first is not: a "F1" at 200 Hz is the voice's own pitch region
  assert.deepEqual(plain(T.formantRead({ f1: 200, f2: 1800 }, 131)), { f1: null, f2: 1800, under: true });
  assert.deepEqual(plain(T.formantRead({ f1: 600, f2: 2000 }, 350)), { f1: null, f2: null, under: null }, "a 350 Hz voice's formants were trusted");
  assert.deepEqual(plain(T.formantRead({ f1: 600, f2: 2000 }, 300)), { f1: 600, f2: 2000, under: false });
  assert.deepEqual(plain(T.formantRead({ f1: null, f2: 2000 }, 300)), { f1: null, f2: 2000, under: null });
  assert.deepEqual(plain(T.formantRead(null, 131)), { f1: null, f2: null, under: null });
  // A take with only a few readings has no vowel reading (one stray frame cannot flag it)
  const few = takeFrames({ level: NORMAL }).map((s, i) => (i % 20 === 0 ? s : Object.assign({}, s, { f1: null, f2: null, under: null })));
  const cap = capture(few);
  assert.equal(T.takeFacts(cap.frames, 48).f1, null);
  // Nor an F1-under share: a few frames of an /i/ at C4 cannot flag a take
  const fewUnder = takeFrames({ level: NORMAL, note: 60, fm: [360, 2700] }).map((s, i) => (i % 20 === 0 ? s : Object.assign({}, s, { f1: null, f2: null, under: null })));
  const capU = capture(fewUnder);
  assert.equal(T.takeFacts(capU.frames, 60).f1Under, null, "a few frames gave the take an F1-under share");
  // Control: with every frame kept the same take has one
  assert.equal(T.takeFacts(capture(takeFrames({ level: NORMAL, note: 60, fm: [360, 2700] })).frames, 60).f1Under, 1);
});

test("the Space key held 'sounding' has the engine's level, not the voice's: those frames carry no level", () => {
  // Every other frame at the engine's −24 dB floor, the voice at −30
  const f = facts({ level: -30, manualEvery: 2 });
  assert.ok(Math.abs(f.level + 30) < 0.6, `the take's level read ${f.level}, the voice sang −30`);
  assert.equal(T.levelOf(-24, { manualSound: true }), null);
  assert.equal(T.levelOf(-30, {}), -30);
  assert.equal(T.levelOf(-30, null), -30);
});

test("automatic gain on: the level cannot be trusted, so no verdict", () => {
  const m = calibration([-32, NORMAL, -20], 1);
  const v = T.judge(m, facts({ level: NORMAL, boost: 8, trusted: false }));
  assert.equal(v.kind, "unverified");
  assert.equal(v.counted, false);
});

test("clipping: a frame at full scale before the MIC slider is clipped; a take that clips often is not compared", () => {
  assert.equal(T.clipped(Float32Array.from([0, 0.5, -0.99, 0.2]), 1), true);
  assert.equal(T.clipped(Float32Array.from([0, 0.5, -0.9, 0.2]), 1), false);
  // 0.99 after a gain of 2 is 0.495 at the microphone: not clipped
  assert.equal(T.clipped(Float32Array.from([0, 0.99]), 2), false);
  assert.equal(T.clipped(null, 1), false);
  const m = calibration([-32, NORMAL, -20], 1);
  assert.equal(T.judge(m, facts({ level: NORMAL, boost: 8, clipEvery: 2 })).kind, "clipped");
  assert.equal(T.judge(m, facts({ level: NORMAL, boost: 8, clipEvery: 10 })).kind, "brighter", "a few clipped frames threw the take away");
});

test("no neutral, no comparison; too short a take is not judged", () => {
  assert.equal(T.judge(null, facts({ level: NORMAL, boost: 8 })).kind, "nomodel");
  const m = calibration([-32, NORMAL, -20], 1);
  assert.equal(T.judge(m, T.takeFacts([], 48)).kind, "short");
  assert.equal(T.judge(m, undefined).kind, "short");
});

/* —— Counting and Stop —— */

test("tally and Stop: only compared takes count; Stop writes brightSameLevel and never the ease rating", () => {
  assert.deepEqual(plain(T.stopPatches(undefined)), {});
  let t;
  for (const k of ["nomodel", "short", "offNote", "unverified", "narrow", "clipped", "softer"]) t = T.tally(t, k);
  assert.equal(t.takes, 7);
  assert.equal(t.judged, 0);
  assert.deepEqual(plain(T.stopPatches(t)), {}, "Stop wrote a count with nothing compared");
  t = T.tally(t, "louder");
  // A louder take was compared (and is not twang): the count is measured, and it is 0
  assert.deepEqual(plain(T.stopPatches(t)), { brightSameLevel: 0 });
  t = T.tally(t, "brighter");
  t = T.tally(t, "same");
  t = T.tally(t, "brighter");
  assert.deepEqual(plain(T.stopPatches(t)), { brightSameLevel: 2 });
  assert.equal(t.louder, 1);
  assert.equal("easyBright" in T.stopPatches(t), false);
});

test("the self-rating step comes after four compared takes, not after four tries", () => {
  let t;
  for (const k of ["short", "offNote", "brighter", "same", "softer", "louder"]) t = T.tally(t, k);
  assert.equal(T.afterTake(t), "again");
  t = T.tally(t, "darker");
  assert.equal(T.afterTake(t), "rate");
});

test("the live level band: the neutral's normal level ± 2 dB", () => {
  const m = calibration([-32, NORMAL, -20], 1);
  assert.equal(T.levelState(NORMAL, m), "in");
  assert.equal(T.levelState(NORMAL + 1.5, m), "in");
  assert.equal(T.levelState(NORMAL + 3, m), "high");
  assert.equal(T.levelState(NORMAL - 3, m), "low");
  assert.equal(T.levelState(NORMAL, null), null);
  assert.equal(T.levelState(null, m), null);
});

test("bright takes alternate Ney and Hey (the vowel of the neutral, /e/)", () => {
  assert.deepEqual([0, 1, 2, 3].map(T.variantOf), ["ney", "hey", "ney", "hey"]);
  assert.equal(T.variantOf(undefined), "ney");
});
