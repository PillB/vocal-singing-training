// Harmony over a phrase (s33, js/modes/harmony-line.js): the pure decisions
// the lesson takes — the three phrases and their line a diatonic third below,
// what each step plays, the note windows on the audio clock, how a sung frame
// is classified (your line, the melody, the speaker), each note's verdict,
// the phrase's result, and what Stop may write.
//
// Every oracle is written out here by hand (the C major scale, the MIDI of
// each note, the windows' seconds) or built from hand-made pitch traces fed
// at 60 frames a second; none is re-derived with the code's own formulas.
// Each positive case has a negative control that must fail: a line an octave
// away, a note 50 cents off, a note held too short, the melody sung instead,
// the speaker's melody heard quietly, a silent take, a Stop with nothing
// measured.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

function load() {
  const win = {};
  const ctx = { window: win, console, Math };
  runInNewContext(read("js/modes/class-kit.js"), ctx);
  runInNewContext(read("js/modes/harmony-line.js"), ctx);
  return win.VTClassLogic.harmonyLine;
}
const H = load();
/** Values built inside the vm (another realm's Array and Object), compared as plain data. */
const plain = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b, msg) => assert.deepEqual(plain(a), b, msg);

/* —— Independent facts —— */

/** C major's pitch classes, written out. */
const C_MAJOR = [0, 2, 4, 5, 7, 9, 11];
const pc = (m) => ((m % 12) + 12) % 12;
/** The phrases as MIDI, written out by hand: E3=52, C3=48, A2=45. */
const MELODY = [
  [52, 52, 53, 55, 55, 53, 52, 50], // E E F G G F E D
  [48, 48, 50, 52, 52, 50, 50], // C C D E E D D
  [55, 53, 52, 50, 48] // G F E D C
];
const HARMONY = [
  [48, 48, 50, 52, 52, 50, 48, 47], // C C D E E D C B
  [45, 45, 47, 48, 48, 47, 47], // A A B C C B B
  [52, 50, 48, 47, 45] // E D C B A
];
/**
 * Whether `h` is the diatonic third below `m` in C major: both in the scale,
 * `h` below `m` by 3 or 4 semitones, and exactly one scale note between them.
 */
function isThirdBelow(m, h) {
  const d = m - h;
  if (!C_MAJOR.includes(pc(m)) || !C_MAJOR.includes(pc(h)) || d < 3 || d > 4) return false;
  let between = 0;
  for (let x = h + 1; x < m; x++) if (C_MAJOR.includes(pc(x))) between++;
  return between === 1;
}

/**
 * Feed a take with frames every 1/60 s from `t0` to `t1` (audio clock s):
 * `midiAt(t)` is the sung pitch (null = silent) and `dbAt(t)` its level.
 */
function sing(take, t0, t1, midiAt, dbAt = () => -20) {
  for (let t = t0; t < t1; t += 1 / 60) H.feed(take, { tc: t, midi: midiAt(t), db: dbAt(t) });
}
const NOTE = 0.8;
/** The note of a phrase sounding at `t` when its first note starts at `start`, or -1. */
const idxAt = (t, start, n) => {
  const k = Math.floor((t - start) / NOTE);
  return t >= start && k < n ? k : -1;
};
/** A whole phrase sung with `pick(i, t)` → MIDI (null = silent), first note at `start`. */
function take(ph, pick, { start = 10, lat = 0.17, floor = null, db = () => -20 } = {}) {
  const tk = H.newTake(ph, start, lat, floor);
  sing(tk, start - 1, start + ph.n * NOTE + 0.5, (t) => {
    const i = idxAt(t, start, ph.n);
    return i < 0 ? null : pick(i, t);
  }, db);
  return tk;
}

/* —— The material —— */

