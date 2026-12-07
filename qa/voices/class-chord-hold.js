/**
 * Synthetic singers for the chord-hold lesson (s32, js/modes/chord-hold.js);
 * qa only, loaded after qa/synthetic-voice.js by tests/helpers/voice.js.
 *
 * They follow the lesson the way a learner follows the screen: the step that
 * is current (the mode's `stage`), the plan the app is playing (on the audio
 * clock), and "your note" (`ch.mine`); each re-reads them every 30 ms.
 *
 *   chHold    silent while the demo plays (step 1), sings its note with the
 *             piano (step 2), and on its own (step 3) holds its note from the
 *             starting note to the end while the other voices enter
 *   chPulled  sings its note right with the guide (step 2), but on its own
 *             slides onto each voice 0.45 s after it enters (the classic
 *             mistake): the together step must not count, step 3 must not
 *             count it as held
 *   chBleed   a speaker reaching the microphone: the app's own output is fed
 *             into the microphone as well; the learner sings like chPulled.
 *             Step 3 cannot tell the learner on the entering voice from the
 *             speaker playing it, so those entries must count neither way
 *   chPhonesLater  the first round through a speaker, singing it right (a
 *             correct singer the speaker must never turn into a miss); from
 *             the second round on, headphones (no speaker) and slides like
 *             chPulled: the next listen must believe the headphones, so the
 *             slides read as pulled, not as the speaker
 */
(function () {
  const V = window.__VTVoice;
  if (!V || !V.define) return;

  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const lesson = () => window.VTApp?.getState?.()?.modeInstance?.state || null;
  /** Seconds into the plan the app is playing now (null when none). */
  function planTime(st) {
    const P = window.VTPiano;
    if (!st.stepPlan || !P || !P.ctx) return null;
    return P.ctx.currentTime - st.stepPlan.t0;
  }

  /** A singer: `noteAt(st, t)` is the note it sings `t` s into the current step's plan, or null for silence. */
  function singer(h, noteAt) {
    let on = false;
    let cur = null;
    h.vibrato(10);
    h.every(30, () => {
      const st = lesson();
      const t = st && st.ch && st.live && !st.stopped ? planTime(st) : null;
      const m = t == null ? null : noteAt(st, t);
      if (m == null) {
        if (on) h.voiceOff(0.05);
        on = false;
        cur = null;
        return;
      }
      if (m !== cur) h.setPitch(hz(m), cur == null ? 0.01 : 0.05);
      cur = m;
      if (!on) h.voiceOn(0.3, 0.04);
      on = true;
    });
  }

  /** Step 2: its note, with the piano, while the plan plays. */
  function together(st, t) {
    return t >= 0.1 && t < 7.9 ? st.ch.mine : null;
  }
  /** Step 3, right: from inside the starting note to the end, on its note. */
  function holdAlone(st, t) {
    const s3 = st.s3;
    if (!s3 || s3.phase === "result") return null;
    return t >= 0.5 && t < s3.plan.end + 0.05 ? st.ch.mine : null;
  }
  /** Step 3, wrong: on its note until a voice enters, then onto that voice. */
  function slideAlone(st, t) {
    const s3 = st.s3;
    if (!s3 || s3.phase === "result" || t < 0.5 || t >= s3.plan.end + 0.05) return null;
    const e = s3.plan.entries;
    if (t < e[0] + 0.45) return st.ch.mine;
    return t < e[1] + 0.45 ? st.ch.others[0] : st.ch.others[1];
  }

  function byStage(alone) {
    return (st, t) => {
      if (st.stage === 1) return together(st, t);
      if (st.stage === 2) return alone(st, t);
      return null;
    };
  }

  V.define("chHold", (h) => singer(h, byStage(holdAlone)));
  V.define("chPulled", (h) => singer(h, byStage(slideAlone)));

  /**
   * The app's output (piano and demo voice) heard by the microphone, as a
   * speaker would be; `live()` false is headphones on (the feed goes silent).
   */
  function speaker(h, live) {
    const fed = new WeakMap();
    h.every(100, () => {
      const P = window.VTPiano;
      const { dest } = h.nodes() || {};
      if (!P || !P.comp || !dest || P.comp.context !== dest.context) return;
      let g = fed.get(P.comp);
      if (!g) {
        g = dest.context.createGain();
        P.comp.connect(g).connect(dest);
        fed.set(P.comp, g);
      }
      g.gain.value = !live || live() ? 0.8 : 0;
    });
  }

  V.define("chBleed", (h) => {
    speaker(h);
    singer(h, byStage(slideAlone));
  });
  /** Round 1 (the root's) through the speaker, holding; then headphones, sliding. */
  const firstRound = () => !(lesson()?.round >= 1);
  V.define("chPhonesLater", (h) => {
    speaker(h, firstRound);
    singer(h, byStage((st, t) => (st.round >= 1 ? slideAlone(st, t) : holdAlone(st, t))));
  });
})();
