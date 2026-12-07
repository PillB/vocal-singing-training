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

/**
 * js/value-pulse.js over a saved history. `catalog` is the exercises it knows: a small one by default,
 * "real" for js/exercises-data.js itself, so a test reads the metric definitions the app ships.
 */
function pulse(progress, catalog) {
  const win = {
    VTStorage: { getProgress: () => progress, getHoldLogs: () => [], getWeekPlan: () => null }
  };
  const ctx = { window: win, document: { documentElement: { lang: "en" } }, sessionStorage: { getItem: () => null }, Math, console, Date };
  if (catalog === "real") runInNewContext(read("js/exercises-data.js"), ctx);
  else win.VT_EXERCISES = catalog || { singing: [{ id: "s29-m-scale", metrics: [COUNT, SCALE, EFFORT, STRAIN, TEN] }], vocal: [] };
  runInNewContext(read("js/value-pulse.js"), ctx);
  return win.VTValuePulse;
}

/** A self-report on a 1–5 scale (none ships yet): the learner's own answer, never a skill to work on. */
const STRAIN = { id: "strain", label: "Strain felt", type: "scale", min: 1, max: 5, selfReport: true };
/** A scale out of 10 (none ships yet): its 2 is not a 2 out of 5. */
const TEN = { id: "tenScale", label: "Out of ten", type: "scale", min: 1, max: 10 };

/**
 * One saved take on `day`, as js/storage.js keeps a rated one. `by` says who gave each 1–5 rating (js/app.js
 * takeRatedBy): { id: "self" | "tap" | "mode" | "game" | "picture" }, or "self" for every value the learner's own.
 * Left out, the take was saved before the source was kept.
 */
function take(day, metrics, by) {
  const ids = metrics && typeof metrics === "object" ? Object.keys(metrics) : [];
  const ratedBy = by === "self" ? Object.fromEntries(ids.map((id) => [id, "self"])) : by;
  return { at: `${day}T15:00:00.000Z`, day, metrics, ...(ratedBy ? { ratedBy } : {}) };
}

/** One exercise's row of takes, newest first. */
const row = (history) => ({ completedCount: history.length, history });

/** The weakest-skill fields of compute() as plain values: the lowest self-rating and the lowest mic estimate. */
function weakest(p) {
  const s = p.compute();
  return plain({ self: s.weakestSelf, mic: s.weakestMic });
}
const NONE = { self: null, mic: null };
/** A named weakest skill as compute() gives it: its average, the takes and days it rests on and who rated it. */
const named = (metric, avg, takes, days, by = ["self"]) => ({ metric, avg, takes, days, by });
const DAYS = ["2026-11-20", "2026-11-21", "2026-11-21"];
/** The coach's tip over `p`, past the streak and hold tips that come before it. */
const focus = (p, es) => p.coachFocus({ ...p.compute(), streak: 3, bestHoldSec: 0 }, es);

test("a low effort answer, a self-report or a scale out of 10 is never named the weakest skill; a low 1–5 rating is", () => {
  const days = ["2026-11-20", "2026-11-20", "2026-11-21"];
  const history = days.map((d) => take(d, { evenHum: 3, effort: 1, strain: 1, tenScale: 2 }, "self"));
  // Wrong: effort 1/10, a 1–5 self-report or 2/10 read as the weakest 1–5 rating
  assert.deepEqual(weakest(pulse({ "s29-m-scale": row(history) })), { self: named("evenHum", 3, 3, 2), mic: null });
  // Control: with a lower scale rating, that rating is the weakest
  const lower = pulse({ "s29-m-scale": row(days.map((d) => take(d, { evenHum: 2, effort: 4 }, "self"))) });
  assert.deepEqual(weakest(lower), { self: named("evenHum", 2, 3, 2), mic: null });
});

