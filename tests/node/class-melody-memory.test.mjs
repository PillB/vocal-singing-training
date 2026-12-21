// Melody memory (s31, js/modes/melody-memory.js): the pure decisions the
// lesson takes — the seeded phrases of each level, the demo schedules, when
// the learner's turn ends, how a sung take is judged (by interval, so another
// key still counts), the staircase, and what Stop may write.
//
// Every oracle here is computed independently of the code under test (from
// the phrase's own degrees, from hand-built pitch traces), and each positive
// case has a negative control that must fail: a phrase that breaks its
// level's rule, a take with one wrong interval, compressed intervals, a
// reversed contour, a capture fed while the reference sounds, a take too
// short to judge, a Stop with nothing measured.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

let KIT = null;
function load() {
  const win = {};
  const ctx = { window: win, console, Math };
  runInNewContext(read("js/modes/class-kit.js"), ctx);
  runInNewContext(read("js/modes/melody-memory.js"), ctx);
  KIT = win.VTClassScoring;
  return win.VTClassLogic.melodyMemory;
}
const M = load();
/** The kit the lesson ran with (its frame clock: frameSec). */
const S = KIT;

/* —— An independent checker of a phrase against its level's written rule —— */

const MAJOR_PC = new Set([0, 2, 4, 5, 7, 9, 11]);
/** The rule of each level as the exercise states it (not read from the code). */
const RULE = {
  1: { n: [3, 3], step: 1, need: 1, dur: 0.6, wait: 0, startNote: true, distractor: false },
  2: { n: [4, 5], step: 2, need: 2, dur: 0.6, wait: 0, startNote: true, distractor: false },
  3: { n: [5, 6], step: 4, need: 3, dur: 0.45, wait: 0, startNote: true, distractor: false },
  4: { n: [5, 6], step: 4, need: 3, dur: 0.45, wait: 4, startNote: true, distractor: false },
  5: { n: [5, 6], step: 4, need: 3, dur: 0.45, wait: 4, startNote: true, distractor: true },
  6: { n: [5, 6], step: 4, need: 3, dur: 0.45, wait: 0, startNote: false, distractor: false }
};
/** C major semitones of a degree, computed here on its own. */
function semisOf(d) {
  const oct = Math.floor(d / 7);
  return 12 * oct + [0, 2, 4, 5, 7, 9, 11][d - 7 * oct];
}
/** Every way `ph` breaks the rule of `level` (an empty list = it follows it). */
function violations(level, degs, semis) {
  const r = RULE[level];
  const out = [];
  if (degs.length < r.n[0] || degs.length > r.n[1]) out.push(`length ${degs.length}`);
  let widest = 0;
  for (let i = 1; i < degs.length; i++) {
    const m = degs[i] - degs[i - 1];
    widest = Math.max(widest, Math.abs(m));
    if (m === 0) out.push(`repeat at ${i}`);
    if (Math.abs(m) > r.step) out.push(`move ${m} wider than ${r.step}`);
    if (Math.abs(semis[i] - semis[i - 1]) === 6) out.push(`tritone at ${i}`);
    const prev = i > 1 ? degs[i - 1] - degs[i - 2] : 0;
    if (Math.abs(prev) >= 3 && Math.sign(prev) === Math.sign(m)) out.push(`leap not turned back at ${i}`);
  }
  if (widest < r.need) out.push(`never moves ${r.need}`);
  if (Math.min(...degs) < -2 || Math.max(...degs) > 7) out.push("out of range");
  if (Math.max(...degs) - Math.min(...degs) > 7) out.push("wider than an octave");
  semis.forEach((s, i) => {
    if (s !== semisOf(degs[i])) out.push(`semis ${i} not the degree's`);
    if (!MAJOR_PC.has(((s % 12) + 12) % 12)) out.push(`not diatonic at ${i}`);
  });
  return out;
}

test("control: the phrase checker rejects phrases that break each level's rule", () => {
  // A skip at level 1, a repeat, a tritone (F → B), a leap that does not turn back, out of range
  assert.ok(violations(1, [0, 2, 1], [0, 4, 2]).some((v) => v.includes("wider")));
  assert.ok(violations(2, [0, 1, 1, 2], [0, 2, 2, 4]).some((v) => v.includes("repeat")));
  assert.ok(violations(3, [3, 6, 4, 2, 0], [5, 11, 7, 4, 0]).some((v) => v.includes("tritone")));
  assert.ok(violations(3, [0, 3, 5, 4, 2], [0, 5, 9, 7, 4]).some((v) => v.includes("turned back")));
  assert.ok(violations(2, [0, 1, 2, 3], [0, 2, 4, 5]).some((v) => v.includes("never moves 2")));
  assert.ok(violations(1, [6, 7, 8], [11, 12, 14]).some((v) => v.includes("range")));
  // …and accepts a phrase that follows it
  assert.deepEqual(violations(1, [2, 3, 2], [4, 5, 4]), []);
});

test("every level's phrases follow the level's rule, over 300 seeds each", () => {
  for (let lv = 1; lv <= 6; lv++) {
    const r = RULE[lv];
    for (let seed = 0; seed < 300; seed++) {
      const ph = M.phrase(lv, M.seedFor(lv, seed));
      assert.deepEqual(violations(lv, [...ph.degrees], [...ph.semis]), [], `level ${lv} seed ${seed}: ${ph.degrees}`);
      assert.equal(ph.level, lv);
      assert.equal(ph.dur, r.dur, `level ${lv} note length`);
      assert.equal(ph.wait, r.wait, `level ${lv} wait`);
      assert.equal(ph.startNote, r.startNote, `level ${lv} starting note`);
      assert.equal(!!ph.distractor, r.distractor, `level ${lv} distractor`);
      // The contour is shown only while it is still guidance: levels 1–3
      assert.equal(ph.guide, lv <= 3, `level ${lv} guide`);
    }
  }
});

test("level 5's distractor is a three-note figure in a far key: none of its notes belongs to C major", () => {
  for (let seed = 0; seed < 100; seed++) {
    const ph = M.phrase(5, M.seedFor(5, seed));
    assert.equal(ph.distractor.length, 3);
    ph.distractor.forEach((s) => assert.ok(!MAJOR_PC.has(((s % 12) + 12) % 12), `distractor note ${s} is in C major`));
    // Control: the phrase itself is all in C major, so the checker can tell them apart
    ph.semis.forEach((s) => assert.ok(MAJOR_PC.has(((s % 12) + 12) % 12)));
  }
});

test("phrases are reproducible from their seed, and different seeds give different tunes", () => {
  const a = M.phrase(3, 1234);
  const b = M.phrase(3, 1234);
  assert.deepEqual([...a.semis], [...b.semis]);
  for (let lv = 1; lv <= 6; lv++) {
    const tunes = new Set();
    for (let i = 1; i <= 40; i++) tunes.add(M.phrase(lv, M.seedFor(lv, i)).semis.join(","));
    assert.ok(tunes.size >= 8, `level ${lv}: only ${tunes.size} different phrases in 40`);
  }
});

test("the next phrase is never the tune just sung, even transposed", () => {
  const prev = M.phrase(1, M.seedFor(1, 4));
  const moved = { semis: prev.semis.map((s) => s + 3) };
  assert.equal(M.sameTune(prev, moved), true, "a transposed copy is the same tune");
  // Control: the same notes upside down are another tune
  assert.equal(M.sameTune(prev, { semis: prev.semis.map((s) => -s) }), false, "a mirrored tune is not the same");
  for (let lv = 1; lv <= 6; lv++) {
    let last = null;
    for (let i = 1; i <= 60; i++) {
      const ph = M.nextPhrase(lv, i, last);
      if (last) assert.equal(M.sameTune(ph, last), false, `level ${lv} item ${i} repeats ${last.semis}`);
      last = ph;
    }
  }
});

test("each take draws its own sequence of phrases (a salt), reproducible from it, and every salted phrase still follows its level's rule", () => {
  // Salt 0 is the unsalted seed, so a take can be replayed from (level, item, salt)
  assert.equal(M.seedFor(3, 1, 0), M.seedFor(3, 1));
  const take = (salt) => {
    let prev = null;
    const out = [];
    for (let i = 1; i <= 3; i++) {
      prev = M.nextPhrase(3, i, prev, salt);
      out.push(prev.semis.join(","));
    }
    return out.join(" | ");
  };
  assert.equal(take(987654321), take(987654321), "the same salt, the same take");
  // Wrong behaviour: one fixed sequence, so a learner meets the same first phrases every day (a known item, not recall)
  const first = new Set();
  for (let s = 1; s <= 20; s++) first.add(take(s * 2654435761));
  assert.ok(first.size >= 15, `20 takes open with only ${first.size} different phrase sequences`);
  for (let lv = 1; lv <= 6; lv++) {
    for (let s = 0; s < 100; s++) {
      const ph = M.nextPhrase(lv, 1 + (s % 5), null, s * 40503 + 17);
      assert.deepEqual(violations(lv, [...ph.degrees], [...ph.semis]), [], `level ${lv} salt ${s}: ${ph.degrees}`);
    }
  }
});

test("levels clamp to 1–6 whatever arrives", () => {
  assert.equal(M.levelOf(0), 1);
  assert.equal(M.levelOf(-4), 1);
  assert.equal(M.levelOf(9), 6);
  assert.equal(M.levelOf("x"), 1);
  assert.equal(M.levelOf(2.6), 3);
  assert.equal(M.phrase(42, 7).level, 6);
});

/* —— The demo schedules —— */

test("step 1 plays the phrase three times on the piano, 0.8 s apart, from the learner's tonic", () => {
  const ph = M.phrase(2, M.seedFor(2, 3));
  const tonic = 60;
  const { events, total } = M.listenEvents(ph, tonic);
  const n = ph.semis.length;
  assert.equal(events.length, 3 * n);
  events.forEach((e) => assert.equal(e.kind, "piano"));
  for (let r = 0; r < 3; r++) {
    const rep = events.slice(r * n, r * n + n);
    assert.deepEqual(rep.map((e) => e.midi), ph.semis.map((s) => tonic + s));
    assert.ok(Math.abs(rep[0].at - r * (n * ph.dur + 0.8)) < 1e-9, `repetition ${r} starts at ${rep[0].at}`);
  }
  // The silence between repetitions is the gap, not a note longer
  const endFirst = events[n - 1].at + events[n - 1].dur;
  assert.ok(Math.abs(events[n].at - endFirst - 0.8) < 1e-9);
  assert.ok(Math.abs(total - (3 * n * ph.dur + 1.6)) < 1e-9);
});

