/**
 * M scales (s29) and M → MA scales (s30): a hummed scale 1-2-3-4-5-4-3-2-1,
 * then the same scale opening every note from M to MA.
 *
 * A class-2 lesson mode (docs/65-CLASS-2-INTERMEDIATE.md) on the shared
 * four-step controller in js/modes/class-kit.js:
 *
 *   1 · Listen        the demo voice hums the scale (s30: mmm-MA) on the
 *                     root, the piano doubles it softly; the mic only feeds
 *                     the speaker-bleed probe
 *   2 · Together      the piano plays the scale at a steady tempo; your pitch
 *                     shows live against the guide's note; nothing is scored
 *   3 · On your own   only the first note sounds, then silence; each note
 *                     lands after 250 ms of wall time, over two frames or
 *                     more, within ±40¢ of its target (a median of the last
 *                     150 ms, up to five frames), octave-folded. This is the
 *                     only step measured
 *   4 · How was it?   the kit's effort 0–10 and discomfort boxes
 *
 * A busy phone (review RV58): the engine draws one frame per animation frame,
 * 5 a second on a slow phone, and caps its dtMs at 50 ms. Times here are wall
 * time (the kit's frameSec, up to 0.25 s a frame), so a note lands after about
 * 0.3 s at 60 frames a second and 0.2–0.45 s at 5 (it took 1–1.4 s, and a
 * learner at the guide's 0.7 s a note landed 1 of 9). A frame counts at most
 * twice the step before it or twice the typical step (stallMs, typicalStep):
 * at 60 a second the frame after a stall is one 43 ms analysis window, not
 * 250 ms of singing, while frames in vsync pairs (17 ms, then 183 ms) count
 * their own time. A note lands only on two frames that are themselves near it,
 * never on one frame counted twice in the median. The gate's median pools
 * the frames of the last 150 ms: the last five at 30 a second and up, a frame
 * and the one before at 8–12 (half a vibrato apart), each frame alone under ~7;
 * a dropout frame ages the pool only when frames are 75 ms apart or more.
 * On a slow phone a note the gate heard a frame late keeps the frames just
 * before it that sit on it (lateHead), so its M is not cut to one frame.
 * s30 counts its opening windows in frame steps (framesFor, from the median
 * two-frame span, so frames in vsync pairs read as the rate they average),
 * joins frames up to a step and a half apart (linkOf), passes over the frame
 * that straddles the vowel change (mBefore), and, when the two frames that
 * set a note's start disagree (a thump, a plosive, the last note's A still in
 * the window), reads a third and takes the two that agree, or else the
 * brighter and quieter of the two, so one outlier frame can only raise the
 * bar; an M that may be one frame between brighter ones leaves that start
 * unjudged (headOf, loneM).
 *
 * A count the frames chose is never written as the learner's (sparse): on a
 * slow phone (frames over fewSec apart) one s30 opening heard and not read
 * leaves the pass with no count, and under about 3 frames a second
 * (slowStepSec: the mean of every step between fed frames, a stall of a
 * second or more too; the time a reference sounds is no step) s29 writes
 * none. Simulated, with up to 1 dB of frame-to-frame
 * balance noise, a right singer's pass writes 9 or nothing at 2–60 frames a
 * second: s30 at the guide's tempo (an A of 0.65 s) nothing at 4–8 a second
 * (the code before wrote 1–7: review 3) and 9 in 16 passes of 20 at 10; with
 * 1.7 s notes 9 from 5 a second up (at 4, in half the passes or more); s29 9
 * from 3.2 a second up and nothing under 3.1 (6–9 notes of 9 landed at 3, 0.3
 * at 2). The panel then says the device read too few times a second and
 * shows "—". A pass in which no note lands ends on Next or Stop with "no pass
 * of yours was heard", and writes nothing.
 *
 * What a slow phone cannot measure (simulated singers, frames ±10 % irregular,
 * a mean of 20 passes unless stated):
 *   - Vibrato. 5–11 frames a second sample a 5–6 Hz vibrato slower than it
 *     moves. s29: a voice 55¢ flat with a ±25¢ vibrato lands 0.3–1.1 note a
 *     pass at 4–6 a second (0 at 60) and an in-tune ±50¢ one 1.4–3.2 of 9 (9
 *     from 8 a second up). s30: an A whose frames waver (wavers: a ±30¢ vibrato
 *     at 4–10 a second, ±50¢ at 5–18 and 17 passes of 20 at 4; ±20¢ in 6 of 10
 *     at 5–6 a second and all at 4 and 8–10) has no opening read, and Stop
 *     writes no count; a ±30¢ one read 3–4 "jumps" in 9 at 5 a second before.
 *     Unflagged vibrato still moves the reading: a 50¢ jump with ±20¢ reads
 *     1.4–1.7 smooth openings a pass at 5–6 a second and 1.6 at 12 (0 at 60;
 *     the code before 1.1–2.5 at 20–24), a ±30¢ one at 12 a second reads 0.3
 *     jumps a pass, and at 20–24 a second a ±50¢ vibrato reads 1.8–2.3 smooth
 *     openings as jumps, as the code before did (1.3–2.3; 0.45 at 60).
 *   - Frame-to-frame pitch noise, with no median to absorb it: with 10¢ of it a
 *     voice 45¢ flat lands 0.6–0.8 note a pass at 4–8 a second (0.1–0.2 before,
 *     0 at 60), a 50¢ jump reads 0.1–0.7 smooth openings a pass at 4–12 (6¢:
 *     0.25 at most; 0 at 60), and an in-tune s30 reads as wavering in 3–6
 *     passes of 10 at 4–10 a second (6¢: never).
 *   - A short A. An opening's pitch needs two frames of A after the opening and
 *     before the glide on: an A of about 0.95 s at 5 a second (0.75 s at 8)
 *     against 0.45 s at 60, so the frames miss the demo's 0.65 s A on 7–9
 *     notes of 9 at 4–6 a second and 3.5 at 8, and the pass writes no count
 *     (sparse; before: "no opening heard" on all 9); with one clean frame of M
 *     left the opening is not read rather than guessed. The A is read over the
 *     frame steps two frames need and half a step more: with each step ±20 %
 *     irregular under 0.1 opening a pass reads "too short" at 4–8 a second (1
 *     at 6 with exactly two steps), with ±30 % 0.5 at 4 a second.
 *   - A note's start on 2 frames (under ~13 a second). When its third frame is
 *     already the A (an M of 0.6 s at 4–5 a second), a first frame still
 *     holding the last note's A leaves the M one frame between brighter ones:
 *     6 dB brighter, before an A 6 dB brighter than its M, 5–9 openings of 9
 *     are read at 5 a second and 1–4 at 4, the rest are not judged, and the
 *     pass writes no count (13 passes of 20 at 5 a second, all at 4; before,
 *     the rest read "not heard" and Stop wrote 1–7). Every one is read from 6
 *     up (the brighter frame alone, or the mean of two, lost all at 4–6 and
 *     2–5 at 8–12). In Chromium at 5 a second, over 144 notes, a first frame
 *     could be 4 dB brighter than it was before an opening was lost (1.75 dB
 *     with the brighter frame alone).
 *   - Frame-to-frame balance noise. Two frames of one M that differ by noise
 *     are an M of one frame only when both other frames sit the open margin
 *     over the darker (loneM), and two to five frames over a hum count only
 *     when the note stays open (staysOpen). With 2 dB of it (four times the
 *     0.5 dB two frames of one M differ by in Chromium) a right singer with
 *     1.7 s notes writes no count in 10–13 passes of 20 at 5–12 a second (the
 *     code before wrote 7–9 in all), and a hum writes 1 in none at 4–12 a
 *     second and 1–2 of 20 at 16–60 (before: 1–3 in 1–10 of 20 at 6–24).
 *   - Level. With 3–8 frames a note, "louder as it went up" adds a margin of
 *     one standard error (levelZ, under levelFrames). With 2 dB of level noise,
 *     in 50 passes: a natural +8 dB top reads "louder" in 2–4 at 4–8 a second
 *     (9–11 at 8–12 before, 1 at 60); a +10 dB top (1.2 dB past the line) in
 *     11–19 at 4–12 (35–37 at 8–12 before, 48 at 60); a +14 dB one in 41–49 at
 *     4–8 and 50 from 12 up.
 * At 16–40 frames a second s30 reads differently from before: the code before
 * asked for 3 frames inside 0.1 s and read every opening "not heard" at 16 a
 * second and 2–8 of 9 at 20; they now read as at 60. An 80¢ jolt pass at 24–40
 * reads one of the two notes 60 reads "not heard" as "too short" (Stop writes
 * 0 either way), and a ±50¢ vibrato at 24 reads one more jump in 5 passes of 63.
 * At 60 frames a second every verdict is the one read before (13 singers, 7
 * phases, frames up to ±20 % irregular; the gate's pool ages on a dropout
 * frame only under ~13 a second), but for a detector dropout next to an
 * opening: with dropouts (1.5 % of frames start a gap of 1–8 frames), in 7–9
 * passes of 150 one or two openings read "not heard" before now read, smooth
 * for a right singer and as a jump for a 50–80¢ jolt; a hum reads the same.
 *
 * What is measured, and what is not (docs/65, evidence IM01–IM37): pitch and
 * relative level are acoustic estimates of the sound. Nothing here measures
 * how the vocal folds close, air pressure or airflow. The "M → A opening" is
 * found from the sound's balance of high to low frequencies (the hum is
 * dark, an open A is not), not from the level: the MIC slider and the
 * distance to the phone cancel out of that balance. A voice that gets louder
 * also gets a little brighter on its own (its upper partials grow faster
 * than the fundamental), so the balance must rise by more than that share
 * of any level step before an opening counts; the level step itself is
 * reported on its own ("pushed").
 *
 * The decision logic sits above the browser guard (window.VTClassLogic.classScale)
 * so tests/node/class-scale.test.mjs runs it without a page.
 */
