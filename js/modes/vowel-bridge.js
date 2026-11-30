/**
 * I → A on one note (s34): open an I into an A on the same note, with no
 * pitch jump and no extra volume.
 *
 * A class-2 lesson mode (docs/65-CLASS-2-INTERMEDIATE.md) on the shared
 * four-step controller in js/modes/class-kit.js:
 *
 *   1 · Listen        the demo voice sings I and opens it to A on C3, D3 and
 *                     E3 (one breath each), the piano doubling it softly; the
 *                     mic only feeds the speaker-bleed probe
 *   2 · Together      the same with the learner; pitch and vowel opening show
 *                     live and nothing is scored (the guide is in the mic)
 *   3 · On your own   each note sounds once on the piano (1.2 s); the learner
 *                     then sings I → A alone. Only what starts after the note
 *                     has gone quiet is read: this is the only step measured
 *   4 · How was it?   the kit's effort 0–10 and discomfort boxes
 *
 * What is measured, and what is not (docs/65, evidence IM30–IM37). The
 * vowel's opening is read from the sound: the second formant falls from the
 * learner's own I towards their own A (an LPC estimate, read only where the
 * pitch is at most 300 Hz) and must fall at least 27 %, past a Spanish /e/;
 * above that, the balance of 1.6–3.2 kHz against 0.5–1.25 kHz stands in for
 * it (it cannot tell an E from an A). Louder raises the balance, so "louder"
 * can never pass for "opened"; softer lowers it, so an A quieter than the I
 * must fall further than its quietness explains. That needs a trusted level:
 * under the browser's automatic gain an opening read only from the balance
 * is not judged ("autoGain": neither counted nor held against the learner),
 * while one read from F2 still is. At the change the
 * pitch 300 ms before is compared with the pitch 300 ms after (150 ms each
 * side skipped) and the level step is reported: an A is naturally about
 * 4–5 dB stronger than an I, so up to +6 dB is allowed. Nothing here
 * measures the soft palate, the "space" (that is the learner's sensation),
 * the folds, air pressure or airflow.
 *
 * The decision logic sits above the browser guard (window.VTClassLogic.vowelBridge)
 * so tests/node/class-vowel-bridge.test.mjs runs it without a page.
 */