test("step 2: two soft ticks on the first note, then the demo voice sings the phrase once on 'a'", () => {
  const ph = M.phrase(1, M.seedFor(1, 2));
  const { events } = M.togetherEvents(ph, 48);
  const voice = events.filter((e) => e.kind === "voice");
  const ticks = events.filter((e) => e.kind !== "voice");
  assert.deepEqual(voice.map((e) => e.midi), ph.semis.map((s) => 48 + s));
  voice.forEach((e) => assert.equal(e.vowel, "a"));
  assert.ok(ticks.length === 2 && ticks.every((t) => t.midi === 48 + ph.semis[0] && t.at < voice[0].at));
  assert.ok(voice[0].at >= 0.9, "the voice starts after the count-in");
});

test("step 3: only the starting note at levels 1–3; a 4 s wait at 4–5 with the distractor inside it at 5; nothing at 6", () => {
  const l1 = M.soloEvents(M.phrase(1, M.seedFor(1, 1)), 48);
  assert.equal(l1.events.length, 1, "level 1: the starting note only");
  assert.equal(l1.events[0].midi, 48 + M.phrase(1, M.seedFor(1, 1)).semis[0]);
  assert.ok(l1.singAt >= l1.events[0].at + l1.events[0].dur - 1e-9, "the learner's turn opens after the starting note");

  const ph4 = M.phrase(4, M.seedFor(4, 1));
  const l4 = M.soloEvents(ph4, 48);
  assert.equal(l4.events.length, 1);
  assert.ok(Math.abs(l4.waitTo - l4.waitFrom - 4) < 1e-9, "a 4 s wait");
  assert.ok(l4.events[0].at >= l4.waitTo - 1e-9, "the starting note comes after the wait");

  const ph5 = M.phrase(5, M.seedFor(5, 1));
  const l5 = M.soloEvents(ph5, 48);
  const dis = l5.events.slice(0, 3);
  assert.deepEqual(dis.map((e) => e.midi), ph5.distractor.map((s) => 48 + s));
  dis.forEach((e) => assert.ok(e.at > l5.waitFrom && e.at + e.dur < l5.waitTo, `distractor at ${e.at} outside the wait`));
  assert.equal(l5.events[3].midi, 48 + ph5.semis[0]);

  const l6 = M.soloEvents(M.phrase(6, M.seedFor(6, 1)), 48);
  assert.equal(l6.events.length, 0, "level 6 gives no starting note");
  assert.ok(l6.singAt > 0, "still a breath before the turn");
});

test("step 3's phases follow the clock: prep, wait, starting note, then ready only after its tail", () => {
  const ev = M.soloEvents(M.phrase(4, M.seedFor(4, 2)), 48);
  assert.equal(M.soloPhase(0.1, ev), "prep");
  assert.equal(M.soloPhase(ev.waitFrom + 1, ev), "wait");
  assert.equal(M.soloPhase(ev.waitTo + 0.1, ev), "cue");
  assert.equal(M.soloPhase(ev.singAt + 0.1, ev), "cue", "the starting note's tail still rings");
  assert.equal(M.soloPhase(ev.singAt + 0.35, ev), "ready");
  const ev6 = M.soloEvents(M.phrase(6, M.seedFor(6, 2)), 48);
  assert.notEqual(M.soloPhase(ev6.singAt + 0.1, ev6), "cue", "no starting note at level 6");
  assert.equal(M.soloPhase(NaN, ev), "prep");
});

test("the demo's cursor: which repetition and note sound at a moment", () => {
  const ph = M.phrase(1, M.seedFor(1, 1)); // 3 notes × 0.6 s
  assert.deepEqual({ ...M.noteAt(0.1, ph, "listen") }, { rep: 0, note: 0 });
  assert.deepEqual({ ...M.noteAt(1.3, ph, "listen") }, { rep: 0, note: 2 });
  assert.equal(M.noteAt(2.0, ph, "listen").note, -1, "in the gap");
  assert.deepEqual({ ...M.noteAt(2.6 + 0.7, ph, "listen") }, { rep: 1, note: 1 });
  assert.equal(M.noteAt(0.5, ph, "together").note, -1, "the count-in");
  assert.equal(M.noteAt(1.0 + 0.65, ph, "together").note, 1);
});

test("a demo cut short never moves the step on, even after its planned end reads 'done'; one heard whole does", () => {
  const run = (states) => {
    let cut = false;
    for (const ps of states) {
      const d = M.demoStep(cut, ps);
      cut = d.cut;
      if (d.next) return "next";
    }
    return cut ? "waits (cut)" : "waits";
  };
  assert.equal(run(["none", "playing", "playing", "done"]), "next");
  // The kit's planState reads "cut" only until the planned end, then "done": the cut must be remembered
  assert.equal(run(["playing", "cut", "cut", "done", "done"]), "waits (cut)");
  assert.equal(run(["none", "none"]), "waits", "no plan yet (the piano is starting)");
  // A replay starts a new plan with nothing remembered
  assert.equal(M.demoStep(false, "done").next, true);
});

/* —— The learner's turn: what is captured, when it ends —— */

/** Frames every 20 ms: [midi|null, seconds] segments → { t, midi } samples, vibrato ±`vib` cents. */
function trace(segs, opts = {}) {
  const rate = 0.02;
  const vib = opts.vib == null ? 25 : opts.vib;
  const out = [];
  let t = opts.t0 || 100;
  segs.forEach(([midi, sec]) => {
    const n = Math.round(sec / rate);
    for (let i = 0; i < n; i++) {
      const tt = t + i * rate;
      out.push({ t: tt, midi: midi == null ? null : midi + (vib / 100) * Math.sin(2 * Math.PI * 5.5 * tt) });
    }
    t += n * rate;
  });
  return out;
}
const notes = (midis, sec = 0.5) => midis.map((m) => [m, sec]);

test("frames while the reference sounds are not the learner's: they are not captured", () => {
  const ph = M.phrase(1, M.seedFor(1, 1));
  const bleed = M.captureNew(ph, 100);
  trace(notes([48, 50, 52])).forEach((s) => M.captureFeed(bleed, s, true));
  assert.equal(bleed.samples.length, 0);
  assert.equal(bleed.sound, 0);
  // Control: the same frames with the reference silent are captured
  const mine = M.captureNew(ph, 100);
  trace(notes([48, 50, 52])).forEach((s) => M.captureFeed(mine, s, false));
  assert.ok(mine.sound > 1.3 && mine.sound < 1.6, `sound ${mine.sound}`);
});

test("the turn ends 1.5 s after enough singing, not at a breath; too little sound is 'not heard', not a miss", () => {
  const ph = M.phrase(1, M.seedFor(1, 1)); // 3 notes: needs 0.75 s of sound, times out at 6.6 s
  const feed = (segs) => {
    const cap = M.captureNew(ph, 100);
    trace(segs).forEach((s) => M.captureFeed(cap, s, false));
    return cap;
  };
  // Two notes, a 1.0 s breath, the third: still listening during the breath
  const breath = feed([[48, 0.5], [50, 0.5], [null, 1.0]]);
  assert.equal(M.captureVerdict(breath, breath.last + 1.0), "listen");
  // Enough singing, then 1.5 s of silence: scored
  const sung = feed(notes([48, 50, 52]));
  assert.equal(M.captureVerdict(sung, sung.last + 1.4), "listen");
  assert.equal(M.captureVerdict(sung, sung.last + 1.5), "score");
  // Half a second of sound then silence: not enough to judge, even after 1.5 s…
  const short = feed([[48, 0.5]]);
  assert.equal(M.captureVerdict(short, short.last + 2), "listen");
  // …and at the time-out it is "not heard" (the phrase comes back), never a scored miss
  assert.equal(M.captureVerdict(short, 100 + 6.5), "listen", "before the time-out");
  assert.equal(M.captureVerdict(short, 100 + 6.61), "unheard");
  assert.equal(M.captureVerdict(M.captureNew(ph, 100), 100 + 6.61), "unheard", "silence");
  // Still singing at the time-out with enough sound: scored
  const long = feed(notes([48, 50, 52, 50, 48, 50, 52, 50, 48, 50, 52, 50, 48, 50]));
  assert.equal(M.captureVerdict(long, 100 + 6.61), "score");
});

/* —— Coming in early, under the starting note —— */

test("under the starting note, its own pitch (or an octave off) is its echo; a pitch away from it is the learner singing on", () => {
  const ev = M.soloEvents(M.phrase(1, M.seedFor(1, 1)), 48);
  const cue = 52; // E3 sounding
  // …an octave off and a little flat too (a voice an octave up, or the piano's sub-octave read 30 cents low)
  for (const m of [52, 52.3, 51.7, 64, 40, 76, 63.7, 40.3, 75.6]) assert.equal(M.earlyFrame("cue", ev, m, cue, true), false, `${m} is the starting note or its octave`);
  assert.equal(M.foldDist(63.7, 52), M.foldDist(52, 51.7), "folding is symmetric about the octave");
  for (const m of [53, 50, 55, 57.2, 65]) assert.equal(M.earlyFrame("cue", ev, m, cue, true), true, `${m} is another note`);
  assert.equal(M.earlyFrame("cue", ev, null, cue, true), false, "silence");
  // Humming in the wait is another matter (its own cue), and the breath before a starting note is not the turn
  assert.equal(M.earlyFrame("wait", ev, 55, cue, false), false);
  assert.equal(M.earlyFrame("prep", ev, 55, cue, false), false);
  assert.equal(M.earlyFrame("sing", ev, 55, cue, false), false);
  // Level 6 has no starting note: any singing in the breath, once nothing sounds, is early
  const ev6 = M.soloEvents(M.phrase(6, M.seedFor(6, 1)), 48);
  assert.equal(M.earlyFrame("prep", ev6, 55, null, false), true);
  assert.equal(M.earlyFrame("prep", ev6, 55, null, true), false, "the guide's tail may still be in the microphone");
});

