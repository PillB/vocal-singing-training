/**
 * VTVoiceType — the measurement and the provisional estimate behind
 * "Descubre tu voz" (js/voice-finder.js; design and evidence in
 * docs/66-VOICE-TYPE-FINDER.md, numbers in data/voice-type-reference.v1.json).
 *
 * Pure: no page, no audio, no storage, no network. It takes pitch frames the
 * finder collected ({t seconds, hz, conf 0–1}) and the learner's answers, and
 * returns what the page may say. The rules it keeps, each pinned by a test in
 * tests/node/voice-type.test.mjs:
 *
 * - **What it measures.** The comfortable band (the lowest and highest note
 *   held steady for a second), where a natural-key song sits, the register
 *   shift heard in a siren up and down, and speaking pitch. Range is the least
 *   reliable cue of voice type (Doscher, Ware), so the extremes weigh little;
 *   the comfortable band and the song weigh most.
 * - **What it never reads.** Sex, gender, name, age beyond the under-16 gate,
 *   or "brightness" from a phone microphone (Awan et al. 2025: large device
 *   effects). The same voice gets the same answer whoever it belongs to.
 * - **Never one name for an untrained voice.** Adjacent types differ by less
 *   than what a phone and a few minutes can resolve (retest gain +1.4 ST,
 *   Printz et al. 2018; speaking-pitch SD 2–3 ST), so the answer is always two
 *   adjacent names, or three when the third is as close.
 * - **No label** under 16, while a voice is changing, or on a hoarse day.
 *   **No guess** without enough voice: the band must span 6 semitones.
 * - **Contralto is never the first name for an untrained voice** (rare; low
 *   women's voices are mostly mezzos, Doscher 1994). Countertenor is a
 *   technique, never inferred.
 * - **Plans follow the measured band, not the label.** The plan whose pitched
 *   notes fit the band best wins; the label only breaks ties.
 */
