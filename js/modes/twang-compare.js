/**
 * Twang (s35): a neutral Ney, then a brighter one at the same level, compared at the same loudness.
 *
 * A class-2 lesson mode (js/modes/class-kit.js). One note (C3, moved by the
 * learner's octave) and the vowel of "ney", in the kit's four steps:
 *
 *   1 · Listen       the piano gives the note, the demo voice sings a neutral
 *                    Ney, then a bright one at the same gain (the kit lowers
 *                    the bright one's peak so it is not louder)
 *   2 · Together     re-purposed as the calibration: the piano gives the note
 *                    and the learner sings three neutral Neys, soft, normal
 *                    and a bit stronger. Never scored: it teaches the app how
 *                    the learner's own neutral brightens as it gets louder
 *   3 · On your own  bright Neys (or Heys) at the normal level, each compared
 *                    with the learner's neutral AT THE SAME LEVEL; the only
 *                    step that is measured
 *   4 · How was it?  the kit's effort 0–10 and discomfort boxes
 *
 * What is measured: brightness, the energy at 2–4 kHz against 0.1–1 kHz of
 * the sound (VTClassScoring.ringDb, approx.), and the level before the MIC
 * slider. Louder singing alone tilts the spectrum flatter and raises that
 * ratio (about 1.5 dB per dB at 1.5–3 kHz against 0.5 dB low down), so a
 * bright take never counts on its raw brightness: each one is compared with
 * the line the learner's own three neutral takes draw (brightness against
 * level, VTClassScoring.fitLine, a 0.5 dB/dB slope when the three were too
 * close in level to draw one). A take counts when what is left over at its
 * own level is +3 dB or more (heuristic). A take louder than the calibrated
 * range is "louder, not brighter" and never counts, whatever its brightness.
 * The microphone hears the sound, not the throat: nothing here is called
 * epilaryngeal narrowing, and nothing claims "less effort".
 *
 * No comparison (and no count) when the take is off the note (±50 cents),
 * too short, softer or louder than the calibrated range (±2 dB), clipped,
 * picked up through a narrowband (Bluetooth) link that has nothing above
 * 3.6 kHz, sung on another vowel than the neutral's /e/ (an /i/ puts its
 * F2 and F3 in the 2–4 kHz band and would read "brighter"; checked from the
 * LPC formants at or below 300 Hz: F1 down, or, where F1 cannot be read, as
 * an /i/'s often cannot from C4 up, F2 up by more than twang's own rise), or
 * when the browser still adjusts the level by itself. Frames while the
 * starting note sounds are not the learner's (and, when the speaker was
 * heard in step 1, neither is the next 0.6 s); frames the Space key held
 * "sounding" carry no level. The level is at the microphone, so the
 * distance must stay what it was for the neutral: farther away, a plain Ney
 * would read brighter for its level (the cues say so).
 *
 * The pure decisions sit above the browser guard as VTClassLogic.twangCompare
 * so tests/node can run them without a page.
 */