/**
 * Step 3 at level 1 on the frame clock: the starting note sounds `cueSec`
 * (+0.3 s of tail), then the turn opens. `voice(t)` is the pitch the
 * microphone hears at t s from the note's start (null = silence).
 */
function turn(target, voice, cueSec = 0.8) {
  const ph = { semis: target.map((m) => m - target[0]), dur: 0.6 };
  const open = cueSec + 0.3;
  let early = 0;
  const cap = M.captureNew(ph, 100 + open);
  for (let t = 0; t < open + 6; t += 0.02) {
    const midi = voice(t);
    if (t < open) {
      if (M.earlyFrame("cue", { startNote: true }, midi, target[0], true)) early += 0.02;
    } else M.captureFeed(cap, { t: 100 + t, midi }, false);
  }
  const r = M.judge(target, cap.samples);
  return { early, base: r.outcome, outcome: M.outcomeOf(r.outcome, early) };
}
/** A phrase sung from `start` s, `sec` per note, with ±10 cent vibrato. */
const singFrom = (notes, start, sec) => (t) => {
  const k = Math.floor((t - start) / sec);
  return t >= start && k < notes.length ? notes[k] + 0.1 * Math.sin(2 * Math.PI * 5.5 * t) : null;
};

test("a phrase begun with the starting note reaches the capture without its start: not judged ('early'), never a miss", () => {
  const target = [52, 53, 55]; // E F G: a semitone, then a tone
  // Sung right, from the note's onset, 0.7 s a note: the turn opens at 1.1 s, after the first note and part of the second
  const withNote = turn(target, singFrom(target, 0, 0.7));
  assert.equal(withNote.base, "miss", "the capture alone reads a miss: it lost the start");
  assert.ok(withNote.early >= M.EARLY_SEC, `early ${withNote.early}`);
  assert.equal(withNote.outcome, "early");
  // Control: the same singer waiting for the note to end is judged, and passes
  const after = turn(target, singFrom(target, 1.25, 0.6));
  assert.equal(after.early, 0);
  assert.equal(after.outcome, "pass");
  // Control: no headphones, the microphone hears the note itself (its pitch) and the learner then sings it wrong: a miss stays a miss
  const wrong = [52, 50, 48];
  const bleedThenWrong = turn(target, (t) => (t < 0.8 ? 52 : singFrom(wrong, 1.25, 0.6)(t)));
  assert.equal(bleedThenWrong.early, 0, "the starting note's echo is not the learner");
  assert.equal(bleedThenWrong.outcome, "miss");
});

test("an early turn is not judged: it moves no level, counts nothing, and the phrase comes back; a pass after an early start stands", () => {
  assert.equal(M.outcomeOf("miss", M.EARLY_SEC), "early");
  assert.equal(M.outcomeOf("unheard", 1), "early", "too short because it began under the note: say why");
  assert.equal(M.outcomeOf("miss", M.EARLY_SEC - 0.01), "miss", "a breath of overlap is not early");
  assert.equal(M.outcomeOf("pass", 2), "pass");
  assert.equal(M.outcomeOf("unheard", 0), "unheard");
  assert.equal(M.isScored("early"), false);
  const stair = M.advance({ level: 3, streak: 1 }, "early");
  assert.deepEqual([stair.level, stair.streak, stair.moved], [3, 1, 0]);
  const t = M.tally({ scored: 2, passed: 1, top: 3, block: 2 }, "early", 3, 3);
  assert.deepEqual({ ...t }, { scored: 2, passed: 1, top: 3, block: 2 });
  assert.equal(M.afterResult(t, "early"), "again");
  assert.deepEqual({ ...M.stopPatches(M.tally(null, "early", 2, 2)) }, {}, "Stop after only an early turn writes nothing");
});

/* —— Judging a take —— */

test("the right phrase sung back passes, in its key or in another one (the key offset is reported apart)", () => {
  const ph = M.phrase(2, M.seedFor(2, 5));
  const target = ph.semis.map((s) => 48 + s);
  const same = M.judge(target, trace(notes(target)));
  assert.equal(same.outcome, "pass");
  assert.equal(same.correct, target.length - 1);
  assert.ok(Math.abs(same.keyCents) <= 30, `key ${same.keyCents}`);
  const lower = M.judge(target, trace(notes(target.map((m) => m - 5))));
  assert.equal(lower.outcome, "pass", "five semitones lower is the same tune");
  assert.ok(Math.abs(lower.keyCents + 500) <= 30, `key ${lower.keyCents}`);
  assert.deepEqual({ ...M.keyShift(lower.keyCents) }, { semis: -5, oct: 0, rest: -5 });
  assert.deepEqual({ ...M.keyShift(-1200) }, { semis: -12, oct: -1, rest: 0 });
  assert.deepEqual({ ...M.keyShift(2400) }, { semis: 24, oct: 2, rest: 0 }, "two octaves are two, not one");
  assert.equal(M.keyShift(null), null);
});

test("one wrong interval fails the phrase, and the marks say which one and what was sung", () => {
  const target = [48, 50, 52, 53, 55]; // C D E F G: four steps
  const wrong = [48, 50, 52, 53, 57]; // the last step a major third instead of a tone
  const r = M.judge(target, trace(notes(wrong)));
  assert.equal(r.outcome, "miss");
  assert.equal(r.correct, 3);
  const marks = M.intervalMarks(target, r);
  assert.deepEqual([...marks.map((m) => m.ok)], [true, true, true, false]);
  assert.equal(marks[3].semis, 2);
  assert.equal(marks[3].sung, 4);
});

test("a note left out: the marks show which step was not heard (no sung step), and the phrase does not pass", () => {
  const target = [48, 50, 52, 53, 55]; // four steps
  const r = M.judge(target, trace(notes([48, 50, 53, 55]))); // the E left out
  assert.equal(r.outcome, "miss");
  const marks = M.intervalMarks(target, r);
  assert.equal(marks.length, 4);
  assert.equal(marks.filter((m) => m.sung == null).length, 1, "one step of the phrase has nothing sung against it");
  assert.ok(marks.filter((m) => m.sung == null).every((m) => !m.ok));
  // Control: the whole phrase gives every step a sung step
  assert.ok(M.intervalMarks(target, M.judge(target, trace(notes(target)))).every((m) => m.sung != null && m.ok));
});

test("intervals squeezed 60 cents each fail; 40 cents each still pass (the ±50 cent band)", () => {
  const target = [48, 52, 55, 52, 48]; // C E G E C: thirds
  const squeeze = (c) => {
    const out = [48];
    for (let i = 1; i < target.length; i++) {
      const iv = target[i] - target[i - 1];
      out.push(out[i - 1] + iv - Math.sign(iv) * (c / 100));
    }
    return out;
  };
  assert.equal(M.judge(target, trace(notes(squeeze(40)), { vib: 10 })).outcome, "pass");
  assert.equal(M.judge(target, trace(notes(squeeze(60)), { vib: 10 })).outcome, "miss");
});

test("the right sizes in the wrong direction (upside down) fail", () => {
  const target = [48, 50, 52, 50];
  const mirrored = [48, 46, 44, 46];
  const r = M.judge(target, trace(notes(mirrored)));
  assert.equal(r.outcome, "miss");
  assert.equal(r.contourOk, false);
});

test("one note read an octave off (a detector slip) does not fail a phrase sung right", () => {
  const target = [48, 50, 52, 53, 52];
  const slip = [48, 50, 64, 53, 52];
  assert.equal(M.judge(target, trace(notes(slip))).outcome, "pass");
  // Control: a real wrong note in that place is not repaired into a pass
  assert.equal(M.judge(target, trace(notes([48, 50, 57, 53, 52]))).outcome, "miss");
});

test("a single held note, or nothing, is not the phrase", () => {
  const target = [48, 50, 52];
  assert.equal(M.judge(target, trace([[50, 2]])).outcome, "miss");
  assert.equal(M.judge(target, []).outcome, "miss");
});

/* —— The staircase and the take's counts —— */

test("two right in a row move a level up, one miss moves down, a phrase not heard moves nothing", () => {
  let s = { level: 1, streak: 0 };
  s = M.advance(s, "pass");
  assert.equal(s.level, 1);
  s = M.advance(s, "pass");
  assert.equal(s.level, 2);
  assert.equal(s.moved, 1);
  const before = { level: 3, streak: 1 };
  const unheard = M.advance(before, "unheard");
  assert.equal(unheard.level, 3);
  assert.equal(unheard.streak, 1, "the streak survives a phrase that was not heard");
  assert.equal(unheard.moved, 0);
  // Control: a miss from the same state does move it
  const miss = M.advance(before, "miss");
  assert.equal(miss.level, 2);
  assert.equal(miss.streak, 0);
  // Never above 6
  let top = { level: 6, streak: 1 };
  top = M.advance(top, "pass");
  assert.equal(top.level, 6);
});

test("the take's counts: only passes and misses count, the highest level is the one attempted or reached", () => {
  let t = M.tally(null, "unheard", 1, 1);
  assert.deepEqual({ ...t }, { scored: 0, passed: 0, top: 0, block: 0 });
  t = M.tally(t, "pass", 1, 1);
  t = M.tally(t, "pass", 1, 2);
  assert.equal(t.passed, 2);
  assert.equal(t.top, 2, "promoted to level 2");
  t = M.tally(t, "miss", 2, 1);
  assert.equal(t.scored, 3);
  assert.equal(t.passed, 2);
  assert.equal(t.top, 2);
  t = M.tally(t, "unheard", 1, 1);
  assert.equal(t.scored, 3, "not heard is not scored");
  assert.equal(M.afterResult(t, "unheard"), "again");
  assert.equal(M.afterResult(t, "miss"), "next");
  assert.equal(M.afterResult(M.tally(t, "pass", 1, 1), "pass"), "rate", "every fourth phrase: how was it?");
});

