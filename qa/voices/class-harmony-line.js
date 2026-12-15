/**
 * Synthetic singers for the harmony-line lesson (s33, js/modes/harmony-line.js);
 * qa only, loaded after qa/synthetic-voice.js by tests/helpers/voice.js.
 *
 * They follow the lesson the way a learner follows the screen: the step that
 * is current (the mode's `stage`) and the demo that is playing (its plan on
 * the audio clock). Each line is scheduled on the audio clock from the plan's
 * first melody note, so it lands with the melody; when the step changes, the
 * old schedule is cancelled.
 *
 *   hlLine    silent while the demo plays (step 1); sings the harmony line
 *             with the guide (step 2) and on its own (step 3)
 *   hlMelody  can sing the line with the guide but not alone: in "Together"
 *             it sings the harmony line, on its own it slips onto the melody
 *             for the whole phrase (the classic mistake)
 *   hlBleed   a speaker reaching the microphone: while the piano plays in
 *             step 1 the microphone hears the melody's first note, softly;
 *             on its own it sings the first four notes of its line, then
 *             falls silent while the speaker's melody still reaches the
 *             microphone at the same soft level
 *   hlOctave  a higher voice: sings the right line, but always from C4
 *             (the line of the exercise moved up an octave), whatever the
 *             exercise's octave is, so it is an octave up at 0 and right
 *             once the learner taps + beside "octave"
 *   hlMixed   one of each slip on its own, for the result's words: notes 1–2
 *             on the melody, 3–4 its line an octave up, 5–6 its line found
 *             late and held about 0.2 s (too briefly), 7 a semitone sharp,
 *             8 silent (the line with the guide in "Together")
 *   hlOffVib  a wrong singer with a vibrato: the line 50 cents sharp, ±30
 *             cents around it (the median of any 0.2 s sits outside the
 *             ±40-cent band, so every note is off at 60 frames a second, yet
 *             a third of the time the pitch is in the band). Its vibrato
 *             runs at window.__hlVibHz when a test sets it (the voice's own
 *             is 5.5 Hz)
 */
