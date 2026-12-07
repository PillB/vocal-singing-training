// Score integrity (gap 6 of the Dec 7 review): the numbers a learner sees after
// a take must come from what was measured or what the learner answered, never
// from a default, a copy of another answer or a change too small to be real.
//
// Each test models the correct behaviour and the specific wrong one it rejects,
// with a nearby valid case that must still pass, so neither "never counts" nor
// "always counts" is green. The browser half (one tap, the details form, s9 and
// s1 end to end) is tests/score-integrity.spec.js; the mutants are
// qa/mutants/score-integrity.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

/** The shipped catalogue and scorer, in English (no i18n: keys read as themselves). */
function scorer() {
  const window = {};
  const ctx = { window, console, Math, Number, String, Object, Array, JSON, Date };
  runInNewContext(read("js/exercises-data.js"), ctx);
  runInNewContext(read("js/metrics.js"), ctx);
  return window;
}

const ex = (w, id) => [...w.VT_EXERCISES.vocal, ...w.VT_EXERCISES.singing].find((e) => e.id === id);

test("a slider nobody rated is not scored: not as the 3 it shows, not as a zero", () => {
  const w = scorer();
  // v5: three 1–5 self-ratings and nothing else
  const defs = ex(w, "v5-neutral-ears").metrics;
  assert.ok(defs.length === 3 && defs.every((m) => m.type === "scale"), "fixture: v5 has three self-ratings only");
  const blank = Object.fromEntries(defs.map((m) => [m.id, ""]));
  const none = w.VTMetrics.compute(defs, blank, {});
  // Wrong (main): each blank slider counted 0 of 5, so "not rated" read 0.0 / 10
  assert.equal(none.max, 0, `an unrated form must carry no score (max ${none.max}, score ${none.score})`);
  assert.equal(w.VTMetrics.formatScore(none), "—");
  assert.ok(none.breakdown.every((b) => b.skipped), "every unrated slider is shown as not counted");
  // Control: one slider the learner moved is the score, alone
  const one = w.VTMetrics.compute(defs, { ...blank, [defs[0].id]: "4" }, {});
  assert.equal(one.max, 10);
  assert.equal(one.score, 8, "4 of 5 on the one rated slider is 8.0 / 10, not diluted by the unrated two");
});

test("one tap is one answer: it counts once, as itself, and never stands in for the sliders", () => {
  const w = scorer();
  assert.deepEqual({ ...w.VTMetrics.FEEL }, { easy: 5, ok: 3, hard: 2 });
  // s4: practice minutes and three self-ratings
  const defs = ex(w, "s4-lip-trills").metrics;
  const blank = Object.fromEntries(defs.map((m) => [m.id, ""]));
  const r = w.VTMetrics.compute(defs, blank, { timeSec: 90, targetSec: 90, feel: "ok" });
  const tap = r.breakdown.filter((b) => b.id === "feel");
  assert.equal(tap.length, 1, "the one-tap answer is one row of the score");
  assert.equal(tap[0].points, 3);
  assert.equal(tap[0].source, "tap");
  // The three self-ratings were not answered: not counted, not copied from the tap
  const sliders = r.breakdown.filter((b) => defs.some((m) => m.id === b.id && m.type === "scale"));
  assert.equal(sliders.length, 3);
  assert.ok(sliders.every((b) => b.skipped && b.max === 0), "an unanswered slider stays unanswered after a tap");
  // Minutes 5/5 and the tap 3/5: 8.0. Wrong (main): the tap copied into the three
  // sliders weighed three times, 5+3+3+3 of 20 = 7.0
  assert.equal(r.score, 8);
  // Control: with no tap and no rating only the minutes count
  const minutesOnly = w.VTMetrics.compute(defs, blank, { timeSec: 90, targetSec: 90 });
  assert.equal(minutesOnly.breakdown.some((b) => b.id === "feel"), false);
  assert.equal(minutesOnly.score, 10);
  // An answer that is not one of the three buttons is not a rating
  const odd = w.VTMetrics.compute(defs, blank, { timeSec: 90, targetSec: 90, feel: "__proto__" });
  assert.equal(odd.breakdown.some((b) => b.id === "feel"), false);
});

