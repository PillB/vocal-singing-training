// The class-2 lesson kit's pure helpers (js/modes/class-kit.js, window.VTClassScoring)
// and the effort self-report (js/metrics.js, js/value-pulse.js). Every test pairs
// the behaviour the lessons rely on with the wrong behaviour a plausible bug would
// give: a melody in another key must still match, one wrong interval must not; a
// louder take must not read as brighter; an effort answer must never move the score.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

function scoring() {
  const win = {};
  runInNewContext(read("js/modes/class-kit.js"), { window: win, Math, console });
  return win.VTClassScoring;
}
const S = scoring();
/** A value from the vm realm as a plain one of this realm (deepStrictEqual compares prototypes). */
const plain = (x) => JSON.parse(JSON.stringify(x));

/** A pitch trace of held notes: [midi, seconds] pairs at 100 frames a second, with optional vibrato (semitones). */
function trace(notes, vib = 0, gapSec = 0) {
  const out = [];
  let t = 0;
  notes.forEach(([midi, sec]) => {
    for (let i = 0; i < Math.round(sec * 100); i++) {
      out.push({ t, midi: midi == null ? null : midi + vib * Math.sin(2 * Math.PI * 5.5 * t) });
      t += 0.01;
    }
    for (let i = 0; i < Math.round(gapSec * 100); i++) {
      out.push({ t, midi: null });
      t += 0.01;
    }
  });
  return out;
}

test("segmentNotes: three held notes with vibrato are three notes; a 60 ms scoop is not a note", () => {
  const notes = S.segmentNotes(trace([[48, 0.4], [50, 0.4], [52, 0.4]], 0.3));
  assert.deepEqual(plain(notes.map((n) => Math.round(n.midi))), [48, 50, 52], "vibrato of ±0.3 st split or merged notes");
  const scoop = S.segmentNotes(trace([[48, 0.4], [55, 0.06], [50, 0.4]]));
  assert.deepEqual(plain(scoop.map((n) => Math.round(n.midi))), [48, 50], "a 60 ms scoop counted as a note");
  // A 100 ms passing note outlasts the change hold (80 ms) but is still too short to be a note
  const passing = S.segmentNotes(trace([[48, 0.4], [55, 0.1], [50, 0.4]]));
  assert.deepEqual(plain(passing.map((n) => Math.round(n.midi))), [48, 50], "a 100 ms passing note counted as a note");
  // Control: the same detour held 300 ms is a real note
  const held = S.segmentNotes(trace([[48, 0.4], [55, 0.3], [50, 0.4]]));
  assert.deepEqual(plain(held.map((n) => Math.round(n.midi))), [48, 55, 50]);
});

test("segmentNotes: a breath longer than the gap ends a note; a short dropout does not", () => {
  const split = S.segmentNotes(trace([[48, 0.4], [48, 0.4]], 0, 0.3));
  assert.equal(split.length, 2, "a 300 ms silence did not end the note");
  const joined = S.segmentNotes(trace([[48, 0.4], [48, 0.4]], 0, 0.05));
  assert.equal(joined.length, 1, "a 50 ms dropout split one note in two");
});

test("repairOctaves moves a lone octave slip back, and leaves a real leap alone", () => {
  const fixed = S.repairOctaves([{ midi: 48 }, { midi: 62 }, { midi: 52 }]);
  assert.equal(fixed[1].midi, 50);
  assert.equal(fixed[1].octaveFixed, true);
  const leap = S.repairOctaves([{ midi: 48 }, { midi: 55 }, { midi: 52 }]);
  assert.equal(leap[1].midi, 55, "a real fifth was 'repaired'");
  assert.equal(leap[1].octaveFixed, undefined);
});

test("alignMelody: the right tune in another key passes and reports the key; a wrong interval fails", () => {
  const target = [48, 50, 52, 50, 48];
  const up3 = target.map((m) => m + 3.1);
  const r = S.alignMelody(target, up3);
  assert.equal(r.pass, true, "a transposed melody failed: scoring is not by intervals");
  assert.equal(r.correct, 4);
  assert.equal(r.keyCents, 310);
  const wrong = S.alignMelody(target, [48, 50, 55, 50, 48]);
  assert.equal(wrong.pass, false, "an interval off by a minor third still passed");
  assert.ok(wrong.correct < 4);
});

