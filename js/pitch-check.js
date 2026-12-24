/**
 * Chequeo de afinación: the unaided pitch check, and the per-note
 * measurement it shares with s9 (pitch match) and the scale steps.
 *
 * Modelled on the Seattle Singing Accuracy Protocol (Demorest et al., Music
 * Perception 2015; Pfordresher & Demorest 2020): single pitches on the first
 * five degrees of a key centred on the learner's comfortable pitch, half
 * with a voice model and half with the piano, then four-note patterns within
 * a fifth (the SSAP's six, Appendix A), with no feedback of any kind while it
 * runs. Each note is scored as the SSAP scores it:
 *
 * - its pitch comes from the central half of its voiced samples (the SSAP's
 *   "inter-quartile range of all extracted samples"), with any sample an
 *   octave away from the note's own median folded back to it (the SSAP
 *   shifts a sample an octave when it jumps over 300 c from the one before;
 *   both judge octaves against the note itself, never the target).
 *   The SSAP takes the median; this takes the mean of that half once
 *   readings over a semitone from its median are set aside, because the
 *   median of a few vibrato cycles cut mid-cycle sat up to 4.5 cents off on
 *   synthetic voices with ±25 c vibrato and the trimmed mean 1.7 (a vibrato
 *   is heard near its mean F0);
 * - its error is the signed difference from the target in cents, folded to
 *   the nearest octave of the target (a man answering a woman's voice an
 *   octave down matched it) with the octave kept beside it;
 * - a note more than 50 cents off is an error (the SSAP's criterion; its
 *   automated error rates matched hand-coded analyses at r = .92 in ideal
 *   conditions and .85 in a classroom, Pfordresher & Demorest 2020).
 *
 * The check's outcome is the mean absolute note error and the share of notes
 * within 50 cents. A note with no reading (silence, too short) is "no medido"
 * and is left out, never scored as zero or as a miss; a check where fewer
 * than 60 % of notes were measured has no outcome at all.
 *
 * The target never reaches the measurement (measureNote takes no target), so
 * a singer 100 cents off is stored 100 cents off: a gate that only listened
 * inside a band around the target would store such a singer as nothing, or
 * pull the reading towards the target (the defect this file replaced in s9
 * and the scales, which stored only notes that locked inside ±35–40 c).
 *
 * Works in a page (window.VTPitchCheck) and in Node (module.exports), with no
 * DOM: the screen is js/pitch-check-ui.js.
 */
