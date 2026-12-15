/**
 * Synthetic singers for the melody-memory lesson (s31, js/modes/melody-memory.js);
 * qa only, loaded after qa/synthetic-voice.js by tests/helpers/voice.js.
 *
 * They follow the lesson the way a learner follows the screen: the step pill
 * that is current (the mode's `stage`), the guide that is playing, and the
 * moment the app says "your turn" (step 3's `sing` phase).
 *
 *   mmEcho   silent while the phrase plays (step 1), sings along with the
 *            guide (step 2), and sings the phrase back right on its own
 *            (step 3); from its second phrase on it starts two semitones low
 *            (the same tune in another key)
 *   mmWrong  can sing it with the guide but not alone: in "Together"
 *            (stage 1) it sings the phrase right, on its own (stage 2) it
 *            sings every step in the other direction
 *   mmBleed  a speaker reaching the microphone: while the piano plays in
 *            step 1 the microphone hears a tone; otherwise sings like mmEcho
 *   mmEarly  comes in with the starting note: sings the phrase right from the
 *            moment the starting note sounds (on the audio clock), slowly
 *            (0.7 s a note), so the turn opens on its second note
 *   mmRush   rushes under the starting note (0.3 s a note, done before the
 *            turn opens): the first note, then the second held for 0.6 s,
 *            so it is off the starting note from 0.3 to 0.9 s on every
 *            phrase, also one that comes back to its first note
 *   mmHum    does not wait to listen: hums the phrase's first note through
 *            all of step 1 (the cue asks for none), silent after it
 *   mmQuick  sings the phrase back right on its own, legato, faster than the
 *            demo: 0.7 of its note (0.315 s at levels 3–6, 0.42 s at 1–2)
 */
(function () {
  const V = window.__VTVoice;
  if (!V || !V.define) return;

  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const lesson = () => window.VTApp?.getState?.()?.modeInstance?.state || null;
  const NOTE_MS = 500;

  /** Sing `midis` from now, `ms` each, legato on one breath, then stop. */
  function phrase(h, midis, ms) {
    h.vibrato(10);
    midis.forEach((m, k) =>
      h.at(k * ms, () => {
        h.setPitch(hz(m), 0.03);
        if (k === 0) h.voiceOn(0.3, 0.04);
      })
    );
    h.at(midis.length * ms, () => h.voiceOff(0.08));
  }

  /** Step 2: join the guide voice on its first note, on the audio clock. */
  function singAlong(h, st, done) {
    const plan = st.stepPlan;
    const P = window.VTPiano;
    if (!plan || !P || !P.ctx || st.s3) return;
    const key = `along:${st.item}:${plan.t0}`;
    if (done.has(key)) return;
    done.add(key);
    const lead = 1.0; // the lesson's count-in (VTClassLogic.melodyMemory.LEAD)
    const wait = Math.max(0, (plan.t0 + lead - P.ctx.currentTime) * 1000);
    h.at(wait, () => phrase(h, st.target.slice(), Math.round(st.ph.dur * 1000)));
  }

  /** Whether this tick is the singer's moment in step 3: "your turn" (an early singer keys off the audio clock). */
  function soloMoment(s3) {
    return !!s3 && s3.phase === "sing" && !!s3.cap;
  }

  /**
   * An early singer comes in with the starting note's sound, on the audio
   * clock (as singAlong does), not when the lesson's next frame notices it:
   * on a slow device those frames come late, and a singer keyed off them
   * came in late too (CI, PR #67).
   */
  function startNoteWait(st) {
    const s3 = st.s3;
    const plan = st.stepPlan;
    const P = window.VTPiano;
    if (!s3 || !s3.ev || !plan || !P || !P.ctx) return null;
    return Math.max(0, (plan.t0 + s3.ev.waitTo - P.ctx.currentTime) * 1000);
  }

  /**
   * A singer: `solo(st)` is what it sings when the app says "your turn"
   * (`opts.early`: as soon as the starting note sounds), `opts.noteMs` a note
   * (or `opts.noteMs(st)`, from the phrase).
   * `onListen(st)` runs on each tick of step 1.
   */
  function singer(h, solo, onListen, opts = {}) {
    const done = new Set();
    const turns = new WeakSet();
    h.every(40, () => {
      const st = lesson();
      if (!st || !st.ph || !Array.isArray(st.target)) return;
      if (st.stage === 0 && onListen) onListen(st);
      if (st.stage === 1) singAlong(h, st, done);
      const s3 = st.s3;
      if (!s3 || turns.has(s3)) return;
      const wait = opts.early ? startNoteWait(st) : soloMoment(s3) ? 250 : null;
      if (wait == null) return;
      turns.add(s3);
      const notes = solo(st);
      const ms = typeof opts.noteMs === "function" ? opts.noteMs(st) : opts.noteMs;
      h.at(wait, () => phrase(h, notes, ms || NOTE_MS));
    });
  }

  V.define("mmEcho", (h) => {
    singer(h, (st) => st.target.map((m) => (st.item >= 2 ? m - 2 : m)));
  });

  V.define("mmEarly", (h) => {
    singer(h, (st) => st.target.slice(), null, { early: true, noteMs: 700 });
  });

  V.define("mmRush", (h) => {
    // Note 2 held over note 3's place: half of the level-1 phrases come back to
    // their first note (48, 50, 48), and sung as written the third note is the
    // starting note again, so only 0.3 s would be off it (review RV58).
    singer(h, (st) => [st.target[0], st.target[1], st.target[1]], null, { early: true, noteMs: 300 });
  });

  V.define("mmWrong", (h) => {
    singer(h, (st) => {
      if (st.stage === 1) return st.target.slice();
      const first = st.target[0];
      return st.target.map((m) => first - (m - first));
    });
  });

  V.define("mmQuick", (h) => {
    singer(h, (st) => st.target.slice(), null, { noteMs: (st) => Math.round(700 * st.ph.dur) });
  });

  V.define("mmHum", (h) => {
    let on = false;
    h.every(40, () => {
      const st = lesson();
      const want = !!st && st.stage === 0 && Array.isArray(st.target);
      if (want && !on) {
        h.vibrato(10);
        h.setPitch(hz(st.target[0]), 0.02);
        h.voiceOn(0.3, 0.04);
        on = true;
      } else if (!want && on) {
        h.voiceOff(0.05);
        on = false;
      }
    });
  });

  V.define("mmBleed", (h) => {
    let on = false;
    singer(
      h,
      (st) => st.target.slice(),
      (st) => {
        const P = window.VTPiano;
        const sounding = !!(P && P.isSounding && P.isSounding(0));
        if (sounding && !on) {
          // The speaker's piano, heard back: its tonic, steady, no vibrato
          h.vibrato(0);
          h.setPitch(hz(st.target[0]), 0.02);
          h.voiceOn(0.2, 0.02);
          on = true;
        } else if (!sounding && on) {
          h.voiceOff(0.02);
          on = false;
        }
      }
    );
  });
})();
