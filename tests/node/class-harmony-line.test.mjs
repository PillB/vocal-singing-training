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
// away (said as such, with its direction), a note 50 cents off, a note held
// too short, the melody sung instead, the speaker's melody heard quietly, a
// silent take, a Stop with nothing measured, a vibrato centred off the note
// or a slow drift (against a wide vibrato centred on it), a re-entry off
// pitch after a breath, a note found late but off pitch (against one found
// late in tune, which is "short" and never called low), and windows that
// ignore a slow output's delay.
//
// A busy phone draws 5 to 8 frames a second, each standing for 0.2 s of
// wall time. The section "A busy phone" feeds the same singers at 3–18
// frames a second, at eight frame phases (and, for the vibratos, glides and
// the 10–18 bound, at jittered clocks too), and checks: the right singer
// still counts (a 50 ms-a-frame clock read it as "short"); a note held once
// is credited at most what was sung in its window under 10 frames a second,
// and at most 50 ms more from 10 up (written out by hand; a note left and
// found again between two frames is not covered by that bound); the
// lesson's steady wrong singers keep their 60-frame verdict and its near
// misses never pass at 5–8; a vibrato centred off the note is never in tune
// on an even clock and at most 1 % of notes on a jittered one (a vibrato at
// the frame rate itself is a stated blind spot), and about 10 frames a
// second it is judged on most takes and told its side on two thirds of its
// notes over every phase (one take alone can be none); a wide vibrato
// centred on the note is not judged rather than called off; a glide onto
// the note is judged; no verdict rests on one frame; a frame out of order
// changes nothing; a wide vibrato keeps its median at 16 frames a second;
// and under 4 frames a second the take is not judged.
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
/**
 * A whole phrase sung with `pick(i, t)` → MIDI (null = silent), first note at
 * `start`, on an output `delay` s slow (a desktop's 20 ms by default). The
 * singer's note i is `pick(i)` from note i's start for one note.
 */