// Audit of PR #67, ask 1: weakestOf() read every value between 1 and 5 as a 1–5 rating, so one filler, one
// harmony note or melody level 1 was "your weakest skill", from a single take.
test("a count is never read as a rating: one filler alone names nothing; a real rating beside it is named", () => {
  // The count is even marked as the learner's own: only its definition keeps it out
  const fillers = pulse({ "v11-kill-fillers": row(DAYS.map((d) => take(d, { fillerCount: "1" }, "self"))) }, "real");
  // Wrong (before): fillerCount, at 1, the weakest skill
  assert.deepEqual(weakest(fillers), NONE);
  // Control: the same takes with the exercise's own 1–5 rating name that rating, the lower count beside it notwithstanding
  const rated = pulse({ "v11-kill-fillers": row(DAYS.map((d) => take(d, { fillerCount: "1", awareness: "4" }, "self"))) }, "real");
  assert.deepEqual(weakest(rated), { self: named("awareness", 4, 3, 2), mic: null });
});

test("{ intonation: 2 } on three takes over two days is named; on one day, or in two takes, it is not", () => {
  const ex = (days, by = "self") => pulse({ "s16-major-scale-coord": row(days.map((d) => take(d, { intonation: 2, roots: 1 }, by === "self" ? "self" : { intonation: by }))) }, "real");
  assert.deepEqual(weakest(ex(["2026-11-21", "2026-11-20", "2026-11-20"])), { self: named("intonation", 2, 3, 2), mic: null });
  // Wrong: one bad day named a weak skill
  assert.deepEqual(weakest(ex(["2026-11-20", "2026-11-20", "2026-11-20"])), NONE, "three takes on one day named a weakest skill");
  // Wrong: two takes, however far apart, named one
  assert.deepEqual(weakest(ex(["2026-11-21", "2026-11-14"])), NONE, "two takes named a weakest skill");
  // Control: a fourth take on the one day does not make a second day
  assert.deepEqual(weakest(ex(["2026-11-20", "2026-11-20", "2026-11-20", "2026-11-20"])), NONE);
  // The microphone's estimate waits for the same three takes on two days (s16's mode measures intonation)
  assert.deepEqual(weakest(ex(["2026-11-20", "2026-11-20", "2026-11-20"], "mode")), NONE);
  assert.deepEqual(weakest(ex(["2026-11-21", "2026-11-20", "2026-11-20"], "mode")), { self: null, mic: named("intonation", 2, 3, 2, ["mode"]) });
  // A take with no day (no time, or one that is not a time) is not counted toward either
  const undated = { at: "not a time", metrics: { intonation: 2 }, ratedBy: { intonation: "self" } };
  const two = [take("2026-11-20", { intonation: 2 }, "self"), take("2026-11-21", { intonation: 2 }, "self")];
  assert.deepEqual(weakest(pulse({ "s16-major-scale-coord": row([...two, undated]) }, "real")), NONE, "a take with no day counted as the third");
});

/** What each class-2 lesson writes on Stop (stopPatches/measured in js/modes/*.js): counts, never a rating. */
const CLASS2_STOP_COUNTS = {
  "s29-m-scale": ["scaleNotes"],
  "s30-m-to-ma": ["smoothOpens"],
  "s31-melody-memory": ["phrasesRight", "topLevel"],
  "s32-chord-hold": ["heldEntries"],
  "s33-harmony-line": ["harmonyNotes"],
  "s34-i-to-a": ["cleanOpens"],
  "s35-twang-ney": ["brightSameLevel"],
  "s36-song-line-apply": ["takes"]
};

test("no count a class-2 lesson writes on Stop ever wins, at any value from 1 to 5; the lesson's own rating does", () => {
  const days = ["2026-11-20", "2026-11-21", "2026-11-22"];
  const catalog = {};
  runInNewContext(read("js/exercises-data.js"), { window: catalog });
  const exercise = (id) => catalog.VT_EXERCISES.singing.find((e) => e.id === id);
  for (const [exId, counts] of Object.entries(CLASS2_STOP_COUNTS)) {
    const ex = exercise(exId);
    // Precondition: the catalogue still defines each as a count, and the lesson still has a 1–5 rating
    for (const id of counts) assert.equal(ex.metrics.find((m) => m.id === id)?.type, "number", `${exId}.${id} is not a count any more`);
    const own = ex.metrics.find((m) => m.type === "scale" && !m.selfReport);
    assert.ok(own, `${exId} has no 1–5 rating of its own`);
    for (let v = 1; v <= 5; v++) {
      const only = Object.fromEntries(counts.map((id) => [id, String(v)]));
      // Marked as the learner's own and as a mode's measure alike: the count is still no rating
      for (const by of ["self", Object.fromEntries(counts.map((id) => [id, "mode"]))]) {
        const s = weakest(pulse({ [exId]: row(days.map((d) => take(d, { ...only, effort: "1" }, by))) }, "real"));
        assert.deepEqual(s, NONE, `${exId}: ${JSON.stringify(only)} was named the weakest skill`);
      }
      // Control: the lesson's own rating, higher than the count, is the one named
      const both = weakest(pulse({ [exId]: row(days.map((d) => take(d, { ...only, [own.id]: "5" }, "self"))) }, "real"));
      assert.equal(both.self?.metric, own.id, `${exId} at ${v}: ${JSON.stringify(both)}`);
    }
  }
});