(function (global) {
  "use strict";
  const S = global.VTClassScoring;
  if (!S) return;

  /* ——————————————————————— Pure decision logic ——————————————————————— */

  const CFG = Object.freeze({
    pattern: Object.freeze([0, 2, 4, 5, 7, 5, 4, 2, 0]),
    // The root walks up a tone after each complete pass, and stops at E3
    roots: Object.freeze([48, 50, 52]),
    tolCents: 40,
    holdMs: 250,
    noteSec: Object.freeze({ m: 0.7, ma: 1.1 }),
    // s30: the M part of each mmm-MA note
    hummSec: 0.45,
    firstNoteSec: 1.2,
    leadSec: 0.6,
    demoVel: 0.25,
    guideVel: 0.35,
    firstVel: 0.42,
    // A pitch change at the opening this small is "no jump"
    blipOkCents: 35,
    // s29: the top note louder than the first by more than this, beyond what
    // the pitch alone explains, reads "louder as it went up"
    loudDb: 6,
    // ... and, when a note has fewer than levelFrames frames (a page drawing under
    // ~15 a second), beyond levelZ standard errors of the two notes' levels: with 3–4
    // frames a note (5 a second) and 2 dB of frame-to-frame level noise a natural +8 dB
    // top read "louder" in 15 passes of 50 (2–3 with the margin), while a +14 dB push
    // still reads louder in 47–48 of 50. From 15 a second up no margin is added
    levelZ: 1,
    levelFrames: 10,
    // Level rises with pitch at the same effort (about 8–9 dB per octave when
    // pressure tracks threshold, IM27); a conservative 0.4 dB per semitone is
    // allowed before calling the top "louder"
    pitchDbPerSemi: 0.4,
    // s30: an A is naturally a few dB stronger than a hum; more than this is "pushed"
    pushDb: 9,
    // The hum → A opening: the high/low balance rises this much over the note's start
    openDb: 4,
    // ... plus this much per dB the level rose: a louder voice brightens on its
    // own (a 3 kHz band gains about 0.6 dB per dB at 600 Hz in trained voices,
    // IM16–IM29; this broadband balance moves less), so a pushed hum that
    // never opens is not read as M → A
    loudTiltPerDb: 0.5,
    // Frames this close to the note describe it (cents, level)
    nearCents: 60,
    // Frames this close go into the opening's before/after windows (a jolt of
    // up to 150¢ is kept; the glide to the next note, 200¢ away, mostly is not)
    windowCents: 150,
    // The end of a note's frames is the glide to the next one (or the release):
    // the A's pitch is read only up to this long before the voice leaves the note
    leaveSec: 0.2,
    // Two frames (a slow phone) further apart than this are not one pitch (an octave slip, the
    // scoop into the note): the mean of two this close is within 12.5¢ of either, so a 50¢
    // jump still reads over blipOkCents and none reads under it
    agreeCents: 25,
    // Two frames that set a note's start (a slow phone) further apart than this in balance or
    // level are not one sound (a thump, a plosive, the last note's A still in the window): a
    // third frame is read (headOf). In Chromium at 5 frames a second two frames of one M agree
    // within 0.5 dB; the first of a note after a higher one can be 1.5–4.5 dB brighter
    headAgreeDb: 1.5,
    // Frames aliasSec apart or more (11 a second and fewer) sample a 5–6 Hz vibrato
    // slower than it moves (it aliases): one note's A shows a third to two thirds of its
    // depth, and an A whose frames spread more than waverCents[0] (standard deviation)
    // wavers. Between fewSec and aliasSec (12–18 a second) the vibrato is followed, but a
    // 0.3 s window holds 4–5 frames whose median can miss its centre by half its depth:
    // an A spreading past waverCents[1] (a vibrato wider than about ±40¢) wavers. A pass
    // with waverNotes such notes has no opening read (wavers, waverPass)
    aliasSec: 0.09,
    fewSec: 0.055,
    waverCents: Object.freeze([12, 30]),
    waverNotes: 2,
    gapMs: 150,
    // The gate's median pools the frames of the last 150 ms (up to five): at 30
    // a second and up the last five, at 8–12 a second this frame and the one
    // before (about half a 5–6 Hz vibrato apart, so the two average it out), and
    // under ~7 a second each frame alone, so it does not hold the last note
    poolMs: 150,
    // A frame stands for at most twice the step before it, or this long: at 60 a
    // second the frame after a stall is one 43 ms analysis window, not 250 ms of
    // singing, and the frame 17 ms after it shares most of that window
    stallMs: 75,
    // No landing (holdMs) and no cleared gap (gapMs) rests on fewer frames:
    // at 5 frames a second one frame is 200 ms, a glitch or the frame after a stall
    minFrames: 2,
    // s29: frames further apart than this (under ~3 a second) cannot land the guide's 0.7 s notes:
    // a right singer landed 6–9 of 9 at 3 a second, 0–9 at 2.7 (3.75 a pass) and 0.3 at 2, so the
    // count would be the phone's; the pass is not measured (sparse). From 3.2 a second all 9 land
    slowStepSec: 0.32,
    tailGapMs: 300,
    tailSec: Object.freeze({ m: 0.6, ma: 1.3 }),
    // Bandwidth feedback in step 3: a direction hint only after this long out of tune
    hintMs: 1500
  });

  const METRIC = Object.freeze({ m: "scaleNotes", ma: "smoothOpens" });
  const DEGREE = Object.freeze({ 0: "1", 2: "2", 4: "3", 5: "4", 7: "5", 9: "6", 11: "7", 12: "8" });

  function finite(x) {
    return typeof x === "number" && Number.isFinite(x);
  }
  /** Sample standard deviation (n − 1); null under two values. */
  function sdOf(xs) {
    if (xs.length < 2) return null;
    const m = xs.reduce((a, x) => a + x, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, x) => a + (x - m) * (x - m), 0) / (xs.length - 1));
  }
  function round1(x) {
    return finite(x) ? Math.round(x * 10) / 10 : null;
  }
  /** Cents to the nearest octave: a note sung an octave up is the same note. */
  function foldCents(c) {
    return Math.abs(c) > 600 ? ((((c + 600) % 1200) + 1200) % 1200) - 600 : c;
  }
  function centsTo(midi, target) {
    return foldCents((midi - target) * 100);
  }
  function variantOf(v) {
    return v === "ma" ? "ma" : "m";
  }
  function noteSec(variant) {
    return CFG.noteSec[variantOf(variant)];
  }
  /** The pattern a profile asks for, or the five-note scale; never a broken list. */
  function patternOf(p) {
    return Array.isArray(p) && p.length >= 2 && p.length <= 16 && p.every(finite) ? p.slice() : CFG.pattern.slice();
  }
  /** The root of pass `passIdx` (0, 1, 2 …, capped at the last root) in the learner's octave. */
  function rootFor(passIdx, shift) {
    const k = Math.max(0, Math.min(CFG.roots.length - 1, Math.floor(passIdx) || 0));
    return CFG.roots[k] + 12 * (Math.round(shift) || 0);
  }
  function sequence(root, pattern) {
    return patternOf(pattern).map((s) => root + s);
  }
  function degreeOf(pattern, k) {
    const s = patternOf(pattern)[k];
    return DEGREE[s] || String(s + 1);
  }

  /** Step 1: the demo voice on every note (s30 opens it to A), the piano doubling it softly. */
  function demoEvents(variant, root, pattern) {
    const d = noteSec(variant);
    const ma = variantOf(variant) === "ma";
    const out = [];
    sequence(root, pattern).forEach((midi, i) => {
      const at = i * d;
      const voice = { at, dur: d, midi, kind: "voice", vowel: "m" };
      if (ma) Object.assign(voice, { toVowel: "a", glideAt: CFG.hummSec / d });
      out.push(voice, { at, dur: d * 0.9, midi, kind: "piano", vel: CFG.demoVel });
    });
    return out;
  }
  /** Step 2: the piano alone, one note per step at a steady tempo, after a short lead-in. */
  function guideEvents(variant, root, pattern) {
    const d = noteSec(variant);
    return sequence(root, pattern).map((midi, i) => ({ at: CFG.leadSec + i * d, dur: d * 0.92, midi, kind: "piano", vel: CFG.guideVel }));
  }
  /** Step 3: the starting note only. */
  function firstNoteEvents(root) {
    return [{ at: 0, dur: CFG.firstNoteSec, midi: root, kind: "piano", vel: CFG.firstVel }];
  }
  /** Which note of a plan sounds `sec` after its start: −1 before the first, n after the last. */
  function noteAt(sec, variant, n, lead) {
    if (!finite(sec)) return -1;
    const k = Math.floor((sec - (lead || 0)) / noteSec(variant));
    return Math.max(-1, Math.min(n, k));
  }

  /**
   * The sound's balance of high to low frequencies, in dB: the first
   * difference of the samples (frame.hfRms) against the samples (frame.rms).
   * Both come from the same buffer after the same gain, so the MIC slider
   * cancels; a closed hum is dark, an open A is not. Null when either is missing.
   */
  function tiltOf(frame) {
    const f = frame || {};
    return f.hfRms > 0 && f.rms > 0 ? 20 * Math.log10(f.hfRms / f.rms) : null;
  }

  /* —— The per-note gate —— */

  function newGate(lastDt, steps) {
    return { acc: 0, inN: 0, gap: 0, gapN: 0, out: 0, hist: [], cents: null, lastDt: lastDt || null, steps: steps || [] };
  }
  /**
   * Milliseconds of wall time a frame stands for: the kit's frameSec (the
   * engine's uncapped wallDtMs, up to 250 ms; 16 when unknown). The engine's
   * dtMs is capped at 50 ms, so at 5 frames a second a hold counted on it
   * took a second, and a learner at the guide's tempo landed 1 note of 9.
   */
  function dtOf(s) {
    return S.frameSec(s) * 1000;
  }
  /**
   * The milliseconds the gate credits a frame: its wall time (dtOf), but at
   * most twice the step before it or twice the typical step (typicalStep), or
   * stallMs. At 5 frames a second each frame keeps its 200 ms; at 60 a second
   * the frame after a 240 ms stall counts 75. A page that draws in pairs
   * (17 ms, then 233 ms: 4 a second) keeps each frame's time too: capped at
   * twice the 17 ms before it, s29 landed 3.7 notes of 9 there (8.3 at 5 a
   * second in pairs).
   */
  function gateMs(g, s) {
    const raw = dtOf(s);
    const prev = g.lastDt || raw;
    g.lastDt = raw;
    g.steps = (g.steps || []).concat(raw).slice(-5);
    return Math.min(raw, Math.max(CFG.stallMs, 2 * prev, 2 * typicalStep(g.steps)));
  }
  /** Half the median two-step span of the last steps (stepOf's measure): one stall among 60 a second's does not move it. */
  function typicalStep(steps) {
    return steps.length < 3 ? 0 : S.median(steps.slice(1).map((d, i) => d + steps[i])) / 2;
  }
  /**
   * The pitches the median pools: every frame of the last poolMs (by the time
   * the gate credited), up to five. A dropout among frames under poolMs / 2
   * apart (13 a second and up) does not age them: only a gap over gapMs
   * clears them (gapFeed), as before the slow-phone work (aged on every
   * frame, a 117 ms dropout at 60 a second dropped the two oldest of five,
   * and a 50¢-jump pass stuck on its second note landed 1 of 9 against 7).
   */
  function poolIn(g, midi, dt) {
    if (finite(midi) || dt >= CFG.poolMs / 2) g.hist.forEach((h) => (h.age += dt));
    g.hist = g.hist.filter((h) => h.age <= CFG.poolMs);
    if (finite(midi)) g.hist.push({ midi, age: 0 });
    if (g.hist.length > 5) g.hist.shift();
  }
  function poolMidi(g) {
    return S.median(g.hist.map((h) => h.midi));
  }
  /** Out of tune or silent drains the hold at half rate; an empty hold forgets its frames. */
  function drain(g, dt) {
    g.acc = Math.max(0, g.acc - dt * 0.5);
    if (!g.acc) g.inN = 0;
  }
  /** No pitch: a gap longer than gapMs, over two frames or more, clears the median and drains the hold. */
  function gapFeed(g, dt) {
    g.gap += dt;
    g.gapN += 1;
    g.cents = null;
    if (g.gap > CFG.gapMs && g.gapN >= CFG.minFrames) {
      g.hist.length = 0;
      drain(g, dt);
    }
    return "gap";
  }
  /**
   * One frame against the note being waited for. A median of the frames of
   * the last poolMs, up to five (poolIn: at 60 frames a second the last five;
   * at 5 a second each frame stands alone, so the median does not hold the
   * last note for 0.4 s); time inside ±tol fills the hold, time outside drains
   * it at half rate (vibrato brushing the edge does not reset it); a gap
   * longer than 150 ms clears the median. A note lands after holdMs of wall
   * time (gateMs) over two frames or more: at 5 frames a second one frame
   * stands for 200 ms, and a glitch or a scoop is one frame.
   * Returns "gap" | "out" | "in" | "lock".
   */
  function gateFeed(g, s, target) {
    const dt = gateMs(g, s);
    poolIn(g, s.midi, dt);
    if (!finite(s.midi)) return gapFeed(g, dt);
    g.gap = 0;
    g.gapN = 0;
    g.cents = centsTo(poolMidi(g), target);
    if (Math.abs(g.cents) > CFG.tolCents) {
      drain(g, dt);
      g.out += dt;
      return "out";
    }
    g.out = 0;
    g.acc += dt;
    // The pool's median decides in tune; a frame counts towards minFrames only when it is near the
    // note itself (a pool of two is their mean: one frame would count twice, two off-key frames once)
    if (Math.abs(centsTo(s.midi, target)) <= CFG.tolCents + 10) g.inN += 1;
    return g.acc >= CFG.holdMs && g.inN >= CFG.minFrames ? "lock" : "in";
  }
  /**
   * "up" | "down" once the learner has stayed out of tune for a while
   * (bandwidth feedback), else null. Only near the note: a learner who has
   * moved on to another note is not told to bend this one.
   */
  function hintFor(g) {
    if (!g || g.cents == null || g.out < CFG.hintMs || Math.abs(g.cents) > CFG.windowCents) return null;
    return g.cents < 0 ? "up" : "down";
  }
  /**
   * The hint during a pass: hintFor, except while the voice is still nearer
   * the note that just landed (a learner holding Mi a little longer is not
   * told to go up to Fa; they have not left Mi yet).
   */
  function soloHint(solo) {
    const g = solo && solo.gate;
    const dir = hintFor(g);
    const prev = solo && solo.idx > 0 ? solo.seq[solo.idx - 1] : null;
    if (!dir || prev == null || !g.hist.length) return dir;
    const fromPrev = Math.abs(centsTo(poolMidi(g), prev));
    return fromPrev < Math.abs(g.cents) ? null : dir;
  }

  /* —— One pass on your own —— */

  function newSolo(variant, seq) {
    return { variant: variantOf(variant), seq: seq.slice(), idx: 0, gate: newGate(), cur: [], pre: [], open: null, landed: [], tail: null, done: false, levelOk: true, span: { k: 0, sum: 0, last: null } };
  }
  /** Note idx lands: its frames so far become the open segment, the gate moves to the next note. */
  function land(solo, s) {
    const note = { idx: solo.idx, midi: solo.seq[solo.idx], frames: solo.cur };
    solo.landed.push(note);
    solo.open = note;
    solo.cur = [];
    solo.idx += 1;
    solo.gate = newGate(solo.gate.lastDt, solo.gate.steps);
    if (solo.idx >= solo.seq.length) solo.tail = { at: s.t, gap: 0 };
  }
  /** After the last note lands: its end (the A of s30) until a breath or a short time. */
  function tailFeed(solo, s) {
    const t = solo.tail;
    if (solo.open) feedOpen(solo, s, false);
    t.gap = finite(s.midi) ? 0 : t.gap + dtOf(s);
    if (t.gap >= CFG.tailGapMs || s.t - t.at >= CFG.tailSec[solo.variant]) {
      solo.done = true;
      return "done";
    }
    return "tail";
  }
  /**
   * The last landed note keeps its frames (s30: its A) until the voice
   * arrives at the next note or has clearly left it (three frames in a row
   * more than 150¢ away), so a pass that stalls does not pour the next
   * notes into the one before.
   */
  function feedOpen(solo, s, arrived) {
    const open = solo.open;
    const far = finite(s.midi) && Math.abs(centsTo(s.midi, open.midi)) > CFG.windowCents;
    open.far = far ? (open.far || 0) + 1 : 0;
    if (arrived || open.far >= 3) solo.open = null;
    else open.frames.push(s);
  }
  /**
   * The frames a slow phone's gate heard a frame late. Its median of two
   * pools the scoop frame with the first one on the note, so the note
   * "arrives" a frame after the voice did; at 4–8 frames a second that
   * frame can be the M's only one before the A, and the note's start then
   * reads the A as its bar: "no opening heard" on a right singer (1.7 s
   * notes: 0.5 of 9 a pass at 6–7 a second, 3 at 4). On arrival the frames
   * just before it (contiguous) that sit on the note themselves join it:
   * inside ±tolCents of it, so the scoop from the note before stays out (a
   * semitone below, the last note's A sung 50¢ sharp is 50¢ from this one).
   * Only on sparse frames: from 18 a second up nothing changes.
   */
  function lateHead(solo, s, target) {
    const pre = solo.pre || [];
    if (!pre.length || !(s.t - pre[pre.length - 1].t > CFG.fewSec)) return [];
    let i = pre.length;
    while (i > 0 && onNote(pre[i - 1], target)) i--;
    return pre.slice(i);
  }
  function onNote(f, target) {
    return finite(f.midi) && Math.abs(centsTo(f.midi, target)) <= CFG.tolCents;
  }
  /**
   * One microphone sample { t (s), dtMs, midi | null, db, tilt, processed }
   * during step 3. A landed note keeps collecting frames (its A) until the
   * voice arrives at the next note, so each note's segment runs from its
   * arrival to the next one's. Returns the gate's event, "tail" or "done".
   */
  /**
   * Step 3's frame. While a reference sounds (listening) nothing is fed: the
   * speaker may be in the microphone. Its time is no frame step either, so
   * the step across it is not counted (a piano key mid-pass is not the
   * device stalling). Returns soloFeed's event, or undefined while listening.
   */
  function soloStep(solo, s, listening) {
    if (!listening) return soloFeed(solo, s);
    if (solo.span) solo.span.last = null;
    return undefined;
  }
  function soloFeed(solo, s) {
    if (solo.done) return "done";
    if (s.processed) solo.levelOk = false;
    countFrame(solo.span, s);
    if (solo.idx >= solo.seq.length) return tailFeed(solo, s);
    const target = solo.seq[solo.idx];
    const ev = gateFeed(solo.gate, s, target);
    const arrived = ev === "in" || ev === "lock";
    if (solo.open) feedOpen(solo, s, arrived);
    if (arrived && !solo.cur.length) solo.cur.push(...lateHead(solo, s, target));
    if (arrived || solo.cur.length) solo.cur.push(s);
    solo.pre = (solo.pre || []).concat(s).slice(-2);
    if (ev === "lock") land(solo, s);
    return ev;
  }

  /**
   * Every frame of the pass, for its mean step (meanStep): every step between
   * fed frames, a device's stall of a second or more too. The time a
   * reference sounds is no step: soloStep starts the count again after it.
   */
  function countFrame(span, s) {
    if (!span) return;
    const d = finite(span.last) ? s.t - span.last : null;
    span.last = s.t;
    if (d != null) {
      span.sum += d;
      span.k += 1;
    }
  }
  /**
   * Seconds between the frames of a whole pass, on average: the mean, so
   * frames that come in vsync pairs (17 ms, then 183 ms) read as the 5 a
   * second they are. Null under two frames.
   */
  function meanStep(span) {
    return span && span.k > 0 ? span.sum / span.k : null;
  }

  /* —— What a pass measured —— */

  function voicedNear(frames, target, cents) {
    return (frames || []).filter((f) => finite(f.midi) && Math.abs(centsTo(f.midi, target)) <= cents);
  }
  /**
   * Seconds between a note's frames: 1/60 on a desktop, 0.2 on a phone
   * drawing 5 a second. Half the median two-frame span, not the median
   * step: a page that draws in pairs (17 ms, then 183 ms: 5 a second) has a
   * median step of 17 ms, and asked for 60 a second's counts in 0.3 s its
   * right singer read 0–3 openings of 9; one stall does not move it either.
   */
  function stepOf(v) {
    if (v.length < 3) return v.length === 2 ? v[1].t - v[0].t : null;
    return S.median(v.slice(2).map((f, i) => f.t - v[i].t)) / 2;
  }
  /**
   * How many frames stand for as much voice as `n` frames at 60 a second when
   * frames are `step` s apart, and never fewer than two. Counts of 3 and 6
   * frames inside windows of 0.1–0.3 s cannot be met when frames are 0.2 s
   * apart: every opening read "not heard" below about 21 frames a second.
   */
  function framesFor(n, step) {
    return Math.max(CFG.minFrames, Math.min(n, Math.ceil(n / 60 / step - 1e-6)));
  }
  /**
   * The longest step between two voiced frames that still joins them: a
   * frame and a half (a late frame on a slow phone, 0.26 s at 5 a second,
   * is not a break), and at least the kit's FRAME_MAX_SEC. A longer one is a
   * break in the voice: a breath, a re-attack.
   */
  function linkOf(step) {
    return Math.max(S.FRAME_MAX_SEC, 1.5 * step);
  }
  /**
   * The frames from v[i] on that lie within `sec` of it, or, when frames are
   * sparse, the first `n` of them, each within `link` s of the one before
   * (never across a break in the voice).
   */
  function runFrom(v, i, sec, n, link) {
    let j = i + 1;
    while (j < v.length && (v[j].t < v[i].t + sec || (j - i < n && v[j].t - v[j - 1].t <= link))) j++;
    return v.slice(i, j);
  }
  /** The frames before v[i] within `sec` of it, or the last `n` of them when frames are sparse (as runFrom). */
  function runBefore(v, i, sec, n, link) {
    let j = i;
    while (j > 0 && (v[j - 1].t >= v[i].t - sec || (i - j < n && v[j].t - v[j - 1].t <= link))) j--;
    return v.slice(j, i);
  }
  /**
   * Whether 100 ms of frames sound open against the note's start: the
   * high/low balance at least openDb over it, and beyond the brightening a
   * louder voice brings on its own (loudTiltPerDb for each dB the level rose).
   */
  function opensAgainst(run, base) {
    const rise = S.median(run.map((f) => f.db)) - base.db;
    const need = base.tilt + CFG.openDb + CFG.loudTiltPerDb * (finite(rise) ? Math.max(0, rise) : 0);
    return S.median(run.map((f) => f.tilt)) >= need;
  }
  /**
   * A run of fewer than three frames (a slow phone) opens only when each of
   * them does: the median of two is their mean, and one bright frame (a
   * click, the release of the M) would carry a hum over the line.
   */
  function runOpens(run, base) {
    return run.length >= 3 ? opensAgainst(run, base) : run.every((f) => opensAgainst([f], base));
  }
  /**
   * A run of fewer than the six frames 100 ms holds at 60 a second opens
   * only when the note stays open after it: the median balance from its
   * first frame to leaveSec before the voice leaves clears the same bar.
   * Two to four frames over a hum's balance can be frame-to-frame noise
   * (with 2 dB of it a hum wrote one opening in 4–36 passes of 60 at 8–30
   * frames a second, 1–2 at 60); an A holds.
   */
  function staysOpen(v, k, run, base) {
    if (run.length >= 6) return true;
    const end = v[v.length - 1].t - CFG.leaveSec;
    const rest = v.slice(k).filter((f) => f.t <= end);
    return rest.length <= run.length || opensAgainst(rest, base);
  }
  /**
   * Fewer than three frames (a slow phone) give one pitch only when they
   * agree within agreeCents: the mean of two carries half of a slip or a scoop.
   */
  function agrees(frames) {
    return frames.length >= 3 || Math.abs(frames[0].midi - frames[frames.length - 1].midi) * 100 <= CFG.agreeCents;
  }
  /**
   * The M's frames before the opening at v[i]: its last 0.3 s (runBefore). On
   * a slow phone the frame next to the opening can straddle the vowel change
   * (the pitch detector's window holds both M and A: 20–45¢ off in the
   * browser at 5 frames a second); when the two nearest frames disagree, the
   * two before them are read, still contiguous and inside the note.
   */
  function mBefore(v, i, n, link) {
    const near = runBefore(v, i, 0.3, n, link);
    return near.length >= 3 || near.length < n || agrees(near) ? near : runBefore(v, i - 1, 0.3, n, link);
  }
  /**
   * A note's start, the bar an opening must clear (base: balance and level),
   * and the index the search for the opening starts from: the median of its
   * first 150 ms, or of `n` frames on a slow phone. Two frames' median is their
   * mean, so one dark thump would lower the bar by half its darkness (a hum
   * then reads as opened), and a first frame whose window still holds the last
   * note's A would raise it (a real opening then reads "not heard"). When the
   * two differ by more than headAgreeDb in balance or level a third is read,
   * and two of the three that agree set the bar; when none do (the third is
   * already the A, or a push) the brighter and quieter of the two set it, so
   * an outlier can only raise the bar. Null without enough frames. When the
   * M may have been one frame (loneM) the start is unclear and no bar is set
   * ({ unclear }), never the A's.
   */
  function headOf(v, n, link) {
    const head = runFrom(v, 0, 0.15, n, link);
    if (head.length < n) return null;
    if (head.length >= 3 || headAgrees(head)) return { base: medianOf(head), next: head.length };
    const three = runFrom(v, 0, 0.15, 3, link);
    if (three.length === 3 && loneM(three)) return { unclear: true };
    const pair = three.length < 3 ? null : [[three[1], three[2]], [three[0], three[2]]].find(headAgrees);
    if (pair) return { base: medianOf(pair), next: 3 };
    return { base: { tilt: Math.max(...head.map((f) => f.tilt)), db: Math.min(...head.map((f) => f.db)) }, next: head.length };
  }
  /**
   * Whether a note's first two frames (which disagree) may hold an M of one
   * frame: the darker of them, no louder than the other or the third, and
   * both of those open against it. Either the first is the M and the A follows
   * (at 4–5 frames a second the M of a 1.7 s note can hold one frame), or the
   * first frame's window still held the last note's A and the second is the
   * M (at 4 a second a right singer read 6–7 openings of 9 "not heard" and
   * Stop wrote 2). A darker frame that is louder is a thump, and the start
   * is read as before; a push opens nothing (opensAgainst allows for it).
   * Two frames of one M that differ by frame-to-frame noise rarely both sit
   * the open margin under the frames around them (with 2 dB of balance noise
   * asking only the third withheld a right singer's count in 7–11 more
   * passes of 20 at 5–12 frames a second).
   */
  function loneM(three) {
    const [a, b, c] = three;
    const m = a.tilt <= b.tilt ? a : b;
    const other = m === a ? b : a;
    return m.db <= Math.min(other.db, c.db) + CFG.headAgreeDb && opensAgainst([other], m) && opensAgainst([c], m);
  }
  function medianOf(frames) {
    return { tilt: S.median(frames.map((f) => f.tilt)), db: S.median(frames.map((f) => f.db)) };
  }
  function headAgrees(head) {
    const spread = (xs) => Math.max(...xs) - Math.min(...xs);
    return spread(head.map((f) => f.tilt)) <= CFG.headAgreeDb && spread(head.map((f) => f.db)) <= CFG.headAgreeDb;
  }
  /**
   * When the note opened from M to A: the first moment the high/low balance
   * stays open (opensAgainst) against the note's first 150 ms (headOf) for
   * 100 ms. Null when the note never opened (or started open: an A with no M before
   * it, or only got louder); "unclear" when its start could not be told (headOf).
   */
  function findOpening(frames, target) {
    const v = voicedNear(frames, target, CFG.windowCents).filter((f) => finite(f.tilt));
    const step = stepOf(v);
    const nHead = framesFor(3, step);
    const nRun = framesFor(3, step);
    if (v.length < nHead + nRun) return null;
    const link = linkOf(step);
    const head = headOf(v, nHead, link);
    if (!head) return null;
    if (head.unclear) return "unclear";
    const base = head.base;
    for (let k = head.next; k < v.length; k++) {
      if (v[k].tilt < base.tilt + CFG.openDb) continue;
      const run = runFrom(v, k, 0.1, nRun, link);
      if (run.length >= nRun && runOpens(run, base) && staysOpen(v, k, run, base)) return v[k].t;
    }
    return null;
  }
  /**
   * Whether a note's A wavers more than a slow phone can follow. Frames
   * aliasSec or more apart see a 5–6 Hz vibrato as a slow drift (5–7 a second)
   * or a false wobble, so two frames of M and two of A can differ by twice its
   * depth (a ±30¢ vibrato read 3–4 "jumps" in 9 at 5 frames a second); at
   * 12–18 a second a ±50¢ one read 2–4. The A's frames, from 0.15 s after the
   * opening to leaveSec before the voice leaves (three or more), spreading
   * more than waverCents show it; a steady A does not (8¢ of frame noise
   * rarely does). At 18 frames a second and up nothing is flagged.
   */
  function wavers(v, at, step) {
    if (!(step > CFG.fewSec)) return false;
    const a = v.filter((f) => f.t >= at + 0.15 && f.t < v[v.length - 1].t - CFG.leaveSec);
    const limit = CFG.waverCents[step >= CFG.aliasSec ? 0 : 1];
    return a.length >= 3 && sdOf(a.map((f) => f.midi * 100)) > limit;
  }
  /**
   * The opening of one note: the pitch 300 ms before it against the pitch
   * from 150 to 450 ms after it (blipCents), and the level step (stepDb);
   * on a slow phone, two frames each side (mBefore, and as many frame steps
   * after as two frames need).
   * smooth: |blip| ≤ 35¢. pushed: the A more than 9 dB over the M. The
   * "after" part stops leaveSec before the voice leaves the note, so a late
   * opening followed by a glide to the next note is not read as a jump at
   * the opening; with less than 100 ms of A left it is not read at all.
   */
  function openingFacts(frames, target) {
    const at = findOpening(frames, target);
    if (at == null) return { found: false, readable: false, smooth: false, pushed: false };
    const v = voicedNear(frames, target, CFG.windowCents);
    const step = stepOf(v);
    if (at === "unclear") return { found: true, readable: false, smooth: false, pushed: false, wavers: false, step };
    const nBefore = framesFor(3, step);
    const nAfter = framesFor(6, step);
    // 0.15–0.45 s after the opening, or as many frame steps as nAfter needs and half a step more
    // (a slow phone's frames 0.21–0.23 s apart put one frame in 0.3 s, and a window of exactly two
    // steps holds one frame when a frame comes early: at 6 a second, frames ±20 % irregular, one
    // opening a pass read "too short"); never into the glide on
    const end = Math.min(at + Math.max(0.45, 0.15 + (nAfter + 0.5) * step), v[v.length - 1].t - CFG.leaveSec);
    const before = mBefore(v, v.findIndex((f) => f.t >= at), nBefore, linkOf(step));
    const after = v.filter((f) => f.t >= at + 0.15 && f.t < end);
    const enough = before.length >= nBefore && after.length >= nAfter;
    const waver = wavers(v, at, step);
    if (!enough || !agrees(before) || !agrees(after)) return { found: true, readable: false, smooth: false, pushed: false, wavers: waver, step };
    const tf = S.transitionFacts(before, after);
    return {
      found: true,
      readable: tf.blipCents != null,
      at,
      blipCents: tf.blipCents,
      stepDb: tf.stepDb,
      smooth: tf.blipCents != null && Math.abs(tf.blipCents) <= CFG.blipOkCents,
      pushed: tf.stepDb != null && tf.stepDb > CFG.pushDb,
      wavers: waver
    };
  }
  /**
   * One landed note: its median offset and level over the frames near it, the
   * level's standard error (dbSe: 1.25 · sd / √n, the median's; null on one
   * frame) and (s30) its opening.
   */
  function noteFacts(variant, note) {
    const near = voicedNear(note.frames, note.midi, CFG.nearCents);
    const c = S.median(near.map((f) => centsTo(f.midi, note.midi)));
    const dbs = near.map((f) => f.db).filter(finite);
    const sd = sdOf(dbs);
    const out = { idx: note.idx, midi: note.midi, cents: finite(c) ? Math.round(c) : null, db: S.median(dbs), n: dbs.length, dbSe: sd == null ? null : (1.25 * sd) / Math.sqrt(dbs.length) };
    if (variantOf(variant) === "ma") out.open = openingFacts(note.frames, note.midi);
    return out;
  }
  /**
   * s29: the top note's level against the first note's, less what the pitch
   * alone adds; "louder" past loudDb, and on a slow phone (fewer than
   * levelFrames frames on either note: 3–4 at 5 a second) also past levelZ
   * standard errors of the two levels, since their frame-to-frame noise is not
   * the learner's push. Null when either note is missing or has fewer than two
   * frames of level (dbSe).
   */
  function levelRise(notes, pattern) {
    const p = patternOf(pattern);
    const top = p.indexOf(Math.max(...p));
    const first = (notes || []).find((n) => n.idx === 0);
    const high = (notes || []).find((n) => n.idx === top);
    if (!first || !high || !finite(first.db) || !finite(high.db) || !finite(first.dbSe) || !finite(high.dbSe) || top === 0) return null;
    const rise = round1(high.db - first.db);
    const allowance = round1(CFG.pitchDbPerSemi * (p[top] - p[0]));
    const few = Math.min(first.n, high.n) < CFG.levelFrames;
    const margin = few ? round1(CFG.levelZ * Math.hypot(first.dbSe, high.dbSe)) : 0;
    return { rise, allowance, margin, louder: rise - allowance > CFG.loudDb + margin };
  }
  function opensSummary(notes, levelOk) {
    const opens = notes.map((n) => n.open || { found: false });
    return {
      smoothOpens: opens.filter((o) => o.readable && o.smooth).length,
      jumps: opens.filter((o) => o.readable && !o.smooth).length,
      closed: opens.filter((o) => !o.found).length,
      // Opened, but too little A before the voice moved on to read its pitch
      unread: opens.filter((o) => o.found && !o.readable).length,
      pushed: levelOk ? opens.filter((o) => o.pushed).length : null
    };
  }
  /**
   * s30: a pass whose A wavers (wavers) on waverNotes notes or more has every
   * opening unread. A vibrato is the singer's, on every note: it shows where a
   * slow phone's frames fall across it, and moves the pitch read on each side
   * of the opening where they do not.
   */
  function waverPass(notes) {
    if (notes.filter((n) => n.open && n.open.wavers).length < CFG.waverNotes) return false;
    notes.forEach((n) => {
      if (n.open && n.open.found) n.open = Object.assign({}, n.open, { readable: false, smooth: false });
    });
    return true;
  }
  /**
   * s30: on a slow phone (frames over fewSec apart) one opening heard and not
   * read leaves the whole count unmeasured. At the guide's tempo (0.7 s a
   * note, an A of about 0.45 s) a frame of 0.2 s reads some openings and not
   * others by where the frames fall, so the count read is the phone's, not
   * the learner's: it wrote 1–6 of 9 at 4–8 frames a second for a learner who
   * opened all 9.
   */
  function sparseOf(sum, notes) {
    const step = S.median(notes.map((n) => n.open && n.open.step).filter(finite));
    return Object.assign(sum, { sparse: finite(step) && step > CFG.fewSec && sum.unread >= 1 });
  }
  /** Everything one pass measured; `landed` notes are the ones sung in tune (±40¢). */
  function passFacts(solo, pattern) {
    const variant = solo.variant;
    const notes = solo.landed.map((n) => noteFacts(variant, n));
    const cents = notes.map((n) => n.cents).filter(finite);
    const out = {
      variant,
      landed: notes.length,
      total: solo.seq.length,
      complete: notes.length === solo.seq.length,
      medAbsCents: cents.length ? Math.round(S.median(cents.map(Math.abs))) : null,
      levelOk: solo.levelOk,
      notes
    };
    if (variant === "ma") return Object.assign(out, { wavering: waverPass(notes) }, sparseOf(opensSummary(notes, solo.levelOk), notes));
    out.sparse = meanStep(solo.span) > CFG.slowStepSec;
    out.level = solo.levelOk && !out.sparse ? levelRise(notes, pattern) : null;
    return out;
  }
  /** The count Stop reports for a pass: s29 notes in tune, s30 openings with no jump. */
  function passScore(p) {
    return p.variant === "ma" ? p.smoothOpens : p.landed;
  }
  function bestPass(passes) {
    let best = null;
    (passes || []).forEach((p) => {
      if (!best || passScore(p) > passScore(best) || (passScore(p) === passScore(best) && p.landed > best.landed)) best = p;
    });
    return best;
  }
  /**
   * Whether a pass measured its count at all: s29 when a note landed; s30
   * when an opening was heard and its pitch read (a smooth one or a jump).
   * A hum the microphone never heard open is not "0 smooth openings": the
   * learner may have opened and the sound's balance not shown it. Never on
   * frames too far apart for the count to be the learner's (sparse: s29
   * under ~3 a second, s30 with an opening not read on a slow phone).
   */
  function measured(p) {
    if (!p || !(p.landed > 0) || p.sparse) return false;
    return p.variant !== "ma" || p.smoothOpens + p.jumps > 0;
  }
  /**
   * What Stop writes: the measured count of the best pass on your own (only
   * when it measured one, see measured) and the effort the learner gave.
   * Never the scale self-ratings (evenHum, easyOpen): those are the learner's.
   */
  function stopPatches(variant, passes, selfPatch) {
    const out = {};
    const best = bestPass((passes || []).filter(measured));
    if (best) out[METRIC[variantOf(variant)]] = passScore(best);
    if (selfPatch && finite(selfPatch.effort)) out.effort = selfPatch.effort;
    return out;
  }

  const Logic = (global.VTClassLogic = global.VTClassLogic || {});
  Logic.classScale = Object.freeze({
    CFG,
    METRIC,
    foldCents,
    patternOf,
    rootFor,
    sequence,
    degreeOf,
    demoEvents,
    guideEvents,
    firstNoteEvents,
    noteAt,
    tiltOf,
    newGate,
    gateFeed,
    hintFor,
    soloHint,
    newSolo,
    soloFeed,
    soloStep,
    findOpening,
    openingFacts,
    noteFacts,
    levelRise,
    passFacts,
    passScore,
    bestPass,
    measured,
    stopPatches
  });

  /* ——————————————————————— Browser side ——————————————————————— */

  if (typeof document === "undefined") return;
  const K = global.VTClassKit;
  const R = global.VTPracticeModes;
  if (!K || !R || typeof R.register !== "function") return;
  const L = K.L;
  const MK = K.MK;
  const X = Logic.classScale;

  const DISPLAY = {
    game: false,
    gameFlash: false,
    trail: "none",
    band: false,
    targetTrail: false,
    chordLanes: false,
    chordBadge: false,
    laneCents: CFG.tolCents,
    pastSec: 6,
    nowAt: 0.6,
    keepOnStop: true
  };

  function rootOf(st) {
    return X.rootFor(st.rootIdx, st.shift);
  }
  function seqOf(st) {
    return X.sequence(rootOf(st), st.pattern);
  }
  function nameOf(st, midi) {
    return st.kit ? st.kit.noteName(midi) : MK.pzKey(midi) || "";
  }
  /** "3 · Mi3": the degree and the note, as the step chips and the cue say it. */
  function stepName(st, k) {
    const seq = seqOf(st);
    const i = Math.max(0, Math.min(seq.length - 1, k));
    return `${X.degreeOf(st.pattern, i)} · ${nameOf(st, seq[i])}`;
  }
  /** The highway's window: every note any root can ask for, so it stays still across passes. */
  function displayOf(st) {
    const all = CFG.roots.flatMap((r) => st.pattern.map((s) => r + s + 12 * st.shift));
    const lanes = [...new Set(seqOf(st))].map((midi) => ({ midi }));
    return { range: { min: Math.min(...all), max: Math.max(...all), pad: 1.5, minSpan: 10 }, lanes };
  }
  function planSec(st) {
    const P = global.VTPiano;
    return st.plan && P && P.ctx ? P.ctx.currentTime - st.plan.t0 : null;
  }

  /* —— Highway —— */

  function setupViz(mode) {
    const st = mode.state;
    const kit = MK.pzKit();
    st.kit = kit;
    st.shift = kit ? kit.octaveShift() : 0;
    if (!kit) return;
    st.trace = new kit.Trace(8);
    st.viz = { trace: st.trace, steps: [], i: 0, frac: null, dir: null, head: "", headAlt: [], right: "", rightAlt: [], headColor: null, marks: [], review: false, reviewRows: [], dim: true };
    const head = kit.reviewHeadPx(st.viz, kit.headPx("chips"));
    MK.pzOverlay(mode, "pitchStones", Object.assign({}, DISPLAY, { headPx: head }, displayOf(st)));
    chips(st, 0, 0);
  }
  /** The step chips: done ones before `done`, the current one at `i`. */
  function chips(st, i, done) {
    if (!st.viz) return;
    const seq = seqOf(st);
    st.viz.steps = seq.map((m, k) => ({ label: `${X.degreeOf(st.pattern, k)} ${nameOf(st, m)}`, short: X.degreeOf(st.pattern, k), done: k < done }));
    st.viz.i = i;
  }
  /** Point the lane, the engine target and the queue ahead at note k of the current pass. */
  function aim(mode, frame, k) {
    const st = mode.state;
    const seq = seqOf(st);
    const i = Math.max(0, Math.min(seq.length - 1, k));
    const midi = seq[i];
    // The app sounds wantName on its reference button for a mode that owns its target
    st.wantMidi = midi;
    st.wantName = MK.pzKey(midi - 12 * st.shift);
    st.wantFreq = MK.pzHz(midi);
    MK.pzTarget(midi, frame, nameOf(st, midi));
    if (st.queueAt === i) return;
    st.queueAt = i;
    const pv = MK.pzHighway();
    if (!pv || !pv.setNoteQueue || !st.kit) return;
    const ahead = seq.slice(i, i + st.kit.queueFits(seq.length - i));
    pv.setNoteQueue(ahead.map((m, j) => (j ? { midi: m, label: nameOf(st, m), short: X.degreeOf(st.pattern, i + j) } : { midi: m, label: " ", short: " " })));
  }
  function trace(st, frame, now) {
    if (!st.trace) return;
    const f = frame && frame.rawFreq;
    st.trace.push(now, f && frame.sounding !== false ? S.hzToMidi(f) : null, null, 0);
  }
  /** A frame as the pass reads it: pitch and level (K.sampleOf), plus dt, the high/low balance and AGC. */
  function sampleOf(frame, now) {
    const s = K.sampleOf(frame, now);
    if (frame && frame.sounding === false) s.midi = null;
    s.dtMs = frame && frame.dtMs;
    s.wallDtMs = frame && frame.wallDtMs;
    s.tilt = X.tiltOf(frame);
    s.processed = !K.levelTrusted(frame);
    return s;
  }

  /* —— Sound —— */

  /** Play `events`; st.plan is set by the kit when they are scheduled, st.noSound when they cannot be. */
  function startPlan(mode, events) {
    const st = mode.state;
    const token = (st.reqId = (st.reqId || 0) + 1);
    st.plan = null;
    st.pending = true;
    st.noSound = false;
    const settle = (ok) => {
      if (token !== st.reqId || !mode.hud || st.stopped) return;
      st.pending = false;
      st.noSound = !ok;
    };
    K.play(mode, events).then(
      (plan) => settle(!!plan),
      () => settle(false)
    );
  }
  /** Silence a plan still sounding when its step is left or replayed. */
  function hush(st) {
    st.reqId = (st.reqId || 0) + 1;
    st.pending = false;
    if (K.planState(st.plan) !== "playing") return;
    const P = global.VTPiano;
    try {
      if (P && P.stopAll) P.stopAll();
    } catch {
      /* the piano is optional */
    }
  }
  /**
   * "playing", "done", "cut", "wait" (scheduling) or "none" (no sound). The
   * kit keeps a cut plan cut, so a demo the app's piano silenced halfway
   * never moves the lesson on as if it had been heard.
   */
  function soundState(st) {
    if (st.pending) return "wait";
    if (st.noSound) return "none";
    return K.planState(st.plan);
  }

  /* —— The three steps the mode owns —— */

  function follow(mode, frame, lead) {
    const st = mode.state;
    const k = X.noteAt(planSec(st), st.variant, st.pattern.length, lead);
    if (k < 0 || k >= st.pattern.length) return;
    aim(mode, frame, k);
    if (st.viz) {
      st.viz.i = k;
      st.viz.steps.forEach((c, j) => (c.done = j < k));
    }
  }

  const demo = {
    enter() {
      const st = this.state;
      if (st.viz) st.viz.dim = true;
      chips(st, 0, 0);
      aim(this, null, 0);
      startPlan(this, X.demoEvents(st.variant, rootOf(st), st.pattern));
    },
    frame(frame) {
      const st = this.state;
      K.bleedFeed(st, frame);
      const ps = soundState(st);
      if (ps === "done") return "next";
      if (ps === "playing") follow(this, frame, 0);
      return undefined;
    },
    replay() {
      hush(this.state);
      demo.enter.call(this);
    },
    leave() {
      hush(this.state);
    }
  };

  const together = {
    enter() {
      const st = this.state;
      if (st.viz) st.viz.dim = false;
      chips(st, 0, 0);
      aim(this, null, 0);
      startPlan(this, X.guideEvents(st.variant, rootOf(st), st.pattern));
    },
    frame(frame) {
      // No bleed probe here: the learner sings now, so a pitch in the mic is theirs too
      const ps = soundState(this.state);
      if (ps === "done") return "next";
      if (ps === "playing") follow(this, frame, CFG.leadSec);
      return undefined;
    },
    replay() {
      hush(this.state);
      together.enter.call(this);
    },
    leave() {
      hush(this.state);
    }
  };

  const solo = {
    enter() {
      const st = this.state;
      st.solo = X.newSolo(st.variant, seqOf(st));
      st.soloListening = true;
      if (st.viz) {
        st.viz.dim = false;
        st.viz.marks = [];
      }
      chips(st, 0, 0);
      aim(this, null, 0);
      showResults(this, null);
      startPlan(this, X.firstNoteEvents(rootOf(st)));
    },
    frame(frame, now) {
      return soloFrame(this, frame, now);
    },
    replay() {
      // The pass cut here keeps what it measured (like Next and Stop): a
      // replay of the starting note must not throw away eight landed notes
      hush(this.state);
      finishPass(this);
      solo.enter.call(this);
    },
    leave() {
      hush(this.state);
      finishPass(this);
    }
  };

  /**
   * Step 3. While the starting note (or any reference) sounds, nothing is fed
   * to the gate: the speaker may be in the microphone. Then each frame walks
   * the pass; the hint says up/down only after 1.5 s out of tune.
   */
  function soloFrame(mode, frame, now) {
    const st = mode.state;
    const pass = st.solo;
    if (!pass || pass.finished) return undefined;
    const ps = soundState(st);
    st.soloListening = ps === "wait" || ps === "playing" || K.refSounding();
    const ev = X.soloStep(pass, sampleOf(frame, now), st.soloListening);
    if (ev === "lock") landed(st, now);
    if (ev === "done") {
      finishPass(mode);
      return "next";
    }
    aim(mode, frame, pass.idx);
    if (st.viz) {
      st.viz.frac = pass.idx < pass.seq.length ? Math.min(1, pass.gate.acc / CFG.holdMs) : null;
      // The painter writes "go up ↑" / "go down ↓" beside the dot; the cue line stays still
      st.viz.dir = X.soloHint(pass);
      chips(st, Math.min(pass.idx, pass.seq.length - 1), pass.idx);
    }
    return undefined;
  }
  /** A check on the lane where a note landed; its cents are added after the pass (no running score). */
  function landed(st, now) {
    if (!st.viz) return;
    const pass = st.solo;
    const k = pass.idx - 1;
    const next = pass.seq[pass.idx];
    st.viz.marks.push({ t: now, m: pass.seq[k], idx: k, res: { cents: null }, below: next != null && next > pass.seq[k] });
    if (st.viz.marks.length > 40) st.viz.marks.shift();
  }
  /** Close the pass on your own (complete, cut by Next or by Stop) and keep what it measured. */
  function finishPass(mode) {
    const st = mode.state;
    const pass = st.solo;
    if (!pass || pass.finished) return;
    pass.finished = true;
    if (!pass.landed.length) return;
    const facts = X.passFacts(pass, st.pattern);
    facts.root = rootOf(st);
    st.passes.push(facts);
    st.lastPass = facts;
    if (st.viz) {
      st.viz.marks.forEach((mk) => {
        const n = facts.notes.find((x) => x.idx === mk.idx);
        if (n) mk.res = { cents: n.cents };
      });
    }
    showResults(mode, facts);
  }

  /* —— Words —— */

  function hearNote() {
    return L(
      "El micrófono oye también la guía: con auriculares tu línea se lee mejor.",
      "The microphone hears the guide too: with headphones your line reads better."
    );
  }
  function soundTrouble(ps) {
    if (ps === "none") return L("La guía no suena: toca ▶ Escuchar otra vez o pasa al siguiente paso.", "The guide is not sounding: tap ▶ Listen again or go to the next step.");
    if (ps === "cut") return L("La guía se cortó: toca ▶ Escuchar otra vez.", "The guide was cut off: tap ▶ Listen again.");
    return null;
  }
  function demoCue(st) {
    const trouble = soundTrouble(soundState(st));
    if (trouble) return trouble;
    return st.variant === "ma"
      ? L("Escucha: cada nota empieza en mmm y se abre a MA. Todavía no cantes.", "Listen: each note starts on mmm and opens to MA. Don't sing yet.")
      : L("Escucha la escala en M, con los labios cerrados. Todavía no cantes.", "Listen to the scale on M, lips closed. Don't sing yet.");
  }
  function togetherCue(st) {
    const ps = soundState(st);
    const trouble = soundTrouble(ps);
    if (trouble) return trouble;
    if (ps === "wait" || X.noteAt(planSec(st), st.variant, st.pattern.length, CFG.leadSec) < 0) return L("Prepárate: el piano empieza…", "Get ready: the piano starts…");
    return st.variant === "ma"
      ? L("Canta mmm-MA con el piano en cada nota. Aquí nada puntúa.", "Sing mmm-MA with the piano on every note. Nothing is scored here.")
      : L("Tararea con el piano: suave y parejo. Aquí nada puntúa.", "Hum with the piano: soft and even. Nothing is scored here.");
  }
  function soloCue(st) {
    const pass = st.solo;
    if (!pass) return "";
    const first = nameOf(st, pass.seq[0]);
    if (st.soloListening) return L(`Escucha tu primera nota, ${first}. Luego canta tú solo.`, `Listen to your first note, ${first}. Then sing on your own.`);
    if (!pass.landed.length && soundState(st) === "none") {
      return L(`La primera nota no sonó: toca ▶ Escuchar otra vez, o empieza tú en ${first}.`, `The first note did not sound: tap ▶ Listen again, or start on ${first} yourself.`);
    }
    if (pass.idx >= pass.seq.length) return L("Termina la última nota…", "Finish the last note…");
    // The same words for the whole pass: this line is a live region, and a
    // screen reader naming every note (or every "higher") would speak into
    // the microphone during the one step that is measured. The note is on
    // the lanes, and the up/down hint is drawn beside the dot.
    return st.variant === "ma"
      ? L("Tú solo: mmm-MA en cada nota, sin la guía.", "On your own: mmm-MA on every note, without the guide.")
      : L("Tú solo: la escala en M, sin la guía.", "On your own: the scale on M, without the guide.");
  }
  function doneCue(st) {
    const p = st.lastPass;
    if (!p) return L("No se oyó una pasada tuya. Puedes repetirla o decir cómo te sentiste.", "No pass of yours was heard. You can repeat it or say how it felt.");
    if (p.variant !== "ma" && p.sparse) return L("Tu pasada: este dispositivo leyó muy pocas veces por segundo para contar tus notas.", "Your pass: this device read too few times a second to count your notes.");
    if (p.variant === "ma" && !X.measured(p)) {
      const [es, en] = noCountWhy(p);
      return L(`Tu pasada: ${p.landed} de ${p.total} notas afinadas; ${es}.`, `Your pass: ${p.landed} of ${p.total} notes in tune; ${en}.`);
    }
    return p.variant === "ma"
      ? L(`Tu pasada: ${p.smoothOpens} de ${p.total} notas abiertas a MA sin salto.`, `Your pass: ${p.smoothOpens} of ${p.total} notes opened to MA with no jump.`)
      : L(`Tu pasada: ${p.landed} de ${p.total} notas afinadas.`, `Your pass: ${p.landed} of ${p.total} notes in tune.`);
  }
  function cueFor(st) {
    if (st.stage === 0) return demoCue(st);
    if (st.stage === 1) return togetherCue(st);
    if (st.stage === 2) return soloCue(st);
    return doneCue(st);
  }
  /** The picture's header: what this step is, and that only step 3 is measured. */
  function headFor(st) {
    const k = st.viz ? st.viz.i : 0;
    if (st.stage === 0) return [L(`Escucha · ${stepName(st, k)}`, `Listen · ${stepName(st, k)}`), L("no se mide", "not measured")];
    if (st.stage === 1) return [L(`Juntos · ${stepName(st, k)}`, `Together · ${stepName(st, k)}`), L("con la guía · no se mide", "with the guide · not measured")];
    if (st.stage === 2) return [L(`Tú solo · ${stepName(st, k)}`, `On your own · ${stepName(st, k)}`), L("se mide", "measured")];
    return [doneCue(st), ""];
  }

  /** A level step in both languages, ["+11,2 dB", "+11.2 dB"] (a decimal comma and a true minus in Spanish). */
  function dbText(x) {
    const sign = x > 0 ? "+" : x < 0 ? "−" : "";
    const n = Math.abs(x).toFixed(1);
    return [`${sign}${n.replace(".", ",")} dB`, `${sign}${n} dB`];
  }
  /** Words for the measured facts of a pass (the panel list, the review card, the summary). */
  function factValues(p) {
    const cents = p.medAbsCents != null ? `±${p.medAbsCents}¢` : "—";
    let third = "—";
    // s30 with no count (see measured): a dash, never "0/9" or a count Stop will not write
    if (p.variant === "ma") third = X.measured(p) ? `${p.smoothOpens}/${p.total}` : "—";
    else if (p.level) third = L(...dbText(p.level.rise));
    // s29 on frames too far apart (sparse): the notes that landed are the phone's count
    const notes = p.variant !== "ma" && p.sparse ? "—" : `${p.landed}/${p.total}`;
    return { notes, cents, third };
  }
  function levelNotes(p) {
    if (!p.levelOk) return [L("Volumen no comparado: el navegador ajusta el micrófono por su cuenta.", "Level not compared: the browser is adjusting the microphone on its own.")];
    if (p.variant !== "ma") {
      if (!p.level || !p.level.louder) return [];
      const [es, en] = dbText(p.level.rise);
      return [L(`Aprox.: la parte alta salió más fuerte (${es} sobre la primera nota). Prueba el mismo volumen cómodo.`, `Approx.: the top got louder (${en} over the first note). Try the same easy volume.`)];
    }
    return p.pushed > 0
      ? [L(`Aprox.: en ${p.pushed} de ${p.total} notas la A salió más de 9 dB por encima de la M. La A sube un poco sola: no le añadas fuerza.`, `Approx.: on ${p.pushed} of ${p.total} notes the A came out more than 9 dB over the M. The A rises a little on its own: don't add force.`)]
      : [];
  }
  /** ["En 1 nota", "On 1 note"] / ["En 3 notas", "On 3 notes"]: both languages, so L() records a true pair. */
  function onNotes(n) {
    return n === 1 ? ["En 1 nota", "On 1 note"] : [`En ${n} notas`, `On ${n} notes`];
  }
  function openNotes(p) {
    const out = [];
    const [jEs, jEn] = onNotes(p.jumps);
    const [cEs, cEn] = onNotes(p.closed);
    const [uEs, uEn] = onNotes(p.unread);
    if (p.jumps > 0) out.push(L(`${jEs} la afinación saltó al abrir: abre más despacio.`, `${jEn} the pitch jumped as you opened: open more slowly.`));
    if (p.closed > 0) out.push(L(`${cEs} no se oyó la apertura de M a A: empieza en mmm y luego abre.`, `${cEn} no opening from M to A was heard: start on mmm, then open.`));
    if (p.wavering) {
      out.push(
        L(
          "La afinación oscila dentro de cada nota (un vibrato, por ejemplo) y este dispositivo la leyó pocas veces por segundo para seguirla: no se juzgó ninguna apertura. Cierra otras apps y prueba otra vez.",
          "Your pitch moves within each note (a vibrato, say) and this device read it too few times a second to follow: no opening was judged. Close other apps and try again."
        )
      );
    } else if (p.unread > 0) out.push(unreadLine(p, uEs, uEn));
    return out;
  }
  /**
   * Openings heard but not read. On a slow phone (sparse) the learner may have
   * held a fair A and the frames still fell too far apart, so the words name
   * the device and say that nothing was counted; elsewhere the A was short.
   */
  function unreadLine(p, es, en) {
    return p.sparse
      ? L(
          `${es} la A no se pudo leer: este dispositivo leyó el sonido muy pocas veces por segundo, y no se contó ninguna apertura. Cierra otras apps y prueba otra vez, o sostén más cada A.`,
          `${en} the A could not be read: this device read the sound too few times a second, and no opening was counted. Close other apps and try again, or hold each A longer.`
        )
      : L(`${es} la A duró muy poco para leer su afinación: abre antes y sostén la A.`, `${en} the A was too short to read its pitch: open sooner and hold the A.`);
  }
  /** s30, a pass with no count (see measured): why, in both languages. A slow phone's frames are named as such. */
  function noCountWhy(p) {
    return p.sparse && !p.wavering
      ? ["este dispositivo leyó muy pocas veces por segundo para contar las aperturas a MA", "this device read too few times a second to count the openings to MA"]
      : ["no se pudo leer ninguna apertura a MA", "no opening to MA could be read"];
  }
  /** s29 on frames too far apart (sparse): the device, and that nothing was counted. */
  function slowNotes(p) {
    return p.sparse
      ? [L("Este dispositivo leyó el sonido muy pocas veces por segundo para seguir tus notas: no se contó ninguna. Cierra otras apps y prueba otra vez.", "This device read the sound too few times a second to follow your notes: none was counted. Close other apps and try again.")]
      : [];
  }
  function notesFor(p) {
    if (!p) return [];
    return (p.variant === "ma" ? openNotes(p) : slowNotes(p)).concat(levelNotes(p));
  }

  /** The measured list and notes in the panel; hidden while there is no pass to show. */
  function showResults(mode, p) {
    const box = mode.$("[data-cs-facts]");
    const note = mode.$("[data-cs-note]");
    if (box) box.hidden = !p;
    if (p && box) {
      const v = factValues(p);
      ["notes", "cents", "third"].forEach((k) => {
        const el = box.querySelector(`[data-cs-v="${k}"]`);
        if (el && el.textContent !== v[k]) el.textContent = v[k];
      });
    }
    const lines = notesFor(p);
    if (note) {
      note.hidden = !lines.length;
      const t = lines.join(" ");
      if (note.textContent !== t) note.textContent = t;
    }
  }
  /** The bleed note during step 2: the guide is in the microphone, so the live line may be the guide's. */
  function bleedLine(mode) {
    const st = mode.state;
    const note = mode.$("[data-cs-note]");
    if (!note || st.stage !== 1) return;
    const heard = K.bleedHeard(st);
    note.hidden = !heard;
    const t = heard ? hearNote() : "";
    if (note.textContent !== t) note.textContent = t;
  }
  function againLabel(st) {
    const up = st.lastPass && st.lastPass.complete && st.rootIdx < CFG.roots.length - 1;
    const next = X.rootFor(st.rootIdx + (up ? 1 : 0), st.shift);
    const n = nameOf(st, next);
    return up ? L(`▶ Otra pasada, un tono más arriba (${n})`, `▶ Another pass, a tone higher (${n})`) : L(`▶ Otra pasada en ${n}`, `▶ Another pass on ${n}`);
  }
  function showAgain(mode) {
    const st = mode.state;
    const b = mode.$("[data-cs-again]");
    if (!b) return;
    b.hidden = !(st.live && !st.stopped && st.stage === 3);
    if (!b.hidden) {
      const t = againLabel(st);
      if (b.textContent !== t) b.textContent = t;
    }
  }
  /** The picture's header, every frame: it names the chip the step row has just moved to. */
  function paintHead(st) {
    if (!st.viz) return;
    const [head, right] = headFor(st);
    st.viz.head = head;
    st.viz.headAlt = [];
    st.viz.right = right;
    st.viz.rightAlt = [];
    st.viz.headColor = st.stage === 3 && st.lastPass ? global.VTViz?.C?.done || null : null;
  }
  /** Words and picture (in the language the page is in now): the panel's text a few times a second. */
  function paint(mode, now, force) {
    const st = mode.state;
    paintHead(st);
    // A new step paints at once (the kit just emptied its cue); otherwise a few times a second
    if (!force && st.paintStage === st.stage && now - (st.paintAt || 0) < 120) return;
    st.paintAt = now;
    st.paintStage = st.stage;
    K.setCue(mode, cueFor(st));
    bleedLine(mode);
    showAgain(mode);
  }

  /* —— The octave moved (auto range or ±): same step, new notes —— */

  function checkShift(mode) {
    const st = mode.state;
    if (!st.kit || !st.live) return;
    const sh = st.kit.octaveShift();
    if (sh === st.shift) return;
    st.shift = sh;
    st.queueAt = null;
    const pv = MK.pzHighway();
    if (pv && pv.setDisplay) pv.setDisplay(displayOf(st));
    if (st.stage < 2) st.lesson.go(st.stage);
    else if (st.stage === 2 && st.solo && !st.solo.landed.length) st.lesson.go(2);
    else if (st.stage === 2 && st.solo) st.solo.seq = seqOf(st);
    chips(st, st.viz ? st.viz.i : 0, 0);
  }

  /* —— After Stop —— */

  function reviewRows(st) {
    const p = bestPassOf(st);
    if (!p) return [L("Sin pasada tuya medida: el paso 3 es el que cuenta.", "No pass of yours was measured: step 3 is the one that counts.")];
    const v = factValues(p);
    const rows = [L(`Notas afinadas, tú solo: ${v.notes}`, `Notes in tune, on your own: ${v.notes}`)];
    if (p.medAbsCents != null) rows.push(L(`A ${p.medAbsCents}¢ del centro, en mediana (aprox.)`, `${p.medAbsCents}¢ from the centre, median (approx.)`));
    if (p.variant === "ma") rows.push(L(`Abiertas a MA sin salto: ${v.third}`, `Opened to MA with no jump: ${v.third}`));
    return rows.concat(notesFor(p));
  }
  /** The pass the facts, the summary and Stop's patch all describe: the best measured one, else the best heard. */
  function bestPassOf(st) {
    return X.bestPass((st.passes || []).filter(X.measured)) || X.bestPass(st.passes);
  }
  function summaryOf(st) {
    const p = bestPassOf(st);
    if (!p) return L("Sin pasada tuya medida: el paso 3 es el que se mide", "No pass of yours was measured: step 3 is the part that is measured");
    if (p.variant !== "ma" && p.sparse) return L("Tú solo: este dispositivo leyó muy pocas veces por segundo para contar tus notas (aprox.)", "On your own: this device read too few times a second to count your notes (approx.)");
    if (p.variant === "ma" && !X.measured(p)) {
      const [es, en] = noCountWhy(p);
      return L(`Tú solo: ${p.landed} de ${p.total} notas afinadas; ${es} (aprox.)`, `On your own: ${p.landed} of ${p.total} notes in tune; ${en} (approx.)`);
    }
    if (p.variant === "ma") return L(`Tú solo: ${p.smoothOpens} de ${p.total} notas abiertas a MA sin salto (aprox.)`, `On your own: ${p.smoothOpens} of ${p.total} notes opened to MA with no jump (approx.)`);
    const loud = p.level && p.level.louder ? L(" · la parte alta salió más fuerte (aprox.)", " · the top got louder (approx.)") : "";
    return L(`Tú solo: ${p.landed} de ${p.total} notas afinadas${loud}`, `On your own: ${p.landed} of ${p.total} notes in tune${loud}`);
  }
  function review(mode) {
    const st = mode.state;
    const pv = MK.pzHighway();
    if (pv && pv.setNoteQueue) pv.setNoteQueue(null);
    if (!st.viz) return;
    const p = bestPassOf(st);
    st.viz.head = p ? summaryOf(st) : L("Sin pasada tuya medida", "No pass of yours measured");
    st.viz.headAlt = [];
    st.viz.right = "";
    st.viz.rightAlt = [];
    st.viz.dir = null;
    st.viz.frac = null;
    st.viz.headColor = null;
    st.viz.reviewRows = reviewRows(st);
    // The chips in the language the page is in at Stop (a switch mid-take renamed Do3 to C3)
    const seq = seqOf(st);
    st.viz.steps = st.viz.steps.map((s, k) => Object.assign({}, s, seq[k] != null ? { label: `${X.degreeOf(st.pattern, k)} ${nameOf(st, seq[k])}` } : {}));
    st.viz.review = true;
  }

  /* —— Before Start —— */

  function idle(mode) {
    const kit = MK.pzKit();
    if (!kit) return;
    const st = mode.state;
    const seq = X.sequence(X.rootFor(0, kit.octaveShift()), st.pattern);
    const title = st.variant === "ma" ? L("De M a MA, en 4 pasos", "M to MA, in 4 steps") : L("Escala en M, en 4 pasos", "Scale on M, in 4 steps");
    const line = L("Escucha, canta con la guía y luego tú solo: solo el paso 3 se mide.", "Listen, sing with the guide, then on your own: only step 3 is measured.");
    const stones = seq.map((m, k) => ({ midi: m, label: `${X.degreeOf(st.pattern, k)} ${kit.noteName(m)}`, short: X.degreeOf(st.pattern, k) }));
    MK.pzIdle(mode, kit.idleCard(title, [line], kit.idleStones(stones)), {
      range: { min: Math.min(...seq) - 1, max: Math.max(...seq) + 7, pad: 0, minSpan: 12 },
      lanes: [...new Set(seq)].map((midi) => ({ midi })),
      primaryLane: false,
      chordLanes: false,
      chordBadge: false
    });
  }

  function panelHtml(st) {
    const third =
      st.variant === "ma" ? L("Aperturas a MA sin salto", "Openings to MA with no jump") : L("Nota alta frente a la primera, volumen (aprox.)", "Top note against the first, level (approx.)");
    return `
      <div class="viz-row viz-head"><div class="mode-title">${st.variant === "ma" ? L("Escalas de M a MA", "M to MA scales") : L("Escalas con M", "M scales")}</div></div>
      ${K.stagesHtml()}
      <ul class="cls-facts" data-cs-facts hidden>
        <li><span>${L("Notas afinadas, tú solo", "Notes in tune, on your own")}</span><strong data-cs-v="notes">—</strong></li>
        <li><span>${L("Distancia al centro, mediana (aprox.)", "Off the centre, median (approx.)")}</span><strong data-cs-v="cents">—</strong></li>
        <li><span>${third}</span><strong data-cs-v="third">—</strong></li>
      </ul>
      <p class="cls-note" data-cs-note aria-live="polite" hidden></p>
      ${K.selfAssessHtml()}`;
  }
  /** "Another pass" sits in the kit's button row; at step 4 it starts step 3 again, a tone higher after a full pass. */
  function addAgain(mode) {
    const st = mode.state;
    const row = mode.$(".cls-row");
    if (!row) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-sm cls-btn";
    b.dataset.csAgain = "";
    b.hidden = true;
    b.textContent = againLabel(st);
    row.appendChild(b);
    b.addEventListener("click", () => {
      if (!st.live || st.stopped || st.stage !== 3) return;
      if (st.lastPass && st.lastPass.complete) st.rootIdx = Math.min(CFG.roots.length - 1, st.rootIdx + 1);
      K.unlockInTap();
      st.lesson.go(2);
      paint(mode, performance.now(), true);
    });
  }

  R.register("classScale", {
    render() {
      const st = this.state;
      st.variant = variantOf(this.profile && this.profile.variant);
      st.pattern = X.patternOf(this.profile && this.profile.pattern);
      st.rootIdx = 0;
      st.shift = 0;
      st.passes = [];
      st.lastPass = null;
      // The kit's advice line is written at a tap; its pairs are recorded by
      // K.selfAssessHtml() inside panelHtml (render), so a switch relabels it
      this.hud.innerHTML = panelHtml(st);
      K.bindSelfAssess(this);
      st.lesson = K.lesson(this, [demo, together, solo]);
      addAgain(this);
      idle(this);
    },
    onStart() {
      // The highway only: the demo waits for the first microphone frame (the
      // permission prompt may still be open, and the app's Start sound)
      setupViz(this);
    },
    onFrame(frame) {
      const st = this.state;
      if (st.stopped || !st.lesson) return;
      const now = performance.now();
      st.lesson.start();
      checkShift(this);
      trace(st, frame, now);
      st.lesson.frame(frame, now);
      paint(this, now, false);
    },
    onStop() {
      const st = this.state;
      if (st.stage === 2) finishPass(this);
      st.stopped = true;
      st.reqId = (st.reqId || 0) + 1;
      const patches = X.stopPatches(st.variant, st.passes, K.selfRatePatch(st));
      review(this);
      showResults(this, bestPassOf(st));
      // The best pass, as the facts above and the rating card say it (not the last one)
      K.setCue(this, summaryOf(st));
      showAgain(this);
      // The kit's selfRatePatch above locked the effort chips: the answer
      // was just written to the rating form, the advice stays
      return { patches, summary: summaryOf(st) };
    },
    onUnmount() {
      const st = this.state;
      // Left mid-demo without a Stop (another exercise opened): the demo goes quiet with the panel
      hush(st);
      st.stopped = true;
    }
  });
})(typeof window !== "undefined" ? window : globalThis);
