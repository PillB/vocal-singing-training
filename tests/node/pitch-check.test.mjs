/**
 * The pitch check's measurement and outcome (js/pitch-check.js), in Node.
 *
 * Singers are synthetic voices rendered sample by sample
 * (tests/helpers/pitch-sim.js) and read by the app's own detector
 * (tests/helpers/pitch-check-sim.js): what a test asserts was measured from
 * audio, never copied from the number the singer was told to sing.
 *
 * Correct: a note sung 5, 20, 45, 60 or 100 cents off is stored within
 * 3 cents of that; the measurement never looks at the target (the same
 * samples give the same sung pitch whatever the target); silence and a
 * too-short note are "no medido", never a score; a check with under 60 % of
 * notes measured has no outcome; a change between checks counts only past
 * the MDC95 and the learner's own noise.
 * Wrong, each red here: a gate that hears only notes near the target (the
 * s9/scale defect: 45-100 c stored as nothing), the target as a prior for
 * the octave or the median, silence scored as a miss or a hit, an arrow on
 * a change smaller than the noise, an MDC below the synthetic retest's.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = new URL("../../", import.meta.url).pathname;
const PC = require("../../js/pitch-check.js");
const { makeSinger, detector } = require("../helpers/pitch-check-sim.js");
const { icc21, mdc } = await import("../../qa/eval/pitch-check-retest.mjs");

const eng = detector(ROOT);
const man = makeSinger({ voice: "male", eng });
const woman = makeSinger({ voice: "female", eng });

const OFFSETS = [5, 20, 45, 60, 100, -100, -45];

test("a single note sung 5 to 100 cents off is stored within 3 cents of what was sung, by a man and a woman, with vibrato", () => {
  const bad = [];
  for (const [who, singer, target] of [["man", man, 50], ["woman", woman, 64]]) {
    for (const off of OFFSETS) {
      for (const seed of [1, 2, 3]) {
        const samples = singer.answer([target], [off], { vibCents: 25, seed });
        const note = PC.scoreTrial({ kind: "voice", targets: [target] }, samples).notes[0];
        if (note.status !== "ok" || Math.abs(note.cents - off) > 3) bad.push(`${who} ${off} c seed ${seed}: stored ${note.cents} (${note.status})`);
        else {
          assert.equal(note.abs, Math.abs(note.cents));
          assert.equal(note.raw, note.cents, "same octave: raw and folded agree");
          assert.equal(note.octave, 0);
        }
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("the measurement never sees the target: the same samples give the same sung pitch against any target", () => {
  for (const off of [60, 100, -100]) {
    const samples = man.answer([50], [off], { vibCents: 30, seed: 7 });
    const a = PC.scoreTrial({ kind: "piano", targets: [50] }, samples).notes[0];
    const b = PC.scoreTrial({ kind: "piano", targets: [51] }, samples).notes[0];
    const c = PC.scoreTrial({ kind: "piano", targets: [44] }, samples).notes[0];
    assert.equal(a.status, "ok", `${off} c is measured, not left out`);
    assert.equal(a.sung, b.sung, `${off} c: the sung pitch moved with the target (a prior)`);
    assert.equal(a.sung, c.sung);
    assert.ok(Math.abs(a.cents - b.cents - 100) < 0.11, `the error moves by exactly the target's step (${a.cents} vs ${b.cents})`);
    assert.ok(Math.abs(c.cents - a.cents - 600) < 0.11 || Math.abs(c.cents - a.cents + 600) < 0.11, "six semitones away: the fold is the only use of the target");
  }
  assert.equal(PC.measureNote.length, 1, "measureNote takes the samples only");
});

test("a man answering a woman's note an octave down matched it: folded cents with the octave kept beside them", () => {
  const samples = man.answer([52 - 12], [30], { seed: 2 });
  const note = PC.scoreTrial({ kind: "voice", targets: [52] }, samples).notes[0];
  assert.equal(note.status, "ok");
  assert.equal(note.octave, -1);
  assert.ok(Math.abs(note.cents - 30) <= 3, `folded ${note.cents}`);
  assert.ok(Math.abs(note.raw - (30 - 1200)) <= 3, `raw ${note.raw}`);
});

test("four-note patterns: each note within 4 cents when sung apart, within 5 legato (a 0.55 s note holds 1.5 vibrato cycles); three notes for four leave the fourth missing", () => {
  const offs = [30, -45, 60, -20];
  for (const p of PC.PATTERNS) {
    const targets = p.map((d) => 50 + d);
    const apart = PC.scoreTrial({ kind: "pattern", targets }, man.answer(targets, offs, { seed: 4 }));
    apart.notes.forEach((n, i) => assert.ok(n.status === "ok" && Math.abs(n.cents - offs[i]) <= 4, `${p} apart, note ${i}: ${n.cents}`));
    const legato = PC.scoreTrial({ kind: "pattern", targets }, man.answer(targets, offs, { seed: 4, gapSec: 0 }));
    legato.notes.forEach((n, i) => assert.ok(n.status === "ok" && Math.abs(n.cents - offs[i]) <= 5, `${p} legato, note ${i}: ${n.cents}`));
  }
  const targets = [50, 52, 54, 57];
  const three = PC.scoreTrial({ kind: "pattern", targets }, man.answer(targets, [0, 0, 0, 0], { skip: [3], seed: 6 }));
  assert.deepEqual(three.notes.map((n) => n.status), ["ok", "ok", "ok", "none"]);
  assert.equal(three.notes[3].reason, "missing");
  three.notes.slice(0, 3).forEach((n) => assert.ok(Math.abs(n.cents) <= 3, `kept on its own target: ${n.cents}`));
});

test("a learner who sings all four notes on one pitch is measured on all four, not left out", () => {
  const targets = [50, 52, 54, 57];
  const flat = PC.scoreTrial({ kind: "pattern", targets }, man.answer(targets, [0, -200, -400, -700], { gapSec: 0, seed: 5 }));
  assert.deepEqual(flat.notes.map((n) => n.status), ["ok", "ok", "ok", "ok"]);
  flat.notes.forEach((n) => assert.ok(Math.abs(n.sung - 50) < 0.05, `sung ${n.sung}`));
  assert.deepEqual(flat.notes.map((n) => Math.round(n.raw / 100)), [0, -2, -4, -7]);
  // Seven semitones under the target is five over its octave below: the fold, with the octave kept
  assert.deepEqual(flat.notes.map((n) => Math.round(n.cents / 100)), [0, -2, -4, 5]);
  assert.equal(flat.notes[3].octave, -1);
});

test("a note held half on one pitch and half on another 4 semitones away is stored at one of them, never at a number nobody sang", () => {
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const held = (m, n) => Array.from({ length: n }, () => ({ hz: hz(m), dt: 16.7 }));
  // 48 frames on each: the central half is 24 and 24, its two middle readings a pitch apart
  const split = PC.scoreTrial({ kind: "voice", targets: [60] }, held(60, 48).concat(held(64, 48))).notes[0];
  assert.equal(split.status, "ok");
  assert.ok(Number.isFinite(split.raw), `raw ${split.raw}`);
  assert.ok([0, 400].some((c) => Math.abs(split.raw - c) < 1), `stored ${split.raw} c, between the two pitches sung (0 and 400 c) or far off`);
  // Control: a clear majority is the note, as before
  const most = PC.measureNote(held(60, 30).concat(held(64, 66)));
  assert.ok(Math.abs(most.sung - 64) < 0.01, `majority: ${most.sung}`);
});

test("silence and a note under 250 ms are 'no medido': no number, never a miss or a hit", () => {
  const quiet = Array.from({ length: 200 }, () => ({ hz: null, dt: 16.7 }));
  const none = PC.scoreTrial({ kind: "voice", targets: [50] }, quiet).notes[0];
  assert.equal(none.status, "none");
  assert.equal(none.reason, "silence");
  for (const k of ["sung", "raw", "cents", "abs", "octave"]) assert.equal(none[k], null);
  const blip = quiet.slice(0, 50).concat(Array.from({ length: 12 }, () => ({ hz: 146.8, dt: 16.7 })), quiet.slice(0, 50));
  const short = PC.measureNote(blip);
  assert.equal(short.status, "none");
  assert.equal(short.reason, "short");
  const enough = PC.measureNote(blip.concat(Array.from({ length: 6 }, () => ({ hz: 146.8, dt: 16.7 }))));
  assert.equal(enough.status, "ok", "18 frames (300 ms) is measured");
});

test("the outcome: mean absolute error and share within 50 c over measured notes; the practice pattern and unmeasured notes left out", () => {
  const note = (c) => PC.scoreNote({ status: "ok", sung: 60 + c / 100, spread: 4, voicedMs: 800 }, 60);
  const gone = PC.scoreNote({ status: "none", reason: "silence", voicedMs: 0 }, 60);
  const trials = [
    { kind: "voice", notes: [note(10)] },
    { kind: "voice", notes: [note(-30)] },
    { kind: "piano", notes: [note(80)] },
    { kind: "piano", notes: [gone] },
    { kind: "pattern", practice: true, notes: [note(500), note(500), note(500), note(500)] },
    { kind: "pattern", notes: [note(0), note(-60), gone, note(20)] }
  ];
  const s = PC.summarize(trials);
  assert.equal(s.total, 8);
  assert.equal(s.measured, 6);
  assert.equal(s.valid, true);
  assert.equal(s.meanAbs, Math.round(((10 + 30 + 80 + 0 + 60 + 20) / 6) * 10) / 10);
  assert.equal(s.pctWithin, Math.round((100 * 4) / 6));
  assert.equal(s.meanSigned, Math.round(((10 - 30 + 80 + 0 - 60 + 20) / 6) * 10) / 10);
  assert.equal(s.blocks.piano.measured, 1);
  assert.equal(s.blocks.pattern.total, 4, "the practice pattern is not in the pattern block");
  // Under 60 % measured: no outcome at all
  const sparse = PC.summarize([{ kind: "voice", notes: [note(10), gone, gone] }, { kind: "piano", notes: [note(20), gone] }]);
  assert.equal(sparse.valid, false);
  assert.equal(sparse.meanAbs, null);
  assert.equal(sparse.pctWithin, null);
});

test("a change counts only past the MDC95 and the learner's own noise; anything smaller is 'same'", () => {
  const rec = (meanAbs, sdAbs, measured = 34, tonic = 48) => ({ key: { tonic }, summary: { valid: true, meanAbs, sdAbs, measured } });
  const mdcBar = PC.MDC95_CENTS;
  assert.equal(PC.compare(rec(60, 10), rec(60 - mdcBar + 1, 10)).change, "same", "a drop under the MDC");
  assert.equal(PC.compare(rec(60, 10), rec(60 - mdcBar - 1, 10)).change, "better");
  assert.equal(PC.compare(rec(40, 10), rec(40 + mdcBar + 1, 10)).change, "worse");
  // A scattered singer's own noise raises the bar above the MDC
  const noisy = PC.compare(rec(120, 80), rec(95, 80));
  assert.ok(noisy.bar > mdcBar, `bar ${noisy.bar}`);
  assert.equal(noisy.change, "same", "25 c down with ±80 c scatter is within the noise");
  assert.equal(PC.compare(rec(60, 10), { summary: { valid: false } }), null);
  assert.equal(PC.compare(null, rec(60, 10)), null);
  assert.equal(PC.compare(rec(60, 10, 34, 48), rec(30, 10, 34, 50)).keyChanged, true);
});

test("the MDC95 the app uses is no smaller than the synthetic retest's, and the report is this protocol's", () => {
  const report = JSON.parse(readFileSync(new URL("../../qa/eval/pitch-check-retest.json", import.meta.url), "utf8"));
  assert.equal(report.protocol, PC.PROTOCOL);
  assert.ok(report.pooled.n >= 30, "at least 30 singers");
  assert.ok(Number.isFinite(report.pooled.mdc95) && report.pooled.mdc95 > 0);
  assert.ok(PC.MDC95_CENTS >= report.pooled.mdc95, `MDC95_CENTS ${PC.MDC95_CENTS} < the retest's ${report.pooled.mdc95}`);
  // The scatter tiers order as they should: a poorer singer is noisier to measure
  assert.ok(report.tiers.accurate.mdc95 < report.tiers.moderate.mdc95 && report.tiers.moderate.mdc95 < report.tiers.poor.mdc95);
});

test("the retest's statistics: ICC(2,1) reproduces Shrout & Fleiss (1979), and MDC95 is 1.96·√2·SEM", () => {
  // Shrout & Fleiss 1979, Table 2: six targets, four judges; ICC(2,1) = .29
  const sf = [
    [9, 2, 5, 8],
    [6, 1, 3, 2],
    [8, 4, 6, 8],
    [7, 1, 2, 6],
    [10, 5, 6, 9],
    [6, 2, 4, 7]
  ];
  assert.ok(Math.abs(icc21(sf) - 0.29) < 0.01, `ICC(2,1) ${icc21(sf)}`);
  const m = mdc([[10, 12], [20, 18], [30, 33], [40, 37]]);
  const d = [2, -2, 3, -3];
  const sdd = Math.sqrt(d.reduce((a, x) => a + x * x, 0) / 3);
  assert.ok(Math.abs(m.mdc95 - 1.96 * sdd) < 1e-9);
});

test("the key: degree 3 on the comfortable pitch, kept from the first check when the voice is the same, clamped to the detector's range", () => {
  assert.deepEqual(PC.chooseKey(50.2, null, 0), { tonic: 46, comfort: 50.2, from: "comfort" });
  assert.equal(PC.chooseKey(52, { tonic: 46, comfort: 50 }, 0).tonic, 46, "2 semitones from the first check: same key");
  assert.equal(PC.chooseKey(55, { tonic: 46, comfort: 50 }, 0).tonic, 51, "5 semitones: a new key");
  assert.equal(PC.chooseKey(null, null, 1).tonic, 60, "nothing heard: C3 moved up the app's octave");
  assert.equal(PC.chooseKey(null, { tonic: 46, comfort: 50 }, 0).tonic, 46);
  assert.equal(PC.chooseKey(20, null, 0).tonic, 36);
  assert.equal(PC.chooseKey(99, null, 0).tonic, 72);
});

test("the plan is the SSAP's: five voice notes, five piano notes, a practice pattern, six four-note patterns within a fifth", () => {
  const plan = PC.planTrials(48);
  assert.deepEqual(plan.map((t) => t.kind).join(","), "voice,voice,voice,voice,voice,piano,piano,piano,piano,piano,pattern,pattern,pattern,pattern,pattern,pattern,pattern");
  assert.deepEqual([...new Set(plan.slice(0, 5).map((t) => t.targets[0]))].sort(), [48, 50, 52, 53, 55]);
  assert.deepEqual([...new Set(plan.slice(5, 10).map((t) => t.targets[0]))].sort(), [48, 50, 52, 53, 55]);
  assert.notDeepEqual(plan.slice(0, 5).map((t) => t.targets[0]), plan.slice(5, 10).map((t) => t.targets[0]), "a different order on the piano");
  assert.equal(plan[10].practice, true);
  plan.slice(10).forEach((t) => {
    assert.equal(t.targets.length, 4);
    assert.ok(Math.max(...t.targets) - Math.min(...t.targets) <= 7);
  });
  const scoredNotes = plan.filter((t) => !t.practice).reduce((n, t) => n + t.targets.length, 0);
  assert.equal(scoredNotes, 34);
});

test("records: malformed ones dropped, newest first, at most KEEP; the outcome names the baseline and the latest valid check", () => {
  const note = (c) => PC.scoreNote({ status: "ok", sung: 60 + c / 100, spread: 4, voicedMs: 800 }, 60);
  const mk = (day, c) => PC.makeRecord({ trials: [{ kind: "voice", notes: [note(c), note(-c)] }], key: { tonic: 56, comfort: 60 }, startedAt: 0, endedAt: 1000, now: new Date(`2026-12-${day}T12:00:00Z`) });
  const a = mk("01", 80);
  const b = mk("10", 60);
  const c = mk("20", 30);
  const bad = [null, { id: 3 }, { id: "x", at: "yesterday", trials: [] }, { id: "y", at: "2026-12-05T00:00:00Z" }];
  const list = PC.tidy([b, ...bad, a, c, c]);
  assert.deepEqual(list.map((r) => r.summary.meanAbs), [30, 60, 80]);
  const o = PC.outcome(list);
  assert.equal(o.baseline.id, a.id);
  assert.equal(o.latest.id, c.id);
  assert.equal(o.previous.id, b.id);
  assert.equal(o.change.change, "better");
  assert.equal(a.feedback, false);
  assert.equal(a.protocol, PC.PROTOCOL);
  const many = Array.from({ length: PC.KEEP + 5 }, (_, i) => mk(String(i + 1).padStart(2, "0"), 20));
  const kept = PC.tidy(many);
  assert.equal(kept.length, PC.KEEP);
  // The newest, and the first check with an outcome: the baseline is never trimmed away
  assert.equal(kept[0].id, many[many.length - 1].id);
  assert.equal(kept[kept.length - 1].id, many[0].id, "the baseline stays when the list is trimmed");
  assert.equal(PC.outcome(kept).baseline.id, many[0].id);
  // Control: with no valid check to keep, the oldest go
  const invalid = many.map((r) => Object.assign({}, r, { summary: Object.assign({}, r.summary, { valid: false }) }));
  assert.equal(PC.tidy(invalid).slice(-1)[0].id, many[5].id);
});

test("a stored check keeps every note's raw and absolute cents in about 2 KB, and reads back to the same outcome", () => {
  // A full check: 17 trials, 38 notes, some off by an octave, some not measured, one timed out
  const plan = PC.planTrials(48);
  const offs = [7, -23.4, 61, 100, -100, 1188, -45, 0, 12, 33];
  let k = 0;
  const trials = plan.map((t) =>
    Object.assign({}, t, {
      notes: t.targets.map((m) => {
        k += 1;
        if (k % 9 === 0) return PC.scoreNote({ status: "none", reason: "short", voicedMs: 120 }, m, { timedOut: k === 18 });
        const off = offs[k % offs.length];
        return PC.scoreNote({ status: "ok", sung: m + off / 100, spread: 9.5, voicedMs: 900 + k }, m, { seg: k > 30 ? "time" : "steps" });
      })
    })
  );
  const rec = PC.makeRecord({ trials, key: { tonic: 48, comfort: 52, from: "comfort" }, startedAt: 0, endedAt: 180000, now: new Date("2026-12-07T12:00:00Z") });
  const bytes = Buffer.byteLength(JSON.stringify(rec));
  assert.ok(bytes < 2600, `a check is ${bytes} bytes: twelve must fit a page's closing write (60 KB) beside the rest`);
  const back = PC.trialsOf(rec);
  const flat = (ts) => ts.flatMap((t) => t.notes);
  flat(trials).forEach((n, i) => {
    const b = flat(back)[i];
    for (const f of ["target", "status", "raw", "cents", "abs", "octave", "timedOut", "voicedMs"]) assert.deepEqual(b[f], n[f], `note ${i} ${f}`);
    if (n.status !== "ok") assert.equal(b.reason, n.reason);
    else assert.equal(b.spread, n.spread);
  });
  assert.ok(flat(back).some((n) => n.octave === 1 && n.cents === -12 && n.raw === 1188), "an octave above is kept with its raw cents");
  assert.deepEqual(PC.summarize(back), rec.summary, "the stored notes give the stored outcome");
  assert.deepEqual(back.map((t) => !!t.practice), plan.map((t) => !!t.practice));
});

test("a practice take's notes round-trip: raw cents, the octave, time-out and overlap flags", () => {
  const n = (raw, extra) => PC.scoreNote({ status: "ok", sung: 50 + raw / 100, spread: 5, voicedMs: 900 }, 50, extra);
  const notes = [n(62), n(-100, { timedOut: true }), n(-1195, { overlapMs: 300 }), PC.scoreNote({ status: "none", reason: "silence", voicedMs: 0 }, 50, { timedOut: true })];
  const back = PC.unpackNotes(PC.packNotes(notes));
  assert.deepEqual(back.map((b) => [b.raw, b.cents, b.octave, b.timedOut, b.overlap, b.status]), [
    [62, 62, 0, false, false, "ok"],
    [-100, -100, 0, true, false, "ok"],
    [-1195, 5, -1, false, true, "ok"],
    [null, null, null, true, false, "none"]
  ]);
  assert.equal(PC.packNotes(Array.from({ length: 80 }, () => notes[0])).length, 64);
});

test("what the app may say about progress comes from the checks alone: first, wait, repeat, or a result with an arrow only past the bar", () => {
  const note = (c) => PC.scoreNote({ status: "ok", sung: 60 + c / 100, spread: 4, voicedMs: 800 }, 60);
  // Ten notes with a small spread: the learner's own noise is under the MDC, so the MDC is the bar
  const mk = (iso, c) => PC.makeRecord({ trials: [{ kind: "voice", notes: [c - 2, c + 2, c - 1, c + 1, c, c - 2, c + 2, c - 1, c + 1, c].map(note) }], key: { tonic: 56, comfort: 60 }, startedAt: 0, endedAt: 1000, now: new Date(iso) });
  const day = (iso, n) => new Date(Date.parse(iso) + n * 86400000);
  assert.equal(PC.advice([], new Date()).kind, "first");
  const a = mk("2026-12-01T12:00:00Z", 60);
  let adv = PC.advice([a], day("2026-12-01T12:00:00Z", 5));
  assert.deepEqual([adv.kind, adv.days, adv.dueIn, adv.arrow], ["wait", 5, 9, null]);
  adv = PC.advice([a], day("2026-12-01T12:00:00Z", 14));
  assert.equal(adv.kind, "repeat", "two weeks on, the check is due again");
  // 60 → 40: 20 c less error, past the 18 c bar
  const b = mk("2026-12-16T12:00:00Z", 40);
  adv = PC.advice([a, b], day("2026-12-16T12:00:00Z", 1));
  assert.deepEqual([adv.kind, adv.arrow, adv.outcome.change.change], ["result", "↑", "better"]);
  // 60 → 45: 15 c less, inside the bar: a result, but no arrow
  const c = mk("2026-12-16T12:00:00Z", 45);
  adv = PC.advice([a, c], day("2026-12-16T12:00:00Z", 1));
  assert.deepEqual([adv.kind, adv.arrow, adv.outcome.change.change], ["result", null, "same"]);
  // 40 → 62: worse past the bar
  const d = mk("2026-12-30T12:00:00Z", 62);
  adv = PC.advice([a, b, d], day("2026-12-30T12:00:00Z", 2));
  assert.deepEqual([adv.arrow, adv.outcome.change.change], ["↓", "worse"]);
  // An invalid check (no outcome) is never the latest: the valid ones before it speak
  const invalid = Object.assign({}, mk("2027-01-05T12:00:00Z", 10), { summary: Object.assign({}, mk("2027-01-05T12:00:00Z", 10).summary, { valid: false }) });
  adv = PC.advice([a, b, d, invalid], day("2027-01-05T12:00:00Z", 0));
  assert.equal(adv.outcome.latest.id, d.id);
});