test("Stop writes only what step 3 measured: nothing at all before a phrase was judged, never a self-rating", () => {
  assert.deepEqual({ ...M.stopPatches({ scored: 0, passed: 0, top: 0, block: 0 }) }, {});
  assert.deepEqual({ ...M.stopPatches(null) }, {});
  const p = M.stopPatches({ scored: 3, passed: 1, top: 2, block: 3 });
  assert.deepEqual({ ...p }, { phrasesRight: 1, topLevel: 2 });
  assert.ok(!("recallEase" in p) && !("effort" in p));
  // A take with misses only still reports what was measured: 0 right, level 1
  assert.deepEqual({ ...M.stopPatches(M.tally(null, "miss", 1, 1)) }, { phrasesRight: 0, topLevel: 1 });
});

test("a take starts one level below the last saved one; damaged or missing history starts at 1", () => {
  assert.equal(M.startLevel(null), 1);
  assert.equal(M.startLevel([]), 1);
  assert.equal(M.startLevel([{ metrics: { topLevel: 4 } }]), 3);
  assert.equal(M.startLevel([{ metrics: { topLevel: "5" } }]), 4, "a form value is a string");
  assert.equal(M.startLevel([{ metrics: { topLevel: 1 } }]), 1);
  assert.equal(M.startLevel([{ metrics: {} }, { metrics: { topLevel: 3 } }]), 2, "the newest take that has one");
  for (const bad of ["<b>", 99, -3, 2.5, null, "", "1e400", true]) {
    assert.equal(M.startLevel([{ metrics: { topLevel: bad } }]), 1, `topLevel ${JSON.stringify(bad)}`);
  }
  assert.equal(M.startLevel("not a list"), 1);
  assert.equal(M.startLevel([null, 7, { metrics: null }]), 1);
});

test("the pure half is frozen", () => {
  assert.throws(() => {
    "use strict";
    M.phrase = () => null;
  });
  assert.ok(Object.isFrozen(M.phrase(1, 1).semis));
});

/* —— A busy phone: one frame every 0.2 s or more (review RV58) —— */
//
// The engine analyses one microphone frame per animation frame; on a busy
// phone that is 5 a second, so each frame stands for 0.2 s of wall time.
// What must hold at 5 to 16 frames a second, whatever the frames' phase
// against the notes, evenly or unevenly spaced: a phrase sung right is never
// a miss (a pass, or not judged where the frames may have lost one of its
// notes), a wrong one is never a pass (a miss, or not judged), silence is not
// heard; and where the frames can lose no note the verdict is the native one.

/** A small seeded generator (mulberry32), for frames that come unevenly. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/**
 * Frame times (s after the turn opened) at `fps` a second, the first `phase` of a frame in; with `jitter`
 * (0.2 = ±20 %) each gap is drawn around 1/fps from `seed`, as a busy phone's frames come.
 */
function framesAt(fps, phase, until = 12, jitter = 0, seed = 1) {
  const out = [];
  const draw = rng(seed);
  for (let t = phase / fps; t <= until; t += (1 + jitter * (2 * draw() - 1)) / fps) out.push(t);
  return out;
}
/**
 * A learner singing `midis` from 0.3 s, `sec` a note, with ±`vib` cents of 5.5 Hz vibrato (the synthetic
 * singers use 10); `voiced` of each note has a pitch, the rest is silent (a consonant, a breath).
 */
const voiceOf = (midis, sec, vib = 10, voiced = 1) => (t) => {
  const i = Math.floor((t - 0.3) / sec);
  if (!(t >= 0.3 && i < midis.length) || t - 0.3 - i * sec >= voiced * sec) return null;
  return midis[i] + (vib / 100) * Math.sin(2 * Math.PI * 5.5 * t);
};
/** Step 3 as _sing runs it: each frame into the capture, the verdict, then the take's result. */
function takeOn(ph, times, voice) {
  const target = ph.semis.map((s) => 48 + s);
  const cap = M.captureNew(ph, 0);
  let v = "listen";
  for (const t of times) {
    M.captureFeed(cap, { t, midi: voice(t) }, false);
    v = M.captureVerdict(cap, t);
    if (v !== "listen") break;
  }
  return { cap, v, r: M.takeResult(target, cap, v, ph.dur), target };
}
/** "pass", "miss", "unheard", or "slow" (not judged: the frames may have lost a note). */
const verdictOf = (r) => (r.outcome === "unheard" && r.slow ? "slow" : r.outcome);
const PHASES = [0, 0.25, 0.5, 0.75];
const mirror = (t) => t.map((m) => t[0] - (m - t[0]));
/** The phrase with its last note sung the other way (the contour breaks on the last step). */
const lastTurned = (t) => t.slice(0, -1).concat(2 * t[t.length - 2] - t[t.length - 1]);

test("the capture counts the wall time a frame stands for: 1.8 s sung is about 1.8 s heard at 5 frames a second as at 60", () => {
  const ph = M.phrase(1, M.seedFor(1, 1)); // 3 notes × 0.6 s: 1.8 s sung, 0.75 s needed
  const target = ph.semis.map((s) => 48 + s);
  for (const fps of [5, 6, 8, 60]) {
    for (const phase of PHASES) {
      const { cap } = takeOn(ph, framesAt(fps, phase), voiceOf(target, 0.6));
      // Within one frame: the first voiced frame stands for the gap before it, the last one ends before the note does
      assert.ok(Math.abs(cap.sound - 1.8) <= 1 / fps + 1e-9, `${fps} fps phase ${phase}: heard ${cap.sound.toFixed(2)} s of 1.8 s`);
    }
  }
  // Wrong (the 0.1 s cap): at 5 frames a second 9 frames were 0.9 s, so a level-3 phrase of 6 × 0.45 s (1.35 s
  // counted, 1.5 s needed) was "not heard". Frames slower than 4 a second still undercount (0.25 s at most each):
  // at 2 a second 1.8 s reads about 1 s — a take fails towards "not heard", never towards a verdict.
  const slow = takeOn(ph, framesAt(2, 0), voiceOf(target, 0.6)).cap;
  assert.ok(slow.sound <= 1.0 + 1e-9, `2 fps: ${slow.sound}`);
});

test("the lesson's SEG_MIN_SEC is the kit's: S.segmentNotes drops a note that ends in silence when its frames span less", () => {
  // holeIn models the segmenter's own rule; if the kit's minimum changes, this fails and the mirror must follow
  const note = (span) => S.segmentNotes([{ t: 0, midi: null }, { t: 0.1, midi: 60 }, { t: 0.1 + span, midi: 60 }, { t: 0.5, midi: null }, { t: 0.6, midi: null }]);
  assert.equal(note(M.SEG_MIN_SEC + 0.01).length, 1, "a note whose frames span a little more is kept");
  assert.equal(note(M.SEG_MIN_SEC - 0.01).length, 0, "a little less is dropped");
});

test("at 5–16 frames a second a phrase sung right passes at every level; mirrored, a note a tone off or a note forgotten misses; silence is not heard — as at 60", () => {
  for (let lv = 1; lv <= 6; lv++) {
    for (let item = 1; item <= 4; item++) {
      const ph = M.phrase(lv, M.seedFor(lv, item));
      const target = ph.semis.map((s) => 48 + s);
      const mid = target.length >> 1;
      const wrong = {
        mirrored: mirror(target),
        // Where it lands on its neighbour's pitch the two merge, one note short, as at 60
        "a note a tone off": target.map((m, i) => (i === mid ? m + 2 : m)),
        // The error a memory task is for. Wrong (any take a note short voided where a note of 0.29 s fits around
        // one frame): at 5–10 frames a second a forgotten note read "too slow to follow", never a miss. Here every
        // frame lies on a note the take kept: no note was lost between them, so the take is judged
        "a note forgotten": target.filter((_, i) => i !== mid)
      };
      for (const fps of [5, 6, 8, 10, 12, 16, 60]) {
        for (const phase of PHASES) {
          const at = `level ${lv} item ${item} ${fps} fps phase ${phase}`;
          // At the phrase's own pace, and at the synthetic singer's 0.5 s a note
          for (const sec of [ph.dur, 0.5]) assert.equal(verdictOf(takeOn(ph, framesAt(fps, phase), voiceOf(target, sec)).r), "pass", `${at}, right at ${sec} s a note`);
          for (const [how, notes] of Object.entries(wrong)) assert.equal(verdictOf(takeOn(ph, framesAt(fps, phase), voiceOf(notes, ph.dur)).r), "miss", `${at}, ${how}`);
          assert.equal(verdictOf(takeOn(ph, framesAt(fps, phase), () => null).r), "unheard", `${at}, silent`);
        }
      }
    }
  }
});