// Audit of PR #67, ask 1, review: "self-rated" was said of values the learner never gave.
test("a slider left at the form's 3 or a one-tap answer is no rating of a skill; the learner's own slider is", () => {
  // "Me costó" three times on a lesson with one 1–5 slider: the tap says how the whole take felt
  const tapped = row(DAYS.map((d) => take(d, { harmonyNotes: "3", ownLine: "2" }, { ownLine: "tap" })));
  // Wrong: «ownLine» (~2.0/5, self-rated, 3 takes over 2 days)
  assert.deepEqual(weakest(pulse({ "s33-harmony-line": tapped }, "real")), NONE, "a one-tap answer was ranked as a rating of the skill");
  // Saved through the details form with intonation left at the form's 3 and closure set by the learner to 4
  const untouched = row(DAYS.map((d) => take(d, { intonation: "3", closure: "4" }, { closure: "self" })));
  // Wrong: intonation, at the 3 nobody gave, named under closure's 4
  assert.deepEqual(weakest(pulse({ "s16-major-scale-coord": untouched }, "real")), { self: named("closure", 4, 3, 2), mic: null });
  // Control: the learner's own 2 on the lesson's slider is a rating, and is named
  const own = row(DAYS.map((d) => take(d, { harmonyNotes: "3", ownLine: "2" }, { ownLine: "self" })));
  assert.deepEqual(weakest(pulse({ "s33-harmony-line": own }, "real")), { self: named("ownLine", 2, 3, 2), mic: null });
});

// Audit of PR #67, ask 1, review: the mic's estimate and the learner's rating were ranked on one axis, and the
// pitch game's share in the band and the pitch match's cents were averaged as one estimate.
test("the learner's ratings and the microphone's estimates are ranked apart, and each estimator is its own measure", () => {
  // s3: the game estimated accuracy at 2, the learner rated comfort 2, 2, 3 and breathing pauses 4
  const s3 = row(DAYS.map((d, i) => take(d, { accuracy: "2", closure: String([2, 2, 3][i]), phraseBreath: "4" }, { accuracy: "game", closure: "self", phraseBreath: "self" })));
  // Wrong (ranked on one axis): accuracy, the mic's 2.0, named below the learner's 2.33, which went unsaid
  assert.deepEqual(weakest(pulse({ "s3-song-stanzas": s3 }, "real")), { self: named("closure", 7 / 3, 3, 2), mic: named("accuracy", 2, 3, 2, ["game"]) });
  // The game's share in the band (s3) and the pitch match's cents (s9) both write "accuracy": two measures
  const game = row(DAYS.map((d) => take(d, { accuracy: "2" }, { accuracy: "game" })));
  const mode = row(DAYS.map((d) => take(d, { accuracy: "4", precision: "5" }, { accuracy: "mode", precision: "mode" })));
  // Wrong (pooled): accuracy at 3.0 over 6 takes, the average of two instruments
  assert.deepEqual(weakest(pulse({ "s3-song-stanzas": game, "s9-pitch-match": mode }, "real")), { self: null, mic: named("accuracy", 2, 3, 2, ["game"]) });
  assert.deepEqual(weakest(pulse({ "s9-pitch-match": mode, "s3-song-stanzas": game }, "real")), { self: null, mic: named("accuracy", 2, 3, 2, ["game"]) });
});

