/**
 * Singers for the voice-type finder tests (tests/node/voice-type.test.mjs,
 * tests/voice-finder.spec.js): what each step of the finder hears from a
 * voice of known pitch, in two forms.
 *
 * - contour → frames: {t, hz, conf} built straight from the contour, with a
 *   gentle vibrato. Fast and exact; the classifier's own tests use it.
 * - contour → pitch-sim spec: the same contour as a tests/helpers/pitch-sim.js
 *   "path", for the real detector in Node or for the page's microphone.
 *
 * A contour is a list of segments [t0, t1, midi0, midi1] (back-to-back
 * segments are one sung line; a gap is silence) plus optional `fry`
 * segments [t0, t1] (aperiodic creak around 60 Hz, low periodicity) and
 * `jumps` already inside the segments (a segment that starts away from where
 * the previous one ended is a register jump).
 *
 * The protocols mirror the finder's steps: speak, siren up and down with a
 * register jump each way, slide down to a held low note, slide up to a held
 * high note, and "Cumpleaños feliz" in a key whose middle is `center`.
 */
(function (root) {
  "use strict";

  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  /**
   * Every frame of a contour, as the finder's frame records: `fps` a second
   * (60 by default; a busy phone draws 20–30), starting `offset` s in, each
   * gap ± `jitter` of itself (deterministic), as requestAnimationFrame does.
   */
  function frames(contour, o = {}) {
    const fps = o.fps || 60;
    const end = Math.max(...contour.segs.map((s) => s[1]), ...(contour.fry || []).map((f) => f[1]), 0) + 0.3;
    const out = [];
    let k = 0;
    for (let t = o.offset || 0; t < end; k += 1) {
      out.push(frameAt(contour, t, o));
      t += (1 + (o.jitter || 0) * Math.sin(k * 12.9898)) / fps;
    }
    return out;
  }

  function frameAt(contour, t, o) {
    const seg = contour.segs.find((s) => t >= s[0] && t < s[1]);
    if (seg) {
      const m = seg[2] + ((seg[3] - seg[2]) * (t - seg[0])) / Math.max(1e-6, seg[1] - seg[0]);
      const vib = (o.vibCents == null ? 30 : o.vibCents) / 100;
      return { t, hz: hz(m + vib * Math.sin(2 * Math.PI * 5.5 * t)), conf: o.conf || 0.95 };
    }
    const fry = (contour.fry || []).some((f) => t >= f[0] && t < f[1]);
    if (fry) return { t, hz: 58 + 6 * Math.sin(t * 37), conf: 0.45 };
    return { t, hz: null, conf: 0.1 };
  }

  /** A contour as a pitch-sim "path" spec, in Hz. */
  function simSpec(contour, voice, seed) {
    const sec = Math.max(...contour.segs.map((s) => s[1])) + 0.3;
    return { kind: "path", voice, vowel: "a", sec, seed: seed || 3, path: contour.segs.map(([a, b, m0, m1]) => [a, b, hz(m0), hz(m1)]) };
  }

  /* —— The finder's five steps for a singer —— */

  /** Speech: syllables around `speak` (MIDI), short pauses between phrases. */
  function speak(p) {
    const segs = [];
    const shape = [0, 1.5, 0.5, -1, 2, 0.5, -0.5, 1, -1.5, 0];
    let t = 0.2;
    for (let i = 0; i < 24; i += 1) {
      const m = p.speak + shape[i % shape.length];
      segs.push([t, t + 0.22, m + 0.4, m - 0.4]);
      t += i % 6 === 5 ? 0.5 : 0.26;
    }
    return { segs };
  }

  /**
   * A siren from low+2 up to high−1 and back, M1 to M2 at `brk` on the way up
   * (a jump of `jump` ST) and back to M1 `hyst` ST lower on the way down.
   */
  function glide(p) {
    const j = p.jump == null ? 3 : p.jump;
    const lo = p.low + 2;
    // An untrained siren carries on into the light register past the held top.
    const hi = p.brk == null ? p.high - 1 : Math.max(p.high - 1, p.brk + j + 3);
    const hyst = p.hyst == null ? 2 : p.hyst;
    const up = 3.5;
    const tb = 0.3 + (up * (p.brk - lo)) / (hi - lo);
    const segs = [[0.3, tb, lo, p.brk], [tb, 0.3 + up, p.brk + j, hi]];
    const dn = p.brk - hyst;
    const td = 0.3 + up + (up * (hi - (dn + j))) / (hi - lo);
    segs.push([0.3 + up, td, hi, dn + j], [td, 0.3 + 2 * up, dn, lo]);
    return { segs: p.brk == null ? [[0.3, 0.3 + up, lo, hi], [0.3 + up, 0.3 + 2 * up, hi, lo]] : segs };
  }

  /**
   * Slide from the middle down to the lowest note, held `o.hold` s (1.5, half a second over the finder's 1 s, by
   * default; the Node tests all use it). A browser take that must be measured holds longer (tests/voice-finder.spec.js
   * HELD_SEC): it plays in real time, and a page that draws no frame for more than 0.4 s ends the note there.
   */
  function low(p, o = {}) {
    const end = 1.4 + (o.hold || 1.5);
    const segs = [[0.2, 1.4, p.center, p.low], [1.4, end, p.low, p.low]];
    return { segs, fry: p.fryTail ? [[end + 0.05, end + 1.3]] : [] };
  }

  /** Slide from the middle up to the highest note, held `o.hold` s (1.5 by default), as `low`. */
  function high(p, o = {}) {
    return { segs: [[0.2, 1.4, p.center, p.high], [1.4, 1.4 + (o.hold || 1.5), p.high, p.high]] };
  }

  /** "Cumpleaños feliz", tonic = center (its median note), 0.42 s a note. */
  const SONG = [-5, -5, -3, -5, 0, -1, -5, -5, -3, -5, 2, 0, -5, -5, 7, 4, 0, -1, -3, 5, 5, 4, 0, 2, 0];
  function song(p) {
    const segs = [];
    let t = 0.2;
    SONG.forEach((d, i) => {
      const len = i % 6 === 5 ? 0.7 : 0.4;
      segs.push([t, t + len - 0.04, p.center + d, p.center + d]);
      t += len;
    });
    return { segs };
  }

  /**
   * Typical untrained singers, by the cues of data/voice-type-reference.v1.json
   * (low/high held notes, song centre, M1/M2 shift, speaking pitch), MIDI.
   */
  const SINGERS = {
    bass: { low: 41, high: 62, center: 50, brk: 61, speak: 44, voice: "male" },
    baritone: { low: 45, high: 65, center: 53, brk: 64, speak: 46, voice: "male" },
    tenor: { low: 48, high: 69, center: 56, brk: 67, speak: 47, voice: "male" },
    contralto: { low: 53, high: 72, center: 58, brk: 68, speak: 54, voice: "female" },
    mezzo: { low: 55, high: 76, center: 61, brk: 64, speak: 55, voice: "female" },
    soprano: { low: 57, high: 79, center: 64, brk: 63, speak: 56, voice: "female" }
  };

  /** All five steps for a singer, as the finder records them. */
  function protocol(p, o = {}) {
    return {
      speak: frames(speak(p), o),
      glide: { frames: frames(glide(p), o), taps: [] },
      low: frames(low(p), o),
      high: frames(high(p), o),
      song: frames(song(p), o)
    };
  }

  const API = { hz, frames, simSpec, speak, glide, low, high, song, SONG, SINGERS, protocol };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.VTVoiceTypeVoices = API;
})(typeof window !== "undefined" ? window : globalThis);
