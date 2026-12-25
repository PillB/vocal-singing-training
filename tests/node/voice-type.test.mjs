/**
 * The voice-type finder's measurement and estimate (js/voice-type.js;
 * docs/66-VOICE-TYPE-FINDER.md §6 lists each rule with its evidence).
 *
 * Every rule is pinned by a pair: the right behaviour, and a planted wrong
 * one it must tell apart (AGENTS.md). Expected notes are written by hand or
 * come from the synthetic singer's own contour
 * (tests/helpers/voice-type-voices.cjs), never from the module's formulas.
 * `node qa/mutate.mjs voicetype` plants each defect in the module itself.
 *
 * The last block runs two singers through the real pitch detector
 * (js/practice-engine.js on tests/helpers/pitch-sim.js audio): the classifier
 * tests above use exact frames, this one proves the detector's frames lead to
 * the same answer.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const V = require("../helpers/voice-type-voices.cjs");
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

function load(source = read("js/voice-type.js")) {
  const win = {};
  win.window = win;
  runInNewContext(source, win);
  return win.VTVoiceType;
}
const T = load();
/** Objects made in the module's realm, compared by value. */
const plain = (x) => JSON.parse(JSON.stringify(x));
const ADULT = { age: "25+", training: "none" };
const DAY = 24 * 3600 * 1000;

/** The finder's answer for a synthetic singer's five steps. */
function answer(singer, answers = ADULT, mod = T) {
  return mod.classify(answers, mod.measure(V.protocol(singer)), null, 10 * DAY);
}
const indexOf = (id) => T.ORDER.indexOf(id);
const adjacent = (names) => names.every((n, i) => i === 0 || Math.abs(indexOf(n) - indexOf(names[0])) <= 2) &&
  Math.max(...names.map(indexOf)) - Math.min(...names.map(indexOf)) === names.length - 1;

/* —— Measurement —— */

test("held notes: a one-second steady note counts, a slide past it does not", () => {
  const held = T.heldExtreme(V.frames({ segs: [[0.2, 1.4, 55, 45], [1.4, 2.6, 45, 45]] }), "low");
  assert.ok(Math.abs(held - 45) < 0.3, `held low read ${held}, sung 45`);
  // Wrong: a slide that never stops has no held note, however low it goes.
  const slide = T.heldExtreme(V.frames({ segs: [[0.2, 2.6, 55, 40]] }), "low");
  assert.equal(slide, null, "a slide down to 40 without a hold must not give a lowest note");
  // Wrong: 0.6 s at the bottom is a passing note.
  const brief = T.heldExtreme(V.frames({ segs: [[0.2, 1.4, 55, 45], [1.4, 2.0, 45, 45]] }), "low");
  assert.equal(brief, null, "0.6 s at 45 is not a held note");
});

test("held notes: a busy page that draws no frame for a moment is not a breath", () => {
  // Hand-made: A2 (45) held from 1.4 s to 2.9 s at 20 frames a second, the jank seen in a loaded browser (gaps of
  // 150–270 ms, never 400) falling across the middle of the hold.
  const hold = V.frames({ segs: [[0.2, 1.4, 55, 45], [1.4, 2.9, 45, 45]] }, { fps: 20 });
  const gap = (from, to, fill) => hold.flatMap((f) => (f.t > from && f.t < to ? (fill ? [{ t: f.t, hz: null, conf: 0.1 }] : []) : [f]));
  const dropped = gap(2.0, 2.27);
  assert.ok(dropped.length < hold.length && dropped.some((f) => f.t > 2.27), "control: frames are missing mid-hold, and come back");
  const held = T.heldExtreme(dropped, "low");
  assert.ok(held != null && Math.abs(held - 45) < 0.3, `a hold with no frames for 0.27 s still reads 45 (read ${held})`);
  assert.ok(T.voicedSeconds(T.voicedTrack(dropped)) > 2.4, "the voice was not heard to stop, so its seconds count");
  // Wrong: the same 0.27 s heard as silence (frames that carry no pitch) is a breath, and splits the hold in two short ones.
  assert.equal(T.heldExtreme(gap(2.0, 2.27, true), "low"), null, "a breath mid-hold leaves two notes of 0.6 s");
  // Wrong: half a second with no frame counted as voice. It ends the phrase, and its time is not counted.
  const stalled = T.voicedSeconds(T.voicedTrack(gap(1.9, 2.4)));
  assert.ok(stalled < T.voicedSeconds(T.voicedTrack(hold)) - 0.45, `nothing drawn for 0.5 s is not counted as voice (${stalled} s)`);
});

/*
 * A phone that stalls in the middle of a held note (docs/issues/nightly-flakes-2026-12.md §30): the page draws no
 * frame for longer than the 0.4 s a phrase carries on through, though nothing was heard to stop. The note goes on
 * across a stall of up to a second when it is the same note on both sides, and only the time heard counts towards
 * the second it needs. Frames at 20 a second, so every time below is a multiple of 0.05 s; the cuts fall between
 * frames. Expected values are worked out by hand from those times, never from the module.
 */
const at20 = (segs) => V.frames({ segs }, { fps: 20 });
/** The frames with none between `from` and `to` (a stall), or with frames heard as silence there (a breath). */
const cut = (frames, from, to, breath) => frames.flatMap((f) => (f.t > from && f.t < to ? (breath ? [{ t: f.t, hz: null, conf: 0.1 }] : []) : [f]));
/** The frames' longest gap with no frame at all, in seconds: the fixture's own check that the stall is there. */
const longestGap = (frames) => Math.max(...frames.slice(1).map((f, i) => f.t - frames[i].t));

test("held notes: a stall of up to a second inside a held note does not split it, and its time is not counted", () => {
  // A2 (45) from 0.5 s, frames to 2.45 s, with no frame from 1.2 to 1.8 s: 0.7 s heard before, 0.65 s after.
  const frames = cut(at20([[0.5, 2.5, 45, 45]]), 1.225, 1.775);
  assert.ok(Math.abs(longestGap(frames) - 0.6) < 0.01, `control: a 0.6 s stall (${longestGap(frames)})`);
  const notes = T.heldNotes(T.voicedTrack(frames));
  assert.equal(notes.length, 1, `one held note across the stall (${JSON.stringify(notes)})`);
  assert.ok(Math.abs(notes[0].m - 45) < 0.3, `it reads 45 (${notes[0].m})`);
  // 1.95 s spanned, 0.6 of it not heard: 1.35 s. Wrong: the span (1.95), or the longer piece alone (0.7).
  assert.ok(Math.abs(notes[0].sec - 1.35) < 0.01, `1.35 s heard (${notes[0].sec})`);
  assert.ok(Math.abs(notes[0].t1 - notes[0].t0 - 1.95) < 0.01, `1.95 s spanned (${notes[0].t1 - notes[0].t0})`);
  assert.equal(T.heldExtreme(frames, "low"), notes[0].m, "the step's lowest note is that note");
});

test("held notes: a stall's time never makes up the second", () => {
  // A2 from 0.5 s, frames to 1.85 s, none from 0.9 to 1.5 s: 0.4 s heard before, 0.35 s after, 0.75 s in all.
  // Wrong: the 1.35 s spanned counted as held.
  const frames = cut(at20([[0.5, 1.9, 45, 45]]), 0.925, 1.475);
  assert.ok(Math.abs(longestGap(frames) - 0.6) < 0.01, "control: a 0.6 s stall");
  assert.equal(T.heldExtreme(frames, "low"), null, "0.75 s heard is not a held note");
});

test("held notes: a stall longer than a second ends the note; one just under it does not", () => {
  // A2 from 0.5 s, frames to 2.95 s. None from 1.3 to 2.5 s (1.2 s): 0.8 s before and 0.45 s after, each under the
  // second. Wrong: bridged at any length, 1.25 s heard would read 45.
  const hold = at20([[0.5, 3.0, 45, 45]]);
  const long = cut(hold, 1.325, 2.475);
  assert.ok(Math.abs(longestGap(long) - 1.2) < 0.01, "control: a 1.2 s stall");
  assert.equal(T.heldExtreme(long, "low"), null, "a 1.2 s stall leaves two pieces under a second");
  // The pair: none from 1.3 to 2.25 s (0.95 s), 0.8 s before and 0.7 s after.
  const short = cut(hold, 1.325, 2.225);
  assert.ok(Math.abs(longestGap(short) - 0.95) < 0.01, "control: a 0.95 s stall");
  const held = T.heldExtreme(short, "low");
  assert.ok(held != null && Math.abs(held - 45) < 0.3, `a 0.95 s stall is bridged: 1.5 s heard reads 45 (read ${held})`);
});

