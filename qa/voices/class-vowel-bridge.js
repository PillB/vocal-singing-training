/**
 * Synthetic singers for the class-2 I → A lesson (s34; js/modes/vowel-bridge.js).
 * qa only: loaded after qa/synthetic-voice.js by tests/helpers/voice.js.
 *
 * Each singer behaves like a learner in the lesson: silent while the demo
 * plays (step 1), singing I-A with the guide (step 2, following the guide's
 * own I and A by the lesson's clock), silent while each note sounds in step 3
 * and then one breath on that note on their own clock, silent at step 4.
 * The vowel is real: the base sawtooth goes through a cascade of three
 * resonators at the vowel's formants (the same model as qa/voices/resonance.js),
 * so the app's LPC reader sees the second formant fall from I to A.
 *
 *   vowelBridgeRight   I on the note, opened to A at 1.2 s, same pitch, the A
 *                      at the level the filter gives it (a few dB over the I)
 *   vowelBridgeLoud    the same, with the A pushed 12 dB louder
 *   vowelBridgeStay    never opens: the I goes on and gets 10 dB louder
 *   vowelBridgeJump    opens cleanly but the pitch drops 60¢ with the A
 *                      ("the pitch dropping as the mouth opens")
 *   vowelBridgeSharp20 opens cleanly, the whole breath 20¢ sharp (in tune at
 *                      60 fps; not judged under 10 frames a second)
 *   vowelBridgeSharpMid the same on the second note only: the first and
 *                      third on the note (one breath of three not judged
 *                      under 10 frames a second)
 *   vowelBridgeBleed   never sings; the app's piano is wired into the
 *                      microphone (a phone speaker with no headphones)
 */
(function () {
  "use strict";
  const V = window.__VTVoice;
  if (!V || !V.define) return;

  // Rough male formants (Hz), as qa/voices/resonance.js
  const VOWEL_F = { I: [300, 2200, 2900], A: [700, 1250, 2600] };
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  /** The oscillator through three resonators (once); returns a setter for the vowel. */
  function bank(h) {
    const n = h.nodes();
    if (n._vbBank) return n._vbBank;
    const ctx = V.ctx;
    n.osc.disconnect();
    const bands = [0, 1, 2].map(() => {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      return f;
    });
    const out = ctx.createGain();
    out.gain.value = 0.5;
    n.osc.connect(bands[0]).connect(bands[1]).connect(bands[2]).connect(out).connect(n.tone);
    n.tone.frequency.value = 4500;
    // Breath noise above the formants, as qa/voices/resonance.js: without
    // it 4.5-7 kHz sits darker than a call microphone's, and the app's
    // narrowband probe rightly stops reading the vowel (h.aspirate)
    h.aspirate();
    const bw = [90, 110, 160];
    const set = (vowel, sec) => {
      const f = VOWEL_F[vowel];
      bands.forEach((b, i) => {
        h.ramp(b.frequency, f[i], sec);
        h.ramp(b.Q, 20 * Math.log10(f[i] / bw[i]), sec);
      });
    };
    n._vbBank = set;
    return set;
  }

  function lesson() {
    try {
      const m = window.VTApp && window.VTApp.getState && window.VTApp.getState().modeInstance;
      return m && m.id === "vowelBridge" && m.state && m.state.live && !m.state.stopped ? m.state : null;
    } catch {
      return null;
    }
  }

  /** One breath on the singer's own clock: I, open to A at 1.2 s over 0.25 s, off at 2.9 s. */
  function breath(h, set, midi, o, idx) {
    const cents = o.centsByNote ? o.centsByNote[idx] || 0 : o.cents;
    const f = hz(midi) * Math.pow(2, cents / 1200);
    set("I", 0.02);
    h.setPitch(f, 0.03);
    h.voiceOn(o.gain, 0.05);
    h.at(1200, () => {
      if (!o.stay) set("A", 0.25);
      if (o.blip) h.setPitch(f * Math.pow(2, o.blip / 1200), 0.2);
      h.voiceOn(o.gain * Math.pow(10, o.stepDb / 20), 0.25);
    });
    h.at(2900, () => h.voiceOff(0.08));
  }

  /** Step 2: the guide's own I and A (the lesson's follow), on the guide's note. */
  function along(h, set, st, o, mem) {
    const f = st.follow;
    const phase = f && (f.phase === "i" || f.phase === "a") ? f.phase : "rest";
    if (phase === "rest") {
      if (mem.along !== "rest") h.voiceOff(0.06);
      mem.along = "rest";
      return;
    }
    h.setPitch(h.targetHz() * Math.pow(2, o.cents / 1200), 0.06);
    if (mem.along === phase) return;
    set(phase === "a" && !o.stay ? "A" : "I", phase === "a" ? 0.25 : 0.03);
    h.voiceOn(o.gain * (phase === "a" ? Math.pow(10, o.stepDb / 20) : 1), 0.1);
    mem.along = phase;
  }

  /** The learner: reads the lesson's step and acts it out. */
  function singer(opts) {
    const o = Object.assign({ cents: 0, blip: 0, stepDb: 0, gain: 0.25, stay: false }, opts);
    return (h) => {
      const set = bank(h);
      const mem = { along: null, pass: null, idx: -1, rest: false };
      h.vibrato(6);
      set("I", 0.01);
      h.every(40, () => {
        const st = lesson();
        if (!st || st.stage === 0 || st.stage === 3) {
          if (!mem.rest) h.voiceOff(0.06);
          mem.rest = true;
          mem.along = null;
          return;
        }
        mem.rest = false;
        if (st.stage === 1) return along(h, set, st, o, mem);
        if (mem.along) h.voiceOff(0.06);
        mem.along = null;
        const pass = st.pass;
        // Quiet while the note sounds: the learner listens, then sings
        if (st.soloListening && mem.idx !== -2) {
          h.voiceOff(0.06);
          mem.idx = -2;
        }
        if (st.soloListening || !pass || pass.done || pass.rep.started) return undefined;
        if (mem.pass === pass && mem.idx === pass.idx) return undefined;
        mem.pass = pass;
        mem.idx = pass.idx;
        breath(h, set, pass.rep.midi, o, pass.idx);
        return undefined;
      });
    };
  }

  V.define("vowelBridgeRight", singer({}));
  V.define("vowelBridgeLoud", singer({ stepDb: 12, gain: 0.12 }));
  V.define("vowelBridgeStay", singer({ stay: true, stepDb: 10, gain: 0.12 }));
  V.define("vowelBridgeJump", singer({ blip: -60 }));
  // In tune at 60 fps (20¢ sharp); under 10 frames a second "on the note" needs 25¢ inside the line: not judged
  V.define("vowelBridgeSharp20", singer({ cents: 20 }));
  V.define("vowelBridgeSharpMid", singer({ centsByNote: [0, 20, 0] }));

  V.define("vowelBridgeBleed", (h) => {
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