test("a learner who sings detached or faster than the demo is never a miss at 4–16 frames a second, evenly or unevenly; a wrong one is never a pass", () => {
  // Wrong (before): only a miss with a hole of a whole note (3 frames over `dur`) was voided, never at 5 frames
  // a second. A note of 0.32–0.38 s then gets one frame, too few for the segmenter, and the take read a note
  // short: in review RV58's simulation (20 phrases × 4 phases a level, 5 a second) 157 of 320 level 3–6 takes
  // by a learner voicing 85 % of each note were a miss, 257 of 320 at 0.8 of the demo's pace; and a wrong last
  // note sung at that pace was the note lost, so 33 passed.
  // Uneven frames are drawn ±20 % at 4–6 a second and ±10 % from 10 a second. Uneven frames at 7–9 a second
  // have a test of their own below: there the kit's smoothing averages two frames, and the lesson turns it off.
  // [pace, voiced]: each sings at least NOTE_MIN (0.65) of the phrase's note with a pitch, the shortest the
  // lesson promises to resolve; under it (0.7 of the pace, 85 % voiced: 0.6) a note may be lost unseen
  const right = { detached: [1, 0.85], "a fifth faster": [0.8, 1], "a fifth faster, detached": [0.8, 0.85], "0.7 of the pace": [0.7, 1], "70 % voiced": [1, 0.7] };
  const frames = [];
  for (const fps of [4, 5, 6]) for (const seed of [1, 2, 3]) frames.push([fps, 0.2, seed]);
  for (const fps of [8, 10, 12, 16]) for (const seed of [1, 2]) frames.push([fps, fps >= 10 ? 0.1 : 0, seed]);
  const seen = { pass: 0, slow: 0 };
  for (let lv = 1; lv <= 6; lv++) {
    for (let item = 1; item <= 4; item++) {
      const ph = M.phrase(lv, M.seedFor(lv, item));
      const target = ph.semis.map((s) => 48 + s);
      for (const [fps, jitter, seed] of frames) {
        for (const phase of [0, 0.5]) {
          const times = framesAt(fps, phase, 12, jitter, seed + 7 * lv + 31 * item);
          const at = `level ${lv} item ${item} ${fps} fps ±${jitter * 100} % seed ${seed} phase ${phase}`;
          for (const [how, [pace, voiced]] of Object.entries(right)) {
            // Not judged ("slow"), or at 4 a second too little counted ("unheard"): never a miss
            const v = verdictOf(takeOn(ph, times, voiceOf(target, pace * ph.dur, 10, voiced)).r);
            assert.ok(v !== "miss", `${at}, right ${how}: ${v}`);
            seen[v] = (seen[v] || 0) + 1;
          }
          const forgot = target.filter((_, i) => i !== target.length >> 1);
          for (const [how, notes] of [["mirrored", mirror(target)], ["the last note turned", lastTurned(target)], ["the middle note forgotten", forgot]]) {
            for (const pace of [1, 0.8]) {
              const v = verdictOf(takeOn(ph, times, voiceOf(notes, pace * ph.dur)).r);
              assert.ok(v !== "pass", `${at}, ${how} at ${pace} of the pace: ${v}`);
            }
          }
        }
      }
    }
  }
  // Not a test that only abstains: most takes sung right are judged, and pass
  assert.ok(seen.pass > 2 * seen.slow, JSON.stringify(seen));
});

test("a wrong last note lost between frames is not a pass: the note a take is short may be the wrong one", () => {
  // C E D F G E with its last step turned (G then B♭ instead of G then E), at 0.8 of the demo's 0.45 s a note
  const ph = { semis: [0, 4, 2, 5, 7, 4], dur: 0.45 };
  const target = ph.semis.map((s) => 48 + s);
  const sung = lastTurned(target);
  assert.deepEqual(sung, [48, 52, 50, 53, 55, 58]);
  const voice = voiceOf(sung, 0.36);
  // Control: at 60 frames a second the turned note is heard, and the contour breaks: a miss
  assert.equal(verdictOf(takeOn(ph, framesAt(60, 0), voice).r), "miss");
  // At 5 frames a second, on the phases where the last note got one frame it is not a note (sparseNotes keeps
  // notes of two frames or more), and what is left (five notes right) would pass. Wrong (a pass a note short
  // stands): a phrase sung wrong passes. Where another note got one frame the take is a note short too: not
  // judged. Heard whole, a miss
  let lostIt = 0;
  for (const phase of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
    const { cap, r } = takeOn(ph, framesAt(5, phase), voice);
    const raw = M.judge(target, cap.samples);
    assert.equal(M.holeIn(cap, ph.dur), true, `phase ${phase}: precondition, a note of 0.29 s fits around one frame`);
    if (raw.outcome === "pass") lostIt += 1;
    assert.equal(verdictOf(r), raw.sung.length < 6 ? "slow" : "miss", `phase ${phase}: ${raw.sung.length} notes, raw ${raw.outcome}`);
  }
  // Phase 0.5 alone: on the others a note before the last got one frame as well, and the take is a note short
  // with a wrong note in it, or two notes short
  assert.ok(lostIt >= 1, `precondition: the turned last note was lost and the rest passed (${lostIt})`);
});

test("a semitone step that vibrato sampled 5 times a second blurs into one note is not judged; one note held is a miss", () => {
  // E F E (level 1, 0.6 s a note) with ±30 cents of 5.5 Hz vibrato, 5 frames a second: the frames catch the
  // vibrato's slow alias, the F reads 0.4–0.6 above the E around it, inside the segmenter's 0.6 jump, and the
  // three notes merge into one. Hand-built from the simulation (review RV58, L1 item 2)
  const ph = { semis: [4, 5, 4], dur: 0.6 };
  const target = ph.semis.map((s) => 48 + s);
  const trace = [[0.26, null], [0.46, 52.3], [0.66, 52.17], [0.87, 51.96], [1.07, 52.76], [1.28, 52.7], [1.48, 52.84], [1.69, 52.06], [1.89, 52.24], [2.1, 52.29]];
  const feed = (pts) => {
    const cap = M.captureNew(ph, 0);
    let v = "listen";
    for (let t = 2.3; t < 12; t += 0.205) pts.push([t, null]);
    for (const [t, midi] of pts) {
      M.captureFeed(cap, { t, midi }, false);
      v = M.captureVerdict(cap, t);
      if (v !== "listen") break;
    }
    return { cap, r: M.takeResult(target, cap, v, ph.dur) };
  };
  const blurred = feed(trace.slice());
  assert.equal(M.judge(target, blurred.cap.samples).sung.length, 1, "precondition: the three notes merged");
  // Wrong (a frame belongs to its note within the segmenter's own 0.6): no stray, a miss for a phrase sung right
  assert.equal(verdictOf(blurred.r), "slow");
  // Control: the E held through (the F and the step left out) is one note with no stray frame: a miss, as at 60
  const held = feed(trace.map(([t, m]) => [t, m == null ? null : 52 + (m - 52.4) / 3]));
  assert.equal(verdictOf(held.r), "miss");
});

test("a pass a note short on frames that could lose a note is not judged even with no stray frame: vibrato sampled that sparsely can make a wrong step read right", () => {
  // C4 F3 C4 B3 G3 C4 (0.45 s a note); the learner forgets the B and sings C4 F3 C4 G3 C4 with ±30 cents of
  // vibrato. Heard whole, C4 to G3 is 5 semitones for the phrase's 4: a miss. At 5 frames a second the frames
  // caught the vibrato low on the C4 (59.71) and high on the G3 (55.30): 4.41, 41 cents off, within the 50 that
  // count, and five notes with four steps right pass. Hand-built from the simulation (review RV58, L6 item 7)
  const ph = { semis: [12, 5, 12, 11, 7, 12], dur: 0.45 };
  const target = ph.semis.map((s) => 48 + s);
  const trace = [[0.14, null], [0.36, 59.94], [0.58, 60.26], [0.78, 53.28], [1.0, 52.99], [1.22, 59.7], [1.4, 59.71], [1.63, 59.89], [1.86, 55.3], [2.05, 55.29], [2.25, 60.19], [2.49, 59.74]];
  for (let t = 2.72; t < 12; t += 0.21) trace.push([t, null]);
  const cap = M.captureNew(ph, 0);
  let v = "listen";
  for (const [t, midi] of trace) {
    M.captureFeed(cap, { t, midi }, false);
    v = M.captureVerdict(cap, t);
    if (v !== "listen") break;
  }
  const raw = M.judge(target, cap.samples);
  assert.deepEqual([raw.outcome, raw.sung.length], ["pass", 5], "precondition: five notes, four steps right");
  assert.equal(M.holeIn(cap, ph.dur, raw.notes), false, "precondition: every frame lies on a note kept (no stray)");
  // Wrong (a pass a note short judged like a miss, only with a stray): the forgotten note and the blur pass
  assert.equal(verdictOf(M.takeResult(target, cap, v, ph.dur)), "slow");
  // Control: the same learner heard at 60 frames a second misses
  assert.equal(verdictOf(takeOn(ph, framesAt(60, 0), voiceOf([60, 53, 60, 55, 60], 0.45, 30)).r), "miss");
});

test("frames too far apart to tell the notes apart: the take is not judged ('slow'), never a miss for a phrase sung right, never a pass for a wrong one", () => {
  // Two frames a note, the segmenter's minimum: notes of 0.6 s (levels 1–2) need frames ≤ 0.3 s apart, notes of
  // 0.45 s (levels 3–6) ≤ 0.225 s. So 4 frames a second judges levels 1–2 and not 3–6; 3 a second judges none.
  const judgedAt = (lv, fps) => 1 / fps <= (lv <= 2 ? 0.3 : 0.225);
  for (let lv = 1; lv <= 6; lv++) {
    for (let item = 1; item <= 4; item++) {
      const ph = M.phrase(lv, M.seedFor(lv, item));
      const target = ph.semis.map((s) => 48 + s);
      const mirrored = mirror(target);
      for (const fps of [3, 4]) {
        for (const phase of PHASES) {
          const at = `level ${lv} item ${item} ${fps} fps phase ${phase}`;
          const right = takeOn(ph, framesAt(fps, phase), voiceOf(target, ph.dur)).r;
          const wrong = takeOn(ph, framesAt(fps, phase), voiceOf(mirrored, ph.dur)).r;
          if (judgedAt(lv, fps)) {
            assert.equal(right.outcome, "pass", `${at}: right`);
            assert.equal(wrong.outcome, "miss", `${at}: mirrored`);
          } else {
            // Wrong (judged anyway): at 4 frames a second 3 in 4 level-3 phrases sung right read as a miss, at 3 all
            assert.deepEqual([right.outcome, right.slow], ["unheard", true], `${at}: right`);
            assert.deepEqual([wrong.outcome, wrong.slow], ["unheard", true], `${at}: mirrored`);
          }
        }
      }
    }
  }
  // Not judged moves nothing and brings the phrase back, like any take not heard
  const slow = M.takeResult([48, 50, 52], { samples: framesAt(3, 0, 3).map((t) => ({ t, midi: 50 })) }, "score", 0.6);
  assert.deepEqual([slow.outcome, slow.slow], ["unheard", true]);
  assert.deepEqual({ ...M.advance({ level: 3, streak: 1 }, slow.outcome) }, { level: 3, streak: 1, moved: 0 });
  assert.equal(M.afterResult({ block: 3 }, slow.outcome), "again");
  // …and a take begun under the starting note says that first
  assert.equal(M.outcomeOf(slow.outcome, M.EARLY_SEC), "early");
});