test("a tie between two skills names neither; one skill tied across two measures is named", () => {
  // Two skills the learner rated the same 2: no weaker one
  const level2 = row(DAYS.map((d) => take(d, { phasesDone: "1", jawEase: "2", neckEase: "2" }, "self")));
  // Wrong (before): "jawEase", the first one read, named as if it were the weaker of the two
  assert.deepEqual(weakest(pulse({ "s17-jaw-neck-release": level2 }, "real")), NONE, "a tie named one skill");
  // Control: the same takes with the neck rated higher name the jaw
  const apart = row(DAYS.map((d) => take(d, { jawEase: "2", neckEase: "3" }, "self")));
  assert.deepEqual(weakest(pulse({ "s17-jaw-neck-release": apart }, "real")), { self: named("jawEase", 2, 3, 2), mic: null });
  // A tie above the lowest stands in no one's way, read before it or after it
  const level = row(DAYS.map((d) => take(d, { jawEase: "3", neckEase: "3" }, "self")));
  const low = row(DAYS.map((d) => take(d, { intonation: "2" }, "self")));
  assert.equal(weakest(pulse({ "s17-jaw-neck-release": level, "s16-major-scale-coord": low }, "real")).self.metric, "intonation");
  assert.equal(weakest(pulse({ "s16-major-scale-coord": low, "s17-jaw-neck-release": level }, "real")).self.metric, "intonation");
  // Two estimators at the same 2 on one skill: no choice between skills, and two measures that agree
  const game = row(DAYS.map((d) => take(d, { accuracy: "2" }, { accuracy: "game" })));
  const mode = row(DAYS.map((d) => take(d, { accuracy: "2" }, { accuracy: "mode" })));
  // Wrong (review): nothing named, the agreement of two measures read as a tie
  assert.deepEqual(weakest(pulse({ "s3-song-stanzas": game, "s9-pitch-match": mode }, "real")).mic, named("accuracy", 2, 6, 2, ["game", "mode"]));
  // Control: two estimated skills tied at 2 still name nothing
  const two = row(DAYS.map((d) => take(d, { accuracy: "2", precision: "2" }, { accuracy: "mode", precision: "mode" })));
  assert.equal(weakest(pulse({ "s9-pitch-match": two }, "real")).mic, null);
  // The learner's own 2 on accuracy and the microphone's 2: each measure names it
  const self = row(DAYS.map((d) => take(d, { accuracy: "2" }, "self")));
  assert.deepEqual(weakest(pulse({ "s3-song-stanzas": self, "s9-pitch-match": mode }, "real")), { self: named("accuracy", 2, 3, 2), mic: named("accuracy", 2, 3, 2, ["mode"]) });
});

// Audit of PR #67, ask 1, review: takes saved before the source was kept hold the defects this change proved
// (s9's measure overwritten by the game's 2/2, a silent microphone's 2/5, the picture's idle 5/5).
test("takes saved before the source was kept rank nothing; the same values with it do", () => {
  const old = row(DAYS.map((d) => take(d, { accuracy: "2", precision: "5" })));
  // Wrong: accuracy (~2.0/5, source not recorded, 3 takes over 2 days)
  assert.deepEqual(weakest(pulse({ "s9-pitch-match": old }, "real")), NONE);
  // Nor a take from this change's first build, which kept only a list of the mic's ids
  const listed = row(DAYS.map((d) => ({ ...take(d, { intonation: "2" }), mic: [] })));
  assert.deepEqual(weakest(pulse({ "s16-major-scale-coord": listed }, "real")), NONE);
  // Control: with the source kept, the same values are ranked, five old takes in the window notwithstanding
  const fresh = row([...DAYS.map((d) => take(d, { accuracy: "2", precision: "5" }, { accuracy: "mode", precision: "mode" })), ...old.history, ...old.history.slice(0, 2)]);
  assert.deepEqual(weakest(pulse({ "s9-pitch-match": fresh }, "real")), { self: null, mic: named("accuracy", 2, 3, 2, ["mode"]) });
});