test("alignMelody: tolerance is ±50 cents per interval and the contour must match", () => {
  const target = [48, 50, 52, 53, 55];
  const near = S.alignMelody(target, [48, 50.4, 52.8, 54.2, 56.6]);
  assert.equal(near.pass, true, "40-cent interval errors failed");
  const far = S.alignMelody(target, [48, 50.7, 53.4, 55.1, 57.8]);
  assert.equal(far.pass, false, "70-cent interval errors passed");
  // Same intervals' sizes but upside down: every step goes the wrong way
  const flipped = S.alignMelody([48, 50, 52], [52, 50, 48]);
  assert.equal(flipped.contourOk, false);
  assert.equal(flipped.pass, false, "a melody sung upside down passed");
  // With a wide tolerance (an easy level) the sizes can all be "near enough": the contour still decides
  const wide = S.alignMelody([48, 49, 50], [48, 47, 46], { tolCents: 300 });
  assert.equal(wide.correct, 2, "control: both intervals are within 300 cents");
  assert.equal(wide.pass, false, "a falling line passed for a rising one");
  assert.equal(S.alignMelody([48, 49, 50], [48, 49.5, 50.5], { tolCents: 300 }).pass, true);
});

test("alignMelody: two notes missing fail; nothing sung fails", () => {
  const target = [48, 50, 52, 53, 55, 57];
  assert.equal(S.alignMelody(target, [48, 50, 52, 53]).pass, false, "two notes missing passed");
  assert.equal(S.alignMelody(target, []).pass, false);
  assert.equal(S.alignMelody(target, [48]).pass, false);
});

test("staircase: two passes in a row go up, one miss goes down, within 1..max, without mutating", () => {
  const s0 = { level: 2, streak: 0 };
  const s1 = S.staircase(s0, true, 6);
  assert.equal(s1.level, 2, "one pass already moved up (1-up instead of 2-up)");
  const s2 = S.staircase(s1, true, 6);
  assert.equal(s2.level, 3);
  assert.equal(s2.moved, 1);
  assert.deepEqual(s0, { level: 2, streak: 0 }, "the old state was changed");
  const down = S.staircase(s1, false, 6);
  assert.equal(down.level, 1);
  assert.equal(down.streak, 0, "a miss kept the streak");
  assert.equal(S.staircase({ level: 1, streak: 0 }, false, 6).level, 1, "went below level 1");
  assert.equal(S.staircase({ level: 6, streak: 1 }, true, 6).level, 6, "went above max");
});

/** A power spectrum of n bins at sr with flat power `base` and +gainDb between lo and hi Hz. */
function spectrum(sr, base, bands = []) {
  const n = 2048;
  const pow = new Float64Array(n / 2);
  for (let k = 0; k < pow.length; k++) {
    const hz = (k * sr) / n;
    let p = base;
    bands.forEach(([lo, hi, db]) => {
      if (hz >= lo && hz <= hi) p *= Math.pow(10, db / 10);
    });
    pow[k] = p;
  }
  return { n, pow };
}

test("ringDb: +6 dB at 2–4 kHz reads +6 dB of ring; the same boost below 1 kHz lowers it", () => {
  const flat = S.ringDb(spectrum(48000, 1e-6), 48000);
  const bright = S.ringDb(spectrum(48000, 1e-6, [[2000, 4000, 6]]), 48000);
  assert.ok(Math.abs(bright - flat - 6) < 0.6, `ring rose ${bright - flat} dB, not 6`);
  const dark = S.ringDb(spectrum(48000, 1e-6, [[100, 1000, 6]]), 48000);
  assert.ok(dark < flat - 5, "low-band energy did not lower the ring");
  assert.equal(S.ringDb(spectrum(8000, 1e-6), 8000), null, "an 8 kHz link was given a ring value");
});

test("bandwidthOk: a full-band microphone passes, a narrowband link does not", () => {
  const full = [spectrum(48000, 1e-6), spectrum(48000, 1e-6)];
  assert.equal(S.bandwidthOk(full, 48000), true);
  const narrow = [spectrum(48000, 1e-6, [[3400, 24000, -90]]), spectrum(48000, 1e-6, [[3400, 24000, -90]])];
  assert.equal(S.bandwidthOk(narrow, 48000), false, "a link with nothing above 3.4 kHz passed");
  assert.equal(S.bandwidthOk(full, 8000), false);
});