(function () {
  const V = window.__VTVoice;
  if (!V || !V.define) return;

  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const lesson = () => window.VTApp?.getState?.()?.modeInstance?.state || null;
  const logic = () => window.VTClassLogic?.harmonyLine || null;
  const SING = 0.4;
  const SPEAKER = 0.1;

  /** Cancel what is scheduled and fall silent. */
  function hush(h) {
    const n = h.nodes();
    if (!n) return;
    const t = n.osc.context.currentTime;
    [n.osc.frequency, n.voice.gain].forEach((p) => {
      p.cancelScheduledValues(t);
      p.setValueAtTime(p.value, t);
    });
    n.voice.gain.setTargetAtTime(0, t, 0.02);
  }

  /**
   * Sing `notes` ([{ midi, gain, from?, to? } | null], one per note of the
   * phrase) from `startP` on the piano's clock, legato, then stop. `from` and
   * `to` (fractions of the note) sing only part of it, silent around it.
   */
  function line(h, notes, startP, noteSec, vib = 10) {
    const n = h.nodes();
    const P = window.VTPiano;
    if (!n || !P || !P.ctx) return;
    hush(h);
    h.vibrato(vib);
    if (Number.isFinite(window.__hlVibHz) && n.sources && n.sources[1]) n.sources[1].frequency.value = window.__hlVibHz;
    const ctx = n.osc.context;
    // The voice and the piano share a context in the app; if not, map the clocks
    const off = ctx.currentTime - P.ctx.currentTime;
    const f = n.osc.frequency;
    const g = n.voice.gain;
    notes.forEach((nt, k) => {
      const at = (x) => Math.max(ctx.currentTime, startP + off + (k + x) * noteSec);
      if (!nt) {
        g.setTargetAtTime(0, at(0), 0.01);
        return;
      }
      const from = nt.from || 0;
      if (from > 0) g.setTargetAtTime(0, at(0), 0.01);
      f.setTargetAtTime(hz(nt.midi), at(from), 0.008);
      g.setTargetAtTime(nt.gain, at(from), 0.012);
      if (nt.to) g.setTargetAtTime(0, at(nt.to), 0.01);
    });
    g.setTargetAtTime(0, startP + off + notes.length * noteSec, 0.02);
  }

  /**
   * A singer: `pick(st)` gives the notes to sing in steps 2 and 3 (`st.stage`
   * 1 or 2); `onListen(st, on)` runs each tick of step 1 and returns whether
   * its own sound is on.
   */
  function singer(h, pick, onListen, vib) {
    const me = { key: null, listening: false };
    h.every(40, () => {
      const st = lesson();
      const H = logic();
      if (!st || !st.ph || !st.live || !H) return;
      listen(h, me, st, onListen);
      const plan = st.stepPlan;
      const singing = !!plan && (st.stage === 1 || st.stage === 2);
      const k = singing ? `${st.stage}:${plan.t0}` : `idle:${st.stage}`;
      if (k === me.key) return;
      me.key = k;
      if (singing) line(h, pick(st), plan.t0 + H.CFG.lead, H.CFG.note, vib);
      else if (!me.listening) hush(h);
    });
  }
  /** Step 1: the singer's own sound while it listens (only the speaker scenario has one). */
  function listen(h, me, st, onListen) {
    if (st.stage === 0 && onListen) me.listening = onListen(st, me.listening);
    else if (me.listening) {
      hush(h);
      me.listening = false;
    }
  }

  const at = (list, gain) => list.map((midi) => ({ midi, gain }));

  V.define("hlLine", (h) => {
    singer(h, (st) => at(st.ph.harmony, SING));
  });

  V.define("hlMelody", (h) => {
    singer(h, (st) => at(st.stage === 1 ? st.ph.harmony : st.ph.melody, SING));
  });

  V.define("hlOctave", (h) => {
    // The line in the voice's own octave: the phrase's notes measured from its tonic, placed on C4 (60)
    singer(h, (st) => at(st.ph.harmony.map((m) => m - st.tonic + 60), SING));
  });

  /** hlMixed's turn on its own: notes 1–2 melody, 3–4 an octave up, 5–6 brief, 7 sharp, 8 silent. */
  function mixedTurn(ph) {
    return ph.harmony.map((m, i) => {
      if (i < 2) return { midi: ph.melody[i], gain: SING };
      if (i < 4) return { midi: m + 12, gain: SING };
      // 0.3–0.52 s into the note: inside its window (0.15 s + the output's delay to 0.8 s), about 0.2 s of it
      if (i < 6) return { midi: m, gain: SING, from: 0.375, to: 0.65 };
      return i === 6 ? { midi: m + 1, gain: SING } : null;
    });
  }
  V.define("hlOffVib", (h) => {
    singer(h, (st) => st.ph.harmony.map((m) => ({ midi: m + 0.5, gain: SING })), null, 30);
  });

  V.define("hlMixed", (h) => {
    singer(h, (st) => (st.stage === 1 ? at(st.ph.harmony, SING) : mixedTurn(st.ph)));
  });

  V.define("hlBleed", (h) => {
    singer(
      h,
      (st) => (st.stage === 1 ? at(st.ph.harmony, SING) : st.ph.harmony.map((m, i) => (i < 4 ? { midi: m, gain: SING } : { midi: st.ph.melody[i], gain: SPEAKER }))),
      (st, on) => {
        const P = window.VTPiano;
        const sounding = !!(P && P.isSounding && P.isSounding(0));
        if (sounding && !on) {
          // The speaker's melody, heard back: steady, soft, no vibrato
          h.vibrato(0);
          h.setPitch(hz(st.ph.melody[0]), 0.02);
          h.voiceOn(SPEAKER, 0.02);
          return true;
        }
        if (!sounding && on) {
          h.voiceOff(0.02);
          return false;
        }
        return on;
      }
    );
  });
})();