(function (global) {
  "use strict";

  /** Low to high. Adjacent ids are the pairs a phone cannot separate. */
  const ORDER = ["bass", "baritone", "tenor", "contralto", "mezzo", "soprano"];

  const NAMES = {
    es: { bass: "Bajo", baritone: "Barítono", tenor: "Tenor", contralto: "Contralto", mezzo: "Mezzosoprano", soprano: "Soprano" },
    en: { bass: "Bass", baritone: "Baritone", tenor: "Tenor", contralto: "Contralto", mezzo: "Mezzo-soprano", soprano: "Soprano" }
  };

  /**
   * Where each type sits on each cue, as MIDI notes, in ORDER (grades in
   * data/voice-type-reference.v1.json; the drift test keeps the two equal).
   * low/high: the lowest and highest note an untrained singer holds steady.
   * The highs sit 2-5 semitones under McKinney's tops; the lows are not
   * narrowed: the men's equal McKinney's floors, and the mezzo's (G3) and
   * soprano's (A3) sit one to three semitones under the usual textbook lows
   * (docs/66 §19 weighs moving them). center: the median of a song
   * in its natural key (Sulter 1996 self-chosen pitch: men about F3, women
   * about C4; type spacing derived). brk: Miller's M1/M2 transition (primo for
   * women, secondo for men). speak: speaking pitch (Leung et al. 2022 means).
   */
  const ANCHORS = {
    low: [41, 45, 48, 53, 55, 57],
    center: [50, 53, 56, 58, 61, 64],
    high: [62, 65, 69, 72, 76, 79],
    brk: [61, 64, 67, 68, 64, 63],
    speak: [44, 46, 47, 54, 55, 56]
  };
  /** The comfortable band and the song carry most; the extremes and speech little. */
  const WEIGHTS = { low: 0.35, center: 0.35, high: 0.1, brk: 0.15, speak: 0.05 };
  /** A centre read from the band's midpoint, when no song was sung, counts for less. */
  const BAND_CENTER_WEIGHT = 0.2;
  const SIGMA = { low: 3, center: 3, high: 4, brk: 3, speak: 3 };
  /**
   * "Assume medium until shown otherwise" (McKinney 1994): baritone and mezzo
   * are the common voices. A log factor: each fit is multiplied by
   * exp(PRIOR), so the prior can reorder two types that fit about as well,
   * but a voice moved further from a type never gains on it (an added prior
   * would win once every fit is small, and a bass sung lower would read
   * baritone).
   */
  const PRIOR = [-0.08, 0.08, 0, -0.08, 0.08, 0];
  /**
   * A type is named first only when its own fit (0–1, before the prior)
   * reaches this; otherwise the result is "unclear": the band and its plan,
   * no name. With no song, the register shift and speech can give at most
   * (0.15 + 0.05) / 0.85 = 0.235 on their own, so they never name a voice.
   * A song alone can give 0.35: AGREE_SIGMA keeps it from naming a band that
   * fits nothing. A voice reaches 0.25 about 5 semitones past a type's cues
   * on every one.
   */
  const FIT_MIN = 0.25;
  /**
   * Nor is a type named when a held note or the song sits more than this many
   * sigmas (9 semitones for the low note and the song, 12 for the high) from
   * its anchor: the cues then point to different voices, as when one note is
   * heard an octave away, and a weighted mean would hide it.
   */
  const AGREE_SIGMA = 3;
  const INPUTS = ["low", "center", "high", "brk", "speak"];

  /**
   * The anchors the scores read: ANCHORS, the literature's, until calibrate()
   * takes the ones the worker has learned from people who know their type
   * (workers/entitlements/src/voice-calibration.js, docs/66 §17). ANCHORS
   * itself never changes: the hand-picked types' usual ranges, the plans and
   * the trust region below are all measured from it.
   */
  let active = ANCHORS;
  /**
   * How far a served anchor may sit from the literature's, in semitones: the
   * worker's own trust region (TRUST_ST there; the drift test keeps the two
   * equal). A served set with any anchor past it is refused whole.
   */
  const CALIBRATION_TRUST_ST = 3;

  /** The served anchors if every one is a number within the trust region of the literature's; null otherwise. */
  function calibrationOf(served) {
    const a = served && served.version === 1 ? served.anchors : null;
    if (!a || typeof a !== "object") return null;
    const out = {};
    for (const k of INPUTS) {
      const row = a[k];
      if (!Array.isArray(row) || row.length !== ORDER.length) return null;
      if (!row.every((v, i) => Number.isFinite(v) && Math.abs(v - ANCHORS[k][i]) <= CALIBRATION_TRUST_ST)) return null;
      out[k] = row.slice();
    }
    return Object.freeze(out);
  }

  /** Score with the served anchors from now on; anything else puts the literature's back. True when taken. */
  function calibrate(served) {
    const next = calibrationOf(served);
    active = next || ANCHORS;
    return !!next;
  }

  /** The anchors the scores read now. */
  function anchors() {
    return active;
  }

  /** A third name joins when it scores this close to the second. */
  const THIRD_WITHIN = 0.05;
  /** Two takes "agree" within this many semitones (Printz et al. 2018 retest gain +1.4 ST). */
  const AGREE_ST = 2;
  /** A retest counts as another day after this long. */
  const OTHER_DAY_MS = 18 * 3600 * 1000;
  /** Less band than this is not enough voice to place. */
  const MIN_BAND_ST = 6;
  /**
   * The only published spread of comfortable ranges we found (docs/66 §19):
   * 8,867 first-try range tests in the Perfect Pitch phone app, 5 July to
   * 31 October 2026, each a lowest and highest comfortable note into a phone
   * microphone. Not a survey: self-selected users, no split by sex or age.
   * Each bin is [upper bound in semitones, its share in %], low to high; a
   * range is in the first bin whose bound exceeds it. Lab voice range
   * profiles (28-38 semitones) measure something else and are never used.
   */
  const RANGE_REFERENCE = {
    tests: 8867,
    year: 2026,
    bins: [[12, 24.4], [18, 29.3], [24, 22.0], [30, 16.6], [Infinity, 7.7]]
  };

  /* —— Notes —— */

  const LETTERS = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
  const SOLFEGE = ["Do", "Do♯", "Re", "Re♯", "Mi", "Fa", "Fa♯", "Sol", "Sol♯", "La", "La♯", "Si"];

  function toMidi(hz) {
    return 69 + 12 * Math.log2(hz / 440);
  }

  function toHz(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  /** "La2" in Spanish (fixed Do), "A2" in English. */
  function noteName(midi, lang) {
    if (!Number.isFinite(midi)) return "";
    const n = Math.round(midi);
    const names = lang === "en" ? LETTERS : SOLFEGE;
    return names[((n % 12) + 12) % 12] + String(Math.floor(n / 12) - 1);
  }

  /* —— Small statistics —— */

  function sorted(values) {
    return values.filter(Number.isFinite).sort((a, b) => a - b);
  }

  /** Linear-interpolated quantile of an ascending array; null when empty. */
  function quantile(asc, q) {
    if (!asc.length) return null;
    const pos = (asc.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.min(asc.length - 1, lo + 1);
    return asc[lo] + (asc[hi] - asc[lo]) * (pos - lo);
  }

  function median(values) {
    return quantile(sorted(values), 0.5);
  }

  /* —— From frames to a voiced pitch track —— */

  /** Frames below this periodicity are noise, breath or fry, not a sung note. */
  const MIN_CONF = 0.6;
  /** Below about A1 the detector reads creak, not a modal note. */
  const MIN_HZ = 55;
  /** Voiced frames further apart than this, with silence heard between them, are separate phrases. */
  const MAX_GAP = 0.12;
  /**
   * No frame at all for up to this long is a busy page (a phone drawing late,
   * a test runner sharing four cores), not silence: the phrase goes on. Past
   * it nothing is known, and the phrase ends.
   */
  const MAX_DROP = 0.4;
  /**
   * A held note goes on across a longer gap with no frame at all, up to this
   * long, when the note on both sides is the same one (extendHold's spread):
   * the page stalled and the voice was not heard to stop. Only the time heard
   * counts towards the second (heardSeconds). A stall longer than the second
   * a held note needs leaves more of it unknown than heard, and ends it.
   */
  const MAX_BRIDGE = 1;

  function isVoiced(f) {
    return !!f && Number.isFinite(f.t) && Number.isFinite(f.hz) && f.hz > MIN_HZ && f.conf >= MIN_CONF;
  }

  /**
   * Whether a voiced frame at `t` goes on the phrase of the one at `prev`:
   * within MAX_GAP always; further apart only when no frame came between
   * (the page was busy, the voice was not heard to stop) and for no longer
   * than MAX_DROP. A frame heard as silence or breath between them ends it.
   */
  function samePhrase(prev, t, heardSilence) {
    const dt = t - prev;
    return dt <= MAX_GAP || (!heardSilence && dt <= MAX_DROP);
  }

  /**
   * The voiced frames as {t, m, p, drop}: p numbers the phrase each belongs
   * to; drop marks a frame that starts a phrase after a gap with no frame at
   * all longer than MAX_DROP (a stall), where nothing was heard to stop.
   */
  function phrases(frames) {
    const out = [];
    let silence = false;
    for (const f of frames || []) {
      if (!f || !Number.isFinite(f.t)) continue;
      if (!isVoiced(f)) {
        silence = true;
        continue;
      }
      const last = out[out.length - 1];
      const same = !last || samePhrase(last.t, f.t, silence);
      out.push({ t: f.t, m: toMidi(f.hz), p: !last ? 0 : same ? last.p : last.p + 1, drop: !same && !silence });
      silence = false;
    }
    return out;
  }

  /**
   * The frames that carry a sung or spoken pitch, as {t, m, p, drop} (m in
   * MIDI, p the phrase, drop as phrases), smoothed by a 5-frame running
   * median within each phrase, which takes out the single-frame octave slips
   * the detector makes at a register break.
   */
  function voicedTrack(frames) {
    const raw = phrases(frames);
    return raw.map((x, i) => {
      const near = [];
      for (let k = Math.max(0, i - 2); k <= Math.min(raw.length - 1, i + 2); k += 1) {
        if (raw[k].p === x.p) near.push(raw[k].m);
      }
      return { t: x.t, m: median(near), p: x.p, drop: x.drop };
    });
  }

  /** Whether the voice met a stall: a gap with no frame longer than MAX_DROP between two voiced frames. */
  function stalledVoice(frames) {
    return phrases(frames).some((x) => x.drop);
  }

  /** Two points of a voiced track on one phrase. */
  function joined(a, b) {
    return a.p === b.p;
  }

  /** Seconds of voice in a track: the time between neighbouring frames of one phrase. */
  function voicedSeconds(track) {
    let sec = 0;
    for (let i = 1; i < track.length; i += 1) {
      const dt = track[i].t - track[i - 1].t;
      if (dt > 0 && joined(track[i - 1], track[i])) sec += dt;
    }
    return sec;
  }

  /* —— Held notes: the lowest and the highest comfortable note —— */

  /** Whether a hold goes on from a to b: one phrase, or a stall of up to MAX_BRIDGE between them (b.drop). */
  function holdGoesOn(a, b) {
    return joined(a, b) || (b.drop && b.t - a.t <= MAX_BRIDGE);
  }

  /** Seconds heard in track[i..j]: as voicedSeconds, so a stall bridged by holdGoesOn adds nothing. */
  function heardSeconds(track, i, j) {
    return voicedSeconds(track.slice(i, j + 1));
  }

  /** The last frame of a hold that starts at i: same phrase or across a short stall, all within `spread` semitones. */
  function extendHold(track, i, spread) {
    let lo = track[i].m;
    let hi = lo;
    let j = i;
    while (j + 1 < track.length && holdGoesOn(track[j], track[j + 1])) {
      const m = track[j + 1].m;
      if (Math.max(hi, m) - Math.min(lo, m) > spread) break;
      lo = Math.min(lo, m);
      hi = Math.max(hi, m);
      j += 1;
    }
    return j;
  }

  /**
   * Notes held steady: at least `minSec` (1 s) heard within `spread` (1.5 ST,
   * which keeps a ±50-cent vibrato). A slide never counts, nor a passing
   * note. A stall of up to MAX_BRIDGE inside the note does not split it, and
   * its time is not counted: `sec` is the time heard, t1 − t0 the time spanned.
   * @returns {{t0:number,t1:number,m:number,sec:number}[]}
   */
  function heldNotes(track, opts) {
    const spread = (opts && opts.spread) || 1.5;
    const minSec = (opts && opts.minSec) || 1;
    const out = [];
    let i = 0;
    while (i < track.length) {
      const j = extendHold(track, i, spread);
      const sec = heardSeconds(track, i, j);
      if (sec >= minSec) {
        out.push({ t0: track[i].t, t1: track[j].t, m: median(track.slice(i, j + 1).map((p) => p.m)), sec });
        i = j + 1;
      } else {
        i += 1;
      }
    }
    return out;
  }

  /* —— How loud the room was against the voice —— */

  /**
   * A step whose voice stood less than this many dB over the room is noisy.
   * In the degraded replay (docs/66 §20: 19 VocalSet singers, pink noise and
   * four-talker babble at 20, 10 and 5 dB), a take's own note or centre moved
   * by more than a semitone in 6 % of the takes this check put at 15 dB and
   * over (2–10 % by band) and in 57 % of those under it (35–79 %). No clean
   * take read under 20 dB; of 4,191 takes through a phone chain, a room, hum
   * 30 dB under or a low-cut filter, 7 read under 15 (a hard room's
   * reverberation, automatic gain), and none of those moved.
   */
  const NOISY_DB = 15;
  /** Fewer frames than this of voice, or of room, and the room is not measured. */
  const ROOM_MIN_FRAMES = 10;
  /** The room is this quantile of the levels between the notes. */
  const ROOM_QUANTILE = 0.2;

  /**
   * The voice's level over the room's, in dB, from a step's own frames: the
   * median level of the frames the finder takes for voice (isVoiced) over a
   * low quantile of the rest, the gaps between phrases and the quiet a step
   * ends on. The gaps also hold breaths, consonants and the tail of each
   * note, which a mean would count as room; a low quantile is the noise
   * floor, as minimum statistics takes it (Martin 2001). Voice against gaps
   * is snreval's SNR_VAD (Ellis 2011) with the finder's own voice detection.
   * Null without frame levels (`rms`) or with too few frames of either kind:
   * unknown, never quiet.
   * @param {{t:number,hz:number|null,conf:number,rms?:number}[]} frames
   */
  function voiceOverRoom(frames) {
    const voice = [];
    const room = [];
    for (const f of frames || []) {
      if (!f || !(f.rms > 0)) continue;
      (isVoiced(f) ? voice : room).push(f.rms);
    }
    if (voice.length < ROOM_MIN_FRAMES || room.length < ROOM_MIN_FRAMES) return null;
    return 20 * Math.log10(median(voice) / quantile(sorted(room), ROOM_QUANTILE));
  }

  /** The lowest (or highest) note held for a second; null when none was held. */
  function heldExtreme(frames, which) {
    const notes = heldNotes(voicedTrack(frames)).map((h) => h.m);
    if (!notes.length) return null;
    return which === "high" ? Math.max(...notes) : Math.min(...notes);
  }

  /* —— Speaking pitch and the song —— */

  /**
   * The middle of a sample, with octave slips and outliers more than `reject`
   * semitones from the first median dropped. Null with less than `minSec` of
   * voice or (for a song) less than `minSpan` semitones of melody.
   */
  function centre(frames, reject, minSec, minSpan) {
    const track = voicedTrack(frames);
    const sec = voicedSeconds(track);
    if (sec < minSec) return null;
    const first = median(track.map((p) => p.m));
    const kept = sorted(track.filter((p) => Math.abs(p.m - first) <= reject).map((p) => p.m));
    const p10 = quantile(kept, 0.1);
    const p90 = quantile(kept, 0.9);
    if (p90 - p10 < minSpan) return null;
    return { p10, p50: quantile(kept, 0.5), p90, sec };
  }

  /** Speaking pitch: at least 3 s of voice, outliers beyond 7 ST dropped. */
  function speakingPitch(frames) {
    return centre(frames, 7, 3, 0);
  }

  /** A song in its natural key: at least 5 s of voice and a melody of 2 ST or more. */
  function songCentre(frames) {
    return centre(frames, 9, 5, 2);
  }

  /* —— The register shift in a siren —— */

  /** First index with t >= x (the track is in time order). */
  function lowerBound(track, x) {
    let lo = 0;
    let hi = track.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (track[mid].t < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** The pitches between two times. */
  function windowOf(track, from, to) {
    const vals = [];
    for (let i = lowerBound(track, from); i < track.length && track[i].t <= to; i += 1) vals.push(track[i].m);
    return vals;
  }

  /** Median pitch between two times; null with fewer than two frames there. */
  function windowMedian(track, from, to) {
    const vals = windowOf(track, from, to);
    return vals.length >= 2 ? median(vals) : null;
  }

  /** Median of a window that holds one register only (spread ≤ 1.5 ST); null when it straddles a jump. */
  function steadyMedian(track, from, to) {
    const vals = windowOf(track, from, to);
    if (vals.length < 2 || Math.max(...vals) - Math.min(...vals) > 1.5) return null;
    return median(vals);
  }

  /** Which way the siren was going before t: up, down, or null when flat or unknown. */
  function trendBefore(track, t) {
    const early = windowMedian(track, t - 0.45, t - 0.25);
    const late = windowMedian(track, t - 0.2, t - 0.03);
    if (early == null || late == null || Math.abs(late - early) < 0.3) return null;
    return late > early ? "up" : "down";
  }

  /**
   * Jumps a voice makes at a register change: 2–17 ST (Švec et al. 1999). An
   * octave, ±1 ST for the slope of the siren around it, is the detector
   * locking onto a harmonic; the rare real octave-sized flip is given up.
   */
  function isRegisterJump(size) {
    return size >= 2 && size <= 17 && Math.abs(size - 12) > 1;
  }

  /**
   * How wide the windows around a jump are: 60 ms at 60 frames a second, and
   * wide enough for two frames when a busy phone draws only 20–30 (the
   * median gap between frames of one phrase, times 2.2).
   */
  function jumpWindow(track) {
    const gaps = [];
    for (let i = 1; i < track.length; i += 1) {
      const dt = track[i].t - track[i - 1].t;
      if (dt > 0 && joined(track[i - 1], track[i])) gaps.push(dt);
    }
    return Math.max(0.06, 2.2 * (median(gaps) || 0));
  }

  /**
   * A register jump at frame i, or null: the pitch just after (30 ms on, for
   * `w` s) differs by 2–17 ST from the pitch just before, each window steady
   * in itself (a window across the jump gives a half-way pitch that is no
   * note), and it stays there from 120 ms on (a one-frame slip does not). The
   * M1 side is the note before the jump on the way up and after it on the
   * way down.
   */
  function jumpAt(track, i, w) {
    const t = track[i].t;
    const pre = steadyMedian(track, t - 0.03 - w, t - 0.03);
    const post = steadyMedian(track, t + 0.03, t + 0.03 + w);
    if (pre == null || post == null || !isRegisterJump(Math.abs(post - pre))) return null;
    const later = windowMedian(track, t + 0.12, t + 0.12 + Math.max(0.08, w));
    if (later == null || Math.abs(later - post) > 1) return null;
    const dir = trendBefore(track, t) || (post > pre ? "up" : "down");
    return { t, from: pre, to: post, dir, m1: dir === "up" ? pre : post };
  }

  /**
   * The track without brief excursions: a run of at most 150 ms that leaves
   * by 2 ST or more and comes back within 1 ST of where it left. That is the
   * detector slipping (an octave, a fifth), not the voice: a register change
   * stays.
   */
  function despike(track) {
    const out = [];
    let i = 0;
    while (i < track.length) {
      const back = i > 0 ? returnAfterSpike(track, i) : -1;
      if (back > i) {
        i = back;
      } else {
        out.push(track[i]);
        i += 1;
      }
    }
    return out;
  }

  /** The index where a spike starting at i returns, or -1 when the jump at i lasts. */
  function returnAfterSpike(track, i) {
    const before = track[i - 1].m;
    if (Math.abs(track[i].m - before) < 2 || !joined(track[i - 1], track[i])) return -1;
    for (let j = i + 1; j < track.length && track[j].t - track[i].t <= 0.15; j += 1) {
      if (Math.abs(track[j].m - before) <= 1) return j;
    }
    return -1;
  }

  /** Every register jump in a siren, at most one per 200 ms. */
  function registerJumps(track) {
    const out = [];
    const w = jumpWindow(track);
    let i = 0;
    while (i < track.length) {
      const ev = jumpAt(track, i, w);
      if (ev) {
        out.push(ev);
        i = Math.max(i + 1, lowerBound(track, ev.t + 0.2));
      } else {
        i += 1;
      }
    }
    return out;
  }

  /** The pitch nearest a time, within 150 ms; null when the voice was silent then. */
  function pitchAt(track, t) {
    const i = lowerBound(track, t - 0.15);
    let best = null;
    for (let k = i; k < track.length && track[k].t <= t + 0.15; k += 1) {
      if (!best || Math.abs(track[k].t - t) < Math.abs(best.t - t)) best = track[k];
    }
    return best ? best.m : null;
  }

  /**
   * The register shift of a siren up and down. It counts only when heard both
   * ways (a single crack can be the detector or a slip) and the way down sits
   * no higher than the way up plus 1 ST and within 6 ST of it (hysteresis:
   * Švec et al. 1999). Taps on "¡Cambió!" are what the singer felt: shown
   * back to them, never scored.
   */
  function registerShift(frames, taps) {
    const track = despike(voicedTrack(frames));
    const events = registerJumps(track);
    events.forEach((ev) => {
      ev.felt = (taps || []).some((tap) => tap >= ev.t - 0.2 && tap <= ev.t + 1);
    });
    const up = median(events.filter((e) => e.dir === "up").map((e) => e.m1));
    const down = median(events.filter((e) => e.dir === "down").map((e) => e.m1));
    const consistent = up != null && down != null && down <= up + 1 && up - down <= 6;
    const felt = (taps || []).map((tap) => pitchAt(track, tap)).filter(Number.isFinite);
    return { events, up, down, consistent, estimate: consistent ? (up + down) / 2 : null, felt };
  }

  /* —— Everything the steps measured —— */

  /** The finder's steps, in order. */
  const STEP_IDS = ["speak", "glide", "low", "high", "song"];

  /**
   * @param {{speak?:object[], glide?:{frames:object[], taps:number[]}, low?:object[], high?:object[], song?:object[]}} steps
   */
  function measure(steps) {
    const s = steps || {};
    const glide = s.glide || {};
    const shift = registerShift(glide.frames || [], glide.taps || []);
    return {
      speak: speakingPitch(s.speak || []),
      song: songCentre(s.song || []),
      shift,
      low: heldExtreme(s.low || [], "low"),
      high: heldExtreme(s.high || [], "high"),
      room: roomOf(s)
    };
  }

  /** Each step's voice over its room in dB (voiceOverRoom), null where unknown. */
  function roomOf(s) {
    const out = {};
    STEP_IDS.forEach((id) => {
      out[id] = voiceOverRoom(id === "glide" ? (s.glide || {}).frames : s[id]);
    });
    return out;
  }

  /** Whether any step was heard over a noisy room (NOISY_DB); a step not measured never counts. */
  function noisyOf(m) {
    const room = (m && m.room) || {};
    return STEP_IDS.some((id) => Number.isFinite(room[id]) && room[id] < NOISY_DB);
  }

  /* —— The estimate —— */

  function gauss(d, sigma) {
    return Math.exp(-(d * d) / (2 * sigma * sigma));
  }

  function weightOf(key, inp) {
    return key === "center" && inp.centerFromBand ? BAND_CENTER_WEIGHT : WEIGHTS[key];
  }

  /**
   * How well the measured cues match each type, in ORDER: `fit` 0–1, and
   * `score`, the fit with the prior multiplied in.
   */
  function scoreTypes(inp) {
    const keys = INPUTS.filter((k) => Number.isFinite(inp[k]));
    const total = keys.reduce((n, k) => n + weightOf(k, inp), 0);
    return ORDER.map((id, i) => {
      const sum = keys.reduce((n, k) => n + weightOf(k, inp) * gauss(inp[k] - active[k][i], SIGMA[k]), 0);
      const fit = total ? sum / total : 0;
      return { id, fit, score: fit * Math.exp(PRIOR[i]) };
    });
  }

  /** Whether the type to be named first fits, and no held note or the song points to another voice. */
  function nameable(scores, first, inp) {
    const i = ORDER.indexOf(first);
    if (scores[i].fit < FIT_MIN) return false;
    return ["low", "high", "center"].every((k) => Math.abs(inp[k] - active[k][i]) <= AGREE_SIGMA * SIGMA[k]);
  }

  /** Neutral words for where the voice sits, from the measured centre (no type, no gender). */
  function zoneOf(center) {
    if (center < 52) return "low";
    if (center < 55) return "midLow";
    if (center < 60) return "mid";
    if (center < 63) return "midHigh";
    return "high";
  }

  function argmax(scores) {
    return scores.reduce((best, s, i) => (s.score > scores[best].score ? i : best), 0);
  }

  /** The better of the two neighbours of index p (the only one at either end). */
  function betterNeighbour(scores, p) {
    if (p === 0) return 1;
    if (p === scores.length - 1) return p - 1;
    return scores[p - 1].score >= scores[p + 1].score ? p - 1 : p + 1;
  }

  /**
   * The names to show, first the likeliest: two adjacent types, a third when
   * it is as close as the second. An untrained voice never reads contralto
   * first: a true contralto is rare and low women's voices are mostly mezzos
   * (Doscher 1994). The best of the other types comes first instead, and
   * contralto follows when it is that type's neighbour: a voice nearer tenor
   * reads "tenor or contralto", one nearer mezzo "mezzo or contralto", and a
   * high voice whose best other type is soprano "soprano or mezzo".
   */
  function candidates(scores, trained) {
    const contralto = ORDER.indexOf("contralto");
    let p = argmax(scores);
    if (p === contralto && !trained) p = argmax(scores.map((s, i) => (i === contralto ? { score: -Infinity } : s)));
    const alt = betterNeighbour(scores, p);
    const out = [p, alt];
    const other = alt < p ? p + 1 : p - 1;
    if (other >= 0 && other < scores.length && scores[other].score >= scores[alt].score - THIRD_WITHIN) out.push(other);
    return out.map((i) => ORDER[i]);
  }

  /** A stored result from another day that names the same first type and the same band, ±2 ST. */
  function agreesWith(prev, first, band, now) {
    if (!prev || prev.status !== "labelled" || prev.noisy || !Array.isArray(prev.candidates)) return false;
    if (prev.candidates[0] !== first || !(now - prev.at >= OTHER_DAY_MS)) return false;
    return Math.abs(prev.band.low - band.low) <= AGREE_ST && Math.abs(prev.band.high - band.high) <= AGREE_ST;
  }

  /**
   * One name first ("X, also close to Y") is allowed only with two years of
   * lessons, a register shift heard both ways, and a retest on another day
   * that agrees. Otherwise both names read as equals ("X or Y").
   */
  function confidenceOf(answers, shift, agrees) {
    return answers.training === "lessons" && !!(shift && shift.consistent) && agrees ? "medium" : "low";
  }

  /**
   * The answer the page shows.
   * @param {{age?:string, training?:string, changing?:boolean, hoarse?:boolean}} answers
   * @param {ReturnType<typeof measure>} m
   * @param {object|null} previous the last stored result, for the retest rule
   * @param {number} now ms
   */
  function classify(answers, m, previous, now) {
    const a = answers || {};
    if (a.hoarse) return { status: "rest" };
    const band = { low: m && m.low, high: m && m.high };
    const noisy = noisyOf(m);
    if (!enoughBand(band)) return { status: "insufficient", band, noisy };
    const song = m.song && m.song.p50;
    const sung = Number.isFinite(song);
    const center = sung ? song : (band.low + band.high) / 2;
    const base = { band, center, sung, zone: zoneOf(center), shift: m.shift || null, speak: m.speak ? m.speak.p50 : null, noisy };
    if (a.age === "u16" || a.changing) return Object.assign({ status: "developing" }, base);
    const inp = cues(base, m, !sung);
    const scores = scoreTypes(inp);
    const names = candidates(scores, a.training === "lessons");
    if (!nameable(scores, names[0], inp)) return Object.assign({ status: "unclear", scores }, base);
    // A noisy take never makes one name the first: a retest has to agree on a clean one.
    const confidence = confidenceOf(a, m.shift, !noisy && agreesWith(previous, names[0], band, now));
    return Object.assign({ status: "labelled", candidates: names, confidence, scores }, base);
  }

  /** Both ends held, at least 6 semitones apart. */
  function enoughBand(band) {
    return Number.isFinite(band.low) && Number.isFinite(band.high) && band.high - band.low >= MIN_BAND_ST;
  }

  /** The cues the score reads; the register shift only when heard both ways. */
  function cues(base, m, centerFromBand) {
    return {
      low: base.band.low,
      high: base.band.high,
      center: base.center,
      centerFromBand,
      brk: m.shift && m.shift.consistent ? m.shift.estimate : null,
      speak: base.speak
    };
  }

  /** A type chosen by hand ("Ya sé mi tipo de voz"): its usual band, no measurement. */
  function manual(type) {
    const i = ORDER.indexOf(type);
    if (i < 0) return null;
    const band = { low: ANCHORS.low[i], high: ANCHORS.high[i] };
    return { status: "manual", candidates: [type], confidence: "self", band, center: ANCHORS.center[i], sung: false, zone: zoneOf(ANCHORS.center[i]) };
  }

  /* —— Plans: sets of existing exercises, chosen by the measured band —— */

  /**
   * Notes each pitched exercise asks for at octave 0, as MIDI [lowest, highest]
   * (js/practice-profiles.js zones and roots, js/practice-modes.js PZ_HUM; the
   * drift test reads them from there). Exercises not listed here are
   * pitch-free or follow the singer's own pitch.
   */
  const PITCH_SPANS = {
    "s21-chest-resonance": [43, 48],
    "s22-mid-voice-hola": [48, 53],
    "s23-mask-ya": [52, 59],
    "s24-nana-high": [55, 60],
    "s27-lip-trill-solfege": [48, 62],
    "s7-humming": [48, 55],
    "s10-five-note": [48, 59]
  };

  function set(def) {
    return Object.assign({ kind: "voice", focus: "pitch", track: "singing", grade: "trad" }, def);
  }

  /**
   * The plans name no study and state no study's numbers: a study named in
   * the app needs a ledger record and a second reading first (the evidence
   * gate, docs/54), and docs/66 §6 and §10 list the sources behind each plan.
   * So every plan is graded tradition and says so.
   */
  const RANGE_SRC = {
    es: "Tradición de la pedagogía vocal clásica, no un estudio.",
    en: "Classical voice-teaching tradition, not a study."
  };

  /**
   * The plans. `octave` is the whole-octave shift the exercises take (the
   * app's only transposition: js/app.js applyOctaveShift). Every step stays
   * within its exercise's own timer.
   */
  const VOICE_SETS = [
    set({
      id: "vt-low",
      octave: 0,
      steps: [["s17-jaw-neck-release", 60], ["s4-lip-trills", 90], ["s21-chest-resonance", 120], ["s7-humming", 90], ["s10-five-note", 120]],
      es: {
        name: "Plan para voces graves",
        goal: "Graves ligeros y sin presión, y un paso suave hacia tu zona media.",
        why: "Trinos y humming son sonidos con la boca medio cerrada. En adultos sin formación vocal, los estudios que revisamos midieron menos esfuerzo para arrancar la voz; no incluían cantantes. Los graves se trabajan suaves: los profesores desaconsejan empujar la laringe hacia abajo o usar voz rasposa para buscarlos.",
        tip: "Graves con poca fuerza y más tiempo. Si una nota no sale limpia, sáltala: el grave depende sobre todo de tu anatomía.",
        src: RANGE_SRC.es
      },
      en: {
        name: "Plan for low voices",
        goal: "Light, unpressed low notes and an easy step into your middle voice.",
        why: "Lip trills and humming are half-closed-mouth sounds. In adults without voice training, the studies we reviewed measured less effort to start the voice; they did not include singers. Low notes are trained softly: teachers advise against pushing the larynx down or using a creaky voice to reach them.",
        tip: "Low notes with little force and more time. If a note will not come out clean, skip it: the low end is mostly anatomy.",
        src: RANGE_SRC.en
      }
    }),
    set({
      id: "vt-midlow",
      octave: 0,
      steps: [["s4-lip-trills", 90], ["s5-sirens", 90], ["s27-lip-trill-solfege", 120], ["s21-chest-resonance", 90], ["s23-mask-ya", 90], ["s24-nana-high", 120]],
      es: {
        name: "Plan para voces medio-graves",
        goal: "Une tus graves con tu zona media y prepara el paso hacia arriba sin empujar.",
        why: "Sirenas y trinos recorren el cambio de registro con poco esfuerzo; las sirenas y los ejercicios de zona son práctica tradicional de los profesores. A la octava 0 las zonas van de Sol2 a Do4, el centro cómodo de esta voz; Do4 ya es el umbral de su paso.",
        tip: "Por encima de Mi4 no abras ni empujes la vocal: ciérrala un poco hacia «o» o «u».",
        src: RANGE_SRC.es
      },
      en: {
        name: "Plan for low-middle voices",
        goal: "Join your low notes to your middle voice and prepare the way up without pushing.",
        why: "Sirens and lip trills travel through the register shift with little effort; sirens and zone work are teachers' tradition. At octave 0 the zones run from G2 to C4, the comfortable centre of this voice; C4 is already the edge of its passage.",
        tip: "Above E4 do not open or push the vowel: close it a little towards \"o\" or \"oo\".",
        src: RANGE_SRC.en
      }
    }),
    set({
      id: "vt-mid",
      octave: 0,
      steps: [["s4-lip-trills", 90], ["s5-sirens", 90], ["s27-lip-trill-solfege", 120], ["s23-mask-ya", 90], ["s24-nana-high", 120], ["s11-dynamics", 90]],
      es: {
        name: "Plan para voces medias",
        goal: "Afianza tu zona media y sube hacia tu cambio de registro con vocales cerradas.",
        why: "Para esta voz la zona «aguda» del ejercicio NANA (Sol3–Do4) es voz media: sirve para asentar el centro, no para subir. Los reguladores (crecer y decrecer en una nota) son práctica tradicional; lo normal es que el decrecer sea más corto, así que no buscamos simetría.",
        tip: "Al subir, ni grites ni hagas crescendo: cierra la vocal y deja que la voz se aligere.",
        src: RANGE_SRC.es
      },
      en: {
        name: "Plan for middle voices",
        goal: "Settle your middle voice and climb towards your register shift on closed vowels.",
        why: "For this voice the \"high\" zone of the NANA exercise (G3–C4) is middle voice: it settles the centre rather than climbing. Swells (growing and fading on one note) are teachers' tradition; the fade is normally shorter, so symmetry is not the goal.",
        tip: "On the way up, neither shout nor crescendo: close the vowel and let the voice lighten.",
        src: RANGE_SRC.en
      }
    }),
    set({
      id: "vt-midhigh",
      octave: 1,
      steps: [["s4-lip-trills", 90], ["s5-sirens", 90], ["s7-humming", 90], ["s22-mid-voice-hola", 90], ["s23-mask-ya", 90], ["s24-nana-high", 120]],
      es: {
        name: "Plan para voces medio-agudas",
        goal: "Suaviza el paso entre tu voz de pecho y tu voz de cabeza, justo donde cambia tu registro.",
        why: "Una octava más arriba (+1), los ejercicios de zona quedan alrededor de tu primer cambio de registro (Mi4–La♭4 en las tablas de la pedagogía clásica). Esa costura es lo primero que trabaja la pedagogía clásica en estas voces. No son notas agudas para ti: son el puente.",
        tip: "No lleves la voz de pecho pesada por encima de Fa4: deja que cambie y aligera.",
        src: RANGE_SRC.es
      },
      en: {
        name: "Plan for upper-middle voices",
        goal: "Smooth the step between your chest and head voice, right where your register shifts.",
        why: "One octave up (+1), the zone exercises sit around your first register shift (E4–A♭4 in classical teaching's tables). That seam is the first thing classical teaching works on in these voices. These are not high notes for you: they are the bridge.",
        tip: "Do not carry a heavy chest voice above F4: let it change and lighten.",
        src: RANGE_SRC.en
      }
    }),
    set({
      id: "vt-high",
      octave: 1,
      steps: [["s4-lip-trills", 90], ["s5-sirens", 90], ["s7-humming", 90], ["s23-mask-ya", 90], ["s24-nana-high", 120], ["s11-dynamics", 90]],
      es: {
        name: "Plan para voces agudas",
        goal: "Une tu voz de pecho con la de cabeza en tu cambio de registro y gana control en tu zona media.",
        why: "A +1 octava estas zonas quedan en tu voz media, cruzando tu primer cambio (Mi♭4 en las tablas de la pedagogía clásica). La app aún mueve los ejercicios solo por octavas, así que tu zona aguda queda para las sirenas, donde subes solo hasta donde estés a gusto.",
        tip: "Por encima de Do5 la vocal se abre sola: déjala cambiar en vez de sostener una «i» cerrada.",
        src: RANGE_SRC.es
      },
      en: {
        name: "Plan for high voices",
        goal: "Join your chest and head voice at your register shift and gain control in your middle voice.",
        why: "At +1 octave these zones sit in your middle voice, across your first shift (E♭4 in classical teaching's tables). The app still moves exercises by whole octaves only, so your high range is left to the sirens, where you go as high as is comfortable.",
        tip: "Above C5 the vowel opens by itself: let it change instead of holding a closed \"ee\".",
        src: RANGE_SRC.en
      }
    }),
    set({
      id: "vt-developing",
      octave: 0,
      steps: [["s17-jaw-neck-release", 60], ["s4-lip-trills", 90], ["s7-humming", 90], ["s10-five-note", 120], ["s12-easy-onset", 90]],
      es: {
        name: "Plan para una voz que cambia",
        goal: "Ejercicios cortos en la parte de tu voz que hoy suena continua, sin saltos grandes.",
        why: "Mientras la voz cambia (adolescencia o tratamiento hormonal) el rango se mueve de un mes a otro y pueden aparecer huecos: notas que un día salen y otro no. Por eso no le ponemos nombre y practicamos paso a paso, con escalas que aceptan cualquier octava.",
        tip: "Sesiones cortas y nada de forzar arriba. Repite la prueba en un mes.",
        src: "Pedagogía de la voz en cambio, no un estudio."
      },
      en: {
        name: "Plan for a changing voice",
        goal: "Short exercises in the part of your voice that sounds continuous today, with no big leaps.",
        why: "While a voice is changing (puberty or hormone treatment) its range moves from one month to the next and gaps can appear: notes that come one day and not the next. So no name yet, and practice goes step by step, with scales that accept any octave.",
        tip: "Short sessions and no forcing at the top. Retake the test in a month.",
        src: "Teaching the changing voice, not a study."
      }
    }),
    set({
      id: "vt-narrative",
      track: "vocal",
      focus: "speech",
      octave: null,
      steps: [["v21-straw-to-speech", 150], ["v12-melodic-speech", 120], ["v14-pace-variation", 120], ["v10-power-pause", 120], ["v19-authority-close", 120], ["v23-clear-speech", 120]],
      es: {
        name: "Voz narrativa cálida",
        goal: "Una voz hablada cálida y con cuerpo, en tu tono cómodo, sin hundirla.",
        why: "En la enseñanza de la voz hablada, una voz «profunda» se trabaja con la resonancia, el ritmo y los finales de frase más que bajando el tono. Este plan trabaja eso en tu tono cómodo y nunca te pide bajarlo a propósito.",
        tip: "Habla en tu tono cómodo y termina cada frase con voz, no con carraspeo. Si la garganta molesta, para.",
        src: "Práctica de la enseñanza de la voz hablada, no un estudio."
      },
      en: {
        name: "Warm narrative voice",
        goal: "A warm, full speaking voice at your comfortable pitch, without pressing it down.",
        why: "In speaking-voice teaching, a \"deep\" voice is worked on through resonance, rhythm and phrase endings more than by lowering pitch. This plan works on those at your comfortable pitch and never asks you to push your pitch down.",
        tip: "Speak at your comfortable pitch and end each phrase voiced, not creaky. If your throat aches, stop.",
        src: "Speaking-voice teaching practice, not a study."
      }
    })
  ];

  /** The plan a type maps to when the band cannot decide (and for a type chosen by hand). */
  const TYPE_SET = { bass: "vt-low", baritone: "vt-midlow", tenor: "vt-mid", contralto: "vt-midhigh", mezzo: "vt-midhigh", soprano: "vt-high" };
  const RANGE_SETS = ["vt-low", "vt-midlow", "vt-mid", "vt-midhigh", "vt-high"];
  /** How far under the measured floor a plan's lowest note may go (a low note left out costs nothing). */
  const FLOOR_SLACK = 3;
  /**
   * How far over the comfortable top held for a second a plan may reach: that
   * note was the singer's easy top, not their limit, and a retest reads
   * +1.4 ST (Printz et al. 2018).
   */
  const TOP_SLACK = 2;

  function voiceSet(id) {
    return VOICE_SETS.find((s) => s.id === id) || null;
  }

  /** [lowest, highest] note a plan asks for at its octave; null when it asks for none. */
  function planSpan(def) {
    const spans = def.steps.map(([id]) => PITCH_SPANS[id]).filter(Boolean);
    if (!spans.length) return null;
    const k = 12 * (def.octave || 0);
    return [Math.min(...spans.map((s) => s[0])) + k, Math.max(...spans.map((s) => s[1])) + k];
  }

  /**
   * How a plan sits on the band, read to the nearest note, in semitones:
   * `above` the comfortable top (strain) and `below` the floor (a note too
   * low only earns no credit).
   */
  function fitOf(span, band) {
    return { above: Math.max(0, span[1] - Math.round(band.high)), below: Math.max(0, Math.round(band.low) - FLOOR_SLACK - span[0]) };
  }

  /**
   * The range plan for a band. Safety first: no plan reaching more than 2 ST
   * over the comfortable top while another does not; then the least total
   * misfit; then the nearest centre. The type's own plan decides only between
   * plans with the same notes, so which of two names comes first never moves
   * a note.
   */
  function bestRangeSet(band, center, preferred) {
    const ranked = RANGE_SETS.map((id) => ({ id, ...placing(planSpan(voiceSet(id)), band, center) }));
    ranked.sort((a, b) => byPlacing(a, b) || (b.id === preferred) - (a.id === preferred));
    return ranked[0];
  }

  /** Ranks two placings of a plan: safety (top) first, then least misfit, then nearest centre. */
  function placing(span, band, center) {
    const fit = fitOf(span, band);
    return { span, fit, hard: Math.max(0, fit.above - TOP_SLACK), soft: fit.above + fit.below, dist: Math.abs((span[0] + span[1]) / 2 - center) };
  }

  function byPlacing(a, b) {
    return a.hard - b.hard || a.soft - b.soft || a.dist - b.dist;
  }

  /**
   * The gentle plan's octave for a changing voice, chosen like a range plan:
   * the octave whose top stays nearest the comfortable top first, so a voice
   * mid-change is never sent up an octave past it.
   */
  function bestDevelopingOctave(band, center) {
    const def = voiceSet("vt-developing");
    const options = [0, 1].map((octave) => ({ octave, ...placing(planSpan({ ...def, octave }), band, center) }));
    options.sort((a, b) => byPlacing(a, b) || a.octave - b.octave);
    return options[0];
  }

  /**
   * The plan for a result: { id, octave, fits, above, top }. A voice in
   * development gets the gentle plan at the octave that fits its band; any
   * other band gets the range plan that fits it. `fits` is false when no plan
   * sits wholly inside the band; `above` then says by how many semitones its
   * top note (`top`) passes the comfortable top, which the page says.
   */
  function planFor(result) {
    if (!result || !result.band || !Number.isFinite(result.band.low)) return { id: "vt-developing", octave: 0, fits: false };
    if (result.status === "developing") {
      const dev = bestDevelopingOctave(result.band, result.center);
      return { id: "vt-developing", octave: dev.octave, fits: dev.soft === 0, above: dev.fit.above, top: dev.span[1] };
    }
    const first = Array.isArray(result.candidates) ? result.candidates[0] : null;
    const best = bestRangeSet(result.band, result.center, TYPE_SET[first]);
    return { id: best.id, octave: voiceSet(best.id).octave, fits: best.soft === 0, above: best.fit.above, top: best.span[1] };
  }

  /* —— What is kept on the device —— */

  const STATUSES = ["labelled", "manual", "developing", "unclear", "insufficient"];

  function finiteOr(n, fallback) {
    return Number.isFinite(n) ? n : fallback;
  }

  /**
   * A stored result made safe to read back (another tab, an old version, a
   * hand edit): unknown fields dropped, names checked against ORDER, notes
   * clamped to the piano. Null when nothing usable is left.
   */
  function sanitize(raw) {
    if (!raw || typeof raw !== "object" || !STATUSES.includes(raw.status)) return null;
    const band = raw.band || {};
    const low = Math.max(21, Math.min(108, finiteOr(band.low, NaN)));
    const high = Math.max(21, Math.min(108, finiteOr(band.high, NaN)));
    const names = (Array.isArray(raw.candidates) ? raw.candidates : []).filter((c) => ORDER.includes(c)).slice(0, 3);
    if (raw.status !== "insufficient" && (!Number.isFinite(low) || !Number.isFinite(high))) return null;
    if ((raw.status === "labelled" || raw.status === "manual") && !names.length) return null;
    return {
      status: raw.status,
      candidates: names,
      confidence: ["low", "medium", "self"].includes(raw.confidence) ? raw.confidence : "low",
      band: { low, high },
      center: finiteOr(raw.center, (low + high) / 2),
      sung: raw.sung === true,
      shiftAt: shiftNote(raw),
      zone: zoneOf(finiteOr(raw.center, (low + high) / 2)),
      noisy: raw.noisy === true,
      at: finiteOr(raw.at, 0)
    };
  }

  /* —— The keyboard the result and the share image draw —— */

  const BLACK_KEYS = [1, 3, 6, 8, 10];

  /**
   * Keys from `from` to `to` (C2–C6 by default) as fractions of the width,
   * whites first, each lit when it lies inside the band (rounded to notes).
   */
  function keyboard(band, from, to) {
    const lo = Math.round(band.low);
    const hi = Math.round(band.high);
    const a = from == null ? 36 : from;
    const b = to == null ? 84 : to;
    const whites = [];
    for (let m = a; m <= b; m += 1) if (!BLACK_KEYS.includes(m % 12)) whites.push(m);
    const w = 1 / whites.length;
    const lit = (m) => m >= lo && m <= hi;
    const keys = whites.map((m, i) => ({ midi: m, x: i * w, w, black: false, lit: lit(m) }));
    whites.forEach((m, i) => {
      if (BLACK_KEYS.includes((m + 1) % 12) && m + 1 <= b) keys.push({ midi: m + 1, x: (i + 0.68) * w, w: w * 0.64, black: true, lit: lit(m + 1) });
    });
    return keys;
  }

  /** The register shift as one note, only when it was heard both ways (fresh result or stored one). */
  /**
   * Where a measured range falls among the reference tests: the share of
   * tests in its bin and the share that held less, whole percents. "Below"
   * is a lower bound (every test in a lower bin held less), so a result can
   * say "wider than at least". Once the worker's own counts rest on enough
   * results (shares()), among this site's first tests instead, with `own`
   * set. Null for a hand-picked type (nothing was measured) and for a voice
   * still developing (the reference is adults and teenagers over 13, mixed,
   * and the counts never hold one).
   */
  function rangeStanding(r) {
    if (!r || !r.band || r.status === "manual" || r.status === "developing" || r.status === "insufficient") return null;
    const n = spanOf(r);
    if (!Number.isFinite(n) || n < MIN_BAND_ST) return null;
    return own ? ownStanding(n) : referenceStanding(n);
  }

  /** The span against RANGE_REFERENCE's bins. */
  function referenceStanding(n) {
    let below = 0;
    for (const [bound, share] of RANGE_REFERENCE.bins) {
      if (n < bound) return { n, below: Math.floor(below + 1e-9), share: Math.round(share), tests: RANGE_REFERENCE.tests, year: RANGE_REFERENCE.year };
      below += share;
    }
    return null;
  }

  /**
   * The span against this site's own first tests: "below" is the share with a
   * narrower span, floored to a whole percent so "wider than" never says more
   * than the counts do. A span past the counts' widest is set against the
   * widest, which still holds as a lower bound.
   */
  function ownStanding(n) {
    const i = Math.min(n, COUNT_SPAN[1]) - COUNT_SPAN[0];
    return { n, below: Math.floor(own.below[i] + 1e-9), share: Math.round(own.at[i]), tests: own.n, own: true };
  }

  /* —— The counts this site's own tests add up to (docs/66 §22) —— */

  /** What a count names when the finder gave no name. */
  const COUNT_UNCLEAR = "unclear";
  /** The spans a count may carry, in whole semitones: the worker's SPAN_MIN and SPAN_MAX (a test keeps them equal). */
  const COUNT_SPAN = [6, 36];
  /** No share from the counts is shown on fewer results than this: the worker's MIN_RESULTS. */
  const OWN_MIN_RESULTS = 1000;
  /** The counts the worker answered, once they rest on OWN_MIN_RESULTS results and add up; null until then. */
  let own = null;

  /** A result's span in whole semitones, the rounded top note minus the rounded bottom one. */
  function spanOf(r) {
    return Math.round(r.band.high) - Math.round(r.band.low);
  }

  /** The name a measured result is counted under: its first type, or "unclear"; "" for anything else. */
  function countedName(r) {
    if (r.status === "unclear") return COUNT_UNCLEAR;
    const first = r.status === "labelled" && Array.isArray(r.candidates) ? r.candidates[0] : "";
    return ORDER.includes(first) ? first : "";
  }

  /**
   * What one result would add to the counts, {type, span}, or null. Only a test
   * that named a type, or said it could name none, over a quiet room, with a
   * span the worker takes. A changing voice never counts (that kind of result
   * says under 16 or on hormones), nor does a hand pick, a rest day or too
   * little heard.
   */
  function countable(r) {
    if (!r || r.noisy || !r.band) return null;
    const type = countedName(r);
    const span = spanOf(r);
    if (!type || !Number.isInteger(span) || span < COUNT_SPAN[0] || span > COUNT_SPAN[1]) return null;
    return { type, span };
  }

  /**
   * What a fresh result adds to the counts: its count when it is the singer's
   * first countable test kept here, null otherwise. `earlier` is this profile's
   * kept results before it; one that would have counted, sent or not, means
   * this is not a first test. The counts are of first tests, as the reference
   * is (first tries), so a singer who retakes ten times is one result, not ten.
   */
  function countOf(r, earlier) {
    const mine = countable(r);
    if (!mine) return null;
    return (Array.isArray(earlier) ? earlier : []).some((e) => countable(sanitize(e))) ? null : mine;
  }

  const isPct = (v) => Number.isFinite(v) && v >= 0 && v <= 100;

  /** Every type's share and "unclear"'s, each a percent and adding up to 100 give or take rounding; else null. */
  function typeSharesOf(t) {
    if (!t || typeof t !== "object") return null;
    const keys = ORDER.concat(COUNT_UNCLEAR);
    if (!keys.every((k) => isPct(t[k]))) return null;
    const sum = keys.reduce((a, k) => a + t[k], 0);
    return Math.abs(sum - 100) <= 1 ? Object.fromEntries(keys.map((k) => [k, t[k]])) : null;
  }

  /** Narrower and at-this-span shares for every span the counts take, narrower never shrinking; else null. */
  function spanSharesOf(s) {
    const len = COUNT_SPAN[1] - COUNT_SPAN[0] + 1;
    if (!s || s.from !== COUNT_SPAN[0] || !Array.isArray(s.below) || !Array.isArray(s.at)) return null;
    if (s.below.length !== len || s.at.length !== len || !s.below.every(isPct) || !s.at.every(isPct)) return null;
    return s.below.every((v, i) => i === 0 || v >= s.below[i - 1]) ? { below: s.below.slice(), at: s.at.slice() } : null;
  }

  /** The served counts if they rest on enough results and every share reads right; null otherwise. */
  function sharesOf(served) {
    if (!served || served.v !== 1 || !Number.isInteger(served.n) || served.n < OWN_MIN_RESULTS) return null;
    const types = typeSharesOf(served.types);
    const spans = spanSharesOf(served.spans);
    return types && spans ? Object.freeze({ n: served.n, types, below: spans.below, at: spans.at }) : null;
  }

  /** Compare with the served counts from now on; anything else puts the reference back. True when taken. */
  function shares(served) {
    own = sharesOf(served);
    return !!own;
  }

  /** How often this site's first tests named the result's first type: {type, share, tests}, or null. */
  function typeShare(r) {
    if (!own || !r || r.status !== "labelled") return null;
    const type = countedName(r);
    return type ? { type, share: own.types[type], tests: own.n } : null;
  }

  function shiftNote(r) {
    if (r && r.shift && r.shift.consistent && Number.isFinite(r.shift.estimate)) return r.shift.estimate;
    const at = r && r.shiftAt;
    return Number.isFinite(at) && at >= 21 && at <= 108 ? at : null;
  }

  /** The newest result first, at most five, all sanitized. */
  function pushHistory(list, result) {
    const clean = [sanitize(result)].concat((Array.isArray(list) ? list : []).map(sanitize));
    return clean.filter(Boolean).slice(0, 5);
  }

  const API = {
    ORDER,
    NAMES,
    ANCHORS,
    CALIBRATION_TRUST_ST,
    calibrate,
    anchors,
    WEIGHTS,
    SIGMA,
    PRIOR,
    FIT_MIN,
    AGREE_SIGMA,
    PITCH_SPANS,
    VOICE_SETS,
    TYPE_SET,
    MIN_BAND_ST,
    toMidi,
    toHz,
    noteName,
    voicedTrack,
    voicedSeconds,
    heldNotes,
    heldExtreme,
    stalledVoice,
    NOISY_DB,
    voiceOverRoom,
    speakingPitch,
    songCentre,
    registerShift,
    measure,
    scoreTypes,
    zoneOf,
    classify,
    manual,
    planSpan,
    planFor,
    voiceSet,
    sanitize,
    shiftNote,
    rangeStanding,
    RANGE_REFERENCE,
    COUNT_SPAN,
    OWN_MIN_RESULTS,
    countOf,
    shares,
    typeShare,
    keyboard,
    pushHistory
  };
  global.VTVoiceType = API;
  /** Read by js/session-sets.js resolve(), so a plan runs like any goal set. */
  global.VT_VOICE_SETS = VOICE_SETS;
})(typeof window !== "undefined" ? window : globalThis);