test("fitLine: fits the slope across a wide level span, falls back to the prior with too few points or span", () => {
  const pts = [0, 3, 6, 9, 12].map((x) => ({ x: -30 + x, y: 2 + 0.8 * (-30 + x) }));
  const f = S.fitLine(pts, 0.5, 3);
  assert.ok(Math.abs(f.k - 0.8) < 1e-9);
  assert.equal(f.prior, false);
  assert.equal(f.lo, -30);
  assert.equal(f.hi, -18);
  const two = S.fitLine(pts.slice(0, 2), 0.5, 3);
  assert.equal(two.k, 0.5, "two points set a slope of their own");
  assert.equal(two.prior, true);
  const narrow = S.fitLine([{ x: -20, y: 1 }, { x: -19, y: 3 }, { x: -18.5, y: 2 }], 0.5, 3);
  assert.equal(narrow.k, 0.5, "a 1.5 dB span set the slope");
  // A falling neutral line would credit "louder" as "brighter": the slope keeps half the prior
  const falling = S.fitLine(pts.map((p) => ({ x: p.x, y: -p.y })), 0.5, 3);
  assert.equal(falling.k, 0.25);
});

test("level-controlled ring: louder alone is explained by the neutral fit; brighter at the same level is not", () => {
  // The learner's neutral: ring rises 0.6 dB per dB of level, as a louder voice does
  const neutral = [-30, -27, -24].map((x) => ({ x, y: -20 + 0.6 * (x + 30) }));
  const f = S.fitLine(neutral, 0.5, 3);
  const residual = (level, ring) => ring - (f.a + f.k * level);
  // B sung 6 dB louder with only the loudness tilt: residual ~0
  assert.ok(Math.abs(residual(-21, -20 + 0.6 * 9)) < 0.5, "louder-only left a residual");
  // B at the neutral's normal level with +6 dB at 2–4 kHz: residual ~6
  assert.ok(residual(-27, -20 + 0.6 * 3 + 6) > 5.5, "brighter at the same level was explained away");
});

test("transitionFacts: the pitch blip and level step across an opening", () => {
  const before = Array.from({ length: 10 }, () => ({ midi: 48, db: -30 }));
  const after = Array.from({ length: 10 }, () => ({ midi: 48.5, db: -25 }));
  assert.deepEqual(plain(S.transitionFacts(before, after)), { blipCents: 50, stepDb: 5 });
  assert.deepEqual(plain(S.transitionFacts([], after)), { blipCents: null, stepDb: null });
});

test("vowelProgress: 0 at the learner's I, 1 at their A, null when the two cannot be told apart", () => {
  assert.equal(S.vowelProgress(2200, 2200, 1200), 0);
  assert.equal(S.vowelProgress(1200, 2200, 1200), 1);
  const mid = S.vowelProgress(Math.sqrt(2200 * 1200), 2200, 1200);
  assert.ok(Math.abs(mid - 0.5) < 1e-9, "the scale is not logarithmic");
  assert.equal(S.vowelProgress(1500, 1500, 1400), null, "endpoints 7% apart were treated as two vowels");
  assert.equal(S.vowelProgress(3000, 2200, 1200), 0, "beyond the I was not clamped");
});

test("effortAdvice: pain and hoarseness win over any effort; cut-offs at 4 and 7", () => {
  assert.equal(S.effortAdvice(1, { pain: true }), "pain");
  assert.equal(S.effortAdvice(null, { hoarse: true }), "hoarse");
  assert.equal(S.effortAdvice(7, {}), "high");
  assert.equal(S.effortAdvice(6, {}), "mid");
  assert.equal(S.effortAdvice(4, {}), "mid");
  assert.equal(S.effortAdvice(3, {}), "low");
  assert.equal(S.effortAdvice(null, {}), null, "an unanswered rating got advice");
});

/** js/metrics.js with an interface table that names the keys it was asked for. */
function metrics() {
  const win = { VTI18n: { t: (k, v) => (v ? `${k}:${JSON.stringify(v)}` : k) } };
  runInNewContext(read("js/metrics.js"), { window: win, Math, console });
  return win.VTMetrics;
}