test("control: the third-below checker rejects a third above, a sixth below, a chromatic note and a unison", () => {
  assert.equal(isThirdBelow(52, 48), true); // E over C
  assert.equal(isThirdBelow(53, 50), true); // F over D (minor third)
  assert.equal(isThirdBelow(48, 52), false); // a third above
  assert.equal(isThirdBelow(52, 43), false); // a sixth below (G2 under E3)
  assert.equal(isThirdBelow(52, 49), false); // C# is not in C major
  assert.equal(isThirdBelow(52, 52), false);
  assert.equal(isThirdBelow(50, 46), false); // a major third whose lower note (Bb) is outside the key
});

test("the three phrases: the melody as written, and each harmony note the C-major third below it", () => {
  assert.equal(H.PHRASES.length, 3);
  for (let i = 0; i < 3; i++) {
    const ph = H.phrase(i, 48);
    same(ph.melody, MELODY[i], `melody ${i}`);
    same(ph.harmony, HARMONY[i], `harmony ${i}`);
    ph.melody.forEach((m, k) => assert.ok(isThirdBelow(m, ph.harmony[k]), `phrase ${i} note ${k}: ${ph.harmony[k]} under ${m}`));
  }
  // Wraps: a fourth phrase is the first again
  same(H.phrase(3, 48).harmony, HARMONY[0]);
});

test("the learner's line sits low (A2–E3) and moves by whole octaves with the learner's octave", () => {
  const all = (t) => [0, 1, 2].flatMap((i) => [...H.phrase(i, t).harmony]);
  assert.equal(Math.min(...all(48)), 45);
  assert.equal(Math.max(...all(48)), 52);
  same(all(60), all(48).map((m) => m + 12));
  same(all(36), all(48).map((m) => m - 12));
});

/* —— What each step plays —— */

test("step 1 plays the melody alone, then again with the harmony on the piano at the same moments", () => {
  const ph = H.phrase(0, 48);
  const { events, second } = H.listenEvents(ph);
  const voice = events.filter((e) => e.kind === "voice");
  const pianoEv = events.filter((e) => e.kind === "piano");
  assert.equal(voice.length, 16);
  assert.equal(pianoEv.length, 8);
  // The first pass has no piano: 8 notes of 0.8 s, then the 0.8 s breath
  assert.ok(Math.abs(second - 7.2) < 1e-9);
  assert.ok(pianoEv.every((e) => e.at >= second - 1e-9));
  same(pianoEv.map((e) => e.midi), HARMONY[0]);
  pianoEv.forEach((p, k) => assert.ok(Math.abs(p.at - (7.2 + 0.8 * k)) < 1e-9, `harmony ${k} at ${p.at}`));
  same(voice.slice(0, 8).map((e) => e.midi), MELODY[0]);
  same(voice.slice(8).map((e) => e.midi), MELODY[0]);
});

test("step 2: two beats on your first note, then the melody with a soft harmony line", () => {
  const ph = H.phrase(1, 48);
  const { events, start } = H.togetherEvents(ph);
  assert.equal(start, 1.6);
  const before = events.filter((e) => e.at < start);
  same(before.map((e) => [e.kind, e.midi, e.at]), [["piano", 45, 0], ["piano", 45, 0.8]]);
  const harm = events.filter((e) => e.kind === "piano" && e.at >= start);
  same(harm.map((e) => e.midi), HARMONY[1]);
  assert.ok(harm.every((e) => e.vel <= 0.3), "the harmony guide is soft");
  same(events.filter((e) => e.kind === "voice").map((e) => e.midi), MELODY[1]);
});

test("step 3: your first note and one beat, then the melody alone (softer than in step 1) — your line never sounds", () => {
  const ph = H.phrase(2, 48);
  const { events, start } = H.soloEvents(ph);
  const pianoEv = events.filter((e) => e.kind === "piano");
  same(pianoEv.map((e) => e.midi), [52, 52]);
  assert.ok(pianoEv.every((e) => e.at + e.dur < start), "the starting note ends before the melody");
  const voice = events.filter((e) => e.kind === "voice");
  same(voice.map((e) => e.midi), MELODY[2]);
  assert.ok(voice.every((e) => e.at >= start));
  const listenGain = H.listenEvents(ph).events.find((e) => e.kind === "voice").gain;
  assert.ok(voice.every((e) => e.gain < listenGain), "the melody is softer when you sing alone");
});