test("held notes: a breath, or another note, on the far side of a gap is never bridged", () => {
  // The same 0.6 s as the first stall test, heard as silence: a breath, which ends the note (0.7 and 0.65 s).
  const breath = cut(at20([[0.5, 2.5, 45, 45]]), 1.225, 1.775, true);
  assert.equal(T.heldExtreme(breath, "low"), null, "a breath mid-note leaves two pieces under a second");
  // A stall between two notes 3 ST apart: 0.7 s on 45, 0.65 s on 48. Wrong: one "held" note made of the two.
  const twoNotes = cut(at20([[0.5, 1.25, 45, 45], [1.25, 2.5, 48, 48]]), 1.225, 1.775);
  assert.equal(T.heldNotes(T.voicedTrack(twoNotes)).length, 0, "two short notes either side of a stall are not one held note");
});

test("stalled voice: a stall between voiced frames is told apart from a breath and from no stall", () => {
  const hold = at20([[0.5, 2.5, 45, 45]]);
  assert.equal(T.stalledVoice(cut(hold, 1.225, 1.775)), true, "0.6 s with no frame mid-note is a stall");
  assert.equal(T.stalledVoice(hold), false, "a whole note met no stall");
  assert.equal(T.stalledVoice(cut(hold, 1.225, 1.775, true)), false, "a breath is no stall");
  assert.equal(T.stalledVoice(cut(hold, 1.225, 1.525)), false, "0.3 s with no frame is within a phrase, so no stall");
  // A stall in the quiet before the singer starts is no stall of the voice.
  assert.equal(T.stalledVoice(cut(hold, 0.125, 0.425)), false, "no frame in the quiet before the note");
  // Malformed frames (none, no time, a time that is not a number) are passed over, and the stall is still found.
  const junk = [null, { hz: 110, conf: 0.9 }, { t: Number.NaN, hz: 110, conf: 0.9 }];
  assert.equal(T.stalledVoice(junk), false, "frames with no time have no stall");
  assert.equal(T.stalledVoice(junk.concat(cut(hold, 1.225, 1.775))), true, "the stall is found past malformed frames");
  assert.equal(T.stalledVoice(undefined), false, "no frames at all have no stall");
});

test("fry under the lowest note does not lower it", () => {
  const p = Object.assign({}, V.SINGERS.baritone, { fryTail: true });
  const low = T.heldExtreme(V.frames(V.low(p)), "low");
  assert.ok(Math.abs(low - 45) < 0.3, `lowest held note read ${low}; the creak at 58 Hz (≈ B♭1) must be left out`);
  // The creak itself, steady and long, is in the frames: proof the gate is what keeps it out.
  const creak = V.frames(V.low(p)).filter((f) => f.hz && f.hz < 70);
  assert.ok(creak.length > 50, "the fixture must contain the creaky tail");
});

test("speaking pitch: octave slips and coughs do not move the middle", () => {
  const frames = V.frames(V.speak({ speak: 46 }));
  const slipped = frames.map((f, i) => (f.hz && i % 9 === 0 ? Object.assign({}, f, { hz: f.hz * 2 }) : f));
  const s = T.speakingPitch(slipped);
  assert.ok(Math.abs(s.p50 - 46) < 0.8, `speaking middle read ${s.p50}, spoken around 46`);
  assert.equal(T.speakingPitch(V.frames({ segs: [[0.2, 1.5, 46, 46]] })), null, "1.3 s of voice is too little to say anything");
});

test("song: a natural-key melody gives its middle; a monotone is not a song", () => {
  const song = T.songCentre(V.frames(V.song({ center: 57 })));
  assert.ok(song.p50 > 55.5 && song.p50 < 57.5, `song middle ${song.p50}, tonic 57`);
  assert.equal(T.songCentre(V.frames({ segs: [[0.2, 8, 57, 57.3]] })), null, "eight seconds on one note is not a melody");
});

test("register shift: heard both ways counts, one way only is ignored", () => {
  const p = V.SINGERS.tenor;
  const both = T.registerShift(V.frames(V.glide(p)), []);
  assert.equal(both.consistent, true);
  assert.ok(Math.abs(both.up - 67) <= 1.2, `upward shift at ${both.up}, sung at 67`);
  assert.ok(both.down < both.up, "the way down shifts lower (hysteresis)");
  // Wrong: a jump only on the way up (the way down slides through).
  const g = V.glide(p);
  const oneWay = { segs: g.segs.slice(0, 2).concat([[g.segs[1][1], g.segs[1][1] + 3.5, g.segs[1][3], p.low + 2]]) };
  const up = T.registerShift(V.frames(oneWay), []);
  assert.ok(up.up != null && up.down == null, "the fixture has one upward jump only");
  assert.equal(up.consistent, false, "a shift heard one way must not count");
  assert.equal(up.estimate, null);
});

test("register shift: heard both ways on a busy phone too (20–30 frames a second, any frame phase)", () => {
  // The windows around a jump are sized from the frame rate: at 60 ms fixed, a
  // phone drawing 25 frames a second has one frame in a window, or none.
  const misses = [];
  for (const id of ["baritone", "tenor", "mezzo"]) {
    const g = V.glide(V.SINGERS[id]);
    for (const fps of [20, 25, 30, 60]) {
      for (const offset of [0, 0.011, 0.023, 0.037]) {
        const r = T.registerShift(V.frames(g, { fps, offset, jitter: 0.25 }), []);
        if (!r.consistent || Math.abs(r.up - V.SINGERS[id].brk) > 1.5) misses.push(`${id} ${fps} fps +${offset}s: up ${r.up}, down ${r.down}`);
      }
    }
  }
  assert.deepEqual(misses, []);
  // Control: a siren with no register jump stays without one at every rate.
  const smooth = V.glide(Object.assign({}, V.SINGERS.tenor, { brk: null }));
  for (const fps of [20, 25, 30, 60]) assert.equal(T.registerShift(V.frames(smooth, { fps, jitter: 0.25 }), []).events.length, 0, `${fps} fps`);
});

test("register shift: a down shift above the up shift is not hysteresis", () => {
  // Up: M1 to 62, jump to 65. Down: from 68 jump to M1 at 65, 3 ST above the up shift.
  const r = T.registerShift(V.frames({ segs: [[0.3, 2, 55, 62], [2, 3.5, 65, 72], [3.5, 4.5, 72, 68], [4.5, 6, 65, 56]] }), []);
  assert.ok(r.up != null && r.down != null && r.down > r.up + 1, "fixture: down shift 3 ST above the up shift");
  assert.equal(r.consistent, false);
});

test("register shift: an exact octave is the detector, not the voice", () => {
  const slip = { segs: [[0.3, 2, 50, 58], [2, 2.05, 70, 70.1], [2.05, 3.5, 58.1, 62]] };
  assert.equal(T.registerShift(V.frames(slip), []).events.length, 0, "a 50 ms octave slip is no event");
  const held = { segs: [[0.3, 2, 50, 58], [2, 3.5, 70, 74]] };
  assert.equal(T.registerShift(V.frames(held), []).events.length, 0, "a lasting jump of exactly 12 ST is the detector locking an octave off");
  const real = { segs: [[0.3, 2, 50, 58], [2, 3.5, 62, 66]] };
  assert.equal(T.registerShift(V.frames(real), []).events.length, 1, "control: a 4 ST jump is a register event");
});

test("register shift: taps say what the singer felt and change nothing", () => {
  const p = V.SINGERS.baritone;
  const frames = V.frames(V.glide(p));
  const plain = T.registerShift(frames, []);
  const tapped = T.registerShift(frames, [plain.events[0].t + 0.3, 0.5]);
  assert.equal(tapped.events[0].felt, true, "a tap within a second after the jump marks it felt");
  assert.equal(tapped.felt.length, 2);
  assert.deepEqual([tapped.up, tapped.down, tapped.consistent], [plain.up, plain.down, plain.consistent]);
});

