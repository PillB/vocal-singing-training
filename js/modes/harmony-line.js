/**
 * Harmony over a phrase (s33): the app sings the melody, you sing the line a third below it.
 *
 * A class-2 lesson mode (docs/65-CLASS-2-INTERMEDIATE.md) on the shared
 * four-step controller in js/modes/class-kit.js. Three short phrases in
 * C major (the learner's octave moves them), each walked through the steps:
 *
 *   1 · Listen        the demo voice sings the melody on "a" alone, then
 *                     again with the harmony line on the piano. The
 *                     microphone only learns whether the speaker reaches it
 *                     (the kit's bleed probe) and how loud it is there
 *   2 · Together      two count-in beats on your first note; the melody
 *                     (voice) and a soft harmony line (piano) play while you
 *                     sing your line. Your pitch shows live; nothing counts
 *   3 · On your own   your first note and one beat, then the melody alone,
 *                     a little softer: you keep your line. The only step
 *                     measured: each note of your line is in tune when it
 *                     sits within ±40 cents of its note (not octave-folded:
 *                     the same letter an octave away is another line) for at
 *                     least half of the note's window and at least 250 ms.
 *                     Each note where you joined the melody instead (±40
 *                     cents of the melody note, any octave, 250 ms) is
 *                     counted apart: the classic slip
 *   4 · How was it?   after the third phrase, the kit's effort 0–10
 *
 * The melody sounds during step 3 by design, and with echo cancellation off
 * a speaker reaches the microphone. Your harmony notes are safe from that
 * (the melody is a third away, never on your note), but "joined the melody"
 * is not: a frame on the melody's pitch that is no louder than the speaker
 * was in step 1 (+6 dB) is put down to the speaker and dropped. When the
 * probe heard the speaker, the lesson says headphones are needed for a fair
 * count of slips. Every number is an approximate estimate of the sound
 * (pitch and relative level), never of the voice's physiology.
 *
 * The pure decisions sit above the browser guard as VTClassLogic.harmonyLine
 * so tests/node/class-harmony-line.test.mjs runs them without a page.
 */