/* —— The clock —— */

test("each note's window opens after the output's delay plus 0.15 s and closes at the note's end", () => {
  assert.ok(Math.abs(H.latencyOf({ outputLatency: 0.02, baseLatency: 0.01 }) - 0.18) < 1e-9);
  assert.ok(Math.abs(H.latencyOf({}) - 0.15) < 1e-9);
  assert.ok(Math.abs(H.latencyOf({ outputLatency: NaN, baseLatency: undefined }) - 0.15) < 1e-9);
  // A Bluetooth delay of 2 s is capped, so every window keeps at least 0.3 s
  assert.ok(Math.abs(H.latencyOf({ outputLatency: 2 }) - 0.5) < 1e-9);
  const w = H.windows(H.phrase(0, 48), 10, 0.17);
  assert.equal(w.length, 8);
  assert.ok(Math.abs(w[0].a - 10.17) < 1e-9 && Math.abs(w[0].b - 10.8) < 1e-9);
  assert.ok(Math.abs(w[1].a - 10.97) < 1e-9 && Math.abs(w[1].b - 11.6) < 1e-9);
  assert.ok(Math.abs(w[7].a - 15.77) < 1e-9 && Math.abs(w[7].b - 16.4) < 1e-9);
  same([w[3].harm, w[3].mel], [52, 55]);
});

test("where the demo is: the note under the clock in step 1's two passes and in steps 2–3", () => {
  const ph = H.phrase(0, 48);
  assert.equal(H.noteAt(-0.01, 8), -1);
  assert.equal(H.noteAt(0, 8), 0);
  assert.equal(H.noteAt(0.79, 8), 0);
  assert.equal(H.noteAt(0.81, 8), 1);
  assert.equal(H.noteAt(6.41, 8), -1);
  same(H.listenCursor(1.7, ph), { pass: 1, note: 2 });
  same(H.listenCursor(6.9, ph), { pass: 1, note: -1 }); // the breath
  same(H.listenCursor(7.3, ph), { pass: 2, note: 0 });
  same(H.listenCursor(13.0, ph), { pass: 2, note: 7 });
});

/* —— Scoring step 3 —— */

test("your line sung in tune, with vibrato, counts every note", () => {
  const ph = H.phrase(0, 48);
  const r = H.judge(take(ph, (i, t) => ph.harmony[i] + 0.2 * Math.sin(2 * Math.PI * 5.5 * t)));
  assert.equal(r.outcome, "scored");
  assert.equal(r.ok, 8);
  assert.equal(r.melody, 0);
  same(r.notes.map((n) => n.verdict), Array(8).fill("ok"));
});

test("a just-tuned third (−16 or +14 cents) still counts; 45 or 50 cents off does not, and says which way", () => {
  const ph = H.phrase(2, 48);
  assert.equal(H.judge(take(ph, (i) => ph.harmony[i] - 0.16)).ok, 5);
  assert.equal(H.judge(take(ph, (i) => ph.harmony[i] + 0.14)).ok, 5);
  assert.equal(H.judge(take(ph, (i) => ph.harmony[i] + 0.35)).ok, 5);
  const sharp = H.judge(take(ph, (i) => ph.harmony[i] + 0.45));
  assert.equal(sharp.ok, 0);
  same(sharp.notes.map((n) => n.verdict), Array(5).fill("miss"));
  // One note 50 cents flat in an otherwise right phrase: that note alone is flagged, low
  const blip = H.judge(take(ph, (i) => ph.harmony[i] - (i === 3 ? 0.5 : 0)));
  assert.equal(blip.ok, 4);
  assert.equal(blip.notes[3].verdict, "miss");
  assert.equal(blip.notes[3].cents, -50);
});