(function (root) {
  "use strict";

  /** The protocol's version, stored with each check: a later change of items or timing is a new version. */
  const PROTOCOL = "chequeo-ssap-1";
  /** Degrees 1-5 of a major scale, in semitones above the tonic. */
  const DEGREES = [0, 2, 4, 5, 7];
  /** The voice model's five single pitches, then the piano's, by index into DEGREES (SSAP: a different order). */
  const VOICE_ORDER = [2, 0, 4, 1, 3];
  const PIANO_ORDER = [4, 1, 3, 0, 2];
  /** The SSAP's four-note patterns (Appendix A: D-R-M-S, S-F-M-D, D-S-F-M, S-D-R-M, D-M-R-S, S-M-F-D). */
  const PATTERNS = [
    [0, 2, 4, 7],
    [7, 5, 4, 0],
    [0, 7, 5, 4],
    [7, 0, 2, 4],
    [0, 4, 2, 7],
    [7, 4, 5, 0]
  ];
  /** The practice pattern before the six scored ones (the SSAP has one); never scored. */
  const PRACTICE_PATTERN = [0, 2, 4, 2];
  /** A note within this many cents of its target is accurate (Demorest & Pfordresher 2015). */
  const TOL_CENTS = 50;
  /** A note needs at least this much voiced sound to be measured; under it the note is "no medido". */
  const MIN_VOICED_MS = 250;
  /** Frames are about 1/60 s apart in the browser; a sample without its own dt counts this long. */
  const FRAME_MS = 1000 / 60;
  /** The longest a sample may count (ms): longer is a stall, not singing. */
  const MAX_FRAME_MS = 200;
  /**
   * Half the window (ms) the pitch line is smoothed over before steps are
   * looked for: 180 ms, about one cycle of a 5-7 Hz vibrato, so a ±100 c
   * vibrato reads as one held pitch while a note held 250 ms still steps.
   */
  const SMOOTH_MS = 90;
  /** A reading this far (semitones) from the central half's median is a stray: past a ±100 c vibrato's peaks. */
  const STRAY_SEMIS = 1.5;
  /**
   * The shortest central half (ms) measured with a taper (taperedMean): two
   * cycles of a 4.5 Hz vibrato, the slowest of the usual 4.5-7 Hz rates
   * (Prame 1994; Sundberg 1987). A single note's central half is about
   * 700 ms; a pattern note's about 300 ms, which keeps the plain mean.
   */
  const TAPER_MIN_MS = 450;
  /**
   * The vibrato rates (Hz) a shorter central half is fitted for
   * (vibratoCentre): around the usual 4.5-7 Hz (Prame 1994; Sundberg 1987),
   * from an elderly singer's slow 4 Hz to 8 Hz. A best fit at either end of
   * the range is a slower wobble, a drift or a faster tremor, which these few
   * readings cannot tell from the pitch centre: those keep the plain mean.
   */
  const VIB_FIT = { minHz: 3.5, maxHz: 9, stepHz: 0.1 };
  /** The fewest readings the vibrato fit runs on: more than its four unknowns (centre, two sinusoid terms, rate). */
  const FIT_MIN_READINGS = 6;
  /**
   * The fewest pitch readings a second a note is measured from. The app reads
   * the pitch once per drawn frame; a phone drawing fewer frames reads a
   * 5-7 Hz vibrato at nearly one phase, and the mean lands off: at 8-10
   * frames a second up to 14-25 c off on ±30 c vibrato, at 11 or more no
   * worse than at 60 (synthetic sweep, docs/74 section 3). Below it the
   * note is "no medido" (reason "few"), not a number.
   */
  const MIN_READINGS_PER_SEC = 11;
  /** Fewer than this share of notes measured: the check has no outcome. */
  const MIN_MEASURED_SHARE = 0.6;
  /** Each answer's time-out (ms after the answer window opens). */
  const TIMEOUT_MS = { single: 4000, pattern: 6500 };
  /** A comfortable pitch this far from the first check's (semitones) gets a new key; nearer, the same key. */
  const KEY_REUSE_SEMIS = 3;
  /** The tonic's bounds (MIDI): Do2 to Do5, so every target stays inside the detector's 55-1050 Hz. */
  const TONIC_MIN = 36;
  const TONIC_MAX = 72;
  /**
   * The smallest change in mean absolute error that is more than measurement
   * noise, at 95 %, from the synthetic test-retest run (qa/eval/pitch-check-retest.mjs,
   * its report qa/eval/pitch-check-retest.json: 30 singers in three tiers,
   * pooled MDC95 17.5 c, ICC(2,1) 0.97), rounded up. Provisional: it models
   * the detector and a singer's note-to-note scatter, not a learner's
   * day-to-day change; the pilot's real retest replaces it (docs/74
   * section 10). tests/node/pitch-check.test.mjs fails if it drops below the
   * report's pooled value.
   */
  const MDC95_CENTS = 18;
  /**
   * How many checks a profile keeps: the newest, and always its first check
   * with an outcome (the baseline any change is told against). A check every
   * 2 to 4 weeks is 6 to 12 months of them.
   */
  const KEEP = 12;
  /**
   * Days after a check before the next one is worth taking: sooner, a change
   * is mostly retest familiarity and day-to-day noise, not learning.
   */
  const REPEAT_DAYS = 14;

  /* —— Numbers —— */

  function hzToMidi(f) {
    return 69 + 12 * Math.log2(f / 440);
  }
  function midiToHz(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }
  function median(a) {
    if (!a.length) return null;
    const s = a.slice().sort((x, y) => x - y);
    const h = s.length >> 1;
    return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
  }
  function mean(a) {
    return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  }
  function sd(a) {
    if (a.length < 2) return null;
    const m = mean(a);
    return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1));
  }
  function round(x, places) {
    if (!Number.isFinite(x)) return null;
    const k = Math.pow(10, places);
    return Math.round(x * k) / k;
  }
  function isHz(f) {
    return typeof f === "number" && Number.isFinite(f) && f > 0;
  }

  /* —— One note, measured without its target —— */

  /**
   * A sample's duration in ms: its wall time since the sample before, so a
   * slow phone drawing 10 frames a second still counts a 0.5 s note as
   * 0.5 s (a frame's time capped at 50 ms counted it as 0.25 s, "too
   * short"). Over MAX_FRAME_MS is a stall, not singing.
   */
  function dtOf(s) {
    const dt = Number(s && s.dt);
    return Number.isFinite(dt) && dt > 0 ? Math.min(dt, MAX_FRAME_MS) : FRAME_MS;
  }

  /**
   * The voiced samples of a note, in time order, each as { hz, dt, at }: at
   * is the time it was read, its end in ms on the note's clock. An unvoiced
   * sample's time runs that clock on (a vibrato keeps moving through a
   * dropout) but is no reading, so it adds to no voiced time. Samples a
   * pattern was cut from carry their own `at` (stampTimes, on the answer's
   * clock, before the cut sets the unvoiced ones aside); those win when
   * every voiced sample has one.
   */
  function voicedOf(samples) {
    const out = [];
    let clock = 0;
    let stamped = true;
    for (const s of Array.isArray(samples) ? samples : []) {
      clock += dtOf(s);
      if (!s || !isHz(s.hz)) continue;
      stamped = stamped && Number.isFinite(s.at);
      out.push({ hz: s.hz, dt: dtOf(s), at: clock, own: s.at });
    }
    return stamped ? out.map((v) => Object.assign(v, { at: v.own })) : out;
  }

  /**
   * An answer's samples, each with `at`: its end in ms since the answer
   * opened, unvoiced samples' time included. Stamped before a pattern is cut
   * into notes, so each note's readings keep the times they were read across
   * the dropouts the cut leaves out.
   */
  function stampTimes(samples) {
    let clock = 0;
    return (Array.isArray(samples) ? samples : []).map((s) => {
      clock += dtOf(s);
      return Object.assign({}, s, { at: clock });
    });
  }

  /**
   * The pitch a note was sung at, from its samples alone: { status: "ok",
   * sung (MIDI, fractional), spread (cents, the central half's IQR),
   * voicedMs, n } or { status: "none", reason: "silence" | "short" | "few", voicedMs }.
   * @param {{hz: number|null, dt?: number}[]} samples In time order.
   */
  /**
   * The mean of a note's readings under a Hann taper over their time span,
   * each reading weighted by its own time (dt): the pitch centre with the
   * vibrato's leakage taken out. A plain mean over T s of a vibrato of rate f
   * and depth A is off by up to A * |sin(pi f T)| / (pi f T), whatever the
   * detector: 9 c for a ±100 c vibrato over the 3.5 cycles of a single
   * note's central half. The taper leaves about A / (pi f T (f^2 T^2 - 1)),
   * under 1 c there; it shares the plain mean's onset and decay (the central
   * half is the same) and spends a 1.5 times wider noise band. Under two
   * vibrato cycles (TAPER_MIN_MS) the taper leaks more than the plain mean
   * (half the depth at one cycle, where the plain mean leaks none), so a
   * shorter span, a pattern note's, is measured by shortCentre.
   * @param {number[]} core MIDI readings in time order.
   * @param {number[]} dts Each reading's time (ms).
   * @param {number[]} ats Each reading's end on the note's clock (ms), dropouts included.
   * @param {(m: number) => boolean} keep Which readings count.
   * @returns {{sung: number, how: string}} The centre (MIDI) and how it was
   *   found: "taper", or shortCentre's "fit", "mean" or "sparse".
   */
  function taperedMean(core, dts, ats, keep) {
    const total = dts.reduce((t, d) => t + d, 0);
    if (!(total >= TAPER_MIN_MS)) return shortCentre(core, dts, ats, keep);
    // The window over voiced time: a dropout breaks a Hann window wherever it
    // is placed, and the readings at their clock times leaked no less
    // (2026-12-15, docs/74 section 8 item 15)
    let at = 0;
    let sum = 0;
    let weight = 0;
    core.forEach((m, i) => {
      const w = Math.pow(Math.sin((Math.PI * (at + dts[i] / 2)) / total), 2) * dts[i];
      at += dts[i];
      if (!keep(m)) return;
      sum += w * m;
      weight += w;
    });
    return { sung: weight > 0 ? sum / weight : mean(core.filter(keep)), how: "taper" };
  }

  /**
   * A central half too short for the taper (a pattern note's, about 1.4
   * cycles of a 5.5 Hz vibrato): the centre of a vibrato fitted through its
   * readings at the times they were read (vibratoCentre), or their plain
   * mean when no vibrato rate fits. The plain mean of part of a cycle is off
   * by up to A * |sin(pi f T)| / (pi f T): 2.2 c for a ±10 c vibrato over
   * 260 ms, 22 c for a ±100 c one, and a busy device's uneven frames (26 ms
   * on average in CI, 2026-12-15) bunch the readings at one phase and add
   * more (up to 5 c at ±10 c). The fit takes the vibrato out wherever the
   * readings fall in time. A central half read fewer than FIT_MIN_READINGS
   * times (under about 23 readings a second, a slow or busy device) is
   * "sparse": it keeps the plain mean, and the note says so (docs/74 section
   * 3). Nothing read from outside the central half does better there: the
   * whole note's vibrato carried into it took a scoop for a vibrato, up to
   * 330 c off (2026-12-24).
   */
  function shortCentre(core, dts, ats, keep) {
    const ts = [];
    const ms = [];
    core.forEach((m, i) => {
      if (!keep(m)) return;
      // A reading is the pitch of the audio up to its frame's own time: the frame's end, on a clock a dropout does not stop
      ts.push(ats[i] / 1000);
      ms.push(m);
    });
    const centre = vibratoCentre(ts, ms);
    if (centre != null) return { sung: centre, how: "fit" };
    return { sung: mean(ms), how: ms.length < FIT_MIN_READINGS ? "sparse" : "mean" };
  }

  /**
   * The least-squares centre c of c + a sin(2 pi f t) + b cos(2 pi f t)
   * through readings `ms` (MIDI) read at times `ts` (s), for the vibrato
   * rate f (Hz) in VIB_FIT that fits best; null with too few readings or a
   * best rate at either end of the range (a movement no vibrato makes in this
   * span). Every reading counts once: the model, not a weight, takes care of
   * when it was read.
   */
  function vibratoCentre(ts, ms) {
    if (ms.length < FIT_MIN_READINGS) return null;
    const steps = Math.round((VIB_FIT.maxHz - VIB_FIT.minHz) / VIB_FIT.stepHz);
    let best = null;
    for (let k = 0; k <= steps; k++) {
      const fit = sineFit(ts, ms, VIB_FIT.minHz + k * VIB_FIT.stepHz);
      if (fit && (!best || fit.rss < best.rss)) best = Object.assign(fit, { k });
    }
    if (!best || best.k === 0 || best.k === steps) return null;
    return best.c;
  }

  /** Least squares of c + a sin + b cos at `hz` through (ts, ms): { c, rss }, or null when the system is singular. */
  function sineFit(ts, ms, hz) {
    const w = 2 * Math.PI * hz;
    const m0 = ms[0];
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const B = [0, 0, 0];
    const rows = ms.map((m, i) => [1, Math.sin(w * ts[i]), Math.cos(w * ts[i]), m - m0]);
    rows.forEach((x) => {
      for (let r = 0; r < 3; r++) {
        B[r] += x[r] * x[3];
        for (let c = 0; c < 3; c++) A[r][c] += x[r] * x[c];
      }
    });
    const sol = solve3(A, B);
    if (!sol) return null;
    const rss = rows.reduce((t, x) => t + Math.pow(x[3] - sol[0] - sol[1] * x[1] - sol[2] * x[2], 2), 0);
    return { c: m0 + sol[0], rss };
  }

  /** The 3x3 system A x = b by Cramer's rule, or null when A is singular. */
  function solve3(A, b) {
    const det = (M) =>
      M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    const D = det(A);
    if (!(Math.abs(D) > 1e-12)) return null;
    return [0, 1, 2].map((k) => det(A.map((row, r) => row.map((v, c) => (c === k ? b[r] : v)))) / D);
  }

  function measureNote(samples) {
    const voiced = voicedOf(samples);
    const voicedMs = voiced.reduce((t, s) => t + s.dt, 0);
    if (!voiced.length) return { status: "none", reason: "silence", voicedMs: 0 };
    if (voicedMs < MIN_VOICED_MS) return { status: "none", reason: "short", voicedMs: Math.round(voicedMs) };
    if (voiced.length * 1000 < MIN_READINGS_PER_SEC * voicedMs) return { status: "none", reason: "few", voicedMs: Math.round(voicedMs) };
    const ms = voiced.map((s) => hzToMidi(s.hz));
    // The SSAP's octave-jump rule, against the note's own median (the majority octave)
    const anchor = median(ms);
    const folded = ms.map((m) => m - 12 * Math.round((m - anchor) / 12));
    // The central half, in time order
    const lo = Math.floor(folded.length / 4);
    const hi = Math.max(lo + 1, Math.ceil((folded.length * 3) / 4));
    const core = folded.slice(lo, hi);
    const sorted = core.slice().sort((a, b) => a - b);
    const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    // The pitch centre: the tapered mean of the central half once stray
    // readings (over STRAY_SEMIS from its middle reading) are set aside; a
    // semitone cut the peaks of a ±100 c vibrato on one side and left single
    // notes 17-19 c off. A vibrato's pitch is heard near the mean of its F0
    // (Shonle & Horan 1980); the median of a few vibrato cycles cut mid-cycle
    // sits up to a fifth of its depth off. The middle reading is one that was
    // sung (the lower of the two middle ones), so a central half split evenly
    // between two pitches over 2 x STRAY_SEMIS apart keeps one of them, not
    // nothing.
    const mid = sorted[(sorted.length - 1) >> 1];
    const keep = (m) => Math.abs(m - mid) <= STRAY_SEMIS;
    const centre = taperedMean(core, voiced.slice(lo, hi).map((s) => s.dt), voiced.slice(lo, hi).map((s) => s.at), keep);
    return {
      status: "ok",
      sung: centre.sung,
      // How the centre was found (taperedMean): "sparse" is a central half read too seldom to fit a vibrato out
      centre: centre.how,
      spread: (q(0.75) - q(0.25)) * 100,
      voicedMs: Math.round(voicedMs),
      n: voiced.length
    };
  }

  /**
   * A measured note against its target, as stored: raw signed cents (sung
   * minus target), the same folded to the target's nearest octave, its
   * absolute value and the octave between them. A note with no reading keeps
   * its target and its reason, and every number null.
   * @param {object} meas measureNote's answer.
   * @param {number} target Target MIDI (whole).
   * @param {{timedOut?: boolean, seg?: string}} [extra]
   */
  function scoreNote(meas, target, extra) {
    const base = { target, timedOut: !!(extra && extra.timedOut), voicedMs: (meas && meas.voicedMs) || 0 };
    if (extra && extra.seg) base.seg = extra.seg;
    // Practice only: how long the learner sang while the app's own sound played (a speaker can bleed into it)
    if (extra && extra.overlapMs > 0) base.overlapMs = Math.round(extra.overlapMs);
    if (!meas || meas.status !== "ok" || !Number.isFinite(target)) {
      return Object.assign(base, { status: "none", reason: (meas && meas.reason) || "silence", sung: null, raw: null, cents: null, abs: null, octave: null });
    }
    const raw = (meas.sung - target) * 100;
    // "|| 0": a note a few cents flat is octave 0, not −0
    const octave = Math.round(raw / 1200) || 0;
    const cents = raw - 1200 * octave;
    return Object.assign(base, {
      status: "ok",
      sung: round(meas.sung, 3),
      raw: round(raw, 1),
      cents: round(cents, 1),
      abs: round(Math.abs(cents), 1),
      octave,
      spread: round(meas.spread, 1),
      // Read too seldom to fit the vibrato out (measureNote's centre): its plain mean keeps part of the vibrato (docs/74 section 3)
      sparse: meas.centre === "sparse"
    });
  }

  /**
   * A practice take's notes as the take keeps them (js/storage.js, `pitch`):
   * one short row per note, [target MIDI, raw signed cents or null, flags],
   * flags 1 = the note's time ran out before it locked, 2 = sung while the
   * app's own sound played. The folded and absolute cents and the octave
   * follow from the raw cents (unpackNotes); 64 notes at most.
   */
  function packNotes(notes) {
    return (Array.isArray(notes) ? notes : []).slice(0, 64).map((n) => [
      n.target,
      n.status === "ok" && Number.isFinite(n.raw) ? n.raw : null,
      (n.timedOut ? 1 : 0) | (n.overlapMs > 0 ? 2 : 0)
    ]);
  }

  /** A take's packed notes read back as notes: target, raw, cents, abs, octave, timedOut, overlap. */
  function unpackNotes(packed) {
    return (Array.isArray(packed) ? packed : [])
      .filter((r) => Array.isArray(r) && Number.isFinite(r[0]))
      .map(([target, raw, flags]) => {
        const f = Number(flags) || 0;
        const base = { target, timedOut: !!(f & 1), overlap: !!(f & 2) };
        if (!Number.isFinite(raw)) return Object.assign(base, { status: "none", raw: null, cents: null, abs: null, octave: null });
        const octave = Math.round(raw / 1200) || 0;
        const cents = round(raw - 1200 * octave, 1);
        return Object.assign(base, { status: "ok", raw, cents, abs: Math.abs(cents), octave });
      });
  }

  /**
   * A check's note as its record keeps it, in one short row (a profile syncs
   * under 512 KB, and the write as a page closes under 60 KB, js/sync.js):
   * [target MIDI, raw signed cents | null, absolute cents | null, voiced ms,
   * spread cents | null, flags, reason when not measured], flags 1 = its time
   * ran out, 4 = a pattern split by time (no clear steps), 8 = its centre read
   * too seldom to fit the vibrato out (`sparse`). About 2 KB a check.
   */
  function packCheckNote(note) {
    const n = note || {};
    const flags = (n.timedOut ? 1 : 0) | (n.seg === "time" ? 4 : 0) | (n.sparse ? 8 : 0);
    const voiced = Math.round(n.voicedMs || 0);
    if (n.status !== "ok" || !Number.isFinite(n.raw)) return [n.target, null, null, voiced, null, flags, n.reason || "silence"];
    return [n.target, n.raw, n.abs, voiced, Number.isFinite(n.spread) ? n.spread : null, flags];
  }

  /** A packed check note read back: the fields scoreNote gives, but `sung`. */
  function unpackCheckNote(row) {
    const r = Array.isArray(row) ? row : [];
    const f = Number(r[5]) || 0;
    const base = { target: r[0], timedOut: !!(f & 1), voicedMs: Number(r[3]) || 0 };
    if (f & 4) base.seg = "time";
    if (!Number.isFinite(r[1])) return Object.assign(base, { status: "none", reason: r[6] || "silence", raw: null, cents: null, abs: null, octave: null });
    const octave = Math.round(r[1] / 1200) || 0;
    return Object.assign(base, { status: "ok", raw: r[1], cents: round(r[1] - 1200 * octave, 1), abs: r[2], octave, spread: Number.isFinite(r[4]) ? r[4] : null, sparse: !!(f & 8) });
  }

  /** A record's trials with their notes read back (scoreTrial's shape). */
  function trialsOf(record) {
    return (record && Array.isArray(record.trials) ? record.trials : []).map((t) =>
      Object.assign({}, t, { notes: (Array.isArray(t.notes) ? t.notes : []).map(unpackCheckNote) })
    );
  }

  /* —— Four notes in one answer —— */

  /** Voiced runs split at gaps of unvoiced samples longer than gapMs. */
  function runsOf(samples, gapMs) {
    const runs = [];
    let cur = [];
    let gap = 0;
    for (const s of Array.isArray(samples) ? samples : []) {
      if (s && isHz(s.hz)) {
        if (gap > gapMs && cur.length) {
          runs.push(cur);
          cur = [];
        }
        gap = 0;
        cur.push(s);
      } else gap += dtOf(s);
    }
    if (cur.length) runs.push(cur);
    return runs;
  }

  /**
   * Each reading of a voiced run as the median pitch (MIDI) of the run's
   * readings within SMOOTH_MS of it in time: a vibrato and a stray reading
   * flatten out, a held step stays. Used to find steps only; a note's pitch
   * is measured from its raw readings.
   */
  function smoothLine(run) {
    const at = [];
    let t = 0;
    for (const s of run) {
      at.push(t + dtOf(s) / 2);
      t += dtOf(s);
    }
    const m = run.map((s) => hzToMidi(s.hz));
    return m.map((_, i) => median(m.filter((__, j) => Math.abs(at[j] - at[i]) <= SMOOTH_MS)));
  }

  /**
   * A voiced run split where the pitch steps: a new note starts at the first
   * reading whose smoothed pitch sits more than 60 cents from the current
   * note's (its smoothed readings' median). Smoothed, so a ±80-100 c vibrato
   * is not a step and a stray reading (an octave slip between notes) starts
   * nothing; the 180 ms window is also what a step must last, in time, so a
   * phone at 11 frames a second splits the same notes. Judged against the
   * sung line only.
   */
  function splitAtSteps(run) {
    const line = smoothLine(run);
    const out = [];
    let cur = [];
    let curLine = [];
    run.forEach((s, i) => {
      if (cur.length && Math.abs(line[i] - median(curLine)) * 100 > 60) {
        out.push(cur);
        cur = [];
        curLine = [];
      }
      cur.push(s);
      curLine.push(line[i]);
    });
    if (cur.length) out.push(cur);
    return out;
  }

  function durMs(seg) {
    return seg.reduce((t, s) => t + dtOf(s), 0);
  }

  /**
   * One voiced run's segments with each one too short to be measured (under
   * MIN_VOICED_MS) joined to the segment after it, or the last to the one
   * before: a beginner's scoop up to a note (100-250 ms gliding from 1-2
   * semitones under) belongs to that note, where measureNote's trim sets it
   * aside, not to a note of its own that pushes the real notes onto the
   * wrong targets.
   */
  function joinGlides(segs) {
    const out = [];
    let carry = [];
    for (const seg of segs) {
      carry = carry.concat(seg);
      if (durMs(seg) >= MIN_VOICED_MS) {
        out.push(carry);
        carry = [];
      }
    }
    if (carry.length && out.length) out[out.length - 1] = out[out.length - 1].concat(carry);
    else if (carry.length) out.push(carry);
    return out;
  }

  /** Merge the two neighbours that sit closest (`apart`), until `n` remain. */
  function mergeClosest(segs, n) {
    const out = segs.slice();
    while (out.length > n) {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i + 1 < out.length; i++) {
        const d = apart(out[i], out[i + 1]);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      out.splice(best, 2, Object.assign(out[best].concat(out[best + 1]), { run: out[best].run }));
    }
    return out;
  }

  /**
   * How far apart two neighbouring pieces are, in semitones. Within one
   * voiced line: the jump where they meet, so a glide too long to be joined
   * (250 ms or more) still merges with the note it meets rather than a
   * neighbour sung at its pitch. Across a silence: their medians' distance.
   */
  function apart(a, b) {
    const mid = (seg) => median(seg.map((s) => hzToMidi(s.hz)));
    if (a.run !== b.run) return Math.abs(mid(a) - mid(b));
    return Math.abs(mid(a.slice(-3)) - mid(b.slice(0, 3)));
  }

  /**
   * Halve the longest segment in time while there are fewer than `n`, but
   * only one long enough to hold two notes: at least 1.6 times an even share
   * of the sung time (and two measurable halves). One long legato line on a
   * single pitch is cut into notes; three distinct notes sung for four stay
   * three, the fourth "missing", rather than shifted onto the wrong targets.
   */
  function splitLongest(segs, n) {
    const out = segs.slice();
    const share = out.reduce((t, seg) => t + durMs(seg), 0) / n;
    const least = Math.max(2 * MIN_VOICED_MS, 1.6 * share);
    while (out.length < n) {
      let k = -1;
      for (let i = 0; i < out.length; i++) if (k < 0 || durMs(out[i]) > durMs(out[k])) k = i;
      if (k < 0 || durMs(out[k]) < least) break;
      const h = out[k].length >> 1;
      out.splice(k, 1, out[k].slice(0, h), out[k].slice(h));
    }
    return out;
  }

  /**
   * One answer's samples cut into `n` notes, in order, from the sung line
   * alone: voiced runs (a "du" between notes leaves a gap), each split where
   * the pitch steps, a glide too short to be a note joined to the note it
   * leads into, segments shorter than 100 ms dropped; then the closest
   * neighbours merged while there are too many, or a segment long enough for
   * two notes halved in time while there are too few ("time": a legato line
   * on one pitch is still measured, not left out). A note still without a
   * segment is "missing". Returns { segs, how: "steps" | "time" }.
   */
  function segmentNotes(samples, n) {
    const found = runsOf(samples, 60).flatMap((run, r) =>
      joinGlides(splitAtSteps(run))
        .filter((seg) => durMs(seg) >= 100)
        .map((seg) => Object.assign(seg, { run: r }))
    );
    if (found.length >= n) return { segs: mergeClosest(found, n), how: "steps" };
    const segs = splitLongest(found, n);
    return { segs, how: segs.length > found.length ? "time" : "steps" };
  }

  /* —— The protocol —— */

  /**
   * The key for a check: the tonic puts degree 3 on the learner's comfortable
   * pitch (the SSAP's rule), and a learner whose comfortable pitch is within
   * KEY_REUSE_SEMIS of their first check's keeps its key, so two checks ask
   * for the same notes. Without a comfortable pitch (nothing heard in the
   * warm-up) the previous key, else C3 shifted by the learner's octave.
   * @param {number|null} comfort Comfortable pitch (MIDI) or null.
   * @param {{tonic: number, comfort: number|null}|null} baseKey The first check's key.
   * @param {number} [octaveShift] The app's octave shift, for the fallback.
   */
  function chooseKey(comfort, baseKey, octaveShift) {
    const clamp = (t) => Math.max(TONIC_MIN, Math.min(TONIC_MAX, Math.round(t)));
    const base = baseKey && Number.isFinite(baseKey.tonic) ? baseKey : null;
    if (!Number.isFinite(comfort)) {
      if (base) return { tonic: clamp(base.tonic), comfort: null, from: "previous" };
      return { tonic: clamp(48 + 12 * (Number(octaveShift) || 0)), comfort: null, from: "default" };
    }
    if (base && Number.isFinite(base.comfort) && Math.abs(comfort - base.comfort) <= KEY_REUSE_SEMIS) {
      return { tonic: clamp(base.tonic), comfort: round(comfort, 2), from: "previous" };
    }
    return { tonic: clamp(comfort - 4), comfort: round(comfort, 2), from: "comfort" };
  }

  /**
   * Every trial of a check in a key, in the order they run: the voice model's
   * five pitches, the piano's five, the practice pattern, the six patterns.
   * @returns {{kind: "voice"|"piano"|"pattern", practice?: boolean, targets: number[]}[]}
   */
  function planTrials(tonic) {
    const single = (kind, order) => order.map((i) => ({ kind, targets: [tonic + DEGREES[i]] }));
    return [
      ...single("voice", VOICE_ORDER),
      ...single("piano", PIANO_ORDER),
      { kind: "pattern", practice: true, targets: PRACTICE_PATTERN.map((d) => tonic + d) },
      ...PATTERNS.map((p) => ({ kind: "pattern", targets: p.map((d) => tonic + d) }))
    ];
  }

  /**
   * One trial's answer scored: each target against its note. A single pitch
   * is its whole answer; a pattern is cut into its notes first.
   * @param {{kind: string, targets: number[], practice?: boolean}} trial
   * @param {{hz: number|null, dt?: number}[]} samples The answer window's samples.
   * @param {{timedOut?: boolean}} [info]
   */
  function scoreTrial(trial, samples, info) {
    const timedOut = !!(info && info.timedOut);
    const out = { kind: trial.kind, timedOut, notes: [] };
    if (trial.practice) out.practice = true;
    if (trial.targets.length === 1) {
      out.notes.push(scoreNote(measureNote(samples), trial.targets[0], { timedOut }));
      return out;
    }
    const { segs, how } = segmentNotes(stampTimes(samples), trial.targets.length);
    trial.targets.forEach((t, i) => {
      const meas = segs[i] ? measureNote(segs[i]) : { status: "none", reason: "missing", voicedMs: 0 };
      out.notes.push(scoreNote(meas, t, { timedOut, seg: how }));
    });
    return out;
  }

  /* —— A check's outcome —— */

  /** Mean absolute error, share within ±50 c and mean signed error of some notes. */
  function stats(notes) {
    const ok = notes.filter((n) => n && n.status === "ok" && Number.isFinite(n.abs));
    const abs = ok.map((n) => n.abs);
    return {
      total: notes.length,
      measured: ok.length,
      meanAbs: round(mean(abs), 1),
      sdAbs: round(sd(abs), 1),
      pctWithin: ok.length ? Math.round((100 * ok.filter((n) => n.abs <= TOL_CENTS).length) / ok.length) : null,
      meanSigned: round(mean(ok.map((n) => n.cents)), 1)
    };
  }

  /**
   * The outcome of a check's scored trials (the practice pattern left out):
   * overall and per block. `valid` is false when fewer than 60 % of notes
   * were measured, and then the outcome numbers are null.
   */
  function summarize(trials) {
    const scored = (Array.isArray(trials) ? trials : []).filter((t) => t && !t.practice);
    const all = scored.flatMap((t) => t.notes || []);
    const overall = stats(all);
    const valid = overall.total > 0 && overall.measured >= Math.ceil(overall.total * MIN_MEASURED_SHARE);
    const blocks = {};
    ["voice", "piano", "pattern"].forEach((k) => {
      blocks[k] = stats(scored.filter((t) => t.kind === k).flatMap((t) => t.notes || []));
    });
    const out = Object.assign({ valid, tolCents: TOL_CENTS }, overall, { blocks });
    if (!valid) {
      out.meanAbs = null;
      out.pctWithin = null;
      out.meanSigned = null;
      out.sdAbs = null;
    }
    return out;
  }

  /**
   * The change from one check to the next, or null when either has no
   * outcome. A change counts only when it is larger than both the protocol's
   * MDC95 and this learner's own measurement noise (1.96 standard errors of
   * the difference of the two means, from each check's note-to-note spread);
   * anything less is "same": no arrow, "sin cambio medible".
   */
  function compare(prev, cur, mdc) {
    const a = prev && prev.summary;
    const b = cur && cur.summary;
    if (!a || !b || !a.valid || !b.valid) return null;
    const delta = round(b.meanAbs - a.meanAbs, 1);
    const own = Number.isFinite(a.sdAbs) && Number.isFinite(b.sdAbs) ? 1.96 * Math.sqrt((a.sdAbs * a.sdAbs) / a.measured + (b.sdAbs * b.sdAbs) / b.measured) : Infinity;
    const bar = round(Math.max(Number.isFinite(mdc) ? mdc : MDC95_CENTS, own), 1);
    const change = Math.abs(delta) > bar ? (delta < 0 ? "better" : "worse") : "same";
    const keyChanged = !!(prev.key && cur.key && prev.key.tonic !== cur.key.tonic);
    return { from: a.meanAbs, to: b.meanAbs, delta, bar, change, keyChanged };
  }

  /* —— Records —— */

  /**
   * A finished check as it is stored.
   * @param {{trials: object[], key: object, startedAt: number, endedAt: number, env?: object, now?: Date}} run
   */
  function makeRecord(run) {
    const now = run.now instanceof Date ? run.now : new Date();
    const d = now;
    const pad = (n) => String(n).padStart(2, "0");
    return {
      v: 1,
      protocol: PROTOCOL,
      id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `pc-${now.getTime()}`,
      at: now.toISOString(),
      day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      feedback: false,
      durationSec: Math.max(0, Math.round(((run.endedAt || 0) - (run.startedAt || 0)) / 1000)),
      key: run.key || null,
      env: run.env || {},
      // Every note kept, packed (packCheckNote): trialsOf reads them back
      trials: (run.trials || []).map(storedTrial),
      summary: summarize(run.trials || [])
    };
  }

  function storedTrial(t) {
    const out = { kind: t.kind, notes: (t.notes || []).map(packCheckNote) };
    if (t.practice) out.practice = true;
    if (t.timedOut) out.timedOut = true;
    return out;
  }

  /** A stored record read back: kept only if it has an id, a time and its trials as a list. */
  function isRecord(r) {
    return !!(r && typeof r === "object" && typeof r.id === "string" && typeof r.at === "string" && !Number.isNaN(Date.parse(r.at)) && Array.isArray(r.trials));
  }

  /** The records, newest first, without any that are malformed, and at most KEEP. */
  function tidy(list) {
    const seen = new Set();
    const all = (Array.isArray(list) ? list : [])
      .filter((r) => isRecord(r) && !seen.has(r.id) && seen.add(r.id))
      .sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
    if (all.length <= KEEP) return all;
    // The baseline stays: the oldest check with an outcome
    const base = all.filter((r) => r.summary && r.summary.valid).pop();
    const kept = all.slice(0, KEEP);
    return base && !kept.includes(base) ? kept.slice(0, KEEP - 1).concat(base) : kept;
  }

  /** The stored checks of the active profile, newest first (VTStorage keeps them per profile). */
  function list() {
    const S = root.VTStorage;
    return tidy(S && typeof S.getPitchChecks === "function" ? S.getPitchChecks() : []);
  }

  /** Keep a finished check. */
  function save(record) {
    const S = root.VTStorage;
    if (!isRecord(record) || !S || typeof S.setPitchChecks !== "function") return false;
    S.setPitchChecks(tidy([record, ...list()]));
    return true;
  }

  /**
   * What the app shows and any later guarantee may cite: the first check
   * with an outcome (the baseline), the latest, and the change between the
   * latest and the one before it. Nothing else in the app measures learning.
   */
  function outcome(records) {
    const valid = tidy(records || list()).filter((r) => r.summary && r.summary.valid);
    const latest = valid[0] || null;
    const previous = valid[1] || null;
    return {
      count: valid.length,
      baseline: valid.length ? valid[valid.length - 1] : null,
      latest,
      previous,
      change: previous ? compare(previous, latest) : null,
      mdc: MDC95_CENTS
    };
  }

  /**
   * The practice modes whose takes are scored on singing in tune (s9, the
   * scales, hum targets, solfège chords, songs): their score card and the Pro
   * tip speak of the check.
   */
  const PITCH_MODES = ["pitchMatch", "scaleSteps", "humTargets", "pitchChord", "pitchSong"];

  /** The arrow a change past the bar earns; a change inside it earns none. */
  const ARROW = { better: "↑", worse: "↓" };

  /**
   * What the app may say about pitch progress, from the checks alone (the
   * Historial card, the score card of a pitch exercise, the Pro tip):
   *  "first"  no check with an outcome yet;
   *  "wait"   one, under REPEAT_DAYS old: nothing to compare yet;
   *  "repeat" the latest is REPEAT_DAYS or more old;
   *  "result" two or more, the latest under REPEAT_DAYS old.
   * `arrow` is "↑" (less error, past the bar) or "↓" (more), else null.
   * @param {object[]} [records] the profile's checks (default: list())
   * @param {Date|number} [now]
   */
  function advice(records, now) {
    const o = outcome(records);
    const t = now instanceof Date ? now.getTime() : Number.isFinite(now) ? now : Date.now();
    if (!o.latest) return { kind: "first", outcome: o, arrow: null, days: null, dueIn: null };
    const days = Math.max(0, Math.floor((t - Date.parse(o.latest.at)) / 86400000));
    const dueIn = Math.max(0, REPEAT_DAYS - days);
    const kind = dueIn === 0 ? "repeat" : o.change ? "result" : "wait";
    return { kind, outcome: o, arrow: (o.change && ARROW[o.change.change]) || null, days, dueIn };
  }

  const API = {
    PROTOCOL,
    DEGREES,
    PATTERNS,
    PRACTICE_PATTERN,
    TOL_CENTS,
    MIN_VOICED_MS,
    MIN_READINGS_PER_SEC,
    MIN_MEASURED_SHARE,
    TIMEOUT_MS,
    MDC95_CENTS,
    KEEP,
    REPEAT_DAYS,
    PITCH_MODES,
    hzToMidi,
    midiToHz,
    median,
    measureNote,
    scoreNote,
    packNotes,
    unpackNotes,
    packCheckNote,
    unpackCheckNote,
    trialsOf,
    segmentNotes,
    chooseKey,
    planTrials,
    scoreTrial,
    summarize,
    compare,
    makeRecord,
    tidy,
    list,
    save,
    outcome,
    advice
  };
  root.VTPitchCheck = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