test("each row says where its number came from: measured, one tap or the learner", () => {
  const w = scorer();
  const defs = ex(w, "s9-pitch-match").metrics;
  const r = w.VTMetrics.compute(defs, { matches: "8", accuracy: "5", precision: "4" }, {
    feel: "easy",
    sources: { matches: "measured", accuracy: "measured", precision: "self" }
  });
  const src = Object.fromEntries(r.breakdown.map((b) => [b.id, b.source || null]));
  assert.deepEqual(src, { matches: "measured", accuracy: "measured", precision: "self", feel: "tap" });
  // The learner reads it on the row (keys read as themselves here: no i18n is loaded)
  const detail = Object.fromEntries(r.breakdown.map((b) => [b.id, b.detail]));
  assert.equal(detail.accuracy, "5 / 5 · metrics.src.measured");
  assert.equal(detail.precision, "4 / 5 · metrics.src.self");
  assert.match(detail.feel, / · metrics\.src\.tap$/);
  // Control: a value with no known source says nothing about one
  const bare = w.VTMetrics.compute(defs, { accuracy: "5" }, { sources: { accuracy: "guess" } });
  assert.equal(bare.breakdown.find((b) => b.id === "accuracy").detail, "5 / 5");
});

test("the progress arrow moves only for a change of 1.0 or more (until a measured MDC exists)", () => {
  const w = scorer();
  const { change, MIN_REAL_CHANGE } = w.VTMetrics;
  assert.equal(MIN_REAL_CHANGE, 1);
  // Wrong (main): 6.9 -> 7.0 drew ↑, a 0.05 change was enough
  assert.equal(change(6.9, 7.0), "same");
  assert.equal(change(7.0, 6.9), "same");
  assert.equal(change(6.05, 6.99), "same");
  // Controls: a whole point either way is a change...
  assert.equal(change(6.0, 7.0), "up");
  assert.equal(change(7.0, 6.0), "down");
  // ...also where the subtraction in floating point lands just under 1 (8.2 - 7.2 = 0.9999999999999991)
  assert.ok(8.2 - 7.2 < 1, "control: the trap is real in this engine");
  assert.equal(change(7.2, 8.2), "up");
  assert.equal(change(8.2, 7.2), "down");
  assert.equal(change(0.4, 1.4), "up");
  // Nothing to compare with is no arrow
  assert.equal(change(null, 7), null);
  assert.equal(change(7, null), null);
  assert.equal(change("x", 7), null);
});

/** value-pulse over a stored progress object, with the catalogue it names metrics from. */
function pulse(progress, opts = {}) {
  const window = {};
  const store = {};
  const ctx = {
    window,
    console,
    Math,
    Number,
    String,
    Object,
    Array,
    JSON,
    Date,
    sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)) }
  };
  runInNewContext(read("js/exercises-data.js"), ctx);
  window.VTStorage = {
    getProgress: () => progress,
    getHoldLogs: () => opts.holds || [],
    getWeekPlan: () => null,
    getGoals: () => ({ weeklySessionsTarget: 3 })
  };
  runInNewContext(read("js/value-pulse.js"), ctx);
  return window.VTValuePulse;
}

let seq = 0;
/** A take on `day` with these values, each from `source` (null: an old take, saved before sources were kept). */
function take(day, metrics, source = "self") {
  const sources = source ? Object.fromEntries(Object.keys(metrics).map((k) => [k, source])) : undefined;
  return { id: `t${++seq}`, at: `${day}T15:00:00.000Z`, day, metrics, score: 5, durationSec: 60, ...(sources ? { sources } : {}) };
}

test("weakest skill: a count of 1 filler word is not a skill rated 1 of 5", () => {
  const days = ["2026-12-01", "2026-12-01", "2026-12-02"];
  // v11 counts fillers (lower is better); v5 rates "neutral ears" on 1–5
  const progress = {
    "v11-kill-fillers": { completedCount: 3, history: days.map((d) => take(d, { fillerCount: "1" })) },
    "v5-neutral-ears": { completedCount: 3, history: days.map((d) => take(d, { personaReady: "3" })) }
  };
  const vp = pulse(progress);
  const s = vp.compute();
  // Wrong (main): fillerCount 1 read as a 1/5 rating, "your lowest recent metric"
  assert.notEqual(s.weakestMetric, "fillerCount");
  // Control: the 1–5 rating with enough takes is still found
  assert.equal(s.weakestMetric, "personaReady");
  assert.equal(s.weakestAvg, 3);
});

