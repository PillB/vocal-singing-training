/**
 * Holding a note over a chord (s32): your note sounds first, the other voices enter one at a time, you stay on yours.
 *
 * A class-2 lesson mode (docs/65-CLASS-2-INTERMEDIATE.md) on the shared
 * four-step controller in js/modes/class-kit.js. The chord is C major around
 * C3 (C3 E3 G3, moved by the learner's octave); "your note" turns each round:
 * root, third, fifth. The other two enter in the class's order (root, third,
 * fifth, leaving yours out), one every 3 s, and all end together.
 *
 *   1 · Listen        the demo voice sings your note alone for 2 s, then the
 *                     piano adds the other two, one every 3 s (the voice is
 *                     "you", the piano is "the others"); the microphone only
 *                     feeds the speaker-bleed probe
 *   2 · Together      the same, with the piano doubling your note (vel 0.5)
 *                     while you sing it; your pitch shows live, never scored
 *   3 · On your own   the piano gives your starting note for 1.2 s and then
 *                     plays only the other voices (vel 0.32: no louder than a
 *                     voice). This is the only step measured
 *   4 · How was it?   after the fifth's round: the kit's effort 0–10 and
 *                     discomfort boxes
 *
 * A demo or guide cut short (the app's piano stopped, the auto-piano
 * unticked) is never taken as heard: its step stays, the entry chips stop
 * where it was cut, and the cue and header ask for "Listen again".
 *
 * What step 3 measures, per entry (from 0.3 s after the voice enters, the
 * time choral singers take to re-tune, to the next event): the median pitch
 * against your note and against your own note before anything entered
 * ("drift"), its spread, and whether a voice pulled you — a shift of 30 cents
 * or more toward the voice that just entered that leaves you further from
 * your note than you began (tuning onto your note from flat or sharp is a
 * correction, not a pull), or 0.3 s within ±35 cents of another chord
 * tone. An entry is "held" when it was not pulled and you sang
 * within ±40 cents (a just-tuned third, −14 cents, is inside) for at least
 * 60 % of the window. The pitch is read through a ±0.1 s running median (one
 * vibrato cycle), so a centred vibrato counts as its centre, the pitch a
 * listener hears, not as frames out of tune. These are estimates of the
 * sound's pitch; nothing here measures the larynx, the breath or "tonal
 * independence".
 *
 * The times are wall seconds: each frame counts the time since the one
 * before, up to the kit's 0.25 s, so a busy phone drawing 5 frames a second
 * is timed like a desktop at 60. Time nobody watched counts for no one: a
 * stay's first frame adds at most 1.5 typical frame gaps toward a pull
 * (after a stall the frame stands for 0.25 s the singer may have spent
 * anywhere), and a frame after a gap a whole lock fits in (0.3 s) covers
 * none of the window. Doubt is never "held" either: a stay that is a lock
 * only with its first frame's whole time is "not heard" (at 60 a second a
 * 0.1 s long task cut a 0.4 s lock to 0.26–0.29 s, and a wrong singer read
 * "held"); through a speaker the set-aside run keeps its whole time, so
 * there the doubt is "can't tell you from the speaker". So a page that
 * draws in bursts between such stalls (0.2 s at 60 a second, then 0.3 s or
 * more of nothing) is "not heard", a held note too. Under 4 looks a second
 * on average the frames cannot time a 0.3 s lock and an entry is "not
 * heard" as well; frames under 50 ms apart are one look (a page that draws
 * in pairs, 17 ms then 280 ms apart, looks 3.4 times a second, not 6.7).
 * The engine's frames at a nominal 4 a second arrive about 0.26 s apart,
 * so in practice the lesson needs about 4.1 frames a second delivered. An
 * entry the frames could not follow says so ("this device stalled or read
 * your voice too few times a second"), not "I didn't hear you".
 *
 * What a slow phone cannot tell, measured at 24 frame phases (node tests
 * "slow-phone limit"; at 60 a second each of these reads right):
 *   – a stay is timed to one frame: a 0.25 s touch of another tone reads as
 *     a lock at 25 % of phases at 5 frames a second and 50 % at 6, and a
 *     0.35 s lock is caught at 75 % at 5 a second (0.5 s always). A lock of
 *     exactly 0.3 s is on the edge at any rate: 60 a second times it just
 *     under 0.3 s, 5 a second catches it at half the phases;
 *   – the ±0.1 s median finds no neighbour under 10 a second, so a vibrato
 *     wider than ±40 cents is judged frame by frame: ±50 cents held on the
 *     note reads "off" at 42 % of entries at 5 a second;
 *   – a 5.5 Hz vibrato sampled 5 or 6 times a second aliases into a slow
 *     swing the window medians do not average out: under a ±25-cent vibrato
 *     a true 35-cent drift reads 16 to 56 cents (32 to 38 at 60 a second). It
 *     is "held" at 27 % of entries at 5 and at 6 a second (4 % at 8, none at
 *     12), and a right singer 20 cents off is "pulled" at 17–21 %. A vibrato
 *     at the frame rate itself (6 Hz at 6 a second, 29 % held) is sampled at
 *     one phase and has no spread to warn of it, so no abstention keyed to
 *     the frames' spread can catch it. At 6–8 frames a second these were the
 *     same before frames were counted in wall time; at 5 the old count read
 *     half the entries "not heard";
 *   – a phone that paces its frames unevenly is timed as an even one at its
 *     mean rate, to one frame of the longer gap: at 150 ms then 280 ms
 *     (4.65 a second) a 0.4 s lock reads "held" at 15 % of phases (7 of 48);
 *   – at exactly 10 a second the ±0.1 s median's edge falls on the frames,
 *     and a 0.5 s lock is timed 0.29999… s and reads "held" at 3 of 12
 *     phases (as before frames were counted in wall time);
 *   – a long task leaves the length of a stay next to it in doubt: with one
 *     a second (0.05–0.15 s, at 60 a second, 400 rounds) a 0.25 s touch of
 *     another tone reads "not heard" in 8 % of rounds and "pulled" in 0.5 %
 *     (6 % before the stall's time was capped), and a 0.4 s lock "not heard"
 *     in 7 %, "held" in 5 % (6 % before: the frames next to the stall lose
 *     their median's neighbours and some of the lock is never seen);
 *   – a page that draws in pairs (17 ms, then 280 ms apart) looks 3.4 times a
 *     second: "not heard", a held note too;
 *   – the shares (voiced, in tune, set aside) weigh each frame by the time
 *     since the one before: a frame after a long task (0.05–0.15 s at 30 a
 *     second) weighs that whole gap, where the old count gave it at most
 *     0.1 s, so an entry on the edge of 60 % in tune can turn either way
 *     (4 of 600 rounds with one such long task a second, 2 each way).
 *
 * The speaker. With echo cancellation off, the piano coming out of a speaker
 * reaches the microphone, and a voice plus a piano tone is a mixture a
 * one-pitch detector cannot read: in the browser test a held C3 under the
 * piano's E3 read as D♯3 (between the two) or an octave low, and the full
 * chord mostly as no pitch at all. So when the step-1 probe heard the speaker
 * (15 % of its frames or more), or ran too briefly to tell, a frame taken
 * while a piano tone sounds is evidence only when it sits within ±60 cents
 * of your note's pitch class; any other frame (on a piano tone, between two,
 * an octave off, or no pitch) may be the speaker and is set aside. An entry
 * with more than 40 % set aside, or with 0.3 s of set-aside frames in a row
 * on another chord tone (a pull and the speaker look the same there, and
 * judging only the rest would credit the pull as held), is "can't tell you
 * from the speaker — use headphones" and counts neither way. Each step-1
 * listen counts the speaker afresh, so headphones put on after the warning
 * are believed at the next listen. With headphones (probe clear) every
 * frame is yours, so sliding onto the entering voice reads as "pulled",
 * which is the mistake this lesson trains.
 *
 * Even one voice can read an octave off. So "held" compares pitch classes
 * (octave-folded cents); "pulled" uses the unfolded pitch, in your own
 * octave, and only within a fifth of your note, so an octave slip or a
 * common sub-harmonic of two tones (C3 + G3 → C2) is never read as a pull.
 *
 * The pure decisions sit above the browser guard as VTClassLogic.chordHold
 * so tests/node/class-chord-hold.test.mjs runs them without a page.
 */