test("the tip names the lowest of each measure with its source, takes and days, in English and Spanish", () => {
  // The microphone's estimate alone
  const mic = pulse({ "s9-pitch-match": row(DAYS.map((d) => take(d, { accuracy: "2", matches: "3" }, { accuracy: "mode" }))) }, "real");
  assert.match(focus(mic, false), /^Focus: your lowest recent metric is “[^”]+” \(~2\.0\/5, mic estimate, 3 takes over 2 days\)\. Revisit that drill calmly\.$/);
  assert.match(focus(mic, true), /^Foco: tu métrica más baja reciente es «[^»]+» \(~2\.0\/5, estimación del micrófono, 3 tomas en 2 días\)\. Repite ese ejercicio con calma\.$/);
  // The learner's own rating alone
  const own = pulse({ "v1-diction": row(DAYS.map((d) => take(d, { clarity: "3" }, "self"))) }, "real");
  assert.match(focus(own, false), /“Clarity” \(~3\.0\/5, self-rated, 3 takes over 2 days\)\. Revisit that drill calmly\.$/);
  assert.match(focus(own, true), /«[^»]+» \(~3\.0\/5, tu autoevaluación, 3 tomas en 2 días\)\. Repite ese ejercicio con calma\.$/);
  // Both, on two skills: each named with its own source, neither ranked under the other
  const s3 = row(DAYS.map((d, i) => take(d, { accuracy: "2", closure: String([2, 2, 3][i]) }, { accuracy: "game", closure: "self" })));
  const both = pulse({ "s3-song-stanzas": s3 }, "real");
  assert.match(focus(both, false), /^Focus: your lowest recent metric by each measure: “[^”]+” \(~2\.3\/5, self-rated, 3 takes over 2 days\) and “Note accuracy” \(~2\.0\/5, mic estimate, 3 takes over 2 days\)\. Revisit those drills calmly\.$/);
  assert.match(focus(both, true), /^Foco: tu métrica más baja reciente en cada medida: «[^»]+» \(~2\.3\/5, tu autoevaluación, 3 tomas en 2 días\) y «[^»]+» \(~2\.0\/5, estimación del micrófono, 3 tomas en 2 días\)\. Repite esos ejercicios con calma\.$/);
  // One skill lowest by both: named once, with both readings
  const self = row(DAYS.map((d) => take(d, { accuracy: "3" }, "self")));
  const est = row(DAYS.map((d) => take(d, { accuracy: "2" }, { accuracy: "mode" })));
  const same = pulse({ "s3-song-stanzas": self, "s9-pitch-match": est }, "real");
  assert.match(focus(same, false), /^Focus: your lowest recent metric is “Note accuracy” \(~3\.0\/5, self-rated, 3 takes over 2 days; ~2\.0\/5, mic estimate, 3 takes over 2 days\)\. Revisit that drill calmly\.$/);
  assert.match(focus(same, true), /«[^»]+» \(~3\.0\/5, tu autoevaluación, 3 tomas en 2 días; ~2\.0\/5, estimación del micrófono, 3 tomas en 2 días\)\. Repite ese ejercicio con calma\.$/);
  // Control: with no takes the tip names no metric
  assert.doesNotMatch(focus(pulse({}, "real"), false), /lowest recent/);
});