test("weakest skill needs 3 takes on 2 days: two low takes, or three on one day, are not a weakness yet", () => {
  const low = (days) => ({ "v5-neutral-ears": { completedCount: days.length, history: days.map((d) => take(d, { personaReady: "1" })) } });
  const steady = ["2026-12-01", "2026-12-02", "2026-12-03"];
  const other = { "v4-articulation-pen": { completedCount: 3, history: steady.map((d) => take(d, { clarityPen: "4" })) } };
  // Two takes: not enough
  let s = pulse({ ...low(["2026-12-01", "2026-12-02"]), ...other }).compute();
  assert.equal(s.weakestMetric, "clarityPen", `two takes named the weakest (${s.weakestMetric})`);
  // Three takes, all on one day: one day's state, not a skill
  s = pulse({ ...low(["2026-12-03", "2026-12-03", "2026-12-03"]), ...other }).compute();
  assert.equal(s.weakestMetric, "clarityPen", `one day named the weakest (${s.weakestMetric})`);
  // Control: three takes on two days is enough, and 1 < 4
  s = pulse({ ...low(["2026-12-02", "2026-12-03", "2026-12-03"]), ...other }).compute();
  assert.equal(s.weakestMetric, "personaReady");
});

test("weakest skill reads only ratings that say where they came from", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03"];
  // An old take cannot tell a rating from the slider's untouched 3 or a copy of one tap
  const old = { "v5-neutral-ears": { completedCount: 3, history: days.map((d) => take(d, { personaReady: "1" }, null)) } };
  const rated = { "v4-articulation-pen": { completedCount: 3, history: days.map((d) => take(d, { clarityPen: "4" })) } };
  assert.equal(pulse({ ...old, ...rated }).compute().weakestMetric, "clarityPen");
  // A value written by a one-tap answer is not a rating of that skill
  const tapped = { "v5-neutral-ears": { completedCount: 3, history: days.map((d) => take(d, { personaReady: "2" }, "tap")) } };
  assert.equal(pulse({ ...tapped, ...rated }).compute().weakestMetric, "clarityPen");
  // Control: measured values count like the learner's own
  const measured = { "v5-neutral-ears": { completedCount: 3, history: days.map((d) => take(d, { personaReady: "2" }, "measured")) } };
  assert.equal(pulse({ ...measured, ...rated }).compute().weakestMetric, "personaReady");
  // An id the catalogue no longer has is no known 1–5 skill, however it was saved
  const retired = { "v5-neutral-ears": { completedCount: 3, history: days.map((d) => take(d, { retiredSkill: "1" })) } };
  assert.equal(pulse({ ...retired, ...rated }).compute().weakestMetric, "clarityPen");
});

test("no hold-seconds rewards: no 'new record' moment and no 'holds ≥5 s' focus", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03"];
  const progress = {
    "s4-lip-trills": { completedCount: 25, history: days.map((d) => take(d, { ease: "4" })) }
  };
  const holds = [{ at: "2026-12-03T15:00:00.000Z", seconds: 3.2 }, { at: "2026-12-03T15:01:00.000Z", seconds: 9.4 }];
  const vp = pulse(progress, { holds });
  // A fixture whose only upgrade reason would be the hold (sessions past 20, no plan, no trial)
  const stats = { ...vp.compute(), sessions: 25, streak: 4, checkIns: 0, bestHoldSec: 9.4 };
  // Wrong (main): a 9.4 s hold, fry and bridged gaps included, was "Nuevo récord"
  assert.equal(vp.suggestUpgradeMoment(stats, { pro: false })?.id ?? null, null);
  // Control: the moments that are not about seconds held still come
  assert.equal(vp.suggestUpgradeMoment({ ...stats, sessions: 5 }, { pro: false })?.id, "sessions_3");
  // Wrong (main): a best hold under 5 s set the coach's focus to "easy holds ≥5s"
  const focus = vp.coachFocus({ ...stats, bestHoldSec: 3.2, weakestMetric: null, goalMet: true }, true);
  assert.doesNotMatch(focus, /sostenid|≥\s*5\s*s|hold/i);
  // Control: the streak focus still comes first when the streak is short
  assert.match(vp.coachFocus({ ...stats, streak: 1, bestHoldSec: 3.2 }, true), /2 días seguidos/);
});