/* —— The estimate —— */

test("each typical singer gets its own type first, with an adjacent second name", () => {
  for (const [id, p] of Object.entries(V.SINGERS)) {
    const r = answer(p);
    assert.equal(r.status, "labelled", id);
    const want = id === "contralto" ? "mezzo" : id;
    assert.equal(r.candidates[0], want, `${id}: first name ${r.candidates[0]}`);
    assert.ok(r.candidates.length >= 2, `${id}: never one name for an untrained voice`);
    assert.ok(adjacent(r.candidates), `${id}: names must be neighbours, got ${r.candidates}`);
    assert.equal(r.confidence, "low", id);
  }
  // Wrong: a tenor read as a baritone, a soprano as a mezzo.
  assert.notEqual(answer(V.SINGERS.tenor).candidates[0], "baritone");
  assert.notEqual(answer(V.SINGERS.soprano).candidates[0], "mezzo");
});

test("an untrained voice from A2 to D4 with no song or shift gets two names or more, baritone among them", () => {
  const r = T.classify(ADULT, { low: 45, high: 62, song: null, shift: null, speak: null }, null, 0);
  assert.ok(r.candidates.length >= 2, `got ${r.candidates}`);
  assert.ok(r.candidates.includes("baritone"));
});

test("the same voice gets the same answer whatever sex or gender comes with it", () => {
  const m = T.measure(V.protocol(V.SINGERS.contralto));
  const base = T.classify(ADULT, m, null, 0);
  for (const extra of [{ sex: "male" }, { sex: "female" }, { gender: "man" }, { gender: "woman" }, { gender: "nonbinary" }]) {
    assert.deepEqual(plain(T.classify(Object.assign({}, ADULT, extra), m, null, 0)), plain(base), JSON.stringify(extra));
  }
  // The answer the contralto got is a tenor's neighbour: the classifier sees a band, not a body.
  const t = T.classify(ADULT, T.measure(V.protocol(V.SINGERS.tenor)), null, 0);
  assert.ok(t.scores.find((s) => s.id === "contralto").score > t.scores.find((s) => s.id === "bass").score);
});

test("speaking pitch is a tie-break: ±3 ST moves no type's fit by more than 0.03", () => {
  // The fit is the measured evidence; the prior then scales each type's fit by a fixed factor, the same with or
  // without speech, so the bound is on the fit.
  for (const [id, p] of Object.entries(V.SINGERS)) {
    const m = T.measure(V.protocol(p));
    const base = T.classify(ADULT, m, null, 0).scores;
    for (const d of [-3, 3]) {
      const moved = T.classify(ADULT, Object.assign({}, m, { speak: { p50: m.speak.p50 + d } }), null, 0).scores;
      moved.forEach((s, i) => assert.ok(Math.abs(s.fit - base[i].fit) <= 0.03, `${id} ${d}: ${s.id} moved ${s.fit - base[i].fit}`));
    }
  }
  // A voice between baritone and tenor, a little nearer baritone: speech must not decide it.
  const between = { low: 46.65, high: 67.2, song: { p50: 54.65 }, shift: null };
  for (const speak of [43, 46, 49]) {
    assert.equal(T.classify(ADULT, Object.assign({ speak: { p50: speak } }, between), null, 0).candidates[0], "baritone", `speaking at ${speak}`);
  }
});

test("under 16, or a voice that is changing: the band only, no type", () => {
  for (const a of [{ age: "u16", training: "none" }, { age: "25+", training: "none", changing: true }]) {
    const r = answer(V.SINGERS.soprano, a);
    assert.equal(r.status, "developing", JSON.stringify(a));
    assert.equal(r.candidates, undefined);
    assert.ok(Number.isFinite(r.band.low) && Number.isFinite(r.band.high));
  }
  assert.equal(answer(V.SINGERS.soprano, { age: "16-24", training: "none" }).status, "labelled", "control: 16 to 24 is labelled");
});

test("a hoarse day gets no result at all", () => {
  const r = answer(V.SINGERS.baritone, { age: "25+", training: "none", hoarse: true });
  assert.deepEqual(plain(r), { status: "rest" });
});

test("too little voice: no held note, or a band under 6 ST, is not enough to guess", () => {
  const m = T.measure(V.protocol(V.SINGERS.baritone));
  assert.equal(T.classify(ADULT, Object.assign({}, m, { high: null }), null, 0).status, "insufficient");
  assert.equal(T.classify(ADULT, Object.assign({}, m, { low: 50, high: 55.5 }), null, 0).status, "insufficient");
  assert.equal(T.classify(ADULT, Object.assign({}, m, { low: 50, high: 56 }), null, 0).status, "labelled", "control: 6 ST is enough");
});

test("contralto comes first only for a voice with two years of lessons", () => {
  const trained = answer(V.SINGERS.contralto, { age: "25+", training: "lessons" });
  assert.equal(trained.candidates[0], "contralto");
  const untrained = answer(V.SINGERS.contralto, { age: "25+", training: "choir" });
  assert.deepEqual(plain(untrained.candidates.slice(0, 2)), ["mezzo", "contralto"]);
});

test("contralto steps back behind its better neighbour, never behind a weaker mezzo", () => {
  // A low voice with no shift heard and a speaking pitch near 104 Hz: tenor is
  // the near second, mezzo far behind. "Mezzo or contralto" would hide tenor.
  const r = T.classify({ age: "25+", training: "choir" }, T.measure(V.protocol({ low: 51, high: 64, center: 59, brk: null, speak: 44 })), null, 10 * DAY);
  const score = (id) => r.scores.find((s) => s.id === id).score;
  assert.ok(score("contralto") > score("tenor") && score("tenor") > score("mezzo"), "the scores this case is about");
  assert.deepEqual(plain(r.candidates.slice(0, 2)), ["tenor", "contralto"]);
  assert.ok(!r.candidates.includes("mezzo"), "mezzo is not adjacent to the shown pair's better side");
});

/* —— Past the ends, and near no type —— */

const SRC = read("js/voice-type.js");
const A = T.ANCHORS;

/**
 * A bass moved lower, or a soprano higher, by d semitones, with the song, the shift and speech each heard or not
 * (`has`). Each cue moves only where the type holds the end of the ladder: a soprano's shift sits lowest of the
 * women's (Miller's primo passaggio), so "more soprano" is not a higher shift; it stays put.
 */
function pastTheEnd(i, dir, d, has) {
  const end = (k) => A[k][i] === (dir < 0 ? Math.min(...A[k]) : Math.max(...A[k]));
  const at = (k) => A[k][i] + (end(k) ? dir * d : 0);
  return {
    low: at("low"),
    high: at("high"),
    song: has.song ? { p50: at("center") } : null,
    shift: has.shift ? { consistent: true, estimate: at("brk") } : null,
    speak: has.speak ? { p50: at("speak") } : null
  };
}

/** Every way the outward walk goes wrong: the type next door first, a name from the far side, a name after none. */
function outwardFaults(mod) {
  const faults = [];
  for (const [i, dir, next] of [[0, -1, "baritone"], [5, 1, "mezzo"]]) {
    for (let mask = 0; mask < 8; mask += 1) {
      const has = { song: !!(mask & 1), shift: !!(mask & 2), speak: !!(mask & 4) };
      let unclearAt = null;
      for (let d = 0; d <= 12; d += 0.25) {
        const r = mod.classify(ADULT, pastTheEnd(i, dir, d, has), null, 0);
        const where = `${mod.ORDER[i]} +${d} ST ${JSON.stringify(has)}`;
        if (r.status === "unclear") unclearAt = unclearAt == null ? d : unclearAt;
        else if (unclearAt != null) faults.push(`${where}: named ${r.candidates} after no name at +${unclearAt}`);
        else if (r.candidates[0] !== mod.ORDER[i]) faults.push(`${where}: ${r.candidates[0]} first`);
        else if (r.candidates.some((c) => c !== mod.ORDER[i] && c !== next)) faults.push(`${where}: ${r.candidates}`);
      }
      if (unclearAt == null) faults.push(`${mod.ORDER[i]} ${JSON.stringify(has)}: still named 12 ST past its cues`);
    }
  }
  return faults;
}

