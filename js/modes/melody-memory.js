/**
 * Melody memory (s31): listen to a short phrase three times, sing it back on A, with levels that grow one change at a time.
 *
 * A class-2 lesson mode (js/modes/class-kit.js). Each phrase walks the kit's
 * steps: 1 the piano plays it three times (listen, don't sing), 2 a demo voice
 * sings it once on "a" with the learner, 3 the learner sings it back alone,
 * with only the starting note (none at level 6), and only this step is
 * scored; every four phrases, 4 the effort self-rating. Then the next phrase.
 *
 * What is measured: the notes of the sung phrase (from the raw pitch), and
 * whether the steps between them match the phrase's steps within ±50 cents,
 * by interval, so the tune sung in another key still counts (the key offset
 * is reported apart, as information). That is "phrases sung back", never a
 * measure of musical memory or a span: there is no validated norm for one.
 *
 * Levels (a transformed up-down staircase: two right in a row → up, one miss
 * → down, about 71 % right): 1 three notes by step · 2 four or five with
 * skips up to a third · 3 five or six with leaps up to a fifth, faster ·
 * 4 the same with a 4 s wait before singing · 5 a figure in a far key during
 * the wait (intervening tones disturb pitch memory far more than silence) ·
 * 6 no starting note. From 3 to 4 two things change, not one: the wait
 * comes, and the contour and the guide's lanes stop showing while listening
 * (guidance that fades as the learner moves up; the cue says so).
 *
 * The phrases are seeded by level and item, and by a salt drawn per take, so
 * a test can replay a take while a learner does not meet the same phrases in
 * the same order every day (that would train recognition of known items).
 *
 * A turn the capture could not hear whole is not judged: a take too short
 * ("unheard"); one whose frames came too far apart to tell its notes apart,
 * or that came out a note short where frames far apart may have lost a note
 * (a busy phone or a stall: "unheard", `slow`; the lost note may have been
 * right or wrong, so neither a pass nor a miss stands); or a miss after the
 * learner came in under the starting note (frames while the reference sounds
 * are dropped as possible echo, so a phrase begun with it reaches the capture
 * without its start: "early"). Every count runs on the frames' wall time
 * (S.stepSec, S.frameSec), and no verdict rests on one frame.
 *
 * The pure decisions sit above the browser guard as VTClassLogic.melodyMemory
 * so tests/node can run them without a page.
 */
