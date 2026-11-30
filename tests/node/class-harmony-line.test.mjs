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