(function (global) {
  "use strict";
  const S = global.VTClassScoring;
  if (!S) return;

  /* ——————————————————————— Pure decisions ——————————————————————— */

  const MAJOR = [0, 2, 4, 5, 7, 9, 11];
  const CFG = Object.freeze({
    /** C3; the learner's octave moves it by whole octaves. */
    tonic: 48,
    /**
     * Seconds per note. 0.8 s rather than 0.6: the window opens ~0.17 s
     * after each note (output latency plus slack) and singers take about
     * 0.2–0.26 s to settle a harmony interval, so at 0.6 s a correct but
     * human singer would often fall short of the 250 ms in tune.
     */
    note: 0.8,
    /** Two count-in beats before the melody in steps 2 and 3 (one beat = one note). */
    lead: 1.6,
    /** Step 1: the silence between "melody alone" and "melody with your line". */
    gap: 0.8,
    tolCents: 40,
    minHold: 0.25,
    share: 0.5,
    /** Seconds added to the output latency before a note's window opens. */
    slack: 0.15,
    /** Latency above this (a Bluetooth link) is taken as this: the window keeps 0.3 s. */
    maxLatency: 0.35,
    /** A frame this close to the melody (cents, any octave) and this quiet may be the speaker. */
    bleedCents: 25,
    bleedDb: 6,
    /** Frames the speaker's level needs in step 1 before it is trusted. */
    bleedMin: 20,
    resultMs: 4000,
    /** The reference no louder than the voice: softer as the steps go on. */
    voice: Object.freeze({ listen: 0.14, together: 0.12, solo: 0.09 }),
    piano: Object.freeze({ listen: 0.36, together: 0.3, start: 0.3, tick: 0.2 })
  });
  /** Scale degrees (0 = the tonic) of the three melodies: Ode-to-Joy-like steps, then a falling fifth. */
  const PHRASES = Object.freeze([Object.freeze([2, 2, 3, 4, 4, 3, 2, 1]), Object.freeze([0, 0, 1, 2, 2, 1, 1]), Object.freeze([4, 3, 2, 1, 0])]);
  /** The harmony: the scale note two degrees below each melody note (a diatonic third below). */
  const THIRD = -2;

  function finite(x) {
    return typeof x === "number" && Number.isFinite(x);
  }
  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }
  /** Semitones above the tonic of a major-scale degree (−2 = the sixth below). */
  function degSemis(d) {
    const k = ((d % 7) + 7) % 7;
    return 12 * Math.floor(d / 7) + MAJOR[k];
  }
  /** Phrase `i` (wrapped) from `tonic`: { index, melody, harmony (MIDI), n }. */
  function phrase(i, tonic) {
    const k = ((Math.floor(Number(i) || 0) % PHRASES.length) + PHRASES.length) % PHRASES.length;
    const t = finite(tonic) ? tonic : CFG.tonic;
    const degs = PHRASES[k];
    return Object.freeze({
      index: k,
      melody: Object.freeze(degs.map((d) => t + degSemis(d))),
      harmony: Object.freeze(degs.map((d) => t + degSemis(d + THIRD))),
      n: degs.length
    });
  }

  function voiceNote(at, midi, gain) {
    return { at, dur: CFG.note * 0.96, midi, kind: "voice", vowel: "a", gain };
  }
  function pianoNote(at, midi, vel, dur) {
    return { at, dur: dur || CFG.note * 0.9, midi, kind: "piano", vel };
  }
  /** Step 1: the melody alone, a breath, then the melody with the harmony on the piano. */
  function listenEvents(ph) {
    const len = ph.n * CFG.note;
    const second = len + CFG.gap;
    const events = ph.melody.map((m, k) => voiceNote(k * CFG.note, m, CFG.voice.listen));
    ph.melody.forEach((m, k) => events.push(voiceNote(second + k * CFG.note, m, CFG.voice.listen)));
    ph.harmony.forEach((h, k) => events.push(pianoNote(second + k * CFG.note, h, CFG.piano.listen)));
    return { events, second, total: second + len };
  }
  /** Step 2: two soft beats on the first harmony note, then the melody (voice) and the harmony (soft piano). */
  function togetherEvents(ph) {
    const events = [0, CFG.note].map((at) => pianoNote(at, ph.harmony[0], CFG.piano.tick, 0.12));
    ph.melody.forEach((m, k) => events.push(voiceNote(CFG.lead + k * CFG.note, m, CFG.voice.together)));
    ph.harmony.forEach((h, k) => events.push(pianoNote(CFG.lead + k * CFG.note, h, CFG.piano.together)));
    return { events, start: CFG.lead };
  }
  /** Step 3: your first note, one beat, then the melody alone (softer). No harmony sounds. */
  function soloEvents(ph) {
    const events = [pianoNote(0, ph.harmony[0], CFG.piano.start, 0.7), pianoNote(CFG.note, ph.harmony[0], CFG.piano.tick, 0.12)];
    ph.melody.forEach((m, k) => events.push(voiceNote(CFG.lead + k * CFG.note, m, CFG.voice.solo)));
    return { events, start: CFG.lead };
  }

  /** Which note sounds `e` s after the first one (−1 before, between or after). */
  function noteAt(e, n) {
    if (!(e >= 0)) return -1;
    const k = Math.floor(e / CFG.note);
    return k < n ? k : -1;
  }
  /** Step 1's place: { pass: 1 | 2, note } `e` s after its plan started. */
  function listenCursor(e, ph) {
    const second = ph.n * CFG.note + CFG.gap;
    if (e >= second) return { pass: 2, note: noteAt(e - second, ph.n) };
    return { pass: 1, note: noteAt(e, ph.n) };
  }

  /** Seconds from a note's start to its window: the output's own delay (capped) plus slack. */
  function latencyOf(ctx) {
    const c = ctx || {};
    const out = finite(c.outputLatency) ? c.outputLatency : 0;
    const base = finite(c.baseLatency) ? c.baseLatency : 0;
    return clamp(out + base, 0, CFG.maxLatency) + CFG.slack;
  }
  /** Each note's window [t_i + lat, t_i + note] on the audio clock, with its two notes. */
  function windows(ph, startSec, lat) {
    return ph.harmony.map((h, i) => ({
      i,
      a: startSec + i * CFG.note + lat,
      b: startSec + (i + 1) * CFG.note,
      harm: h,
      mel: ph.melody[i]
    }));
  }
  /** Seconds in tune a note needs: half its window, and never less than 250 ms. */
  function need(w) {
    return Math.max(CFG.minHold, CFG.share * (w.b - w.a));
  }
  /** Semitones from `midi` to the nearest octave of `ref` (−6…6). */
  function foldSemis(midi, ref) {
    const d = midi - ref;
    return d - 12 * Math.round(d / 12);
  }
  /**
   * One frame against a note: "harm" (your note, ±40 cents, this octave
   * only), "bleed" (on the melody, any octave, no louder than the speaker
   * was), "melody" (on the melody, any octave), "other", or "none" (no pitch).
   */
  function classify(midi, db, w, floorDb) {
    if (!finite(midi) || !w) return "none";
    if (Math.abs(midi - w.harm) * 100 <= CFG.tolCents) return "harm";
    const dm = Math.abs(foldSemis(midi, w.mel)) * 100;
    if (dm <= CFG.bleedCents && finite(floorDb) && finite(db) && db <= floorDb) return "bleed";
    return dm <= CFG.tolCents ? "melody" : "other";
  }

  /** A take of step 3 for phrase `ph`, its first melody note at `startSec` (audio clock). */
  function newTake(ph, startSec, lat, floorDb) {
    const wins = windows(ph, startSec, lat);
    return {
      wins,
      acc: wins.map(() => ({ harm: 0, melody: 0, other: 0, bleed: 0, cents: [] })),
      floorDb: finite(floorDb) ? floorDb : null,
      prev: null,
      hist: []
    };
  }
  function winIndex(wins, t) {
    for (let k = 0; k < wins.length; k++) if (t >= wins[k].a && t < wins[k].b) return k;
    return -1;
  }
  /** The median of the voiced pitches of the last 120 ms (a detector glitch of a frame or two is ignored). */
  function smooth(take, t, midi) {
    if (!finite(midi)) {
      take.hist.length = 0;
      return null;
    }
    take.hist.push({ t, midi });
    while (take.hist.length > 5 || (take.hist.length && t - take.hist[0].t > 0.12)) take.hist.shift();
    return S.median(take.hist.map((h) => h.midi));
  }
  /**
   * One microphone frame { tc (audio clock s), midi | null, db } into the
   * take: its time since the last frame (at most 50 ms) goes to its note's
   * kind. Returns the note's index, −1 outside every window.
   */
  function feed(take, s) {
    if (!take || !s || !finite(s.tc)) return -1;
    const dt = take.prev == null ? 0 : clamp(s.tc - take.prev, 0, 0.05);
    take.prev = s.tc;
    const midi = smooth(take, s.tc, s.midi);
    const k = winIndex(take.wins, s.tc);
    if (k < 0 || dt <= 0) return k;
    const w = take.wins[k];
    const kind = classify(midi, s.db, w, take.floorDb);
    if (kind === "none") return k;
    const a = take.acc[k];
    a[kind] += dt;
    if (kind !== "bleed" && Math.abs(midi - w.harm) < 1.5 && a.cents.length < 96) a.cents.push(Math.round((midi - w.harm) * 100));
    return k;
  }
  /** A note: "ok" (in tune long enough), "melody" (joined it), "quiet" (too little heard) or "miss". */
  function verdictOf(a, w) {
    if (a.harm >= need(w)) return "ok";
    if (a.melody >= CFG.minHold) return "melody";
    return a.harm + a.melody + a.other < CFG.minHold ? "quiet" : "miss";
  }
  /**
   * The take's result: each note's verdict and median cents, the counts, and
   * "scored", or "unheard" when less than a quarter of the windows held your
   * voice (nothing is counted then, the phrase comes back).
   */
  function judge(take) {
    const notes = take.wins.map((w, i) => {
      const a = take.acc[i];
      const c = S.median(a.cents);
      return { i, harm: w.harm, mel: w.mel, verdict: verdictOf(a, w), inSec: a.harm, melSec: a.melody, bleedSec: a.bleed, cents: c == null ? null : Math.round(c) };
    });
    const count = (v) => notes.filter((n) => n.verdict === v).length;
    const voiced = take.acc.reduce((s, a) => s + a.harm + a.melody + a.other, 0);
    const span = take.wins.reduce((s, w) => s + (w.b - w.a), 0);
    const heard = voiced >= Math.max(2 * CFG.minHold, 0.25 * span);
    return { notes, ok: count("ok"), melody: count("melody"), quiet: count("quiet"), miss: count("miss"), n: notes.length, outcome: heard ? "scored" : "unheard" };
  }

  /** The speaker's level as heard in step 1, +6 dB: below it a frame on the melody may be the speaker. */
  function bleedFloor(dbs) {
    const list = (dbs || []).filter(finite);
    if (list.length < CFG.bleedMin) return null;
    return S.median(list) + CFG.bleedDb;
  }
  /** The take's counts after a phrase (an unheard phrase changes nothing). */
  function tally(t, r) {
    const out = Object.assign({ scored: 0, ok: 0, melody: 0, notes: 0 }, t);
    if (!r || r.outcome !== "scored") return out;
    out.scored += 1;
    out.ok += r.ok;
    out.melody += r.melody;
    out.notes += r.n;
    return out;
  }
  /** After a result: "again" (not heard: step 3 again), "rate" (after the last phrase) or "next". */
  function afterResult(idx, outcome) {
    if (outcome !== "scored") return "again";
    return idx + 1 >= PHRASES.length ? "rate" : "next";
  }
  /** What Stop writes: only the count step 3 measured. The learner's own ratings stay theirs. */
  function stopPatches(t) {
    return t && t.scored > 0 ? { harmonyNotes: t.ok } : {};
  }

  const Logic = (global.VTClassLogic = global.VTClassLogic || {});
  Logic.harmonyLine = Object.freeze({
    CFG,
    PHRASES,
    THIRD,
    degSemis,
    phrase,
    listenEvents,
    togetherEvents,
    soloEvents,
    noteAt,
    listenCursor,
    latencyOf,
    windows,
    need,
    classify,
    newTake,
    feed,
    verdictOf,
    judge,
    bleedFloor,
    tally,
    afterResult,
    stopPatches
  });
  const H = Logic.harmonyLine;

  /* ——————————————————————— Browser side ——————————————————————— */

  if (typeof document === "undefined") return;
  const K = global.VTClassKit;
  const R = global.VTPracticeModes;
  if (!K || !R || typeof R.register !== "function") return;
  const L = K.L;
  const MK = K.MK;

  function piano() {
    return global.VTPiano || null;
  }
  function ctxNow() {
    const P = piano();
    return P && P.ctx ? P.ctx.currentTime : null;
  }
  function nameOf(st, midi) {
    return st.kit ? st.kit.noteName(midi) : MK.pzKey(midi) || "";
  }
  function notesWord(n) {
    return L(n === 1 ? "nota" : "notas", n === 1 ? "note" : "notes");
  }
  /** "2, 5 y 6" / "2, 5 and 6": note numbers as the learner counts them. */
  function listWords(nums) {
    if (nums.length < 2) return nums.join("");
    return `${nums.slice(0, -1).join(", ")} ${L("y", "and")} ${nums[nums.length - 1]}`;
  }
  /** The probe has not run long enough to know whether the speaker reaches the microphone. */
  function probeUnknown(st) {
    return !(st.bleed && st.bleed.frames >= CFG.bleedMin);
  }
  function resultShown(st) {
    return !!st.last && (st.stopped || st.stage === 3 || (st.stage === 2 && !!st.s3 && st.s3.phase === "result"));
  }

  /* —— Words —— */

  function resultWords(r) {
    if (r.outcome !== "scored") return L("No te oí lo bastante: otra vez, tú solo.", "I didn't hear enough: once more, on your own.");
    const of = L(`${r.ok} de ${r.n} notas de tu línea afinadas`, `${r.ok} of ${r.n} notes of your line in tune`);
    if (r.ok === r.n) return L(`✓ ${of}. ¡Mantuviste tu línea!`, `✓ ${of}. You kept your line!`);
    if (r.melody > 0) return L(`${of}. En ${r.melody} ${notesWord(r.melody)} te fuiste a la melodía (♪).`, `${of}. On ${r.melody} ${notesWord(r.melody)} you joined the melody (♪).`);
    return L(`${of}. «Otra vez» repite esta frase.`, `${of}. “Again” repeats this phrase.`);
  }
  function listenCue(st) {
    const ps = K.planState(st.stepPlan);
    if (st.playFail) return L("No sonó la demo: toca «Escuchar otra vez».", "The demo did not sound: tap “Listen again”.");
    if (ps === "cut") return L("La demo se cortó: toca «Escuchar otra vez».", "The demo was cut: tap “Listen again”.");
    if (st.early >= 0.6) return L("Solo escucha por ahora: cantas en el paso siguiente.", "Just listen for now: you sing in the next step.");
    if (st.cursor && st.cursor.pass === 2) return L("Ahora con tu línea en el piano: la tuya es la de abajo.", "Now with your line on the piano: yours is the lower one.");
    return L("Primero la melodía sola. Escucha, sin cantar.", "First the melody alone. Listen, don't sing.");
  }
  function togetherCue(st) {
    if (st.playFail) return L("No sonó la guía: toca «Escuchar otra vez».", "The guide did not sound: tap “Listen again”.");
    if (K.planState(st.stepPlan) === "cut") return L("La guía se cortó: toca «Escuchar otra vez».", "The guide was cut: tap “Listen again”.");
    return L("Canta tu línea, la del piano, bajo la melodía. Aquí no se puntúa.", "Sing your line, the piano's, under the melody. Nothing is scored here.");
  }
  function soloCue(st) {
    const s3 = st.s3;
    if (!s3) return "";
    if (s3.phase === "result") return st.last ? resultWords(st.last.r) : "";
    if (st.playFail) return L("No sonó la guía: toca «Otra vez».", "The guide did not sound: tap “Again”.");
    if (s3.phase === "sing") return L("Tú solo: tu línea bajo la melodía. No te unas a ella.", "On your own: your line under the melody. Don't join it.");
    return L("Tu primera nota y un pulso; luego entra la melodía.", "Your first note and one beat; then the melody comes in.");
  }
  function cueFor(st) {
    if (st.stage === 0) return listenCue(st);
    if (st.stage === 1) return togetherCue(st);
    if (st.stage === 2) return soloCue(st);
    return L("Di cuánto esfuerzo te costó. Luego puedes hacer otra vuelta.", "Say how much effort it took. Then you can go another round.");
  }

  /** The words at the top of the highway. */
  function soloHead(st) {
    const s3 = st.s3 || {};
    const r = st.last && st.last.r;
    if (s3.phase === "result" && r && r.outcome === "scored") {
      const head = L(`${r.ok} de ${r.n} notas afinadas`, `${r.ok} of ${r.n} notes in tune`);
      return r.ok === r.n ? ["✓ " + head, `✓ ${r.ok}/${r.n}`] : [head, `${r.ok}/${r.n}`];
    }
    if (s3.phase === "sing") return [L("Tú solo: tu línea", "On your own: your line"), L("Tú solo", "Your turn")];
    return [L("Tu primera nota", "Your first note"), L("Partida", "Start")];
  }
  function headFor(st) {
    if (st.stage === 0) {
      return st.cursor && st.cursor.pass === 2
        ? [L("Escucha: melodía + tu línea", "Listen: melody + your line"), L("Escucha", "Listen")]
        : [L("Escucha: la melodía sola", "Listen: the melody alone"), L("Escucha", "Listen")];
    }
    if (st.stage === 1) return [L("Juntos · no puntúa", "Together · not scored"), L("Juntos", "Together")];
    if (st.stage === 2) return soloHead(st);
    return [L("¿Cómo fue? Esfuerzo 0–10", "How was it? Effort 0–10"), L("¿Cómo fue?", "How was it?")];
  }
  function phraseText(st) {
    // At "How was it?" the round is over: no phrase number (the next one would read as the one just sung)
    if (st.stage === 3) return "";
    return L(` · frase ${st.idx + 1}/${PHRASES.length}`, ` · phrase ${st.idx + 1}/${PHRASES.length}`);
  }

  /** The phrase and the running count, longest first (the header picks what fits). */
  function rightFor(st) {
    const t = st.tally;
    const ph = L(`Frase ${st.idx + 1}/${PHRASES.length}`, `Phrase ${st.idx + 1}/${PHRASES.length}`);
    const short = `${st.idx + 1}/${PHRASES.length}`;
    const count = `${t.ok}/${t.notes} ${L("afinadas", "in tune")}`;
    if (st.stage === 3) return t.scored ? [count, `${t.ok}/${t.notes}`] : [""];
    // The count in words: a check beside "0/8" would read as a pass
    if (!t.scored) return [ph, short];
    return [`${ph} · ${count}`, `${ph} · ${t.ok}/${t.notes}`, ph, short];
  }
  /** A note's chip after a result: ✓ and amber in tune, ♪ joined the melody, ✗ off, – not heard. */
  function chipOf(st, nt) {
    const name = nameOf(st, nt.harm);
    if (nt.verdict === "ok") return { label: name, short: name, done: true };
    if (nt.verdict === "melody") return { label: `♪ ${L("melodía", "melody")}`, short: "♪", done: false };
    if (nt.verdict === "quiet") return { label: `– ${name}`, short: "–", done: false };
    return { label: `✗ ${name}`, short: "✗", done: false };
  }
  function chipsFor(st) {
    if (resultShown(st) && st.last.r.outcome === "scored") return st.last.r.notes.map((nt) => chipOf(st, nt));
    return st.ph.harmony.map((m) => ({ label: nameOf(st, m), short: nameOf(st, m), done: false }));
  }

  /** The rows under a result: the count, the slips onto the melody, the notes off pitch or not heard. */
  function factRows(st) {
    const r = st.last && st.last.r;
    if (!r || r.outcome !== "scored") return [];
    const nums = (v) => r.notes.filter((n) => n.verdict === v).map((n) => n.i + 1);
    const rows = [{ text: L(`Tu línea afinada (aprox.): ${r.ok} de ${r.n}`, `Your line in tune (approx.): ${r.ok} of ${r.n}`), mark: r.ok === r.n ? "ok" : null }];
    if (r.melody) rows.push({ text: L(`A la melodía: ${notesWord(r.melody)} ${listWords(nums("melody"))}`, `Joined the melody: ${notesWord(r.melody)} ${listWords(nums("melody"))}`), mark: "melody" });
    const off = r.notes.filter((n) => n.verdict === "miss").map((n) => `${n.i + 1}${n.cents == null ? "" : n.cents > 0 ? "↑" : "↓"}`);
    if (off.length) rows.push({ text: L(`Desafinadas (↑ alta, ↓ baja): ${listWords(off)}`, `Off pitch (↑ high, ↓ low): ${listWords(off)}`), mark: "miss" });
    if (r.quiet) rows.push({ text: quietText(r, listWords(nums("quiet"))), mark: null });
    if (r.melody && (K.bleedHeard(st) || probeUnknown(st))) rows.push({ text: L("Con altavoz, «a la melodía» es aproximado: usa auriculares.", "On a speaker, “joined the melody” is approximate: use headphones."), mark: null });
    return rows;
  }
  /** Notes with too little of your voice: said apart when the microphone heard only the speaker there. */
  function quietText(r, list) {
    const words = notesWord(r.quiet);
    if (r.notes.some((n) => n.verdict === "quiet" && n.bleedSec >= CFG.minHold)) {
      return L(`Solo se oyó el altavoz, no tu voz: ${words} ${list}`, `Only the speaker was heard, not your voice: ${words} ${list}`);
    }
    return L(`Sin oírte: ${words} ${list}`, `Not heard: ${words} ${list}`);
  }
  /** A symbol for the eye and the same in words for a screen reader. */
  function markHtml(mark) {
    const m = {
      ok: ["✓", L("todas afinadas", "all in tune")],
      melody: ["♪", L("te uniste a la melodía", "joined the melody")],
      miss: ["✗", L("fuera de tono", "off pitch")]
    }[mark];
    return m ? `<strong><span aria-hidden="true">${m[0]}</span><span class="sr-only">${m[1]}</span></strong>` : "";
  }
  function factsHtml(st) {
    return factRows(st)
      .map((row) => `<li><span>${MK.escText(row.text)}</span>${markHtml(row.mark)}</li>`)
      .join("");
  }

  /** The highway's window holds every phrase (no jump between them); lanes on your line. */
  function displayFor(st) {
    const t = st.tonic;
    return { range: { min: t - 5, max: t + 9, pad: 1, minSpan: 12 }, lanes: [...new Set(st.ph.harmony)].map((midi) => ({ midi })) };
  }

  R.register("harmonyLine", {
    render() {
      const st = this.state;
      this._init();
      this.hud.innerHTML = `
        <div class="viz-row viz-head"><div class="mode-title">${L("Armoniza la frase", "Harmonise the phrase")}<span data-hl-phrase>${phraseText(st)}</span></div></div>
        ${K.stagesHtml()}
        <p class="cls-note" data-hl-bleed hidden>${L(
          "El micrófono oye el altavoz. Con auriculares la app sabe cuándo te vas a la melodía; tus notas de armonía cuentan igual.",
          "The microphone hears the speaker. With headphones the app can tell when you join the melody; your harmony notes count either way."
        )}</p>
        <ul class="cls-facts" data-hl-facts aria-label="${L("Tu última frase", "Your last phrase")}" hidden></ul>
        <div class="cls-row"><button type="button" class="btn btn-sm cls-btn" data-hl-more hidden>${L("Otra vuelta →", "Another round →")}</button></div>
        ${K.selfAssessHtml()}`;
      // Recorded here so a language switch can swap them (they are set while painting)
      L("▶ Otra vez", "▶ Again");
      L("▶ Escuchar otra vez", "▶ Listen again");
      K.bindSelfAssess(this);
      const more = this.$("[data-hl-more]");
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
      const patches = Object.assign(H.stopPatches(st.tally), K.selfRatePatch(st));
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
      st.tonic = CFG.tonic + 12 * st.shift;
      st.idx = 0;
      st.ph = H.phrase(0, st.tonic);
      st.tally = { scored: 0, ok: 0, melody: 0, notes: 0 };
      st.s3 = null;
      st.last = null;
      st.stepPlan = null;
      st.playFail = false;
      st.early = 0;
      st.cursor = null;
      st.bleedDb = [];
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
        // "Again": the same phrase on your own from its first note
        replay: () => {
          this._hush();
          this._soloEnter();
        },
        leave: () => this._soloLeave()
      };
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
      const P = piano();
      try {
        if (P && typeof P.isSounding === "function" && P.isSounding(0)) P.stopAll();
      } catch {
        /* the piano is optional */
      }
    },
    /** The highway's lanes follow the phrase. */
    _look() {
      const pv = MK.pzHighway();
      if (pv && typeof pv.setDisplay === "function" && this._ownsOverlay) pv.setDisplay(displayFor(this.state));
    },

    /* Step 1 — listen */
    _listenEnter() {
      const st = this.state;
      st.early = 0;
      this._look();
      this._play(H.listenEvents(st.ph).events);
      this._paintPanel(true);
    },
    _listenFrame(frame) {
      const st = this.state;
      K.bleedFeed(st, frame);
      this._probeLevel(frame);
      if (frame && frame.sounding && frame.rawFreq && !K.refSounding()) st.early += Math.min(50, frame.dtMs || 16) / 1000;
      if (K.planState(st.stepPlan) === "done") return "next";
      this._follow(frame);
    },
    /** While the demo sounds and the learner is silent: how loud the speaker is at the microphone. */
    _probeLevel(frame) {
      const st = this.state;
      if (!st.stepPlan || !K.refSounding() || !K.levelTrusted(frame)) return;
      st.bleedDb.push(K.sampleOf(frame).db);
      if (st.bleedDb.length > 400) st.bleedDb.shift();
    },

    /* Step 2 — together (never scored) */
    _togetherEnter() {
      this._look();
      this._play(H.togetherEvents(this.state.ph).events);
    },
    _togetherFrame(frame) {
      if (K.planState(this.state.stepPlan) === "done") return "next";
      this._follow(frame);
    },
    /** Where the demo is, and the highway's target on your note there. */
    _follow(frame) {
      const st = this.state;
      const plan = st.stepPlan;
      const now = ctxNow();
      if (plan && now != null) {
        const e = now - plan.t0;
        st.cursor = st.stage === 0 ? H.listenCursor(e, st.ph) : { pass: 2, note: H.noteAt(e - CFG.lead, st.ph.n) };
      }
      const k = st.cursor && st.cursor.note >= 0 ? st.cursor.note : st.aimK || 0;
      st.aimK = Math.min(k, st.ph.n - 1);
      this._aim(frame, st.ph.harmony[st.aimK]);
    },
    _aim(frame, midi) {
      const st = this.state;
      // The app's reference button sounds wantName for a mode that owns its target
      st.wantName = MK.pzKey(midi - 12 * st.shift);
      MK.pzTarget(midi, frame, nameOf(st, midi));
    },

    /* Step 3 — on your own (the only scored step) */
    _soloEnter() {
      const st = this.state;
      st.s3 = { phase: "prep", ev: H.soloEvents(st.ph), take: null, until: 0 };
      st.aimK = 0;
      this._look();
      this._play(st.s3.ev.events);
    },
    _soloLeave() {
      const st = this.state;
      const s3 = st.s3;
      this._hush();
      // A phrase that got its result is done with; one left unsung comes back
      if (s3 && s3.phase === "result" && st.last && st.last.r.outcome === "scored") this._nextPhrase();
      st.s3 = null;
    },
    _soloFrame(frame, now) {
      const s3 = this.state.s3;
      if (!s3) return;
      this._follow(frame);
      if (s3.phase === "result") this._resultWait(now);
      else this._soloListen(frame, now);
    },
    _soloListen(frame, now) {
      const st = this.state;
      const s3 = st.s3;
      const plan = st.stepPlan;
      const tc = ctxNow();
      if (!plan || tc == null) return;
      const P = piano();
      if (!s3.take) s3.take = H.newTake(st.ph, plan.t0 + s3.ev.start, H.latencyOf(P && P.ctx), this._floor(frame));
      const ps = K.planState(plan);
      // Cut (the app's piano, the octave): the phrase starts again, uncounted
      if (ps === "cut") {
        st.lesson.go(2);
        return;
      }
      s3.phase = tc >= plan.t0 + s3.ev.start ? "sing" : "prep";
      const s = K.sampleOf(frame, now);
      H.feed(s3.take, { tc, midi: s.sounding ? s.midi : null, db: s.db });
      if (ps === "done") this._settle(H.judge(s3.take), now);
    },
    /** The speaker's level (+6 dB), when step 1 measured it and the level can be trusted (no automatic gain). */
    _floor(frame) {
      return K.levelTrusted(frame) ? H.bleedFloor(this.state.bleedDb) : null;
    },
    _settle(r, now) {
      const st = this.state;
      st.tally = H.tally(st.tally, r);
      st.last = { r, idx: st.idx };
      st.s3.phase = "result";
      st.s3.until = now + CFG.resultMs;
      this._marks(r);
      this._paintViz();
      this._paintPanel(true);
    },
    /** A check on the highway at each note sung in tune. */
    _marks(r) {
      const st = this.state;
      if (r.outcome !== "scored" || !st.stepPlan) return;
      r.notes.forEach((nt) => {
        if (nt.verdict === "ok") st.viz.marks.push({ t: K.perfAt(st.stepPlan, CFG.lead + (nt.i + 0.5) * CFG.note), m: nt.harm, res: null, below: true });
      });
      if (st.viz.marks.length > 40) st.viz.marks.splice(0, st.viz.marks.length - 40);
    },
    _resultWait(now) {
      const st = this.state;
      if (now < st.s3.until) return;
      const next = H.afterResult(st.idx, st.last.r.outcome);
      st.lesson.go(next === "again" ? 2 : next === "rate" ? 3 : 0);
    },
    _nextPhrase() {
      const st = this.state;
      st.idx = (st.idx + 1) % PHRASES.length;
      st.ph = H.phrase(st.idx, st.tonic);
      st.aimK = 0;
    },
    /** Step 4's "another round": the phrases again from the current one's first step. */
    _more() {
      const st = this.state;
      if (!st.live || st.stopped) return;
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
      st.tonic = CFG.tonic + 12 * sh;
      st.ph = H.phrase(st.idx, st.tonic);
      this._look();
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
        laneCents: CFG.tolCents,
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
        kit.idleCard(L("La guía canta la melodía; tú, la línea de abajo", "The guide sings the melody; you, the line below"), [
          L("Escucha la melodía y tu línea; luego cántala con la guía", "Hear the melody and your line; then sing it with the guide"),
          L("Después la guía canta solo la melodía: tú mantienes la tuya", "Then the guide sings only the melody: you keep yours")
        ]),
        { chordBadge: false }
      );
    },
    _paint(now) {
      const st = this.state;
      if (now - (st.paintAt || 0) < 100) return;
      st.paintAt = now;
      const key = [MK.isEs(), st.stage, st.s3 && st.s3.phase, st.tally.scored, st.idx, K.bleedHeard(st)].join("|");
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
      const r = st.last && st.last.r;
      v.headColor = st.stage === 2 && st.s3 && st.s3.phase === "result" && r && r.ok === r.n ? global.VTViz?.C?.done || null : null;
      const right = rightFor(st);
      v.right = right[0];
      v.rightAlt = right.slice(1);
      v.steps = chipsFor(st);
      v.i = st.stage <= 2 && !resultShown(st) && st.cursor && st.cursor.note >= 0 ? st.cursor.note : -1;
      v.frac = null;
    },
    /** The panel under the highway; `full` also rebuilds the facts list (a new result, a language switch). */
    _paintPanel(full) {
      const st = this.state;
      K.setCue(this, st.stopped ? this._summary() : cueFor(st));
      const set = (sel, text) => {
        const el = this.$(sel);
        if (el && el.textContent !== text) el.textContent = text;
      };
      set("[data-hl-phrase]", phraseText(st));
      set("[data-cls-replay]", st.stage === 2 ? L("▶ Otra vez", "▶ Again") : L("▶ Escuchar otra vez", "▶ Listen again"));
      const bleed = this.$("[data-hl-bleed]");
      if (bleed) bleed.hidden = !K.bleedHeard(st);
      const more = this.$("[data-hl-more]");
      if (more) more.hidden = !(st.live && !st.stopped && st.stage === 3);
      if (full) this._paintFacts();
    },
    _paintFacts() {
      const st = this.state;
      const list = this.$("[data-hl-facts]");
      if (!list) return;
      const html = resultShown(st) ? factsHtml(st) : "";
      if (list.innerHTML !== html) list.innerHTML = html;
      list.hidden = !html;
      list.setAttribute("aria-label", L("Tu última frase", "Your last phrase"));
    },
    /** After Stop: the take's rows on the highway, the panel in words. */
    _review() {
      const st = this.state;
      const v = st.viz;
      if (!v) return;
      const t = st.tally;
      const rows = [];
      if (t.scored > 0) {
        rows.push(L(`Tu línea afinada (aprox.): ${t.ok} de ${t.notes} notas`, `Your line in tune (approx.): ${t.ok} of ${t.notes} notes`));
        if (t.melody) rows.push(L(`A la melodía: ${t.melody} ${notesWord(t.melody)}`, `Joined the melody: ${t.melody} ${notesWord(t.melody)}`));
      } else rows.push(L("Sin notas medidas: cuenta el paso 3, cuando cantas tú solo.", "No notes measured: step 3 counts, when you sing on your own."));
      if (K.bleedHeard(st)) rows.push(L("El micrófono oyó el altavoz: usa auriculares.", "The microphone heard the speaker: use headphones."));
      v.reviewRows = rows;
      v.head = t.scored > 0 ? L(`${t.ok} de ${t.notes} notas afinadas`, `${t.ok} of ${t.notes} notes in tune`) : L("Armoniza la frase", "Harmonise the phrase");
      v.headAlt = [];
      v.headColor = null;
      v.right = t.scored > 0 ? L(`${t.scored} ${t.scored === 1 ? "frase" : "frases"}`, `${t.scored} ${t.scored === 1 ? "phrase" : "phrases"}`) : "";
      v.rightAlt = [];
      v.dir = null;
      v.steps = st.last && st.last.r.outcome === "scored" ? st.last.r.notes.map((nt) => chipOf(st, nt)) : [];
      v.i = -1;
      v.review = true;
      this._paintPanel(true);
    },
    _summary() {
      const t = this.state.tally;
      if (!t.scored) return L("Sin notas medidas: cuenta solo el paso 3 (tú solo).", "No notes measured: only step 3 (on your own) counts.");
      const slips = t.melody ? L(` · ${t.melody} a la melodía`, ` · ${t.melody} onto the melody`) : "";
      return L(`${t.ok} de ${t.notes} notas de tu línea afinadas (aprox.)${slips}`, `${t.ok} of ${t.notes} notes of your line in tune (approx.)${slips}`);
    }
  });
})(typeof window !== "undefined" ? window : globalThis);
