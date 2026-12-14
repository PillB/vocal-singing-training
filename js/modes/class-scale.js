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
 *                     lands after 250 ms (a five-frame median) within ±40¢
 *                     of its target, octave-folded. This is the only step
 *                     measured
 *   4 · How was it?   the kit's effort 0–10 and discomfort boxes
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
    gapMs: 150,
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

  function newGate() {
    return { acc: 0, gap: 0, out: 0, hist: [], cents: null };
  }
  function dtOf(s) {
    return Math.min(100, Math.max(0, finite(s.dtMs) ? s.dtMs : 16));
  }
  /**
   * One frame against the note being waited for. A five-frame median of the
   * pitch; time inside ±tol fills the hold, time outside drains it at half
   * rate (vibrato brushing the edge does not reset it); a gap longer than
   * 150 ms clears the median. Returns "gap" | "out" | "in" | "lock".
   */
  function gateFeed(g, s, target) {
    const dt = dtOf(s);
    if (!finite(s.midi)) {
      g.gap += dt;
      g.cents = null;
      if (g.gap > CFG.gapMs) {
        g.hist.length = 0;
        g.acc = Math.max(0, g.acc - dt * 0.5);
      }
      return "gap";
    }
    g.gap = 0;
    g.hist.push(s.midi);
    if (g.hist.length > 5) g.hist.shift();
    g.cents = centsTo(S.median(g.hist), target);
    if (Math.abs(g.cents) > CFG.tolCents) {
      g.acc = Math.max(0, g.acc - dt * 0.5);
      g.out += dt;
      return "out";
    }
    g.out = 0;
    g.acc += dt;
    return g.acc >= CFG.holdMs ? "lock" : "in";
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
    const fromPrev = Math.abs(centsTo(S.median(g.hist), prev));
    return fromPrev < Math.abs(g.cents) ? null : dir;
  }

  /* —— One pass on your own —— */

  function newSolo(variant, seq) {
    return { variant: variantOf(variant), seq: seq.slice(), idx: 0, gate: newGate(), cur: [], open: null, landed: [], tail: null, done: false, levelOk: true };
  }
  /** Note idx lands: its frames so far become the open segment, the gate moves to the next note. */
  function land(solo, s) {
    const note = { idx: solo.idx, midi: solo.seq[solo.idx], frames: solo.cur };
    solo.landed.push(note);
    solo.open = note;
    solo.cur = [];
    solo.idx += 1;
    solo.gate = newGate();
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
   * One microphone sample { t (s), dtMs, midi | null, db, tilt, processed }
   * during step 3. A landed note keeps collecting frames (its A) until the
   * voice arrives at the next note, so each note's segment runs from its
   * arrival to the next one's. Returns the gate's event, "tail" or "done".
   */
  function soloFeed(solo, s) {
    if (solo.done) return "done";
    if (s.processed) solo.levelOk = false;
    if (solo.idx >= solo.seq.length) return tailFeed(solo, s);
    const ev = gateFeed(solo.gate, s, solo.seq[solo.idx]);
    const arrived = ev === "in" || ev === "lock";
    if (solo.open) feedOpen(solo, s, arrived);
    if (arrived || solo.cur.length) solo.cur.push(s);
    if (ev === "lock") land(solo, s);
    return ev;
  }

  /* —— What a pass measured —— */

  function voicedNear(frames, target, cents) {
    return (frames || []).filter((f) => finite(f.midi) && Math.abs(centsTo(f.midi, target)) <= cents);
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
   * When the note opened from M to A: the first moment the high/low balance
   * stays open (opensAgainst) against the note's first 150 ms for 100 ms.
   * Null when the note never opened (or started open: an A with no M before
   * it, or only got louder).
   */
  function findOpening(frames, target) {
    const v = voicedNear(frames, target, CFG.windowCents).filter((f) => finite(f.tilt));
    if (v.length < 6) return null;
    const head = v.filter((f) => f.t < v[0].t + 0.15);
    if (head.length < 3) return null;
    const base = { tilt: S.median(head.map((f) => f.tilt)), db: S.median(head.map((f) => f.db)) };
    for (let k = head.length; k < v.length; k++) {
      if (v[k].tilt < base.tilt + CFG.openDb) continue;
      const run = v.filter((f) => f.t >= v[k].t && f.t < v[k].t + 0.1);
      if (run.length >= 3 && opensAgainst(run, base)) return v[k].t;
    }
    return null;
  }
  /**
   * The opening of one note: the pitch 300 ms before it against the pitch
   * from 150 to 450 ms after it (blipCents), and the level step (stepDb).
   * smooth: |blip| ≤ 35¢. pushed: the A more than 9 dB over the M. The
   * "after" part stops leaveSec before the voice leaves the note, so a late
   * opening followed by a glide to the next note is not read as a jump at
   * the opening; with less than 100 ms of A left it is not read at all.
   */
  function openingFacts(frames, target) {
    const at = findOpening(frames, target);
    if (at == null) return { found: false, readable: false, smooth: false, pushed: false };
    const v = voicedNear(frames, target, CFG.windowCents);
    const end = Math.min(at + 0.45, v[v.length - 1].t - CFG.leaveSec);
    const before = v.filter((f) => f.t >= at - 0.3 && f.t < at);
    const after = v.filter((f) => f.t >= at + 0.15 && f.t < end);
    if (before.length < 3 || after.length < 6) return { found: true, readable: false, smooth: false, pushed: false };
    const tf = S.transitionFacts(before, after);
    return {
      found: true,
      readable: tf.blipCents != null,
      at,
      blipCents: tf.blipCents,
      stepDb: tf.stepDb,
      smooth: tf.blipCents != null && Math.abs(tf.blipCents) <= CFG.blipOkCents,
      pushed: tf.stepDb != null && tf.stepDb > CFG.pushDb
    };
  }
  /** One landed note: its median offset and level over the frames near it, and (s30) its opening. */
  function noteFacts(variant, note) {
    const near = voicedNear(note.frames, note.midi, CFG.nearCents);
    const c = S.median(near.map((f) => centsTo(f.midi, note.midi)));
    const out = { idx: note.idx, midi: note.midi, cents: finite(c) ? Math.round(c) : null, db: S.median(near.map((f) => f.db)) };
    if (variantOf(variant) === "ma") out.open = openingFacts(note.frames, note.midi);
    return out;
  }
  /**
   * s29: the top note's level against the first note's, less what the pitch
   * alone adds. Null when either note is missing or has no level.
   */
  function levelRise(notes, pattern) {
    const p = patternOf(pattern);
    const top = p.indexOf(Math.max(...p));
    const first = (notes || []).find((n) => n.idx === 0);
    const high = (notes || []).find((n) => n.idx === top);
    if (!first || !high || !finite(first.db) || !finite(high.db) || top === 0) return null;
    const rise = round1(high.db - first.db);
    const allowance = round1(CFG.pitchDbPerSemi * (p[top] - p[0]));
    return { rise, allowance, louder: rise - allowance > CFG.loudDb };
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
    if (variant === "ma") return Object.assign(out, opensSummary(notes, solo.levelOk));
    out.level = solo.levelOk ? levelRise(notes, pattern) : null;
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
   * learner may have opened and the sound's balance not shown it.
   */
  function measured(p) {
    if (!p || !(p.landed > 0)) return false;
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
    if (!st.soloListening) {
      const ev = X.soloFeed(pass, sampleOf(frame, now));
      if (ev === "lock") landed(st, now);
      if (ev === "done") {
        finishPass(mode);
        return "next";
      }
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
    if (p.variant === "ma" && !X.measured(p)) {
      return L(`Tu pasada: ${p.landed} de ${p.total} notas afinadas; no se pudo leer ninguna apertura a MA.`, `Your pass: ${p.landed} of ${p.total} notes in tune; no opening to MA could be read.`);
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
    if (p.variant === "ma") third = `${p.smoothOpens}/${p.total}`;
    else if (p.level) third = L(...dbText(p.level.rise));
    return { notes: `${p.landed}/${p.total}`, cents, third };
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
    if (p.unread > 0) out.push(L(`${uEs} la A duró muy poco para leer su afinación: abre antes y sostén la A.`, `${uEn} the A was too short to read its pitch: open sooner and hold the A.`));
    return out;
  }
  function notesFor(p) {
    if (!p) return [];
    return (p.variant === "ma" ? openNotes(p) : []).concat(levelNotes(p));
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
    if (p.variant === "ma" && !X.measured(p)) {
      return L(`Tú solo: ${p.landed} de ${p.total} notas afinadas; no se pudo leer ninguna apertura a MA (aprox.)`, `On your own: ${p.landed} of ${p.total} notes in tune; no opening to MA could be read (approx.)`);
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
