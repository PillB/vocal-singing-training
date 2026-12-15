/**
 * Synthetic singers for the class-2 scale lessons (s29 M scales, s30 M → MA;
 * js/modes/class-scale.js). qa only: loaded after qa/synthetic-voice.js by
 * tests/helpers/voice.js.
 *
 * Each singer behaves like a learner in the lesson: silent while the demo
 * plays (step 1), humming along with the guide's note (step 2), silent while
 * the starting note sounds, then singing the pass on their own clock (step 3),
 * silent again at step 4. A closed hum is the base voice through a dark
 * low-pass; the A opens it. They read the lesson's step from the page, as a
 * learner reads the screen.
 *
 *   classScaleRight   in tune; s30 opens every note mmm → MA with no pitch change
 *   classScaleFlat    every note 60¢ flat (outside ±40¢)
 *   classScaleJolt    in tune on the M, the pitch jumps 80¢ up when it opens to A
 *   classScaleLoud    in tune, 14 dB louder at the top (s29); the A 12 dB over the M (s30)
 *   classScaleHum     in tune, but s30's mmm never opens to MA (the hum runs on)
 *   classScaleRightSlow  as classScaleRight, 1.7 s a note (s30: mmm 0.6 s, then MA
 *                     1.1 s): at 5 frames a second (0.2 s apart) the M gives three
 *                     frames, two of them clear of the vowel change, and the A two
 *                     past the opening and before the glide on
 *   classScaleJoltSlow   as classScaleJolt, 1.7 s a note, opening at 0.6 s
 *   classScaleRightSlowVib  as classScaleRightSlow with a ±30¢ vibrato at 5.5 Hz
 *                     (the others carry ±6¢): in tune, no jump at any opening; at 5
 *                     frames a second the frames see it as a slow drift
 *   classScaleBleed   never sings; the app's piano is wired into the microphone
 *                     (a phone speaker with no headphones)
 */
(function () {
  "use strict";
  const V = window.__VTVoice;
  if (!V || !V.define) return;

  const HUM_HZ = 320;
  const OPEN_HZ = 2600;
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function lesson() {
    try {
      const m = window.VTApp && window.VTApp.getState && window.VTApp.getState().modeInstance;
      return m && m.id === "classScale" && m.state && m.state.live && !m.state.stopped ? m.state : null;
    } catch {
      return null;
    }
  }
  function timbre(h, open, sec) {
    h.ramp(h.nodes().tone.frequency, open ? OPEN_HZ : HUM_HZ, sec);
  }

  /** One pass of the scale on the singer's own clock (0.7 s a note; s30 1.1 s, opening at 0.45 s; or o.noteMs, o.openMs). */
  function singPass(h, st, o) {
    const seq = st.solo.seq.slice();
    const ma = st.variant === "ma";
    const d = o.noteMs || (ma ? 1100 : 700);
    const top = Math.max(...seq);
    const low = Math.min(...seq);
    seq.forEach((m, k) => {
      h.at(k * d, () => {
        const f = hz(m) * Math.pow(2, o.cents / 1200);
        const g = o.gain * Math.pow(10, (o.topDb * (m - low)) / Math.max(1, top - low) / 20);
        timbre(h, false, 0.04);
        h.setPitch(f, 0.05);
        h.voiceOn(g, 0.05);
        if (!ma || o.humOnly) return;
        h.at(o.openMs || 450, () => {
          timbre(h, true, 0.12);
          if (o.blip) h.setPitch(f * Math.pow(2, o.blip / 1200), 0.06);
          h.voiceOn(g * Math.pow(10, o.stepDb / 20), 0.12);
        });
      });
    });
    h.at(seq.length * d, () => h.voiceOff(0.08));
  }

  /** The learner: reads the lesson's step and acts it out. */
  function singer(opts) {
    const o = Object.assign({ cents: 0, blip: 0, topDb: 0, stepDb: 2, gain: 0.1 }, opts);
    return (h) => {
      let sungFor = null;
      h.vibrato(o.vib != null ? o.vib : 6);
      timbre(h, false, 0.01);
      h.every(40, () => {
        const st = lesson();
        if (!st || st.stage === 0 || st.stage === 3) {
          if (sungFor !== "rest") h.voiceOff(0.06);
          sungFor = "rest";
          return;
        }
        if (st.stage === 1) {
          // Together: hum the guide's current note (the lesson points the target at it)
          timbre(h, false, 0.04);
          h.setPitch(h.targetHz() * Math.pow(2, o.cents / 1200), 0.06);
          if (sungFor !== "along") h.voiceOn(o.gain, 0.06);
          sungFor = "along";
          return;
        }
        if (st.soloListening) {
          if (sungFor !== "listen") h.voiceOff(0.06);
          sungFor = "listen";
          return;
        }
        if (st.solo && sungFor !== st.solo) {
          sungFor = st.solo;
          singPass(h, st, o);
        }
      });
    };
  }

  V.define("classScaleRight", singer({}));
  V.define("classScaleFlat", singer({ cents: -60 }));
  V.define("classScaleJolt", singer({ blip: 80 }));
  V.define("classScaleLoud", singer({ topDb: 14, stepDb: 12, gain: 0.06 }));
  V.define("classScaleHum", singer({ humOnly: true }));
  V.define("classScaleRightSlow", singer({ noteMs: 1700, openMs: 600 }));
  V.define("classScaleJoltSlow", singer({ blip: 80, noteMs: 1700, openMs: 600 }));
  V.define("classScaleRightSlowVib", singer({ vib: 30, noteMs: 1700, openMs: 600 }));

  V.define("classScaleBleed", (h) => {
    h.voiceOff(0.01);
    let wired = null;
    h.every(100, () => {
      const P = window.VTPiano;
      if (!P || !P.master || P.master === wired) return;
      try {
        P.master.connect(h.nodes().dest);
        wired = P.master;
      } catch {
        /* another context: the next tick tries again */
      }
    });
  });
})();
