/**
 * The Pro tip's pitch line (js/value-pulse.js checkFocus) and the score
 * card's line (js/pitch-check-ui.js scoreLine) speak only from the unaided
 * pitch check (VTPitchCheck.advice).
 *
 * Correct: after 3 pitch takes and no check, the tip asks for the first
 * check; two weeks after the last one, to repeat it; with two checks, it
 * names the change and an arrow-worthy word only past the bar ("mejora"),
 * "sin cambio medible" inside it. A learner who never sang a pitch exercise
 * gets the tips before.
 * Wrong (red): a tip that claims better tuning from a change inside the bar,
 * a tip from take scores, a tip that asks a speaking-only learner for a
 * singing check.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ROOT = new URL("../../", import.meta.url).pathname;

function page({ checks = [], progress = {} } = {}) {
  const window = {
    VT_EXERCISES: {
      singing: [
        { id: "s9-pitch-match", practice: { mode: "pitchMatch" } },
        { id: "s10-five-note", practice: { mode: "scaleSteps" } },
        { id: "s4-lip-trills", practice: { mode: "sovtFlow" } }
      ],
      speaking: [{ id: "v1-diction", practice: { mode: "recordOnly" } }]
    },
    VTStorage: { getProgress: () => progress, getPitchChecks: () => checks, setPitchChecks: () => {} }
  };
  const ctx = vm.createContext({ window, console, Date, Math, JSON, Number, String, Object, Array, Set, Map, crypto: globalThis.crypto });
  ctx.globalThis = ctx;
  for (const f of ["js/pitch-check.js", "js/value-pulse.js"]) vm.runInContext(readFileSync(ROOT + f, "utf8"), ctx, { filename: f });
  return window;
}

const takes = (n) => ({ history: Array.from({ length: n }, (_, i) => ({ id: String(i), at: "2026-12-01T10:00:00Z", score: 7 })) });
const STATS = { sessions: 12, streak: 4, bestHoldSec: 0, weakestSelf: { metric: "accuracy", avg: 2.1, takes: 9, days: 4, by: ["self"] }, goalMet: true };

function check(PC, iso, c) {
  const note = (x) => PC.scoreNote({ status: "ok", sung: 60 + x / 100, spread: 4, voicedMs: 800 }, 60);
  const notes = [c - 2, c + 2, c - 1, c + 1, c, c - 2, c + 2, c - 1, c + 1, c].map(note);
  return PC.makeRecord({ trials: [{ kind: "voice", notes }], key: { tonic: 56, comfort: 60 }, startedAt: 0, endedAt: 1000, now: new Date(iso) });
}

test("no pitch takes: the tips before (the weakest metric), never a singing check", () => {
  const w = page({ progress: { "v1-diction": takes(9), "s4-lip-trills": takes(5) } });
  const tip = w.VTValuePulse.coachFocus(STATS, true);
  assert.match(tip, /métrica más baja/, `control: the old chain still speaks (${tip})`);
  assert.doesNotMatch(tip, /Chequeo/);
});

test("three pitch takes and no check: the tip asks for the first check, in both languages", () => {
  const w = page({ progress: { "s9-pitch-match": takes(2), "s10-five-note": takes(1) } });
  assert.match(w.VTValuePulse.coachFocus(STATS, true), /^Foco: haz el Chequeo de afinación/);
  assert.match(w.VTValuePulse.coachFocus(STATS, false), /^Focus: take the pitch check/);
  // Two pitch takes are not enough to ask yet
  const two = page({ progress: { "s9-pitch-match": takes(2) } });
  assert.doesNotMatch(two.VTValuePulse.coachFocus(STATS, true), /Chequeo/);
});

test("the change is told only past the bar: better, worse, or no measurable change", () => {
  const now = Date.now();
  const iso = (daysAgo) => new Date(now - daysAgo * 86400000).toISOString();
  const progress = { "s9-pitch-match": takes(5) };
  const base = page({ progress });
  const PC = base.VTPitchCheck;
  const tipFor = (checks) => page({ checks, progress }).VTValuePulse.coachFocus(STATS, true);
  const better = tipFor([check(PC, iso(20), 60), check(PC, iso(3), 38)]);
  assert.match(better, /60¢ → 38¢ de error medio, una mejora mayor que el margen de medida \(18¢\)/);
  const same = tipFor([check(PC, iso(20), 60), check(PC, iso(3), 48)]);
  assert.match(same, /sin cambio medible \(60¢ → 48¢, margen 18¢\)/, "12 c less, inside the 18 c bar, is not called better");
  assert.doesNotMatch(same, /mejora/);
  const worse = tipFor([check(PC, iso(20), 30), check(PC, iso(3), 55)]);
  assert.match(worse, /más que el margen de medida \(18¢\)\. Un mal día también cuenta/);
  // One check, 3 days old: nothing to compare and nothing due, so the chain goes on
  const wait = tipFor([check(PC, iso(3), 40)]);
  assert.doesNotMatch(wait, /Chequeo|Afinación sin ayudas/);
  // The last check 20 days old: repeat it
  const due = tipFor([check(PC, iso(20), 40)]);
  assert.match(due, /^Foco: repite el Chequeo de afinación; el último fue hace 20 días \(40¢ de error medio\)\./);
});