const EFFORT = { id: "effort", label: "Effort", type: "effort", min: 0, max: 10, selfReport: true };
const SCALE = { id: "evenHum", label: "Even hum", type: "scale", min: 1, max: 5 };
const COUNT = { id: "scaleNotes", label: "Notes", type: "number", target: 9, unit: "" };

test("an effort answer never moves the score, at 0 or at 10", () => {
  const M = metrics();
  const low = M.compute([COUNT, SCALE, EFFORT], { scaleNotes: 9, evenHum: 4, effort: 0 });
  const high = M.compute([COUNT, SCALE, EFFORT], { scaleNotes: 9, evenHum: 4, effort: 10 });
  const none = M.compute([COUNT, SCALE, EFFORT], { scaleNotes: 9, evenHum: 4, effort: "" });
  assert.equal(low.score, high.score, "effort 10 scored differently from effort 0");
  assert.equal(low.score, none.score, "answering effort changed the score");
  assert.equal(low.score, 9, "the two scored metrics are 5/5 and 4/5");
  const row = high.breakdown.find((b) => b.id === "effort");
  assert.equal(row.skipped, true);
  assert.equal(row.selfReport, true);
  assert.equal(row.max, 0);
  assert.match(row.detail, /metrics\.selfReport:.*10\/10/);
  assert.match(none.breakdown.find((b) => b.id === "effort").detail, /metrics\.selfReportBlank/);
  // Control: the scale self-rating still counts
  const lower = M.compute([COUNT, SCALE, EFFORT], { scaleNotes: 9, evenHum: 2, effort: 0 });
  assert.ok(lower.score < low.score, "the scale self-rating stopped counting");
});

test("a take with only an effort answer scores nothing (—), not 0/10", () => {
  const M = metrics();
  const r = M.compute([EFFORT], { effort: 6 });
  assert.equal(r.max, 0);
  assert.equal(M.formatScore(r), "—");
});

test("the per-type scorers keep their old answers (time, scale, lower-is-better, blank count)", () => {
  const M = metrics();
  const time = { id: "minutes", label: "Minutes", type: "number", unit: "min", target: 2 };
  assert.equal(M.compute([time], { minutes: "" }, { timeSec: 60 }).breakdown[0].points, 2.5);
  assert.equal(M.compute([time], { minutes: "" }, { timeSec: 60, targetSec: 60 }).breakdown[0].points, 5);
  assert.equal(M.compute([SCALE], { evenHum: "" }).breakdown[0].points, 0);
  const fillers = { id: "fillers", label: "Fillers", type: "number", target: 0 };
  assert.equal(M.compute([fillers], { fillers: 4 }).breakdown[0].points, 3);
  assert.equal(M.compute([COUNT], { scaleNotes: "" }).breakdown[0].skipped, true);
  assert.equal(M.compute([COUNT], { scaleNotes: 18 }).breakdown[0].points, 5);
});

/** js/value-pulse.js over a saved history. */
function pulse(progress) {
  const win = {
    VT_EXERCISES: { singing: [{ id: "s29-m-scale", metrics: [COUNT, SCALE, EFFORT] }], vocal: [] },
    VTStorage: { getProgress: () => progress, getHoldLogs: () => [], getWeekPlan: () => null }
  };
  runInNewContext(read("js/value-pulse.js"), { window: win, document: { documentElement: { lang: "en" } }, sessionStorage: { getItem: () => null }, Math, console, Date });
  return win.VTValuePulse;
}

test("a low effort answer is never named the weakest skill; a low scale rating is", () => {
  const at = "2026-11-20T10:00:00.000Z";
  const history = [1, 2, 3].map(() => ({ at, metrics: { evenHum: 3, effort: 1 } }));
  const s = pulse({ "s29-m-scale": { completedCount: 3, history } }).compute();
  assert.equal(s.weakestMetric, "evenHum", `effort 1/10 was read as the weakest 1–5 rating (${s.weakestMetric})`);
  // Control: with a lower scale rating, that rating is the weakest
  const s2 = pulse({ "s29-m-scale": { completedCount: 3, history: history.map((h) => ({ at, metrics: { evenHum: 2, effort: 4 } })) } }).compute();
  assert.equal(s2.weakestMetric, "evenHum");
  assert.equal(s2.weakestAvg, 2);
});