test("a voice past the lowest or highest type keeps that type first until no name is given; never the type next door", () => {
  assert.deepEqual(outwardFaults(T), []);
  // Planted: every voice named. Far enough out the register shift is the only cue left that fits; a soprano's sits
  // a semitone under a mezzo's, and the mezzo's prior outweighs one semitone, so she reads mezzo first. Giving no
  // name there is what keeps the prior a tie-break at the ends.
  const from = "  function nameable(scores, first, inp) {\n";
  assert.equal(SRC.split(from).length, 2, "source drift: the abstention moved; review this test");
  const always = outwardFaults(load(SRC.replace(from, `${from}    return true;\n`)));
  assert.ok(always.some((f) => /still named 12 ST past/.test(f)), "control: with no abstention a voice is named 12 ST past its cues");
  assert.ok(always.some((f) => /^soprano .*: mezzo first$/.test(f)), `control: with no abstention a soprano with her shift reads mezzo first\n${always.slice(0, 3).join("\n")}`);
});

/** Inputs where the type named first keeps under 85% of the best fit: what a prior worth more than a tie-break does. */
function priorFaults(mod) {
  const faults = [];
  const lessons = { age: "25+", training: "lessons" }; // keeps the contralto rule out of it
  const sh = (e) => e && { consistent: true, estimate: e };
  for (let low = 34; low <= 64; low += 3) {
    for (let high = low + 8; high <= 84; high += 3) {
      for (const song of [null, 44, 50, 56, 62, 68]) {
        for (const shift of [null, 60, 64, 68]) {
          for (const speak of [null, 44, 50, 56]) {
            const m = { low, high, song: song && { p50: song }, shift: sh(shift), speak: speak && { p50: speak } };
            const r = mod.classify(lessons, m, null, 0);
            if (r.status !== "labelled") continue;
            const best = Math.max(...r.scores.map((s) => s.fit));
            const first = r.scores.find((s) => s.id === r.candidates[0]).fit;
            if (first < 0.85 * best) faults.push(`${JSON.stringify(m)}: ${r.candidates[0]} first at ${first.toFixed(3)}, best fit ${best.toFixed(3)}`);
          }
        }
      }
    }
  }
  return faults;
}

test("the prior only breaks near ties: the type named first keeps at least 85% of the best fit", () => {
  // Hand bound: the widest prior gap between two types is 0.16 (bass −0.08, baritone +0.08), e^−0.16 = 0.852.
  assert.deepEqual(priorFaults(T), []);
  // Planted: the prior added to the fit, as the module first did. With fits near 0.3 an added 0.16 outweighs a
  // lead of a third: a bass's low cues read baritone first.
  const from = "return { id, fit, score: fit * Math.exp(PRIOR[i]) };";
  assert.equal(SRC.split(from).length, 2, "source drift: the prior moved; review this test");
  const added = priorFaults(load(SRC.replace(from, "return { id, fit, score: fit + PRIOR[i] };")));
  assert.ok(added.some((f) => /baritone first/.test(f)), `control: an added prior overturns the evidence\n${added.slice(0, 2).join("\n")}`);
  // Planted: the same prior three times as strong.
  const prior = "const PRIOR = [-0.08, 0.08, 0, -0.08, 0.08, 0];";
  assert.equal(SRC.split(prior).length, 2, "source drift: the prior's values moved; review this test");
  assert.notDeepEqual(priorFaults(load(SRC.replace(prior, "const PRIOR = [-0.24, 0.24, 0, -0.24, 0.24, 0];"))), [], "control: a stronger prior is caught");
});

test("near no type: no name, the band and its plan kept", () => {
  // Hand-made: a band of C2 to F#2 with a song around D#2, 5 ST and more under every type's cues (likely the
  // detector an octave low).
  const r = T.classify(ADULT, { low: 36, high: 42, song: { p50: 39 }, shift: null, speak: null }, null, 0);
  assert.equal(r.status, "unclear");
  assert.equal(r.candidates, undefined);
  assert.deepEqual(plain(r.band), { low: 36, high: 42 });
  assert.equal(T.planFor(r).id, "vt-low", "the plan still follows the band");
  const kept = T.pushHistory([], Object.assign({}, r, { at: 1 }))[0];
  assert.deepEqual([kept.status, plain(kept.candidates), kept.band.low], ["unclear", [], 36], "kept with its band, no name");
  // Planted: the abstention line gone.
  const line = '    if (!nameable(scores, names[0], inp)) return Object.assign({ status: "unclear", scores }, base);\n';
  assert.equal(SRC.split(line).length, 2, "source drift: the abstention line moved; review this test");
  assert.equal(load(SRC.replace(line, "")).classify(ADULT, { low: 36, high: 42, song: { p50: 39 }, shift: null, speak: null }, null, 0).status, "labelled", "control: with no abstention the C2 band is named");
});

const ALL_CUES = { song: true, shift: true, speak: true };

test("a name needs its type to fit: a bass 5 ST past every cue is named, 5.3 ST past is not", () => {
  // By hand: with every cue d ST past a bass's, fit = 0.9·e^(−d²/18) + 0.1·e^(−d²/32) (the top note's sigma is 4):
  // 0.270 at 5 ST, 0.231 at 5.3, either side of the 0.25 threshold.
  const at = (mod, d) => mod.classify(ADULT, pastTheEnd(0, -1, d, ALL_CUES), null, 0);
  assert.deepEqual(plain(at(T, 5).candidates), ["bass", "baritone"]);
  assert.equal(at(T, 5.3).status, "unclear");
  // Planted: the threshold at 0.2 or 0.3, and read on the prior-scaled score (a bass's 0.270 × e^−0.08 = 0.249).
  const from = "const FIT_MIN = 0.25;";
  assert.equal(SRC.split(from).length, 2, "source drift: the threshold moved; review this test");
  assert.equal(at(load(SRC.replace(from, "const FIT_MIN = 0.2;")), 5.3).status, "labelled", "control: at 0.2 a bass 5.3 ST out is named");
  assert.equal(at(load(SRC.replace(from, "const FIT_MIN = 0.3;")), 5).status, "unclear", "control: at 0.3 a bass 5 ST out loses its name");
  const fit = "if (scores[i].fit < FIT_MIN) return false;";
  assert.equal(SRC.split(fit).length, 2, "source drift: the fit check moved; review this test");
  assert.equal(at(load(SRC.replace(fit, "if (scores[i].score < FIT_MIN) return false;")), 5).status, "unclear", "control: the score, not the fit, drops the bass");
});

test("a name needs the type named first to fit, not another type: an untrained voice that fits contralto best", () => {
  // A narrow high band (E4 to A#4) with a shift at A#4 and a speaking pitch near 185 Hz: contralto fits best, and an
  // untrained voice is never named contralto first. The next best, soprano, fits under the threshold: no name.
  const m = { low: 64, high: 70, song: null, shift: { consistent: true, estimate: 70 }, speak: { p50: 54 } };
  const fits = Object.fromEntries(T.classify(ADULT, m, null, 0).scores.map((s) => [s.id, s.fit]));
  assert.ok(fits.contralto >= T.FIT_MIN && fits.soprano < T.FIT_MIN, "the fits this case is about");
  assert.equal(T.classify(ADULT, m, null, 0).status, "unclear");
  // Planted: the threshold read on the best fit of any type.
  const fit = "if (scores[i].fit < FIT_MIN) return false;";
  const best = load(SRC.replace(fit, "if (Math.max(...scores.map((s) => s.fit)) < FIT_MIN) return false;"));
  assert.equal(best.classify(ADULT, m, null, 0).candidates?.[0], "soprano", "control: the best fit names a soprano who fits under the threshold");
});