test("the tip's name of a skill never says \"(self)\" against its own source words", () => {
  // "accuracy" is first defined by s3 as "Note accuracy (self)"; here the microphone estimated it in s9
  const p = pulse({ "s9-pitch-match": row(DAYS.map((d) => take(d, { accuracy: "2" }, { accuracy: "mode" }))) }, "real");
  // Wrong (before): “Note accuracy (self)” (~2.0/5, mic estimate, ...)
  assert.match(focus(p, false), /lowest recent metric is “Note accuracy” \(~2\.0\/5, mic estimate, 3 takes over 2 days\)/);
  // The page's Spanish names (js/app.js metricLabel) end in "(autoevaluación)" where the English say "(self)"
  p.setMetricLabeler((def) => ({ accuracy: "Exactitud de notas (autoevaluación)", clarity: "Claridad (autoevaluación)" })[def.id]);
  assert.match(focus(p, true), /más baja reciente es «Exactitud de notas» \(~2\.0\/5, estimación del micrófono, 3 tomas en 2 días\)/);
  // Self-rated, the tag is said once, by the source words, not twice
  const own = pulse({ "v1-diction": row(DAYS.map((d) => take(d, { clarity: "2" }, "self"))) }, "real");
  assert.match(focus(own, false), /“Clarity” \(~2\.0\/5, self-rated, 3 takes over 2 days\)/);
  own.setMetricLabeler((def) => (def.id === "clarity" ? "Claridad (autoevaluación)" : null));
  assert.match(focus(own, true), /«Claridad» \(~2\.0\/5, tu autoevaluación, 3 tomas en 2 días\)/);
  // Control: a name with brackets of its own keeps them; only a closing source tag goes
  own.setMetricLabeler((def) => (def.id === "clarity" ? "Precisión (estabilidad)" : null));
  assert.match(focus(own, true), /«Precisión \(estabilidad\)» \(~2\.0\/5/);
});

// What a synced account document can carry past js/sync.js normalizeTake (which keeps any take with an id
// and a believable time, and its metrics and ratedBy as they are).
test("malformed or hostile saved takes name nothing and break nothing", () => {
  const days = ["2026-11-20", "2026-11-21", "2026-11-22"];
  const thrice = (metrics, by = "self") => row(days.map((d) => take(d, metrics, by)));
  // Keys an object inherits: read through a plain object's lookup, "__proto__" was a known rating
  const hostile = thrice(JSON.parse('{"__proto__": 1, "constructor": "1", "toString": 2, "hasOwnProperty": 1, "valueOf": 1}'));
  // Metrics that are not an object of values
  const shapes = row([{ at: `${days[0]}T10:00:00Z`, day: days[0] }, take(days[1], "intonation", "self"), take(days[2], null, "self"), take(days[2], [2, 2, 2], { 0: "self" })]);
  assert.deepEqual(weakest(pulse({ "s16-major-scale-coord": hostile, "s9-pitch-match": shapes }, "real")), NONE);
  // Values outside 1–5, or not numbers, on a real rating
  for (const v of ["0", "6", "", "Infinity", "NaN", "2 de 5", null, true]) {
    assert.deepEqual(weakest(pulse({ "s16-major-scale-coord": thrice({ intonation: v }) }, "real")), NONE, `intonation ${JSON.stringify(v)} was read as a rating`);
  }
  // A source that is not an object of known sources is no source: never a rating by its letters
  for (const by of ["intonation", ["intonation"], { intonation: 7 }, { intonation: "selfish" }, { intonation: null }, JSON.parse('{"__proto__": {"intonation": "self"}}')]) {
    assert.deepEqual(weakest(pulse({ "s16-major-scale-coord": thrice({ intonation: "2" }, by) }, "real")), NONE, `ratedBy ${JSON.stringify(by)} was read as a source`);
  }
  // Control: the same three ratings, well formed, are named
  assert.deepEqual(weakest(pulse({ "s16-major-scale-coord": thrice({ intonation: "2" }) }, "real")), { self: named("intonation", 2, 3, 3), mic: null });
});

test("every metric id means one thing across the catalogue, so its first definition is the one a take was rated on", () => {
  const catalog = {};
  runInNewContext(read("js/exercises-data.js"), { window: catalog });
  const seen = new Map();
  const clash = [];
  let n = 0;
  for (const list of Object.values(catalog.VT_EXERCISES)) {
    for (const ex of list) {
      for (const m of ex.metrics || []) {
        n += 1;
        const sig = JSON.stringify([m.type, m.min ?? null, m.max ?? null, !!m.selfReport]);
        if (seen.has(m.id) && seen.get(m.id).sig !== sig) clash.push(`${m.id}: ${seen.get(m.id).ex} ${seen.get(m.id).sig} vs ${ex.id} ${sig}`);
        if (!seen.has(m.id)) seen.set(m.id, { sig, ex: ex.id });
      }
    }
  }
  assert.ok(n > 150, `control: the catalogue's metrics are read (${n})`);
  assert.deepEqual(clash, []);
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