function take(ph, pick, { start = 10, delay = 0.02, floor = null, db = () => -20 } = {}) {
  const tk = H.newTake(ph, start, delay, floor);
  sing(tk, start - 1, start + ph.n * NOTE + 1, (t) => {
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

test("each note's window opens 0.15 s after the note is heard and closes when the next one is heard", () => {
  // The delay is the output's own (output + base latency), capped at 0.35 s
  assert.ok(Math.abs(H.latencyOf({ outputLatency: 0.02, baseLatency: 0.01 }) - 0.03) < 1e-9);
  assert.equal(H.latencyOf({}), 0);
  assert.equal(H.latencyOf({ outputLatency: NaN, baseLatency: undefined }), 0);
  assert.equal(H.latencyOf({ outputLatency: -1 }), 0);
  assert.ok(Math.abs(H.latencyOf({ outputLatency: 2 }) - 0.35) < 1e-9, "a 2 s report (broken or Bluetooth) is taken as 0.35 s");
  // Desktop, 20 ms: [t + 0.17, t + 0.82]
  const w = H.windows(H.phrase(0, 48), 10, 0.02);
  assert.equal(w.length, 8);
  assert.ok(Math.abs(w[0].a - 10.17) < 1e-9 && Math.abs(w[0].b - 10.82) < 1e-9);
  assert.ok(Math.abs(w[1].a - 10.97) < 1e-9 && Math.abs(w[1].b - 11.62) < 1e-9);
  assert.ok(Math.abs(w[7].a - 15.77) < 1e-9 && Math.abs(w[7].b - 16.42) < 1e-9);
  same([w[3].harm, w[3].mel], [52, 55]);
  // A slow output, 0.3 s: the same 0.65 s, later at both ends
  const bt = H.windows(H.phrase(0, 48), 10, 0.3);
  assert.ok(Math.abs(bt[0].a - 10.45) < 1e-9 && Math.abs(bt[0].b - 11.1) < 1e-9);
  // The take is judged only once its last window has closed
  const tk = H.newTake(H.phrase(2, 48), 10, 0.3, null);
  assert.equal(H.takeDone(tk, 14.09), false);
  assert.equal(H.takeDone(tk, 14.3), true);
  assert.equal(H.takeDone(tk, NaN), false);
  assert.equal(H.takeDone(null, 20), false);
});

test("a slow (Bluetooth) output: a singer in time with the melody as heard keeps every note; a window that ignored the delay would drop them", () => {
  const ph = H.phrase(0, 48);
  // The melody reaches the ear 0.3 s late; the singer moves to each note of the line 0.2 s after hearing it
  // and stops when the last melody note is heard ending
  const sung = (t) => {
    const k = Math.floor((t - 10 - 0.5) / NOTE);
    if (k < 0 || t >= 10 + ph.n * NOTE + 0.3) return null;
    return ph.harmony[Math.min(k, ph.n - 1)];
  };
  const singAt = (delay) => {
    const tk = H.newTake(ph, 10, delay, null);
    sing(tk, 9, 10 + ph.n * NOTE + 1, sung);
    return H.judge(tk);
  };
  assert.equal(singAt(0.3).ok, 8, "the windows follow the delay");
  // Control: the same singer judged on windows that assume no delay misses the notes where the line moves
  const noDelay = singAt(0);
  assert.ok(noDelay.ok <= 4, `no delay: ${noDelay.ok} of 8`);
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

test("not octave-folded: your line an octave up (a sixth above the melody) or down is another line, said as such with its direction", () => {
  const ph = H.phrase(0, 48);
  for (const [shift, oct] of [[12, 1], [-12, -1], [24, 1]]) {
    const r = H.judge(take(ph, (i) => ph.harmony[i] + shift));
    assert.equal(r.outcome, "scored", `octave ${shift}: sung, so a result`);
    assert.equal(r.ok, 0, `octave ${shift}`);
    assert.equal(r.melody, 0, `octave ${shift}`);
    assert.equal(r.octave, 8, `octave ${shift}`);
    same(r.notes.map((n) => [n.verdict, n.oct]), Array(8).fill(["octave", oct]));
  }
  // Control: a line a tone off is not "your line in another octave", it is off pitch
  const tone = H.judge(take(ph, (i) => ph.harmony[i] + 2));
  assert.equal(tone.octave, 0);
  same(tone.notes.map((n) => n.verdict), Array(8).fill("miss"));
  // Control: an octave slip on two notes only says those two
  const two = H.judge(take(ph, (i) => ph.harmony[i] + (i === 2 || i === 5 ? 12 : 0)));
  same(two.notes.map((n) => n.verdict), ["ok", "ok", "octave", "ok", "ok", "octave", "ok", "ok"]);
});

test("a wide vibrato centred on your note counts (it is heard at its centre); one centred off the note, or a slow drift, does not", () => {
  const ph = H.phrase(0, 48);
  const vib = (centre, cents, hz) => (i, t) => ph.harmony[i] + (centre + cents * Math.sin(2 * Math.PI * hz * t)) / 100;
  for (const hz of [4.5, 5.5, 7]) {
    for (const cents of [70, 100]) assert.equal(H.judge(take(ph, vib(0, cents, hz))).ok, 8, `±${cents} cents at ${hz} Hz, centred`);
    // A narrower vibrato centred 55 cents sharp: the centre is off, so the note is
    const sharp = H.judge(take(ph, vib(55, 30, hz)));
    assert.equal(sharp.ok, 0, `±30 cents at ${hz} Hz centred +55`);
    same(sharp.notes.map((n) => n.dir), Array(8).fill(1));
  }
  // A drift of ±100 cents over a second is not vibrato: the pitch really leaves the note
  assert.ok(H.judge(take(ph, vib(0, 100, 1.2))).ok <= 1);
});

test("the smoothing bridges a detector dropout of a frame but not a breath: a re-entry off pitch gets no credit from the note before", () => {
  const ph = H.phrase(0, 48);
  // A ±80-cent vibrato whose detector drops every fourth frame (unvoiced): still judged at its centre
  let f = 0;
  const drop = H.judge(take(ph, (i, t) => (f++ % 4 === 3 ? null : ph.harmony[i] + 0.8 * Math.sin(2 * Math.PI * 5.5 * t))));
  assert.equal(drop.ok, 8, "dropped frames do not break the vibrato's median");
  // In tune for 0.30 s of each window (under the 0.325 s needed), an 80 ms breath, then back 60 cents flat
  const breath = H.judge(
    take(ph, (i, t) => {
      const into = t - (10 + i * NOTE + 0.17);
      if (into < 0.3) return ph.harmony[i];
      return into < 0.38 ? null : ph.harmony[i] - 0.6;
    })
  );
  assert.equal(breath.ok, 0, "the in-tune part before the breath does not vote for the flat part after it");
  same(breath.notes.map((n) => n.verdict), Array(8).fill("short"));
  // Control: the same singer back in tune after the breath passes
  const back = H.judge(take(ph, (i, t) => (t - (10 + i * NOTE + 0.17) < 0.3 || t - (10 + i * NOTE + 0.17) >= 0.38 ? ph.harmony[i] : null)));
  assert.equal(back.ok, 8);
});

test("in tune but late: the note is 'short' (too briefly), never called off pitch; one sung 60 cents flat is off, and low", () => {
  const ph = H.phrase(0, 48);
  // Each note found 0.35 s into its window and held to the note's end: 0.28 s in tune, under the 0.325 s needed
  const late = H.judge(take(ph, (i, t) => (t - (10 + i * NOTE + 0.17) >= 0.35 ? ph.harmony[i] : null)));
  assert.equal(late.outcome, "scored");
  assert.equal(late.ok, 0);
  same(late.notes.map((n) => [n.verdict, n.dir]), Array(8).fill(["short", 0]));
  // Control: the same lateness on a note 60 cents flat is off pitch, with its direction
  const flat = H.judge(take(ph, (i, t) => (t - (10 + i * NOTE + 0.17) >= 0.35 ? ph.harmony[i] - 0.6 : null)));
  same(flat.notes.map((n) => [n.verdict, n.dir]), Array(8).fill(["miss", -1]));
  // Control: found late but searching through other notes first is off pitch, not short
  const hunt = H.judge(take(ph, (i, t) => (t - (10 + i * NOTE + 0.17) >= 0.35 ? ph.harmony[i] : ph.harmony[i] + 2)));
  assert.equal(hunt.short, 0);
  assert.equal(hunt.miss, 8);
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
  // Each window is 0.65 s, so half is 0.325 s. The singer starts each note as it is heard (`delay` late)
  // and holds it until `sec` into the note's window, then is silent
  const held = (sec, delay = 0.02) => {
    const tk = H.newTake(ph, 10, delay, null);
    sing(tk, 9, 10 + ph.n * NOTE + 1, (t) => {
      const i = idxAt(t - delay, 10, ph.n);
      return i >= 0 && t - (10 + i * NOTE + delay + 0.15) < sec ? ph.harmony[i] : null;
    });
    return H.judge(tk);
  };
  assert.equal(held(0.28).ok, 0, "0.28 s of a 0.65 s window is under half");
  assert.equal(held(0.37).ok, 5, "0.37 s of a 0.65 s window is over half");
  // The same on a slow output: the window moves, its length does not
  assert.equal(held(0.28, 0.3).ok, 0);
  assert.equal(held(0.37, 0.3).ok, 5);
  // A shorter window (a faster tempo) is held to 250 ms even where half of it is less
  assert.equal(H.need({ a: 0, b: 0.4 }), 0.25, "0.25 s, not half of 0.4 s");
  assert.ok(Math.abs(H.need({ a: 0, b: 0.65 }) - 0.325) < 1e-9, "half of 0.65 s");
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
  const tk = H.newTake(ph, 10, 0.02, null);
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
  const tk = H.newTake(ph, 10, 0.02, null);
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
  assert.equal(r.why, "quiet");
  const t = H.tally({ scored: 0, ok: 0, melody: 0, notes: 0 }, r);
  same(t, { scored: 0, ok: 0, melody: 0, notes: 0, sparse: 0 });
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
  same(t, { scored: 3, ok: 16, melody: 4, notes: 20, sparse: 0 });
  const p = H.stopPatches(t);
  same(Object.keys(p), ["harmonyNotes"]);
  assert.equal(p.harmonyNotes, 16);
  // A take whose step 3 was all wrong still measured: 0, never the learner's own rating
  same(H.stopPatches(H.tally(undefined, { outcome: "scored", ok: 0, melody: 8, n: 8 })), { harmonyNotes: 0 });
  same(H.stopPatches(undefined), {});
});

/* —— A busy phone: few frames a second ——
 *
 * The practice engine analyses one frame per animation frame, so a phone
 * busy elsewhere sends 5–8 a second. The lesson keeps its own clock (the
 * frames' audio-clock times), and each frame stands for the wall time since
 * the one before, at most 0.25 s. Frame times below are exact multiples of
 * the step from a phase (no drift), at eight phases, so a result cannot
 * hang on where the frames happen to fall.
 */

const PHASES = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875];
/** Frame times `fps` a second from `start - 1` to the phrase's end + 1 s, the first `phase` of a step in. */
function grid(ph, fps, phase, start = 10) {
  const out = [];
  for (let n = 0; ; n++) {
    const t = start - 1 + (phase + n) / fps;
    if (t >= start + ph.n * NOTE + 1) return out;
    out.push(t);
  }
}
/** A take fed at `times` (audio clock s); `pick(i, t, n)` is the pitch of note i at t, frame n (null = silent). */
function takeTimes(ph, times, pick, { start = 10, delay = 0.02, floor = null, db = () => -20 } = {}) {
  const tk = H.newTake(ph, start, delay, floor);
  times.forEach((t, n) => {
    const i = idxAt(t, start, ph.n);
    H.feed(tk, { tc: t, midi: i < 0 ? null : pick(i, t, n), db: db(t) });
  });
  return H.judge(tk);
}
/** The same at `fps` frames a second, at phase `phase`. */
const takeAt = (ph, pick, fps, phase, opts) => takeTimes(ph, grid(ph, fps, phase, opts && opts.start), pick, opts);
/** Where note i's window opens on a 20 ms desktop output: the note at 10 + 0.8 i, heard 0.02 s late, + 0.15 s. */
const opens = (i) => 10 + i * NOTE + 0.17;
/** Every phrase at every phase: `check(r, label)` for each take. */
function everyTake(fpsList, pick, check, opts) {
  for (const fps of fpsList)
    for (let k = 0; k < 3; k++) {
      const ph = H.phrase(k, 48);
      for (const phase of PHASES) check(takeAt(ph, pick(ph), fps, phase, opts), `${fps} fps, phrase ${k + 1}, phase ${phase}`, ph);
    }
}

test("a busy phone (5–16 frames a second): your line sung in tune counts every note, as at 60; a 50 ms-a-frame clock read it as too brief", () => {
  everyTake([5, 6, 8, 12, 16], (ph) => (i) => ph.harmony[i], (r, at, ph) => {
    assert.equal(r.outcome, "scored", at);
    assert.equal(r.ok, ph.n, `${at}: ${r.notes.map((n) => n.verdict)}`);
  });
  // A singer who reaches each note 0.2 s after hearing it (the note before until then), with a ±10-cent vibrato.
  // At 5 a second a note's window holds three or four frames: one may be lost where the note was reached
  const human = (ph) => (i, t) => {
    const before = i > 0 && t - (10 + i * NOTE + 0.02) < 0.2;
    return (before ? ph.harmony[i - 1] : ph.harmony[i]) + 0.1 * Math.sin(2 * Math.PI * 5.5 * t);
  };
  everyTake([5], human, (r, at, ph) => assert.ok(r.outcome === "scored" && r.ok >= ph.n - 1, `${at}: ${r.ok} of ${ph.n}`));
  everyTake([6, 8, 12, 16], human, (r, at, ph) => assert.equal(r.ok, ph.n, at));
});

test("a busy phone: a note's time in tune is never more than was sung in its window, and at most two frame steps less", () => {
  // Phrase 3 has no repeated note, so what is sung in a window is note i's alone. Held from the note's
  // start until `sec` into its window: `sec` in tune there. Found `late` s into the window and held to the
  // note's end (0.02 s before the window closes): 0.63 − late
  const ph = H.phrase(2, 48);
  const held = (sec) => (i, t) => (t - opens(i) < sec ? ph.harmony[i] : null);
  const late = (sec) => (i, t) => (t - opens(i) >= sec ? ph.harmony[i] : null);
  const cases = [...[0.2, 0.3, 0.4, 0.5].map((s) => [`held ${s}`, held(s), s]), ...[0.1, 0.25, 0.35].map((s) => [`late ${s}`, late(s), 0.63 - s])];
  for (const [name, pick, sung] of cases) {
    // Control: at 60 frames a second the count is the time sung, to two frames
    takeAt(ph, pick, 60, 0).notes.forEach((n) => assert.ok(Math.abs(n.inSec - sung) <= 0.034, `${name} at 60: ${n.inSec}`));
    for (const fps of [5, 6, 8])
      for (const phase of PHASES)
        takeAt(ph, pick, fps, phase).notes.forEach((n) => {
          const at = `${name}, ${fps} fps, phase ${phase}, note ${n.i + 1}: ${n.inSec.toFixed(3)} s for ${sung} s sung`;
          assert.ok(n.inSec <= sung + 1e-9, `never more than sung (${at})`);
          assert.ok(n.inSec >= sung - 2 / fps - 1e-9, `at most two steps less (${at})`);
        });
  }
});

test("a busy phone: the lesson's wrong singers keep their 60-frame verdict, and the near misses never pass", () => {
  const every = (v) => (r, at, ph) => same(r.notes.map((n) => n.verdict), Array(ph.n).fill(v), at);
  everyTake([5, 8], (ph) => (i) => ph.melody[i], every("melody"));
  everyTake([5, 8], (ph) => (i) => ph.harmony[i] + 12, (r, at, ph) => same(r.notes.map((n) => [n.verdict, n.oct]), Array(ph.n).fill(["octave", 1]), at));
  everyTake([5, 8], (ph) => (i) => ph.harmony[i] - 12, (r, at, ph) => same(r.notes.map((n) => [n.verdict, n.oct]), Array(ph.n).fill(["octave", -1]), at));
  everyTake([5, 8], (ph) => (i) => ph.harmony[i] + 2, every("miss"));
  everyTake([5, 8], (ph) => (i) => ph.harmony[i] + 0.45, every("miss"));
  everyTake([5, 8], (ph) => (i) => ph.harmony[i] - 0.6, (r, at, ph) => same(r.notes.map((n) => [n.verdict, n.dir]), Array(ph.n).fill(["miss", -1]), at));
  everyTake([5, 8], () => () => null, (r, at) => assert.equal(r.outcome, "unheard", at));
  // The speaker's melody heard quietly: not a slip, and not you
  everyTake([5, 8], (ph) => (i) => ph.melody[i], (r, at) => assert.deepEqual([r.outcome, r.melody, r.quiet], ["unheard", 0, r.n], at), { floor: -30, db: () => -34 });
  // Within a frame step of the rule, 5–8 frames a second may say "short", "off" or "not heard" where 60
  // says one of them, but never "in tune": found 0.35 s late (0.28 s in tune), held 0.28 s, searching
  // first, or in tune 0.3 s then a breath and back 60 cents flat
  const nearMisses = {
    late: (ph) => (i, t) => (t - opens(i) >= 0.35 ? ph.harmony[i] : null),
    held: (ph) => (i, t) => (t - opens(i) < 0.28 ? ph.harmony[i] : null),
    hunt: (ph) => (i, t) => (t - opens(i) >= 0.35 ? ph.harmony[i] : ph.harmony[i] + 2),
    breath: (ph) => (i, t) => {
      const into = t - opens(i);
      return into < 0.3 ? ph.harmony[i] : into < 0.38 ? null : ph.harmony[i] - 0.6;
    }
  };
  for (const [name, pick] of Object.entries(nearMisses)) {
    // Precondition: each is a miss at 60 frames a second
    assert.equal(H.judge(take(H.phrase(0, 48), pick(H.phrase(0, 48)))).ok, 0, `${name} at 60`);
    everyTake([5, 6, 8], pick, (r, at) => assert.equal(r.ok, 0, `${name}, ${at}: ${r.notes.map((n) => n.verdict)}`));
  }
});

test("a busy phone: no verdict rests on one frame — the frame after a stall, alone on the melody or on your note, is not 'joined the melody' nor 'short'", () => {
  // 5 frames a second, but none for the first 0.4 s of each window (a stall), then one frame 0.36 s into it:
  // what that frame hears lasted 0.12 s (from 0.3 to 0.42 s), silence around it
  const ph = H.phrase(2, 48);
  const into = (t) => Math.min(...ph.harmony.map((_, i) => Math.abs(t - opens(i) - 0.16)));
  const times = [...grid(ph, 5, 0).filter((t) => into(t) >= 0.2), ...ph.harmony.map((_, i) => opens(i) + 0.36)].sort((a, b) => a - b);
  // Precondition: each window's frame really comes after a gap over 0.25 s
  ph.harmony.forEach((_, i) => {
    const k = times.indexOf(opens(i) + 0.36);
    assert.ok(times[k] - times[k - 1] > 0.3, `note ${i + 1}: ${times[k] - times[k - 1]} s since the frame before`);
  });
  const blip = (midiOf) => (i, t) => (t - opens(i) >= 0.3 && t - opens(i) < 0.42 ? midiOf(i) : null);
  for (const [name, midiOf] of [["the melody", (i) => ph.melody[i]], ["your note", (i) => ph.harmony[i]]]) {
    // Control: at 60 frames a second, 0.12 s is under the 250 ms either rule needs
    same(takeAt(ph, blip(midiOf), 60, 0).notes.map((n) => n.verdict), Array(5).fill("quiet"), `${name} at 60`);
    const r = takeTimes(ph, times, blip(midiOf));
    same(r.notes.map((n) => n.verdict), Array(5).fill("quiet"), `${name}: one frame each, after a stall`);
    assert.equal(r.melody, 0);
    assert.equal(r.outcome, "unheard");
  }
});

test("a busy phone: a wide vibrato keeps its median at 16 frames a second (each frame 62 ms apart is one voice, not a breath); a breath still breaks it", () => {
  // ±80 cents at 5.5 Hz centred on the note: 60 counts it (above); at 16 the smoothing once restarted at every frame
  // Judged, too: from 10 frames a second the swing rule is off, and a median of three frames swings across the edge
  everyTake([16], (ph) => (i, t) => ph.harmony[i] + 0.8 * Math.sin(2 * Math.PI * 5.5 * t), (r, at, ph) => same([r.outcome, r.ok], ["scored", ph.n], at));
  // Control: centred 55 cents sharp, it is off
  everyTake([16], (ph) => (i, t) => ph.harmony[i] + 0.55 + 0.3 * Math.sin(2 * Math.PI * 5.5 * t), (r, at) => assert.equal(r.ok, 0, at));
  // Control: in tune 0.3 s, an 80 ms breath (a frame or two unvoiced), back 60 cents flat: the note before lends nothing
  everyTake([16], (ph) => (i, t) => {
    const into = t - opens(i);
    return into < 0.3 ? ph.harmony[i] : into < 0.38 ? null : ph.harmony[i] - 0.6;
  }, (r, at) => assert.equal(r.ok, 0, at));
});

test("under 4 frames a second the take is not judged (a breath and a wrong note fit between two frames); one stall in a 60-frame take is", () => {
  everyTake([3, 3.5], (ph) => (i) => ph.harmony[i], (r, at) => assert.equal(r.outcome, "unheard", at));
  // Control: just over 4 a second, the same singer is scored, every note in tune
  everyTake([4.2], (ph) => (i) => ph.harmony[i], (r, at, ph) => assert.deepEqual([r.outcome, r.ok], ["scored", ph.n], at));
  // A second with no frame at all inside note 3 of a 60-frame take: that note is unheard, the rest count
  const ph = H.phrase(2, 48);
  const r = takeTimes(ph, grid(ph, 60, 0).filter((t) => t < 11.7 || t > 12.7), (i) => ph.harmony[i]);
  assert.equal(r.outcome, "scored");
  same(r.notes.map((n) => n.verdict), ["ok", "ok", "quiet", "ok", "ok"]);
});

test("a busy phone: a voice the frames hear wobbling between your note and the semitone above is sung (off pitch), never 'not heard'", () => {
  // No two frames in a row agree on a note, so no stretch is in tune; the voice is there all along
  everyTake([5, 8], (ph) => (i, t, n) => ph.harmony[i] + (n % 2), (r, at) => {
    assert.equal(r.outcome, "scored", at);
    assert.equal(r.quiet, 0, `${at}: ${r.notes.map((n) => n.verdict)}`);
    assert.equal(r.ok, 0, at);
  });
});

/* —— A busy phone, a vibrato read 5–8 times a second ——
 *
 * A vibrato (4.5–7 Hz) read 5–8 times a second aliases into a slow drift:
 * centred 50 cents sharp with ±30 cents, the frames can read it in tune
 * three in a row. Phones do not tick evenly, so besides the exact grids each
 * case runs at four jittered clocks (each step ±15 % or ±30 %, two seeds).
 * Not covered, and said in the lesson: a vibrato at the frame rate itself
 * (5 Hz read 5 times a second), which every frame reads at one point of its
 * cycle, as a steady tone; those pairs are left out below.
 */

/** A seeded uniform source (mulberry32), so a jittered clock is the same on every run. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Frame times about `fps` a second, each step `1/fps` × (1 ± `jitter`), over the same span as grid(). */
function shaky(ph, fps, phase, jitter, seed, start = 10) {
  const r = seeded(seed);
  const out = [];
  for (let t = start - 1 + phase / fps; t < start + ph.n * NOTE + 1; t += (1 + jitter * (2 * r() - 1)) / fps) out.push(t);
  return out;
}
const SHAKES = [[0.15, 1], [0.15, 2], [0.3, 1], [0.3, 2]];
/** Every clock for every phrase at `fps`: the exact grids at each phase, then the jittered ones. */
function clocks(fps) {
  const out = [];
  for (let k = 0; k < 3; k++) {
    const ph = H.phrase(k, 48);
    for (const phase of PHASES) out.push({ ph, times: grid(ph, fps, phase), at: `phrase ${k + 1}, phase ${phase}`, exact: true });
    for (const phase of PHASES)
      for (const [j, s] of SHAKES) out.push({ ph, times: shaky(ph, fps, phase, j, 7 * s + k), at: `phrase ${k + 1}, phase ${phase}, ±${j * 100} % seed ${s}`, exact: false });
  }
  return out;
}
/** The notes in tune a take adds to the lesson's count: none when it is not judged. */
const counted = (r) => (r.outcome === "scored" ? r.ok : 0);
/** Sung pitch: the note + `off` semitones, with a vibrato of ±`depth` semitones at `hz`. */
const vibrato = (off, depth, hz) => (ph) => (i, t) => ph.harmony[i] + off + depth * Math.sin(2 * Math.PI * hz * t);
/** The most frames in a row in note i's window whose own pitch (unsmoothed) lies within ±40 cents of the note. */
function inTuneRun(ph, times, pick, i) {
  let run = 0;
  let best = 0;
  for (const t of times) {
    if (t < opens(i) || t >= opens(i) + 0.65) continue;
    run = Math.abs(pick(i, t) - ph.harmony[i]) <= 0.4 ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

test("a busy phone (5–7 frames a second): a vibrato centred off the note is never in tune on an even clock, and on a jittered one at most once in a hundred notes", () => {
  for (const [off, depth] of [[0.5, 0.3], [-0.55, 0.3], [0.45, 0.2]])
    for (const hz of [5, 5.5, 6]) {
      const pickOf = vibrato(off, depth, hz);
      // Control: at 60 frames a second every note is off, and the take is scored
      for (let k = 0; k < 3; k++) {
        const ph = H.phrase(k, 48);
        const r = takeAt(ph, pickOf(ph), 60, 0);
        assert.equal(r.outcome, "scored");
        same(r.notes.map((n) => n.verdict), Array(ph.n).fill("miss"), `${off}±${depth} at ${hz} Hz, 60 a second`);
      }
      for (const fps of [5, 6, 7]) {
        if (hz === fps) continue;
        const name = `${off * 100}±${depth * 100} cents at ${hz} Hz, ${fps} a second`;
        let runs = 0;
        let ok = 0;
        let notes = 0;
        for (const { ph, times, at, exact } of clocks(fps)) {
          const r = takeTimes(ph, times, pickOf(ph));
          ph.harmony.forEach((_, i) => (runs += inTuneRun(ph, times, pickOf(ph), i) >= 3 ? 1 : 0));
          if (exact) assert.equal(counted(r), 0, `${name}, ${at}: ${r.notes.map((n) => n.verdict)}`);
          else {
            ok += counted(r);
            notes += r.n;
          }
        }
        // Precondition: the frames really read it in tune three in a row somewhere (in 3 to 217 of the 1,000 windows)
        assert.ok(runs >= 3, `${name}: only ${runs} windows with three frames in tune in a row`);
        assert.ok(ok <= 0.01 * notes, `${name}: ${ok} of ${notes} notes in tune on the jittered clocks`);
      }
    }
});

/*
 * About 10 frames a second (the browser's "10" is 9.6) the swing rule is on or
 * off with each take's jitter, and a vibrato centred off the note is read by
 * a median of two frames: which notes read "off ↑" and which "in tune, too
 * briefly" depends on where the frames fall in its cycle. On one take it can
 * be none of 8 told "↑" (a 5 Hz vibrato read 10 times a second, every frame on
 * the same two points of its cycle), so a take's count is no test; the share
 * over every phase and the jittered clocks is (CI runs 50721100676 and
 * 50721181912: the browser test that wanted 6 of 8 off was red on 4 of 100
 * takes, before and after the change it was first blamed on).
 */
test("about 10 frames a second (9–11): a vibrato centred 45–50 cents off the note is judged on most takes, never called the other way, never in tune on an even clock, and told its side on two thirds of its notes or more", () => {
  for (const [off, depth] of [[0.5, 0.3], [-0.5, 0.3], [0.45, 0.2]])
    for (const hz of [5, 5.5, 6]) {
      const pickOf = vibrato(off, depth, hz);
      for (const fps of [9, 9.6, 10, 11]) {
        const name = `${off * 100}±${depth * 100} cents at ${hz} Hz, ${fps} a second`;
        let takes = 0;
        let judged = 0;
        let notes = 0;
        let told = 0;
        let ok = 0;
        let shaken = 0;
        for (const { ph, times, at, exact } of clocks(fps)) {
          const r = takeTimes(ph, times, pickOf(ph));
          const arrows = r.notes.map((n) => n.dir);
          assert.ok(!arrows.includes(-Math.sign(off)), `${name}, ${at}: the other way on ${r.notes.map((n) => `${n.verdict} ${n.cents} c`)}`);
          takes += 1;
          if (r.outcome !== "scored") continue;
          judged += 1;
          notes += r.n;
          told += r.notes.filter((n) => n.verdict === "miss" && n.dir === Math.sign(off)).length;
          if (exact) assert.equal(r.ok, 0, `${name}, ${at}: in tune on ${r.notes.map((n) => n.verdict)}`);
          else {
            ok += r.ok;
            shaken += r.n;
          }
        }
        // Wrong (the swing rule on a take with no note in tune): not judged; 87 % and more of the takes are
        assert.ok(judged >= 0.8 * takes, `${name}: judged ${judged} of ${takes} takes`);
        assert.ok(ok <= 0.01 * shaken, `${name}: ${ok} of ${shaken} notes in tune on the jittered clocks`);
        // Wrong ("short" for a note whose centre is off, with little credited off it between sparse frames): told
        // its side on 31 % of notes; the lesson tells 71 % and more
        assert.ok(told >= (2 / 3) * notes, `${name}: told its side on ${told} of ${notes} notes`);
      }
    }
});

test("a busy phone (5–8 frames a second): a wide vibrato centred on the note (±50 or ±80 cents) is not judged, rather than called off pitch (on a jittered clock, on at most one note in a hundred)", () => {
  for (const depth of [0.5, 0.8])
    for (const hz of [5, 5.5, 6]) {
      const pickOf = vibrato(0, depth, hz);
      // Control: at 60 frames a second every note is in tune
      for (let k = 0; k < 3; k++) {
        const ph = H.phrase(k, 48);
        assert.equal(takeAt(ph, pickOf(ph), 60, 0).ok, ph.n, `±${depth * 100} at ${hz} Hz, 60 a second`);
      }
      for (const fps of [5, 6, 7, 8]) {
        if (hz === fps) continue;
        let outside = 0;
        let off = 0;
        let notes = 0;
        for (const { ph, times, at, exact } of clocks(fps)) {
          const r = takeTimes(ph, times, pickOf(ph));
          outside += times.filter((t) => Math.abs(depth * Math.sin(2 * Math.PI * hz * t)) > 0.4).length;
          const misses = r.notes.filter((n) => n.verdict === "miss").map((n) => `${n.i + 1} (${n.cents} c)`);
          notes += r.n;
          off += r.outcome === "scored" ? misses.length : 0;
          if (exact) assert.ok(r.outcome === "unheard" || misses.length === 0, `±${depth * 100} at ${hz} Hz, ${fps} a second, ${at}: 'off' on notes ${misses}`);
        }
        // On a jittered clock a note's three or four frames can all fall on one side of the vibrato, and with no
        // second frame crossing the band's edge in the take, that note is called off: 0–5 of 800 notes
        assert.ok(off <= 0.01 * notes, `±${depth * 100} at ${hz} Hz, ${fps} a second: 'off' on ${off} of ${notes} notes`);
        // Precondition: many frames read the voice outside the band on its own pitch
        assert.ok(outside > 1000, `±${depth * 100} at ${hz} Hz, ${fps} a second: ${outside} frames outside`);
      }
    }
});

/** The frames of `times` in note `i`'s window while the singer is on it (up to the next note's start), in order. */
const onNote = (times, i) => times.filter((t) => t >= opens(i) && t < 10 + (i + 1) * NOTE);
/** Steady on every note, but the frames at `bent` (audio-clock times) read `cents` off it. */
const bentAt = (bent, cents) => (ph) => (i, t) => ph.harmony[i] + (bent.includes(t) ? cents / 100 : 0);

test("a busy phone (5–8 frames a second): one frame just outside the band neither withholds the take nor calls its note off; two frames crossing it withhold the take", () => {
  for (const cents of [60, -50]) {
    // Control: at 60 frames a second the median outvotes one frame, every note in tune
    for (let k = 0; k < 3; k++) {
      const ph = H.phrase(k, 48);
      const times = grid(ph, 60, 0);
      const f = onNote(times, 2);
      const r = takeTimes(ph, times, bentAt([f[f.length >> 1]], cents)(ph));
      same([r.outcome, r.ok], ["scored", ph.n], `${cents} c, phrase ${k + 1} at 60`);
    }
    for (const fps of [5, 6, 8]) {
      let shortNote3 = 0;
      let takes = 0;
      const all = clocks(fps);
      for (const { ph, times, at, exact } of all) {
        // Note 3's middle frame, with a frame on the note before it and after it: a clock that gives the note
        // only two frames (a jittered one at 5 a second) has no middle, and is left out (counted below)
        const f = onNote(times, 2);
        const k = f.length >> 1;
        if (f.length < 3) continue;
        takes += 1;
        const r = takeTimes(ph, times, bentAt([f[k]], cents)(ph));
        const v = r.notes.map((n) => n.verdict);
        // Wrong (any one frame crossing withholds the take): "unheard" on every take at 5–7 frames a second
        assert.equal(r.outcome, "scored", `${cents} c once, ${fps} a second, ${at}`);
        // Wrong (a note with no evidence off it called off): note 3 "off" with its median in the band
        assert.equal(v.filter((x) => x === "miss").length, 0, `${cents} c once, ${fps} a second, ${at}: ${v}`);
        assert.ok(r.ok >= ph.n - 1, `${cents} c once, ${fps} a second, ${at}: ${v}`);
        shortNote3 += v[2] === "short" ? 1 : 0;
        // Control: two frames crossing the edge (the middle one and the next) withhold the take as too sparse to
        // judge, and never call it off. On an even clock: a jittered one at 8 a second can bring three frames
        // within 0.2 s, whose median outvotes the first bent one, so one crossing is seen
        if (!exact) continue;
        const two = takeTimes(ph, times, bentAt([f[k], f[k + 1]], cents)(ph));
        same([two.outcome, two.why], ["unheard", "sparse"], `${cents} c twice, ${fps} a second, ${at}: ${two.notes.map((n) => n.verdict)}`);
      }
      // Stated cost: under 10 a second the bent frame leaves note 3 too few frames that agree, "short" on many takes
      assert.ok(shortNote3 > 0, `${cents} c, ${fps} a second: note 3 never short`);
      assert.ok(takes >= 0.9 * all.length, `${cents} c, ${fps} a second: only ${takes} of ${all.length} clocks give note 3 a middle frame`);
    }
  }
  // Control for "no evidence": at 60 a second, a singer who hunts a whole tone sharp for 0.35 s and then finds
  // the note is off (0.35 s heard off it), though the pitches kept near the note have their median in the band
  const ph = H.phrase(0, 48);
  const hunt = takeAt(ph, (i, t) => (t - opens(i) >= 0.35 ? ph.harmony[i] : ph.harmony[i] + 2), 60, 0);
  same(hunt.notes.map((n) => n.verdict), Array(ph.n).fill("miss"));
  assert.ok(hunt.notes.every((n) => Math.abs(n.cents) <= 40), `medians ${hunt.notes.map((n) => n.cents)}`);
});

test("a busy phone (5 frames a second): a glitch on a note's last frame and the next note's first are two sounds, not 0.2 s of one off pitch", () => {
  // Phrase 1, note 3 (D3) then E3, a whole tone up: at 5 a second note 3's window holds frames at 0.03, 0.23
  // and 0.43 s on D3, then the first of E3 (the window closes 20 ms after E3 is heard). The one at 0.43 s reads
  // 60 cents sharp
  const ph = H.phrase(0, 48);
  const times = grid(ph, 5, 0);
  const f = onNote(times, 2);
  const last = f[f.length - 1];
  const r = takeTimes(ph, times, bentAt([last], 60)(ph));
  // Precondition: the frame after the bent one falls in note 3's window, on the next note
  const after = times[times.indexOf(last) + 1];
  assert.ok(after < opens(2) + 0.65 && after >= 10 + 3 * NOTE, `the next frame at ${after}`);
  // Wrong (both "other", so the stretch between them credited to "other"): note 3 off, 0.2 s heard off it
  same([r.outcome, r.notes[2].verdict], ["scored", "short"]);
  // Stated limit: before a step of a semitone (phrase 2, B2 then C3) the two read within twice the band of each
  // other, one sound 60–100 cents sharp, and the note is off
  const ph2 = H.phrase(1, 48);
  const times2 = grid(ph2, 5, 0);
  const f2 = onNote(times2, 2);
  const r2 = takeTimes(ph2, times2, bentAt([f2[f2.length - 1]], 60)(ph2));
  same([r2.outcome, r2.notes[2].verdict], ["scored", "miss"]);
});

test("from 12 frames a second the swing rule is off: a wide vibrato centred on the note, or a 0.1 s overshoot at each onset, is judged on every take", () => {
  // At 12 a second the last 0.2 s holds two or three frames: the median follows a wide vibrato across the band's
  // edge and back, as the swing rule would read it, though the voice is centred on the note
  const overshoot = (ph) => (i, t) => ph.harmony[i] + (t - (10 + i * NOTE + 0.02) > 0.2 && t - (10 + i * NOTE + 0.02) < 0.3 ? 0.5 : 0);
  for (const [name, pickOf, least] of [["±50 cents at 5.5 Hz", vibrato(0, 0.5, 5.5), 0.7], ["overshoot", overshoot, 0.95]])
    for (const fps of [12, 16]) {
      let ok = 0;
      let notes = 0;
      for (const { ph, times, at } of clocks(fps)) {
        const r = takeTimes(ph, times, pickOf(ph));
        // Wrong (the swing rule at any rate): "unheard" on nearly every take of the vibrato at 12 a second
        assert.equal(r.outcome, "scored", `${name}, ${fps} a second, ${at}: ${r.notes.map((n) => `${n.verdict} ${n.cents}`)}`);
        ok += r.ok;
        notes += r.n;
      }
      assert.ok(ok >= least * notes, `${name}, ${fps} a second: ${ok} of ${notes} in tune`);
    }
});

/** A uniform pair from `r` into a standard normal draw (Box–Muller). */
const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

test("a busy phone (5–8 frames a second): a singer 45 cents sharp or 50 flat, with a real voice's scatter, hears '↑' or '↓' as at 60, and is never in tune", () => {
  for (const [off, sd] of [[0.45, 0.05], [-0.5, 0.1]]) {
    const dir = Math.sign(off);
    let seed = 1;
    const pickOf = (ph) => {
      const r = seeded(seed++);
      return (i) => ph.harmony[i] + off + sd * gauss(r);
    };
    // Control: at 60 frames a second every note is off, with its arrow
    for (let k = 0; k < 3; k++) {
      const ph = H.phrase(k, 48);
      const r = takeAt(ph, pickOf(ph), 60, 0);
      same(r.notes.map((n) => [n.verdict, n.dir]), Array(ph.n).fill(["miss", dir]), `${off * 100} c at 60`);
    }
    for (const fps of [5, 6, 8]) {
      let takes = 0;
      let scored = 0;
      let ok = 0;
      let notes = 0;
      let arrowed = 0;
      let crossed = 0;
      for (const { ph, times } of clocks(fps)) {
        const r = takeTimes(ph, times, pickOf(ph));
        takes += 1;
        ok += counted(r);
        // Precondition: the frames saw the voice cross the band's edge (else nothing was asked of the swing rule)
        crossed += r.notes.some((n) => n.verdict !== "miss") || r.outcome !== "scored" ? 1 : 0;
        if (r.outcome !== "scored") continue;
        scored += 1;
        notes += r.n;
        arrowed += r.notes.filter((n) => n.verdict === "miss" && n.dir === dir).length;
      }
      const at = `${off * 100} c ±${sd * 100}, ${fps} a second: ${scored} of ${takes} takes judged, ${arrowed} of ${notes} notes off with the arrow, ${ok} in tune`;
      assert.equal(ok, 0, at);
      // Wrong (the swing rule on a take with no note in tune): 64–100 % of these takes not judged at 5–8 a second
      assert.ok(scored >= 0.9 * takes, at);
      assert.ok(arrowed >= 0.85 * notes, at);
      assert.ok(crossed > 0, `${at}: precondition, no take seen near the edge`);
    }
  }
});

test("a take too sparse to judge says so, and is asked for once more; then it is left uncounted and the lesson moves on, and Stop says why nothing was measured", () => {
  const ph = H.phrase(0, 48);
  // 3 frames a second (each step a stall): your line sung right, not judged, for the device
  const sparse = takeAt(ph, (i) => ph.harmony[i], 3, 0);
  same([sparse.outcome, sparse.why], ["unheard", "sparse"]);
  // Control: silence at 60 a second is "quiet", with the old words
  const quiet = H.judge(take(ph, () => null));
  same([quiet.outcome, quiet.why], ["unheard", "quiet"]);
  same(H.resultPair(quiet, 0), ["No te oí lo bastante: otra vez, tú solo.", "I didn't hear enough: once more, on your own."]);
  // Wrong: "I didn't hear enough" (sing louder) to a learner who was heard
  same(H.resultPair(sparse, 1), ["Este dispositivo mide tu voz pocas veces por segundo y no pude juzgar la frase: cierra otras apps o pestañas y cántala otra vez.", "This device reads your voice too few times a second to judge the phrase: close other apps or tabs and sing it again."]);
  same(H.resultPair(sparse, 2), ["Este dispositivo mide tu voz pocas veces por segundo y no pude juzgar la frase: queda sin contar y seguimos.", "This device reads your voice too few times a second to judge the phrase: it stays uncounted and we move on."]);
  // The first is asked for again; the second in a row moves on (the last phrase to How was it?)
  assert.equal(H.afterResult(0, sparse.outcome, 1), "again");
  assert.equal(H.afterResult(0, sparse.outcome, 2), "next");
  assert.equal(H.afterResult(2, sparse.outcome, 2), "rate");
  // Control: a quiet take is asked for again whatever came before (the lesson keeps 0 in a row for it)
  assert.equal(H.afterResult(0, quiet.outcome, 0), "again");
  let t = H.tally(H.tally(undefined, sparse), sparse);
  same(t, { scored: 0, ok: 0, melody: 0, notes: 0, sparse: 2 });
  same(H.stopPatches(t), {});
  const none = ["Sin notas medidas: este dispositivo midió tu voz pocas veces por segundo para juzgarla.", "No notes measured: this device read your voice too few times a second to judge it."];
  same(H.summaryPair(t), none);
  same(H.reviewPairs(t, false), [none]);
  // Control: once a phrase is measured, Stop says the count, not the device
  t = H.tally(t, { outcome: "scored", ok: 5, melody: 0, n: 8 });
  same(H.summaryPair(t), ["5 de 8 notas de tu línea afinadas (aprox.)", "5 of 8 notes of your line in tune (approx.)"]);
  // Each new text whole in each language, through the checker the control above showed can see a mixed pair
  const pairs = [H.resultPair(sparse, 1), H.resultPair(sparse, 2), none];
  assert.deepEqual(pairs.map((p) => mixed(plain(p))).filter(Boolean), []);
});

test("a busy phone (5–8 frames a second): a singer who glides onto each note, or sings it 20 cents off, is judged — the way into a note is not a swing", () => {
  // The note before held until `t0` s after this one is heard, then a straight glide of `g` s onto it (+`off`
  // semitones), with a ±10-cent vibrato: the frames see the glide's last steps just outside the band
  const glide = (t0, g, off) => (ph) => (i, t) => {
    const s = t - (10 + i * NOTE + 0.02);
    const to = ph.harmony[i] + off;
    const from = i > 0 ? ph.harmony[i - 1] + off : to;
    const at = s <= t0 ? from : s >= t0 + g ? to : from + ((to - from) * (s - t0)) / g;
    return at + 0.1 * Math.sin(2 * Math.PI * 5.5 * t);
  };
  const singers = { glide: glide(0.15, 0.1, 0), slow: glide(0.12, 0.2, 0), sharp: glide(0.15, 0.1, 0.2), flat: glide(0.15, 0.12, -0.2) };
  for (const [name, pickOf] of Object.entries(singers))
    for (const fps of [5, 6, 8]) {
      let unheard = 0;
      let ok = 0;
      let notes = 0;
      let missed = 0;
      for (const { ph, times } of clocks(fps)) {
        const r = takeTimes(ph, times, pickOf(ph));
        if (r.outcome !== "scored") unheard += 1;
        ok += counted(r);
        notes += r.n;
        missed += r.miss;
      }
      const at = `${name}, ${fps} a second: ${unheard} takes not judged, ${ok} of ${notes} in tune, ${missed} off`;
      // 5–6 a second: every take judged; 8 a second: 1–8 of the 120 not judged (two frames of the glide fall
      // just outside the band before it is reached). Counted in tune: 75–87 % of the notes at 5, 87–94 % at 6,
      // 92–99 % at 8 (a note reached late loses up to two frame steps), and never one called off
      assert.ok(unheard <= (fps < 8 ? 0 : 10), at);
      assert.ok(ok >= 0.7 * notes, at);
      assert.equal(missed, 0, at);
    }
});

test("a busy phone (10–18 frames a second): a note's time in tune is at most 50 ms more than was sung in its window, so one held 0.27 s or found 0.36 s late never passes", () => {
  // Phrase 3 (no repeated note): what is sung in a window is note i's alone. From 10 a second up, a frame
  // that hears something new may take up to 50 ms of the stretch before it (one frame at 20 a second, as
  // the lesson always credited), so a note sung 0.28–0.32 s may pass where 60 frames say "short"
  const ph = H.phrase(2, 48);
  const held = (sec) => (i, t) => (t - opens(i) < sec ? ph.harmony[i] : null);
  const late = (sec) => (i, t) => (t - opens(i) >= sec ? ph.harmony[i] : null);
  const cases = [["held 0.27", held(0.27), 0.27], ["held 0.2", held(0.2), 0.2], ["late 0.36", late(0.36), 0.27], ["late 0.25", late(0.25), 0.38]];
  for (const [name, pick, sung] of cases) {
    // Control: at 60 a second, the count is the time sung, to a frame and a bit
    takeAt(ph, pick, 60, 0).notes.forEach((n) => assert.ok(Math.abs(n.inSec - sung) <= 0.02, `${name} at 60: ${n.inSec}`));
    for (const fps of [10, 11, 12, 14, 16, 18])
      for (const phase of PHASES)
        for (const times of [grid(ph, fps, phase), ...SHAKES.map(([j, s]) => shaky(ph, fps, phase, j, 7 * s + 2))]) {
          const r = takeTimes(ph, times, pick);
          r.notes.forEach((n) => assert.ok(n.inSec <= sung + 0.05 + 1e-9, `${name}, ${fps} a second, phase ${phase}, note ${n.i + 1}: ${n.inSec.toFixed(3)} s`));
          if (sung < 0.275) assert.equal(r.ok, 0, `${name}, ${fps} a second, phase ${phase}`);
        }
  }
  // Control: a note held 0.30 s is short at 60 a second (it needs 0.325 s: half the 0.65 s window)
  assert.equal(takeAt(ph, held(0.3), 60, 0).ok, 0);
  assert.equal(takeAt(ph, held(0.34), 60, 0).ok, 5);
});

test("a frame older than the one before (a clock out of order) changes nothing; it is not the frame before for the next one", () => {
  const ph = H.phrase(2, 48);
  const pick = (i) => ph.harmony[i];
  const feedAll = (times) => {
    const tk = H.newTake(ph, 10, 0.02, null);
    times.forEach((t) => {
      const i = idxAt(t, 10, ph.n);
      H.feed(tk, { tc: t, midi: i < 0 ? null : pick(i), db: -20 });
    });
    return H.judge(tk);
  };
  const times = grid(ph, 5, 0);
  // After each frame in a window, the same frame's reading from 0.15 s before arrives late
  const late = times.flatMap((t) => (idxAt(t, 10, ph.n) >= 0 ? [t, t - 0.15] : [t]));
  const a = feedAll(times);
  const b = feedAll(late);
  const seen = (r) => plain(r.notes.map((n) => [n.verdict, +n.inSec.toFixed(6)]));
  assert.deepEqual(seen(b), seen(a));
  assert.equal(b.outcome, a.outcome);
  // Precondition: in order, those 0.35 s from a late frame to the next would be a stall and 0.25 s each
  assert.ok(times.some((t, k) => k > 0 && idxAt(t, 10, ph.n) >= 0 && t - (times[k - 1] - 0.15) > 0.25));
});

test("the speaker's level needs a third of a second of step 1 and three frames: 20 frames at 60 a second, 3 at 5", () => {
  // Seconds given: the frames' own wall time
  assert.equal(H.bleedFloor(Array(5).fill(-36), 1.0), -30);
  assert.equal(H.bleedFloor(Array(3).fill(-36), 0.6), -30);
  assert.equal(H.bleedFloor(Array(7).fill(-40), 1.4), -34);
  // Not trusted: two frames, however long (a median of two is a mean of two moments), or under 1/3 s
  assert.equal(H.bleedFloor([-36, -36], 0.5), null);
  assert.equal(H.bleedFloor(Array(19).fill(-36), 19 / 60), null);
  assert.equal(H.bleedFloor(Array(20).fill(-36), 20 / 60), -30);
  // Control: without seconds, frames at 60 a second, as before (20 needed)
  assert.equal(H.bleedFloor(Array(19).fill(-36)), null);
  assert.equal(H.bleedFloor(Array(20).fill(-36)), -30);
});

/* —— The words: each text whole in its own language ——
 *
 * A text built from pieces (a noun, a list, a count) is handed to L() once,
 * whole, as an [es, en] pair: after Stop the app's relabel() swaps exactly the
 * pairs L() recorded, so a piece already turned into the page's language in
 * both halves ("Joined the melody: notas 1 y 2") stays Spanish in English.
 * The oracles are the rows written out by hand; the word checker below is
 * shown to catch that mixed pair before it is trusted.
 */

/** Words that only one of the two languages uses here (plus Spanish quotes and accents, English quotes). */
const ONLY_ES = /[áéíóúñ¿¡«»]|\b(nota|notas|y|de|tu|te|la|el|en|se|sin|con|por|una|afinadas?|desafinadas|alta|baja|poco|tiempo|altavoz|auriculares|usa|sobre|todo|toca|junto|otra|vez|solo|paso|cuenta|medidas|llega|antes|cada|ella|canta|hasta|repite|esta|frase)\b/i;
const ONLY_EN = /[“”]|\b(note|notes|and|of|in|the|your|you|joined|melody|line|tune|octave|higher|lower|speaker|heard|not|off|pitch|high|low|but|too|briefly|mostly|was|on|use|headphones|approx|tap|beside|again|repeats|this|phrase|sing|through|last|reach|each|sooner|stay|kept|once|more|own|hear|enough|measured|only|step|counts|onto|microphone|sounded)\b/i;
/** Why a pair is not whole in each language ("" when it is). */
function mixed([es, en]) {
  if (ONLY_EN.test(es)) return `English in the Spanish half: ${es}`;
  if (ONLY_ES.test(en)) return `Spanish in the English half: ${en}`;
  return "";
}

test("control: the word checker flags the mixed pairs the rows once recorded, and passes the same rows whole", () => {
  assert.equal(mixed(["A la melodía: notas 1 y 2", "Joined the melody: notes 1 and 2"]), "");
  assert.equal(mixed(["Sin oírte: nota 8", "Not heard: note 8"]), "");
  assert.match(mixed(["A la melodía: notas 1 y 2", "Joined the melody: notas 1 y 2"]), /Spanish in the English half/);
  assert.match(mixed(["Afinadas, pero por poco tiempo: notas 3 y 5", "In tune, but briefly: notas 3 y 5"]), /Spanish in the English half/);
  assert.match(mixed(["Desafinadas (↑ alta, ↓ baja): 2 y 7↑", "Off pitch (↑ high, ↓ low): 2 y 7↑"]), /Spanish in the English half/);
  assert.match(mixed(["0 de 8 notas de tu línea afinadas (aprox.) · 2 onto the melody", "0 of 8 notes of your line in tune (approx.) · 2 onto the melody"]), /English in the Spanish half/);
});

/** Phrase 1 sung with one of each slip: notes 1–2 the melody, 3–4 an octave up, 5–6 found late, 7 a semitone sharp, 8 silent. */
function everySlip() {
  const ph = H.phrase(0, 48);
  return H.judge(
    take(ph, (i, t) => {
      if (i < 2) return ph.melody[i];
      if (i < 4) return ph.harmony[i] + 12;
      if (i < 6) return t - (10 + i * NOTE + 0.17) >= 0.35 ? ph.harmony[i] : null;
      return i === 6 ? ph.harmony[i] + 1 : null;
    })
  );
}
/** One of each, singular: note 1 the melody, 6 an octave down, 7 a semitone flat, 8 only the speaker (quiet, on the melody). */
function oneOfEach() {
  const ph = H.phrase(0, 48);
  const pick = (i) => [ph.melody[0], 48, 50, 52, 52, ph.harmony[5] - 12, ph.harmony[6] - 1, ph.melody[7]][i];
  return H.judge(take(ph, pick, { floor: -30, db: (t) => (idxAt(t, 10, 8) === 7 ? -40 : -20) }));
}

test("the result's rows: every slip with its numbers, each row whole in Spanish and whole in English", () => {
  const r = everySlip();
  // Precondition: the phrase holds each kind of note a row puts into words
  same(r.notes.map((n) => n.verdict), ["melody", "melody", "octave", "octave", "short", "short", "miss", "quiet"]);
  same(H.factPairs(r, true), [
    { pair: ["Tu línea afinada (aprox.): 0 de 8", "Your line in tune (approx.): 0 of 8"], mark: null },
    { pair: ["A la melodía: notas 1 y 2", "Joined the melody: notes 1 and 2"], mark: "melody" },
    { pair: ["Tu línea, una octava más arriba: notas 3 y 4", "Your line, an octave higher: notes 3 and 4"], mark: "octave" },
    { pair: ["Afinadas, pero por poco tiempo: notas 5 y 6", "In tune, but too briefly: notes 5 and 6"], mark: null },
    { pair: ["Desafinadas (↑ alta, ↓ baja): 7↑", "Off pitch (↑ high, ↓ low): 7↑"], mark: "miss" },
    { pair: ["Sin oírte: nota 8", "Not heard: note 8"], mark: null },
    { pair: ["Con altavoz, «a la melodía» es aproximado: usa auriculares.", "On a speaker, “joined the melody” is approximate: use headphones."], mark: null }
  ]);
  same(H.resultPair(r), ["0 de 8 notas de tu línea afinadas. En 2 notas te fuiste a la melodía (♪).", "0 of 8 notes of your line in tune. On 2 notes you joined the melody (♪)."]);
  // Singular, the octave below, a flat note and the speaker heard alone; the speaker was measured, so no headphones row
  const one = oneOfEach();
  same(one.notes.map((n) => n.verdict), ["melody", "ok", "ok", "ok", "ok", "octave", "miss", "quiet"]);
  same(H.factPairs(one, false), [
    { pair: ["Tu línea afinada (aprox.): 4 de 8", "Your line in tune (approx.): 4 of 8"], mark: null },
    { pair: ["A la melodía: nota 1", "Joined the melody: note 1"], mark: "melody" },
    { pair: ["Tu línea, una octava más abajo: nota 6", "Your line, an octave lower: note 6"], mark: "octave" },
    { pair: ["Desafinadas (↑ alta, ↓ baja): 7↓", "Off pitch (↑ high, ↓ low): 7↓"], mark: "miss" },
    { pair: ["Se oyó sobre todo el altavoz: nota 8", "Mostly the speaker was heard: note 8"], mark: null }
  ]);
  same(H.resultPair(one), ["4 de 8 notas de tu línea afinadas. En 1 nota te fuiste a la melodía (♪).", "4 of 8 notes of your line in tune. On 1 note you joined the melody (♪)."]);
  // A list of three or more: commas, then the language's own "y" / "and"; one number alone has neither
  same(H.listPair([1, 2, 3]), ["1, 2 y 3", "1, 2 and 3"]);
  same(H.listPair(["7↑"]), ["7↑", "7↑"]);
  same(H.notesPair(1), ["nota", "note"]);
  same(H.notesPair(3), ["notas", "notes"]);
  // Control: no result, no rows
  same(H.factPairs(null, true), []);
  same(H.factPairs({ outcome: "unheard", notes: [] }, true), []);
});

test("the line heard an octave up on some notes and down on others: one row per direction, and no '+' or '−' advice that would move the other notes away", () => {
  const ph = H.phrase(0, 48);
  const r = H.judge(take(ph, (i) => ph.harmony[i] + (i === 2 ? 12 : i === 5 ? -12 : 0)));
  // Precondition: notes 3 and 6 are each an octave away, the rest in tune
  same(r.notes.map((n) => n.verdict), ["ok", "ok", "octave", "ok", "ok", "octave", "ok", "ok"]);
  same(H.factPairs(r, false), [
    { pair: ["Tu línea afinada (aprox.): 6 de 8", "Your line in tune (approx.): 6 of 8"], mark: null },
    { pair: ["Tu línea, una octava más arriba: nota 3", "Your line, an octave higher: note 3"], mark: "octave" },
    { pair: ["Tu línea, una octava más abajo: nota 6", "Your line, an octave lower: note 6"], mark: "octave" }
  ]);
  same(H.resultPair(r), [
    "6 de 8 notas de tu línea afinadas. Unas notas sonaron una octava más arriba y otras más abajo: quédate en la octava de tu línea.",
    "6 of 8 notes of your line in tune. Some notes sounded an octave higher and others lower: stay in your line's octave."
  ]);
  // Control: both an octave up, one row and the '+' advice
  const both = H.judge(take(ph, (i) => ph.harmony[i] + (i === 2 || i === 5 ? 12 : 0)));
  same(H.factPairs(both, false)[1], { pair: ["Tu línea, una octava más arriba: notas 3 y 6", "Your line, an octave higher: notes 3 and 6"], mark: "octave" });
  same(H.resultPair(both)[1], "6 of 8 notes of your line in tune. It sounded an octave higher: tap + beside octave.");
});

test("the cue, Stop's summary and the review rows: whole in each language for every result a take can end with", () => {
  const ph = H.phrase(0, 48);
  same(H.summaryPair({ scored: 1, ok: 0, melody: 2, notes: 8 }), ["0 de 8 notas de tu línea afinadas (aprox.) · 2 a la melodía", "0 of 8 notes of your line in tune (approx.) · 2 onto the melody"]);
  same(H.summaryPair({ scored: 2, ok: 15, melody: 0, notes: 15 }), ["15 de 15 notas de tu línea afinadas (aprox.)", "15 of 15 notes of your line in tune (approx.)"]);
  same(H.summaryPair({ scored: 0, ok: 0, melody: 0, notes: 0 }), ["Sin notas medidas: cuenta solo el paso 3 (tú solo).", "No notes measured: only step 3 (on your own) counts."]);
  same(H.reviewPairs({ scored: 1, ok: 0, melody: 1, notes: 8 }, true), [
    ["Tu línea afinada (aprox.): 0 de 8 notas", "Your line in tune (approx.): 0 of 8 notes"],
    ["A la melodía: 1 nota", "Joined the melody: 1 note"],
    ["El micrófono oyó el altavoz: usa auriculares.", "The microphone heard the speaker: use headphones."]
  ]);
  same(H.reviewPairs({ scored: 0, ok: 0, melody: 0, notes: 0 }, false), [["Sin notas medidas: cuenta el paso 3, cuando cantas tú solo.", "No notes measured: step 3 counts, when you sing on your own."]]);
  // Each tip the cue can end with, most telling slip first
  const takes = {
    right: H.judge(take(ph, (i) => ph.harmony[i])),
    octave: H.judge(take(ph, (i) => ph.harmony[i] + 12)),
    late: H.judge(take(ph, (i, t) => (t - (10 + i * NOTE + 0.17) >= 0.35 ? ph.harmony[i] : null))),
    half: H.judge(take(ph, (i) => (i < 4 ? ph.harmony[i] : null))),
    off: H.judge(take(ph, (i) => ph.harmony[i] + 1)),
    silent: H.judge(take(ph, () => null))
  };
  same(H.resultPair(takes.right), ["✓ 8 de 8 notas de tu línea afinadas. ¡Mantuviste tu línea!", "✓ 8 of 8 notes of your line in tune. You kept your line!"]);
  same(H.resultPair(takes.octave), ["0 de 8 notas de tu línea afinadas. Sonó una octava más arriba: toca «+» junto a octava.", "0 of 8 notes of your line in tune. It sounded an octave higher: tap + beside octave."]);
  same(H.resultPair(takes.late), ["0 de 8 notas de tu línea afinadas. Llega antes a cada nota y quédate en ella.", "0 of 8 notes of your line in tune. Reach each note sooner and stay on it."]);
  same(H.resultPair(takes.half), ["4 de 8 notas de tu línea afinadas. Canta tu línea hasta la última nota.", "4 of 8 notes of your line in tune. Sing your line through to the last note."]);
  same(H.resultPair(takes.off), ["0 de 8 notas de tu línea afinadas. «Otra vez» repite esta frase.", "0 of 8 notes of your line in tune. “Again” repeats this phrase."]);
  same(H.resultPair(takes.silent), ["No te oí lo bastante: otra vez, tú solo.", "I didn't hear enough: once more, on your own."]);
  // Every pair any of these results gives, through the checker the control above showed can see a mixed one
  const results = [...Object.values(takes), everySlip(), oneOfEach()];
  const pairs = [
    ...results.flatMap((r) => [H.resultPair(r), ...H.factPairs(r, true).map((row) => row.pair)]),
    ...[0, 1, 3].flatMap((m) => [H.summaryPair({ scored: 1, ok: 2, melody: m, notes: 8 }), ...H.reviewPairs({ scored: 1, ok: 2, melody: m, notes: 8 }, true)])
  ];
  assert.ok(pairs.length > 40, `${pairs.length} pairs checked`);
  assert.deepEqual(pairs.map((p) => mixed(plain(p))).filter(Boolean), []);
});