// CI (browser shard 2, PR #67): melody memory's "came in early" went unseen on a busy runner. The
// lessons timed singing against the reference with the engine's dtMs, which it caps at 50 ms for the
// signal features: at 5 frames a second that is a quarter of the wall time the reference runs on.
test("frameSec: a frame stands for its wall time, so a second sung at 5 frames a second is a second", () => {
  const slow = { dtMs: 50, wallDtMs: 200 }; // what the engine sends at 5 fps
  let sung = 0;
  for (let i = 0; i < 5; i++) sung += S.frameSec(slow);
  // Wrong (before): min(50, dtMs) / 1000 per frame, 0.25 s for that second.
  assert.ok(Math.abs(sung - 1) < 1e-9, `one wall second at 5 fps counted as ${sung} s`);
  // At 60 fps nothing changes.
  assert.ok(Math.abs(S.frameSec({ dtMs: 16.7, wallDtMs: 16.7 }) - 0.0167) < 1e-12);
  // A caller without wall time (the silent modes' ticker) gives its dtMs.
  assert.equal(S.frameSec({ dtMs: 40 }), 0.04);
});

test("frameSec: the frame after a stall or a hidden tab stands for a quarter second at most, and a frame that says nothing for one 60 fps frame", () => {
  // Wrong: the 3 s a hidden tab was away counted as 3 s of singing under the starting note.
  assert.equal(S.FRAME_MAX_SEC, 0.25);
  assert.equal(S.frameSec({ dtMs: 50, wallDtMs: 3000 }), 0.25);
  assert.equal(S.frameSec({ dtMs: 50, wallDtMs: 250 }), 0.25);
  // Control: just under the cap is its own time, so the cap is not the usual answer.
  assert.equal(S.frameSec({ dtMs: 50, wallDtMs: 240 }), 0.24);
  // Never negative, NaN or zero (the old default, one 60 fps frame).
  for (const f of [null, undefined, {}, { dtMs: 0 }, { wallDtMs: 0, dtMs: 30 }, { wallDtMs: -5 }, { wallDtMs: Number.NaN }, { wallDtMs: Infinity }]) {
    assert.equal(S.frameSec(f), 0.016, JSON.stringify(f));
  }
});

/** The same held notes sampled at `fps` frames a second, starting `phase` seconds in. */
function traceAt(notes, fps, phase = 0) {
  const out = [];
  const end = notes.reduce((a, [, sec]) => a + sec, 0);
  for (let t = phase; t < end; t += 1 / fps) {
    let acc = 0;
    const hit = notes.find(([, sec]) => (acc += sec) > t);
    out.push({ t, midi: hit ? hit[0] : null });
  }
  return out;
}

test("segmentNotes at 5 frames a second: a level-3 phrase of 0.45 s notes is still five notes, at every frame phase (RV58)", () => {
  const phrase = [60, 53, 57, 59, 55];
  const notes = phrase.map((m) => [m, 0.45]);
  for (const phase of [0, 0.05, 0.1, 0.15]) {
    const got = plain(S.segmentNotes(traceAt(notes, 5, phase)).map((n) => Math.round(n.midi)));
    // Wrong (a median of five samples, a second at 5 fps): notes merged, e.g. 3 of 5 (59.9, 57.1, 54.9).
    assert.deepEqual(got, phrase, `phase ${phase}`);
  }
  // Control: at 60 and 20 frames a second the same phrase, as before.
  assert.deepEqual(plain(S.segmentNotes(traceAt(notes, 60)).map((n) => Math.round(n.midi))), phrase);
  assert.deepEqual(plain(S.segmentNotes(traceAt(notes, 20, 0.01)).map((n) => Math.round(n.midi))), phrase);
});

test("stepSec: the time between two samples, at most a quarter second; 0 for the first or one out of order", () => {
  assert.equal(S.stepSec(null, 1.2), 0);
  assert.equal(S.stepSec(undefined, 1.2), 0);
  assert.ok(Math.abs(S.stepSec(1.0, 1.2) - 0.2) < 1e-12, "5 fps: a fifth of a second, not 0.05 or 0.1");
  assert.equal(S.stepSec(1.0, 4.0), 0.25, "a stall or a hidden tab counts a quarter second");
  assert.equal(S.stepSec(1.0, 1.24), 0.24, "control: just under the cap is its own time");
  assert.equal(S.stepSec(1.2, 1.0), 0);
  assert.equal(S.stepSec(1.0, Number.NaN), 0);
});