(function (global) {
  "use strict";
  const S = global.VTClassScoring;
  if (!S) return;

  /* ——————————————————————— Pure decision logic ——————————————————————— */

  const CFG = Object.freeze({
    notes: Object.freeze([48, 50, 52]),
    // One breath per note in the demo: the I, then the opening to A
    repSec: 3,
    iSec: 1.2,
    gapSec: 0.8,
    // Step 2: the note alone first, then the guide sings with the learner
    leadSec: 1.4,
    leadNoteSec: 1,
    // Step 3: each note once on the piano before the learner sings it
    cueSec: 1.2,
    demoVel: 0.2,
    guideVel: 0.25,
    cueVel: 0.42,
    demoGain: 0.16,
    guideGain: 0.12,
    // The note: the I and the A each within ±40¢ (octave-folded)
    tolCents: 40,
    // The pitch across the opening: more than this is a jump
    blipOkCents: 35,
    // An A is about 4–5 dB stronger than an I at the same effort; more than
    // +6 dB over the I reads "louder" (approx.)
    pushDb: 6,
    // The learner's own I and A: the first and last 400 ms of the breath
    headSec: 0.4,
    tailSec: 0.4,
    minReadings: 3,
    // An opening: F2 falls at least 27 % (ln 0.32) from the I to the A, or
    // the high/low balance falls at least 6 dB. Spanish men's F2 (Chládková,
    // Escudero & Boersma, JASA 2011): /i/ ≈ 2190, /e/ ≈ 1830–1930, /a/ ≈
    // 1360–1390 Hz, so I → E falls ln 0.13–0.18 and I → A ln 0.46–0.48. The
    // cut sits half way (0.32): at 0.25 an /e/ in the speakers' low tail
    // (1650 Hz, ln 0.285) counted as an A
    f2OpenLog: 0.32,
    balOpenDb: 6,
    // Singing softer tilts the spectrum down (≈ 0.5 dB/dB below 1.25 kHz,
    // ≈ 1.5 dB/dB at 1.5–3 kHz: Nordenberg & Sundberg 2004), so the balance
    // falls ≈ 1 dB per dB quieter with no vowel change at all: that much of a
    // fall is not counted as opening when the A came out quieter than the I
    balPerDb: 1,
    // The change is where the vowel is half way and stays there 100 ms
    runSec: 0.1,
    skipSec: 0.15,
    pitchWinSec: 0.3,
    levelWinSec: 0.6,
    // A breath on your own: starts at an onset after 150 ms of quiet, ends
    // after 300 ms of silence once 0.8 s was sung, or after 8 s
    quietMs: 150,
    endGapMs: 300,
    minVoicedMs: 800,
    maxRepSec: 8,
    // LPC formants are read only at or below this pitch, and within 20 dB of
    // the learner's own median level: pitched tails further down are noise.
    // Not 12 dB (s20's window): a learner who pushes the A 12 dB would hide
    // their own I from the reader, and the push would read "unread"
    f0MaxHz: 300,
    levelWindowDb: 20,
    balHi: Object.freeze([1600, 3200]),
    balLo: Object.freeze([500, 1250])
  });

  function finite(x) {
    return typeof x === "number" && Number.isFinite(x);
  }
  function round1(x) {
    return finite(x) ? Math.round(x * 10) / 10 : null;
  }
  /** Cents to the nearest octave: the same note sung an octave up is the same note. */
  function foldCents(c) {
    return Math.abs(c) > 600 ? ((((c + 600) % 1200) + 1200) % 1200) - 600 : c;
  }
  function centsTo(midi, target) {
    return foldCents((midi - target) * 100);
  }
  function dtOf(s) {
    return Math.min(100, Math.max(0, finite(s.dtMs) ? s.dtMs : 16));
  }
  function voiced(s) {
    return !!s && finite(s.midi);
  }

  /** The three notes in the learner's octave. */
  function sequence(shift) {
    const k = Math.round(shift) || 0;
    return CFG.notes.map((m) => m + 12 * k);
  }

  /** The demo voice's I → A on every note, the piano holding the note softly under it. */
  function repEvents(seq, lead, gain, vel) {
    const out = [];
    seq.forEach((midi, k) => {
      const at = lead + k * (CFG.repSec + CFG.gapSec);
      out.push({ at, dur: CFG.repSec, midi, kind: "voice", vowel: "i", toVowel: "a", glideAt: CFG.iSec / CFG.repSec, gain });
      out.push({ at, dur: CFG.repSec, midi, kind: "piano", vel });
    });
    return out;
  }
  function demoEvents(seq) {
    return repEvents(seq, 0, CFG.demoGain, CFG.demoVel);
  }
  /** Step 2: the first note alone, then the guide with the learner. */
  function guideEvents(seq) {
    return [{ at: 0, dur: CFG.leadNoteSec, midi: seq[0], kind: "piano", vel: CFG.cueVel }].concat(repEvents(seq, CFG.leadSec, CFG.guideGain, CFG.guideVel));
  }
  /** Step 3: the note of one breath, on the piano only. */
  function cueEvents(midi) {
    return [{ at: 0, dur: CFG.cueSec, midi, kind: "piano", vel: CFG.cueVel }];
  }
  /**
   * Where a demo or guide plan is `sec` after its start: the note k and its
   * part — "lead" (before the guide sings), "i", "a", "rest" (the breath
   * between notes) or "end".
   */
  function repAt(sec, lead, n) {
    if (!finite(sec)) return { k: -1, phase: "lead" };
    const x = sec - (lead || 0);
    if (x < 0) return { k: -1, phase: "lead" };
    const k = Math.floor(x / (CFG.repSec + CFG.gapSec));
    if (k >= n) return { k: n, phase: "end" };
    const u = x - k * (CFG.repSec + CFG.gapSec);
    return { k, phase: u < CFG.iSec ? "i" : u < CFG.repSec ? "a" : "rest" };
  }

  /* —— Reading the vowel from one frame —— */

  /**
   * The high/low balance of a frame's spectrum, in dB: 1.6–3.2 kHz against
   * 0.5–1.25 kHz. An I has its second and third resonances in the high band,
   * an A its first two in the low one. Null when the sample rate cannot reach it.
   */
  function balanceOf(spec, sr) {
    if (!sr || sr < 16000) return null;
    const hi = S.bandDb(spec, sr, CFG.balHi[0], CFG.balHi[1]);
    const lo = S.bandDb(spec, sr, CFG.balLo[0], CFG.balLo[1]);
    return hi == null || lo == null ? null : round1(hi - lo);
  }
  /**
   * What a voiced frame can tell about the vowel: "both" (LPC formants and
   * the balance), "bal" (the pitch is above 300 Hz, where LPC locks onto the
   * harmonics) or "none" (no pitch, or 20 dB under the learner's own level).
   */
  function readGate(s, hz, refDb) {
    if (!voiced(s) || !(hz > 0)) return "none";
    if (finite(refDb) && s.db < refDb - CFG.levelWindowDb) return "none";
    return hz > CFG.f0MaxHz ? "bal" : "both";
  }

  /* —— One breath on your own —— */

  function newRep(midi, quiet) {
    return { midi, frames: [], started: false, t0: null, quietMs: quiet ? CFG.quietMs : 0, voicedMs: 0, gapMs: 0, lastVoiced: null, processed: false, early: false };
  }
  /** While the reference sounds nothing is read: only whether the learner is quiet. */
  function repListen(rep, s) {
    if (rep.started) return;
    rep.quietMs = voiced(s) ? 0 : rep.quietMs + dtOf(s);
  }
  /**
   * A breath starts at an onset after 150 ms of quiet. A voice already on
   * (it began while the note still sounded) is "early": the head of its I
   * may be gone, and the piano may be in it.
   */
  function repStart(rep, s) {
    if (!voiced(s)) {
      rep.quietMs += dtOf(s);
      rep.early = false;
      return "wait";
    }
    if (rep.quietMs < CFG.quietMs) {
      rep.quietMs = 0;
      rep.early = true;
      return "early";
    }
    rep.started = true;
    rep.early = false;
    rep.t0 = s.t;
    return "sing";
  }
  /** A false start (a cough, under 0.8 s) followed by silence: wait for the next onset. */
  function restart(rep) {
    Object.assign(rep, newRep(rep.midi, true));
    return "reset";
  }
  /**
   * One microphone sample { t (s), dtMs, midi | null, db, f2 | null,
   * bal | null, processed } for the breath being sung. Returns "wait",
   * "early", "sing", "reset" or "end".
   */
  function repFeed(rep, s) {
    if (!rep.started) {
      const ev = repStart(rep, s);
      if (ev !== "sing") return ev;
    }
    if (s.processed) rep.processed = true;
    rep.frames.push(s);
    if (voiced(s)) {
      rep.voicedMs += dtOf(s);
      rep.gapMs = 0;
      rep.lastVoiced = s.t;
    } else rep.gapMs += dtOf(s);
    if (rep.gapMs >= CFG.endGapMs) return rep.voicedMs >= CFG.minVoicedMs ? "end" : restart(rep);
    return s.t - rep.t0 >= CFG.maxRepSec ? "end" : "sing";
  }

  /* —— What one breath measured —— */

  /** A frame's place between I and A on one measure: ln F2, or the balance in dB (both fall as the vowel opens). */
  function coordOf(f, key) {
    if (key === "f2") return f.f2 > 0 ? Math.log(f.f2) : null;
    return finite(f.bal) ? f.bal : null;
  }
  /** The breath's own I (its first 400 ms) and A (its last 400 ms) on one measure, or null. */
  function endsOn(rep, key) {
    if (rep.t0 == null || rep.lastVoiced == null) return null;
    const r = rep.frames.filter((f) => voiced(f) && coordOf(f, key) != null);
    const head = r.filter((f) => f.t < rep.t0 + CFG.headSec);
    const tail = r.filter((f) => f.t > rep.lastVoiced - CFG.tailSec);
    if (head.length < CFG.minReadings || tail.length < CFG.minReadings) return null;
    const vi = S.median(head.map((f) => coordOf(f, key)));
    const va = S.median(tail.map((f) => coordOf(f, key)));
    // The level of the A's end over the I's, for the balance's loudness tilt
    const dbStep = S.median(tail.map((f) => f.db)) - S.median(head.map((f) => f.db));
    return { key, readings: r, vi, va, sep: vi - va, dbStep: finite(dbStep) ? dbStep : 0 };
  }
  /** The formants where they can be read, else the balance; null when neither was heard at both ends. */
  function readVowel(rep) {
    return endsOn(rep, "f2") || endsOn(rep, "bal");
  }
  /**
   * Whether the opening can be judged at all. F2 hardly moves with loudness,
   * so it is judged whatever the gain. The balance falls about 1 dB per dB
   * softer with no vowel change, and only a trusted level can take that out:
   * the browser's automatic gain evens the level but not the spectrum's tilt,
   * so there an I that just fades reads like an opening. A balance reading
   * under automatic gain is neither credited nor held against the learner.
   */
  function canJudge(read, levelJudged) {
    return !!read && (read.key === "f2" || levelJudged);
  }
  /**
   * Whether the vowel opened (a reading canJudge accepts). The balance's A,
   * when quieter than the I, must fall further than its quietness alone would
   * make it fall. A louder A already works against it.
   */
  function openEnough(read) {
    if (read.key === "f2") return read.sep >= CFG.f2OpenLog;
    const quieter = Math.min(0, read.dbStep);
    return read.sep + CFG.balPerDb * quieter >= CFG.balOpenDb;
  }
  /** How far a frame is from the breath's I to its A, 0–1 (null without a reading). */
  function progressOf(read, f) {
    const c = coordOf(f, read.key);
    return c == null || !(read.sep > 0) ? null : S.clamp((read.vi - c) / read.sep, 0, 1);
  }
  /** The change: the first frame at least half way from I to A that stays there for 100 ms. */
  function findChange(read) {
    const r = read.readings;
    for (let k = 0; k < r.length; k++) {
      const p = progressOf(read, r[k]);
      if (p == null || p < 0.5) continue;
      const run = r.filter((f) => f.t >= r[k].t && f.t < r[k].t + CFG.runSec).map((f) => progressOf(read, f));
      if (run.length >= CFG.minReadings && S.median(run) >= 0.5) return r[k].t;
    }
    return null;
  }
  function windowOf(rep, a, b) {
    return rep.frames.filter((f) => voiced(f) && f.t >= a && f.t < b);
  }
  /**
   * The pitch 300 ms before the change against 300 ms after it (150 ms each
   * side skipped: the glide itself), and the level before against the first
   * 600 ms of the A. Null when either side is too short to read.
   */
  function pitchLevelAt(rep, at) {
    const before = windowOf(rep, at - CFG.skipSec - CFG.pitchWinSec, at - CFG.skipSec);
    const afterP = windowOf(rep, at + CFG.skipSec, at + CFG.skipSec + CFG.pitchWinSec);
    const afterL = windowOf(rep, at + CFG.skipSec, at + CFG.skipSec + CFG.levelWinSec);
    if (before.length < CFG.minReadings || afterP.length < CFG.minReadings) return null;
    const p = S.transitionFacts(before, afterP);
    return {
      centsBefore: Math.round(centsTo(S.median(before.map((f) => f.midi)), rep.midi)),
      centsAfter: Math.round(centsTo(S.median(afterP.map((f) => f.midi)), rep.midi)),
      blipCents: Math.round(foldCents(p.blipCents)),
      stepDb: S.transitionFacts(before, afterL).stepDb
    };
  }
  function judged(pl, levelJudged) {
    return {
      inTune: Math.abs(pl.centsBefore) <= CFG.tolCents && Math.abs(pl.centsAfter) <= CFG.tolCents,
      jump: Math.abs(pl.blipCents) > CFG.blipOkCents,
      pushed: levelJudged && pl.stepDb != null && pl.stepDb > CFG.pushDb
    };
  }
  /** The breath's own I and A ends, in readable units. */
  function endsFacts(read) {
    return read.key === "f2"
      ? { f2i: Math.round(Math.exp(read.vi)), f2a: Math.round(Math.exp(read.va)) }
      : { balI: round1(read.vi), balA: round1(read.va) };
  }
  /** The first thing that kept a breath from counting (the I off the note before a jump, a jump before the A drifting). */
  function verdict(f) {
    if (!f.measure) return "unread";
    if (!f.judgeable) return "autoGain";
    if (!f.found) return "noOpen";
    if (!f.readable) return "short";
    if (Math.abs(f.centsBefore) > CFG.tolCents) return "offNote";
    if (f.jump) return "jump";
    if (!f.inTune) return "offNote";
    return f.pushed ? "pushed" : "clean";
  }
  /**
   * Everything one breath measured. clean: the vowel opened, the I and the A
   * sat on the note, the pitch moved ≤ 35¢ across the change, and the A came
   * out ≤ 6 dB over the I (or the level could not be compared). autoGain: the
   * balance was the only reading and the level was not trusted (canJudge).
   */
  function repFacts(rep, idx) {
    const read = readVowel(rep);
    const levelJudged = !rep.processed;
    const judgeable = canJudge(read, levelJudged);
    const out = { idx, midi: rep.midi, voicedSec: round1(rep.voicedMs / 1000), measure: read ? read.key : null, judgeable, found: judgeable && openEnough(read), levelJudged, readable: false };
    if (read) Object.assign(out, endsFacts(read));
    const at = out.found ? findChange(read) : null;
    const pl = at == null ? null : pitchLevelAt(rep, at);
    if (pl) Object.assign(out, pl, judged(pl, out.levelJudged), { at, readable: true });
    out.reason = verdict(out);
    out.clean = out.reason === "clean";
    return out;
  }

  /* —— One pass on your own: the three notes —— */

  function newPass(seq) {
    return { seq: seq.slice(), idx: 0, rep: newRep(seq[0], false), reps: [], done: false };
  }
  function passListen(pass, s) {
    if (!pass.done) repListen(pass.rep, s);
  }
  function closeRep(pass) {
    pass.reps.push(repFacts(pass.rep, pass.idx));
    pass.idx += 1;
    pass.done = pass.idx >= pass.seq.length;
    pass.rep = newRep(pass.seq[Math.min(pass.idx, pass.seq.length - 1)], false);
  }
  /** One sample after the note has gone quiet. Returns repFeed's event, "end" (a breath was read) or "done". */
  function passFeed(pass, s) {
    if (pass.done) return "done";
    const ev = repFeed(pass.rep, s);
    if (ev !== "end") return ev;
    closeRep(pass);
    return pass.done ? "done" : "end";
  }
  /** Next or Stop during a breath: one sung long enough is read, a shorter one is dropped. */
  function passClose(pass) {
    if (!pass.done && pass.rep.started && pass.rep.voicedMs >= CFG.minVoicedMs) closeRep(pass);
    pass.done = true;
  }
  function count(list, key) {
    return list.filter((r) => r[key]).length;
  }
  function passSummary(pass) {
    const reps = pass.reps.slice();
    return {
      total: pass.seq.length,
      sung: reps.length,
      // Read: the opening could be judged (an autoGain breath is not a measured miss)
      read: count(reps, "judgeable"),
      clean: count(reps, "clean"),
      jumps: reps.filter((r) => r.reason === "jump").length,
      pushed: count(reps, "pushed"),
      levelJudged: reps.every((r) => r.levelJudged),
      reps
    };
  }
  /** The learner's own A from the latest breath that opened, for the live picture's 100 %. */
  function lastAOf(reps, prev) {
    const r = (reps || []).filter((x) => x.found).pop();
    if (!r) return prev || null;
    return { f2: r.f2a || null, bal: finite(r.balA) ? r.balA : null };
  }
  /**
   * What Stop writes: the clean openings heard on your own, summed over the
   * passes, once any breath's opening could be judged there, and the effort the
   * learner gave. Never the "same space" scale: that is the learner's own.
   */
  function stopPatches(passes, selfPatch) {
    const out = {};
    const list = passes || [];
    const read = list.reduce((s, p) => s + (p.read || 0), 0);
    if (read > 0) out.cleanOpens = list.reduce((s, p) => s + (p.clean || 0), 0);
    if (selfPatch && finite(selfPatch.effort)) out.effort = selfPatch.effort;
    return out;
  }

  /* —— The live picture (steps 2 and 3, never scored) —— */

  function liveBalance(recent, head, lastA) {
    const b = S.median(recent.map((f) => f.bal));
    const bi = S.median(head.map((f) => f.bal));
    if (b == null || bi == null || !lastA || !finite(lastA.bal) || bi - lastA.bal < CFG.balOpenDb) return null;
    return S.clamp((bi - b) / (bi - lastA.bal), 0, 1);
  }
  /**
   * How far the vowel has opened, 0–1, from the breath's frames so far: F2
   * against the learner's own first 400 ms of I (fallback: a typical I) and
   * their last A (fallback: a typical A). Null when it cannot be read.
   */
  function liveProgress(frames, lastA) {
    const v = (frames || []).filter(voiced);
    if (v.length < CFG.minReadings) return null;
    const head = v.filter((f) => f.t < v[0].t + CFG.headSec);
    const recent = v.slice(-6);
    const f2 = S.median(recent.map((f) => f.f2));
    if (f2 == null) return liveBalance(recent, head, lastA);
    const own = head.filter((f) => f.f2 > 0);
    const f2i = own.length >= CFG.minReadings ? S.median(own.map((f) => f.f2)) : S.FORMANTS.i[1];
    const f2a = lastA && lastA.f2 > 0 ? lastA.f2 : S.FORMANTS.a[1];
    return S.vowelProgress(f2, f2i, f2a);
  }

  const Logic = (global.VTClassLogic = global.VTClassLogic || {});
  Logic.vowelBridge = Object.freeze({
    CFG,
    foldCents,
    sequence,
    demoEvents,
    guideEvents,
    cueEvents,
    repAt,
    balanceOf,
    readGate,
    newRep,
    repListen,
    repFeed,
    readVowel,
    findChange,
    repFacts,
    newPass,
    passListen,
    passFeed,
    passClose,
    passSummary,
    lastAOf,
    stopPatches,
    liveProgress
  });

  /* ——————————————————————— Browser side ——————————————————————— */

  if (typeof document === "undefined") return;
  const K = global.VTClassKit;
  const R = global.VTPracticeModes;
  if (!K || !R || typeof R.register !== "function") return;
  const L = K.L;
  const MK = K.MK;
  const X = Logic.vowelBridge;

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

  function seqOf(st) {
    return X.sequence(st.shift);
  }
  const SOL = ["Do", "Do♯", "Re", "Re♯", "Mi", "Fa", "Fa♯", "Sol", "Sol♯", "La", "La♯", "Si"];
  const LET = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  /**
   * "Do3" / "C3" (fixed Do, as the picture names it), as [es, en]. A text
   * that holds a name is built from both halves and passed to L() whole, so
   * relabel() after a language switch swaps it with no Spanish name left in
   * English (or the other way round).
   */
  function namePair(midi) {
    const r = Math.round(midi);
    const pc = ((r % 12) + 12) % 12;
    const oct = Math.floor(r / 12) - 1;
    return [`${SOL[pc]}${oct}`, `${LET[pc]}${oct}`];
  }
  /** A note's name in the page's language, recorded as a pair. */
  function nameOf(midi) {
    return L(...namePair(midi));
  }
  function displayOf(st) {
    const seq = seqOf(st);
    return { range: { min: Math.min(...seq) - 3, max: Math.max(...seq) + 3, pad: 1.5, minSpan: 10 }, lanes: seq.map((midi) => ({ midi })) };
  }
  function planSec(st) {
    const P = global.VTPiano;
    return st.plan && P && P.ctx ? P.ctx.currentTime - st.plan.t0 : null;
  }
  function resKit() {
    const V = global.VTViz;
    return (V && V.scenes && V.scenes.resonanceKit) || null;
  }
  function signed(n) {
    const v = Math.round(n);
    return `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v)}`;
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
    const pv = MK.pzHighway();
    if (pv && pv.setNoteQueue) pv.setNoteQueue(null);
    chips(st);
  }
  /** A breath's chip after it was read: ✓ when clean, else the one number that kept it from counting. */
  function chipWord(r) {
    if (r.reason === "jump") return `${signed(r.blipCents)}¢`;
    if (r.reason === "pushed") return `${signed(r.stepDb)} dB`;
    if (r.reason === "offNote") return `${signed(Math.abs(r.centsBefore) > CFG.tolCents ? r.centsBefore : r.centsAfter)}¢`;
    return r.reason === "noOpen" ? "I" : "?";
  }
  /** The note chips: "Do3 I→A", then ✓ or what happened once a breath on your own was read. */
  function chips(st) {
    if (!st.viz) return;
    const reps = st.stage >= 2 && st.pass ? st.pass.reps : [];
    st.viz.steps = seqOf(st).map((m, k) => {
      const r = reps[k];
      const n = nameOf(m);
      if (!r) return { label: `${n} I→A`, short: n, done: false };
      return r.clean ? { label: n, short: n, done: true } : { label: `${n} ${chipWord(r)}`, short: n, done: false };
    });
  }
  /** Point the lane and the engine target at note k. */
  function aim(mode, frame, k) {
    const st = mode.state;
    const seq = seqOf(st);
    const i = Math.max(0, Math.min(seq.length - 1, k));
    const midi = seq[i];
    // The app sounds wantName on its reference button for a mode that owns its target
    st.wantMidi = midi;
    st.wantName = MK.pzKey(midi - 12 * st.shift);
    st.wantFreq = MK.pzHz(midi);
    MK.pzTarget(midi, frame, nameOf(midi));
    if (st.viz) st.viz.i = i;
  }
  function trace(st, frame, now) {
    if (!st.trace) return;
    const f = frame && frame.rawFreq;
    st.trace.push(now, f && frame.sounding !== false ? S.hzToMidi(f) : null, null, 0);
  }

  /** The vowel features of a voiced frame, read from its samples during the callback (frame.buf is not kept). */
  function readVowelOf(st, frame, s) {
    const gate = X.readGate(s, frame && frame.rawFreq, S.median(st.levels));
    if (voiced(s)) {
      st.levels.push(s.db);
      if (st.levels.length > 300) st.levels.shift();
    }
    const RK = resKit();
    if (gate === "none" || !RK || !frame.buf) return;
    const sr = frame.sampleRate || 48000;
    if (gate === "both") {
      const f = RK.formants(frame.buf, sr);
      if (f) s.f2 = f.f2;
    }
    s.bal = X.balanceOf(RK.powerSpectrum(frame.buf), sr);
  }
  /** A frame as a breath reads it: pitch and level before the MIC slider (K.sampleOf), plus dt, AGC and the vowel. */
  function sampleOf(st, frame, now, vowel) {
    const s = K.sampleOf(frame, now);
    if (frame && frame.sounding === false) s.midi = null;
    s.dtMs = frame && frame.dtMs;
    s.processed = !K.levelTrusted(frame);
    s.f2 = null;
    s.bal = null;
    if (vowel) readVowelOf(st, frame, s);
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
   * kit keeps a cut plan cut, so a demo the learner never heard does not
   * move the lesson on.
   */
  function soundState(st) {
    if (st.pending) return "wait";
    if (st.noSound) return "none";
    return K.planState(st.plan);
  }

  /* —— The three steps the mode owns —— */

  /** Steps 1 and 2: which note and which vowel the guide is on, by the audio clock. */
  function follow(mode, frame, lead) {
    const st = mode.state;
    const pos = X.repAt(planSec(st), lead, CFG.notes.length);
    st.follow = pos;
    if (pos.k >= 0 && pos.k < CFG.notes.length) aim(mode, frame, pos.k);
  }

  const demo = {
    enter() {
      const st = this.state;
      st.follow = null;
      st.openNow = null;
      if (st.viz) st.viz.dim = true;
      aim(this, null, 0);
      startPlan(this, X.demoEvents(seqOf(st)));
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
      // The tap answers at once (the cue may still say the demo was cut)
      paint(this, performance.now(), true);
    },
    leave() {
      hush(this.state);
      this.state.follow = null;
    }
  };

  const together = {
    enter() {
      const st = this.state;
      st.follow = null;
      st.along = X.newRep(seqOf(st)[0], true);
      st.openNow = null;
      if (st.viz) st.viz.dim = false;
      aim(this, null, 0);
      startPlan(this, X.guideEvents(seqOf(st)));
    },
    frame(frame, now) {
      const st = this.state;
      // No bleed probe here: the learner sings now, so a pitch in the mic is theirs too
      const ps = soundState(st);
      if (ps === "done") return "next";
      if (ps === "playing") follow(this, frame, CFG.leadSec);
      alongFrame(st, frame, now);
      return undefined;
    },
    replay() {
      hush(this.state);
      together.enter.call(this);
      paint(this, performance.now(), true);
    },
    leave() {
      const st = this.state;
      hush(st);
      st.follow = null;
      st.along = null;
      st.openNow = null;
    }
  };

  /** Step 2's live reading: the same breath logic, never scored, only for the picture. */
  function alongFrame(st, frame, now) {
    if (!st.along) return;
    const ev = X.repFeed(st.along, sampleOf(st, frame, now, true));
    if (ev === "end" || ev === "reset") st.along = X.newRep(st.along.midi, true);
    st.openNow = st.along.started ? X.liveProgress(st.along.frames, st.lastA) : null;
  }

  const solo = {
    enter() {
      const st = this.state;
      st.pass = X.newPass(seqOf(st));
      st.lastRep = null;
      // The level the reading window hangs from is the learner's own, from
      // here on: in step 2 the guide may have been in the microphone
      st.levels = [];
      st.openNow = null;
      st.soloListening = true;
      if (st.viz) {
        st.viz.dim = false;
        st.viz.marks = [];
      }
      aim(this, null, 0);
      cueRep(this);
    },
    frame(frame, now) {
      return soloFrame(this, frame, now);
    },
    replay() {
      const st = this.state;
      hush(st);
      if (!st.pass || st.pass.done) return;
      st.pass.rep = X.newRep(st.pass.rep.midi, false);
      cueRep(this);
      paint(this, performance.now(), true);
    },
    leave() {
      hush(this.state);
      finishPass(this);
    }
  };

  /** The note of the breath to come, once on the piano; the gate stays shut while it (and its tail) sounds. */
  function cueRep(mode) {
    const st = mode.state;
    st.soloListening = true;
    st.openNow = null;
    startPlan(mode, X.cueEvents(st.pass.rep.midi));
  }
  /**
   * Step 3. While the note (or any reference) sounds, a frame only tells
   * whether the learner is quiet: the speaker may be in the microphone. Then
   * each frame walks the breath; a breath read moves to the next note.
   */
  function soloFrame(mode, frame, now) {
    const st = mode.state;
    const pass = st.pass;
    if (!pass || pass.finished) return undefined;
    const ps = soundState(st);
    st.soloListening = ps === "wait" || ps === "playing" || K.refSounding();
    aim(mode, frame, Math.min(pass.idx, pass.seq.length - 1));
    if (st.soloListening) {
      X.passListen(pass, sampleOf(st, frame, now, false));
      return undefined;
    }
    const ev = X.passFeed(pass, sampleOf(st, frame, now, true));
    st.openNow = pass.rep.started ? X.liveProgress(pass.rep.frames, st.lastA) : null;
    if (ev === "end" || ev === "done") repRead(st);
    if (ev === "done") {
      finishPass(mode);
      return "next";
    }
    if (ev === "end") cueRep(mode);
    return undefined;
  }
  /** A breath was read: learn the learner's A, put a check on the lane where a clean one opened. */
  function repRead(st) {
    const r = st.pass.reps[st.pass.reps.length - 1];
    if (!r) return;
    st.lastRep = r;
    st.lastA = X.lastAOf([r], st.lastA);
    if (!st.viz || !r.clean) return;
    // On the note's lane at the moment of the change, with the pitch move across it
    st.viz.marks.push({ t: r.at * 1000, m: r.midi, idx: r.idx, res: { cents: r.blipCents } });
    if (st.viz.marks.length > 20) st.viz.marks.shift();
  }
  /** Close the pass on your own (complete, cut by Next or by Stop) and keep what it measured. */
  function finishPass(mode) {
    const st = mode.state;
    const pass = st.pass;
    if (!pass || pass.finished) return;
    pass.finished = true;
    const before = pass.reps.length;
    X.passClose(pass);
    if (pass.reps.length > before) repRead(st);
    st.openNow = null;
    if (!pass.reps.length) return;
    const sum = X.passSummary(pass);
    st.passes.push(sum);
    st.lastPass = sum;
  }

  /* —— Words —— */

  function soundTrouble(ps) {
    if (ps === "none") return L("La guía no suena: toca ▶ Escuchar otra vez o pasa al siguiente paso.", "The guide is not sounding: tap ▶ Listen again or go to the next step.");
    if (ps === "cut") return L("La guía se cortó: toca ▶ Escuchar otra vez.", "The guide was cut off: tap ▶ Listen again.");
    return null;
  }
  function demoCue(st) {
    return (
      soundTrouble(soundState(st)) ||
      L("Escucha: la guía canta I y la abre a A en la misma nota, sin subir el volumen. Tú todavía no cantas.", "Listen: the guide sings I and opens it to A on the same note, no louder. Don't sing yet.")
    );
  }
  function togetherCue(st) {
    const ps = soundState(st);
    const trouble = soundTrouble(ps);
    if (trouble) return trouble;
    if (ps === "wait" || !st.follow || st.follow.phase === "lead") {
      const [es, en] = namePair(seqOf(st)[0]);
      return L(`Prepárate: tu primera nota es ${es}…`, `Get ready: your first note is ${en}…`);
    }
    // One line for the whole step: the I/A moment is on the lanes, not read aloud
    return L("Canta I-A con la guía, una respiración por nota. Aquí nada puntúa.", "Sing I-A with the guide, one breath per note. Nothing is scored here.");
  }
  function soloCue(st) {
    const pass = st.pass;
    if (!pass) return "";
    if (pass.done) return L("Listo: tus aperturas, abajo.", "Done: your openings are below.");
    const [es, en] = namePair(pass.rep.midi);
    if (st.soloListening) return L(`Escucha tu nota, ${es}, y empieza cuando termine.`, `Listen to your note, ${en}, and start when it ends.`);
    const ps = soundState(st);
    // The note failed before this breath: say so, but never over a breath being sung
    if ((ps === "none" || ps === "cut") && !pass.rep.started) return L(`La nota no sonó o se cortó: toca ▶ Escuchar otra vez, o canta I-A en ${es} igual.`, `The note did not play or was cut off: tap ▶ Listen again, or sing I-A on ${en} anyway.`);
    if (pass.rep.early) return L("Empieza después de la nota del piano: así la app te oye solo a ti.", "Start after the piano note, so the app hears only you.");
    return L(`Tú solo: I en ${es} y ábrela a A, en una respiración.`, `On your own: I on ${en}, then open it to A, in one breath.`);
  }
  function doneCue(st) {
    const p = st.lastPass;
    if (!p) return L("No se oyó ninguna I-A tuya. Puedes repetir el paso 3 o decir cómo te sentiste.", "No I-A of yours was heard. You can repeat step 3 or say how it felt.");
    // Sung, but no opening could be judged ("unread", "autoGain"): not "0 of 3 clean"
    if (!p.read) return L("Se te oyó, pero la apertura de la vocal no se pudo leer: abajo dice por qué.", "You were heard, but the vowel's opening could not be read: the reason is below.");
    return L(
      `Tu pasada: ${p.clean} de ${p.total} aperturas limpias (misma nota, sin salto ni volumen de más).`,
      `Your pass: ${p.clean} of ${p.total} clean openings (same note, no jump, no extra volume).`
    );
  }
  function cueFor(st) {
    if (st.stage === 0) return demoCue(st);
    if (st.stage === 1) return togetherCue(st);
    if (st.stage === 2) return soloCue(st);
    return doneCue(st);
  }
  function openWords(st) {
    const p = st.openNow;
    if (p == null) return null;
    const pc = Math.round(p * 100);
    return [L(`vocal abierta ${pc} % (aprox.)`, `vowel open ${pc}% (approx.)`), `${pc} %`];
  }
  /**
   * Steps 1 and 2 when the guide failed: said on the picture too, which stays
   * in view when the cue line above it has scrolled under the page's header.
   */
  function troubleHead(st) {
    const ps = soundState(st);
    if (ps === "cut") return [L("Se cortó: toca ▶ Escuchar otra vez", "Cut off: tap ▶ Listen again"), L("Se cortó", "Cut off")];
    if (ps === "none") return [L("Sin sonido: toca ▶ Escuchar otra vez", "No sound: tap ▶ Listen again"), L("Sin sonido", "No sound")];
    return null;
  }
  /** Step 3's word on the picture: what to do now (wait for the note, start, or how far the vowel opened). */
  function soloRight(st) {
    if (st.soloListening) return [L("escucha la nota", "listen to the note"), L("escucha", "listen")];
    if (st.pass && st.pass.rep.early) return [L("empieza tras la nota", "start after the note"), L("espera", "wait")];
    return openWords(st) || [L("se mide", "measured")];
  }
  /** Step 4's header: the pass in a few words (the full sentence is the cue line). */
  function doneHead(st) {
    const p = st.lastPass;
    if (!p || !p.read) return [L("¿Cómo fue?", "How was it?")];
    return [L(`Tu pasada: ${p.clean} de ${p.total} limpias`, `Your pass: ${p.clean} of ${p.total} clean`), `${p.clean}/${p.total} ✓`];
  }
  /** The picture's header: the step, the note, and (live) how far the vowel has opened. */
  function headFor(st) {
    const k = st.viz ? st.viz.i : 0;
    const [es, en] = namePair(seqOf(st)[k]);
    if (st.stage === 0) return [troubleHead(st) || [L(`Escucha · ${es}`, `Listen · ${en}`)], [L("no se mide", "not measured")]];
    if (st.stage === 1) {
      const v = st.follow && st.follow.phase === "a" ? "A" : "I";
      return [troubleHead(st) || [L(`Juntos · ${es} · ${v}`, `Together · ${en} · ${v}`)], openWords(st) || [L("con la guía · no se mide", "with the guide · not measured"), L("no se mide", "not measured")]];
    }
    if (st.stage === 2) {
      // The breath to come, as the cue line names it (the lane follows on the next frame)
      const m = st.pass && !st.pass.done ? namePair(st.pass.rep.midi) : [es, en];
      return [[L(`Tú solo · ${m[0]}`, `On your own · ${m[1]}`)], soloRight(st)];
    }
    return [doneHead(st), [""]];
  }

  /** One breath's result, short enough for a phone row. */
  function repWords(r) {
    if (!r) return "—";
    if (r.clean) return r.levelJudged ? L(`✓ limpia · ${signed(r.blipCents)}¢ · ${signed(r.stepDb)} dB`, `✓ clean · ${signed(r.blipCents)}¢ · ${signed(r.stepDb)} dB`) : L(`✓ limpia · ${signed(r.blipCents)}¢`, `✓ clean · ${signed(r.blipCents)}¢`);
    if (r.reason === "jump") return L(`salto de ${signed(r.blipCents)}¢`, `pitch jump ${signed(r.blipCents)}¢`);
    if (r.reason === "pushed") return L(`A ${signed(r.stepDb)} dB más fuerte`, `A ${signed(r.stepDb)} dB louder`);
    if (r.reason === "offNote") return L("fuera de la nota", "off the note");
    if (r.reason === "noOpen") return L("sin apertura a A", "no opening to A");
    if (r.reason === "autoGain") return L("no legible (volumen automático)", "not readable (automatic volume)");
    return r.reason === "short" ? L("muy corta", "too short") : L("vocal no legible", "vowel not readable");
  }
  /** What to do about the last breath (or the level that could not be compared). */
  function adviceFor(r) {
    const t = {
      jump: () => L(`La afinación se movió ${signed(r.blipCents)}¢ al abrir: abre la mandíbula más despacio y deja la nota quieta.`, `The pitch moved ${signed(r.blipCents)}¢ as you opened: open the jaw more slowly and keep the note still.`),
      pushed: () => L(`Aprox.: la A salió ${signed(r.stepDb)} dB sobre la I; una A suena por sí sola unos 4–5 dB más. Abre el espacio, no el volumen.`, `Approx.: the A came out ${signed(r.stepDb)} dB over the I; an A is about 4–5 dB louder on its own. Open the space, not the volume.`),
      offNote: () => L("La nota se alejó: escucha la nota del piano y empieza justo en ella.", "The pitch left the note: listen to the piano's note and start right on it."),
      noOpen: () => L("No se oyó el cambio de I a A: canta I y, sin cortar el sonido, ábrela a A.", "No change from I to A was heard: sing I and, without stopping the sound, open it to A."),
      short: () => L("Muy corta para leer: sostén la I un segundo y luego la A.", "Too short to read: hold the I about a second, then the A."),
      unread: () => L("No se pudo leer la vocal (micrófono de banda estrecha o sonido muy bajo).", "The vowel could not be read (a narrow-band mic, or a very quiet sound)."),
      // Says the level line's point itself: noteText leaves that line out here
      autoGain: () =>
        L(
          "El micrófono ajusta el volumen por su cuenta. En esta nota la apertura solo se puede medir por el brillo de la voz, que también cambia con el volumen: con el volumen automático no se puede juzgar y no se cuenta.",
          "The mic adjusts the volume by itself. On this note the opening can only be measured from the voice's brightness, which also changes with volume: with automatic volume it cannot be judged and is not counted."
        )
    };
    return t[r.reason] ? t[r.reason]() : "";
  }
  function levelLine() {
    return L("El micrófono ajusta el volumen por su cuenta aquí, así que el nivel no se compara.", "The mic adjusts the volume itself here, so the level is not compared.");
  }
  function noteText(mode) {
    const st = mode.state;
    if (st.stage === 1 && K.bleedHeard(st)) return L("El micrófono oye también la guía: con auriculares la lectura en vivo es solo tuya.", "The microphone hears the guide too: with headphones the live reading is yours alone.");
    const r = st.stage >= 2 ? st.lastRep : null;
    if (!r) return "";
    return [adviceFor(r), r.levelJudged || r.reason === "autoGain" ? "" : levelLine()].filter(Boolean).join(" ");
  }
  /** The three rows (one per note) and the advice under them. */
  function showFacts(mode) {
    const st = mode.state;
    const box = mode.$("[data-vb-facts]");
    const reps = st.pass ? st.pass.reps : [];
    if (box) {
      box.hidden = !(st.stage >= 2 && reps.length);
      // While singing on your own only the last breath's row shows: three rows
      // squeezed the pitch picture to a sliver on a landscape phone
      const only = st.stage === 2 && !st.stopped ? reps.length - 1 : -1;
      seqOf(st).forEach((m, k) => {
        const row = box.querySelector(`[data-vb-row="${k}"]`);
        if (row) row.hidden = only >= 0 && k !== only;
        const name = box.querySelector(`[data-vb-row="${k}"] [data-vb-name]`);
        const val = box.querySelector(`[data-vb-row="${k}"] [data-vb-v]`);
        // A breath already read keeps the note it was sung on (the octave may have moved since)
        const n = nameOf(reps[k] ? reps[k].midi : m);
        if (name && name.textContent !== n) name.textContent = n;
        const t = repWords(reps[k]);
        if (val && val.textContent !== t) val.textContent = t;
      });
    }
    const note = mode.$("[data-vb-note]");
    if (!note) return;
    const t = noteText(mode);
    note.hidden = !t;
    if (note.textContent !== t) note.textContent = t;
  }
  function againLabel(st) {
    const [es, en] = namePair(seqOf(st)[0]);
    return L(`▶ Otra pasada desde ${es}`, `▶ Another pass from ${en}`);
  }
  function showAgain(mode) {
    const st = mode.state;
    const b = mode.$("[data-vb-again]");
    if (!b) return;
    b.hidden = !(st.live && !st.stopped && st.stage === 3);
    if (!b.hidden && b.textContent !== againLabel(st)) b.textContent = againLabel(st);
  }
  /** Words and picture, refreshed a few times a second (in the language the page is in now). */
  function paint(mode, now, force) {
    const st = mode.state;
    // A new step paints at once (the kit just emptied its cue); otherwise a few times a second
    if (!force && st.paintStage === st.stage && now - (st.paintAt || 0) < 120) return;
    st.paintAt = now;
    st.paintStage = st.stage;
    K.setCue(mode, cueFor(st));
    showFacts(mode);
    showAgain(mode);
    if (!st.viz) return;
    chips(st);
    const [head, right] = headFor(st);
    st.viz.head = head[0];
    st.viz.headAlt = head.slice(1);
    st.viz.right = right[0];
    st.viz.rightAlt = right.slice(1);
    st.viz.frac = st.stage === 1 || st.stage === 2 ? st.openNow : null;
    st.viz.headColor = st.stage === 3 && st.lastPass ? global.VTViz?.C?.done || null : null;
  }

  /* —— The octave moved (auto range or ±): same step, new notes —— */

  function checkShift(mode) {
    const st = mode.state;
    if (!st.kit || !st.live) return;
    const sh = st.kit.octaveShift();
    if (sh === st.shift) return;
    st.shift = sh;
    const pv = MK.pzHighway();
    if (pv && pv.setDisplay) pv.setDisplay(displayOf(st));
    if (st.stage < 2) st.lesson.go(st.stage);
    else if (st.stage === 2) shiftSolo(mode);
    chips(st);
  }
  /**
   * Step 3 under way: with no breath read yet it starts again in the new
   * octave. Otherwise later notes follow the new octave; a breath already
   * started keeps its note, and one not started yet hears its note again in
   * the new octave (the old one may still be ringing).
   */
  function shiftSolo(mode) {
    const st = mode.state;
    const pass = st.pass;
    if (!pass || pass.done) return;
    if (!pass.reps.length) {
      st.lesson.go(2);
      return;
    }
    const seq = seqOf(st);
    pass.seq = seq.slice();
    if (pass.rep.started) return;
    pass.rep.midi = seq[Math.min(pass.idx, seq.length - 1)];
    solo.replay.call(mode);
  }

  /* —— After Stop —— */

  function totals(st) {
    return st.passes.reduce((a, p) => ({ clean: a.clean + p.clean, sung: a.sung + p.sung, read: a.read + p.read }), { clean: 0, sung: 0, read: 0 });
  }
  function summaryOf(st) {
    const t = totals(st);
    if (!t.read && t.sung) return L("Se te oyó, pero la apertura de la vocal no se pudo leer", "You were heard, but the vowel's opening could not be read");
    if (!t.read) return L("Sin I-A tuya medida: el paso 3 es el que se mide", "No I-A of yours was measured: step 3 is the part that is measured");
    return L(`Tú solo: ${t.clean} de ${t.sung} aperturas de I a A limpias (aprox.)`, `On your own: ${t.clean} of ${t.sung} I-to-A openings clean (approx.)`);
  }
  function reviewRows(st) {
    const p = st.lastPass;
    if (!p) return [L("Sin I-A tuya medida: el paso 3 es el que cuenta.", "No I-A of yours was measured: step 3 is the one that counts.")];
    const rows = p.reps.map((r) => `${nameOf(r.midi)} · ${repWords(r)}`);
    if (!p.levelJudged) rows.push(levelLine());
    return rows;
  }
  function review(mode) {
    const st = mode.state;
    if (!st.viz) return;
    chips(st);
    st.viz.head = summaryOf(st);
    st.viz.headAlt = [];
    st.viz.right = "";
    st.viz.rightAlt = [];
    st.viz.dir = null;
    st.viz.frac = null;
    st.viz.headColor = null;
    st.viz.reviewRows = reviewRows(st);
    st.viz.steps = st.viz.steps.map((s) => Object.assign({}, s));
    st.viz.review = true;
  }

  /* —— Before Start —— */

  function idle(mode) {
    const kit = MK.pzKit();
    if (!kit) return;
    const seq = X.sequence(kit.octaveShift());
    const title = L("De I a A en la misma nota, en 4 pasos", "I to A on one note, in 4 steps");
    const line = L(
      "La app oye la nota, el nivel y cuánto se abre la vocal (aprox.); el espacio lo sientes tú. Solo el paso 3 se mide.",
      "The app hears the note, the level and how far the vowel opens (approx.); the space is yours to feel. Only step 3 is measured."
    );
    const stones = seq.map((m) => ({ midi: m, label: `${nameOf(m)} I→A`, short: nameOf(m) }));
    MK.pzIdle(mode, kit.idleCard(title, [line], kit.idleStones(stones)), {
      range: { min: Math.min(...seq) - 3, max: Math.max(...seq) + 5, pad: 0, minSpan: 12 },
      lanes: seq.map((midi) => ({ midi })),
      primaryLane: false,
      chordLanes: false,
      chordBadge: false
    });
  }

  function panelHtml() {
    const rows = [0, 1, 2].map((k) => `<li data-vb-row="${k}"><span data-vb-name>—</span><strong data-vb-v>—</strong></li>`).join("");
    // The advice is not a live region: it changes between breaths of the one
    // measured step, and a screen reader speaking it would reach the mic. The
    // cue above (live) says what to do next; the step-4 line sums it up.
    return `
      <div class="viz-row viz-head"><div class="mode-title">${L("De I a A en la misma nota", "I to A on one note")}</div></div>
      ${K.stagesHtml()}
      <ul class="cls-facts" data-vb-facts aria-label="${L("Tus aperturas, tú solo", "Your openings, on your own")}" hidden>${rows}</ul>
      <p class="cls-note" data-vb-note hidden></p>
      ${K.selfAssessHtml()}`;
  }
  /** "Another pass" sits in the kit's button row; at step 4 it starts step 3 again. */
  function addAgain(mode) {
    const st = mode.state;
    const row = mode.$(".cls-row");
    if (!row) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-sm cls-btn";
    b.dataset.vbAgain = "";
    b.hidden = true;
    b.textContent = againLabel(st);
    row.appendChild(b);
    b.addEventListener("click", () => {
      if (!st.live || st.stopped || st.stage !== 3) return;
      K.unlockInTap();
      st.lesson.go(2);
      paint(mode, performance.now(), true);
    });
  }

  R.register("vowelBridge", {
    render() {
      const st = this.state;
      st.shift = 0;
      st.passes = [];
      st.lastPass = null;
      st.lastA = null;
      st.levels = [];
      this.hud.innerHTML = panelHtml();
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
      const patches = X.stopPatches(st.passes, K.selfRatePatch(st));
      review(this);
      showFacts(this);
      K.setCue(this, st.lastPass ? doneCue(st) : "");
      showAgain(this);
      // The kit's selfRatePatch above locked the effort chips: the answer
      // was just written to the rating form, the advice stays
      return { patches, summary: summaryOf(st) };
    },
    onUnmount() {
      const st = this.state;
      // Left without a Stop (another exercise opened, or Start remounting the
      // panel): whatever this panel scheduled goes quiet with it
      if (!st.stopped) hush(st);
      st.stopped = true;
      st.reqId = (st.reqId || 0) + 1;
    }
  });
})(typeof window !== "undefined" ? window : globalThis);