/** The shipped dynamicSwell mode with its swells already sung. */
function swellStop(peaks) {
  const win = { VTPitchUtils: { freqToMidi: (hz) => 69 + 12 * Math.log2(hz / 440) } };
  const ctx = { window: win, document: { documentElement: { lang: "en" } }, Math, console };
  runInNewContext(read("js/exercise-viz.js"), ctx);
  runInNewContext(read("js/practice-modes.js"), ctx);
  const m = win.VTPracticeModes.get("dynamicSwell");
  m.state = {
    swells: peaks.length,
    done: peaks.map((c, i) => ({ t0: i * 8, t1: i * 8 + 7, dur: 7, rise: 9, peakCents: c, counted: true }))
  };
  return m.onStop().patches;
}

test("pitch stability under a swell needs 3 measured peaks, not 1 or 2", () => {
  // Wrong (main): one peak 4 cents off was rated 5/5 stable
  assert.equal("pitchStable" in swellStop([4]), false, "one peak rated pitch stability");
  assert.equal("pitchStable" in swellStop([4, -6]), false, "two peaks rated pitch stability");
  // Control: three peaks are rated, from their median distance (4, 6, 30 -> 6 cents: 5/5)
  assert.equal(swellStop([4, -6, 30]).pitchStable, 5);
  // ...and the count of swells is written whatever the peaks
  assert.equal(swellStop([4]).swells, 1);
});

/** The shipped js/storage.js over a localStorage that is a Map. */
function storage() {
  const data = new Map();
  const window = {
    localStorage: { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) },
    addEventListener() {},
    dispatchEvent() {},
    document: { documentElement: { dataset: {} } }
  };
  const ctx = { window, localStorage: window.localStorage, crypto: { randomUUID: () => `id${++seq}` }, console, Math, Number, String, Object, Array, JSON, Date };
  ctx.self = window;
  runInNewContext(read("js/storage.js"), ctx);
  return window.VTStorage;
}

test("a saved take keeps where its numbers came from, and an unscored re-rate takes back the last score", () => {
  const S = storage();
  const first = S.saveExerciseResult("v4-articulation-pen", {
    metrics: { clarityPen: "3", clarityAfter: "4" },
    score: 7,
    feel: "ok",
    // As a synced or hand-edited store could hold them: an own "__proto__" key and a kind no one writes
    sources: JSON.parse('{"clarityPen":"self","clarityAfter":"measured","feel":"tap","__proto__":"self","junk":"guess"}')
  });
  // Wrong (main): the take kept no feel and no sources, so a tap's copy read as a rating
  assert.equal(first.feel, "ok");
  assert.deepEqual(JSON.parse(JSON.stringify(first.sources)), { clarityPen: "self", clarityAfter: "measured", feel: "tap" });
  assert.equal(S.getProgress()["v4-articulation-pen"].lastScore, 7);
  // The same take rated again with its numbers cleared: "not rated", and 7 is no longer its last score
  const again = S.saveExerciseResult("v4-articulation-pen", { replaceId: first.id, metrics: { clarityPen: "", clarityAfter: "" }, score: null, rated: true });
  assert.equal(again.id, first.id);
  assert.equal(again.score, null);
  assert.equal(again.rated, true);
  assert.equal(again.feel, undefined);
  const row = S.getProgress()["v4-articulation-pen"];
  assert.equal(row.completedCount, 1);
  // Wrong: lastScore stays 7 and the next take's arrow compares with a score that is gone
  assert.equal(row.lastScore, null);
  // Control: an older scored take is the last score left
  const S2 = storage();
  S2.saveExerciseResult("v4-articulation-pen", { metrics: { clarityPen: "2" }, score: 5 });
  const t2 = S2.saveExerciseResult("v4-articulation-pen", { metrics: { clarityPen: "3" }, score: 6 });
  S2.saveExerciseResult("v4-articulation-pen", { replaceId: t2.id, metrics: { clarityPen: "" }, score: null, rated: true });
  assert.equal(S2.getProgress()["v4-articulation-pen"].lastScore, 5);
  // An automatic credit is not a rated take
  assert.equal(S2.saveExerciseResult("v4-articulation-pen", { auto: true, score: null, rated: true }).rated, undefined);
});