test("a take heard too little on frames too far apart says the device was too slow; silence, or too little sung on good frames, does not", () => {
  // Below 4 frames a second a frame counts 0.25 s at most: at 2 a second a level-3 phrase sung whole (6 × 0.45 s)
  // counts about 1.35 s of the 1.5 s needed. Wrong: "I didn't hear enough", and the learner sings louder
  const ph = { semis: [0, 4, 2, 5, 7, 4], dur: 0.45 };
  const target = ph.semis.map((s) => 48 + s);
  const whole = takeOn(ph, framesAt(2, 0.5, 14), voiceOf(target, 0.45));
  assert.equal(whole.v, "unheard", `precondition: too little counted (${whole.cap.sound} of ${whole.cap.need} s)`);
  assert.deepEqual([whole.r.outcome, whole.r.slow], ["unheard", true]);
  // Controls: silence on the same frames, and a learner who sang two notes on good frames
  const silent = takeOn(ph, framesAt(2, 0.5, 14), () => null);
  assert.deepEqual([silent.v, silent.r.outcome, !!silent.r.slow], ["unheard", "unheard", false]);
  const little = takeOn(ph, framesAt(60, 0, 14), voiceOf(target.slice(0, 2), 0.45));
  assert.deepEqual([little.v, little.r.outcome, !!little.r.slow], ["unheard", "unheard", false]);
});

/**
 * Two takes from CI (run 50725429533, tests/class-melody-memory.spec.js, the quick phrase at 5 frames a second), as
 * the page recorded them up to its last pitch: [s after the turn opened, MIDI or null]; the silence after it, to the
 * capture's 8.4 s time-out, as frames 0.21 s apart, as recorded. A level-3 phrase sung whole, a little fast; no
 * stall; one frame with no pitch on two of its leaps. Counted 1.48 and 1.49 s of the 1.5 needed.
 */
const CI_DROPOUTS = [
  [[0.23, null], [0.43, 60.1], [0.65, null], [0.87, 53.1], [1.08, 54.9], [1.29, 51.9], [1.5, 52], [1.71, 57.1], [1.93, null], [2.15, 50]],
  [[0.22, null], [0.44, 60.1], [0.65, 59.9], [0.86, 53], [1.07, 59.9], [1.28, null], [1.49, 53], [1.71, 60.1], [1.92, null], [2.13, 55]],
].map((take) => take.concat(Array.from({ length: 30 }, (_, i) => [+(take[take.length - 1][0] + 0.21 * (i + 1)).toFixed(2), null])));

test("a take heard too little because the frames missed part of the singing (a stall, or a dropout on a leap at 5 frames a second) says the device was too slow; a breath, a stall that could not have held the rest, or one in the silence, does not", () => {
  const ph = { semis: [0, 4, 2, 5, 7, 4], dur: 0.45 };
  const target = ph.semis.map((s) => 48 + s);
  const fed = (frames) => takeOn(ph, frames.map(([t]) => t), (t) => (frames.find((f) => f[0] === t) || [t, null])[1]);
  // CI's own takes. Wrong (before): the frames came close enough to tell the notes apart, so not "slow": "I didn't
  // hear enough", and the learner sings louder
  for (const [k, frames] of CI_DROPOUTS.entries()) {
    const ci = fed(frames);
    assert.ok(ci.v === "unheard" && ci.cap.sound < ci.cap.need, `precondition, CI take ${k + 1}: counted too little (${ci.cap.sound} of ${ci.cap.need} s)`);
    assert.equal(M.resolvable(ci.cap, ph.dur), true, `precondition, CI take ${k + 1}: frames close enough to tell the notes apart`);
    assert.deepEqual([ci.r.outcome, ci.r.slow], ["unheard", true], `CI take ${k + 1}`);
  }
  // The same singer made by hand: a phrase sung whole a fifth faster than the demo (0.315 s a note), each note's
  // last 15 % unvoiced (a leap, a consonant), at about 5 frames a second on every phase. Never "not heard" without
  // the device's words. Precondition: some takes do time out counted too little
  const dropped = voiceOf(target, 0.315, 10, 0.85);
  let quiet = 0;
  for (const fps of [4.75, 5])
    for (const phase of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
      const { v, r } = takeOn(ph, framesAt(fps, phase, 14), dropped);
      quiet += v === "unheard" ? 1 : 0;
      assert.ok(verdictOf(r) !== "unheard", `${fps} frames a second, phase ${phase}: ${verdictOf(r)}`);
    }
  assert.ok(quiet >= 2, `precondition: ${quiet} takes counted too little`);
  // A stall: the same quick phrase, voiced throughout, and no frame from 1.1 to 1.9 s; each frame counts 0.25 s at
  // most, so about 1.35 s of 1.5 is counted (at 60 frames a second and at 5)
  const quick = voiceOf(target, 0.315);
  for (const [fps, phase] of [[60, 0], [5, 0.25], [5, 0.75]]) {
    const frames = framesAt(fps, phase, 14);
    // Control: with no stall the take is heard enough to judge (at 60 a pass; at 5 one frame on some notes, see
    // "faster than the demo" above)
    assert.equal(takeOn(ph, frames, quick).v, "score", `control: no stall at ${fps} a second`);
    const hid = takeOn(ph, frames.filter((t) => t < 1.1 || t > 1.9), quick);
    assert.ok(hid.v === "unheard" && hid.cap.sound < hid.cap.need, `precondition: counted too little at ${fps} a second (${hid.cap.sound} of ${hid.cap.need} s)`);
    assert.equal(M.resolvable(hid.cap, ph.dur), true, `precondition: frames close enough to tell the notes apart at ${fps} a second`);
    assert.deepEqual([hid.r.outcome, hid.r.slow], ["unheard", true], `${fps} frames a second`);
  }
  // Controls. At 60 frames a second the singer whose notes are voiced 70 % of the way (1.3 s of singing, a breath
  // between each two): heard too little, and a breath is no dropout. Wrong (every frame with no pitch counted): "too
  // slow" on a device that is not
  const breaths = takeOn(ph, framesAt(60, 0, 14), voiceOf(target, 0.315, 10, 0.7));
  assert.deepEqual([breaths.v, breaths.r.outcome, !!breaths.r.slow], ["unheard", "unheard", false], "breaths at 60 frames a second");
  // A learner who sang two notes (0.63 s) and stopped, with a 0.5 s stall in them: the stall cannot have held the
  // rest. Wrong (any stall in a take heard too little): "too slow"
  const two = voiceOf(target.slice(0, 2), 0.315);
  const at60 = framesAt(60, 0, 14);
  const short = takeOn(ph, at60.filter((t) => t < 0.4 || t > 0.9), two);
  assert.deepEqual([short.v, short.r.outcome, !!short.r.slow], ["unheard", "unheard", false], "two notes and a 0.5 s stall in them");
  // The same two notes and a 1.6 s stall in the silence after them, frames silent at both ends: it hid nothing.
  // Wrong (a stall anywhere counted as singing it may have hidden): "too slow"
  const after = takeOn(ph, at60.filter((t) => t < 1.2 || t > 2.8), two);
  assert.deepEqual([M.unseenSec(after.cap), after.r.outcome, !!after.r.slow], [0, "unheard", false], "two notes and a stall in the silence after");
  // Silence with the same stall: nothing sung, nothing hidden
  const silent = takeOn(ph, at60.filter((t) => t < 1.1 || t > 1.9), () => null);
  assert.deepEqual([silent.v, silent.r.outcome, !!silent.r.slow], ["unheard", "unheard", false], "silence with a stall");
});

test("a note lost in a stall is not judged; a stall that lost nothing, or a note the learner left out, is judged", () => {
  const ph = { semis: [0, 4, 2, 5, 7], dur: 0.45 }; // C E D F G, 0.45 s a note from 0.3 s: the E sounds 0.75–1.2 s
  const target = ph.semis.map((s) => 48 + s);
  const at60 = framesAt(60, 0);
  // One 0.6 s stall over the E (the main thread blocked): no frame from 0.7 to 1.3 s
  const stalled = at60.filter((t) => t < 0.7 || t > 1.3);
  assert.equal(takeOn(ph, at60, voiceOf(target, 0.45)).r.outcome, "pass", "control: no stall");
  const lost = takeOn(ph, stalled, voiceOf(target, 0.45)).r;
  // Wrong (before): the E never reached the capture, the take read C D F G and a miss dropped the level
  assert.deepEqual([lost.outcome, lost.slow], ["unheard", true]);
  // A shorter stall that leaves less of a note than the segmenter keeps: a learner at 0.36 s a note (E at
  // 0.66–1.02 s), no frame from 0.62 to 0.95 s, so the E keeps 0.07 s. Wrong (a hole was 3 frames over the
  // phrase's 0.45 s): this 0.33 s stall was no hole, and the take a miss
  const quick = takeOn(ph, at60.filter((t) => t < 0.62 || t > 0.95), voiceOf(target, 0.36));
  assert.equal(M.judge(target, quick.cap.samples).sung.length, 4, "precondition: the E was lost");
  assert.deepEqual([verdictOf(quick.r)], ["slow"]);
  // The same stall inside a held note loses nothing: still judged, and a pass (the last note, G, held 2.1–3.6 s)
  const longLast = takeOn(ph, at60.filter((t) => t < 2.4 || t > 3.0), (t) => (t >= 2.1 && t < 3.6 ? 55 : voiceOf(target, 0.45)(t)));
  assert.equal(M.holeIn(longLast.cap, ph.dur), true, "precondition: the capture has the hole");
  assert.equal(longLast.r.outcome, "pass", "a stall inside a held note");
  // …and a phrase sung wrong with that stall inside its held note is still a miss (wrong: any stall voids a take)
  const mirrored = mirror(target);
  const wrongLong = takeOn(ph, at60.filter((t) => t < 2.4 || t > 3.0), (t) => (t >= 2.1 && t < 3.6 ? mirrored[4] : voiceOf(mirrored, 0.45)(t)));
  assert.equal(M.holeIn(wrongLong.cap, ph.dur), true, "precondition: the capture has the hole");
  assert.deepEqual([wrongLong.r.outcome, !!wrongLong.r.slow], ["miss", false], "a stall inside a held note of a wrong phrase");
  // A learner who leaves a note out, with no frame lost, is judged: a miss
  const leftOut = takeOn(ph, at60, voiceOf([48, 50, 53, 55], 0.45)).r;
  assert.equal(leftOut.outcome, "miss");
  // Where a note of 0.29 s (0.65 of 0.45 s) can fall between frames, any frame in it a stray (no note kept): not
  // at 60, 16, 12 or 8 a second; at 6 and 5 (one frame in it), and at 10 (two frames 0.1 s apart, a span the
  // segmenter drops). With the take's own notes kept, none of its frames is a stray: no note was lost
  for (const [fps, hole] of [[60, false], [16, false], [12, false], [10, true], [8, false], [6, true], [5, true]]) {
    const { cap, r } = takeOn(ph, framesAt(fps, 0), voiceOf(target, 0.45));
    assert.deepEqual([M.holeIn(cap, 0.45), M.holeIn(cap, 0.45, r.notes)], [hole, false], `${fps} frames a second`);
  }
});