(function (global) {
  "use strict";
  const S = global.VTClassScoring;
  if (!S) return;

  /* ——————————————————————— Pure decisions ——————————————————————— */

  const CFG = Object.freeze({
    /** C3; the learner's octave moves it by whole octaves. */
    root: 48,
    triad: Object.freeze([0, 4, 7]),
    /** Steps 1 and 2: your note alone for 2 s, then a voice every 3 s (8 s in all). */
    demo: Object.freeze({ alone: 2, every: 3 }),
    /** Step 3: the starting note, your note alone, then the two entries (9.2 s in all). */
    solo: Object.freeze({ cue: 1.2, alone: 2, every: 3 }),
    /** Choral singers re-tune 0.2–0.26 s after a voice enters (IM64): the window opens after that. */
    settle: 0.3,
    /** In tune: ±40 cents of your note (a just third, −14 cents, is inside; IM65). */
    tolCents: 40,
    heldShare: 0.6,
    pullCents: 30,
    lockCents: 35,
    lockSec: 0.3,
    /**
     * A stay's first frame adds at most 1.5 of its window's typical frame
     * gaps: the stay began somewhere in the gap before that frame, and after
     * a stall (0.5 s with no frame at 60 a second) that gap is time nobody
     * watched. 1.5 is what a stay began before its first frame on average
     * when one frame was dropped (half the two-frame gap, plus half a frame
     * for the end a run does not count); beyond that nothing is credited.
     * Frames after the first add their whole time (both ends seen on the
     * tone). At an even rate every gap is typical and nothing changes.
     */
    firstMax: 1.5,
    /** With the speaker heard, a frame within ±60 cents of your note's pitch class is still yours. */
    ownCents: 60,
    /** More than this share set aside as maybe the speaker: the entry counts neither way. */
    bleedMax: 0.4,
    /** The step-1 probe "heard the speaker" from this share of its frames (it needs 20 to tell). */
    probeShare: 0.15,
    probeFrames: 20,
    /** Less voice than this share of the window: you were not singing. */
    voicedMin: 0.3,
    /** Less of the window than this share watched by frames (a stalled tab, a page drawing in bursts): not heard. Under 4 looks a second: not heard either (tooSparse). */
    coverMin: 0.5,
    /** Frames closer than this (s) are one look at the voice: a page that draws in pairs 17 ms apart looks at half its frame rate. */
    lookSec: 0.05,
    /** Your own note before the entries needs this much voice to serve as the drift baseline. */
    baseMinSec: 0.4,
    /** A piano tone's sound in the microphone lasts a little past its end. */
    tail: 0.35,
    /**
     * Each frame's pitch is the median of the frames within ±0.1 s: about one
     * vibrato cycle (5–6 Hz), so a centred vibrato reads as its centre (the
     * pitch heard), while a step onto another note keeps its edges and length.
     */
    smoothSec: 0.1,
    vel: Object.freeze({ demo: 0.36, double: 0.5, layer: 0.32, cue: 0.42 }),
    voiceGain: 0.13
  });
  /** A fifth (and the lock band around it): how far "pulled" looks from your note. */
  const REACH = 700 + CFG.lockCents;
  const ROLES = Object.freeze(["root", "third", "fifth"]);
  const OUTCOMES = Object.freeze(["held", "pulled", "off", "stopped", "bleed", "silent"]);
  /** Outcomes that count as measured (a hold or a miss); "bleed" and "silent" count neither way. */
  const MEASURED = Object.freeze(["held", "pulled", "off", "stopped"]);
  const RESULT_MS = 3500;

  function finite(x) {
    return typeof x === "number" && Number.isFinite(x);
  }
  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }
  /** Cents to the nearest octave: the same pitch class reads as 0. */
  function foldCents(c) {
    return Math.abs(c) > 600 ? ((((c + 600) % 1200) + 1200) % 1200) - 600 : c;
  }
  function sdOf(list) {
    const a = (list || []).filter(finite);
    if (a.length < 2) return null;
    const m = a.reduce((s, x) => s + x, 0) / a.length;
    return Math.round(Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length));
  }

  /**
   * The chord of a round: your note (root, third, fifth in turn) and the
   * other two in the order they enter (the class's order, yours left out).
   */
  function chordFor(round, shift) {
    const r = Math.floor(Number(round) || 0);
    const k = ((r % 3) + 3) % 3;
    const base = CFG.root + 12 * (Math.round(Number(shift)) || 0);
    const tones = CFG.triad.map((s) => base + s);
    return Object.freeze({
      index: k,
      role: ROLES[k],
      mine: tones[k],
      others: Object.freeze(tones.filter((_, i) => i !== k)),
      tones: Object.freeze(tones)
    });
  }

  /**
   * Steps 1 and 2. "listen": the demo voice sings your note, the piano adds
   * the others. "together": the piano doubles your note (you sing it) and
   * adds the others. Every tone ends at the same moment.
   */
  function demoEvents(ch, kind) {
    const d = CFG.demo;
    const entries = ch.others.map((_, j) => d.alone + d.every * j);
    const end = d.alone + d.every * ch.others.length;
    const listen = kind === "listen";
    const events = [listen ? { at: 0, dur: end, midi: ch.mine, kind: "voice", vowel: "a", gain: CFG.voiceGain } : { at: 0, dur: end, midi: ch.mine, kind: "piano", vel: CFG.vel.double }];
    ch.others.forEach((m, j) => events.push({ at: entries[j], dur: end - entries[j], midi: m, kind: "piano", vel: listen ? CFG.vel.demo : CFG.vel.layer }));
    return { events, entries, end };
  }

  /**
   * Step 3: your starting note for 1.2 s, then only the other voices. Times
   * in s from the plan's start. `base` is the window of your own note before
   * anything entered; `windows[j]` is entry j's, from 0.3 s after it enters
   * to the next event.
   */
  function soloPlan(ch) {
    const s = CFG.solo;
    const first = s.cue + s.alone;
    const entries = ch.others.map((_, j) => first + s.every * j);
    const end = first + s.every * ch.others.length;
    const events = [{ at: 0, dur: s.cue, midi: ch.mine, kind: "piano", vel: CFG.vel.cue }];
    ch.others.forEach((m, j) => events.push({ at: entries[j], dur: end - entries[j], midi: m, kind: "piano", vel: CFG.vel.layer }));
    const windows = entries.map((t, j) => [t + CFG.settle, j + 1 < entries.length ? entries[j + 1] : end]);
    return { events, cueEnd: s.cue, entries, end, base: [s.cue + CFG.settle, entries[0]], windows };
  }

  /** The piano tones sounding `t` s into a step-3 plan (each a little early and late, for the bleed's lag). */
  function soundingAt(plan, ch, t) {
    const out = [];
    if (t >= -0.05 && t <= plan.cueEnd + CFG.tail) out.push(ch.mine);
    plan.entries.forEach((e, j) => {
      if (t >= e - 0.05 && t <= plan.end + CFG.tail) out.push(ch.others[j]);
    });
    return out;
  }

  /**
   * With the speaker in the microphone: while a piano tone sounds, a frame
   * off your note's pitch class (on a piano tone, between two, an octave
   * off, or no pitch at all) may be the speaker or the mixture fooling the
   * detector. Nothing sounding: the frame is yours.
   */
  function maySpeaker(midi, mine, sounding) {
    if (!sounding || !sounding.length) return false;
    return !(finite(midi) && Math.abs(foldCents(100 * (midi - mine))) <= CFG.ownCents);
  }

  /**
   * What the step-1 probe (VTClassKit.bleedFeed: frames while the reference
   * sounded, and how many had a pitch while the learner was asked to stay
   * silent) says: "unknown" (fewer than 20 frames), "heard" (15 % or more)
   * or "clear". The kit's own note waits for 40 %; scoring is stricter,
   * because a mixture misleads the detector long before it dominates.
   */
  function probeState(probe) {
    const p = probe || {};
    if (!(p.frames >= CFG.probeFrames)) return "unknown";
    return p.heard / p.frames >= CFG.probeShare ? "heard" : "clear";
  }
  /**
   * Whether step 3 sets aside frames that may be the speaker: unless the
   * probe is clear (headphones). A clear probe trusts every frame, so a
   * slide onto the entering voice reads as a pull.
   */
  function bleedOn(probe) {
    return probeState(probe) !== "clear";
  }
  /**
   * The probe that speaks for the learner's setup now: the latest step-1
   * listen once it has heard enough frames, otherwise the last one that did.
   * Each listen starts a fresh count, so a learner who puts headphones on
   * after the warning is believed at the next listen, not outvoted by the
   * speaker frames of earlier rounds.
   */
  function probeOf(cur, prev) {
    return cur && cur.frames >= CFG.probeFrames ? cur : prev || cur || null;
  }

  /** The other chord tones in cents from your note, in any octave within a fifth (the lock targets). */
  function lockTargets(ch) {
    const out = [];
    ch.tones.forEach((m) => {
      if (m === ch.mine) return;
      [-1200, 0, 1200].forEach((o) => {
        const c = 100 * (m - ch.mine) + o;
        if (Math.abs(c) <= REACH) out.push({ cents: c, midi: m });
      });
    });
    return out;
  }

  /**
   * Each voiced sample's pitch as the median of the voiced samples within
   * ±0.1 s (time-sorted list): vibrato and a one-frame octave slip go, a held
   * step to another note stays as long as it was.
   */
  function smooth(list) {
    const near = (a, b) => Math.abs(a.t - b.t) <= CFG.smoothSec;
    return list.map((s, i) => {
      if (!finite(s.midi)) return s;
      const win = [s.midi];
      for (let j = i - 1; j >= 0 && near(s, list[j]); j--) if (finite(list[j].midi)) win.push(list[j].midi);
      for (let j = i + 1; j < list.length && near(s, list[j]); j++) if (finite(list[j].midi)) win.push(list[j].midi);
      return { t: s.t, midi: S.median(win) };
    });
  }

  /**
   * Samples { t (s into the plan), midi | null } in time order, smoothed,
   * each with the wall seconds it stands for (dt): the time since the one
   * before, up to the kit's FRAME_MAX_SEC (0.25 s), and that time uncapped
   * (gap). A busy phone draws 5 frames a second; a cap of 0.1 s counted each
   * of its frames as half the time it stands for, so a learner who sang the
   * whole round read "not heard" (review RV58).
   */
  function prepare(samples) {
    const list = (samples || [])
      .filter((s) => s && finite(s.t))
      .map((s) => ({ t: s.t, midi: finite(s.midi) ? s.midi : null }))
      .sort((a, b) => a.t - b.t);
    let prev = null;
    return smooth(list).map((s) => {
      const dt = S.stepSec(prev, s.t);
      const gap = prev == null ? 0 : s.t - prev;
      prev = s.t;
      return { t: s.t, midi: s.midi, dt, gap };
    });
  }
  function inWindow(list, w) {
    return list.filter((f) => f.t >= w[0] && f.t < w[1]);
  }
  /**
   * A window's frames under 4 looks a second on average (their mean gap over
   * the kit's FRAME_MAX_SEC, 0.25 s) cannot time a 0.3 s lock: it can fall
   * between two of them, and the entry would read "held" over a pull it never
   * saw. Such a window is "not heard". The mean, not each gap: a phone that
   * paces its frames unevenly (150 ms, then 280 ms) times a stay as well as
   * an even one at the same rate. A frame under CFG.lookSec after the last
   * look is part of it (a frame repeated by an audio clock that did not
   * move, or a page that draws two frames at once and then stalls): it adds
   * no new look at the voice.
   */
  function tooSparse(frames) {
    let last = -Infinity;
    // 1 µs for the rounding of summed times
    const n = frames.filter((f) => (f.t - last >= CFG.lookSec - 1e-6 ? ((last = f.t), true) : false)).length;
    // 1 µs for the rounding of summed times: frames exactly 0.25 s apart are 4 a second
    return n < 2 || (frames[frames.length - 1].t - frames[0].t) / (n - 1) > S.FRAME_MAX_SEC + 1e-6;
  }
  /** A window's typical frame gap: the median of its frames' gaps, up to the kit's FRAME_MAX_SEC. */
  function typGap(frames) {
    const m = S.median(frames.map((f) => f.gap).filter((g) => g > 0));
    return m == null ? S.FRAME_MAX_SEC : Math.min(m, S.FRAME_MAX_SEC);
  }
  /** The octave you sing in, against your note, from voiced frames (0 when none). */
  function octaveOf(frames, mine) {
    const m = S.median(frames.filter((f) => finite(f.midi)).map((f) => 100 * (f.midi - mine)));
    return m == null ? 0 : Math.round(m / 1200);
  }

  /** Your own note before anything entered: its voiced seconds, octave and median cents (within a fifth). */
  function baselineOf(list, ch, plan, on) {
    const frames = inWindow(list, plan.base).filter((f) => finite(f.midi) && !(on && maySpeaker(f.midi, ch.mine, soundingAt(plan, ch, f.t))));
    const sec = frames.reduce((s, f) => s + f.dt, 0);
    if (!frames.length) return { sec: 0, k: null, cents: null };
    const k = octaveOf(frames, ch.mine);
    const norm = frames.map((f) => 100 * (f.midi - ch.mine) - 1200 * k).filter((c) => Math.abs(c) <= REACH);
    return { sec, k, cents: sec >= CFG.baseMinSec ? S.median(norm) : null };
  }

  function breakRun(acc) {
    acc.run = 0;
    acc.runTo = null;
  }
  /** What a frame adds to a stay of `run` s: its whole time, or for the stay's first frame at most CFG.firstMax typical gaps. */
  function stayAdd(run, dt, typ) {
    return run > 0 ? dt : Math.min(dt, CFG.firstMax * typ);
  }
  /**
   * The longest stay within ±35 cents of one other chord tone, timed two
   * ways: `run` (lockMax) with the first frame capped, the least the stay
   * may have lasted, and `runHi` (lockHi) with its whole time, the most. A
   * pull needs the least to reach 0.3 s; "held" needs the most under it.
   */
  function lockStep(acc, cn, dt, o) {
    const hit = o.lock.find((x) => Math.abs(cn - x.cents) <= CFG.lockCents);
    if (!hit) {
      breakRun(acc);
      return;
    }
    if (acc.runTo !== hit.midi) {
      acc.run = 0;
      acc.runHi = 0;
      acc.runTo = hit.midi;
    }
    acc.run += stayAdd(acc.run, dt, o.typ);
    acc.runHi += dt;
    if (acc.runHi > acc.lockHi) acc.lockHi = acc.runHi;
    if (acc.run > acc.lockMax) {
      acc.lockMax = acc.run;
      acc.lockTo = hit.midi;
    }
  }
  /**
   * A frame set aside as maybe the speaker that sits on another chord tone
   * (in your octave, within the lock band). 0.3 s of them in a row is as
   * likely you sliding onto that voice as the speaker playing it: setting
   * them aside and judging the rest would credit a pull as "held". Each
   * frame keeps its whole time, the first after a stall too: too long a run
   * here can only make the entry "can't tell" (counted neither way), never
   * a wrong verdict, and too short a one let a slide read "held".
   */
  function asideStep(acc, f, o) {
    const cn = finite(f.midi) ? 100 * (f.midi - o.ch.mine) - 1200 * o.k : null;
    const onTone = cn != null && o.lock.some((x) => Math.abs(cn - x.cents) <= CFG.lockCents);
    acc.aside = onTone ? acc.aside + f.dt : 0;
    if (acc.aside > acc.asideMax) acc.asideMax = acc.aside;
  }
  /**
   * One frame of an entry window into its sums. `cover` is the window's own
   * time the frames watched: the first one's time before the window opened
   * is not the window's (a tab that stopped drawing part-way through is not
   * credited with it), and a frame after a gap a whole lock fits in (0.3 s
   * or more) watched none of it: a page that draws in bursts between stalls
   * (60 a second for 0.2 s, then 0.45 s of nothing) would otherwise read as
   * two thirds watched with under one third seen, and a lock inside a stall
   * as "held". The shares the verdict compares (voiced, in tune, set aside,
   * of the total) keep each frame's whole time: while no gap is over 0.1 s
   * (20 frames a second and up, no long task) the same sums as before frames
   * were counted in wall time; a frame after a longer gap weighs all of it,
   * up to 0.25 s (see the header's slow-phone limits).
   */
  function addFrame(acc, f, o) {
    acc.total += f.dt;
    if (f.gap < CFG.lockSec) acc.cover += Math.min(f.dt, f.t - o.from);
    const bleed = o.on && maySpeaker(f.midi, o.ch.mine, soundingAt(o.plan, o.ch, f.t));
    if (bleed) {
      acc.excl += f.dt;
      asideStep(acc, f, o);
    } else acc.aside = 0;
    if (bleed || !finite(f.midi)) {
      breakRun(acc);
      return;
    }
    const c = 100 * (f.midi - o.ch.mine);
    acc.voiced += f.dt;
    if (Math.abs(foldCents(c)) <= CFG.tolCents) acc.inTune += f.dt;
    // In your own octave, and only within a fifth: an octave slip or a sub-harmonic is never a pull
    const cn = c - 1200 * o.k;
    if (Math.abs(cn) > REACH) {
      breakRun(acc);
      return;
    }
    acc.cents.push(cn);
    lockStep(acc, cn, f.dt, o);
  }

  /**
   * A pull: 0.3 s on another chord tone, or a shift of 30 cents toward the
   * voice that just entered that leaves you further from your note than you
   * began. A learner who started flat and tunes onto their note as the chord
   * fills in moved toward the voice too, but into tune: that is not a pull.
   */
  function pullOf(acc, o) {
    if (acc.lockMax >= CFG.lockSec) return { how: "lock", toward: acc.lockTo, shift: null };
    // A median of one frame is that frame (0.2 s at 5 frames a second, maybe a glitch): a shift needs two
    if (o.base == null || acc.cents.length < 2) return null;
    const med = S.median(acc.cents);
    const shift = med - o.base;
    const dir = Math.sign(o.entered - o.ch.mine);
    return shift * dir >= CFG.pullCents && med * dir > Math.abs(o.base) ? { how: "shift", toward: o.entered, shift } : null;
  }

  /** Too few looks, or too little of the window watched: the frames, not the voice, cannot be judged. */
  function unwatched(acc, o) {
    return o.sparse || acc.cover < CFG.coverMin * o.len;
  }
  function verdict(acc, o, pull) {
    if (unwatched(acc, o)) return "silent";
    if (acc.excl > CFG.bleedMax * acc.total || acc.asideMax >= CFG.lockSec) return "bleed";
    const meas = acc.total - acc.excl;
    if (acc.voiced < CFG.voicedMin * meas) return o.sangBefore ? "stopped" : "silent";
    if (pull) return "pulled";
    if (acc.inTune < CFG.heldShare * meas) return "off";
    // A lock the frames time under 0.3 s only by leaving out the stall before it may be a lock: not heard, never "held"
    return acc.lockHi >= CFG.lockSec ? "silent" : "held";
  }
  /**
   * A "not heard" the device decided: too few looks, a stall, or a lock it
   * could not time; not a learner who did not sing (they hear "sing your
   * note", the device's "close other apps").
   */
  function deviceMissed(acc, o, outcome) {
    return outcome === "silent" && (unwatched(acc, o) || acc.voiced >= CFG.voicedMin * (acc.total - acc.excl));
  }

  function entryFacts(acc, o, pull, outcome) {
    const med = S.median(acc.cents);
    const meas = acc.total - acc.excl;
    return {
      outcome,
      device: deviceMissed(acc, o, outcome),
      entered: o.entered,
      toward: pull ? pull.toward : null,
      how: pull ? pull.how : null,
      cents: med == null ? null : Math.round(med),
      drift: med == null || o.base == null ? null : Math.round(med - o.base),
      sd: sdOf(acc.cents),
      share: meas > 0 ? acc.inTune / meas : 0,
      excluded: acc.total > 0 ? acc.excl / acc.total : 0,
      lockSec: acc.lockMax,
      lockHiSec: acc.lockHi,
      asideLockSec: acc.asideMax
    };
  }

  /** One entry window: its frames against your note, the voice that entered and the others. */
  function judgeEntry(frames, o) {
    const acc = { total: 0, cover: 0, excl: 0, voiced: 0, inTune: 0, cents: [], run: 0, runHi: 0, lockHi: 0, runTo: null, lockMax: 0, lockTo: null, aside: 0, asideMax: 0 };
    frames.forEach((f) => addFrame(acc, f, o));
    const pull = pullOf(acc, o);
    return entryFacts(acc, o, pull, verdict(acc, o, pull));
  }

  /**
   * A step-3 take against its plan. samples: [{ t (s into the plan, latency
   * removed), midi | null }]; `on`: set aside frames that may be the
   * speaker (bleedOn). Returns { base, baseSec, k, bleedOn, entries: [{ outcome,
   * device, entered, toward, how, cents, drift, sd, share, excluded, lockSec,
   * lockHiSec, asideLockSec }] }.
   */
  function judgeRound(samples, ch, plan, on) {
    const list = prepare(samples);
    const base = baselineOf(list, ch, plan, on);
    const lock = lockTargets(ch);
    const entries = plan.windows.map((w, j) => {
      const frames = inWindow(list, w);
      const k = base.k != null ? base.k : octaveOf(frames, ch.mine);
      const o = { ch, plan, on: !!on, k, base: base.cents, sangBefore: base.sec >= CFG.baseMinSec, entered: ch.others[j], lock, from: w[0], len: w[1] - w[0], sparse: tooSparse(frames), typ: typGap(frames) };
      return judgeEntry(frames, o);
    });
    return { base: base.cents == null ? null : Math.round(base.cents), baseSec: base.sec, k: base.k, bleedOn: !!on, entries };
  }

  /** Where step 3 stands `t` s into its plan: "wait", "cue", "alone", "entry" or "tail". */
  function phaseAt(plan, t) {
    if (!finite(t) || t < 0) return "wait";
    if (t < plan.cueEnd) return "cue";
    if (t < plan.entries[0]) return "alone";
    return t < plan.end ? "entry" : "tail";
  }
  /** How many voices have entered by `t` (0 before the first). */
  function enteredBy(entries, t) {
    return finite(t) ? entries.filter((e) => t >= e).length : 0;
  }

  /** Entries held and entries measured in one round's result. */
  function roundCounts(res) {
    const list = (res && res.entries) || [];
    return { held: list.filter((e) => e.outcome === "held").length, measured: list.filter((e) => MEASURED.includes(e.outcome)).length };
  }
  /** The take's counts after a round. */
  function tally(t, res) {
    const out = Object.assign({ rounds: 0, held: 0, measured: 0, pulled: 0, off: 0, stopped: 0, bleed: 0, silent: 0 }, t);
    if (!res || !Array.isArray(res.entries)) return out;
    out.rounds += 1;
    res.entries.forEach((e) => {
      if (OUTCOMES.includes(e.outcome) && e.outcome !== "held") out[e.outcome] += 1;
    });
    const c = roundCounts(res);
    out.held += c.held;
    out.measured += c.measured;
    return out;
  }
  /** What Stop writes: only the count step 3 measured. The learner's own ratings stay theirs. */
  function stopPatches(t) {
    return t && t.measured > 0 ? { heldEntries: t.held } : {};
  }
  /**
   * Why a round measured nothing, for the words after it: "speaker" (the
   * step-1 listen heard it), "unchecked" (entries set aside, but no listen
   * ever checked: with headphones on, "use headphones" would be wrong),
   * "frames" (the device could not follow: "sing your note" would blame a
   * learner who did), "silent", or null when something was measured.
   */
  function abstainWhy(res, probe) {
    if (roundCounts(res).measured) return null;
    const list = (res && res.entries) || [];
    if (list.some((e) => e.outcome === "bleed")) return probe === "unknown" ? "unchecked" : "speaker";
    return list.some((e) => e.device) ? "frames" : "silent";
  }
  /** After a round: "rate" once the fifth's round is done, otherwise "next". */
  function afterRound(ch) {
    return ch && ch.index === 2 ? "rate" : "next";
  }

  const Logic = (global.VTClassLogic = global.VTClassLogic || {});
  Logic.chordHold = Object.freeze({
    CFG,
    RESULT_MS,
    OUTCOMES,
    MEASURED,
    foldCents,
    chordFor,
    demoEvents,
    soloPlan,
    soundingAt,
    maySpeaker,
    probeState,
    bleedOn,
    probeOf,
    lockTargets,
    judgeRound,
    phaseAt,
    enteredBy,
    roundCounts,
    abstainWhy,
    tally,
    stopPatches,
    afterRound
  });
  const CH = Logic.chordHold;

  /* ——————————————————————— Browser side ——————————————————————— */

  if (typeof document === "undefined") return;
  const K = global.VTClassKit;
  const R = global.VTPracticeModes;
  if (!K || !R || typeof R.register !== "function") return;
  const L = K.L;
  const MK = K.MK;

  const SOL = ["Do", "Do♯", "Re", "Re♯", "Mi", "Fa", "Fa♯", "Sol", "Sol♯", "La", "La♯", "Si"];
  const LET = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  function pc(m) {
    return ((Math.round(m) % 12) + 12) % 12;
  }
  /** "Mi3" (fixed Do) and "E3": both kept, so a language switch swaps the whole phrase. */
  function nameEs(m) {
    return SOL[pc(m)] + (Math.floor(Math.round(m) / 12) - 1);
  }
  function nameEn(m) {
    return LET[pc(m)] + (Math.floor(Math.round(m) / 12) - 1);
  }
  function nm(m) {
    return L(nameEs(m), nameEn(m));
  }
  /*
   * Texts built from pieces are assembled in both languages and passed to L()
   * once, whole: a piece already turned into the page's language inside the
   * other language's text (L(`… ${L("2 de 3 entradas", "2 of 3 entries")}`, …)) records a
   * mixed pair, and after Stop a switch to English (relabel() swaps exactly
   * the recorded pairs) leaves "Your note E3: 2 de 3 entradas".
   */
  /** "tercera" / "third": your note's place in the chord, as [es, en]. */
  function rolePair(role) {
    if (role === "third") return ["tercera", "third"];
    return role === "fifth" ? ["quinta", "fifth"] : ["fundamental", "root"];
  }
  function fmtCents(c) {
    const r = Math.round(c);
    return (r > 0 ? "+" : r < 0 ? "−" : "±") + Math.abs(r) + "¢";
  }
  function ctxNow() {
    const P = global.VTPiano;
    return P && P.ctx ? P.ctx.currentTime : null;
  }
  /** The output's delay to the speaker (the learner hears the plan late by this much), at most 0.3 s. */
  function outLatency() {
    const c = global.VTPiano && global.VTPiano.ctx;
    if (!c) return 0;
    return clamp((Number(c.outputLatency) || 0) + (Number(c.baseLatency) || 0), 0, 0.3);
  }
  /** "2 de 3 entradas" / "2 of 3 entries", as [es, en]. */
  function heldPair(h, n) {
    return [`${h} de ${n} ${n === 1 ? "entrada" : "entradas"}`, `${h} of ${n} ${n === 1 ? "entry" : "entries"}`];
  }
  /** Steps 1 and 2: the demo cut short (the piano stopped, the auto-piano unticked) waits for "Listen again". */
  function demoCut(st) {
    return K.planState(st.stepPlan) === "cut";
  }

  /* —— Words —— */

  function listenCue(st) {
    const ps = K.planState(st.stepPlan);
    if (st.playFail) return L("No sonó la demo: toca «Escuchar otra vez».", "The demo did not sound: tap “Listen again”.");
    if (ps === "cut") return L("La demo se cortó: toca «Escuchar otra vez».", "The demo was cut: tap “Listen again”.");
    const m = st.ch.mine;
    return L(
      `Escucha: la voz canta tu nota (${nameEs(m)}), luego el piano añade las otras dos. No cantes aún.`,
      `Listen: the voice sings your note (${nameEn(m)}), then the piano adds the other two. Don't sing yet.`
    );
  }
  function togetherCue(st) {
    if (st.playFail) return L("No sonó el piano: toca «Escuchar otra vez».", "The piano did not sound: tap “Listen again”.");
    if (demoCut(st)) return L("La guía se cortó: toca «Escuchar otra vez».", "The guide was cut: tap “Listen again”.");
    const m = st.ch.mine;
    return L(
      `Canta ${nameEs(m)} con el piano mientras entran las otras voces. Aquí no se puntúa.`,
      `Sing ${nameEn(m)} with the piano while the other voices enter. Nothing is scored here.`
    );
  }
  /** The cue after a round: what was held, and the one thing to change. */
  function abstainWords(why) {
    if (why === "speaker") return L("No te distingo del altavoz en esta vuelta: usa auriculares.", "I can't tell you from the speaker this round: use headphones.");
    if (why === "unchecked") return L("No te distingo del piano en esta vuelta. Escucha el paso 1 sin cantar: así la app comprueba si llevas auriculares.", "I can't tell you from the piano this round. Listen to step 1 without singing so the app can check for headphones.");
    if (why === "frames") return L("Este dispositivo se atascó o midió tu voz muy pocas veces por segundo y no pude seguir esta vuelta: cierra otras apps o pestañas.", "This device stalled or read your voice too few times a second to follow this round: close other apps or tabs.");
    return L("No te oí en esta vuelta: canta tu nota desde la nota de partida.", "I didn't hear you this round: sing your note from the starting note.");
  }
  function resultWords(last) {
    const res = last.res;
    const c = CH.roundCounts(res);
    const list = res.entries;
    if (!c.measured) return abstainWords(CH.abstainWhy(res, last.probe));
    const of = heldPair(c.held, c.measured);
    if (c.held === c.measured) return L(`✓ Aguantaste ${of[0]}: te quedaste en tu nota.`, `✓ You held ${of[1]}: you stayed on your note.`);
    // Not "sing softer": a reference too loud against your own voice is what costs precision
    if (list.some((e) => e.outcome === "pulled")) return L(`Aguantaste ${of[0]}. Una voz te llevó: piensa tu nota antes de que entre y no cambies el volumen.`, `You held ${of[1]}. A voice pulled you: hear your note in your head before it enters, and keep your volume.`);
    if (list.some((e) => e.outcome === "stopped")) return L(`Aguantaste ${of[0]}. Sigue cantando cuando entra otra voz.`, `You held ${of[1]}. Keep singing when another voice enters.`);
    return L(`Aguantaste ${of[0]}. Vuelve a tu nota de partida y sostenla.`, `You held ${of[1]}. Go back to your starting note and hold it.`);
  }
  function soloCue(st) {
    const s3 = st.s3;
    if (!s3) return "";
    const m = st.ch.mine;
    if (s3.phase === "result") return st.last ? resultWords(st.last) : "";
    if (s3.phase === "failed") return L("No sonó el piano: toca «Escuchar otra vez».", "The piano did not sound: tap “Listen again”.");
    if (s3.phase === "cut") return L("El acorde se cortó: toca «Escuchar otra vez».", "The chord was cut: tap “Listen again”.");
    if (s3.phase === "cue") return L(`Tu nota de partida: ${nameEs(m)}. Cántala y sostenla.`, `Your starting note: ${nameEn(m)}. Sing it and hold it.`);
    if (s3.phase === "alone") return L(`Sostén ${nameEs(m)}. Van a entrar las otras voces: no las sigas.`, `Hold ${nameEn(m)}. The other voices will enter: don't follow them.`);
    if (s3.phase === "entry" || s3.phase === "tail") {
      const o = st.ch.others[Math.max(0, s3.entered - 1)];
      return L(`Entra ${nameEs(o)}: sigue en ${nameEs(m)}.`, `${nameEn(o)} enters: stay on ${nameEn(m)}.`);
    }
    return L("Ahora tú solo: la app mide solo tu nota.", "Now on your own: the app scores your note only.");
  }
  function cueFor(st) {
    if (st.stage === 0) return listenCue(st);
    if (st.stage === 1) return togetherCue(st);
    if (st.stage === 2) return soloCue(st);
    return L("Di cuánto esfuerzo te costó. Luego puedes hacer otra vuelta.", "Say how much effort it took. Then you can do another round.");
  }

  /** The highway's header for step 3. */
  function soloHead(st) {
    const s3 = st.s3 || {};
    const m = st.ch.mine;
    if (s3.phase === "result" && st.last) {
      const c = CH.roundCounts(st.last.res);
      if (!c.measured) return [L("Vuelta sin medir", "Round not measured"), "—"];
      const of = heldPair(c.held, c.measured);
      return [L(`Aguantaste ${of[0]}`, `You held ${of[1]}`), `${c.held}/${c.measured}`];
    }
    if (s3.phase === "entry" || s3.phase === "tail") return [L(`Sigue en ${nameEs(m)}: escúchate`, `Stay on ${nameEn(m)}: listen to yourself`), L(`Sigue en ${nameEs(m)}`, `Stay on ${nameEn(m)}`)];
    if (s3.phase === "cue" || s3.phase === "alone") return [L(`Tu nota: ${nameEs(m)}`, `Your note: ${nameEn(m)}`), nm(m)];
    return [L("Ahora tú solo", "Now on your own"), L("Tú solo", "Your turn")];
  }
  function headFor(st) {
    const m = st.ch.mine;
    if (st.stage <= 1 && st.playFail) return [L("No sonó: toca «Escuchar otra vez»", "No sound: tap “Listen again”"), L("No sonó", "No sound")];
    if (st.stage <= 1 && demoCut(st)) return [L("Se cortó: toca «Escuchar otra vez»", "Cut short: tap “Listen again”"), L("Se cortó", "Cut short")];
    if (st.stage === 0) return [L(`Escucha · tu nota es ${nameEs(m)}`, `Listen · your note is ${nameEn(m)}`), L("Escucha", "Listen")];
    if (st.stage === 1) return [L(`Canta ${nameEs(m)} con el piano`, `Sing ${nameEn(m)} with the piano`), L(`Canta ${nameEs(m)}`, `Sing ${nameEn(m)}`)];
    if (st.stage === 2) return soloHead(st);
    return [L("¿Cómo fue? Esfuerzo 0–10", "How was it? Effort 0–10"), L("¿Cómo fue?", "How was it?")];
  }

  /** A chip for an entry: what entered and, after a round, held (✓), missed (✗) or not counted (?). */
  function entryChip(m, e) {
    const base = `+${nm(m)}`;
    if (!e) return { label: L(`Entra ${nameEs(m)}`, `${nameEn(m)} enters`), short: base, done: false };
    if (e.outcome === "held") return { label: base, short: base, done: true };
    const mark = CH.MEASURED.includes(e.outcome) ? "✗" : "?";
    return { label: `${mark} ${base}`, short: `${mark}${base}`, done: false };
  }
  /** The chips on the highway: your note, then each voice that enters. */
  function chipsFor(st, showRes) {
    const last = showRes ? st.last : null;
    const ch = last ? last.ch : st.ch;
    const chips = [{ label: L(`Tu nota ${nameEs(ch.mine)}`, `Your note ${nameEn(ch.mine)}`), short: nm(ch.mine), done: false }];
    ch.others.forEach((m, j) => chips.push(entryChip(m, last ? last.res.entries[j] : null)));
    return chips;
  }

  /** ✓ / ✗ / — for the eye, the same in words for a screen reader. */
  function markHtml(outcome) {
    if (outcome === "held") return `<span aria-hidden="true">✓</span><span class="sr-only">${L("aguantada", "held")}</span>`;
    if (CH.MEASURED.includes(outcome)) return `<span aria-hidden="true">✗</span><span class="sr-only">${L("no aguantada", "not held")}</span>`;
    return `<span aria-hidden="true">—</span><span class="sr-only">${L("no cuenta", "not counted")}</span>`;
  }
  /** One entry's row, in words. */
  function entryText(e) {
    const es = nameEs(e.entered);
    const en = nameEn(e.entered);
    switch (e.outcome) {
      case "held":
        return L(`Entra ${es}: te quedaste en tu nota`, `${en} enters: you stayed on your note`);
      case "pulled":
        return L(`Entra ${es}: te fuiste hacia ${nameEs(e.toward)}`, `${en} enters: you moved toward ${nameEn(e.toward)}`);
      case "off":
        return L(`Entra ${es}: fuera de tu nota`, `${en} enters: off your note`);
      case "stopped":
        return L(`Entra ${es}: dejaste de cantar`, `${en} enters: you stopped singing`);
      case "bleed":
        return L(`Entra ${es}: no te distingo del piano`, `${en} enters: can't tell you from the piano`);
      default:
        return e.device ? L(`Entra ${es}: no pude seguirte`, `${en} enters: couldn't follow you`) : L(`Entra ${es}: no te oí`, `${en} enters: didn't hear you`);
    }
  }
  function entryRow(e) {
    const cents = (e.outcome === "held" || e.outcome === "off") && finite(e.cents) ? ` ${fmtCents(e.cents)} ${L("aprox.", "approx.")}` : "";
    return `<li><span>${MK.escText(entryText(e))}</span><strong>${markHtml(e.outcome)}${cents}</strong></li>`;
  }
  /** A round of the cycle in one row: your note, and each entry's mark. */
  function roundRow(r) {
    const c = CH.roundCounts(r.res);
    const what = c.measured ? heldPair(c.held, c.measured) : ["sin medir", "not measured"];
    const text = L(`Tu nota ${nameEs(r.ch.mine)}: ${what[0]}`, `Your note ${nameEn(r.ch.mine)}: ${what[1]}`);
    return `<li><span>${MK.escText(text)}</span><strong>${r.res.entries.map((e) => markHtml(e.outcome)).join(" ")}</strong></li>`;
  }
  /** The rows under the cue: the last round's entries after it, the cycle's rounds at "How was it?" and after Stop. */
  function factsHtml(st) {
    if (st.stage === 2 && st.s3 && st.s3.phase === "result" && st.last) return st.last.res.entries.map(entryRow).join("");
    if (st.stopped || st.stage === 3) return st.cycle.map(roundRow).join("");
    return "";
  }

  /** Every measured entry of a round held (the header turns the "done" colour). */
  function allHeld(last) {
    const c = last ? CH.roundCounts(last.res) : null;
    return !!c && c.measured > 0 && c.held === c.measured;
  }

  /** " · tu nota: Mi3 (tercera)", beside the title. */
  function noteText(st) {
    const ch = st.ch;
    const role = rolePair(ch.role);
    return L(` · tu nota: ${nameEs(ch.mine)} (${role[0]})`, ` · your note: ${nameEn(ch.mine)} (${role[1]})`);
  }

  /** The highway's look: the three chord tones as lanes, yours the green one (it is the target). */
  function displayFor(st) {
    const ch = st.ch;
    return {
      range: { min: ch.tones[0] - 3, max: ch.tones[2] + 3, pad: 1, minSpan: 12 },
      lanes: ch.others.map((m) => ({ midi: m })),
      primaryLane: true,
      keyboardTarget: true
    };
  }

  R.register("chordHold", {
    render() {
      const st = this.state;
      this._init();
      this.hud.innerHTML = `
        <div class="viz-row viz-head"><div class="mode-title">${L("Mantén tu nota en el acorde", "Hold your note in the chord")}<span data-ch-note>${noteText(st)}</span></div></div>
        ${K.stagesHtml()}
        <p class="cls-note" data-ch-bleed hidden>${L(
          "Parece que el micrófono oye el altavoz. Con auriculares te oye solo a ti; sin ellos, una entrada que no pueda separar de tu voz no cuenta.",
          "The microphone seems to hear the speaker. With headphones it hears only you; without them, an entry it can't tell from your voice does not count."
        )}</p>
        <ul class="cls-facts" data-ch-facts aria-label="${L("Tus entradas", "Your entries")}" hidden></ul>
        <div class="cls-row"><button type="button" class="btn btn-sm cls-btn" data-ch-more hidden>${L("Otra vuelta →", "Another round →")}</button></div>
        ${K.selfAssessHtml()}`;
      K.bindSelfAssess(this);
      const more = this.$("[data-ch-more]");
      if (more) more.addEventListener("click", () => this._more());
      st.lesson = K.lesson(this, [this._listenStep(), this._togetherStep(), this._soloStep()]);
      this._idle();
    },
    onStart() {
      this._overlay();
    },
    onFrame(frame) {
      const st = this.state;
      if (st.stopped || !st.lesson) return;
      const now = performance.now();
      st.lesson.start();
      this._watchShift();
      this._trace(frame, now);
      MK.pzTarget(st.ch.mine, frame);
      st.lesson.frame(frame, now);
      this._paint(now);
    },
    onStop() {
      const st = this.state;
      st.stopped = true;
      const patches = Object.assign(CH.stopPatches(st.tally), K.selfRatePatch(st));
      this._review();
      return { patches, summary: this._summary() };
    },
    onUnmount() {
      const st = this.state;
      if (st.live && !st.stopped) this._hush();
      st.stopped = true;
    },

    /* —— State and the three steps —— */

    _init() {
      const st = this.state;
      const kit = MK.pzKit();
      st.kit = kit;
      st.shift = kit ? kit.octaveShift() : 0;
      st.round = 0;
      st.ch = CH.chordFor(0, st.shift);
      st.tally = CH.tally(null, null);
      st.cycle = [];
      st.last = null;
      st.s3 = null;
      st.stepPlan = null;
      st.playFail = false;
      st.trace = kit ? new kit.Trace(8) : null;
      st.viz = { trace: st.trace || { pts: [] }, steps: [], i: -1, frac: null, dir: null, head: "", headAlt: [], right: "", rightAlt: [], headColor: null, marks: [], review: false, reviewRows: [], dim: false };
    },
    _listenStep() {
      return {
        enter: () => this._demoEnter("listen"),
        frame: (f) => this._listenFrame(f),
        replay: () => {
          this._hush();
          this._demoEnter("listen");
        },
        leave: () => this._hush()
      };
    },
    _togetherStep() {
      return {
        enter: () => this._demoEnter("together"),
        frame: () => this._demoFrame(),
        replay: () => {
          this._hush();
          this._demoEnter("together");
        },
        leave: () => this._hush()
      };
    },
    _soloStep() {
      return {
        enter: () => this._soloEnter(),
        frame: (f, now) => this._soloFrame(f, now),
        replay: () => {
          this._hush();
          this._soloEnter();
        },
        leave: () => this._soloLeave()
      };
    },
    /** Play on the audio clock; the plan lands in st.stepPlan unless the step moved on meanwhile. */
    _play(events) {
      const st = this.state;
      st.stepPlan = null;
      st.playFail = false;
      const p = K.play(this, events);
      const gen = st.playGen;
      const fail = () => {
        if (st.playGen === gen && !st.stopped) st.playFail = true;
      };
      Promise.resolve(p).then((plan) => {
        if (st.playGen !== gen || st.stopped || !this.hud) return;
        if (plan) st.stepPlan = plan;
        else st.playFail = true;
      }, fail);
    },
    /** Silence what this lesson scheduled (a replay, a step left early). */
    _hush() {
      const P = global.VTPiano;
      try {
        if (P && typeof P.isSounding === "function" && P.isSounding(0)) P.stopAll();
      } catch {
        /* the piano is optional */
      }
    },

    /* Steps 1 and 2 — the demo, then together (never scored) */
    _demoEnter(kind) {
      const st = this.state;
      if (kind === "listen") this._newProbe();
      st.demo = CH.demoEvents(st.ch, kind);
      st.viz.marks = [];
      this._display();
      this._play(st.demo.events);
      this._paintPanel(true);
    },
    _listenFrame(frame) {
      K.bleedFeed(this.state, frame);
      return this._demoFrame();
    },
    /** Each step-1 listen counts the speaker afresh; the last full count speaks until this one has enough frames. */
    _newProbe() {
      const st = this.state;
      st.probePrev = CH.probeOf(st.bleed, st.probePrev);
      st.bleed = { frames: 0, heard: 0 };
    },
    _probe() {
      const st = this.state;
      return CH.probeOf(st.bleed, st.probePrev);
    },
    _demoFrame() {
      const st = this.state;
      const plan = st.stepPlan;
      const ps = K.planState(plan);
      // A cut demo waits for "Listen again" where it was cut: its chips must not go on entering as if heard
      if (ps === "cut") return;
      const t = ctxNow();
      st.cursor = plan && t != null ? CH.enteredBy(st.demo.entries, t - plan.t0) : 0;
      if (ps === "done") return "next";
    },

    /* Step 3 — on your own (the only scored step) */
    _soloEnter() {
      const st = this.state;
      st.s3 = { plan: CH.soloPlan(st.ch), samples: [], phase: "wait", entered: 0, until: 0 };
      st.cursor = 0;
      this._display();
      this._play(st.s3.plan.events);
    },
    _soloLeave() {
      const st = this.state;
      const s3 = st.s3;
      this._hush();
      // A round with its result is done with; one left before it comes back with the same note
      if (s3 && s3.phase === "result") {
        st.round += 1;
        st.ch = CH.chordFor(st.round, st.shift);
        this._display();
      }
      st.s3 = null;
    },
    _soloFrame(frame, now) {
      const st = this.state;
      const s3 = st.s3;
      if (!s3) return;
      if (s3.phase === "result") {
        this._resultWait(now);
        return;
      }
      const plan = st.stepPlan;
      const t = ctxNow();
      if (!plan || t == null) {
        if (st.playFail) s3.phase = "failed";
        return;
      }
      const ps = K.planState(plan);
      if (ps === "cut") {
        s3.phase = "cut";
        return;
      }
      const rel = t - plan.t0 - outLatency();
      this._collect(frame, rel, now);
      s3.phase = CH.phaseAt(s3.plan, rel);
      s3.entered = CH.enteredBy(s3.plan.entries, rel);
      st.cursor = s3.entered;
      if (ps === "done") this._settle(now);
    },
    _collect(frame, rel, now) {
      const s3 = this.state.s3;
      if (rel < 0 || rel > s3.plan.end + CH.CFG.tail) return;
      const s = K.sampleOf(frame, now);
      s3.samples.push({ t: rel, midi: s.sounding ? s.midi : null });
    },
    /** The round's result: the counts change, the chips and the rows show each entry. */
    _settle(now) {
      const st = this.state;
      const s3 = st.s3;
      const probe = CH.probeState(this._probe());
      const res = CH.judgeRound(s3.samples, st.ch, s3.plan, probe !== "clear");
      st.tally = CH.tally(st.tally, res);
      st.last = { ch: st.ch, res, probe, plan: st.stepPlan, lat: outLatency() };
      // A new cycle starts at the root; a round sung again (replayed) shows its latest take
      if (st.ch.index === 0) st.cycle = [];
      else if (st.cycle.length && st.cycle[st.cycle.length - 1].ch.index === st.ch.index) st.cycle.pop();
      st.cycle.push(st.last);
      s3.phase = "result";
      s3.until = now + CH.RESULT_MS;
      this._marks();
      this._paintViz();
      this._paintPanel(true);
    },
    /** A check on the highway where each held entry was sung. */
    _marks() {
      const st = this.state;
      const last = st.last;
      last.res.entries.forEach((e, j) => {
        if (e.outcome !== "held" || !finite(e.cents)) return;
        const w = st.s3.plan.windows[j];
        st.viz.marks.push({ t: K.perfAt(last.plan, (w[0] + w[1]) / 2 + last.lat), m: last.ch.mine + e.cents / 100, res: { cents: e.cents } });
      });
      if (st.viz.marks.length > 12) st.viz.marks.splice(0, st.viz.marks.length - 12);
    },
    _resultWait(now) {
      const st = this.state;
      if (now < st.s3.until) return;
      this._go(CH.afterRound(st.last.ch) === "rate" ? 3 : 0);
    },
    /** Step 4's "another round": the next note, from its first step. */
    _more() {
      const st = this.state;
      if (!st.live || st.stopped) return;
      this._go(0);
    },
    /** Move to a step and show it now (the paint is throttled; "How was it?" has no enter of its own). */
    _go(i) {
      this.state.lesson.go(i);
      this._paintViz();
      this._paintPanel(true);
    },

    /* —— The octave, the trace, the picture —— */

    /** The learner's octave moved (the ± buttons): the chord moves with it and the step starts again. */
    _watchShift() {
      const st = this.state;
      if (!st.kit) return;
      const sh = st.kit.octaveShift();
      if (sh === st.shift) return;
      st.shift = sh;
      st.ch = CH.chordFor(st.round, sh);
      this._display();
      const showing = st.s3 && st.s3.phase === "result";
      if (st.live && st.stage <= 2 && !showing) st.lesson.go(st.stage);
    },
    _trace(frame, now) {
      const st = this.state;
      if (!st.trace) return;
      const s = K.sampleOf(frame, now);
      st.trace.push(now, s.sounding ? s.midi : null, null, 0);
    },
    _display() {
      const pv = MK.pzHighway();
      if (pv && typeof pv.setDisplay === "function" && this._ownsOverlay) pv.setDisplay(displayFor(this.state));
    },
    _overlay() {
      const st = this.state;
      const kit = st.kit;
      if (!kit || !st.viz) return;
      const look = {
        game: false,
        gameFlash: false,
        trail: "none",
        band: false,
        targetTrail: false,
        chordLanes: false,
        chordBadge: false,
        stats: "target",
        laneCents: CH.CFG.tolCents,
        pastSec: 6,
        nowAt: 0.6,
        keepOnStop: true,
        headPx: kit.reviewHeadPx(st.viz, kit.headPx("chips"))
      };
      MK.pzOverlay(this, "pitchStones", Object.assign(look, displayFor(st)));
    },
    _idle() {
      const kit = MK.pzKit();
      if (!kit) return;
      MK.pzIdle(
        this,
        kit.idleCard(L("Mantén tu nota mientras entran las otras", "Hold your note while the others enter"), [
          L("Tu nota suena sola; luego entran las otras dos voces, una a una", "Your note sounds alone; then the other two voices enter, one at a time"),
          L("Paso 3: la app mide solo tu nota; con auriculares, mejor", "Step 3: the app scores your note only; headphones help")
        ]),
        Object.assign({ chordBadge: false }, displayFor(this.state))
      );
    },
    _paint(now) {
      const st = this.state;
      if (now - (st.paintAt || 0) < 100) return;
      st.paintAt = now;
      const key = [MK.isEs(), st.stage, st.s3 && st.s3.phase, st.tally.rounds, st.round].join("|");
      this._paintViz();
      this._paintPanel(key !== st.factsKey);
      st.factsKey = key;
    },
    _paintViz() {
      const st = this.state;
      const v = st.viz;
      const head = headFor(st);
      const result = !!(st.stage === 2 && st.s3 && st.s3.phase === "result");
      v.head = head[0];
      v.headAlt = head.slice(1);
      v.headColor = result && allHeld(st.last) ? global.VTViz?.C?.done || null : null;
      const n = st.ch.index + 1;
      const role = rolePair(st.ch.role);
      v.right = L(`Vuelta ${n}/3 · ${role[0]}`, `Round ${n}/3 · ${role[1]}`);
      v.rightAlt = [`${n}/3`];
      v.steps = chipsFor(st, result || st.stage === 3);
      v.i = st.stage <= 2 && !result ? st.cursor || 0 : -1;
      v.frac = null;
      // On your own the line fades (feedback fades as the learner takes over); the result shows it whole
      v.dim = st.stage === 2 && !result;
    },
    /** The panel under the highway; `full` also rebuilds the rows (a new result, a language switch). */
    _paintPanel(full) {
      const st = this.state;
      K.setCue(this, st.stopped ? this._summary() : cueFor(st));
      const note = this.$("[data-ch-note]");
      const nt = noteText(st);
      if (note && note.textContent !== nt) note.textContent = nt;
      const bleed = this.$("[data-ch-bleed]");
      if (bleed) bleed.hidden = CH.probeState(this._probe()) !== "heard";
      const more = this.$("[data-ch-more]");
      if (more) more.hidden = !(st.live && !st.stopped && st.stage === 3);
      if (full) this._paintFacts();
    },
    _paintFacts() {
      const st = this.state;
      const list = this.$("[data-ch-facts]");
      if (!list) return;
      const html = factsHtml(st);
      if (list.innerHTML !== html) list.innerHTML = html;
      list.hidden = !html;
      list.setAttribute("aria-label", L("Tus entradas", "Your entries"));
    },
    _tallyText() {
      const t = this.state.tally;
      return L(`Entradas aguantadas: ${t.held} de ${t.measured} (aprox.)`, `Entries held: ${t.held} of ${t.measured} (approx.)`);
    },
    /** After Stop: the take's rows on the highway, the panel in words (recorded for a language switch). */
    _review() {
      const st = this.state;
      const v = st.viz;
      if (!v) return;
      const t = st.tally;
      const rows = [];
      if (t.measured > 0) {
        rows.push(this._tallyText());
        if (t.pulled > 0) rows.push(L(`Te llevó la voz que entraba: ${t.pulled}`, `Pulled by the entering voice: ${t.pulled}`));
      } else rows.push(L("Sin entradas medidas: cuenta el paso 3, cuando sostienes tu nota tú solo.", "No entries measured: step 3 counts, when you hold your note on your own."));
      if (t.bleed > 0 || CH.probeState(this._probe()) === "heard") rows.push(L("Parece que el micrófono oyó el altavoz: usa auriculares.", "The microphone seems to have heard the speaker: use headphones."));
      v.reviewRows = rows;
      v.head = t.measured > 0 ? L(`${t.held} de ${t.measured} entradas aguantadas`, `${t.held} of ${t.measured} entries held`) : L("Mantén tu nota", "Hold your note");
      v.headAlt = [];
      v.headColor = null;
      v.right = "";
      v.rightAlt = [];
      v.dir = null;
      v.dim = false;
      v.steps = st.last ? chipsFor(st, true) : [];
      v.i = -1;
      v.review = true;
      this._paintPanel(true);
    },
    _summary() {
      const t = this.state.tally;
      if (!t.measured) return L("Sin entradas medidas: cuenta solo el paso 3 (tú solo).", "No entries measured: only step 3 (on your own) counts.");
      return L(`Aguantaste tu nota en ${t.held} de ${t.measured} entradas (aprox.).`, `You held your note through ${t.held} of ${t.measured} entries (approx.).`);
    }
  });
})(typeof window !== "undefined" ? window : globalThis);