test("not octave-folded: your line an octave up (a sixth above the melody) or down is another line", () => {
  const ph = H.phrase(0, 48);
  for (const shift of [12, -12]) {
    const r = H.judge(take(ph, (i) => ph.harmony[i] + shift));
    assert.equal(r.ok, 0, `octave ${shift}`);
    assert.equal(r.melody, 0, `octave ${shift}`);
    same(r.notes.map((n) => n.verdict), Array(8).fill("miss"));
  }
});

test("joining the melody is the slip, counted apart, in the melody's octave or another", () => {
  const ph = H.phrase(0, 48);
  for (const shift of [0, -12]) {
    const r = H.judge(take(ph, (i) => ph.melody[i] + shift));
    assert.equal(r.outcome, "scored");
    assert.equal(r.ok, 0);
    assert.equal(r.melody, 8, `melody ${shift}`);
    same(r.notes.map((n) => n.verdict), Array(8).fill("melody"));
  }
  // Half the phrase on your line, half on the melody: each note is told apart
  const mixed = H.judge(take(ph, (i) => (i < 4 ? ph.harmony[i] : ph.melody[i])));
  same(mixed.notes.map((n) => n.verdict), ["ok", "ok", "ok", "ok", "melody", "melody", "melody", "melody"]);
});

test("the time rule: in tune for half the window and at least 250 ms", () => {
  const ph = H.phrase(2, 48);
  // lat 0.17: windows of 0.63 s, so half is 0.315 s
  const held = (sec, lat) => H.judge(take(ph, (i, t) => (t - (10 + i * NOTE + lat) < sec ? ph.harmony[i] : null), { lat }));
  assert.equal(held(0.28, 0.17).ok, 0, "0.28 s of a 0.63 s window is under half");
  assert.equal(held(0.36, 0.17).ok, 5, "0.36 s of a 0.63 s window is over half");
  // lat 0.5: windows of 0.3 s, where 250 ms is the larger rule
  assert.equal(held(0.2, 0.5).ok, 0, "0.2 s is under 250 ms even though it is over half of 0.3 s");
  assert.equal(held(0.28, 0.5).ok, 5);
});

test("a detector glitch (two frames an octave off) inside a held note changes nothing", () => {
  const ph = H.phrase(1, 48);
  const r = H.judge(
    take(ph, (i, t) => {
      const into = t - (10 + i * NOTE);
      return into > 0.4 && into < 0.43 ? ph.harmony[i] - 12 : ph.harmony[i];
    })
  );
  assert.equal(r.ok, 7);
});

test("a detector that misreads two frames in five (an octave low) on a short-held note still counts it; the raw frames would not", () => {
  const ph = H.phrase(2, 48);
  const flicker = [false, true, false, false, true];
  // In tune 0.45 s from each window's start, then silent: 0.45 s of a 0.63 s window passes only if the misread frames are smoothed away
  const tk = H.newTake(ph, 10, 0.17, null);
  let f = 0;
  sing(tk, 9, 10 + ph.n * NOTE + 0.5, (t) => {
    const i = idxAt(t, 10, ph.n);
    if (i < 0) return null;
    const into = t - (10 + i * NOTE + 0.17);
    if (into < 0 || into >= 0.45) return null;
    return flicker[f++ % 5] ? ph.harmony[i] - 12 : ph.harmony[i];
  });
  same(H.judge(tk).notes.map((n) => n.verdict), Array(5).fill("ok"));
  // Control: the same misreads every frame of the whole note leave nothing in tune
  assert.equal(H.judge(take(ph, (i) => ph.harmony[i] - 12)).ok, 0);
});

test("frames before the melody (the count-in) and between windows are not your line", () => {
  const ph = H.phrase(0, 48);
  const tk = H.newTake(ph, 10, 0.17, null);
  // Singing the first note through the count-in only, then silence
  sing(tk, 8.4, 10, () => 48);
  sing(tk, 10, 17, () => null);
  const r = H.judge(tk);
  assert.equal(r.outcome, "unheard");
  assert.equal(r.ok, 0);
});