(function (global) {
  "use strict";

  /* ——————————————————————— Pure decisions ——————————————————————— */

  const S = global.VTClassScoring;
  const MAJOR = [0, 2, 4, 5, 7, 9, 11];
  /** Scale degrees a phrase may use: A2 (−2) to C4 (7) around the C3 tonic. */
  const DEG_LO = -2;
  const DEG_HI = 7;
  /** C3; the learner's octave moves it by whole octaves. */
  const TONIC = 48;
  /** The distractor's key: a tritone from C, the farthest key on the circle of fifths. */
  const FAR_KEY = 6;
  const REPS = 3;
  const GAP = 0.8;
  /** Seconds before the guide voice sings (two soft count-in ticks). */
  const LEAD = 1.0;
  /** A breath between the guide ending and the learner's turn. */
  const PREP = 0.6;
  const TOL = 50;
  const MAX_LEVEL = 6;
  /** Phrases between two "How was it?" steps. */
  const BLOCK = 4;
  const RESULT_MS = 4000;
  /** Silence that ends a sung phrase, once enough of it was heard. */
  const END_SILENCE = 1.5;
  /**
   * Under the starting note, a pitch this far from it (semitones, octaves
   * folded) is the learner singing on, not the note's echo in the microphone
   * (a semitone step is 1; vibrato and the detector stay within about 0.3).
   */
  const EARLY_OFF = 0.6;
  /** Seconds sung before the turn opened that make a missed take "early" (not judged). */
  const EARLY_SEC = 0.25;
  /**
   * Frames sung early that it takes before those seconds count, for the
   * outcome and for the warning. A frame stands for up to S.FRAME_MAX_SEC
   * (0.25 s, as much as EARLY_SEC): at 4 frames a second, or on the frame
   * after a 300 ms stall, one analysis window (a detector glitch, a partial of
   * the piano) would make a miss "early" on its own (review RV58).
   */
  const EARLY_FRAMES = 2;
  /** Seconds sung in step 1, while nothing plays, that bring "Just listen for now". */
  const LISTEN_SUNG = 0.6;
  /**
   * The shortest note, as a share of the phrase's own (`dur`), that a take
   * must be able to resolve before one a note short is judged: about a
   * learner a fifth faster than the demo who leaves a fifth of each note
   * unvoiced (0.8 × 0.8; a consonant, a breath). 0.65 rather than 2/3 keeps
   * the rule off whole frame rates (at 5 a second a frame is a third of a
   * level-1 note's 0.6 s exactly).
   */
  const NOTE_MIN = 0.65;
  /** S.segmentNotes drops a note shorter than this (the kit's SEG.minSec, which it does not export). */
  const SEG_MIN_SEC = 0.12;
  /**
   * Semitones a frame may sit from the centre of the note it falls in and
   * still be that note's: under half the smallest step a phrase takes (a
   * semitone, which vibrato sampled 0.2 s apart blurs to 0.4–0.6), with room
   * for the frames' own wobble. A frame further off (a note's only frame, a
   * note merged into its neighbour) is a stray: a sign a note was lost there.
   */
  const STRAY_SEMIS = 0.35;
  /**
   * The median gap between frames (s) over which the take is segmented
   * frame by frame (sparseNotes): under about 13 frames a second. The kit
   * smooths over 0.12 s on each side, which then holds one or two frames,
   * and the median of two is their mean: a note invented between two real
   * ones. With frames 0.1–0.15 s apart and gaps ±10–20 % uneven, a phrase
   * sung right was a miss in 12–29 % of takes at 7–9 frames a second and
   * a wrong one passed in up to 1.3 %. 0.075 rather than 0.06: at 14–16 a
   * second the smoothing still holds three frames and takes out a lone
   * octave slip.
   */
  const SPARSE_GAP = 0.075;
  /** The longest break with no pitch (s) a note runs through on sparse frames: two frames lost at 6.7 a second and up. */
  const BRIDGE_SEC = 0.45;

  const LEVELS = Object.freeze([
    null,
    Object.freeze({ n: [3, 3], step: 1, need: 1, dur: 0.6, wait: 0, distractor: false, startNote: true, guide: true }),
    Object.freeze({ n: [4, 5], step: 2, need: 2, dur: 0.6, wait: 0, distractor: false, startNote: true, guide: true }),
    Object.freeze({ n: [5, 6], step: 4, need: 3, dur: 0.45, wait: 0, distractor: false, startNote: true, guide: true }),
    Object.freeze({ n: [5, 6], step: 4, need: 3, dur: 0.45, wait: 4, distractor: false, startNote: true, guide: false }),
    Object.freeze({ n: [5, 6], step: 4, need: 3, dur: 0.45, wait: 4, distractor: true, startNote: true, guide: false }),
    Object.freeze({ n: [5, 6], step: 4, need: 3, dur: 0.45, wait: 0, distractor: false, startNote: false, guide: false })
  ]);
  /** Used only if the seeded walk cannot build a phrase (it always can; this keeps the lesson going). */
  const FALLBACK = [null, [0, 1, 2], [0, 2, 1, 3], [0, 4, 3, 1, 2], [0, 4, 3, 1, 2], [0, 4, 3, 1, 2], [0, 4, 3, 1, 2]];
  /** Three-note figures (scale degrees) the distractor may play. */
  const FIGURES = [
    [0, 2, 4],
    [4, 2, 0],
    [0, 4, 2],
    [2, 4, 0],
    [4, 0, 2]
  ];

  function finite(x) {
    return typeof x === "number" && Number.isFinite(x);
  }
  /** A whole level 1–6 (anything else: 1). */
  function levelOf(level) {
    const v = Math.round(Number(level));
    return Number.isFinite(v) ? Math.min(MAX_LEVEL, Math.max(1, v)) : 1;
  }
  /** Semitones above the tonic of a major-scale degree (0 = tonic, 7 = its octave, −1 = the leading note below). */
  function degSemis(d) {
    const k = ((d % 7) + 7) % 7;
    return 12 * Math.floor(d / 7) + MAJOR[k];
  }
  /** A small seeded generator (mulberry32): the same seed, the same phrase. */
  function prng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function pick(rnd, list) {
    return list[Math.floor(rnd() * list.length)];
  }

  /**
   * Whether the walk may move `m` degrees from the last note: never a repeat
   * (two equal notes sung on one vowel merge into one), inside the range,
   * never a tritone, a leap of a fourth or more turns back next, and the
   * phrase stays within an octave.
   */
  function moveOk(degs, m) {
    const last = degs[degs.length - 1];
    const prev = degs.length > 1 ? last - degs[degs.length - 2] : 0;
    const d = last + m;
    if (m === 0 || d < DEG_LO || d > DEG_HI) return false;
    if (Math.abs(degSemis(d) - degSemis(last)) === 6) return false;
    if (Math.abs(prev) >= 3 && Math.sign(m) === Math.sign(prev)) return false;
    const all = degs.concat(d);
    return Math.max(...all) - Math.min(...all) <= 7;
  }
  function nextMoves(spec, degs) {
    const out = [];
    for (let m = -spec.step; m <= spec.step; m++) if (moveOk(degs, m)) out.push(m);
    return out;
  }
  /** One seeded walk; null when it got stuck or never used the level's widest move. */
  function tryPhrase(spec, rnd) {
    const n = spec.n[0] + Math.floor(rnd() * (spec.n[1] - spec.n[0] + 1));
    const degs = [pick(rnd, spec.step >= 3 ? [0, 2, 4, 7] : [0, 2, 4])];
    while (degs.length < n) {
      const moves = nextMoves(spec, degs);
      if (!moves.length) return null;
      degs.push(degs[degs.length - 1] + pick(rnd, moves));
    }
    let widest = 0;
    for (let i = 1; i < degs.length; i++) widest = Math.max(widest, Math.abs(degs[i] - degs[i - 1]));
    return widest >= spec.need ? degs : null;
  }

  /**
   * The phrase for a level and a seed: { level, seed, degrees, semis (above
   * the tonic), dur (s per note), wait (s before singing), distractor (semis
   * above the tonic, or null), startNote, guide }. Deterministic.
   */
  function phrase(level, seed) {
    const lv = levelOf(level);
    const spec = LEVELS[lv];
    const rnd = prng(seed);
    let degs = null;
    for (let k = 0; k < 64 && !degs; k++) degs = tryPhrase(spec, rnd);
    degs = degs || FALLBACK[lv];
    const semis = degs.map(degSemis);
    const distractor = spec.distractor ? Object.freeze(pick(rnd, FIGURES).map((d) => FAR_KEY + degSemis(d))) : null;
    return Object.freeze({
      level: lv,
      seed: seed >>> 0,
      degrees: Object.freeze(degs.slice()),
      semis: Object.freeze(semis),
      dur: spec.dur,
      wait: spec.wait,
      distractor,
      startNote: spec.startNote,
      guide: spec.guide
    });
  }

  /**
   * The seed of the `item`-th phrase at a level in a take salted `salt`
   * (reproducible from the three; another salt, another sequence of phrases).
   */
  function seedFor(level, item, salt) {
    const base = (levelOf(level) * 7919) ^ (Math.max(0, Math.floor(Number(item) || 0)) * 104729 + 0x9e37);
    return (base ^ (salt >>> 0)) >>> 0;
  }
  /** The same tune, maybe in another key: the same steps between the notes. */
  function sameTune(a, b) {
    if (!a || !b || a.semis.length !== b.semis.length) return false;
    return a.semis.every((s, i) => i === 0 || s - a.semis[i - 1] === b.semis[i] - b.semis[i - 1]);
  }
  /** The next phrase of a take salted `salt`, never the tune just sung. */
  function nextPhrase(level, item, prev, salt) {
    let ph = phrase(level, seedFor(level, item, salt));
    for (let k = 1; k < 8 && sameTune(ph, prev); k++) ph = phrase(level, seedFor(level, item + 1000 * k, salt));
    return ph;
  }

  /** Step 1: the phrase three times on the piano, 0.8 s apart. */
  function listenEvents(ph, tonic) {
    const len = ph.semis.length * ph.dur;
    const events = [];
    for (let r = 0; r < REPS; r++) {
      ph.semis.forEach((s, k) => events.push({ at: r * (len + GAP) + k * ph.dur, dur: ph.dur, midi: tonic + s, kind: "piano" }));
    }
    return { events, repLen: len + GAP, total: REPS * len + (REPS - 1) * GAP };
  }
  /** Step 2: two soft ticks on the first note, then the demo voice sings the phrase once on "a". */
  function togetherEvents(ph, tonic) {
    const first = tonic + ph.semis[0];
    const ticks = [0, 0.5].map((at) => ({ at, dur: 0.12, midi: first, kind: "piano", vel: 0.22 }));
    const voice = ph.semis.map((s, k) => ({ at: LEAD + k * ph.dur, dur: ph.dur * 0.96, midi: tonic + s, kind: "voice", vowel: "a" }));
    return { events: ticks.concat(voice), total: LEAD + ph.semis.length * ph.dur };
  }
  /**
   * Step 3: a breath, the wait (levels 4–5) with the distractor figure in it
   * (level 5), then the starting note (levels 1–5). Times in s from the plan's
   * start; the learner's turn opens at `singAt`.
   */
  function soloEvents(ph, tonic) {
    const events = (ph.distractor || []).map((s, k) => ({ at: PREP + 1 + k * 0.3, dur: 0.3, midi: tonic + s, kind: "piano", vel: 0.34 }));
    const waitTo = PREP + ph.wait;
    const cueDur = Math.max(0.8, ph.dur);
    if (ph.startNote) events.push({ at: waitTo, dur: cueDur, midi: tonic + ph.semis[0], kind: "piano" });
    return { events, waitFrom: PREP, waitTo, singAt: waitTo + (ph.startNote ? cueDur : 0), startNote: ph.startNote };
  }
  /** Where step 3 stands `t` s after its plan started: "prep", "wait", "cue" or "ready" (the reference tail included). */
  function soloPhase(t, ev) {
    if (!(t >= ev.waitFrom)) return "prep";
    if (t < ev.waitTo) return "wait";
    return t < ev.singAt + 0.3 ? (ev.startNote ? "cue" : "prep") : "ready";
  }
  /** Which repetition and note of a demo sound `elapsed` s after its start ({ rep, note }, note −1 between them). */
  function noteAt(elapsed, ph, kind) {
    const n = ph.semis.length;
    const listen = kind === "listen";
    const e = elapsed - (listen ? 0 : LEAD);
    if (!(e >= 0)) return { rep: 0, note: -1 };
    const repLen = n * ph.dur + GAP;
    const rep = listen ? Math.floor(e / repLen) : 0;
    const k = Math.floor((e - rep * repLen) / ph.dur);
    return { rep: Math.min(rep, REPS - 1), note: k < n && rep < REPS ? k : -1 };
  }
  /**
   * A demo step after a frame, from the plan's state (VTClassKit.planState):
   * `cut` stays true once the demo was cut short (the plan reads "done" after
   * its planned end all the same), and the step moves on only after a demo
   * heard to its end; a cut one waits for "Listen again".
   */
  function demoStep(cutSeen, ps) {
    const cut = !!cutSeen || ps === "cut";
    return { cut, next: ps === "done" && !cut };
  }

  /** A capture for the learner's turn, opened at `t0` s: it ends after n·dur·2 + 3 s at most. */
  function captureNew(ph, t0) {
    const n = ph.semis.length;
    return { n, need: n * 0.25, timeout: n * ph.dur * 2 + 3, t0, prev: null, last: null, sound: 0, samples: [] };
  }
  /**
   * One frame { t (s), midi | null } into the capture, unless the reference
   * is sounding (it bleeds into the microphone): those frames are not the
   * learner's. Returns whether the frame was kept. A voiced frame adds the
   * wall time since the last kept one (S.stepSec, up to S.FRAME_MAX_SEC): at
   * 5 frames a second a frame stands for 0.2 s, and a cap of 0.1 s counted
   * a phrase sung whole as too short to judge (review RV58).
   */
  function captureFeed(cap, s, refOn) {
    if (refOn || !s || !finite(s.t)) return false;
    const voiced = finite(s.midi);
    const dt = S.stepSec(cap.prev, s.t);
    cap.prev = s.t;
    cap.samples.push({ t: s.t, midi: voiced ? s.midi : null });
    if (voiced) {
      cap.sound += dt;
      cap.last = s.t;
    }
    return true;
  }
  /**
   * "listen" while the learner may still be singing; "score" once there is
   * enough sound (a quarter second a note) and 1.5 s of silence after it, or
   * at the time-out; "unheard" at the time-out with too little sound.
   */
  function captureVerdict(cap, now) {
    const enough = cap.sound >= cap.need;
    if (enough && cap.last != null && now - cap.last >= END_SILENCE) return "score";
    if (now - cap.t0 >= cap.timeout) return enough ? "score" : "unheard";
    return "listen";
  }

  /** Semitones between two pitches with whole octaves folded away (0–6). */
  function foldDist(a, b) {
    const d = Math.abs(a - b) % 12;
    return Math.min(d, 12 - d);
  }
  /**
   * Whether a frame before the turn opened is the learner already singing the
   * phrase, which the capture will then miss: while the starting note sounds
   * ("cue"), a pitch away from it (its echo is at its own pitch or an octave
   * off); in the breath before a turn with no starting note ("prep", level
   * 6), any pitch once nothing sounds. The wait (levels 4–5) is not this.
   */
  function earlyFrame(phase, ev, midi, cueMidi, refOn) {
    if (!finite(midi)) return false;
    if (phase === "cue") return finite(cueMidi) && foldDist(midi, cueMidi) > EARLY_OFF;
    return phase === "prep" && !!ev && !ev.startNote && !refOn;
  }
  /** An early frame (earlyFrame) into step 3's counts: `dt` s (S.frameSec) more, and one frame more. */
  function earlyAdd(s3, dt) {
    s3.early = (s3.early || 0) + (finite(dt) && dt > 0 ? dt : 0);
    s3.earlyN = (s3.earlyN || 0) + 1;
    return s3;
  }
  /** The seconds sung early that count: none until EARLY_FRAMES frames were early. */
  function earlyCounted(s3) {
    return s3 && s3.earlyN >= EARLY_FRAMES && finite(s3.early) ? s3.early : 0;
  }
  /** Whether to say "Wait for the starting note to end": half of EARLY_SEC counted. */
  function earlyWarn(s3) {
    return earlyCounted(s3) >= EARLY_SEC / 2;
  }
  /**
   * Step 1's count of singing (the cue asks for none): `sec` plus the wall
   * time of this frame (S.frameSec) when it has a pitch and nothing plays;
   * the piano heard in the microphone is not the learner.
   */
  function listenSung(sec, frame, refOn) {
    const s = finite(sec) ? sec : 0;
    return frame && frame.sounding && frame.rawFreq && !refOn ? s + S.frameSec(frame) : s;
  }
  /** A pass or a miss: the outcomes that are judged, move the level and count. */
  function isScored(outcome) {
    return outcome === "pass" || outcome === "miss";
  }
  /**
   * The outcome of a turn, given the seconds sung before it opened: a miss or
   * a take too short after the learner came in early is "early" (part of it
   * was never heard, so it is not judged); a pass stands.
   */
  function outcomeOf(outcome, earlySec) {
    if ((outcome === "miss" || outcome === "unheard") && earlySec >= EARLY_SEC) return "early";
    return outcome;
  }
  /** The result of a turn that was not judged: too little sound, or (`slow`) frames too far apart to tell its notes apart. */
  function notJudged(target, slow) {
    const r = { outcome: "unheard", correct: 0, total: Math.max(0, (target || []).length - 1), pairs: [], sung: [], notes: [] };
    if (slow) r.slow = true;
    return r;
  }

  /** The median gap between frames `s` (s), or null under two frames. */
  function medianGap(s) {
    const gaps = [];
    for (let i = 1; i < s.length; i++) gaps.push(s[i].t - s[i - 1].t);
    return S.median(gaps);
  }
  /**
   * Whether frame i of `s` has no pitch inside a break the note runs
   * through: one frame between two with a pitch (a detector dropout, a
   * consonant), or frames up to BRIDGE_SEC across between two on one pitch
   * (within the kit's 0.6 semitone jump). A phrase never repeats a note, so
   * two frames on one pitch either side of a break are one note.
   */
  function bridged(s, i) {
    if (finite(s[i].midi)) return false;
    let a = i - 1;
    let b = i + 1;
    while (a >= 0 && !finite(s[a].midi)) a--;
    while (b < s.length && !finite(s[b].midi)) b++;
    if (a < 0 || b >= s.length) return false;
    return b - a === 2 || (s[b].t - s[a].t <= BRIDGE_SEC && Math.abs(s[b].midi - s[a].midi) <= 0.6);
  }
  /**
   * Frame i of `s`, moved by whole octaves next to its neighbours with a
   * pitch, when it is 9 semitones or more from each (no step of a phrase
   * is wider than a fifth) and lands within 0.6 of one: a detector's octave
   * slip on one frame, which the kit's smoothing takes out of dense frames.
   */
  function slipFold(s, i) {
    const f = s[i];
    const nb = [s[i - 1], s[i + 1]].filter((x) => x && finite(x.midi)).map((x) => x.midi);
    if (!finite(f.midi) || !nb.length || nb.some((m) => Math.abs(m - f.midi) < 9)) return f;
    const d = 12 * Math.round((f.midi - nb.reduce((a, b) => a + b, 0) / nb.length) / 12);
    return d && nb.some((m) => Math.abs(f.midi - d - m) <= 0.6) ? Object.assign({}, f, { midi: f.midi - d }) : f;
  }
  /**
   * The notes of a take whose frames are sparse (SPARSE_GAP): segmented
   * frame by frame (no smoothing), across breaks with no pitch (bridged),
   * octave slips folded (slipFold), and only notes heard on two frames or
   * more, so one frame decides nothing. Under 6.7 frames a second the gap
   * across one unvoiced frame passes the kit's gapSec (0.15 s), and it
   * ended a note sung whole; a note of one frame (a scoop, a slip) made a
   * phrase that forgot its first note pass at 5 a second. At an even 7
   * frames a second, 3 % of them an octave off lost a note in 15 of 96
   * takes sung right (1 with the fold); with 10 % of them unvoiced, 16 of
   * 96 (14 with the bridge: the rest lost every frame of a note). Two frames
   * are the shortest note here, not the kit's 0.12 s (minSec 0): a note
   * that ends in a silence is timed from its first frame to its last, a
   * frame short of how long it sounded, so at 10 a second a detached note
   * read on two frames (0.1 s) was dropped where at 7 a second the same two
   * (0.14 s) counted; a learner a fifth faster than the demo, detached,
   * was then not judged in 31 of 144 takes at 10 a second (none now).
   */
  function sparseNotes(s) {
    const fed = s.filter((f, i) => !bridged(s, i));
    return S.segmentNotes(fed.map((f, i) => slipFold(fed, i)), { k: 1, minSec: 0 }).filter((n) => n.n >= 2);
  }
  /** The sung take against the phrase: notes, octave slips repaired, aligned by interval. */
  function judge(target, samples) {
    const s = samples || [];
    const g = medianGap(s);
    const notes = S.repairOctaves(g != null && g > SPARSE_GAP ? sparseNotes(s) : S.segmentNotes(s));
    const sung = notes.map((n) => n.midi);
    const al = S.alignMelody(target, sung, { tolCents: TOL });
    return Object.assign({}, al, { notes, sung, outcome: al.pass ? "pass" : "miss" });
  }
  /**
   * Whether the capture's frames came close enough together to tell notes of
   * `dur` s apart. The segmenter starts a note on its second sample
   * (S.segmentNotes, holdSec), so it needs frames at most dur / 2 apart (the
   * median gap: one stall is not the rate). Further apart, a phrase sung
   * right reads as a miss and the level drops: at 4 frames a second 3 of 4
   * level-3 phrases did, at 3 a second every one.
   */
  function resolvable(cap, dur) {
    const g = medianGap((cap && cap.samples) || []);
    return g == null || g <= dur / 2;
  }
  /** Whether one of frames p to q has a pitch off every note the take kept at its time (STRAY_SEMIS, octaves folded). */
  function strayIn(s, p, q, notes) {
    for (let i = p; i <= q; i++) {
      const f = s[i];
      if (finite(f.midi) && !notes.some((n) => f.t >= n.t0 && f.t <= n.t1 && foldDist(f.midi, n.midi) <= STRAY_SEMIS)) return true;
    }
    return false;
  }
  /** The time of the first frame with a pitch less `m` s, and of the last plus `m` (null: no frame had one). */
  function sungSpan(s, m) {
    const sung = s.filter((f) => finite(f.midi));
    return sung.length ? { a: sung[0].t - m, b: sung[sung.length - 1].t + m } : null;
  }
  /**
   * Whether the gap before frame p is longer than a note of `v` s and meets
   * the singing's `span` (sungSpan, widened by one such note). Counted
   * anywhere, a stall in the silence before the learner began, or in the
   * 1.5 s after the last note, left a wrong take a note short not judged:
   * with 5–15 % of frames held up 0.15–0.7 s, up to 7 % more of the wrong
   * takes (2 % at 60 frames a second). Not widened, a stall just after a
   * breath that held a whole last note lost it unseen: a phrase sung right
   * read as a miss in up to 11 of 720 takes (30 a second, stalls 0.3–0.7 s).
   */
  function stallIn(s, p, v, span) {
    return !!span && s[p].t - s[p - 1].t > v && s[p - 1].t <= span.b && s[p].t >= span.a;
  }
  /**
   * Whether a note the learner sang may have been lost between the capture's
   * frames, for a note as short as NOTE_MIN of the phrase's `dur`, given the
   * `notes` the take kept (none: every frame with a pitch is a stray). The
   * segmenter keeps a note that ends in silence only when its frames span
   * SEG_MIN_SEC (one that runs into the next note, 0.08 s; one frame spans
   * nothing), so a note may be lost where it fits between frame p − 1 and
   * frame q + 1 with the frames inside it, p to q, less than SEG_MIN_SEC
   * apart: frames a third of a note apart (one frame in it), a few frames
   * after a stall. On sparse frames a note needs two (sparseNotes), and
   * frames under SEG_MIN_SEC apart still bound where one may hide: two
   * frames kept as a note are on it, not strays. It was, if the learner was
   * heard there off the notes kept (a stray frame), or if no frame fell in
   * it at all (a stall longer than the note, within the singing: stallIn).
   * A learner who left a note out leaves no stray, and is judged.
   */
  function holeIn(cap, dur, notes) {
    const s = (cap && cap.samples) || [];
    const v = NOTE_MIN * dur;
    const kept = notes || [];
    const span = sungSpan(s, v);
    let q = 0;
    for (let p = 1; p < s.length; p++) {
      if (stallIn(s, p, v, span)) return true;
      q = Math.max(q, p);
      while (q + 1 < s.length && s[q + 1].t - s[p].t < SEG_MIN_SEC) q++;
      if (q + 1 < s.length && s[q + 1].t - s[p - 1].t > v && strayIn(s, p, q, kept)) return true;
    }
    return false;
  }
  /**
   * Seconds of a stall before frame p (frames more than S.FRAME_MAX_SEC
   * apart) with a pitch on a frame at either end, less what captureFeed
   * counted for it (S.FRAME_MAX_SEC, when frame p has a pitch). A stall
   * between two silent frames, before or after the singing, hid nothing.
   */
  function stallSec(s, p) {
    const gap = s[p].t - s[p - 1].t;
    const after = finite(s[p].midi);
    if (!(gap > S.FRAME_MAX_SEC) || !(after || finite(s[p - 1].midi))) return 0;
    return gap - (after ? S.FRAME_MAX_SEC : 0);
  }
  /**
   * The stretch frame p stands for when the note runs through it (bridged):
   * a lone frame with no pitch between two with one, a detector dropout (two
   * on the leaps of a phrase sung whole, CI run 50725429533), or a break
   * within one pitch. At 5 frames a second a dropout is 0.2 s the capture
   * did not count; at 60, 17 ms. A breath between two notes is not bridged.
   * A stall is stallSec's.
   */
  function dropSec(s, p) {
    if (!bridged(s, p) || s[p].t - s[p - 1].t > S.FRAME_MAX_SEC) return 0;
    return S.stepSec(s[p - 1].t, s[p].t);
  }
  /**
   * Seconds the capture's frames may have missed while the learner sang,
   * which captureFeed could not count: its stalls (stallSec) and its lone
   * dropouts and breaks within a note (dropSec).
   */
  function unseenSec(cap) {
    const s = (cap && cap.samples) || [];
    let sec = 0;
    for (let p = 1; p < s.length; p++) sec += stallSec(s, p) + dropSec(s, p);
    return sec;
  }
  /**
   * Whether a take heard too little (captureVerdict "unheard") may have been
   * sung whole: its frames too far apart to tell notes apart (resolvable),
   * or what they may have missed (unseenSec) enough to have held the rest of
   * the quarter second a note. At about 5 frames a second a level-3 phrase
   * sung whole, a little fast, with two lone dropouts on its leaps was
   * counted 1.49 s of the 1.5 s needed (CI runs 50713320991, 50725429533);
   * one 0.8 s stall in it, 1.35 s. The learner sang, and "I didn't hear
   * enough" would have them sing louder.
   */
  function slowUnheard(cap, dur) {
    if (!cap || !(cap.sound > 0)) return false;
    return !resolvable(cap, dur) || cap.sound + unseenSec(cap) >= cap.need;
  }
  /**
   * A turn's result from its capture's verdict: judged on "score", unless
   * its frames could not tell the phrase's notes apart (resolvable), or the
   * take came out a note short (or more) where a note may have been lost
   * between frames (holeIn). Those are not judged (`slow`). A miss a note
   * short is not judged where a stray frame (or a gap longer than a note)
   * shows a note was lost: that note may have been sung right, and the miss
   * would drop the level of a learner who sang the phrase whole; a learner
   * who forgot a note leaves no stray, and misses as at any rate. A pass a
   * note short is not judged wherever a note could have been lost, stray or
   * not: the missing note may have been the wrong one, and vibrato sampled
   * that sparsely can read a wrong step as a right one (the pass rests on
   * 4 of 5 steps). A take heard too little where the frames may have lost
   * the rest says so too (`slow`, slowUnheard); silence does not.
   */
  function takeResult(target, cap, verdict, dur) {
    if (verdict !== "score") return notJudged(target, slowUnheard(cap, dur));
    if (!resolvable(cap, dur)) return notJudged(target, true);
    const r = judge(target, cap.samples);
    if (r.sung.length >= (target || []).length) return r;
    return holeIn(cap, dur, r.outcome === "pass" ? [] : r.notes) ? notJudged(target, true) : r;
  }
  /** Each interval of the phrase: { semis, ok, sung (semitones, rounded) | null, si (sung interval index) | null }. */
  function intervalMarks(target, res) {
    const sI = S.intervals((res && res.sung) || []);
    const pairs = (res && res.pairs) || [];
    return S.intervals(target || []).map((v, i) => {
      const p = pairs.find((q) => q.ti === i);
      return { semis: v, ok: !!p && Math.abs(p.err) <= TOL, sung: p ? Math.round(sI[p.si]) : null, si: p ? p.si : null };
    });
  }
  /** A key offset in cents as { semis, oct, rest } (rest: semitones left after whole octaves), or null. */
  function keyShift(cents) {
    if (!finite(cents)) return null;
    const semis = Math.round(cents / 100);
    // `|| 0`: Math.round(−5 / 12) is −0, and "−0 octaves" must read as none
    const oct = Math.round(semis / 12) || 0;
    return { semis, oct, rest: semis - 12 * oct };
  }

  /** The staircase after a phrase: a pass or a miss moves it; a phrase not heard does not. */
  function advance(stair, outcome) {
    if (outcome !== "pass" && outcome !== "miss") return Object.assign({ level: 1, streak: 0 }, stair, { moved: 0 });
    return S.staircase(stair, outcome === "pass", MAX_LEVEL);
  }
  /** The take's counts after a phrase: scored, passed, the highest level reached, phrases since the last rating. */
  function tally(t, outcome, phLevel, newLevel) {
    const out = Object.assign({ scored: 0, passed: 0, top: 0, block: 0 }, t);
    if (outcome !== "pass" && outcome !== "miss") return out;
    out.scored += 1;
    out.block += 1;
    if (outcome === "pass") out.passed += 1;
    out.top = Math.max(out.top, levelOf(phLevel), outcome === "pass" ? levelOf(newLevel) : 0);
    return out;
  }
  /** After a result: "again" (not heard: the same phrase from the start), "rate" (every four phrases) or "next". */
  function afterResult(t, outcome) {
    if (outcome !== "pass" && outcome !== "miss") return "again";
    return t && t.block >= BLOCK ? "rate" : "next";
  }
  /** What Stop writes: only counts step 3 measured. Self-ratings stay the learner's. */
  function stopPatches(t) {
    const p = {};
    if (t && t.scored > 0) {
      p.phrasesRight = t.passed;
      p.topLevel = t.top;
    }
    return p;
  }
  /** The level a take starts at: one below the last saved take's highest level (a warm-up), 1 when there is none. */
  function startLevel(history) {
    const list = Array.isArray(history) ? history.slice(0, 10) : [];
    for (const e of list) {
      const v = Number(e && e.metrics ? e.metrics.topLevel : NaN);
      if (Number.isInteger(v) && v >= 1 && v <= MAX_LEVEL) return Math.max(1, v - 1);
    }
    return 1;
  }

  const Logic = (global.VTClassLogic = global.VTClassLogic || {});
  Logic.melodyMemory = Object.freeze({
    LEVELS,
    TONIC,
    REPS,
    GAP,
    LEAD,
    PREP,
    TOL,
    MAX_LEVEL,
    BLOCK,
    RESULT_MS,
    END_SILENCE,
    EARLY_OFF,
    EARLY_SEC,
    EARLY_FRAMES,
    LISTEN_SUNG,
    NOTE_MIN,
    SEG_MIN_SEC,
    STRAY_SEMIS,
    SPARSE_GAP,
    BRIDGE_SEC,
    levelOf,
    degSemis,
    phrase,
    seedFor,
    sameTune,
    nextPhrase,
    listenEvents,
    togetherEvents,
    soloEvents,
    soloPhase,
    noteAt,
    demoStep,
    captureNew,
    captureFeed,
    captureVerdict,
    foldDist,
    earlyFrame,
    earlyAdd,
    earlyCounted,
    earlyWarn,
    listenSung,
    isScored,
    outcomeOf,
    notJudged,
    judge,
    resolvable,
    holeIn,
    unseenSec,
    takeResult,
    intervalMarks,
    keyShift,
    advance,
    tally,
    afterResult,
    stopPatches,
    startLevel
  });
  const M = Logic.melodyMemory;

  /* ——————————————————————— Browser side ——————————————————————— */

  if (typeof document === "undefined") return;
  const K = global.VTClassKit;
  const R = global.VTPracticeModes;
  if (!K || !R || typeof R.register !== "function" || !S) return;
  const L = K.L;
  const MK = K.MK;
  const EX_ID = "s31-melody-memory";

  /** The saved takes of this exercise, newest first (null when storage is unavailable). */
  function savedHistory() {
    try {
      const app = global.VTApp && typeof global.VTApp.getState === "function" ? global.VTApp.getState() : null;
      const id = (app && app.exercise && app.exercise.id) || EX_ID;
      const all = global.VTStorage && typeof global.VTStorage.getProgress === "function" ? global.VTStorage.getProgress() : null;
      return all && all[id] ? all[id].history : null;
    } catch {
      return null;
    }
  }
  function ctxNow() {
    const P = global.VTPiano;
    return P && P.ctx ? P.ctx.currentTime : null;
  }
  /** This take's salt for the phrase seeds: another take, another sequence of phrases. */
  function takeSalt() {
    try {
      const c = global.crypto;
      if (c && typeof c.getRandomValues === "function") return c.getRandomValues(new Uint32Array(1))[0];
    } catch {
      /* fall back below */
    }
    return Math.floor(Math.random() * 4294967296);
  }
  function arrow(v) {
    return `${v > 0 ? "↑" : "↓"}${Math.abs(Math.round(v))}`;
  }
  /*
   * Texts built from pieces are assembled in both languages and passed to L()
   * once, whole: a piece already turned into the page's language inside the
   * other language's text (L(`… ${L("más grave", "lower")} …`, …)) records a
   * mixed pair, and relabel() after a language switch then writes "You started
   * 2 semitones más grave que la nota de partida".
   */
  /** "sube 2 semitonos" / "up 2 semitones": a step of the phrase, as [es, en]. */
  function stepPair(v) {
    const n = Math.abs(Math.round(v));
    const es = n === 1 ? "semitono" : "semitonos";
    const en = n === 1 ? "semitone" : "semitones";
    return v > 0 ? [`sube ${n} ${es}`, `up ${n} ${en}`] : [`baja ${n} ${es}`, `down ${n} ${en}`];
  }
  /** "tú bajaste 1" / "you went down 1": the step the learner sang, as [es, en]. */
  function sungPair(v) {
    if (v == null) return ["no se oyó", "not heard"];
    const n = Math.abs(Math.round(v));
    if (n === 0) return ["tú repetiste la nota", "you stayed on the note"];
    return v > 0 ? [`tú subiste ${n}`, `you went up ${n}`] : [`tú bajaste ${n}`, `you went down ${n}`];
  }
  function escape(s) {
    return MK.escText(s);
  }

  /** "más grave que la nota de partida" / "lower than the starting note", as [es, en]. */
  function keyDirPair(lower, startNote, es) {
    const dir = lower ? ["más grave", "lower"] : [es, "higher"];
    const ref = startNote ? ["que la nota de partida", "than the starting note"] : ["que la demo", "than the demo"];
    return [`${dir[0]} ${ref[0]}`, `${dir[1]} ${ref[1]}`];
  }
  /** How the take's key compared with the phrase, in words (information only: the steps are what counts). */
  function keyWords(last) {
    const k = M.keyShift(last && last.r ? last.r.keyCents : null);
    if (!k || (k.oct === 0 && k.rest === 0)) return "";
    if (k.rest === 0) {
      const n = Math.abs(k.oct);
      const oct = n === 1 ? ["una octava", "an octave"] : [`${n} octavas`, `${n} octaves`];
      // "La cantaste … más aguda": the adjective agrees with la (the phrase)
      const d = keyDirPair(k.oct < 0, last.ph.startNote, "más aguda");
      return L(`La cantaste ${oct[0]} ${d[0]}. No importa: cuentan los pasos.`, `You sang it ${oct[1]} ${d[1]}. That's fine: the steps are what count.`);
    }
    const n = Math.abs(k.semis);
    // "Empezaste … más agudo": an adverb, nothing to agree with
    const d = keyDirPair(k.semis < 0, last.ph.startNote, "más agudo");
    return L(
      `Empezaste ${n} ${n === 1 ? "semitono" : "semitonos"} ${d[0]}. No importa: cuentan los pasos.`,
      `You started ${n} ${n === 1 ? "semitone" : "semitones"} ${d[1]}. That's fine: the steps are what count.`
    );
  }

  /** The words for a turn that was not judged: too little heard, frames too far apart, or begun under the starting note. */
  function unjudgedWords(last) {
    if (last.r.outcome !== "early") {
      return last.r.slow
        ? L("El dispositivo iba demasiado lento para seguir las notas: no cuenta. Cierra otras apps; la escuchas otra vez.", "The device was too slow to follow the notes: not counted. Close other apps; you'll hear it again.")
        : L("No te oí lo bastante: la escuchas otra vez.", "I didn't hear enough: you'll hear it again.");
    }
    return last.ph.startNote
      ? L("Empezaste antes de que acabara la nota de partida: no cuenta. Escúchala otra vez y canta cuando acabe.", "You came in before the starting note ended: not counted. Hear it again and sing when it ends.")
      : L("Empezaste antes de tu turno: no cuenta. Escúchala otra vez y espera a «Tu turno».", "You started before your turn: not counted. Hear it again and wait for “Your turn”.");
  }
  /** The words for a result, and what happens to the level. */
  function resultWords(last) {
    const r = last.r;
    if (!M.isScored(r.outcome)) return unjudgedWords(last);
    const c = r.correct;
    const n = r.total;
    if (r.outcome === "pass") {
      if (last.moved > 0) return L(`✓ Bien cantada (${c} de ${n} pasos). Dos seguidas: subes al nivel ${last.after}.`, `✓ Sung back right (${c} of ${n} steps). Two in a row: up to level ${last.after}.`);
      if (last.after >= M.MAX_LEVEL) return L(`✓ Bien cantada (${c} de ${n} pasos), en el nivel más alto.`, `✓ Sung back right (${c} of ${n} steps), at the top level.`);
      return L(`✓ Bien cantada (${c} de ${n} pasos). Una más bien y subes de nivel.`, `✓ Sung back right (${c} of ${n} steps). One more right and you move up.`);
    }
    if (last.moved < 0) return L(`Esta vez no coincidió del todo (${c} de ${n} pasos). Volvemos al nivel ${last.after}.`, `Not quite this time (${c} of ${n} steps). Back to level ${last.after}.`);
    return L(`Esta vez no coincidió del todo (${c} de ${n} pasos). Seguimos en el nivel ${last.after}.`, `Not quite this time (${c} of ${n} steps). Staying on level ${last.after}.`);
  }

  function listenCue(st) {
    const ps = K.planState(st.stepPlan);
    if (st.playFail) return L("No sonó la demo: toca «Escuchar otra vez».", "The demo did not sound: tap “Listen again”.");
    if (ps === "cut" || st.planCut) return L("La demo se cortó: toca «Escuchar otra vez».", "The demo was cut: tap “Listen again”.");
    if (st.sungInListen >= M.LISTEN_SUNG) return L("Solo escucha por ahora: cantas en el paso siguiente.", "Just listen for now: you sing in the next step.");
    return st.ph && st.ph.guide
      ? L("La frase suena 3 veces. Síguela por dentro, sin cantar.", "The phrase plays 3 times. Follow it in your head, without singing.")
      : L("La frase suena 3 veces. Ya no se muestra: apréndela de oído.", "The phrase plays 3 times. It is no longer shown: learn it by ear.");
  }
  function togetherCue(st) {
    if (st.playFail) return L("No sonó la guía: toca «Escuchar otra vez».", "The guide did not sound: tap “Listen again”.");
    if (st.planCut) return L("La guía se cortó: toca «Escuchar otra vez».", "The guide was cut: tap “Listen again”.");
    return L("Canta en /A/ con la guía. Aquí no se puntúa.", "Sing on /A/ with the guide. Nothing is scored here.");
  }
  /** The wait (levels 4–5): no humming; at level 5, other notes will sound in it. */
  function waitCue(st) {
    if (st.s3.hum >= 0.4) return L("Sin tararear: solo imagínala.", "No humming: just imagine it.");
    return st.ph.distractor
      ? L("Sonarán otras notas: no las sigas, guarda tu frase.", "Other notes will play: don't follow them, keep your phrase.")
      : L("Guárdala en la cabeza, sin cantarla.", "Keep it in your head, without singing it.");
  }
  /** Before the turn: a breath, then the starting note (none at level 6). */
  function prepCue(st) {
    const s3 = st.s3;
    // "ready": the note has ended and its echo is dying away, the turn opens next
    if (s3.phase === "cue" || (s3.phase === "ready" && st.ph.startNote)) {
      return M.earlyWarn(s3)
        ? L("Espera a que acabe la nota de partida.", "Wait for the starting note to end.")
        : L("Escucha la nota de partida; canta cuando acabe.", "Hear the starting note; sing when it ends.");
    }
    if (st.ph.wait > 0 && s3.phase === "prep") return L("Guárdala en la cabeza, sin cantarla.", "Keep it in your head, without singing it.");
    return st.ph.startNote
      ? L("Respira: enseguida suena la nota de partida.", "Breathe: the starting note comes next.")
      : L("Respira: tu turno empieza enseguida.", "Breathe: your turn starts in a moment.");
  }
  function soloCue(st) {
    const s3 = st.s3;
    if (!s3) return "";
    const p = s3.phase;
    if (p === "result") return st.last ? resultWords(st.last) : "";
    if (p === "wait") return waitCue(st);
    if (p === "sing") {
      return st.ph.startNote
        ? L("Tu turno: cántala en /A/ desde esa nota.", "Your turn: sing it on /A/ from that note.")
        : L("Tu turno: cántala en /A/, en el tono que recuerdes.", "Your turn: sing it on /A/, in the key you remember.");
    }
    return prepCue(st);
  }
  function cueFor(st) {
    if (st.stage === 0) return listenCue(st);
    if (st.stage === 1) return togetherCue(st);
    if (st.stage === 2) return soloCue(st);
    return L("Di cuánto esfuerzo te costó. Luego puedes seguir.", "Say how much effort it took. Then you can keep going.");
  }

  /** The words at the top of the highway for each step. */
  function soloHead(st) {
    const s3 = st.s3 || {};
    const last = st.last;
    if (s3.phase === "result" && last && M.isScored(last.r.outcome)) {
      const head = L(`${last.r.correct} de ${last.r.total} pasos coinciden`, `${last.r.correct} of ${last.r.total} steps match`);
      return last.r.outcome === "pass" ? ["✓ " + head, `✓ ${last.r.correct}/${last.r.total}`] : [head, `${last.r.correct}/${last.r.total}`];
    }
    // Not judged (too little heard, or begun under the starting note): the same phrase comes back
    if (s3.phase === "result") return [L("Sin puntuar: la frase vuelve", "Not scored: the phrase comes back"), L("Otra vez", "Again")];
    if (s3.phase === "wait") {
      const left = Math.max(1, Math.ceil(s3.left || 0));
      return [L(`Guárdala en la cabeza · ${left}`, `Keep it in your head · ${left}`), `${left}`];
    }
    if (s3.phase === "cue") return [L("Nota de partida", "Starting note"), L("Partida", "Start")];
    if (s3.phase === "sing") return [L("Tu turno: cántala en /A/", "Your turn: sing it on /A/"), L("Tu turno", "Your turn")];
    return [L("Ahora tú solo", "Now on your own"), L("Tú solo", "Your turn")];
  }
  function headFor(st) {
    if (st.stage <= 1 && st.planCut) return [L("Se cortó: toca «Escuchar otra vez»", "Cut short: tap “Listen again”"), L("Se cortó", "Cut short")];
    if (st.stage === 0) {
      const rep = (st.cursor && st.cursor.rep) || 0;
      return [L(`Escucha ${rep + 1} de 3 · sin cantar`, `Listen ${rep + 1} of 3 · don't sing`), `${rep + 1}/3`];
    }
    if (st.stage === 1) {
      return st.cursor && st.cursor.note >= 0
        ? [L("Canta con la guía en /A/", "Sing with the guide on /A/"), L("Con la guía", "With the guide")]
        : [L("Prepárate: canta con la guía", "Get ready: sing with the guide"), L("Prepárate", "Get ready")];
    }
    if (st.stage === 2) return soloHead(st);
    return [L("¿Cómo fue? Esfuerzo 0–10", "How was it? Effort 0–10"), L("¿Cómo fue?", "How was it?")];
  }

  /** The interval chips on the highway: the contour while guided, "?" while it is to be remembered, ✓/✗ after a take. */
  function chipsFor(st) {
    const showLast = (st.stage === 2 && st.s3 && st.s3.phase === "result") || st.stage === 3;
    if (showLast && st.last && M.isScored(st.last.r.outcome)) {
      return M.intervalMarks(st.last.target, st.last.r).map((m) => (m.ok ? { label: arrow(m.semis), short: arrow(m.semis), done: true } : { label: `✗ ${arrow(m.semis)}`, short: `✗${arrow(m.semis)}`, done: false }));
    }
    const ints = S.intervals(st.target || []);
    if (st.stage <= 1 && st.ph && st.ph.guide) return ints.map((v) => ({ label: arrow(v), short: arrow(v), done: false }));
    return ints.map(() => ({ label: "?", short: "?", done: false }));
  }

  /** ✓ / ✗ for the eye, the same in words for a screen reader. */
  function markHtml(ok) {
    return ok
      ? `<span aria-hidden="true">✓</span><span class="sr-only">${L("coincide", "matches")}</span>`
      : `<span aria-hidden="true">✗</span><span class="sr-only">${L("no coincide", "does not match")}</span>`;
  }
  /**
   * The rows under the last result: only the steps that missed (at most two:
   * feedback on what to change, the count is in the cue), or one row saying
   * they all matched; then the key, as information.
   */
  function factRows(last) {
    if (!last || !M.isScored(last.r.outcome)) return [];
    const marks = M.intervalMarks(last.target, last.r);
    const wrong = marks.map((m, i) => ({ m, i })).filter((x) => !x.m.ok);
    const rows = wrong.slice(0, 2).map(({ m, i }) => {
      const step = stepPair(m.semis);
      const sung = sungPair(m.sung);
      return { text: L(`Notas ${i + 1}→${i + 2}: ${step[0]} · ${sung[0]}`, `Notes ${i + 1}→${i + 2}: ${step[1]} · ${sung[1]}`), ok: false };
    });
    if (!wrong.length) rows.push({ text: L(`Los ${marks.length} pasos coinciden`, `All ${marks.length} steps match`), ok: true });
    const key = keyWords(last);
    if (key) rows.push({ text: key, ok: null });
    return rows;
  }
  function factsHtml(last) {
    return factRows(last)
      .map((r) => `<li><span>${escape(r.text)}</span>${r.ok == null ? "" : `<strong>${markHtml(r.ok)}</strong>`}</li>`)
      .join("");
  }
  /** The facts show with a result and at "How was it?", not while the next phrase is listened to. */
  function factsShown(st) {
    return st.stopped || st.stage === 3 || (st.stage === 2 && !!st.s3 && st.s3.phase === "result");
  }

  /** " · nivel 2/6", beside the title (the stage's strip hides the panel's detail lines). */
  function levelText(st) {
    return L(` · nivel ${st.stair.level}/6`, ` · level ${st.stair.level}/6`);
  }

  /** The highway's look for this lesson; `guide` shows the phrase's lanes and the guide note. */
  function displayFor(st, guide) {
    const t = st.tonic;
    const lanes = guide ? [...new Set(st.target || [])].map((m) => ({ midi: m })) : [];
    return { range: { min: t - 4, max: t + 13, pad: 1, minSpan: 12 }, lanes, primaryLane: guide, keyboardTarget: guide };
  }

  R.register("melodyMemory", {
    render() {
      const st = this.state;
      this._init();
      this.hud.innerHTML = `
        <div class="viz-row viz-head"><div class="mode-title">${L("Memoria melódica", "Melody memory")}<span data-mm-level>${levelText(st)}</span></div></div>
        ${K.stagesHtml()}
        <p class="cls-note" data-mm-bleed hidden>${L(
          "El micrófono oye el altavoz durante la demo. Con auriculares la app distingue tu voz de la guía; tu turno a solas se mide igual.",
          "The microphone hears the speaker during the demo. With headphones the app tells your voice from the guide; your turn alone is measured either way."
        )}</p>
        <ul class="cls-facts" data-mm-facts aria-label="${L("Tu última frase", "Your last phrase")}" hidden></ul>
        ${K.selfAssessHtml()}
        <div class="cls-row" data-mm-more hidden><button type="button" class="btn btn-sm cls-btn">${L("Seguir con otra frase →", "Keep going: another phrase →")}</button></div>`;
      K.bindSelfAssess(this);
      // After the rating, as the cue reads ("say how much effort… then you can keep going")
      const more = this.$("[data-mm-more] button");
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
      st.lesson.frame(frame, now);
      this._paint(now);
    },
    onStop() {
      const st = this.state;
      st.stopped = true;
      const patches = Object.assign(M.stopPatches(st.tally), K.selfRatePatch(st));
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
      st.tonic = M.TONIC + 12 * st.shift;
      st.stair = { level: M.startLevel(savedHistory()), streak: 0 };
      st.resumed = st.stair.level > 1;
      st.tally = { scored: 0, passed: 0, top: 0, block: 0 };
      st.item = 0;
      st.salt = takeSalt();
      st.ph = null;
      st.target = [];
      st.s3 = null;
      st.last = null;
      st.stepPlan = null;
      st.playFail = false;
      st.planCut = false;
      st.sungInListen = 0;
      st.cursor = null;
      st.trace = kit ? new kit.Trace(8) : null;
      st.viz = { trace: st.trace || { pts: [] }, steps: [], i: -1, frac: null, dir: null, head: "", headAlt: [], right: "", rightAlt: [], headColor: null, marks: [], review: false, reviewRows: [] };
    },
    _listenStep() {
      return {
        enter: () => this._listenEnter(),
        frame: (f) => this._listenFrame(f),
        replay: () => {
          this._hush();
          this._listenEnter();
        },
        leave: () => this._hush()
      };
    },
    _togetherStep() {
      return {
        enter: () => this._togetherEnter(),
        frame: (f) => this._togetherFrame(f),
        replay: () => {
          this._hush();
          this._togetherEnter();
        },
        leave: () => this._hush()
      };
    },
    _soloStep() {
      return {
        enter: () => this._soloEnter(),
        frame: (f, now) => this._soloFrame(f, now),
        leave: () => this._soloLeave()
      };
    },
    _newPhrase() {
      const st = this.state;
      st.item += 1;
      st.ph = M.nextPhrase(st.stair.level, st.item, st.ph, st.salt);
      st.target = st.ph.semis.map((s) => st.tonic + s);
    },
    /** Play a demo on the audio clock; the plan lands in st.stepPlan unless the step moved on meanwhile. */
    _play(events) {
      const st = this.state;
      st.stepPlan = null;
      st.playFail = false;
      st.planCut = false;
      st.cursor = null;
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
    _guide(on) {
      const st = this.state;
      st.guideOn = !!on;
      const pv = MK.pzHighway();
      if (pv && typeof pv.setDisplay === "function" && this._ownsOverlay) pv.setDisplay(displayFor(st, st.guideOn));
    },

    /* Step 1 — listen */
    _listenEnter() {
      const st = this.state;
      if (!st.ph) this._newPhrase();
      st.sungInListen = 0;
      st.viz.marks = [];
      this._guide(st.ph.guide);
      this._play(M.listenEvents(st.ph, st.tonic).events);
      this._paintPanel(true);
    },
    _listenFrame(frame) {
      const st = this.state;
      K.bleedFeed(st, frame);
      st.sungInListen = M.listenSung(st.sungInListen, frame, K.refSounding());
      if (this._demoEnded()) return "next";
      this._follow(frame, "listen");
    },
    /** The step's demo was heard to its end (a cut one waits for "Listen again", the cue says so). */
    _demoEnded() {
      const st = this.state;
      const d = M.demoStep(st.planCut, K.planState(st.stepPlan));
      st.planCut = d.cut;
      return d.next;
    },

    /* Step 2 — together (never scored) */
    _togetherEnter() {
      const st = this.state;
      this._guide(st.ph.guide);
      this._play(M.togetherEvents(st.ph, st.tonic).events);
    },
    _togetherFrame(frame) {
      if (this._demoEnded()) return "next";
      this._follow(frame, "together");
    },
    /**
     * Where the demo is. While guided, the highway's target follows the note
     * sounding; otherwise it follows the learner's own voice, so no note name
     * of the phrase shows anywhere (the stats readout names the target while
     * the learner is silent).
     */
    _follow(frame, kind) {
      const st = this.state;
      const now = ctxNow();
      // A cut demo no longer sounds: no note of it is "playing" now
      if (st.stepPlan && now != null) st.cursor = st.planCut ? null : M.noteAt(now - st.stepPlan.t0, st.ph, kind);
      if (st.guideOn && st.cursor && st.cursor.note >= 0) MK.pzTarget(st.target[st.cursor.note], frame);
      else if (!st.guideOn) MK.pzFollowVoice(st, frame, performance.now());
    },

    /* Step 3 — on your own (the only scored step) */
    _soloEnter() {
      const st = this.state;
      const ev = M.soloEvents(st.ph, st.tonic);
      st.s3 = { phase: "prep", ev, cap: null, hum: 0, early: 0, earlyN: 0, left: 0, until: 0 };
      this._guide(false);
      this._play(ev.events);
    },
    _soloLeave() {
      const st = this.state;
      const s3 = st.s3;
      this._hush();
      // A phrase that got its result is done with; one left unsung, or not judged, comes back
      if (s3 && s3.phase === "result" && st.last && M.isScored(st.last.r.outcome)) this._newPhrase();
      st.s3 = null;
    },
    _soloFrame(frame, now) {
      const s3 = this.state.s3;
      if (!s3) return;
      MK.pzFollowVoice(this.state, frame, now);
      if (s3.phase === "result") this._resultWait(now);
      else if (s3.phase === "sing") this._sing(frame, now);
      else this._soloPrep(frame, now);
    },
    _soloPrep(frame, now) {
      const st = this.state;
      const s3 = st.s3;
      const plan = st.stepPlan;
      const t = plan ? ctxNow() : null;
      if (!plan || t == null) {
        if (st.playFail) this._openSing(now);
        return;
      }
      // A plan with no notes (level 6) has nothing to cut: the kit would read its silence as a cut
      const cut = s3.ev.events.length > 0 && K.planState(plan) === "cut";
      s3.phase = cut ? "ready" : M.soloPhase(t - plan.t0, s3.ev);
      s3.left = plan.t0 + s3.ev.waitTo - t;
      this._preFrame(frame, now);
      if (s3.phase === "ready" && !K.refSounding()) this._openSing(now);
    },
    /**
     * A frame before the turn opens: humming in the wait (the cue asks for
     * none), and singing already under the starting note, which the capture
     * will not hear (VTClassLogic.melodyMemory.earlyFrame).
     */
    _preFrame(frame, now) {
      const st = this.state;
      const s3 = st.s3;
      const s = K.sampleOf(frame, now);
      const midi = s.sounding ? s.midi : null;
      const refOn = K.refSounding();
      const dt = S.frameSec(frame);
      if (s3.phase === "wait" && midi != null && !refOn) s3.hum += dt;
      if (M.earlyFrame(s3.phase, s3.ev, midi, st.target[0], refOn)) M.earlyAdd(s3, dt);
    },
    _openSing(now) {
      const st = this.state;
      st.s3.phase = "sing";
      st.s3.cap = M.captureNew(st.ph, now / 1000);
    },
    _sing(frame, now) {
      const st = this.state;
      const s3 = st.s3;
      const cap = s3.cap;
      const s = K.sampleOf(frame, now);
      M.captureFeed(cap, { t: s.t, midi: s.sounding ? s.midi : null }, K.refSounding());
      const v = M.captureVerdict(cap, now / 1000);
      if (v === "listen") return;
      const r = M.takeResult(st.target, cap, v, st.ph.dur);
      r.outcome = M.outcomeOf(r.outcome, M.earlyCounted(s3));
      this._settle(r, now);
    },
    /** A result: the staircase moves (or not), the counts change, the picture marks the steps that matched. */
    _settle(r, now) {
      const st = this.state;
      const before = st.stair.level;
      st.stair = M.advance(st.stair, r.outcome);
      st.tally = M.tally(st.tally, r.outcome, st.ph.level, st.stair.level);
      st.last = { r, ph: st.ph, target: st.target.slice(), before, after: st.stair.level, moved: st.stair.moved || 0 };
      st.s3.phase = "result";
      st.s3.until = now + M.RESULT_MS;
      this._marks(r);
      this._paintViz();
      this._paintPanel(true);
    },
    _marks(r) {
      const st = this.state;
      if (!M.isScored(r.outcome)) return;
      M.intervalMarks(st.target, r).forEach((m) => {
        const n = m.ok && r.notes ? r.notes[m.si + 1] : null;
        if (n) st.viz.marks.push({ t: n.t0 * 1000, m: n.midi, res: null, below: false });
      });
      if (st.viz.marks.length > 40) st.viz.marks.splice(0, st.viz.marks.length - 40);
    },
    _resultWait(now) {
      const st = this.state;
      if (now < st.s3.until) return;
      if (M.afterResult(st.tally, st.last.r.outcome) === "rate") {
        st.tally = Object.assign({}, st.tally, { block: 0 });
        st.lesson.go(3);
      } else st.lesson.go(0);
    },
    /** Step 4's "keep going": the next phrase from its first step. */
    _more() {
      const st = this.state;
      if (!st.live || st.stopped) return;
      st.tally = Object.assign({}, st.tally, { block: 0 });
      st.lesson.go(0);
    },

    /* —— Frames, the octave, the picture —— */

    /** The learner's octave moved (the ± buttons): the phrase moves with it and the step starts again. */
    _watchShift() {
      const st = this.state;
      if (!st.kit) return;
      const sh = st.kit.octaveShift();
      if (sh === st.shift) return;
      st.shift = sh;
      st.tonic = M.TONIC + 12 * sh;
      if (st.ph) st.target = st.ph.semis.map((s) => st.tonic + s);
      this._guide(st.guideOn);
      const showing = st.s3 && st.s3.phase === "result";
      if (st.live && st.stage <= 2 && !showing) st.lesson.go(st.stage);
    },
    _trace(frame, now) {
      const st = this.state;
      if (!st.trace) return;
      const s = K.sampleOf(frame, now);
      st.trace.push(now, s.sounding ? s.midi : null, null, 0);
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
        stats: "nearest",
        laneCents: M.TOL,
        pastSec: 6,
        nowAt: 0.6,
        keepOnStop: true,
        headPx: kit.reviewHeadPx(st.viz, kit.headPx("chips"))
      };
      MK.pzOverlay(this, "pitchStones", Object.assign(look, displayFor(st, false)));
    },
    _idle() {
      const kit = MK.pzKit();
      if (!kit) return;
      MK.pzIdle(
        this,
        kit.idleCard(L("Escucha, recuerda y canta de vuelta", "Listen, remember, sing it back"), [
          L("La frase suena 3 veces; luego la cantas con la guía", "The phrase plays 3 times; then you sing it with the guide"),
          L("Después la cantas tú solo en /A/: solo cuenta ese paso", "Then you sing it alone on /A/: only that step counts")
        ]),
        { chordBadge: false }
      );
    },
    _paint(now) {
      const st = this.state;
      if (now - (st.paintAt || 0) < 100) return;
      st.paintAt = now;
      const key = [MK.isEs(), st.stage, st.s3 && st.s3.phase, st.tally.scored, st.item].join("|");
      this._paintViz();
      this._paintPanel(key !== st.factsKey);
      st.factsKey = key;
    },
    _paintViz() {
      const st = this.state;
      const v = st.viz;
      const head = headFor(st);
      v.head = head[0];
      v.headAlt = head.slice(1);
      v.headColor = st.stage === 2 && st.s3 && st.s3.phase === "result" && st.last && st.last.r.outcome === "pass" ? global.VTViz?.C?.done || null : null;
      const t = st.tally;
      v.right = t.scored ? L(`Nivel ${st.stair.level} · ${t.passed}/${t.scored} bien`, `Level ${st.stair.level} · ${t.passed}/${t.scored} right`) : L(`Nivel ${st.stair.level}`, `Level ${st.stair.level}`);
      v.rightAlt = [L(`Nivel ${st.stair.level}`, `Level ${st.stair.level}`), `${st.stair.level}/6`];
      v.steps = chipsFor(st);
      v.i = st.stage <= 1 && st.guideOn && st.cursor && st.cursor.note > 0 ? st.cursor.note - 1 : -1;
      v.frac = null;
    },
    /** The panel under the highway; `full` also rebuilds the facts list (a new result, a language switch). */
    _paintPanel(full) {
      const st = this.state;
      const set = (sel, text) => {
        const el = this.$(sel);
        if (!el) return null;
        if (el.textContent !== text) el.textContent = text;
        el.hidden = !text;
        return el;
      };
      K.setCue(this, st.stopped ? this._summary() : cueFor(st));
      set("[data-mm-level]", levelText(st));
      const bleed = this.$("[data-mm-bleed]");
      if (bleed) bleed.hidden = !K.bleedHeard(st);
      const more = this.$("[data-mm-more]");
      if (more) more.hidden = !(st.live && !st.stopped && st.stage === 3);
      if (full) this._paintFacts();
    },
    _paintFacts() {
      const st = this.state;
      const list = this.$("[data-mm-facts]");
      if (!list) return;
      const html = factsShown(st) ? factsHtml(st.last) : "";
      if (list.innerHTML !== html) list.innerHTML = html;
      list.hidden = !html;
      list.setAttribute("aria-label", L("Tu última frase", "Your last phrase"));
    },
    _tallyText() {
      const t = this.state.tally;
      return L(`Frases cantadas bien: ${t.passed} de ${t.scored} · nivel más alto: ${t.top}`, `Phrases sung back right: ${t.passed} of ${t.scored} · highest level: ${t.top}`);
    },
    /** After Stop: the take's rows on the highway, the panel in words (recorded for a language switch). */
    _review() {
      const st = this.state;
      const v = st.viz;
      if (!v) return;
      const rows = [];
      if (st.tally.scored > 0) {
        rows.push(this._tallyText());
        if (st.last && M.isScored(st.last.r.outcome)) rows.push(L(`Última frase: ${st.last.r.correct} de ${st.last.r.total} pasos`, `Last phrase: ${st.last.r.correct} of ${st.last.r.total} steps`));
      } else rows.push(L("Sin frases medidas: cuenta el paso 3, cuando la cantas tú solo.", "No phrases measured: step 3 counts, when you sing it on your own."));
      if (K.bleedHeard(st)) rows.push(L("El micrófono oyó el altavoz: usa auriculares.", "The microphone heard the speaker: use headphones."));
      v.reviewRows = rows;
      v.head = st.tally.scored > 0 ? L(`${st.tally.passed} de ${st.tally.scored} frases bien`, `${st.tally.passed} of ${st.tally.scored} phrases right`) : L("Memoria melódica", "Melody memory");
      v.headAlt = [];
      v.headColor = null;
      v.right = L(`nivel más alto ${Math.max(1, st.tally.top)}`, `highest level ${Math.max(1, st.tally.top)}`);
      v.rightAlt = [];
      v.dir = null;
      v.steps = st.last ? chipsFor(Object.assign({}, st, { stage: 3 })) : [];
      v.i = -1;
      v.review = true;
      this._paintPanel(true);
    },
    _summary() {
      const t = this.state.tally;
      if (!t.scored) return L("Sin frases medidas: cuenta solo el paso 3 (tú solo).", "No phrases measured: only step 3 (on your own) counts.");
      return L(`${t.passed} de ${t.scored} frases cantadas bien de vuelta · nivel más alto ${t.top} de 6`, `${t.passed} of ${t.scored} phrases sung back right · highest level ${t.top} of 6`);
    }
  });
})(typeof window !== "undefined" ? window : globalThis);