(function (global) {
  "use strict";

  /* ——————————————————————— Pure decisions ——————————————————————— */

  const S = global.VTClassScoring;
  /** C3; the learner's octave moves it by whole octaves. */
  const NOTE = 48;
  /** A frame is on the note within ±50 cents (not folded: brightness changes with the octave). */
  const TOL = 50;
  /** Brightness rises about 0.5 dB per dB of level in a neutral voice; used when the takes are too close to draw a line. */
  const PRIOR = 0.5;
  /** The three neutral takes must span 3 dB for a slope of the learner's own. */
  const MIN_SPAN = 3;
  /** A bright take is compared within the calibrated levels ± 2 dB, never beyond. */
  const MARGIN = 2;
  /**
   * What is left over at the same level that counts as brighter (heuristic).
   * Stated trade-off on a slow phone: at 4 to 8 frames a second the residual
   * is the median of 3 to 11 frames instead of about 80, so a take within
   * 1–2 dB of this line sometimes counts where 60 fps reads "same". With 2 dB
   * of per-frame noise, a take 2 dB brighter counts 22 % of the time at 4 fps,
   * 15 % at 5–6, 12 % at 8, 7 % at 12 and 3 % at 20; 1 dB brighter 4–6 % at
   * 4–5 fps; a plain Ney 0–1 % (slow-phone review, simulated). A brightness
   * that swings ±2 dB with a 5–6 Hz vibrato aliases at 5–6 fps the same way.
   */
  const BRIGHT_DB = 3;
  /** The live band shown in step 3: the neutral's normal level ± 2 dB. */
  const BAND_DB = 2;
  /**
   * The live level behind that band: the median of the last half second of
   * sound, from 3 frames or more (one stray frame never sets it). At 4
   * frames a second, with the jitter of a busy phone, half a second often
   * holds 2: the last 3 are then kept while they span 1 s or less, so the
   * band stays down to about 2 frames a second (it lags up to 1 s there).
   */
  const LIVE_SEC = 0.5;
  const LIVE_N = 3;
  const LIVE_KEEP_SEC = 1;
  /**
   * Sound before a take opens, quiet that ends it, and the sound a take
   * needs, in wall seconds (S.stepSec: a frame counts the time since the one
   * before, up to 0.25 s). A take opens on two frames or more: at 5 frames a
   * second one frame is already 0.2 s, and one analysis window (a click, a
   * stray "n") is not a take.
   */
  const START_SEC = 0.15;
  const START_FRAMES = 2;
  const END_SIL = 0.6;
  const MIN_SOUND = 0.8;
  const MAX_TAKE = 8;
  /**
   * Seconds of steady frames on the note with a brightness reading a take
   * needs, from three frames or more: at 5 frames a second 0.4 s is two, and
   * the median of two is their mean, so one stray frame 6 dB brighter (a
   * click on the voice) alone makes a plain Ney the 3 dB that counts.
   */
  const MIN_USED = 0.4;
  const MIN_USED_FRAMES = 3;
  /** The share of the voiced time that must be on the note. */
  const ON_NOTE = 0.6;
  /**
   * A frame whose peak, before the MIC slider, reaches 98 % of full scale
   * clipped at the microphone. A take clipped on more than a quarter of its
   * frames on the note, and on two frames or more, is not compared: at 5
   * frames a second a 1 s take keeps 3, and one clipped frame (one 50 ms
   * peak) is not "too loud for the microphone".
   */
  const CLIP = 0.98;
  const CLIP_SHARE = 0.25;
  const CLIP_FRAMES = 2;
  /** With the speaker reaching the microphone, the reference's tail is ignored this long after it stops. */
  const BLEED_TAIL = 0.6;
  /**
   * The vowel check. Formants (LPC) are read only at or below 300 Hz, where
   * they are not just the harmonics, and F1 only at 1.8·F0 or more (s20's
   * rule). A bright take whose F1 or F2 is more than ln 0.3 (about 26 %)
   * under the neutral's is another vowel: /i/ drops F1, /a/ /o/ /u/ drop F2.
   * Twang raises both, so a rise alone is not another vowel.
   * From C4 up the LPC reads a formant at or near a harmonic (one harmonic
   * step at C4 is about 11 % of F2), so an F2 rise cannot tell twang's own
   * (read +5 to +19 %) from the spread /i/ (read +11 to +14 %), and is not
   * used. F1 can: an /e/'s F1 is read at or above 1.8·F0 (near the 2nd
   * harmonic), an /i/'s under it (near the 1st). So when most of the
   * neutral's F1 readings sit above that line and most of the take's sit
   * under it (F1_UNDER), F1 fell a whole harmonic: another vowel. Twang
   * raises F1, never by that drop. A take or a neutral with fewer than 8
   * readings is not checked (stated trade-off), unless its frames are sparse
   * (a slow phone: at 5 a second a 1.6 s take keeps about 6 frames): then 3
   * readings or more that cover 0.4 s of the take are enough. At 20 frames a
   * second and up 0.4 s takes 8 frames anyway, so nothing changes there.
   * A take with sparse frames (fewer than 8 steady ones, or more than 60 ms
   * apart: under about 16 a second) has few chances to be read, and an
   * unchecked /i/ reads brighter. So there a take whose vowel was not read
   * where the neutral's was is not compared ("unread"), and a neutral take
   * whose vowel was not read is sung again, where a vowel can be read (C4
   * and under: F0 at or below 300 Hz). Both fail closed: they never count.
   * Stated limit: from about 17 to 30 frames a second a take is not sparse,
   * so a vowel read on few of its frames is compared unchecked, as it was at
   * every rate before. With formants read on 25 % of frames, 8 of 36 spread
   * /i/ takes counted at 17 fps, 14 of 36 at 20 and 6 of 36 at 30, against
   * 0 at 60 (simulated; a 30 fps cap such as a phone's low-power mode sits
   * in that band). And from 7 to 30 fps a 0.12 s staccato can open a take
   * that 60 fps never opens: a sounding frame's step counts the quiet before
   * it (unchanged from before this change).
   */
  const F0_MAX = 300;
  const F1_HARM = 1.8;
  const VOWEL_LN = 0.3;
  const F1_UNDER = 0.75;
  const MIN_FORMANT = 8;
  const MIN_FORMANT_FEW = 3;
  const MIN_FORMANT_SEC = 0.4;
  const SPARSE_SEC = 0.06;
  /** Bright takes compared between two "How was it?" steps. */
  const BLOCK = 4;
  const RESULT_MS = 2500;
  const LEVELS = Object.freeze(["soft", "normal", "strong"]);
  const VARIANTS = Object.freeze(["ney", "hey"]);
  /** Verdicts that are a measurement (a count of 0 is still a count); the rest say why there is none. */
  const JUDGED = Object.freeze(["brighter", "same", "darker", "louder"]);

  function finite(x) {
    return typeof x === "number" && Number.isFinite(x);
  }
  function sumDt(list) {
    return list.reduce((s, f) => s + (finite(f.dt) ? f.dt : 0), 0);
  }
  /** The lesson's note for an octave shift. */
  function noteFor(shift) {
    return NOTE + 12 * (Math.round(Number(shift)) || 0);
  }
  /** Whether a pitch (MIDI) is within ±50 cents of the note. */
  function onNote(midi, note) {
    return finite(midi) && Math.abs(midi - note) * 100 <= TOL;
  }

  /**
   * Step 1: the note on the piano, then the demo voice on "e": neutral, then
   * bright at the same gain. Times in s from the plan's start.
   */
  function listenEvents(note) {
    const parts = Object.freeze([
      Object.freeze({ kind: "note", t0: 0, t1: 1.0 }),
      Object.freeze({ kind: "neutral", t0: 1.3, t1: 3.1 }),
      Object.freeze({ kind: "bright", t0: 3.6, t1: 5.4 })
    ]);
    const events = [
      { at: 0, dur: 1.0, midi: note, kind: "piano" },
      { at: 1.3, dur: 1.8, midi: note, kind: "voice", vowel: "e", twang: false },
      { at: 3.6, dur: 1.8, midi: note, kind: "voice", vowel: "e", twang: true }
    ];
    return { events, parts, total: 5.4 };
  }
  /** Which part of the demo sounds (or comes next) `t` s after its start: "note" | "neutral" | "bright" | "end", null before. */
  function partAt(t, parts) {
    if (!finite(t) || t < 0) return null;
    const p = (parts || []).find((q) => t < q.t1);
    return p ? p.kind : "end";
  }
  /** The starting note of a take (steps 2 and 3). */
  function noteEvents(note) {
    return [{ at: 0, dur: 1.0, midi: note, kind: "piano" }];
  }

  /**
   * Whether the microphone still hears the reference: while it sounds, and,
   * when the speaker was heard in step 1, for 0.6 s after it stopped.
   */
  function refGate(sounding, lastRefSec, nowSec, bleed) {
    if (sounding) return true;
    return !!bleed && finite(lastRefSec) && nowSec - lastRefSec < BLEED_TAIL;
  }

  /** Brightness (dB) and whether the band above 3.6 kHz arrives, from one frame's power spectrum. */
  function specFacts(spec, sr) {
    return { ring: S.ringDb(spec, sr), band: S.bandwidthOk([spec], sr) };
  }
  /**
   * One frame's formants { f1, f2, under } (resonanceKit.formants) as the
   * vowel check keeps them: none above 300 Hz, and F1 only at 1.8·F0 or
   * more. under: whether the LPC put F1 under that line (true), over it
   * (false), or read no F1 (null).
   */
  function formantRead(fm, hz) {
    if (!fm || !finite(hz) || hz <= 0 || hz > F0_MAX) return { f1: null, f2: null, under: null };
    const f1 = finite(fm.f1) ? fm.f1 : null;
    const under = f1 == null ? null : f1 < F1_HARM * hz;
    return { f1: under === false ? f1 : null, f2: finite(fm.f2) ? fm.f2 : null, under };
  }
  /**
   * Whether a take's frames with a reading can stand for its vowel: 8 of
   * them, or 3 or more covering 0.4 s of the take (sparse frames, each its
   * own analysis window 0.2 s from the next). 3 is the fewest whose median
   * one stray reading cannot set.
   */
  function enoughReadings(rows) {
    return rows.length >= MIN_FORMANT || (rows.length >= MIN_FORMANT_FEW && sumDt(rows) >= MIN_FORMANT_SEC);
  }
  /** The median of a take's `key` readings, or null with too few of them (enoughReadings). */
  function readingOf(rows, key) {
    const a = (rows || []).filter((f) => finite(f[key]));
    return enoughReadings(a) ? S.median(a.map((f) => f[key])) : null;
  }
  /** The share of a take's F1 readings the LPC put under 1.8·F0, or null with too few of them. */
  function underShare(rows) {
    const a = (rows || []).filter((f) => typeof f.under === "boolean");
    return enoughReadings(a) ? a.filter((f) => f.under).length / a.length : null;
  }
  function logRatio(x, ref) {
    return finite(x) && finite(ref) && x > 0 && ref > 0 ? Math.log(x / ref) : null;
  }
  /** Whether F1 fell under 1.8·F0: over it in most of the neutral's readings, under it in most of the take's. */
  function fellUnder(model, f) {
    const was = model ? model.f1Under : null;
    const now = f ? f.f1Under : null;
    return finite(was) && finite(now) && was <= 1 - F1_UNDER && now >= F1_UNDER;
  }
  /**
   * Whether a bright take left the neutral's vowel: its F1 or F2 more than
   * about 26 % under the neutral's (an I, an A, an O), or its F1 fallen under
   * 1.8·F0 from over it (the I from C4 up, where the drop is a whole
   * harmonic). A rise is twang's own. False when neither formant can be
   * compared (no check).
   */
  function vowelMoved(model, f) {
    if (fellUnder(model, f)) return true;
    const d1 = logRatio(f && f.f1, model && model.f1);
    const d2 = logRatio(f && f.f2, model && model.f2);
    return (d1 != null && d1 < -VOWEL_LN) || (d2 != null && d2 < -VOWEL_LN);
  }
  /**
   * Whether a take's steady frames are sparse (a slow phone): fewer than 8,
   * or more than 60 ms apart on average. At 20 frames a second and up a take
   * long enough to judge keeps 8 or more, 50 ms apart or less: never sparse.
   */
  function sparse(f) {
    return f.usedN < MIN_FORMANT || f.usedSec > SPARSE_SEC * f.usedN;
  }
  /** Whether a take's vowel was read: its F1 against the 1.8·F0 line, and its F2. */
  function vowelRead(f) {
    return finite(f.f1Under) && finite(f.f2);
  }
  /**
   * At a sparse rate, whether the vowel check had to skip a formant the
   * neutral's has, because the take's was not read: then the take is not
   * compared. At 5 frames a second a 1.2 s take keeps 3 or 4 steady frames,
   * and one missed reading left an /i/ unchecked, credited as brighter.
   */
  function vowelUnread(model, f) {
    if (!sparse(f)) return false;
    return ["f1", "f2", "f1Under"].some((k) => finite(model[k]) && !finite(f[k]));
  }
  /**
   * A frame's level (dB before the MIC slider), or null when the Space key
   * held it "sounding": the engine then raises the level to a floor of its
   * own, which is not the learner's voice.
   */
  function levelOf(db, frame) {
    return frame && frame.manualSound ? null : finite(db) ? db : null;
  }
  /** Whether a frame clipped at the microphone: its peak before the MIC slider at 98 % of full scale. */
  function clipped(buf, inputGain) {
    if (!buf || !buf.length) return false;
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = Math.abs(buf[i]);
      if (v > peak) peak = v;
    }
    return peak / (inputGain || 1) >= CLIP;
  }

  /* —— A take: opens on 0.15 s of sound (two frames or more), ends on 0.6 s of quiet —— */

  function captureNew() {
    return { phase: "wait", on: 0, onN: 0, sil: 0, sound: 0, dur: 0, prev: null, frames: [] };
  }
  function restart(cap) {
    cap.phase = "wait";
    cap.on = 0;
    cap.onN = 0;
    cap.sil = 0;
    cap.sound = 0;
    cap.dur = 0;
    cap.frames = [];
  }
  function frameRow(s, dt) {
    const fm = { f1: finite(s.f1) ? s.f1 : null, f2: finite(s.f2) ? s.f2 : null, under: typeof s.under === "boolean" ? s.under : null };
    return Object.assign({ dt, midi: finite(s.midi) ? s.midi : null, db: s.db, ring: finite(s.ring) ? s.ring : null, band: typeof s.band === "boolean" ? s.band : null, clip: !!s.clip, trusted: s.trusted !== false }, fm);
  }
  function feedWait(cap, s, dt) {
    cap.on = s.sounding ? cap.on + dt : 0;
    cap.onN = s.sounding ? cap.onN + 1 : 0;
    if (cap.on < START_SEC || cap.onN < START_FRAMES) return;
    cap.phase = "rec";
    cap.sil = 0;
    cap.sound = cap.on;
    cap.dur = cap.on;
  }
  function feedRec(cap, s, dt) {
    cap.dur += dt;
    if (s.sounding) {
      cap.sound += dt;
      cap.sil = 0;
      cap.frames.push(frameRow(s, dt));
    } else cap.sil += dt;
    if (cap.sil >= END_SIL) {
      // A cough or a short "mm" is not a take: wait for the next one
      if (cap.sound >= MIN_SOUND) cap.phase = "done";
      else restart(cap);
    } else if (cap.dur >= MAX_TAKE) cap.phase = "done";
  }
  /**
   * One frame { t (s), sounding, midi, db, ring, band, clip, trusted } into a
   * take. Frames while the reference sounds are not the learner's and are
   * dropped. Returns whether the frame was taken.
   * A frame counts the wall time since the one before (S.stepSec, up to
   * 0.25 s): a cap of 0.1 s counted a second at 5 frames a second as half,
   * so a 1.5 s take fell under the 0.8 s it needs and the closing quiet took
   * 1.2 s (review RV58). Under 4 frames a second a frame still counts
   * 0.25 s, so a take reads shorter than it was sung (at 3 a second a 1 s
   * take is dropped): it fails closed, never into a count.
   */
  function captureFeed(cap, s, refOn) {
    if (!cap || !s || !finite(s.t) || cap.phase === "done") return false;
    const dt = S.stepSec(cap.prev, s.t);
    cap.prev = s.t;
    if (refOn) {
      if (cap.phase === "wait") {
        cap.on = 0;
        cap.onN = 0;
      }
      return false;
    }
    if (cap.phase === "wait") feedWait(cap, s, dt);
    else feedRec(cap, s, dt);
    return true;
  }

  /**
   * What a take's frames say: the time voiced and on the note, and from the
   * steady frames on the note with a brightness reading (not clipped, within
   * 10 dB of the take's median, so the fade-out does not count) the take's
   * level and brightness (medians, usedN: how many frames), and the vowel's
   * F1 and F2 (medians, null with too few readings: enoughReadings) and
   * f1Under (the share of its F1 readings under 1.8·F0, null with too few).
   * bandOk: most frames carried energy above
   * 3.6 kHz. trusted: no frame came through automatic gain. clipShare and
   * clipN: the share and the number of its frames on the note that clipped.
   * vowelLive: whether a vowel can be read on this note (F0 ≤ 300 Hz).
   */
  function takeFacts(frames, note) {
    const list = frames || [];
    const voiced = list.filter((f) => finite(f.midi));
    const tuned = voiced.filter((f) => onNote(f.midi, note));
    const usable = tuned.filter((f) => finite(f.ring) && finite(f.db) && !f.clip);
    const mid = S.median(usable.map((f) => f.db));
    const used = mid == null ? [] : usable.filter((f) => f.db >= mid - 10);
    const banded = list.filter((f) => typeof f.band === "boolean");
    const voicedSec = sumDt(voiced);
    const clipN = tuned.filter((f) => f.clip).length;
    return {
      voicedSec,
      voicedN: voiced.length,
      onNote: voicedSec > 0 ? sumDt(tuned) / voicedSec : 0,
      cents: S.median(voiced.map((f) => Math.round((f.midi - note) * 100))),
      usedSec: sumDt(used),
      usedN: used.length,
      used: used.map((f) => ({ db: f.db, ring: f.ring })),
      level: S.median(used.map((f) => f.db)),
      ring: S.median(used.map((f) => f.ring)),
      f1: readingOf(used, "f1"),
      f2: readingOf(used, "f2"),
      f1Under: underShare(used),
      bandOk: banded.length > 0 && banded.filter((f) => f.band).length * 2 >= banded.length,
      trusted: list.every((f) => f.trusted !== false),
      clipShare: tuned.length ? clipN / tuned.length : 0,
      clipN,
      vowelLive: 440 * Math.pow(2, (note - 69) / 12) <= F0_MAX
    };
  }
  /** Whether a take clipped too often to compare: on more than a quarter of its frames on the note, two or more. */
  function tooClipped(f) {
    return f.clipShare > CLIP_SHARE && !(f.clipN < CLIP_FRAMES);
  }
  /** Why a take cannot be compared ("short" | "offNote" | "unverified" | "narrow" | "clipped"), or null. */
  function takeIssue(f) {
    // Three voiced frames before "off the note": at 4–5 fps two frames make 0.4 s, and one octave glitch of the two
    // would be half the take (rule 2). At 60 fps 0.4 s is 24 frames, so nothing changes there.
    if (!f || f.voicedSec < MIN_SOUND * 0.5 || !(f.voicedN >= MIN_USED_FRAMES)) return "short";
    if (f.onNote < ON_NOTE) return "offNote";
    if (!f.trusted) return "unverified";
    if (!f.bandOk) return "narrow";
    if (tooClipped(f)) return "clipped";
    if (f.usedSec < MIN_USED || !(f.usedN >= MIN_USED_FRAMES) || !finite(f.level) || !finite(f.ring)) return "short";
    return null;
  }
  /**
   * Why a neutral take cannot stand for the learner's neutral: takeIssue's
   * reasons, and at a sparse rate a vowel not read where one can be
   * ("unread"): the neutral's vowel is what every bright take's vowel is
   * checked against, so it is sung again rather than switch the check off.
   */
  function calIssue(f) {
    const issue = takeIssue(f);
    if (issue) return issue;
    return f.vowelLive && sparse(f) && !vowelRead(f) ? "unread" : null;
  }

  /**
   * The learner's neutral: one point per usable take (its median level and
   * brightness), a line through them (fitLine: the learner's own slope when
   * three takes span 3 dB, else 0.5 dB/dB; never under half that), and the
   * levels it covers. Null with no usable take (calIssue).
   * Returns { a, k, lo, hi, n, prior, mid (the median take level), f1, f2
   * (the neutral vowel's formants, medians of the takes', null unread),
   * f1Under (the median share of its F1 readings under 1.8·F0) }.
   */
  function calibrate(list) {
    const ok = (list || []).filter((f) => !calIssue(f));
    const fit = S.fitLine(ok.map((f) => ({ x: f.level, y: f.ring })), PRIOR, MIN_SPAN);
    if (!fit) return null;
    const vowel = { f1: S.median(ok.map((f) => f.f1)), f2: S.median(ok.map((f) => f.f2)), f1Under: S.median(ok.map((f) => f.f1Under)) };
    return Object.freeze(Object.assign({}, fit, { mid: S.median(ok.map((f) => f.level)) }, vowel));
  }
  /** Brightness left over at each frame's own level, beyond what the neutral line predicts (median, dB). */
  function residualOf(model, used) {
    return S.median((used || []).map((p) => p.ring - (model.a + model.k * p.db)));
  }
  function levelKind(model, level) {
    if (level > model.hi + MARGIN) return "louder";
    if (level < model.lo - MARGIN) return "softer";
    return null;
  }
  function ringKind(r) {
    if (r >= BRIGHT_DB) return "brighter";
    return r <= -BRIGHT_DB ? "darker" : "same";
  }
  /**
   * A bright take against the learner's neutral at the same level.
   * kind: "brighter" (counts) | "same" | "darker" | "louder" (above the
   * calibrated range: never counts, even if brighter) | "softer" | "vowel"
   * (another vowel than the neutral's: not compared) | "unread" (at a
   * sparse rate, its vowel not read: not compared, vowelUnread) | "nomodel"
   * | an issue of takeIssue. Returns { kind, residual, dLevel, level, counted }.
   */
  function judge(model, f) {
    const issue = model ? takeIssue(f) : "nomodel";
    const out = { kind: issue, residual: null, dLevel: null, level: f && finite(f.level) ? f.level : null, counted: false };
    if (issue) return out;
    out.dLevel = f.level - model.mid;
    out.kind = levelKind(model, f.level) || (vowelMoved(model, f) ? "vowel" : null) || (vowelUnread(model, f) ? "unread" : null);
    if (!out.kind) {
      out.residual = residualOf(model, f.used);
      out.kind = ringKind(out.residual);
    }
    out.counted = out.kind === "brighter";
    return out;
  }
  /** The take's counts after a bright take: all takes, the ones compared, the brighter ones, the louder ones. */
  function tally(t, kind) {
    const out = Object.assign({ takes: 0, judged: 0, brighter: 0, louder: 0, block: 0 }, t);
    out.takes += 1;
    if (JUDGED.indexOf(kind) < 0) return out;
    out.judged += 1;
    out.block += 1;
    if (kind === "brighter") out.brighter += 1;
    if (kind === "louder") out.louder += 1;
    return out;
  }
  /** After a bright take: "rate" (every four compared takes) or "again". */
  function afterTake(t) {
    return t && t.block >= BLOCK ? "rate" : "again";
  }
  /** What Stop writes: only the count step 3 measured. The ease rating stays the learner's. */
  function stopPatches(t) {
    return t && t.judged > 0 ? { brightSameLevel: t.brighter } : {};
  }
  /** A live level against the neutral's normal level: "low" | "in" | "high", null without one. */
  function levelState(db, model) {
    if (!model || !finite(db) || !finite(model.mid)) return null;
    if (db > model.mid + BAND_DB) return "high";
    return db < model.mid - BAND_DB ? "low" : "in";
  }
  /**
   * One frame into the live level's window (a list of { t, db }), returned:
   * the sound of the last half second, emptied after 0.4 s of quiet or of the
   * reference. With fewer than 4 frames in it the oldest is kept while the
   * last 3 span 1 s or less (LIVE_KEEP_SEC).
   */
  function liveFeed(list, s, refOn) {
    let out = list || [];
    if (refOn || !s.sounding) {
      if (out.length && s.t - out[out.length - 1].t > 0.4) out = [];
    } else out.push({ t: s.t, db: s.db });
    while (out.length && s.t - out[0].t > LIVE_SEC && (out.length > LIVE_N || s.t - out[0].t > LIVE_KEEP_SEC)) out.shift();
    return out;
  }
  /** The live level of that window: its median, from 3 frames or more, else null. */
  function liveDbOf(list) {
    return list && list.length >= LIVE_N ? S.median(list.map((q) => q.db)) : null;
  }
  /** The word a bright take is sung on: Ney, then Hey, in turn. */
  function variantOf(k) {
    return VARIANTS[Math.abs(Math.floor(Number(k) || 0)) % VARIANTS.length];
  }

  const Logic = (global.VTClassLogic = global.VTClassLogic || {});
  Logic.twangCompare = Object.freeze({
    NOTE,
    TOL,
    PRIOR,
    MIN_SPAN,
    MARGIN,
    BRIGHT_DB,
    BAND_DB,
    START_SEC,
    END_SIL,
    MIN_SOUND,
    MAX_TAKE,
    BLEED_TAIL,
    F0_MAX,
    F1_HARM,
    VOWEL_LN,
    F1_UNDER,
    MIN_FORMANT,
    BLOCK,
    RESULT_MS,
    LEVELS,
    VARIANTS,
    JUDGED,
    noteFor,
    onNote,
    listenEvents,
    partAt,
    noteEvents,
    refGate,
    specFacts,
    formantRead,
    vowelMoved,
    levelOf,
    clipped,
    captureNew,
    captureFeed,
    takeFacts,
    takeIssue,
    calIssue,
    calibrate,
    residualOf,
    judge,
    tally,
    afterTake,
    stopPatches,
    levelState,
    liveFeed,
    liveDbOf,
    variantOf
  });
  const T = Logic.twangCompare;

  /* ——————————————————————— Browser side ——————————————————————— */

  if (typeof document === "undefined") return;
  const K = global.VTClassKit;
  const R = global.VTPracticeModes;
  if (!K || !R || typeof R.register !== "function" || !S) return;
  const L = K.L;
  const MK = K.MK;
  const SOL = ["Do", "Do♯", "Re", "Re♯", "Mi", "Fa", "Fa♯", "Sol", "Sol♯", "La", "La♯", "Si"];
  const LET = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

  function rk() {
    return (global.VTViz && global.VTViz.scenes && global.VTViz.scenes.resonanceKit) || null;
  }
  function ctxNow() {
    const P = global.VTPiano;
    return P && P.ctx ? P.ctx.currentTime : null;
  }
  /** "Do3" / "C3", as a language pair (the panel relabels it). */
  function noteText(midi) {
    const r = Math.round(midi);
    const pc = ((r % 12) + 12) % 12;
    const oct = Math.floor(r / 12) - 1;
    return L(`${SOL[pc]}${oct}`, `${LET[pc]}${oct}`);
  }
  function levelWord(i) {
    return [L("suave", "soft"), L("normal", "normal"), L("un poco más fuerte", "a bit stronger")][i] || "";
  }
  function levelChip(i) {
    return [L("Suave", "Soft"), L("Normal", "Normal"), L("Más fuerte", "Stronger")][i] || "";
  }
  function variantWord(v) {
    return v === "hey" ? "Hey" : "Ney";
  }
  function dbText(x) {
    const r = Math.round(Math.abs(x));
    return `${x < 0 ? "−" : "+"}${r} dB`;
  }

  /* —— Words —— */

  function offNoteText(f, note) {
    const c = f && finite(f.cents) ? f.cents : 0;
    const n = noteText(note);
    if (Math.abs(c) >= 900) return c > 0 ? L(`Una octava arriba: canta ${n} (o cambia la octava).`, `An octave up: sing ${n} (or change the octave).`) : L(`Una octava abajo: canta ${n} (o cambia la octava).`, `An octave down: sing ${n} (or change the octave).`);
    return c > 0 ? L(`Un poco alto: baja hasta ${n}.`, `A little high: come down to ${n}.`) : L(`Un poco bajo: sube hasta ${n}.`, `A little low: come up to ${n}.`);
  }
  /** Why a take was not compared, in words. */
  function issueText(kind, f, note) {
    switch (kind) {
      case "short":
        return L("No te oí lo bastante: sostén el Ney un segundo o más.", "I didn't hear enough: hold the Ney for a second or more.");
      case "offNote":
        return offNoteText(f, note);
      case "unverified":
        return L("Tu navegador ajusta el volumen solo: así no puedo comparar al mismo nivel.", "Your browser adjusts the level by itself: I can't compare at the same level.");
      case "narrow":
        return L("Este micrófono no capta 2–4 kHz (¿Bluetooth?): usa el del propio equipo o uno con cable.", "This microphone doesn't pick up 2–4 kHz (Bluetooth?): use the device's own or a wired one.");
      case "clipped":
        // Not "move back": the level is compared at the microphone, so its distance stays what it was
        return L("Demasiado fuerte para el micrófono: canta un poco más suave.", "Too loud for the microphone: sing a little softer.");
      case "vowel":
        return L("Parece otra vocal: mantén la «e» de Ney, sin abrir a A ni cerrar a I.", "That looks like another vowel: keep the “e” of Ney, not opening to A or closing to I.");
      case "unread":
        // A slow device: the take had too few frames with the vowel read; more of them is the remedy
        return L("No distinguí la vocal: sostén la «e» del Ney un poco más, unos 2 segundos.", "I couldn't make out the vowel: hold the “e” of Ney a little longer, about 2 seconds.");
      case "nomodel":
        return L("Primero enseña tu Ney neutro (paso 2): toca «↺ Neutro otra vez».", "First teach the app your neutral Ney (step 2): tap “↺ Neutral again”.");
      default:
        return "";
    }
  }
  /** A bright take's verdict, in words. */
  function verdictText(v, note) {
    if (v.kind === "brighter") return L(`✓ Más brillante al mismo nivel: ${dbText(v.residual)} (aprox.).`, `✓ Brighter at the same level: ${dbText(v.residual)} (approx.).`);
    // Louder: the brightness was not compared, so the words do not say it was "not brighter"
    if (v.kind === "louder") return L("Más fuerte que tus Ney neutros: así no comparo el brillo. Cántalo a tu nivel normal.", "Louder than your neutral Neys: I don't compare brightness like that. Sing it at your normal level.");
    if (v.kind === "softer") return L("Más suave que tus Ney neutros: cántalo a tu nivel normal para comparar.", "Softer than your neutral Neys: sing it at your normal level to compare.");
    if (v.kind === "same") return L("Brillo parecido a tu neutro a este nivel: prueba un «ney» más pícaro, sin empujar.", "About the same brightness as your neutral at this level: try a cheekier “ney”, without pushing.");
    // Not "nasal": twang is not a lowered soft palate, and the cue would teach one
    if (v.kind === "darker") return L("Menos brillo que tu neutro: prueba un «ney» pícaro, de burla, sin empujar.", "Less bright than your neutral: try a cheeky, teasing “ney”, without pushing.");
    return issueText(v.kind, v.f, note);
  }

  function listenCue(st) {
    if (st.playFail) return L("No sonó la demo: toca «Escuchar otra vez».", "The demo did not sound: tap “Listen again”.");
    if (K.planState(st.stepPlan) === "cut") return L("La demo se cortó: toca «Escuchar otra vez».", "The demo was cut: tap “Listen again”.");
    if (st.part === "note") return L(`La nota: ${noteText(st.note)}. Escucha sin cantar.`, `The note: ${noteText(st.note)}. Listen, don't sing.`);
    if (st.part === "neutral") return L("Ney neutro, tal cual.", "A neutral Ney, as it comes.");
    if (st.part === "bright" || st.part === "end") return L("Ney brillante: más brillo, no más volumen.", "A bright Ney: brighter, not louder.");
    return L("Escucha un Ney neutro y luego uno brillante al mismo volumen.", "Listen to a neutral Ney, then a bright one at the same loudness.");
  }
  /** What the last neutral take did: "✓ Got it." or why it has to be sung again. */
  function calPrev(cal, note) {
    if (!cal.last) return "";
    return cal.last.issue ? `${issueText(cal.last.issue, cal.last.f, note)} ` : L("✓ Anotado. ", "✓ Got it. ");
  }
  function calCue(st) {
    const cal = st.cal;
    if (!cal) return "";
    if (cal.phase === "done") return L("✓ Tu Ney neutro, listo. Ahora el brillante, tú solo.", "✓ Your neutral Ney is in. Now the bright one, on your own.");
    const ask = L(`Canta Ney neutro, ${levelWord(cal.i)}, en ${noteText(st.note)} (${cal.i + 1} de 3).`, `Sing a neutral Ney, ${levelWord(cal.i)}, on ${noteText(st.note)} (${cal.i + 1} of 3).`);
    if (cal.phase === "cue") return calPrev(cal, st.note) + L("Escucha la nota…", "Hear the note…");
    return calPrev(cal, st.note) + ask;
  }
  function soloCue(st) {
    const s3 = st.s3;
    if (!s3) return "";
    if (s3.phase === "nomodel") return issueText("nomodel");
    const last = s3.last ? `${verdictText(s3.last, st.note)} ` : "";
    if (s3.phase === "rest") return last;
    if (s3.phase === "cue") return last + L("Escucha la nota de partida…", "Hear the starting note…");
    const v = variantWord(T.variantOf(s3.k));
    return last + L(`Ahora: ${v} brillante a tu nivel normal, a la misma distancia.`, `Now: a bright ${v} at your normal level, at the same distance.`);
  }
  /**
   * Step 2's line under the pills. The kit's says "sing with the guide", but
   * here the guide gives the note and stops before the learner sings, and the
   * microphone has to stay at the same distance for every take after it (the
   * level is read at the microphone).
   */
  function whoText() {
    return L("Lo hacemos juntos: la guía da la nota y tú cantas tu neutro, siempre a la misma distancia del micrófono.", "We do it together: the guide gives the note, you sing your neutral, always at the same distance from the microphone.");
  }
  function whoFor(st) {
    return st.stopped || st.stage !== 1 ? null : whoText();
  }
  function cueFor(st) {
    if (st.stage === 0) return listenCue(st);
    if (st.stage === 1) return calCue(st);
    if (st.stage === 2) return soloCue(st);
    return L("Di cuánto esfuerzo te costó: el micrófono no lo mide.", "Say how much effort it took: the microphone cannot measure that.");
  }

  /* —— The highway's header and chips —— */

  function listenHead(st) {
    if (st.part === "neutral") return [L("Ney neutro", "Neutral Ney"), L("Neutro", "Neutral")];
    if (st.part === "bright" || st.part === "end") return [L("Ney brillante · mismo volumen", "Bright Ney · same loudness"), L("Brillante", "Bright")];
    return [L(`Escucha la nota ${noteText(st.note)}`, `Hear the note ${noteText(st.note)}`), noteText(st.note)];
  }
  function soloHead(st) {
    const s3 = st.s3 || {};
    const last = s3.cap && s3.cap.phase === "rec" ? null : s3.last;
    if (last && last.kind === "brighter") return [L(`✓ Más brillante al mismo nivel · ${dbText(last.residual)}`, `✓ Brighter at the same level · ${dbText(last.residual)}`), `✓ ${dbText(last.residual)}`];
    if (last && last.kind === "louder") return [L("Más fuerte: brillo sin comparar", "Louder: brightness not compared"), L("Más fuerte", "Louder")];
    if (last && last.kind === "vowel") return [L("Otra vocal: sin comparar", "Another vowel: not compared"), L("Otra vocal", "Other vowel")];
    if (s3.phase === "nomodel") return [L("Falta tu Ney neutro", "Your neutral Ney is missing"), L("Sin neutro", "No neutral")];
    const v = variantWord(T.variantOf(s3.k));
    return [L(`${v} brillante, a tu nivel normal`, `A bright ${v}, at your normal level`), L(`${v} brillante`, `Bright ${v}`)];
  }
  function headFor(st) {
    if (st.stage === 0) return listenHead(st);
    if (st.stage === 1) {
      const i = st.cal ? Math.min(2, st.cal.i) : 0;
      return st.cal && st.cal.phase === "done" ? [L("✓ Ney neutro listo", "✓ Neutral Ney in"), "✓"] : [L(`Ney neutro · ${levelWord(i)}`, `Neutral Ney · ${levelWord(i)}`), levelChip(i)];
    }
    if (st.stage === 2) return soloHead(st);
    return [L("¿Cómo fue? Esfuerzo 0–10", "How was it? Effort 0–10"), L("¿Cómo fue?", "How was it?")];
  }
  function levelRight(st) {
    const s = T.levelState(st.liveDb, st.model);
    if (s === "in") return [L("✓ tu nivel normal", "✓ your normal level"), L("✓ nivel", "✓ level")];
    if (s === "high") return [L("más fuerte que tu normal", "louder than your normal"), L("más fuerte", "louder")];
    if (s === "low") return [L("más suave que tu normal", "softer than your normal"), L("más suave", "softer")];
    return [L("canta para ver tu nivel", "sing to see your level"), ""];
  }
  function rightFor(st) {
    const t = st.tally;
    if (st.stage === 1 && st.cal) return [L(`Toma ${Math.min(3, st.cal.i + 1)} de 3`, `Take ${Math.min(3, st.cal.i + 1)} of 3`), `${Math.min(3, st.cal.i + 1)}/3`];
    if (st.stage === 2 && st.model) return levelRight(st);
    if (t.judged) return [L(`${t.brighter} de ${t.judged} más brillantes`, `${t.brighter} of ${t.judged} brighter`), `${t.brighter}/${t.judged}`];
    return ["", ""];
  }
  /** Chip label of a bright take's verdict. */
  function takeChip(v) {
    // The painter puts its own "✓ " before a done chip: the label must not carry a second one
    if (v.kind === "brighter") return { label: dbText(v.residual), short: dbText(v.residual).replace(" dB", ""), done: true };
    if (v.kind === "louder") return { label: L("más fuerte", "louder"), short: "▲", done: false };
    if (v.kind === "same") return { label: L("igual", "same"), short: "=", done: false };
    if (v.kind === "darker") return { label: L("menos brillo", "darker"), short: "▼", done: false };
    if (v.kind === "vowel") return { label: L("otra vocal", "other vowel"), short: "≠", done: false };
    return { label: "?", short: "?", done: false };
  }
  function chipsFor(st) {
    if (st.stage === 0) {
      const parts = [[L(`Nota ${noteText(st.note)}`, `Note ${noteText(st.note)}`), noteText(st.note)], [L("Neutro", "Neutral"), "N"], [L("Brillante", "Bright"), "B"]];
      return parts.map(([label, short]) => ({ label, short, done: false }));
    }
    if (st.stage === 1) return T.LEVELS.map((_, i) => ({ label: levelChip(i), short: String(i + 1), done: !!st.cal && i < st.cal.i }));
    return (st.verdicts || []).slice(-6).map(takeChip);
  }
  function chipIndex(st) {
    if (st.stage === 0) return ["note", "neutral", "bright"].indexOf(st.part === "end" ? "bright" : st.part);
    if (st.stage === 1 && st.cal && st.cal.phase !== "done") return st.cal.i;
    return -1;
  }

  /* —— The panel —— */

  function panelHtml() {
    return `
        <div class="viz-row viz-head"><div class="mode-title">${L("Twang con Ney y Hey", "Twang with Ney and Hey")}<span data-tw-note></span></div></div>
        ${K.stagesHtml()}
        <p class="cls-level" data-tw-level hidden>
          <label><span data-tw-level-word>${L("Tu nivel", "Your level")}</span> <meter data-tw-meter min="0" max="1" value="0"></meter></label>
          <strong data-tw-level-state aria-live="off"></strong>
        </p>
        <p class="cls-note" data-tw-warn hidden></p>
        <ul class="cls-facts" data-tw-facts aria-label="${L("Tu comparación", "Your comparison")}" hidden></ul>
        <div class="cls-row" data-tw-row hidden>${buttonsHtml()}</div>
        ${K.selfAssessHtml()}`;
  }
  /**
   * The lesson's own two buttons, in a row of their own under the facts (as
   * chord-hold's and harmony-line's "Otra vuelta"). Not in the kit's row: on
   * a landscape phone that row is pinned beside the title and the steps
   * (css/scenes/class.css), so two more buttons there wrapped, squeezed the
   * title to nothing and pushed the level meter out of the strip. The row is
   * hidden while both are, so it takes no room in steps 1 and 2.
   */
  function buttonsHtml() {
    return `<button type="button" class="btn btn-sm cls-btn" data-tw-recal hidden>${L("↺ Neutro otra vez", "↺ Neutral again")}</button><button type="button" class="btn btn-sm cls-btn" data-tw-more hidden>${L("Más tomas brillantes →", "More bright takes →")}</button>`;
  }
  function markHtml(ok) {
    return ok
      ? `<span aria-hidden="true">✓</span><span class="sr-only">${L("cuenta", "counts")}</span>`
      : `<span aria-hidden="true">✗</span><span class="sr-only">${L("no cuenta", "does not count")}</span>`;
  }
  function calRow(st) {
    const m = st.model;
    if (!m) return null;
    const n = st.cal && st.cal.takes ? st.cal.takes.length : m.n;
    if (m.prior) return { text: L(`Tu Ney neutro: ${n} ${n === 1 ? "toma" : "tomas"} de volumen parecido; uso una pendiente típica (aprox.)`, `Your neutral Ney: ${n} ${n === 1 ? "take" : "takes"} at a similar level; a typical slope is used (approx.)`), ok: null };
    return { text: L(`Tu Ney neutro: ${n} tomas, ${Math.round(m.hi - m.lo)} dB entre la más suave y la más fuerte`, `Your neutral Ney: ${n} takes, ${Math.round(m.hi - m.lo)} dB from the softest to the strongest`), ok: null };
  }
  function defRow() {
    return { text: L("Brillo = energía 2–4 kHz frente a 0,1–1 kHz (aprox.)", "Brightness = energy 2–4 kHz against 0.1–1 kHz (approx.)"), ok: null };
  }
  function tallyRow(t) {
    return { text: L(`Más brillantes al mismo nivel: ${t.brighter} de ${t.judged}`, `Brighter at the same level: ${t.brighter} of ${t.judged}`), ok: t.brighter > 0 };
  }
  /**
   * One row while the take runs, so the lanes keep their room on a phone:
   * the neutral learned (step 2), what brightness means until a bright take
   * is compared, then the count. After Stop: the count and the meaning.
   */
  function factRows(st) {
    const t = st.tally;
    if (st.stopped) return (t.judged ? [tallyRow(t)] : []).concat(defRow());
    if (st.stage === 1) return st.model ? [calRow(st)] : [];
    if (st.stage < 2) return [];
    if (t.judged) return [tallyRow(t)];
    return st.model ? [defRow()] : [];
  }
  function factsHtml(st) {
    const esc = MK.escText || ((s) => String(s));
    return factRows(st)
      .map((r) => `<li><span>${esc(r.text)}</span>${r.ok == null ? "" : `<strong>${markHtml(r.ok)}</strong>`}</li>`)
      .join("");
  }
  /** The one warning that matters most now: no microphone, automatic gain, a narrowband link, the speaker in the microphone. */
  function warnText(st) {
    if (st.noMic) return L("Sin micrófono: puedes escuchar la demo, pero no medir tus tomas.", "No microphone: you can hear the demo, but your takes cannot be measured.");
    if (st.warn === "unverified") return issueText("unverified");
    if (st.warn === "narrow") return issueText("narrow");
    if (K.bleedHeard(st)) return L("El micrófono oye el altavoz: no cuento la nota de partida; con auriculares es más fiable.", "The microphone hears the speaker: the starting note is not counted; headphones make it more reliable.");
    return "";
  }

  /* —— The lesson —— */

  function initState(mode) {
    const st = mode.state;
    const kit = MK.pzKit();
    st.kit = kit;
    st.shift = kit ? kit.octaveShift() : 0;
    st.note = T.noteFor(st.shift);
    st.wantName = MK.pzKey ? MK.pzKey(st.note - 12 * st.shift) : null;
    st.tally = { takes: 0, judged: 0, brighter: 0, louder: 0, block: 0 };
    st.verdicts = [];
    st.model = null;
    st.cal = null;
    st.s3 = null;
    st.stepPlan = null;
    st.playFail = false;
    st.part = null;
    st.warn = null;
    st.noMic = false;
    st.targetName = null;
    st.liveDbs = [];
    st.liveDb = null;
    st.trace = kit ? new kit.Trace(8) : null;
    st.viz = { trace: st.trace || { pts: [] }, steps: [], i: -1, frac: null, dir: null, head: "", headAlt: [], right: "", rightAlt: [], headColor: null, marks: [], review: false, reviewRows: [] };
  }

  /** Play a step's sound on the audio clock; the plan lands in st.stepPlan unless the step moved on meanwhile. */
  function playPlan(mode, events) {
    const st = mode.state;
    st.stepPlan = null;
    st.playFail = false;
    const p = K.play(mode, events);
    const gen = st.playGen;
    Promise.resolve(p).then(
      (plan) => {
        if (st.playGen !== gen || st.stopped || !mode.hud) return;
        if (plan) st.stepPlan = plan;
        else st.playFail = true;
      },
      () => {
        if (st.playGen === gen && !st.stopped) st.playFail = true;
      }
    );
  }
  /** Silence what this lesson scheduled (a replay, a step left early). */
  function hush() {
    const P = global.VTPiano;
    try {
      if (P && typeof P.isSounding === "function" && P.isSounding(0)) P.stopAll();
    } catch {
      /* the piano is optional */
    }
  }
  /** The starting note has played (or could not): the take may open. */
  function cueDone(st) {
    if (st.playFail) return true;
    const ps = K.planState(st.stepPlan);
    return ps === "done" || ps === "cut";
  }

  /**
   * A frame as the take needs it: the spectrum, clipping and formants read
   * from its samples now (frame.buf is not kept). A frame the Space key held
   * "sounding" has a made-up level, so it carries none.
   */
  function sampleFor(frame, now) {
    const s = K.sampleOf(frame, now);
    const out = { t: s.t, sounding: s.sounding, midi: s.sounding ? s.midi : null, db: T.levelOf(s.db, frame), ring: null, band: null, clip: false, trusted: K.levelTrusted(frame), f1: null, f2: null, under: null };
    const kit = rk();
    if (!s.sounding || !kit || !frame || !frame.buf) return out;
    const sr = frame.sampleRate || 48000;
    const sf = T.specFacts(kit.powerSpectrum(frame.buf), sr);
    out.ring = sf.ring;
    out.band = sf.band;
    out.clip = T.clipped(frame.buf, frame.inputGain);
    const fm = typeof kit.formants === "function" ? T.formantRead(kit.formants(frame.buf, sr), frame.rawFreq) : null;
    return fm ? Object.assign(out, fm) : out;
  }
  /** The live level (median of the last half second of sound, T.liveFeed), for the band in step 3. */
  function liveLevel(st, s, refOn) {
    st.liveDbs = T.liveFeed(st.liveDbs, s, refOn);
    st.liveDb = T.liveDbOf(st.liveDbs);
  }
  /** One frame into a take, unless the reference (or its tail through the speaker) is what the microphone hears. */
  function feed(mode, cap, frame, now) {
    const st = mode.state;
    const refNow = K.refSounding();
    if (refNow) st.lastRef = now / 1000;
    const refOn = T.refGate(refNow, st.lastRef, now / 1000, K.bleedHeard(st));
    const s = sampleFor(frame, now);
    T.captureFeed(cap, s, refOn);
    liveLevel(st, s, refOn);
  }
  function noteWarn(st, kind) {
    if (kind === "unverified" || kind === "narrow") st.warn = kind;
  }

  /* Step 1 — listen */
  function listenEnter(mode) {
    const st = mode.state;
    st.demo = T.listenEvents(st.note);
    st.part = null;
    playPlan(mode, st.demo.events);
  }
  function listenFrame(mode, frame) {
    const st = mode.state;
    K.bleedFeed(st, frame);
    if (K.refSounding()) st.lastRef = performance.now() / 1000;
    if (K.planState(st.stepPlan) === "done") return "next";
    const now = ctxNow();
    st.part = st.stepPlan && now != null ? T.partAt(now - st.stepPlan.t0, st.demo.parts) : null;
    return undefined;
  }

  /* Step 2 — together: the calibration (never scored) */
  function cueNote(mode, box) {
    box.phase = "cue";
    box.cap = null;
    playPlan(mode, T.noteEvents(mode.state.note));
  }
  function calEnter(mode) {
    const st = mode.state;
    st.model = null;
    st.cal = { i: 0, takes: [], phase: "cue", cap: null, last: null, until: 0 };
    cueNote(mode, st.cal);
  }
  function calTake(mode, now) {
    const st = mode.state;
    const cal = st.cal;
    const f = T.takeFacts(cal.cap.frames, st.note);
    const issue = T.calIssue(f);
    cal.last = { f, issue };
    noteWarn(st, issue);
    if (!issue) {
      cal.takes.push(f);
      cal.i += 1;
    }
    if (cal.i >= T.LEVELS.length) {
      st.model = T.calibrate(cal.takes);
      cal.phase = "done";
      cal.cap = null;
      cal.until = now + T.RESULT_MS;
      return;
    }
    cueNote(mode, cal);
  }
  function calFrame(mode, frame, now) {
    const st = mode.state;
    const cal = st.cal;
    if (!cal) return undefined;
    if (cal.phase === "done") return now >= cal.until ? "next" : undefined;
    if (cal.phase === "cue") {
      if (cueDone(st)) {
        cal.phase = "listen";
        cal.cap = T.captureNew();
      }
      return undefined;
    }
    feed(mode, cal.cap, frame, now);
    if (cal.cap.phase === "done") calTake(mode, now);
    return undefined;
  }

  /* Step 3 — on your own: the only measured step */
  function soloEnter(mode) {
    const st = mode.state;
    if (!st.model && st.cal && st.cal.takes.length) st.model = T.calibrate(st.cal.takes);
    // Four compared takes from here to the next "How was it?", whatever came before a skip
    st.tally = Object.assign({}, st.tally, { block: 0 });
    st.s3 = { phase: st.model ? "cue" : "nomodel", cap: null, k: 0, last: null, until: 0 };
    if (st.model) cueNote(mode, st.s3);
  }
  function soloTake(mode, now) {
    const st = mode.state;
    const s3 = st.s3;
    const f = T.takeFacts(s3.cap.frames, st.note);
    const v = T.judge(st.model, f);
    noteWarn(st, v.kind);
    st.tally = T.tally(st.tally, v.kind);
    s3.last = Object.assign({ variant: T.variantOf(s3.k), f }, v);
    st.verdicts.push(s3.last);
    s3.k += 1;
    s3.cap = T.captureNew();
    if (T.afterTake(st.tally) === "rate") {
      st.tally = Object.assign({}, st.tally, { block: 0 });
      s3.phase = "rest";
      s3.until = now + T.RESULT_MS;
    }
  }
  function soloFrame(mode, frame, now) {
    const st = mode.state;
    const s3 = st.s3;
    if (!s3 || s3.phase === "nomodel") return undefined;
    if (s3.phase === "rest") {
      if (now >= s3.until) st.lesson.go(3);
      return undefined;
    }
    if (s3.phase === "cue") {
      if (cueDone(st)) {
        s3.phase = "listen";
        s3.cap = T.captureNew();
      }
      return undefined;
    }
    feed(mode, s3.cap, frame, now);
    if (s3.cap.phase === "done") soloTake(mode, now);
    return undefined;
  }
  /**
   * Stop or Next during a bright take that already has enough sound: it is
   * judged like any other. Not when the neutral was just dropped ("↺ Neutral
   * again", an octave change): there is nothing valid to compare it with, and
   * a take sung on the old note is not the new note's.
   */
  function soloFlush(mode) {
    const st = mode.state;
    const s3 = st.s3;
    if (st.stage !== 2 || !st.model || !s3 || !s3.cap || s3.cap.phase !== "rec" || s3.cap.sound < T.MIN_SOUND) return;
    soloTake(mode, performance.now());
  }

  /**
   * "▶ Hear the note" in steps 2 and 3: the note again. A step still taking
   * takes starts its take over from it; one that takes no more (the neutral
   * done, or step 3 with no neutral) only plays it, as the label promises.
   */
  function replayNote(mode, box, closed) {
    hush();
    if (box && box.phase !== closed) cueNote(mode, box);
    else playPlan(mode, T.noteEvents(mode.state.note));
  }

  function steps(mode) {
    return [
      {
        enter: () => listenEnter(mode),
        frame: (f) => listenFrame(mode, f),
        replay: () => {
          hush();
          listenEnter(mode);
        },
        leave: () => hush()
      },
      {
        enter: () => calEnter(mode),
        frame: (f, now) => calFrame(mode, f, now),
        replay: () => replayNote(mode, mode.state.cal, "done"),
        leave: () => hush()
      },
      {
        enter: () => soloEnter(mode),
        frame: (f, now) => soloFrame(mode, f, now),
        replay: () => replayNote(mode, mode.state.s3, "nomodel"),
        // Next before the take's closing quiet: judged as Stop would judge it, not thrown away
        leave: () => {
          soloFlush(mode);
          hush();
        }
      }
    ];
  }

  /* —— The highway —— */

  function displayFor(st) {
    return { range: { min: st.note - 5, max: st.note + 7, pad: 1, minSpan: 12 }, lanes: [{ midi: st.note }], primaryLane: true, keyboardTarget: true };
  }
  function setupViz(mode) {
    const st = mode.state;
    const kit = st.kit;
    if (!kit || !st.viz) return;
    const look = { game: false, gameFlash: false, trail: "none", band: false, targetTrail: false, chordLanes: false, chordBadge: false, stats: "nearest", laneCents: T.TOL, pastSec: 6, nowAt: 0.6, keepOnStop: true, headPx: kit.reviewHeadPx(st.viz, kit.headPx("chips")) };
    MK.pzOverlay(mode, "pitchStones", Object.assign(look, displayFor(st)));
  }
  function idle(mode) {
    const kit = MK.pzKit();
    if (!kit) return;
    const note = T.noteFor(kit.octaveShift());
    MK.pzIdle(
      mode,
      kit.idleCard(L(`Twang en ${noteText(note)}: más brillo, no más volumen`, `Twang on ${noteText(note)}: brighter, not louder`), [
        L("Escucha, enseña tu Ney neutro (suave, normal, fuerte)", "Listen, teach the app your neutral Ney (soft, normal, strong)"),
        L("Luego Ney brillante tú solo: se compara al mismo nivel", "Then a bright Ney on your own: compared at the same level"),
        L("Misma distancia al micrófono: la distancia cambia el nivel", "Same distance from the microphone: distance changes the level")
      ]),
      { chordBadge: false, lanes: [{ midi: note }] }
    );
  }
  /**
   * What the frame says about the input as a whole: the app's no-microphone
   * ticker, or a browser that still adjusts the level (said at once, not
   * after a whole take).
   */
  function noteInput(st, frame) {
    if (!frame) return;
    st.noMic = !!frame.noMic;
    if (!frame.noMic && !K.levelTrusted(frame)) st.warn = "unverified";
  }
  /**
   * The engine's target and the note's name under the highway. pzTarget
   * writes the name only when the target moved, so after a language switch
   * the name is written again here.
   */
  function aimTarget(st, frame) {
    const name = noteText(st.note);
    if (name !== st.targetName && typeof global.VTSetPracticeTarget === "function" && MK.pzHz) {
      st.targetName = name;
      global.VTSetPracticeTarget(MK.pzHz(st.note), name);
      return;
    }
    MK.pzTarget(st.note, frame, name);
  }
  function trace(st, frame, now) {
    if (!st.trace) return;
    const s = K.sampleOf(frame, now);
    st.trace.push(now, s.sounding ? s.midi : null, null, 0);
  }
  function paintViz(st) {
    const v = st.viz;
    const head = headFor(st);
    const right = rightFor(st);
    v.head = head[0];
    v.headAlt = head.slice(1);
    v.right = right[0];
    v.rightAlt = right.slice(1).filter(Boolean);
    const last = st.stage === 2 && st.s3 ? st.s3.last : null;
    v.headColor = last && last.kind === "brighter" ? global.VTViz?.C?.done || null : null;
    v.steps = chipsFor(st);
    v.i = chipIndex(st);
  }

  /** The level band in step 3: the meter around the neutral's normal level and its state in words. */
  function paintLevel(mode) {
    const st = mode.state;
    const row = mode.$("[data-tw-level]");
    if (!row) return;
    const m = st.model;
    const show = !st.stopped && st.stage === 2 && !!m && !!st.s3 && st.s3.phase !== "nomodel";
    row.hidden = !show;
    if (!show) return;
    const meter = mode.$("[data-tw-meter]");
    if (meter) {
      meter.min = m.mid - 12;
      meter.max = m.mid + 12;
      meter.low = m.mid - T.BAND_DB;
      meter.high = m.mid + T.BAND_DB;
      meter.optimum = m.mid;
      meter.value = finite(st.liveDb) ? Math.max(m.mid - 12, Math.min(m.mid + 12, st.liveDb)) : m.mid - 12;
      meter.setAttribute("aria-label", L("Tu nivel frente a tu Ney neutro normal", "Your level against your normal neutral Ney"));
    }
    const word = mode.$("[data-tw-level-word]");
    if (word) word.textContent = L("Tu nivel", "Your level");
    const state = mode.$("[data-tw-level-state]");
    const txt = levelRight(st)[0];
    if (state && state.textContent !== txt) state.textContent = txt;
  }
  function paintFacts(mode) {
    const st = mode.state;
    const list = mode.$("[data-tw-facts]");
    if (!list) return;
    const html = factsHtml(st);
    if (list.innerHTML !== html) list.innerHTML = html;
    list.hidden = !html;
    list.setAttribute("aria-label", L("Tu comparación", "Your comparison"));
  }
  function paintWho(mode) {
    const who = whoFor(mode.state);
    const el = who ? mode.$("[data-cls-who]") : null;
    if (el && el.textContent !== who) el.textContent = who;
  }
  /**
   * The kit's replay button: in steps 2 and 3 it plays the starting note
   * again, not a demo, so it says so, in fewer words than "Escuchar otra
   * vez" (on a landscape phone it shares the title's line with the steps).
   */
  function replayWord(stage) {
    return stage === 1 || stage === 2 ? L("▶ Oír la nota", "▶ Hear the note") : L("▶ Escuchar otra vez", "▶ Listen again");
  }
  /** "↺ Neutral again" from step 3 on, "More bright takes" in step 4, only during the take; their row goes with them. */
  function paintButtons(mode) {
    const st = mode.state;
    const on = !!st.live && !st.stopped;
    const rep = mode.$("[data-cls-replay]");
    const word = replayWord(st.stage);
    if (rep && rep.textContent !== word) rep.textContent = word;
    const recal = mode.$("[data-tw-recal]");
    const more = mode.$("[data-tw-more]");
    if (recal) recal.hidden = !(on && st.stage >= 2);
    if (more) more.hidden = !(on && st.stage === 3);
    const row = mode.$("[data-tw-row]");
    if (row) row.hidden = !(recal && !recal.hidden) && !(more && !more.hidden);
  }
  function paintPanel(mode, full) {
    const st = mode.state;
    K.setCue(mode, st.stopped ? summaryOf(st) : cueFor(st));
    paintWho(mode);
    const note = mode.$("[data-tw-note]");
    const nt = ` · ${noteText(st.note)}`;
    if (note && note.textContent !== nt) note.textContent = nt;
    const warn = mode.$("[data-tw-warn]");
    const w = warnText(st);
    if (warn) {
      if (warn.textContent !== w) warn.textContent = w;
      warn.hidden = !w;
    }
    paintButtons(mode);
    paintLevel(mode);
    if (full) paintFacts(mode);
  }
  /** Ten times a second, and at once when the step, a take or the language changes. */
  function paint(mode, now) {
    const st = mode.state;
    const key = [MK.isEs(), st.stage, st.tally.takes, st.model ? st.model.n : 0, st.cal ? `${st.cal.i}${st.cal.phase}` : "", st.s3 ? st.s3.phase : ""].join("|");
    if (key === st.factsKey && now - (st.paintAt || 0) < 100) return;
    st.paintAt = now;
    paintViz(st);
    paintPanel(mode, key !== st.factsKey);
    st.factsKey = key;
  }

  /** The learner's octave moved: a new note, so the neutral learned at the old one no longer applies. */
  function watchShift(mode) {
    const st = mode.state;
    if (!st.kit) return;
    const sh = st.kit.octaveShift();
    if (sh === st.shift) return;
    st.shift = sh;
    st.note = T.noteFor(sh);
    st.wantName = MK.pzKey ? MK.pzKey(st.note - 12 * sh) : null;
    const pv = MK.pzHighway();
    if (pv && typeof pv.setDisplay === "function" && mode._ownsOverlay) pv.setDisplay(displayFor(st));
    if (!st.live || st.stopped) return;
    st.model = null;
    if (st.stage === 0) st.lesson.go(0);
    else if (st.stage <= 2) st.lesson.go(1);
  }

  function summaryOf(st) {
    const t = st.tally;
    if (t.judged) {
      const loud = t.louder ? L(` · ${t.louder} más ${t.louder === 1 ? "fuerte" : "fuertes"}, no cuentan`, ` · ${t.louder} louder, not counted`) : "";
      return L(`${t.brighter} de ${t.judged} tomas brillantes al mismo nivel que tu neutro (aprox.)${loud}`, `${t.brighter} of ${t.judged} bright takes at the same level as your neutral (approx.)${loud}`);
    }
    if (st.model) return L("Sin tomas brillantes comparadas: canta a tu nivel normal en el paso 3.", "No bright takes compared: sing at your normal level in step 3.");
    return L("Sin tomas comparadas: primero tu Ney neutro (paso 2), luego el brillante (paso 3).", "No takes compared: first your neutral Ney (step 2), then the bright one (step 3).");
  }
  function review(mode) {
    const st = mode.state;
    const v = st.viz;
    if (!v) return;
    const rows = [summaryOf(st)];
    const last = st.verdicts[st.verdicts.length - 1];
    if (last) rows.push(L(`Última toma: ${verdictText(last, st.note)}`, `Last take: ${verdictText(last, st.note)}`));
    rows.push(L("Brillo = energía 2–4 kHz frente a 0,1–1 kHz (aprox.)", "Brightness = energy 2–4 kHz against 0.1–1 kHz (approx.)"));
    const w = warnText(st);
    if (w) rows.push(w);
    v.reviewRows = rows;
    v.head = st.tally.judged ? L(`${st.tally.brighter} de ${st.tally.judged} más brillantes al mismo nivel`, `${st.tally.brighter} of ${st.tally.judged} brighter at the same level`) : L("Twang con Ney", "Twang with Ney");
    v.headAlt = [];
    v.headColor = null;
    v.right = "";
    v.rightAlt = [];
    v.dir = null;
    v.steps = st.verdicts.slice(-6).map(takeChip);
    v.i = -1;
    v.review = true;
  }

  R.register("twangCompare", {
    render() {
      const st = this.state;
      initState(this);
      this.hud.innerHTML = panelHtml();
      K.bindSelfAssess(this);
      // Recorded here so a language switch after Stop can swap them (they are set while painting)
      whoText();
      replayWord(1);
      const recal = this.$("[data-tw-recal]");
      if (recal) recal.addEventListener("click", () => this._recal());
      const more = this.$("[data-tw-more]");
      if (more) more.addEventListener("click", () => this._more());
      st.lesson = K.lesson(this, steps(this));
      paintPanel(this, true);
      idle(this);
    },
    onStart() {
      setupViz(this);
    },
    onFrame(frame) {
      const st = this.state;
      if (st.stopped || !st.lesson) return;
      const now = performance.now();
      st.lesson.start();
      watchShift(this);
      noteInput(st, frame);
      trace(st, frame, now);
      aimTarget(st, frame);
      st.lesson.frame(frame, now);
      paint(this, now);
    },
    onStop() {
      const st = this.state;
      soloFlush(this);
      st.stopped = true;
      const patches = Object.assign(T.stopPatches(st.tally), K.selfRatePatch(st));
      review(this);
      paintPanel(this, true);
      return { patches, summary: summaryOf(st) };
    },
    onUnmount() {
      const st = this.state;
      // Left without a Stop (another exercise opened, or Start remounting the idle panel): a demo of
      // this lesson still playing goes quiet with the panel. Only its own: a note the app or the
      // learner plays is not cut
      if (!st.stopped && K.planState(st.plan) === "playing") hush();
      st.stopped = true;
    },
    /** "↺ Neutral again": a new calibration (the phone moved, the room changed). */
    _recal() {
      const st = this.state;
      if (!st.live || st.stopped) return;
      // The neutral goes first, so a bright take still running is dropped with it, not judged against it (soloFlush)
      st.model = null;
      st.lesson.go(1);
    },
    /** Step 4's "more bright takes": back to step 3 with the same neutral. */
    _more() {
      const st = this.state;
      if (!st.live || st.stopped) return;
      st.lesson.go(st.model ? 2 : 1);
    }
  });
})(typeof window !== "undefined" ? window : globalThis);