test("the speaker: a quiet frame on the melody is put down to it; a loud one is your slip; your line is never dropped", () => {
  const ph = H.phrase(0, 48);
  // Step 1 heard the speaker at -36 dB: the floor is -30 dB
  const floor = H.bleedFloor(Array(30).fill(-36));
  assert.equal(floor, -30);
  const quiet = H.judge(take(ph, (i) => ph.melody[i], { floor, db: () => -34 }));
  assert.equal(quiet.melody, 0, "the speaker's melody is not counted as joining it");
  same(quiet.notes.map((n) => n.verdict), Array(8).fill("quiet"));
  assert.equal(quiet.outcome, "unheard");
  const loud = H.judge(take(ph, (i) => ph.melody[i], { floor, db: () => -18 }));
  assert.equal(loud.melody, 8, "a slip sung louder than the speaker counts");
  // With no measure of the speaker (step 1 skipped), nothing is dropped
  assert.equal(H.judge(take(ph, (i) => ph.melody[i], { floor: null, db: () => -34 })).melody, 8);
  // A soft singer on their own line, under the floor, still counts
  assert.equal(H.judge(take(ph, (i) => ph.harmony[i], { floor, db: () => -34 })).ok, 8);
  // Something off the melody and off your line is never the speaker's
  assert.equal(H.judge(take(ph, (i) => ph.harmony[i] + 1, { floor, db: () => -34 })).notes[0].verdict, "miss");
});

test("the speaker's level needs 20 frames of step 1 before it is trusted; then its median + 6 dB", () => {
  assert.equal(H.bleedFloor(Array(19).fill(-40)), null);
  assert.equal(H.bleedFloor([]), null);
  assert.equal(H.bleedFloor(null), null);
  assert.equal(H.bleedFloor([...Array(10).fill(-50), ...Array(11).fill(-40), -10, NaN]), -34);
});

test("silence is not a result: the phrase comes back and nothing is counted", () => {
  const ph = H.phrase(0, 48);
  const r = H.judge(take(ph, () => null));
  assert.equal(r.outcome, "unheard");
  assert.equal(H.afterResult(0, r.outcome), "again");
  assert.equal(H.afterResult(2, r.outcome), "again");
  const t = H.tally({ scored: 0, ok: 0, melody: 0, notes: 0 }, r);
  same(t, { scored: 0, ok: 0, melody: 0, notes: 0 });
  same(H.stopPatches(t), {});
});

test("half a phrase sung right is scored with what was heard", () => {
  const ph = H.phrase(0, 48);
  const r = H.judge(take(ph, (i) => (i < 4 ? ph.harmony[i] : null)));
  assert.equal(r.outcome, "scored");
  assert.equal(r.ok, 4);
  assert.equal(r.quiet, 4);
});

test("three phrases, then How was it?; Stop writes only the notes counted in step 3", () => {
  assert.equal(H.afterResult(0, "scored"), "next");
  assert.equal(H.afterResult(1, "scored"), "next");
  assert.equal(H.afterResult(2, "scored"), "rate");
  let t;
  t = H.tally(t, { outcome: "scored", ok: 8, melody: 0, n: 8 });
  t = H.tally(t, { outcome: "unheard", ok: 0, melody: 0, n: 7 });
  t = H.tally(t, { outcome: "scored", ok: 3, melody: 4, n: 7 });
  t = H.tally(t, { outcome: "scored", ok: 5, melody: 0, n: 5 });
  same(t, { scored: 3, ok: 16, melody: 4, notes: 20 });
  const p = H.stopPatches(t);
  same(Object.keys(p), ["harmonyNotes"]);
  assert.equal(p.harmonyNotes, 16);
  // A take whose step 3 was all wrong still measured: 0, never the learner's own rating
  same(H.stopPatches(H.tally(undefined, { outcome: "scored", ok: 0, melody: 8, n: 8 })), { harmonyNotes: 0 });
  same(H.stopPatches(undefined), {});
});
