/**
 * Synthetic singers for the twang lesson (s35, js/modes/twang-compare.js);
 * qa only, loaded after qa/synthetic-voice.js by tests/helpers/voice.js.
 *
 * The voice: the base sawtooth through four /e/ formant band-passes (the
 * vowel of "ney"), then a "ring" peak at 3 kHz that can be raised without
 * touching the low band (the twang-like change), then the base low-pass,
 * whose corner models the spectral tilt: a louder voice is also brighter,
 * so every louder take here also opens the low-pass (the confound the
 * lesson must not reward).
 *
 * They follow the lesson the way a learner follows the screen: silent while
 * the demo plays (step 1); in step 2 they sing a neutral Ney at the level
 * the step asks for (soft, normal, a bit stronger) once the starting note
 * has ended; in step 3 they sing each take when the app listens.
 *
 *   twBright  step 3: a bright Ney at the normal level (the ring peak up,
 *             the gain a touch down so it is not louder) — must count
 *   twLouder  step 3: pushes instead: first far louder than the strongest
 *             neutral and brighter with it, the ring peak up too (→ "louder,
 *             not brighter": a brighter take that is louder never counts),
 *             then exactly the strongest neutral again, inside the range,
 *             brighter only by its loudness (→ "same") — neither may count
 *   twBleed   a speaker reaching the microphone: while the app's piano or
 *             demo voice sounds, the microphone hears it (a steady tone on
 *             the note); otherwise sings like twBright
 *   twVowel   step 3: slides to a spread "nii" (/i/ formants) at the normal
 *             level, no ring boost: its F2 and F3 sit in 2–4 kHz, so it reads
 *             brighter than the /e/ line though nothing but the vowel moved
 *             (→ "another vowel", never counted)
 */
(function () {
  "use strict";
  const V = window.__VTVoice;
  if (!V || !V.define) return;

  const lesson = () => window.VTApp?.getState?.()?.modeInstance?.state || null;
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  /** The three neutral levels: voice gain and the low-pass corner that comes with it (louder = brighter). */
  const NEUTRAL = [
    { gain: 0.08, cutoff: 1600 },
    { gain: 0.16, cutoff: 2300 },
    { gain: 0.28, cutoff: 3300 }
  ];
  const NORMAL = NEUTRAL[1];

  /** Rough adult male formants: /e/ is the vowel of "ney"; /i/ is the spread "nii" a learner may slide to for brightness. */
  const VOWELS = { e: [530, 1840, 2480, 3500], i: [270, 2290, 3010, 3500] };
  const BW = [80, 110, 140, 180];

  /** Route the oscillator through four formant band-passes and a 3 kHz ring peak, once; returns the controls. */
  function bank(h) {
    const n = h.nodes();
    if (n._tw) return n._tw;
    const ctx = V.ctx;
    n.osc.disconnect();
    const sum = ctx.createGain();
    sum.gain.value = 1;
    const G = [1, 0.5, 0.3, 0.16];
    const bps = VOWELS.e.map((f, i) => {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = f;
      bp.Q.value = f / BW[i];
      const g = ctx.createGain();
      g.gain.value = G[i] * 4;
      n.osc.connect(bp).connect(g).connect(sum);
      return bp;
    });
    const ring = ctx.createBiquadFilter();
    ring.type = "peaking";
    ring.frequency.value = 3000;
    ring.Q.value = 1.1;
    ring.gain.value = 0;
    sum.connect(ring).connect(n.tone);
    n.tone.Q.value = 0.7;
    n._tw = { ring, tone: n.tone, bps };
    return n._tw;
  }

  /** The band-passes on a vowel's formants (same bandwidths). */
  function vowel(b, v) {
    const now = V.ctx.currentTime;
    (VOWELS[v] || VOWELS.e).forEach((f, i) => {
      b.bps[i].frequency.setValueAtTime(f, now);
      b.bps[i].Q.setValueAtTime(f / BW[i], now);
    });
  }

  /** Sing one Ney on the note for `ms`: `gain`, low-pass `cutoff`, ring peak `ringDb`, vowel `v` ("e" unless said). */
  function ney(h, note, { gain, cutoff, ringDb, v }, ms) {
    const b = bank(h);
    vowel(b, v);
    h.ramp(b.tone.frequency, cutoff, 0.02);
    h.ramp(b.ring.gain, ringDb || 0, 0.02);
    h.vibrato(8);
    h.setPitch(hz(note), 0.02);
    h.voiceOn(gain, 0.06);
    h.at(ms, () => h.voiceOff(0.08));
  }

  /**
   * A singer: `solo(k)` is what it sings for bright take k in step 3. It
   * answers each take once, keyed by the step's own take counter.
   */
  function singer(h, solo) {
    const done = new Set();
    h.every(40, () => {
      const st = lesson();
      if (!st || !Number.isFinite(st.note)) return;
      const cal = st.stage === 1 ? st.cal : null;
      if (cal && cal.phase === "listen" && cal.cap && cal.cap.phase === "wait") {
        const key = `cal:${cal.i}:${cal.takes.length}:${st.playGen}`;
        if (done.has(key)) return;
        done.add(key);
        h.at(200, () => ney(h, st.note, Object.assign({ ringDb: 0 }, NEUTRAL[Math.min(2, cal.i)]), 1600));
        return;
      }
      const s3 = st.stage === 2 ? st.s3 : null;
      if (s3 && s3.phase === "listen" && s3.cap && s3.cap.phase === "wait") {
        const key = `solo:${s3.k}:${st.playGen}`;
        if (done.has(key)) return;
        done.add(key);
        h.at(500, () => ney(h, st.note, solo(s3.k), 1600));
      }
    });
  }

  V.define("twBright", (h) => {
    singer(h, () => ({ gain: NORMAL.gain * 0.9, cutoff: NORMAL.cutoff, ringDb: 12 }));
  });

  // A "brighter" take that only changed the vowel: a spread /i/ ("nii") at the normal level. The
  // band-pass bank has fixed gains, so the strength of /i/'s close F2–F3 pair in 2–4 kHz is given
  // by the same 3 kHz peak; the spec checks that these takes do read brighter than the /e/ line
  V.define("twVowel", (h) => {
    singer(h, () => ({ gain: NORMAL.gain, cutoff: NORMAL.cutoff, ringDb: 16, v: "i" }));
  });

  V.define("twLouder", (h) => {
    singer(h, (k) => (k % 2 === 0 ? { gain: 0.5, cutoff: 4600, ringDb: 10 } : Object.assign({ ringDb: 0 }, NEUTRAL[2])));
  });

  V.define("twBleed", (h) => {
    let on = false;
    const bright = () => ({ gain: NORMAL.gain * 0.9, cutoff: NORMAL.cutoff, ringDb: 12 });
    singer(h, bright);
    h.every(20, () => {
      const P = window.VTPiano;
      const st = lesson();
      const sounding = !!(P && P.isSounding && P.isSounding(0));
      const voiced = h.nodes().voice.gain.value > 0.01;
      if (sounding && !on && !voiced && st) {
        // The speaker's sound, heard back: the note, steady, no vibrato, dark
        const b = bank(h);
        h.ramp(b.ring.gain, 0, 0.01);
        h.ramp(b.tone.frequency, 1200, 0.01);
        h.vibrato(0);
        h.setPitch(hz(st.note), 0.01);
        h.voiceOn(0.12, 0.02);
        on = true;
      } else if (!sounding && on) {
        h.voiceOff(0.02);
        on = false;
      }
    });
  });
})();
