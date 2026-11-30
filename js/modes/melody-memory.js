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
 * Levels change one thing at a time (a weighted up-down staircase: two right
 * in a row → up, one miss → down): 1 three notes by step · 2 four or five
 * with skips up to a third · 3 five or six with leaps up to a fifth, faster ·
 * 4 the same with a 4 s wait before singing · 5 a figure in a far key during
 * the wait (intervening tones disturb pitch memory far more than silence) ·
 * 6 no starting note. The contour and the guide's lanes are shown while
 * listening only at levels 1–3 (guidance that fades as the learner moves up).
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

  /** The seed of the `item`-th phrase at a level (reproducible takes, different phrases). */
  function seedFor(level, item) {
    return ((levelOf(level) * 7919) ^ (Math.max(0, Math.floor(Number(item) || 0)) * 104729 + 0x9e37)) >>> 0;
  }
  /** The same tune, maybe in another key: the same steps between the notes. */
  function sameTune(a, b) {
    if (!a || !b || a.semis.length !== b.semis.length) return false;
    return a.semis.every((s, i) => i === 0 || s - a.semis[i - 1] === b.semis[i] - b.semis[i - 1]);
  }
  /** The next phrase, never the tune just sung. */
  function nextPhrase(level, item, prev) {
    let ph = phrase(level, seedFor(level, item));
    for (let k = 1; k < 8 && sameTune(ph, prev); k++) ph = phrase(level, seedFor(level, item + 1000 * k));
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

  /** A capture for the learner's turn, opened at `t0` s: it ends after n·dur·2 + 3 s at most. */
  function captureNew(ph, t0) {
    const n = ph.semis.length;
    return { n, need: n * 0.25, timeout: n * ph.dur * 2 + 3, t0, prev: null, last: null, sound: 0, samples: [] };
  }
  /**
   * One frame { t (s), midi | null } into the capture, unless the reference
   * is sounding (it bleeds into the microphone): those frames are not the
   * learner's. Returns whether the frame was kept.
   */
  function captureFeed(cap, s, refOn) {
    if (refOn || !s || !finite(s.t)) return false;
    const voiced = finite(s.midi);
    const dt = cap.prev == null ? 0 : Math.min(0.1, Math.max(0, s.t - cap.prev));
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

  /** The sung take against the phrase: notes, octave slips repaired, aligned by interval. */
  function judge(target, samples) {
    const notes = S.repairOctaves(S.segmentNotes(samples || []));
    const sung = notes.map((n) => n.midi);
    const al = S.alignMelody(target, sung, { tolCents: TOL });
    return Object.assign({}, al, { notes, sung, outcome: al.pass ? "pass" : "miss" });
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
    captureNew,
    captureFeed,
    captureVerdict,
    judge,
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
  function arrow(v) {
    return `${v > 0 ? "↑" : "↓"}${Math.abs(Math.round(v))}`;
  }
  /** "sube 2 semitonos" / "up 2 semitones". */
  function stepWords(v) {
    const n = Math.abs(Math.round(v));
    const unit = L(n === 1 ? "semitono" : "semitonos", n === 1 ? "semitone" : "semitones");
    return v > 0 ? L(`sube ${n} ${unit}`, `up ${n} ${unit}`) : L(`baja ${n} ${unit}`, `down ${n} ${unit}`);
  }
  /** "sube 3" / "up 3": the sung step, beside the phrase's own in words. */
  function shortStep(v) {
    const n = Math.abs(Math.round(v));
    return v > 0 ? L(`sube ${n}`, `up ${n}`) : L(`baja ${n}`, `down ${n}`);
  }
  function escape(s) {
    return MK.escText(s);
  }

  /** How the take's key compared with the phrase, in words (information only: the steps are what counts). */
  function keyWords(last) {
    const k = M.keyShift(last && last.r ? last.r.keyCents : null);
    if (!k || (k.oct === 0 && k.rest === 0)) return "";
    const ref = last.ph.startNote ? L("que la nota de partida", "than the starting note") : L("que la demo", "than the demo");
    if (k.rest === 0) {
      const dir = k.oct < 0 ? L("más grave", "lower") : L("más aguda", "higher");
      return L(`La cantaste una octava ${dir} ${ref}: vale, cuentan los pasos.`, `You sang it an octave ${dir} ${ref}: fine, the steps are what count.`);
    }
    const n = Math.abs(k.semis);
    const dir = k.semis < 0 ? L("más grave", "lower") : L("más aguda", "higher");
    return L(
      `Empezaste ${n} ${n === 1 ? "semitono" : "semitonos"} ${dir} ${ref}: vale, cuentan los pasos.`,
      `You started ${n} ${n === 1 ? "semitone" : "semitones"} ${dir} ${ref}: fine, the steps are what count.`
    );
  }

  /** The words for a result, and what happens to the level. */
  function resultWords(last) {
    const r = last.r;
    if (r.outcome === "unheard") return L("No te oí lo bastante: la escuchas otra vez.", "I didn't hear enough: you'll hear it again.");
    const of = L(`${r.correct} de ${r.total} pasos`, `${r.correct} of ${r.total} steps`);
    if (r.outcome === "pass") {
      if (last.moved > 0) return L(`✓ Bien cantada (${of}). Dos seguidas: subes al nivel ${last.after}.`, `✓ Sung back right (${of}). Two in a row: up to level ${last.after}.`);
      if (last.after >= M.MAX_LEVEL) return L(`✓ Bien cantada (${of}), en el nivel más alto.`, `✓ Sung back right (${of}), at the top level.`);
      return L(`✓ Bien cantada (${of}). Una más bien y subes de nivel.`, `✓ Sung back right (${of}). One more right and you move up.`);
    }
    if (last.moved < 0) return L(`Esta vez no coincidió del todo (${of}). Volvemos al nivel ${last.after}.`, `Not quite this time (${of}). Back to level ${last.after}.`);
    return L(`Esta vez no coincidió del todo (${of}). Seguimos en el nivel ${last.after}.`, `Not quite this time (${of}). Staying on level ${last.after}.`);
  }

  function listenCue(st) {
    const ps = K.planState(st.stepPlan);
    if (st.playFail) return L("No sonó la demo: toca «Escuchar otra vez».", "The demo did not sound: tap “Listen again”.");
    if (ps === "cut") return L("La demo se cortó: toca «Escuchar otra vez».", "The demo was cut: tap “Listen again”.");
    if (st.early >= 0.6) return L("Solo escucha por ahora: cantas en el paso siguiente.", "Just listen for now: you sing in the next step.");
    return st.ph && st.ph.guide
      ? L("La frase suena 3 veces. Síguela por dentro, sin cantar.", "The phrase plays 3 times. Follow it in your head, without singing.")
      : L("La frase suena 3 veces. Escúchala con el oído: aquí ya no se muestra.", "The phrase plays 3 times. Take it in by ear: it is no longer shown.");
  }
  function togetherCue(st) {
    if (st.playFail) return L("No sonó la guía: toca «Escuchar otra vez».", "The guide did not sound: tap “Listen again”.");
    return L("Canta en A con la guía. Aquí no se puntúa.", "Sing on A with the guide. Nothing is scored here.");
  }
  function soloCue(st) {
    const s3 = st.s3;
    if (!s3) return "";
    const p = s3.phase;
    if (p === "result") return st.last ? resultWords(st.last) : "";
    if (p === "wait") return s3.hum >= 0.4 ? L("Sin tararear: solo imagínala.", "No humming: just imagine it.") : L("Guárdala en la cabeza, sin cantarla.", "Keep it in your head, without singing it.");
    if (p === "cue") return L("Escucha la nota de partida y empieza después.", "Hear the starting note, then begin.");
    if (p === "sing") {
      return st.ph.startNote
        ? L("Tu turno: cántala en A desde esa nota.", "Your turn: sing it on A from that note.")
        : L("Tu turno: cántala en A, en el tono que recuerdes.", "Your turn: sing it on A, in the key you remember.");
    }
    return L("Ahora tú solo.", "Now on your own.");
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
    if (s3.phase === "result" && last && last.r.outcome !== "unheard") {
      const head = L(`${last.r.correct} de ${last.r.total} pasos coinciden`, `${last.r.correct} of ${last.r.total} steps match`);
      return last.r.outcome === "pass" ? ["✓ " + head, `✓ ${last.r.correct}/${last.r.total}`] : [head, `${last.r.correct}/${last.r.total}`];
    }
    if (s3.phase === "wait") {
      const left = Math.max(1, Math.ceil(s3.left || 0));
      return [L(`Guárdala en la cabeza · ${left}`, `Keep it in your head · ${left}`), `${left}`];
    }
    if (s3.phase === "cue") return [L("Nota de partida", "Starting note"), L("Partida", "Start")];
    if (s3.phase === "sing") return [L("Tu turno: cántala en A", "Your turn: sing it on A"), L("Tu turno", "Your turn")];
    return [L("Ahora tú solo", "Now on your own"), L("Tú solo", "Your turn")];
  }
  function headFor(st) {
    if (st.stage === 0) {
      const rep = (st.cursor && st.cursor.rep) || 0;
      return [L(`Escucha ${rep + 1} de 3 · sin cantar`, `Listen ${rep + 1} of 3 · don't sing`), `${rep + 1}/3`];
    }
    if (st.stage === 1) {
      return st.cursor && st.cursor.note >= 0
        ? [L("Canta con la guía en A", "Sing with the guide on A"), L("Con la guía", "With the guide")]
        : [L("Prepárate: canta con la guía", "Get ready: sing with the guide"), L("Prepárate", "Get ready")];
    }
    if (st.stage === 2) return soloHead(st);
    return [L("¿Cómo fue? Esfuerzo 0–10", "How was it? Effort 0–10"), L("¿Cómo fue?", "How was it?")];
  }

  /** The interval chips on the highway: the contour while guided, "?" while it is to be remembered, ✓/✗ after a take. */
  function chipsFor(st) {
    const showLast = (st.stage === 2 && st.s3 && st.s3.phase === "result") || st.stage === 3;
    if (showLast && st.last && st.last.r.outcome !== "unheard") {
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
    if (!last || last.r.outcome === "unheard") return [];
    const marks = M.intervalMarks(last.target, last.r);
    const wrong = marks.map((m, i) => ({ m, i })).filter((x) => !x.m.ok);
    const rows = wrong.slice(0, 2).map(({ m, i }) => {
      const sung = m.sung == null ? L(" · no se oyó", " · not heard") : L(` · cantaste ${shortStep(m.sung)}`, ` · you sang ${shortStep(m.sung)}`);
      return { text: `${i + 1}→${i + 2}: ${stepWords(m.semis)}${sung}`, ok: false };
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
        <div class="cls-row"><button type="button" class="btn btn-sm cls-btn" data-mm-more hidden>${L("Seguir con otra frase →", "Keep going: another phrase →")}</button></div>
        ${K.selfAssessHtml()}`;
      K.bindSelfAssess(this);
      const more = this.$("[data-mm-more]");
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
      st.ph = null;
      st.target = [];
      st.s3 = null;
      st.last = null;
      st.stepPlan = null;
      st.playFail = false;
      st.early = 0;
      st.cursor = null;
      st.es = MK.isEs();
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
      st.ph = M.nextPhrase(st.stair.level, st.item, st.ph);
      st.target = st.ph.semis.map((s) => st.tonic + s);
    },
    /** Play a demo on the audio clock; the plan lands in st.stepPlan unless the step moved on meanwhile. */
    _play(events) {
      const st = this.state;
      st.stepPlan = null;
      st.playFail = false;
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
      st.early = 0;
      st.viz.marks = [];
      this._guide(st.ph.guide);
      this._play(M.listenEvents(st.ph, st.tonic).events);
      this._paintPanel(true);
    },
    _listenFrame(frame) {
      const st = this.state;
      K.bleedFeed(st, frame);
      if (frame && frame.sounding && frame.rawFreq && !K.refSounding()) st.early += Math.min(50, frame.dtMs || 16) / 1000;
      if (K.planState(st.stepPlan) === "done") return "next";
      this._follow(frame, "listen");
    },

    /* Step 2 — together (never scored) */
    _togetherEnter() {
      const st = this.state;
      this._guide(st.ph.guide);
      this._play(M.togetherEvents(st.ph, st.tonic).events);
    },
    _togetherFrame(frame) {
      if (K.planState(this.state.stepPlan) === "done") return "next";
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
      if (st.stepPlan && now != null) st.cursor = M.noteAt(now - st.stepPlan.t0, st.ph, kind);
      if (st.guideOn && st.cursor && st.cursor.note >= 0) MK.pzTarget(st.target[st.cursor.note], frame);
      else if (!st.guideOn) MK.pzFollowVoice(st, frame, performance.now());
    },

    /* Step 3 — on your own (the only scored step) */
    _soloEnter() {
      const st = this.state;
      const ev = M.soloEvents(st.ph, st.tonic);
      st.s3 = { phase: "prep", ev, cap: null, hum: 0, left: 0, until: 0 };
      this._guide(false);
      this._play(ev.events);
    },
    _soloLeave() {
      const st = this.state;
      const s3 = st.s3;
      this._hush();
      // A phrase that got its result is done with; one left unsung comes back
      if (s3 && s3.phase === "result" && st.last && st.last.r.outcome !== "unheard") this._newPhrase();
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
      if (s3.phase === "wait" && frame && frame.sounding && frame.rawFreq && !K.refSounding()) s3.hum += Math.min(50, frame.dtMs || 16) / 1000;
      if (s3.phase === "ready" && !K.refSounding()) this._openSing(now);
    },
    _openSing(now) {
      const st = this.state;
      st.s3.phase = "sing";
      st.s3.cap = M.captureNew(st.ph, now / 1000);
    },
    _sing(frame, now) {
      const st = this.state;
      const cap = st.s3.cap;
      const s = K.sampleOf(frame, now);
      M.captureFeed(cap, { t: s.t, midi: s.sounding ? s.midi : null }, K.refSounding());
      const v = M.captureVerdict(cap, now / 1000);
      if (v === "score") this._settle(M.judge(st.target, cap.samples), now);
      else if (v === "unheard") this._settle({ outcome: "unheard", correct: 0, total: st.target.length - 1, pairs: [], sung: [], notes: [] }, now);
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
          L("Después la cantas tú solo en A: solo cuenta ese paso", "Then you sing it alone on A: only that step counts")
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
        if (st.last && st.last.r.outcome !== "unheard") rows.push(L(`Última frase: ${st.last.r.correct} de ${st.last.r.total} pasos`, `Last phrase: ${st.last.r.correct} of ${st.last.r.total} steps`));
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