test("shift and speech alone never name a type: two rules each refuse it", () => {
  // A band nowhere near any type (17 and 29 ST under a baritone's held notes) with a baritone's shift and speaking
  // pitch exactly. Those two cues carry 0.20 of 0.85, under the threshold; and the held notes point elsewhere.
  const alone = { low: 28, high: 36, song: null, shift: { consistent: true, estimate: A.brk[1] }, speak: { p50: A.speak[1] } };
  assert.equal(T.classify(ADULT, alone, null, 0).status, "unclear");
  const agree = "const AGREE_SIGMA = 3;";
  assert.equal(SRC.split(agree).length, 2, "source drift: the agreement rule moved; review this test");
  const loose = SRC.replace(agree, "const AGREE_SIGMA = 99;");
  assert.equal(load(loose).classify(ADULT, alone, null, 0).status, "unclear", "the threshold alone refuses it");
  // Control: with both rules loosened the two cues name a baritone, so the case is not empty.
  const named = load(loose.replace("const FIT_MIN = 0.25;", "const FIT_MIN = 0.2;")).classify(ADULT, alone, null, 0);
  assert.equal(named.candidates?.[0], "baritone", "control: with both rules loosened shift and speech name a baritone");
});

test("no name when a held note or the song points to another voice, as when one note is heard an octave away", () => {
  const sh = (e) => ({ consistent: true, estimate: e });
  const cases = {
    // A soprano's lowest note heard an octave low (A2 for A3), with her shift and speech: averaged, baritone fits
    // best, but her top note is 14 ST over a baritone's.
    soprano: { low: 45, high: A.high[5], song: null, shift: sh(A.brk[5]), speak: { p50: A.speak[5] } },
    // A band of C2 to F#2 with a song around F3: the song alone fits a baritone; the top note is 23 ST under.
    lowBand: { low: 36, high: 42, song: { p50: 53 }, shift: null, speak: null },
    // A tenor in every cue but the lowest note, heard an octave low.
    tenorLow: { low: A.low[2] - 12, high: A.high[2], song: { p50: A.center[2] }, shift: sh(A.brk[2]), speak: { p50: A.speak[2] } },
    // A tenor in every cue but the song, heard an octave high.
    tenorSong: { low: A.low[2], high: A.high[2], song: { p50: A.center[2] + 12 }, shift: sh(A.brk[2]), speak: { p50: A.speak[2] } }
  };
  const named = (mod) => Object.entries(cases).filter(([, m]) => mod.classify(ADULT, m, null, 0).status !== "unclear").map(([k]) => k);
  assert.deepEqual(named(T), []);
  // Controls: the soprano with her low note heard right is a soprano; a baritone whose top is an octave over the
  // anchor (falsetto can reach it) keeps the name: the top note is allowed 12 ST.
  assert.equal(T.classify(ADULT, Object.assign({}, cases.soprano, { low: A.low[5] }), null, 0).candidates[0], "soprano");
  const falsetto = { low: A.low[1], high: A.high[1] + 12, song: { p50: A.center[1] }, shift: sh(A.brk[1]), speak: { p50: A.speak[1] } };
  assert.equal(T.classify(ADULT, falsetto, null, 0).candidates?.[0], "baritone", "a falsetto top keeps the name");
  // Planted: no agreement rule, 4 sigmas instead of 3, and each held note or the song left out of it.
  const agree = "const AGREE_SIGMA = 3;";
  const keys = '["low", "high", "center"].every(';
  assert.equal(SRC.split(keys).length, 2, "source drift: the agreement rule moved; review this test");
  assert.deepEqual(named(load(SRC.replace(agree, "const AGREE_SIGMA = 99;"))), Object.keys(cases), "control: with no agreement rule every case is named");
  assert.deepEqual(named(load(SRC.replace(agree, "const AGREE_SIGMA = 4;"))), ["soprano", "tenorLow", "tenorSong"], "control: at 4 sigmas");
  assert.deepEqual(named(load(SRC.replace(keys, '["high", "center"].every('))), ["tenorLow"], "control: the low note left out");
  assert.deepEqual(named(load(SRC.replace(keys, '["low", "center"].every('))), ["soprano", "lowBand"], "control: the top note left out");
  assert.deepEqual(named(load(SRC.replace(keys, '["low", "high"].every('))), ["tenorSong"], "control: the song left out");
});

test("an untrained high voice that fits contralto best reads a woman's type first, never tenor", () => {
  // Hand-made: a band of E4 to C5, a song around G#4, a shift at G#4 and a speaking pitch near 196 Hz.
  const m = { low: 64, high: 72, song: { p50: 68 }, shift: { consistent: true, estimate: 68 }, speak: { p50: 55 } };
  const r = T.classify(ADULT, m, null, 0);
  assert.equal(r.scores.reduce((a, b) => (b.fit > a.fit ? b : a)).id, "contralto", "the fits this case is about");
  assert.deepEqual(plain(r.candidates), ["soprano", "mezzo"]);
  // Planted: contralto steps back behind its better neighbour, as the module first did. Tenor beats mezzo by 0.003
  // and comes first; its fit is under the threshold and its low note 16 ST over a tenor's, so no name. With the
  // module's first abstention (only the best fit of any type checked), that reads "tenor or contralto": what shipped.
  const from = "p = argmax(scores.map((s, i) => (i === contralto ? { score: -Infinity } : s)));";
  assert.equal(SRC.split(from).length, 2, "source drift: the contralto rule moved; review this test");
  const neighbour = SRC.replace(from, "p = betterNeighbour(scores, p);");
  assert.equal(load(neighbour).classify(ADULT, m, null, 0).status, "unclear", "control: the old rule names tenor, which does not fit");
  const fit = "if (scores[i].fit < FIT_MIN) return false;";
  const shipped = load(neighbour.replace(fit, "return Math.max(...scores.map((s) => s.fit)) >= FIT_MIN;"));
  assert.deepEqual(plain(shipped.classify(ADULT, m, null, 0).candidates), ["tenor", "contralto"], "control: the shipped rules read tenor or contralto");
});

test("one name first needs lessons, a shift both ways and an agreeing retest on another day", () => {
  const p = V.SINGERS.tenor;
  const m = T.measure(V.protocol(p));
  const lessons = { age: "25+", training: "lessons" };
  const first = T.classify(lessons, m, null, 0);
  const prev = Object.assign({}, first, { at: 0 });
  assert.equal(T.classify(lessons, m, prev, DAY).confidence, "medium", "all three hold");
  assert.equal(T.classify(ADULT, m, prev, DAY).confidence, "low", "no lessons");
  assert.equal(T.classify(lessons, m, prev, 2 * 3600 * 1000).confidence, "low", "the same day is not a retest");
  assert.equal(T.classify(lessons, Object.assign({}, m, { shift: null }), prev, DAY).confidence, "low", "no shift heard");
  const moved = Object.assign({}, prev, { band: { low: prev.band.low - 3, high: prev.band.high } });
  assert.equal(T.classify(lessons, m, moved, DAY).confidence, "low", "a band 3 ST away does not agree");
  const other = Object.assign({}, prev, { candidates: ["baritone", "tenor"] });
  assert.equal(T.classify(lessons, m, other, DAY).confidence, "low", "another first name does not agree");
});

/** A step's frames with levels: `voice` while the contour sings (hz set), `room` everywhere else. */
function leveled(frames, voice, room) {
  return frames.map((f) => Object.assign({}, f, { rms: f.hz ? voice : room }));
}
/** A room `db` under a voice at 0.1. */
const roomAt = (db) => 0.1 * Math.pow(10, -db / 20);