test("a pass a note short is not judged where a note may have been lost: the lost note may be the wrong one", () => {
  const ph = { semis: [0, 4, 2, 5, 7, 4], dur: 0.45 }; // C E D F G E: six notes, five steps, four must match
  const target = ph.semis.map((s) => 48 + s);
  const at60 = framesAt(60, 0);
  const stall = at60.filter((t) => t < 2.6 || t > 3.3); // the main thread blocked 0.7 s after the fifth note
  // The learner sings the five first notes right (0.3–2.55 s), then a wrong sixth (B♭ for E) 2.6–3.05 s
  const wrongSixth = voiceOf([48, 52, 50, 53, 55, 58], 0.45);
  assert.equal(verdictOf(takeOn(ph, at60, wrongSixth).r), "miss", "control: heard, the wrong sixth note is a miss");
  const hidden = takeOn(ph, stall, wrongSixth);
  assert.deepEqual([M.judge(target, hidden.cap.samples).outcome, M.holeIn(hidden.cap, ph.dur)], ["pass", true], "precondition: the stall hid it, and five notes pass");
  // Wrong (a pass a note short stood): the stall turned a wrong phrase into a pass
  assert.equal(verdictOf(hidden.r), "slow");
  // A learner who stops after five notes, with no frame lost, passes: one note short is within the rule
  const five = takeOn(ph, at60, voiceOf(target.slice(0, 5), 0.45)).r;
  assert.deepEqual([five.outcome, five.sung.length], ["pass", 5]);
});

test("a stall in the silence before or after the singing voids nothing; one within a note of it voids a take a note short", () => {
  const ph = { semis: [0, 4, 2, 5, 7], dur: 0.45 }; // C E D F G; v = 0.65 × 0.45 = 0.29 s
  const target = ph.semis.map((s) => 48 + s);
  // The learner forgets the D: C E F G, 0.45 s a note from 0.3 s, the last voiced frame near 2.1 s
  const forgot = voiceOf([48, 52, 53, 55], 0.45);
  const at60 = framesAt(60, 0, 6);
  const stall = (a, b) => at60.filter((t) => t < a || t > b);
  assert.equal(verdictOf(takeOn(ph, at60, forgot).r), "miss", "control: no stall, a miss");
  // Wrong (any stall in the capture voided a take a note short): a 0.6 s stall 1 s into the silence after the
  // last note made the miss "too slow to follow"
  assert.equal(verdictOf(takeOn(ph, stall(3.1, 3.7), forgot).r), "miss", "stall in the silence after");
  // Within one note (v) of the singing a note may have been sung in it: not judged. Wrong (the span not widened):
  // a stall that starts on a breath just after the last voiced frame, long enough to hold a whole note, is a miss
  assert.equal(verdictOf(takeOn(ph, stall(2.15, 2.75), forgot).r), "slow", "stall 0.05 s after the last note");
  assert.equal(verdictOf(takeOn(ph, stall(1.0, 1.6), forgot).r), "slow", "stall inside the singing");
  // And before the first note: frames resume 0.1 s before the learner starts
  const late = (t) => forgot(t - 0.8); // C from 1.1 s
  const head = at60.filter((t) => t < 0.3 || t > 1.0);
  assert.equal(verdictOf(takeOn(ph, at60, late).r), "miss", "control: a late start, no stall, a miss");
  assert.equal(verdictOf(takeOn(ph, head, late).r), "slow", "stall ending 0.1 s before the first note");
  assert.equal(verdictOf(takeOn(ph, at60.filter((t) => t < 0.05 || t > 0.4), late).r), "miss", "stall ending 0.7 s before it");
});

test("at 7–9 frames a second, ±10–20 % uneven, a phrase sung right is never a miss and a wrong one never passes", () => {
  // Wrong (the kit's smoothing on every take): it takes the median within 0.12 s each side, and with frames
  // 0.1–0.15 s apart that window sometimes holds two frames, whose median is their mean: a note invented between
  // two real ones. The review of this lesson's slow-phone fix measured 39 of 144 takes sung right at 8 a second
  // ±10 % a miss. Under SPARSE_GAP the lesson segments frame by frame (sparseNotes)
  assert.ok(M.SPARSE_GAP > 1 / 14 && M.SPARSE_GAP < 1 / 12, "about 13 frames a second");
  const seen = { pass: 0, slow: 0 };
  let invented = 0;
  for (let lv = 1; lv <= 6; lv++) {
    for (let item = 1; item <= 4; item++) {
      const ph = M.phrase(lv, M.seedFor(lv, item));
      const target = ph.semis.map((s) => 48 + s);
      const forgot = target.filter((_, i) => i !== target.length >> 1);
      for (const fps of [7, 8, 9]) {
        for (const jitter of [0.1, 0.2]) {
          for (const phase of [0, 0.5]) {
            const times = framesAt(fps, phase, 12, jitter, 3 + 7 * lv + 31 * item + fps);
            const at = `level ${lv} item ${item} ${fps} fps ±${jitter * 100} % phase ${phase}`;
            const right = takeOn(ph, times, voiceOf(target, ph.dur));
            const v = verdictOf(right.r);
            assert.ok(v !== "miss", `${at}, right: ${v} (${right.r.sung.map((m) => m.toFixed(1)).join(" ")})`);
            seen[v] = (seen[v] || 0) + 1;
            // The defect is in these frames: the kit's own smoothing reads more notes than were sung
            if (S.segmentNotes(right.cap.samples).length > target.length) invented += 1;
            for (const [how, notes] of [["mirrored", mirror(target)], ["the last note turned", lastTurned(target)], ["the middle note forgotten", forgot]]) {
              const w = verdictOf(takeOn(ph, times, voiceOf(notes, ph.dur)).r);
              assert.ok(w !== "pass", `${at}, ${how}: ${w}`);
            }
          }
        }
      }
    }
  }
  assert.ok(invented >= 10, `precondition: the kit's smoothing invents notes on these frames (${invented})`);
  assert.ok(seen.pass > 4 * seen.slow, JSON.stringify(seen));
});

test("at 5 frames a second a note heard on one frame is no note: a phrase that forgot its first note does not pass on a scoop's frame", () => {
  const ph = { semis: [4, 5, 7], dur: 0.6 }; // E F G
  const target = ph.semis.map((s) => 48 + s);
  // The learner forgets the E and sings F then G detached, each entered from 0.7 semitone below over 80 ms
  const scooped = (midis, sec) => (t) => {
    const x = t - 0.3;
    const i = Math.floor(x / sec);
    if (x < 0 || i >= midis.length || x - i * sec >= 0.85 * sec) return null;
    const into = x - i * sec;
    return midis[i] - (into < 0.08 ? 0.7 * (1 - into / 0.08) : 0);
  };
  assert.equal(verdictOf(takeOn(ph, framesAt(60, 0), scooped([53, 55], 0.6)).r), "miss", "control: at 60 a second, a miss");
  // The frames of review repro 1: the first lands in the F's scoop (52.25), the next two on the F, then the G
  const trace = new Map([[0.1, null], [0.3, 52.25], [0.5, 52.9], [0.71, 52.93], [0.91, 54.39], [1.11, 55.07], [1.31, 55.1]]);
  const times = [...trace.keys()];
  for (let t = 1.52; t < 6; t += 0.2) times.push(t);
  const { cap, r } = takeOn(ph, times, (t) => (trace.has(t) ? trace.get(t) : null));
  assert.ok(S.segmentNotes(cap.samples, { k: 1 }).some((n) => n.n === 1), "precondition: the kit keeps a note of one frame");
  // Wrong (a note of one frame kept): E F G read 52.25 52.91 55.09, and the phrase passed
  assert.ok(r.notes.every((n) => n.n >= 2), JSON.stringify(r.notes.map((n) => n.n)));
  assert.equal(verdictOf(r), "slow");
});

test("at 6 frames a second one frame with no pitch inside a note does not end it: a phrase sung right still passes", () => {
  const ph = { semis: [0, -3, 0, 4, 0], dur: 0.6 }; // C A C E C, the last C 2.7–3.3 s
  const target = ph.semis.map((s) => 48 + s);
  const times = framesAt(6, 0, 9);
  const voice = voiceOf(target, 0.6);
  assert.equal(verdictOf(takeOn(ph, times, voice).r), "pass", "control: every frame heard");
  // The detector drops the frame at 3.0 s: the last C keeps 2.83 s and 3.17 s, 0.33 s apart, more than the
  // kit's gapSec (0.15 s) across the frame between. Wrong (no bridge): the C split into two notes of one frame,
  // both too short, and the phrase sung right read C A C E: a miss
  const dropped = (t) => (Math.abs(t - 3) < 0.01 ? null : voice(t));
  const { cap, r } = takeOn(ph, times, dropped);
  assert.equal(S.segmentNotes(cap.samples, { k: 1 }).length, 4, "precondition: the kit loses the last note");
  assert.equal(verdictOf(r), "pass");
});

