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
 *                     measured: each note of your line is in tune when its
 *                     pitch (the median of the last 0.2 s, so a vibrato
 *                     counts at its centre) sits within ±40 cents of its
 *                     note for at least half of the note's window and at
 *                     least 250 ms (wall seconds between frames that heard
 *                     the same, so a busy phone at 5 frames a second is not
 *                     read as too brief). Under 10 frames a second a voice
 *                     seen swinging across the band's edge is not judged,
 *                     and under 4 nothing is (see swings() and withheld()):
 *                     the cue says the device read too few frames, and a
 *                     phrase it could not judge twice in a row is left
 *                     uncounted.
 *                     The window is [t + delay + 0.15 s,
 *                     t + 0.8 s + delay], the delay being the output's own.
 *                     Not octave-folded: your line an octave away is another
 *                     line, said apart ("an octave up: tap +"). Each note
 *                     where you joined the melody instead (±40 cents of the
 *                     melody note, any octave, 250 ms) is counted apart: the
 *                     classic slip. A note on your pitch but held too briefly
 *                     is said as such, never as off pitch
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
 * so tests/node/class-harmony-line.test.mjs runs them without a page. So do
 * the texts built from pieces (the result's rows, its cue, Stop's summary):
 * each is assembled as a whole [es, en] pair there and passed to L() once,
 * so a language switch after Stop turns all of it, never half.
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
    /** An output delay reported above this (a broken or Bluetooth figure) is taken as this. */
    maxLatency: 0.35,
    /**
     * Seconds of voiced pitch whose median is judged: about one vibrato
     * cycle (4.5–7 Hz). A vibrato is heard at its centre, and trained singers
     * swing ±70–100 cents, so a frame-by-frame ±40 band would fail a wide
     * vibrato centred on the note; a slower drift is still followed.
     */
    smoothSec: 0.2,
    /**
     * A break in the voice longer than this (s), with an unvoiced frame heard
     * in it, is a new start for the smoothing, not a dropout. Also the most
     * two frames may be apart for their median (a mean) to be one moment.
     */
    smoothGap: 0.06,
    /**
     * Seconds between two frames at 20 a second, the lesson's step when its
     * rules were set: a stretch this short is credited whole to the frame
     * after it, as it always was; a longer one only as unsure() allows.
     */
    edgeSec: 0.05,
    /**
     * Under 10 frames a second, a take with a note in tune and at least this
     * share of its pitches outside the band (within 1.5 semitones of the
     * notes) is not judged: see swings().
     */
    swingOut: 0.4,
    /**
     * Frames seen crossing a band's edge, over the take, that withhold it
     * (see swings()): two, so that one frame (a detector glitch, an onset)
     * never decides it.
     */
    swingFrames: 2,
    /**
     * Takes in a row of one phrase that the frames were too sparse to judge
     * (judge()'s why "sparse") before the phrase is left uncounted and the
     * lesson moves on: a slow phone and a wide vibrato would otherwise ask
     * for the phrase again with no end.
     */
    sparseMax: 2,
    /** A frame this close to the melody (cents, any octave) and this quiet may be the speaker. */
    bleedCents: 25,
    bleedDb: 6,
    /**
     * Frames the kit's speaker probe needs in step 1 before its answer is
     * trusted (its own rule, js/modes/class-kit.js bleedHeard).
     */
    bleedMin: 20,
    /**
     * Seconds of the speaker's level (with at least 3 frames, so never one)
     * step 1 needs before its median is trusted: 20 frames at 60 a second.
     */
    bleedSec: 1 / 3,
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

  /** How late the learner hears each melody note: the output's own delay (s), capped. */
  function latencyOf(ctx) {
    const c = ctx || {};
    const out = finite(c.outputLatency) ? c.outputLatency : 0;
    const base = finite(c.baseLatency) ? c.baseLatency : 0;
    return clamp(out + base, 0, CFG.maxLatency);
  }
  /**
   * Each note's window on the audio clock, with its two notes:
   * [t_i + delay + slack, t_(i+1) + delay]. Both ends move with the delay,
   * because the learner sings with the melody as it is heard: on a slow
   * (Bluetooth) output the window keeps its 0.65 s instead of shrinking.
   */
  function windows(ph, startSec, delay) {
    const d = finite(delay) ? delay : 0;
    return ph.harmony.map((h, i) => ({
      i,
      a: startSec + i * CFG.note + d + CFG.slack,
      b: startSec + (i + 1) * CFG.note + d,
      harm: h,
      mel: ph.melody[i]
    }));
  }
  /** Whether the take's last window has closed at `tc` (the take can be judged). */
  function takeDone(take, tc) {
    const last = take && take.wins[take.wins.length - 1];
    return !!last && finite(tc) && tc >= last.b;
  }
  /**
   * Seconds in tune a note needs: half its window, and never less than 250 ms.
   * One frame never meets it, nor any other count here: a frame alone is
   * credited at most 50 ms (see unsure()), the rest only between two frames
   * that heard the same, so 250 ms takes two frames at 4 a second, three at 5.
   */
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
   * only), "up" / "down" (your note an octave or more away: another line,
   * said apart so the learner can move the octave), "bleed" (on the melody,
   * any octave, no louder than the speaker was), "melody" (on the melody,
   * any octave), "other", or "none" (no pitch).
   */
  function classify(midi, db, w, floorDb) {
    if (!finite(midi) || !w) return "none";
    const dh = midi - w.harm;
    if (Math.abs(dh) * 100 <= CFG.tolCents) return "harm";
    if (Math.abs(foldSemis(midi, w.harm)) * 100 <= CFG.tolCents) return dh > 0 ? "up" : "down";
    const dm = Math.abs(foldSemis(midi, w.mel)) * 100;
    if (dm <= CFG.bleedCents && finite(floorDb) && finite(db) && db <= floorDb) return "bleed";
    return dm <= CFG.tolCents ? "melody" : "other";
  }

  /** A take of step 3 for phrase `ph`, its first melody note at `startSec` (audio clock), heard `delay` s late. */
  function newTake(ph, startSec, delay, floorDb) {
    const wins = windows(ph, startSec, delay);
    return {
      wins,
      acc: wins.map(() => ({ harm: 0, up: 0, down: 0, melody: 0, other: 0, bleed: 0, voiced: 0, cents: [] })),
      floorDb: finite(floorDb) ? floorDb : null,
      last: null,
      hist: [],
      broke: false,
      steps: 0,
      sec: 0,
      stalls: 0
    };
  }
  function winIndex(wins, t) {
    for (let k = 0; k < wins.length; k++) if (t >= wins[k].a && t < wins[k].b) return k;
    return -1;
  }
  /**
   * The median of the voiced pitches of the last `smoothSec`: a vibrato is
   * judged at its centre, and a detector glitch of a few frames (an octave
   * off, a dropped frame) is outvoted. An unvoiced frame gives no pitch; a
   * dropout of a frame or two keeps the history, a real break (an unvoiced
   * frame heard, and over `smoothGap` since the last voiced one) starts it
   * again, so a note never lends its pitch across a breath. Two voiced
   * frames with nothing unvoiced between them are one voice however far
   * apart: at 16 frames a second each pair is 62 ms apart, and a reset on the
   * gap alone left every median one frame wide (review RV58).
   *
   * A median of two frames is their mean, a blend of two moments: two frames
   * 0.2 s apart at 5 a second, in tune and then 60 cents flat, would read as
   * 30 cents flat, in tune. So it needs three frames, or two no further apart
   * than `smoothGap` (the two the smoothing always kept); else the frame's
   * own pitch. Below 10 frames a second the last 0.2 s never holds three, so
   * each frame is judged on its own pitch there.
   */
  function smooth(take, t, midi) {
    const h = take.hist;
    if (!finite(midi)) {
      take.broke = h.length > 0;
      return null;
    }
    if (take.broke && t - h[h.length - 1].t > CFG.smoothGap) h.length = 0;
    take.broke = false;
    h.push({ t, midi });
    while (h.length > 48 || t - h[0].t > CFG.smoothSec) h.shift();
    const vote = h.length >= 3 || t - h[0].t <= CFG.smoothGap;
    return vote ? S.median(h.map((x) => x.midi)) : midi;
  }
  /** Whether a frame's kind is the learner's voice (silence and the speaker's melody are not). */
  function isVoice(kind) {
    return kind !== "none" && kind !== "bleed";
  }
  /**
   * Of a stretch of `dt` s between two frames, the part whose place is not
   * known that a frame may still be credited: all of it up to CFG.edgeSec
   * (one frame at 20 a second, what the lesson always counted), then less
   * by as much as the stretch is longer, none from 0.1 s (10 frames a
   * second and fewer). At 5 frames a second the whole 0.2 s would credit a
   * note found late (0.28 s in tune read as 0.4), or one frame alone (a
   * detector glitch, the speaker, the frame after a stall) that then meets
   * the 250 ms rules by itself.
   */
  function unsure(dt) {
    return Math.max(0, Math.min(dt, 2 * CFG.edgeSec - dt));
  }
  /**
   * Seconds of the stretch of `dt` s up to frame `q`, in `q`'s window `w`,
   * that what `q` heard is credited. `same`: the frame before heard it too,
   * so the stretch counts, but not where it lies before the window opens
   * (beyond unsure()). Otherwise the change happened somewhere in the
   * stretch: only unsure() of it. At 20 frames a second and above both are
   * the whole stretch, as before.
   */
  function span(w, q, dt, same) {
    if (same) return Math.min(dt, q.t - w.a + unsure(dt));
    return unsure(dt);
  }
  /**
   * Whether frame `q` (`kind`) heard what the frame before it, `p`
   * (`before`), heard: the same kind, and for "other", which is any pitch
   * that is none of the note's, a pitch within twice the band of it. Two
   * frames 0.2 s apart, one a glitch 60 cents sharp and the next the
   * following note already, are both "other" but not one sound: the stretch
   * between them is not credited whole to either (see span()).
   */
  function heardSame(p, q, kind, before) {
    if (before !== kind) return false;
    return kind !== "other" || Math.abs(q.midi - p.midi) <= (2 * CFG.tolCents) / 100;
  }
  /** Frame `q`'s cents from its note, for the note's median and arrow (your voice only). */
  function keepCents(a, w, q, kind) {
    if (isVoice(kind) && Math.abs(q.midi - w.harm) < 1.5 && a.cents.length < 96) a.cents.push(Math.round((q.midi - w.harm) * 100));
  }
  /**
   * One microphone frame { tc (audio clock s), midi | null, db } into the
   * take. The wall time since the frame before (S.stepSec, at most
   * S.FRAME_MAX_SEC: a second at 5 frames a second is a second, where a 50 ms
   * cap made it a quarter) goes to what the frame heard in its note's
   * window, as span() allows, and to the learner's voice the same way.
   * A stretch over S.FRAME_MAX_SEC (a stall) is counted apart: see judge().
   * A frame older than the one before (a clock out of order) is dropped: it
   * earns nothing, enters no median, and the newer one stays the frame
   * before (else the next frame would stand for its stretch twice).
   * Returns the note's index, −1 outside every window.
   */
  function feed(take, s) {
    if (!take || !s || !finite(s.tc)) return -1;
    const p = take.last;
    if (p && s.tc < p.t) return winIndex(take.wins, s.tc);
    const q = { t: s.tc, midi: smooth(take, s.tc, s.midi), db: s.db };
    take.last = q;
    const k = winIndex(take.wins, q.t);
    const dt = p ? S.stepSec(p.t, q.t) : 0;
    if (k < 0 || dt <= 0) return k;
    take.steps += 1;
    take.sec += dt;
    if (q.t - p.t > S.FRAME_MAX_SEC) take.stalls += 1;
    const w = take.wins[k];
    const kind = classify(q.midi, q.db, w, take.floorDb);
    if (kind === "none") return k;
    const before = classify(p.midi, p.db, w, take.floorDb);
    const a = take.acc[k];
    a[kind] += span(w, q, dt, heardSame(p, q, kind, before));
    if (isVoice(kind)) a.voiced += span(w, q, dt, isVoice(before));
    keepCents(a, w, q, kind);
    return k;
  }
  /** Seconds of a note's window between two frames of the learner's voice (the speaker's is left out). */
  function voicedSec(a) {
    return a.voiced;
  }
  /**
   * A note: "ok" (in tune long enough), "octave" (your line, an octave
   * away), "melody" (joined it), "quiet" (too little voice), "short" (on your
   * note, but not long enough: never called off pitch) or "miss".
   */
  function verdictOf(a, w) {
    if (a.harm >= need(w)) return "ok";
    if (a.up + a.down >= need(w)) return "octave";
    if (a.melody >= CFG.minHold) return "melody";
    // At least 125 ms on your note, and more on it than off it: found, but held too briefly
    if (a.harm >= CFG.minHold / 2 && a.harm >= a.other) return "short";
    return voicedSec(a) < CFG.minHold ? "quiet" : "miss";
  }
  /** −1 / +1 when the note's median sits outside the band (flat / sharp), else 0: no arrow on a note in tune. */
  function dirOf(cents) {
    return finite(cents) && Math.abs(cents) > CFG.tolCents ? Math.sign(cents) : 0;
  }
  /**
   * Whether a note's "miss" (off pitch) has no evidence: its median in the
   * band, and less than 125 ms credited off it (another note, the melody,
   * an octave). Then it is "short", on your note but not long enough: under
   * 10 frames a second one glitch frame among three or four in tune leaves
   * no two in a row that agree, so nothing is credited at all, in tune or
   * off. At 20 frames a second and more every stretch is credited to
   * something, so a "miss" there always has 125 ms off or a median outside
   * the band, and this never applies.
   */
  function unproven(a, c) {
    return c != null && inBand(c) && a.other + a.up + a.down + a.melody < CFG.minHold / 2;
  }
  function noteResult(take, w, i) {
    const a = take.acc[i];
    const c = S.median(a.cents);
    const cents = c == null ? null : Math.round(c);
    const v = verdictOf(a, w);
    const verdict = v === "miss" && unproven(a, c) ? "short" : v;
    return { i, harm: w.harm, mel: w.mel, verdict, inSec: a.harm, melSec: a.melody, bleedSec: a.bleed, cents, dir: dirOf(cents), oct: a.up >= a.down ? 1 : -1 };
  }
  /** Cents from a note that lie in its band. */
  function inBand(c) {
    return Math.abs(c) <= CFG.tolCents;
  }
  /** Cents just outside a note's band: beyond it, within twice it. */
  function nearOut(c) {
    return !inBand(c) && Math.abs(c) <= 2 * CFG.tolCents;
  }
  /**
   * The frames of a note that show its voice crossing its band's edge, as
   * frames a fifth of a second apart can: once in the band, each frame just
   * outside after it; the frames just outside before it when there are two
   * or more (one alone is the way in, a glide or the note before, and counts
   * for nothing); and 2 more when it was just outside on both sides, sharp
   * and flat, swinging across the whole band. A count, never a yes: no one
   * frame reaches CFG.swingFrames alone (see swings()).
   */
  function crosses(cents) {
    const k = cents.findIndex(inBand);
    const before = k > 0 ? cents.slice(0, k).filter(nearOut).length : 0;
    const after = k >= 0 ? cents.slice(k + 1).filter(nearOut).length : 0;
    const both = cents.some((c) => nearOut(c) && c > 0) && cents.some((c) => nearOut(c) && c < 0);
    return after + (before >= 2 ? before : 0) + (both ? 2 : 0);
  }
  /**
   * Whether a take too sparse to judge a vibrato swings across the band's
   * edge, so that it is not judged. Under 10 frames a second (on average more
   * than half of `smoothSec` between the frames in the windows) the median
   * has a frame or two, so each frame is judged on its own pitch; and a
   * vibrato (4.5–7 Hz) read 5 times a second aliases into a slow drift that
   * can rest in the band for three frames in a row while its centre is
   * outside it (centred 50 cents sharp, ±30 cents at 5.5 Hz: a fifth of the
   * notes read in tune at 5 frames a second, none at 60).
   * The voice is seen crossing the edge when CFG.swingFrames frames over the
   * take do (crosses(): never one frame, a detector glitch or an onset), or
   * when `ok` notes are in tune in a take with `CFG.swingOut` of its pitches
   * outside the band. judge() then withholds the take only where judging it
   * could add a note in tune: one with a note in tune, or one not sung off
   * on one side (offOneSide()); the learner sharp or flat throughout hears
   * the arrow. Steady singing, in tune or not, and a glide onto the note are
   * judged as before; a wide vibrato (±50 cents and more) centred on the
   * note is mostly not judged rather than called off pitch. Not seen: a
   * vibrato whose rate is the frame rate (5 Hz at 5 a second), read at the
   * same point of its cycle each frame, looks steady; and a drift that rests
   * in the band for a whole note and only enters or leaves it between notes.
   * Measured (three phrases, eight phases, even and ±15–30 % jittered
   * clocks; tests/node/class-harmony-line.test.mjs and the report in
   * docs/65): a vibrato centred 45–60 cents off is in tune on at most 1 % of
   * notes at 5–7 frames a second, none on an even clock; but on up to 9 %
   * when its rate is the frame rate's. A singer 45 cents sharp or 50 flat
   * with a real voice's scatter is judged on 96–100 % of takes, 93 % and
   * more of the notes off with the arrow, none in tune. The right singer:
   * one glitch frame or a note found 80 ms early is judged (a glitch's note
   * then "short" on most takes under 10 a second, and "off" on 1 in 120
   * when the glitch is the last frame before a step of a semitone); a voice
   * 20 cents off with 10 cents of scatter not judged on 6–18 % of takes; a
   * centred vibrato past ±40 cents not judged on 93–100 % at 5–8 a second
   * (then the device's words, and the phrase moves on: see afterResult()),
   * and of ±80 cents 1–2 takes in 120 called off at 5–6. From 10 a second
   * the swing rule is off, and the median of two or three frames is not a
   * wide vibrato's centre: ±80 cents reads 0.15–0.41 of the notes in tune at
   * 10–12 a second (the rest mostly "short"), ±50 cents 0.43–0.78; from 16,
   * 0.96 and more. About 10 a second the rule is on or off with each take's
   * jitter (the browser's "10" is 9.6).
   */
  function swings(take, ok) {
    if (take.sec <= (take.steps * CFG.smoothSec) / 2) return false;
    if (take.acc.reduce((n, a) => n + crosses(a.cents), 0) >= CFG.swingFrames) return true;
    const all = [].concat(...take.acc.map((a) => a.cents));
    return ok > 0 && all.filter((c) => !inBand(c)).length >= CFG.swingOut * all.length;
  }
  /**
   * Whether the take was sung off on one side: the median of all its kept
   * pitches outside the band, and every note's median on that side, sharp
   * or flat. Asked only of a take with no note in tune (see withheld()), so
   * judging it cannot add one: a swing seen in it does not withhold it, and
   * the learner who sings sharp, the commonest slip, hears "↑".
   */
  function offOneSide(take, notes) {
    const c = S.median([].concat(...take.acc.map((a) => a.cents)));
    if (c == null || inBand(c)) return false;
    return notes.every((n) => n.cents == null || Math.sign(n.cents) === Math.sign(c));
  }
  /**
   * Why a take is not judged, or null when it is. "sparse": the frames came
   * too far apart to judge it, most of them more than S.FRAME_MAX_SEC apart
   * (under 4 a second: a breath and a wrong note fit between two of them
   * unseen), or the voice seen swinging across the band's edge under 10 a
   * second (see swings()) in a take with a note in tune, or not off on one
   * side (offOneSide()). "quiet": less than a quarter of the windows held
   * your voice.
   */
  function withheld(take, notes) {
    if (2 * take.stalls > take.steps) return "sparse";
    const voiced = take.acc.reduce((s, a) => s + voicedSec(a), 0);
    const total = take.wins.reduce((s, w) => s + (w.b - w.a), 0);
    if (voiced < Math.max(2 * CFG.minHold, 0.25 * total)) return "quiet";
    const ok = notes.filter((n) => n.verdict === "ok").length;
    return swings(take, ok) && (ok > 0 || !offOneSide(take, notes)) ? "sparse" : null;
  }
  /**
   * The take's result: each note's verdict and median cents, the counts, and
   * "scored", or "unheard" (nothing is counted then, the phrase comes back)
   * with `why` (see withheld()): "quiet", not enough of your voice, or
   * "sparse", too few frames to judge it.
   */
  function judge(take) {
    const notes = take.wins.map((w, i) => noteResult(take, w, i));
    const count = (v) => notes.filter((n) => n.verdict === v).length;
    const why = withheld(take, notes);
    return {
      notes,
      ok: count("ok"),
      melody: count("melody"),
      octave: count("octave"),
      short: count("short"),
      quiet: count("quiet"),
      miss: count("miss"),
      n: notes.length,
      outcome: why ? "unheard" : "scored",
      why
    };
  }

  /**
   * The speaker's level as heard in step 1, +6 dB: below it a frame on the
   * melody may be the speaker. `sec`: the seconds those levels stood for
   * (S.frameSec of each); without it, frames at 60 a second. Trusted from
   * CFG.bleedSec and 3 frames: 20 frames at 60 a second, as before, and at
   * 5 a second 0.6 s of the demo rather than 4 s.
   */
  function bleedFloor(dbs, sec) {
    const list = (dbs || []).filter(finite);
    const heard = finite(sec) ? sec : list.length / 60;
    if (list.length < 3 || heard < CFG.bleedSec) return null;
    return S.median(list) + CFG.bleedDb;
  }
  /**
   * The take's counts after a phrase. An unheard phrase counts nothing; one
   * too sparse to judge is only noted (`sparse`), so Stop can say why
   * nothing was measured.
   */
  function tally(t, r) {
    const out = Object.assign({ scored: 0, ok: 0, melody: 0, notes: 0, sparse: 0 }, t);
    if (r && r.why === "sparse") out.sparse += 1;
    if (!r || r.outcome !== "scored") return out;
    out.scored += 1;
    out.ok += r.ok;
    out.melody += r.melody;
    out.notes += r.n;
    return out;
  }
  /**
   * After a result: "again" (not judged: step 3 again), "rate" (after the
   * last phrase) or "next". `sparse`: takes in a row of this phrase too
   * sparse to judge; from CFG.sparseMax the phrase is left uncounted and the
   * lesson moves on.
   */
  function afterResult(idx, outcome, sparse) {
    if (outcome !== "scored" && !(sparse >= CFG.sparseMax)) return "again";
    return idx + 1 >= PHRASES.length ? "rate" : "next";
  }
  /** What Stop writes: only the count step 3 measured. The learner's own ratings stay theirs. */
  function stopPatches(t) {
    return t && t.scored > 0 ? { harmonyNotes: t.ok } : {};
  }

  /* —— Words, as [es, en] pairs ——
   *
   * A text built from pieces is assembled in both languages here and passed
   * to L() once, whole, by the browser side. A piece already turned into the
   * page's language and put into both halves (L(`A la melodía: ${L("notas",
   * "notes")}`, `Joined the melody: ${L("notas", "notes")}`)) records a mixed
   * pair, and the app's relabel() after a switch made once the take has
   * stopped then writes "Joined the melody: notas 1 y 2" (see
   * js/modes/melody-memory.js, stepPair).
   */

  /** Pieces joined in each language: a pair [es, en] gives each half its own, a string (numbers, symbols) the same to both. */
  function cat(...parts) {
    const half = (k) => parts.map((p) => (Array.isArray(p) ? p[k] : String(p))).join("");
    return [half(0), half(1)];
  }
  /** "2, 5 y 6" / "2, 5 and 6": note numbers as the learner counts them. */
  function listPair(items) {
    const list = (items || []).map(String);
    if (list.length < 2) return [list.join(""), list.join("")];
    const head = list.slice(0, -1).join(", ");
    const tail = list[list.length - 1];
    return [`${head} y ${tail}`, `${head} and ${tail}`];
  }
  function notesPair(n) {
    return n === 1 ? ["nota", "note"] : ["notas", "notes"];
  }
  /** "notas 2 y 5" / "notes 2 and 5": the numbers with their noun, singular for one. */
  function notesListPair(items) {
    return cat(notesPair(items.length), " ", listPair(items));
  }
  /** Note numbers (from 1) with verdict `v`. */
  function numsOf(r, v) {
    return r.notes.filter((n) => n.verdict === v).map((n) => n.i + 1);
  }
  /** Note numbers (from 1) heard an octave above (`sign` 1) or below (−1) the line. */
  function octNums(r, sign) {
    return r.notes.filter((n) => n.verdict === "octave" && Math.sign(n.oct) === sign).map((n) => n.i + 1);
  }
  /**
   * "Tu línea, una octava más arriba: notas 1, 2 y 3", one row per direction
   * heard: a phrase with notes an octave up and others down says both.
   */
  function octavePairs(r) {
    const up = octNums(r, 1);
    const down = octNums(r, -1);
    const rows = [];
    if (up.length) rows.push(cat(["Tu línea, una octava más arriba: ", "Your line, an octave higher: "], notesListPair(up)));
    if (down.length) rows.push(cat(["Tu línea, una octava más abajo: ", "Your line, an octave lower: "], notesListPair(down)));
    return rows;
  }
  /**
   * Notes with too little of your voice: said apart when what the microphone
   * heard there was mostly the speaker's melody (an estimate: a slip sung as
   * softly as the speaker reads the same).
   */
  function quietPair(r) {
    const speaker = r.notes.some((n) => n.verdict === "quiet" && n.bleedSec >= CFG.minHold);
    return cat(speaker ? ["Se oyó sobre todo el altavoz: ", "Mostly the speaker was heard: "] : ["Sin oírte: ", "Not heard: "], notesListPair(numsOf(r, "quiet")));
  }
  /** The notes off pitch, each with its arrow only when its centre sat outside the band (a note in tune is never called high or low). */
  function offItems(r) {
    return r.notes.filter((n) => n.verdict === "miss").map((n) => `${n.i + 1}${n.dir > 0 ? "↑" : n.dir < 0 ? "↓" : ""}`);
  }
  /**
   * The rows under a result, as { pair: [es, en], mark }: the count, the
   * slips onto the melody, your line in another octave, the notes too brief,
   * off pitch or not heard. `speakerUnknown`: step 1 never measured the
   * speaker (when it heard it, the note above the steps already says so).
   */
  function factPairs(r, speakerUnknown) {
    if (!r || r.outcome !== "scored") return [];
    const rows = [{ pair: [`Tu línea afinada (aprox.): ${r.ok} de ${r.n}`, `Your line in tune (approx.): ${r.ok} of ${r.n}`], mark: r.ok === r.n ? "ok" : null }];
    if (r.melody) rows.push({ pair: cat(["A la melodía: ", "Joined the melody: "], notesListPair(numsOf(r, "melody"))), mark: "melody" });
    if (r.octave) octavePairs(r).forEach((pair) => rows.push({ pair, mark: "octave" }));
    if (r.short) rows.push({ pair: cat(["Afinadas, pero por poco tiempo: ", "In tune, but too briefly: "], notesListPair(numsOf(r, "short"))), mark: null });
    const off = offItems(r);
    if (off.length) rows.push({ pair: cat(["Desafinadas (↑ alta, ↓ baja): ", "Off pitch (↑ high, ↓ low): "], listPair(off)), mark: "miss" });
    if (r.quiet) rows.push({ pair: quietPair(r), mark: null });
    if (r.melody && speakerUnknown) rows.push({ pair: ["Con altavoz, «a la melodía» es aproximado: usa auriculares.", "On a speaker, “joined the melody” is approximate: use headphones."], mark: null });
    return rows;
  }
  /**
   * What to do about a line heard an octave away: move the exercise to the
   * voice ("+" when the voice was higher). Notes both above and below: no
   * button fixes that, so stay in the line's own octave.
   */
  function octaveAdvicePair(r) {
    const up = octNums(r, 1).length > 0;
    const down = octNums(r, -1).length > 0;
    if (up && down) return ["Unas notas sonaron una octava más arriba y otras más abajo: quédate en la octava de tu línea.", "Some notes sounded an octave higher and others lower: stay in your line's octave."];
    return up
      ? ["Sonó una octava más arriba: toca «+» junto a octava.", "It sounded an octave higher: tap + beside octave."]
      : ["Sonó una octava más abajo: toca «−» junto a octava.", "It sounded an octave lower: tap − beside octave."];
  }
  /** The result's next move, most telling slip first. */
  function tipPair(r) {
    if (r.melody > 0) return cat(["En ", "On "], `${r.melody} `, notesPair(r.melody), [" te fuiste a la melodía (♪).", " you joined the melody (♪)."]);
    if (r.octave > 0) return octaveAdvicePair(r);
    if (r.short > 0) return ["Llega antes a cada nota y quédate en ella.", "Reach each note sooner and stay on it."];
    if (r.quiet > 0) return ["Canta tu línea hasta la última nota.", "Sing your line through to the last note."];
    return ["«Otra vez» repite esta frase.", "“Again” repeats this phrase."];
  }
  /**
   * A take the frames were too sparse to judge: the device, not the voice,
   * and what happens next (`moveOn`: the phrase stays uncounted, see
   * afterResult()). "I didn't hear enough" would send a learner who was
   * heard to sing louder.
   */
  function sparsePair(moveOn) {
    const why = ["Este dispositivo mide tu voz pocas veces por segundo y no pude juzgar la frase: ", "This device reads your voice too few times a second to judge the phrase: "];
    return cat(why, moveOn ? ["queda sin contar y seguimos.", "it stays uncounted and we move on."] : ["cierra otras apps o pestañas y cántala otra vez.", "close other apps or tabs and sing it again."]);
  }
  /**
   * The cue under a result: the count and the next move, one whole text in
   * each language. `sparse`: takes in a row of this phrase too sparse to
   * judge, this one included.
   */
  function resultPair(r, sparse) {
    if (r && r.why === "sparse") return sparsePair(sparse >= CFG.sparseMax);
    if (!r || r.outcome !== "scored") return ["No te oí lo bastante: otra vez, tú solo.", "I didn't hear enough: once more, on your own."];
    const of = [`${r.ok} de ${r.n} notas de tu línea afinadas`, `${r.ok} of ${r.n} notes of your line in tune`];
    if (r.ok === r.n) return cat("✓ ", of, [". ¡Mantuviste tu línea!", ". You kept your line!"]);
    return cat(of, ". ", tipPair(r));
  }
  /** Nothing measured because every take sung was too sparse to judge: the device, not the learner. */
  const SPARSE_NONE = Object.freeze(["Sin notas medidas: este dispositivo midió tu voz pocas veces por segundo para juzgarla.", "No notes measured: this device read your voice too few times a second to judge it."]);
  /** What Stop says of the take (the cue and the app's summary). */
  function summaryPair(t) {
    if (t && !t.scored && t.sparse) return SPARSE_NONE;
    if (!t || !t.scored) return ["Sin notas medidas: cuenta solo el paso 3 (tú solo).", "No notes measured: only step 3 (on your own) counts."];
    const of = [`${t.ok} de ${t.notes} notas de tu línea afinadas (aprox.)`, `${t.ok} of ${t.notes} notes of your line in tune (approx.)`];
    return t.melody ? cat(of, [` · ${t.melody} a la melodía`, ` · ${t.melody} onto the melody`]) : of;
  }
  /** The take's rows on the highway after Stop. `speakerHeard`: the microphone heard the speaker in step 1. */
  function reviewPairs(t, speakerHeard) {
    const rows = [];
    if (t && t.scored > 0) {
      rows.push([`Tu línea afinada (aprox.): ${t.ok} de ${t.notes} notas`, `Your line in tune (approx.): ${t.ok} of ${t.notes} notes`]);
      if (t.melody) rows.push(cat(["A la melodía: ", "Joined the melody: "], `${t.melody} `, notesPair(t.melody)));
    } else if (t && t.sparse) rows.push(SPARSE_NONE);
    else rows.push(["Sin notas medidas: cuenta el paso 3, cuando cantas tú solo.", "No notes measured: step 3 counts, when you sing on your own."]);
    if (speakerHeard) rows.push(["El micrófono oyó el altavoz: usa auriculares.", "The microphone heard the speaker: use headphones."]);
    return rows;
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
    takeDone,
    need,
    classify,
    newTake,
    feed,
    verdictOf,
    judge,
    bleedFloor,
    tally,
    afterResult,
    stopPatches,
    listPair,
    notesPair,
    factPairs,
    resultPair,
    summaryPair,
    reviewPairs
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
  /** A text built in both languages (H.*Pair), passed to L() once, whole, so a switch after Stop swaps all of it. */
  function say(pair) {
    return L(pair[0], pair[1]);
  }
  /**
   * The probe has not run long enough to know whether the speaker reaches
   * the microphone. It follows the kit's own count (K.bleedHeard needs 20
   * frames: 4 s of the demo at 5 frames a second); a shorter rule here would
   * drop the "use headphones" caveat while the kit cannot yet warn.
   */
  function probeUnknown(st) {
    return !(st.bleed && st.bleed.frames >= CFG.bleedMin);
  }
  function resultShown(st) {
    return !!st.last && (st.stopped || st.stage === 3 || (st.stage === 2 && !!st.s3 && st.s3.phase === "result"));
  }
  /** The step's demo plan as the kit reports it (a cut stays cut there). */
  function stepState(st) {
    return K.planState(st.stepPlan);
  }

  /* —— Words —— */

  function listenCue(st) {
    const ps = stepState(st);
    if (st.playFail) return L("No sonó la demo: toca «Escuchar otra vez».", "The demo did not sound: tap “Listen again”.");
    if (ps === "cut") return L("La demo se cortó: toca «Escuchar otra vez».", "The demo was cut: tap “Listen again”.");
    if (st.early >= 0.6) return L("Solo escucha por ahora: cantas en el paso siguiente.", "Just listen for now: you sing in the next step.");
    if (st.cursor && st.cursor.pass === 2) return L("Ahora con tu línea en el piano: la tuya es la de abajo.", "Now with your line on the piano: yours is the lower one.");
    return L("Primero la melodía sola. Escucha, sin cantar.", "First the melody alone. Listen, don't sing.");
  }
  function togetherCue(st) {
    if (st.playFail) return L("No sonó la guía: toca «Escuchar otra vez».", "The guide did not sound: tap “Listen again”.");
    if (stepState(st) === "cut") return L("La guía se cortó: toca «Escuchar otra vez».", "The guide was cut: tap “Listen again”.");
    return L("Canta tu línea, la del piano, bajo la melodía. Aquí no se puntúa.", "Sing your line, the piano's, under the melody. Nothing is scored here.");
  }
  function soloCue(st) {
    const s3 = st.s3;
    if (!s3) return "";
    if (s3.phase === "result") return st.last ? say(H.resultPair(st.last.r, st.sparse)) : "";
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
  /**
   * A note's chip after a result: ✓ and amber in tune, ♪ joined the melody,
   * 8ª your line an octave away, ✗ off, – not enough of it (too brief or not heard).
   */
  function chipOf(st, nt) {
    const name = nameOf(st, nt.harm);
    const v = nt.verdict;
    if (v === "ok") return { label: name, short: name, done: true };
    if (v === "melody") return { label: `♪ ${L("melodía", "melody")}`, short: "♪", done: false };
    if (v === "octave") return { label: `${L("8ª", "8ve")} ${name}`, short: L("8ª", "8ve"), done: false };
    if (v === "quiet" || v === "short") return { label: `– ${name}`, short: "–", done: false };
    return { label: `✗ ${name}`, short: "✗", done: false };
  }
  function chipsFor(st) {
    if (resultShown(st) && st.last.r.outcome === "scored") return st.last.r.notes.map((nt) => chipOf(st, nt));
    return st.ph.harmony.map((m) => ({ label: nameOf(st, m), short: nameOf(st, m), done: false }));
  }

  /** The rows under a result (H.factPairs), each passed to L() whole. */
  function factRows(st) {
    return H.factPairs(st.last && st.last.r, probeUnknown(st)).map((row) => ({ text: say(row.pair), mark: row.mark }));
  }
  /** A symbol for the eye and the same in words for a screen reader. */
  function markHtml(mark) {
    const m = {
      ok: ["✓", L("todas afinadas", "all in tune")],
      melody: ["♪", L("te uniste a la melodía", "joined the melody")],
      octave: [L("8ª", "8ve"), L("otra octava", "another octave")],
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
          "El micrófono oye el altavoz: tus notas cuentan igual; con auriculares se sabe mejor cuándo te vas a la melodía.",
          "The microphone hears the speaker: your notes still count; headphones tell better when you join the melody."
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
      // The octave first: an octave moved before the first frame builds the first phrase there (no demo thrown away)
      this._watchShift();
      st.lesson.start();
      this._trace(frame, now);
      st.lesson.frame(frame, now);
      this._paint(now);
    },
    onStop() {
      const st = this.state;
      st.stopped = true;
      const patches = Object.assign(H.stopPatches(st.tally), K.selfRatePatch(st));
      this._review();
      // The kit's selfRatePatch above stopped the lesson: Next and Replay are gone under the review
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
      st.tally = { scored: 0, ok: 0, melody: 0, notes: 0, sparse: 0 };
      st.s3 = null;
      st.last = null;
      // Takes in a row of this phrase too sparse to judge (see H.afterResult)
      st.sparse = 0;
      st.stepPlan = null;
      st.playFail = false;
      st.early = 0;
      st.cursor = null;
      st.bleedDb = [];
      st.bleedSec = 0;
      st.trace = kit ? new kit.Trace(8) : null;
      st.viz = { trace: st.trace || { pts: [] }, steps: [], i: -1, frac: null, dir: null, head: "", headAlt: [], right: "", rightAlt: [], headColor: null, marks: [], review: false, reviewRows: [], dim: false };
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
      if (frame && frame.sounding && frame.rawFreq && !K.refSounding()) st.early += S.frameSec(frame);
      if (stepState(st) === "done") return "next";
      this._follow(frame);
    },
    /** While the demo sounds and the learner is silent: how loud the speaker is at the microphone. */
    _probeLevel(frame) {
      const st = this.state;
      if (!st.stepPlan || !K.refSounding() || !K.levelTrusted(frame)) return;
      st.bleedDb.push(K.sampleOf(frame).db);
      st.bleedSec += S.frameSec(frame);
      if (st.bleedDb.length > 400) st.bleedDb.shift();
    },

    /* Step 2 — together (never scored) */
    _togetherEnter() {
      this._look();
      this._play(H.togetherEvents(this.state.ph).events);
    },
    _togetherFrame(frame) {
      if (stepState(this.state) === "done") return "next";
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
      // A phrase that got its result is done with, or one left uncounted (too sparse, again); one left unsung comes back
      if (s3 && s3.phase === "result" && st.last && H.afterResult(st.idx, st.last.r.outcome, st.sparse) !== "again") this._nextPhrase();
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
      const ps = stepState(st);
      // Cut (the app's piano, the octave): the phrase starts again, uncounted
      if (ps === "cut") {
        st.lesson.go(2);
        return;
      }
      s3.phase = tc >= plan.t0 + s3.ev.start ? "sing" : "prep";
      const s = K.sampleOf(frame, now);
      H.feed(s3.take, { tc, midi: s.sounding ? s.midi : null, db: s.db });
      // Judged once the demo has ended and the last note's window (moved by the output's delay) has closed
      if (ps === "done" && H.takeDone(s3.take, tc)) this._settle(H.judge(s3.take), now);
    },
    /** The speaker's level (+6 dB), when step 1 measured it and the level can be trusted (no automatic gain). */
    _floor(frame) {
      return K.levelTrusted(frame) ? H.bleedFloor(this.state.bleedDb, this.state.bleedSec) : null;
    },
    _settle(r, now) {
      const st = this.state;
      st.tally = H.tally(st.tally, r);
      st.sparse = r.why === "sparse" ? st.sparse + 1 : 0;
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
      const next = H.afterResult(st.idx, st.last.r.outcome, st.sparse);
      st.lesson.go(next === "again" ? 2 : next === "rate" ? 3 : 0);
    },
    _nextPhrase() {
      const st = this.state;
      st.idx = (st.idx + 1) % PHRASES.length;
      st.ph = H.phrase(st.idx, st.tonic);
      st.aimK = 0;
      st.sparse = 0;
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
      // On your own the trace fades (feedback fades as the learner takes over); the result shows it whole
      v.dim = st.stage === 2 && !resultShown(st);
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
      v.reviewRows = H.reviewPairs(t, K.bleedHeard(st)).map(say);
      v.head = t.scored > 0 ? L(`${t.ok} de ${t.notes} notas afinadas`, `${t.ok} of ${t.notes} notes in tune`) : L("Armoniza la frase", "Harmonise the phrase");
      v.headAlt = [];
      v.headColor = null;
      v.right = t.scored > 0 ? L(`${t.scored} ${t.scored === 1 ? "frase" : "frases"}`, `${t.scored} ${t.scored === 1 ? "phrase" : "phrases"}`) : "";
      v.rightAlt = [];
      v.dir = null;
      v.steps = st.last && st.last.r.outcome === "scored" ? st.last.r.notes.map((nt) => chipOf(st, nt)) : [];
      v.i = -1;
      v.dim = false;
      v.review = true;
      this._paintPanel(true);
    },
    _summary() {
      return say(H.summaryPair(this.state.tally));
    }
  });
})(typeof window !== "undefined" ? window : globalThis);