test("the room check: the voice's level over the quiet between its notes, in dB", () => {
  const low = V.frames(V.low(V.SINGERS.tenor));
  assert.ok(Math.abs(T.voiceOverRoom(leveled(low, 0.1, 0.001)) - 40) < 0.01, "a quiet room reads 40 dB");
  assert.ok(Math.abs(T.voiceOverRoom(leveled(low, 0.1, roomAt(14))) - 14) < 0.01, "a TV-loud room reads 14 dB");
  // Breath and the tail of each note sit between the notes too: the room is the quietest fifth of those frames.
  // Here three in five are breath at 0.05; the median or the mean of the gaps would call a quiet room noisy.
  const breathy = leveled(low, 0.1, 0.001).map((f, i) => (f.hz ? f : Object.assign({}, f, { rms: i % 5 < 3 ? 0.05 : 0.001 })));
  const gaps = breathy.filter((f) => !f.hz).map((f) => f.rms).sort((a, b) => a - b);
  assert.ok(20 * Math.log10(0.1 / gaps[gaps.length >> 1]) < T.NOISY_DB, "control: the gaps' median reads noisy");
  assert.ok(T.voiceOverRoom(breathy) > 39, "the quiet fifth is the room");
  // Creak after the low note is the singer (periodicity under the voiced threshold), never the room's level.
  const creak = leveled(V.frames(V.low(Object.assign({}, V.SINGERS.tenor, { fryTail: true }))), 0.1, 0.001).map((f) => (f.hz && f.conf < 0.6 ? Object.assign({}, f, { rms: 0.02 }) : f));
  assert.ok(creak.filter((f) => f.rms === 0.02).length > 60, "the creak lasts over a second");
  assert.ok(T.voiceOverRoom(creak) > 39, "a creak tail leaves the room quiet");
});

test("the room check is unknown, never quiet, without levels or with too few frames of voice or room", () => {
  const low = V.frames(V.low(V.SINGERS.tenor));
  assert.equal(T.voiceOverRoom(low), null, "frames without levels (a stored take, an old page)");
  const voiced = leveled(low, 0.1, 0.001).filter((f) => f.hz);
  const quiet = leveled(low, 0.1, 0.001).filter((f) => !f.hz);
  assert.equal(T.voiceOverRoom([...voiced, ...quiet.slice(0, 9)]), null, "nine frames of room are too few");
  assert.ok(Number.isFinite(T.voiceOverRoom([...voiced, ...quiet.slice(0, 10)])), "ten are enough");
  assert.equal(T.voiceOverRoom([...voiced.slice(0, 9), ...quiet]), null, "nine frames of voice are too few");
  assert.equal(T.voiceOverRoom(null), null);
});

test("a take heard over a noisy room says so, keeps its names, and never puts one name first", () => {
  const p = V.SINGERS.tenor;
  const lessons = { age: "25+", training: "lessons" };
  const steps = (rooms) => {
    const s = V.protocol(p);
    const at = (id) => roomAt(rooms[id] == null ? 40 : rooms[id]);
    return {
      speak: leveled(s.speak, 0.1, at("speak")),
      glide: { frames: leveled(s.glide.frames, 0.1, at("glide")), taps: [] },
      low: leveled(s.low, 0.1, at("low")),
      high: leveled(s.high, 0.1, at("high")),
      song: leveled(s.song, 0.1, at("song"))
    };
  };
  const clean = T.measure(steps({}));
  const first = T.classify(lessons, clean, null, 0);
  assert.equal(first.noisy, false);
  const prev = Object.assign({}, first, { at: 0 });
  assert.equal(T.classify(lessons, clean, prev, DAY).confidence, "medium", "control: a clean retest that agrees puts one name first");
  for (const id of ["speak", "glide", "low", "high", "song"]) {
    const r = T.classify(lessons, T.measure(steps({ [id]: 14 })), prev, DAY);
    assert.equal(r.noisy, true, `${id} at 14 dB is noisy`);
    assert.deepEqual(plain(r.candidates), plain(first.candidates), `${id}: the names stay`);
    assert.equal(r.confidence, "low", `${id}: a noisy take never puts one name first`);
    assert.equal(T.classify(lessons, T.measure(steps({ [id]: 16 })), prev, DAY).noisy, false, `${id} at 16 dB is not`);
  }
  assert.equal(T.classify(lessons, clean, Object.assign({}, prev, { noisy: true }), DAY).confidence, "low", "a noisy earlier take is no retest");
  assert.equal(T.classify(lessons, T.measure(V.protocol(p)), null, 0).noisy, false, "steps without levels are unknown, not noisy");
  const none = T.classify(ADULT, T.measure({ low: leveled(V.frames(V.low(p)), 0.1, roomAt(10)) }), null, 0);
  assert.equal(none.status, "insufficient");
  assert.equal(none.noisy, true, "too little heard, and a noisy room: the result says both");
});

test("zones are neutral words read from the measured middle", () => {
  assert.deepEqual(plain([50, 53, 57, 61, 65].map(T.zoneOf)), ["low", "midLow", "mid", "midHigh", "high"]);
});

test("a type chosen by hand is kept as the singer's word", () => {
  const r = T.manual("tenor");
  assert.equal(r.status, "manual");
  assert.deepEqual(plain(r.candidates), ["tenor"]);
  assert.equal(T.manual("countertenor"), null, "only the six types the finder knows");
});

/* —— Plans —— */

const EX = (() => {
  const win = {};
  win.window = win;
  runInNewContext(read("js/exercises-data.js"), win);
  return new Map([...win.VT_EXERCISES.vocal, ...win.VT_EXERCISES.singing].map((e) => [e.id, e]));
})();

test("every plan step is an exercise of this build, within its own timer, on the plan's track", () => {
  for (const s of T.VOICE_SETS) {
    let total = 0;
    for (const [id, sec] of s.steps) {
      const ex = EX.get(id);
      assert.ok(ex, `${s.id}: ${id} is not in the catalogue`);
      assert.equal(ex.track, s.track, `${s.id}: ${id} is on another track`);
      assert.ok(sec > 0 && sec <= ex.timerDefaultSec, `${s.id}: ${id} ${sec} s over its ${ex.timerDefaultSec} s timer`);
      total += sec;
    }
    assert.ok(total >= 150 && total <= 900, `${s.id}: ${total} s`);
    for (const lang of ["es", "en"]) for (const k of ["name", "goal", "why", "tip", "src"]) assert.ok(s[lang][k], `${s.id} ${lang}.${k}`);
  }
});

const spanOf = (plan) => T.planSpan(Object.assign({}, T.voiceSet(plan.id), { octave: plan.octave }));

test("each typical singer's plan sits inside the band it sang", () => {
  for (const [id, p] of Object.entries(V.SINGERS)) {
    const r = answer(p);
    const plan = T.planFor(r);
    const span = spanOf(plan);
    assert.equal(plan.fits, true, `${id}: ${plan.id} ${span}`);
    assert.ok(span[1] <= Math.round(r.band.high), `${id}: ${plan.id} reaches ${span[1]}, sang up to ${r.band.high}`);
    assert.ok(span[0] >= Math.round(r.band.low) - 3, `${id}: ${plan.id} starts at ${span[0]}, lowest held ${r.band.low}`);
  }
});

test("plans follow the band, not the label: a soprano name on a voice that stops at E4 gets no C5", () => {
  const capped = T.planFor({ status: "labelled", candidates: ["soprano", "mezzo"], band: { low: 55, high: 64 }, center: 60 });
  assert.ok(spanOf(capped)[1] <= 64 + 2, `${capped.id} at octave ${capped.octave} reaches ${spanOf(capped)[1]}`);
  // A top 2 ST past the comfortable one is allowed, and said.
  const near = T.planFor({ status: "labelled", candidates: ["soprano", "mezzo"], band: { low: 55, high: 70 }, center: 62 });
  assert.equal(near.fits, false);
  assert.equal(near.above, spanOf(near)[1] - 70);
  assert.ok(near.above <= 2);
  // Safety before fit: a voice from Si♭3 to La4 (58–69) is not sent to Do5 (72, 3 ST past its top) by the plan with
  // the fewest notes outside the band; a plan that stays under the top wins, low notes and all (they cost no strain).
  const strained = T.planFor({ status: "labelled", candidates: ["mezzo", "soprano"], band: { low: 58, high: 69 }, center: 63 });
  assert.ok(spanOf(strained)[1] <= 69 + 2, `${strained.id} at octave ${strained.octave} reaches ${spanOf(strained)[1]}`);
  assert.ok(T.VOICE_SETS.some((s) => s.octave === 1 && T.planSpan(s) && T.planSpan(s)[1] === 72), "control: a plan to Do5 exists, so the rule is what keeps it out");
});