test("at 7 frames a second one frame an octave off (a detector slip) does not lose its note: a phrase sung right still passes", () => {
  const ph = { semis: [4, 5, 7, 12, 11, 7], dur: 0.45 }; // E F G C B G; the F 0.75–1.2 s
  const target = ph.semis.map((s) => 48 + s);
  const times = framesAt(7, 0);
  const voice = voiceOf(target, 0.45);
  assert.equal(verdictOf(takeOn(ph, times, voice).r), "pass", "control: no slip");
  // The F gets three frames (0.86, 1.0, 1.14 s); the middle one reads an octave up
  const slipped = (t) => (Math.abs(t - 1) < 0.01 ? voice(t) + 12 : voice(t));
  const { cap, r } = takeOn(ph, times, slipped);
  // Wrong (frame by frame, no fold): the slip splits the F into two frames that are never a note, and the
  // phrase sung right reads E G C B G, a miss. The kit's smoothing folds it on dense frames, not on these
  assert.equal(S.segmentNotes(cap.samples, { k: 1 }).filter((n) => n.n >= 2).length, 5, "precondition: the F is lost");
  assert.equal(verdictOf(r), "pass", r.notes.map((n) => n.midi.toFixed(1)).join(" "));
});

test("at 7 frames a second two frames with no pitch inside a note do not end it; a phrase sung right still passes", () => {
  const ph = { semis: [4, 2, 0], dur: 0.6 }; // E D C; the C 1.5–2.1 s
  const target = ph.semis.map((s) => 48 + s);
  const times = framesAt(7, 0);
  const voice = voiceOf(target, 0.6);
  // The C's frames at 1.57, 1.71, 1.86 and 2.0 s; the detector loses the two in the middle (0.43 s between the
  // frames it heard, under BRIDGE_SEC)
  const lost = (t) => (t > 1.65 && t < 1.9 ? null : voice(t));
  const { cap, r } = takeOn(ph, times, lost);
  // Wrong (only one frame bridged): the C became two notes of one frame, both dropped, and the take read E D
  assert.equal(S.segmentNotes(cap.samples, { k: 1 }).filter((n) => n.n >= 2).length, 2, "precondition: the C is lost");
  assert.equal(verdictOf(r), "pass", r.notes.map((n) => n.midi.toFixed(1)).join(" "));
  assert.ok(M.BRIDGE_SEC >= 0.43 && M.BRIDGE_SEC < 0.6, "two frames lost at 7 a second, not three");
});

test("at 10 frames a second a detached last note read on two frames is a note: a phrase sung right is judged; one frame is still no note", () => {
  // E D C (0.45 s a note in the demo) sung a fifth faster (0.36 s a note), detached: each note sounds 0.288 s, its
  // onset scooped from 0.7 below for 0.02 s. The C sounds 1.02–1.308 s; frames at 1.025 s (the scoop), 1.125 and
  // 1.225 s on it, then silence
  const ph = { semis: [4, 2, 0], dur: 0.45 };
  const target = ph.semis.map((s) => 48 + s);
  const detached = (sounds) => (t) => {
    const i = Math.floor((t - 0.3) / 0.36);
    const into = t - 0.3 - i * 0.36;
    if (!(t >= 0.3 && i < target.length) || into >= sounds[i]) return null;
    return target[i] - (into < 0.02 ? 0.7 : 0);
  };
  const times = framesAt(10, 0.25);
  const { cap, r } = takeOn(ph, times, detached([0.288, 0.288, 0.288]));
  const onC = cap.samples.filter((f) => f.t > 1.1 && Number.isFinite(f.midi));
  assert.equal(onC.length, 2, "precondition: the C is read on two frames after its scoop");
  // Wrong (the kit's 0.12 s): the C's two frames span 0.1 s, first to last, and it was dropped. The take read E D,
  // a note short, and was not judged; at 7 a second the same two frames span 0.14 s and count
  assert.equal(S.segmentNotes(cap.samples, { k: 1 }).filter((n) => n.n >= 2).length, 2, "precondition: the kit's 0.12 s drops the C");
  assert.equal(verdictOf(r), "pass", r.notes.map((n) => n.midi.toFixed(1)).join(" "));
  // Control: the C read on one frame (it sounds 0.15 s) is still no note, and the take that forgot it never passes
  const short = takeOn(ph, times, detached([0.288, 0.288, 0.15]));
  assert.equal(short.cap.samples.filter((f) => f.t > 1.1 && Number.isFinite(f.midi)).length, 1, "precondition: one frame on the C");
  assert.equal(M.judge(target, short.cap.samples).notes.length, 2, "the C's one frame is no note");
  assert.notEqual(verdictOf(short.r), "pass");
});

/** The starting note's 1.1 s (0.8 s + 0.3 s of tail) on frames `wallMs` long; `offAt` the frames that are off its pitch. */
function cueFrames(wallMs, offAt) {
  const s3 = { early: 0, earlyN: 0 };
  const cue = 52;
  const ev = { startNote: true };
  let warned = false;
  let t = 0;
  for (let k = 0; t < 1.1; k++) {
    const ms = Array.isArray(wallMs) ? wallMs[k] : wallMs;
    if (ms == null) break;
    t += ms / 1000;
    const frame = { dtMs: Math.min(50, ms), wallDtMs: ms };
    // The note's own echo on the other frames (or silence), a fifth above it on the off ones (foldDist 5)
    const midi = offAt.includes(k) ? cue + 7 : k % 2 ? cue : null;
    if (M.earlyFrame("cue", ev, midi, cue, true)) M.earlyAdd(s3, S.frameSec(frame));
    warned = warned || M.earlyWarn(s3);
  }
  return { s3, warned, counted: M.earlyCounted(s3) };
}

test("one frame off the starting note is not a verdict: it makes no miss 'early' and brings no warning, even when it stands for 0.25 s; two do", () => {
  // 4 frames a second: one frame is 0.25 s, all of EARLY_SEC. Wrong (before): that one frame made a miss "early"
  // and a silent take "early" ("you came in before the note ended") from one detector glitch
  const one = cueFrames(250, [2]);
  assert.equal(one.s3.early, 0.25, "the frame is counted…");
  assert.equal(one.counted, 0, "…but one frame is not enough");
  assert.equal(M.outcomeOf("miss", one.counted), "miss");
  assert.equal(M.outcomeOf("unheard", one.counted), "unheard");
  assert.equal(one.warned, false, "no 'wait for the starting note to end' after one frame");
  const two = cueFrames(250, [1, 2]);
  assert.equal(two.counted, 0.5);
  assert.equal(M.outcomeOf("miss", two.counted), "early");
  assert.equal(M.outcomeOf("unheard", two.counted), "early");
  assert.equal(two.warned, true);
  assert.equal(M.outcomeOf("pass", two.counted), "pass", "a pass stands");
  // 5 and 8 frames a second: one frame (0.2, 0.125 s) reached the warning's EARLY_SEC / 2 alone; two still warn
  for (const ms of [200, 125]) {
    assert.equal(cueFrames(ms, [3]).warned, false, `${ms} ms: one frame`);
    assert.equal(cueFrames(ms, [3, 4]).warned, true, `${ms} ms: two frames`);
  }
  // 60 frames a second: the first frame after a 300 ms stall stands for 0.25 s; alone it is still one frame
  const stall = [...Array(10).fill(16.7), 300, ...Array(30).fill(16.7)];
  const afterStall = cueFrames(stall, [10]);
  assert.equal(afterStall.s3.early, 0.25);
  assert.equal(M.outcomeOf("unheard", afterStall.counted), "unheard");
  // Unchanged at 60 frames a second: 15 frames off (0.25 s) make a miss early, 8 (0.13 s) warn, 7 do not
  const sixty = (n) => cueFrames(16.7, Array.from({ length: n }, (_, i) => 20 + 2 * i));
  assert.equal(M.outcomeOf("miss", sixty(15).counted), "early");
  assert.equal(M.outcomeOf("miss", sixty(14).counted), "miss");
  assert.equal(sixty(8).warned, true);
  assert.equal(sixty(7).warned, false);
  // The echo of the note itself never counts, however many frames
  assert.deepEqual([cueFrames(250, []).s3.earlyN, cueFrames(16.7, []).s3.earlyN], [0, 0]);
});

test("step 1's 'Just listen for now' counts the singing's wall time: three frames at 5 a second are 0.6 s, as 36 at 60", () => {
  const sing = (wallMs) => ({ dtMs: Math.min(50, wallMs), wallDtMs: wallMs, sounding: true, rawFreq: 196 });
  const feed = (frames, refOn = false) => frames.reduce((s, f) => M.listenSung(s, f, refOn), 0);
  // Wrong (the engine's 50 ms-capped dtMs): three 200 ms frames were 0.15 s, the cue came after 12 frames (2.4 s)
  assert.ok(feed([sing(200), sing(200), sing(200)]) >= M.LISTEN_SUNG - 1e-9);
  assert.ok(feed([sing(200), sing(200)]) < M.LISTEN_SUNG);
  assert.ok(Math.abs(feed(Array(36).fill(sing(16.7))) - 0.6) < 0.01);
  // Controls: the piano heard in the microphone, and a frame with no pitch, are not the learner singing
  assert.equal(feed([sing(200), sing(200), sing(200)], true), 0);
  assert.equal(feed([{ wallDtMs: 200, dtMs: 50, sounding: true, rawFreq: 0 }, { wallDtMs: 200, dtMs: 50, sounding: false, rawFreq: 196 }]), 0);
  // A frame after a 2 s hidden tab is at most 0.25 s
  assert.equal(feed([sing(2000)]), S.FRAME_MAX_SEC);
});
