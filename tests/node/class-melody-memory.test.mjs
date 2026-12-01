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

function load() {
  const win = {};
  const ctx = { window: win, console, Math };
  runInNewContext(read("js/modes/class-kit.js"), ctx);
  runInNewContext(read("js/modes/melody-memory.js"), ctx);
  return win.VTClassLogic.melodyMemory;
}
const M = load();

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