test("which of the two names comes first changes no note of the plan", () => {
  for (const [id, p] of Object.entries(V.SINGERS)) {
    const r = answer(p);
    const swapped = Object.assign({}, r, { candidates: [r.candidates[1], r.candidates[0]].concat(r.candidates.slice(2)) });
    assert.deepEqual(plain(spanOf(T.planFor(swapped))), plain(spanOf(T.planFor(r))), id);
  }
});

test("a type chosen by hand gets a plan within that type's usual top", () => {
  T.ORDER.forEach((type, i) => {
    const span = spanOf(T.planFor(T.manual(type)));
    assert.ok(span[1] <= T.ANCHORS.high[i], `${type}: plan reaches ${span[1]}, usual top ${T.ANCHORS.high[i]}`);
  });
});

test("a changing voice gets the gentle plan, never a range plan", () => {
  const r = answer(V.SINGERS.soprano, { age: "u16", training: "none" });
  assert.deepEqual(plain(T.planFor(r)), { id: "vt-developing", octave: 1, fits: true, above: 0, top: 71 });
  assert.equal(T.planFor(answer(V.SINGERS.baritone, { age: "u16", training: "none" })).octave, 0);
});

test("a changing voice mid-change is not sent an octave past its comfortable top", () => {
  // D♯3–E4 with its middle at A♯3: the gentle plan reaches B3 at octave 0 and
  // B4 at octave 1, seven semitones over what this voice held comfortably.
  const mid = { status: "developing", band: { low: 52, high: 64 }, center: 58 };
  assert.deepEqual(plain(T.planFor(mid)), { id: "vt-developing", octave: 0, fits: false, above: 0, top: 59 });
  // Control: a child's band from C4 up takes the octave that sits inside it.
  const high = { status: "developing", band: { low: 60, high: 74 }, center: 66 };
  assert.deepEqual(plain(T.planFor(high)), { id: "vt-developing", octave: 1, fits: true, above: 0, top: 71 });
  // A top that passes the band says by how much, so the page can warn.
  const tight = { status: "developing", band: { low: 61, high: 69 }, center: 65 };
  assert.deepEqual(plain(T.planFor(tight)), { id: "vt-developing", octave: 1, fits: false, above: 2, top: 71 });
});

/* —— Notes, storage —— */

test("note names: fixed Do in Spanish, letters in English", () => {
  assert.deepEqual([45, 61, 60].map((m) => T.noteName(m, "es")), ["La2", "Do♯4", "Do4"]);
  assert.deepEqual([45, 61, 60].map((m) => T.noteName(m, "en")), ["A2", "C♯4", "C4"]);
});

test("a stored result is read back safely, newest first, five at most", () => {
  const good = { status: "labelled", candidates: ["tenor", "baritone"], confidence: "low", band: { low: 48, high: 69 }, center: 56, at: 5, extra: "x" };
  assert.deepEqual(plain(T.sanitize(good)), { status: "labelled", candidates: ["tenor", "baritone"], confidence: "low", band: { low: 48, high: 69 }, center: 56, sung: false, shiftAt: null, zone: "mid", noisy: false, at: 5 });
  // A take heard over a noisy room says so after a reload too; only a real true counts.
  assert.equal(T.sanitize(Object.assign({}, good, { noisy: true })).noisy, true);
  assert.equal(T.sanitize(Object.assign({}, good, { noisy: "yes" })).noisy, false);
  // What is kept of a fresh result: the shift as one note only when heard both ways; never frames, speech or scores.
  const both = T.sanitize(Object.assign({}, good, { sung: true, speak: 47, scores: [1], shift: { consistent: true, estimate: 66.6, events: [{ m1: 66 }] } }));
  assert.equal(both.shiftAt, 66.6);
  assert.equal(both.sung, true);
  assert.ok(!("speak" in both) && !("scores" in both) && !("shift" in both), "speech pitch, scores and shift events stay in memory");
  assert.equal(T.sanitize(Object.assign({}, good, { shift: { consistent: false, estimate: 66 } })).shiftAt, null, "a one-way shift is not kept");
  assert.equal(T.shiftNote(T.sanitize(Object.assign({}, good, { shiftAt: 66 }))), 66, "a stored shift reads back");
  assert.equal(T.sanitize(Object.assign({}, good, { shiftAt: 500 })).shiftAt, null, "an impossible stored note is dropped");
  assert.equal(T.sanitize({ status: "labelled", candidates: ["countertenor"], band: { low: 48, high: 69 } }), null, "unknown names leave nothing");
  assert.equal(T.sanitize({ status: "diagnosed", candidates: ["tenor"], band: { low: 48, high: 69 } }), null);
  assert.equal(T.sanitize({ status: "labelled", candidates: ["tenor"], band: { low: 900, high: -5 } }).band.low, 108, "notes clamp to the piano");
  let list = [];
  for (let i = 0; i < 7; i += 1) list = T.pushHistory(list, Object.assign({}, good, { at: i }));
  assert.deepEqual(plain(list.map((r) => r.at)), [6, 5, 4, 3, 2]);
});

test("the keyboard lights the sung band to the nearest note, and only it", () => {
  // C2–C6: four octaves of 7 white keys and the top C, 5 black keys an octave.
  const keys = plain(T.keyboard({ low: 44.6, high: 64.4 }));
  const whites = keys.filter((k) => !k.black);
  const blacks = keys.filter((k) => k.black);
  assert.equal(whites.length, 29);
  assert.equal(blacks.length, 20);
  assert.deepEqual([whites[0].midi, whites[28].midi], [36, 84]);
  // A2 (45) to E4 (64) by hand: 12 white keys (A2 B2, C3–B3, C4 D4 E4) and 8 black ones.
  const lit = keys.filter((k) => k.lit).map((k) => k.midi).sort((a, b) => a - b);
  assert.deepEqual(lit, [45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64]);
  // Each black key sits over the boundary of the white key below it and the next one.
  const c3 = whites.find((k) => k.midi === 48);
  const cs3 = blacks.find((k) => k.midi === 49);
  assert.ok(cs3.x > c3.x && cs3.x < c3.x + c3.w && cs3.x + cs3.w > c3.x + c3.w, "C♯3 straddles C3 and D3");
  assert.ok(!blacks.some((k) => [40, 47, 52, 59].includes(k.midi)), "no black key between E and F or B and C");
  assert.equal(keys.filter((k) => k.lit && !k.black).length, 12);
  // Control: truncating the band instead (G♯2 lit, as `node qa/mutate.mjs voicetype` plants) reads differently here.
  const truncated = plain(T.keyboard({ low: 44, high: 64 })).filter((k) => k.lit).map((k) => k.midi);
  assert.notDeepEqual(truncated.sort((a, b) => a - b), lit);
});

test("plans are published for the set runner", () => {
  const win = {};
  win.window = win;
  runInNewContext(read("js/voice-type.js"), win);
  assert.equal(win.VT_VOICE_SETS, win.VTVoiceType.VOICE_SETS);
  assert.ok(win.VT_VOICE_SETS.every((s) => s.kind === "voice" && /^vt-/.test(s.id)));
});

/* —— Through the real detector —— */

/* —— The anchors the worker serves (docs/66 §17) —— */

/** The literature's anchors with some moved, as the worker would serve them. */
function served(change, version = 1) {
  const anchors = plain(T.ANCHORS);
  change(anchors);
  return { ok: true, version, anchors };
}

test("the scores read the served anchors, and a hand-picked type keeps the literature's usual range", () => {
  // Wrong behaviour: a served calibration taken and never read (scoreTypes on ANCHORS), or read by the hand-picked
  // types too, whose "typical range" is the literature's. Tenor moved to low 46, centre 55, high 67: a voice on
  // exactly those notes fits tenor perfectly, gauss(0) = 1 on every cue.
  const M = load();
  const inp = { low: 46, high: 67, center: 55, centerFromBand: false, brk: null, speak: null };
  assert.ok(M.scoreTypes(inp)[2].fit < 0.9, "control: against the literature the fit is short of 1");
  assert.equal(M.calibrate(served((a) => ((a.low[2] = 46), (a.center[2] = 55), (a.high[2] = 67)))), true);
  assert.equal(M.scoreTypes(inp)[2].fit, 1);
  assert.deepEqual(plain(M.anchors().low), [41, 45, 46, 53, 55, 57]);
  assert.deepEqual(plain(M.ANCHORS.low), [41, 45, 48, 53, 55, 57], "the literature's own stay as they are");
  assert.deepEqual(plain(M.manual("tenor").band), { low: 48, high: 69 });
});

test("the agreement rule reads the served anchors too: a low note 9.5 semitones under the literature's bass is named once bass moves down 3", () => {
  // Wrong behaviour: the fit on the served anchors and the agreement rule on the literature's, so the two disagree.
  // Low 31.5 is 9.5 under bass's 41 (past 3 sigmas of 3) and 6.5 under a served 38.
  const m = { low: 31.5, high: 62, song: { p50: 50 }, shift: null, speak: null };
  const M = load();
  assert.equal(M.classify(ADULT, m, null, 0).status, "unclear", "control: the literature names nothing");
  M.calibrate(served((a) => (a.low[0] = 38)));
  const r = M.classify(ADULT, m, null, 0);
  assert.equal(r.status, "labelled");
  assert.equal(r.candidates[0], "bass");
});

test("a served set with any anchor past three semitones, or of another shape, is refused whole and the literature's come back", () => {
  // Wrong behaviour: a worker answer that is wrong, tampered with or from a later version moves the finder past
  // the trust region the worker promises, or a refused one leaves the last calibration standing.
  const M = load();
  assert.equal(M.CALIBRATION_TRUST_ST, 3);
  assert.equal(M.calibrate(served((a) => (a.low[2] = 45))), true, "control: three semitones is taken");
  assert.equal(M.anchors().low[2], 45);
  assert.equal(M.calibrate(served((a) => (a.low[2] = 44.5))), false, "three and a half is not");
  assert.deepEqual(plain(M.anchors()), plain(M.ANCHORS), "and the literature's are back, not the last taken");
  const bad = [
    null,
    {},
    { version: 1 },
    served(() => {}, 2),
    served((a) => delete a.speak),
    served((a) => a.brk.pop()),
    served((a) => (a.high[5] = "79")),
    served((a) => (a.center[0] = null)),
    served((a) => (a.low[1] = Number.NaN))
  ];
  for (const body of bad) {
    M.calibrate(served((a) => (a.low[2] = 45)));
    assert.equal(M.calibrate(body), false, JSON.stringify(body));
    assert.deepEqual(plain(M.anchors()), plain(M.ANCHORS), JSON.stringify(body));
  }
});

test("detector: a baritone and a soprano sung as audio reach the same answers", () => {
  const Sim = require("../helpers/pitch-sim.js");
  let clock = 0;
  const win = { addEventListener() {}, removeEventListener() {} };
  const ctx = { window: win, Float32Array, Float64Array, Uint8Array, Uint32Array, Math, console, setTimeout, clearTimeout,
    performance: { now: () => clock }, requestAnimationFrame: () => 1, cancelAnimationFrame() {} };
  runInNewContext(read("js/pitch-visualizer.js"), ctx);
  runInNewContext(read("js/practice-engine.js"), ctx);
  const sr = 48000;
  const hear = (spec) => {
    const all = Sim.frames(Sim.render(spec, sr), sr, { sens: 7 });
    const eng = new win.VTPracticeEngine();
    Object.assign(eng, { sensitivity: 7, running: true, audioCtx: { sampleRate: sr }, inputGain: { gain: { value: Sim.gainFromSens(7) } } });
    eng.buf = new Float32Array(all[0].buf.length);
    let cur = null;
    eng.analyser = { getFloatTimeDomainData: (b) => b.set(cur), frequencyBinCount: 1024, fftSize: 2048, getByteFrequencyData() {} };
    const out = [];
    eng.onFrame = (f) => out.push({ t: clock / 1000, hz: f.rawFreq, conf: f.clarity });
    for (const f of all) {
      clock = f.t * 1000;
      cur = f.buf;
      eng._loop();
    }
    return out;
  };
  for (const id of ["baritone", "soprano"]) {
    const p = V.SINGERS[id];
    const steps = {
      speak: hear({ kind: "speech", voice: p.voice, f0: V.hz(p.speak), sec: 6, seed: 4 }),
      glide: { frames: hear(V.simSpec(V.glide(p), p.voice)), taps: [] },
      low: hear(V.simSpec(V.low(p), p.voice)),
      high: hear(V.simSpec(V.high(p), p.voice)),
      song: hear(V.simSpec(V.song(p), p.voice))
    };
    const m = T.measure(steps);
    assert.ok(Math.abs(m.low - p.low) <= 0.5 && Math.abs(m.high - p.high) <= 0.5, `${id}: band ${m.low}–${m.high}, sung ${p.low}–${p.high}`);
    assert.equal(m.shift.consistent, true, `${id}: shift heard both ways`);
    assert.equal(T.classify(ADULT, m, null, 0).candidates[0], id);
  }
});

/* —— The range against other people's tests (docs/66 §19) —— */

test("range standing: a range sits in the bin above each bound, and 'held less' never rounds up", () => {
  // Hand-written from the Perfect Pitch blog (8,867 tests, 2026): <12 ST 24.4 %, 12–18 29.3 %, 18–24 22.0 %,
  // 24–30 16.6 %, 30+ 7.7 %.
  const at = (low, high, status = "labelled") => plain(T.rangeStanding({ status, band: { low, high } }));
  assert.deepEqual(at(50, 68), { n: 18, below: 53, share: 22, tests: 8867, year: 2026 }, "18 ST is the 1.5–2 octave bin; 24.4 + 29.3 = 53.7 held less");
  // Wrong: a bound read as inclusive puts exactly 1.5 octaves with the 1–1.5 group.
  assert.notEqual(at(50, 68).below, 24, "18 ST must not read as 1–1.5 octaves");
  // Wrong: 53.7 rounded to 54 claims "wider than at least 54 %", more than the data shows.
  assert.notEqual(at(50, 68).below, 54, "the share that held less is rounded down");
  assert.deepEqual(at(50, 67), { n: 17, below: 24, share: 29, tests: 8867, year: 2026 });
  assert.deepEqual(at(48, 78), { n: 30, below: 92, share: 8, tests: 8867, year: 2026 }, "30 ST is the top bin: 92.3 % held less");
  assert.deepEqual(at(55, 66), { n: 11, below: 0, share: 24, tests: 8867, year: 2026 }, "under an octave: nobody is known to hold less");
  // The span is the one the result shows (rounded notes), not the raw one: 50.4–67.6 reads as C3–G♯4, 18 semitones.
  assert.equal(at(50.4, 67.6).n, 18, "the span must match the notes on the result");
  assert.equal(at(50.4, 67.6).below, 53);
});

test("range standing: only a measured, adult-mixed range is compared", () => {
  const band = { low: 50, high: 68 };
  for (const status of ["labelled", "unclear"]) assert.ok(T.rangeStanding({ status, band }), `${status} keeps a fair comparison`);
  // Wrong: a hand-picked type was never measured; a voice under 16 is compared with a mostly adult sample.
  for (const status of ["manual", "developing", "insufficient"]) assert.equal(T.rangeStanding({ status, band }), null, `${status} has no comparison`);
  assert.equal(T.rangeStanding({ status: "labelled", band: { low: 50, high: 54 } }), null, "less than a placeable band has no comparison");
  // Through the real classifier: an adult baritone gets one, the same voice under 16 does not.
  const p = V.SINGERS.baritone;
  assert.ok(T.rangeStanding(answer(p)), "an adult baritone's result is compared");
  assert.equal(T.rangeStanding(answer(p, { age: "u16", training: "none" })), null, "an under-16 result is not");
});

test("range standing: the reference bins are the published ones and cover everyone", () => {
  const bins = plain(T.RANGE_REFERENCE.bins.map(([b, s]) => [b === Infinity ? "inf" : b, s]));
  assert.deepEqual(bins, [[12, 24.4], [18, 29.3], [24, 22], [30, 16.6], ["inf", 7.7]]);
  const total = T.RANGE_REFERENCE.bins.reduce((a, [, s]) => a + s, 0);
  assert.ok(Math.abs(total - 100) < 0.05, `shares sum to ${total}`);
});
