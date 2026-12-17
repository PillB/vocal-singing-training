/**
 * Shared kit for the class-2 practice modes (js/modes/*.js): M and MA scales,
 * melody memory, holding a note in a chord, harmony over a phrase, I → A and
 * twang. Each of those modes walks the same four steps the teacher used:
 *
 *   1 · Listen (I do)        the app demonstrates; the microphone is not scored
 *   2 · Together (we do)     the learner sings with the reference; live feedback
 *   3 · On your own (you do) the reference drops out; this is the part measured
 *   4 · How was it?          the learner rates effort 0–10 and any discomfort
 *
 * What the microphone hears is an acoustic estimate (pitch, relative level,
 * the share of energy in a band). It is never shown as cord closure, subglottal
 * pressure, soft-palate position or epilaryngeal narrowing: none of those can
 * be measured from a phone (docs/65-CLASS-2-INTERMEDIATE.md, evidence IM11–IM37).
 *
 * The pure helpers at the top have no DOM or audio, so tests/node load this
 * file on its own (window.VTClassScoring).
 */
(function (global) {
  "use strict";

  /* ——————————————————————— Pure helpers ——————————————————————— */

  /** Rough adult male formants (Hz) for the five vowels and a hum, used by the demo voice. */
  const FORMANTS = {
    i: [270, 2290, 3010, 3500],
    e: [530, 1840, 2480, 3500],
    a: [730, 1090, 2440, 3400],
    o: [570, 840, 2410, 3400],
    u: [300, 870, 2240, 3300],
    m: [250, 1000, 2200, 3300]
  };

  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }
  function hzToMidi(hz) {
    return 69 + 12 * Math.log2(hz / 440);
  }
  function midiToHz(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }
  function finite(x) {
    return typeof x === "number" && Number.isFinite(x);
  }
  function median(list) {
    const a = (list || []).filter(finite).sort((x, y) => x - y);
    if (!a.length) return null;
    const k = Math.floor(a.length / 2);
    return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2;
  }
  /** Mean of the absolute values (cents off, dB off). */
  function meanAbs(list) {
    const a = (list || []).filter(finite);
    return a.length ? a.reduce((s, x) => s + Math.abs(x), 0) / a.length : null;
  }

  /**
   * Each voiced sample's pitch replaced by the median of its `k` neighbours
   * that lie within `maxSec` of it. The time limit keeps the window about a
   * vibrato cycle whatever the frame rate: at 20 frames a second and up it is
   * the k samples, at 10 a second three, at 5 a second (0.2 s apart) a sample
   * stands alone, where five would span a second and merge notes of 0.45 s.
   */
  function smoothRun(samples, k, maxSec) {
    const half = Math.floor((k || 5) / 2);
    const span = finite(maxSec) ? maxSec : SEG.smoothSec;
    return samples.map((s, i) => {
      if (!finite(s.midi)) return s;
      const win = [];
      for (let j = Math.max(0, i - half); j <= Math.min(samples.length - 1, i + half); j++) {
        if (finite(samples[j].midi) && Math.abs(samples[j].t - s.t) <= span) win.push(samples[j].midi);
      }
      return Object.assign({}, s, { midi: median(win) });
    });
  }

  // smoothSec: a little over two frames at 20 a second, whose times jitter by a few ms.
  const SEG = { jump: 0.6, holdSec: 0.08, minSec: 0.12, gapSec: 0.15, k: 5, smoothSec: 0.12 };

  /** A note the segmenter has collected, or null when it was too short to count. */
  function closeNote(cur, t1, o) {
    if (!cur || t1 - cur.t0 < o.minSec) return null;
    return { t0: cur.t0, t1, midi: median(cur.vals), n: cur.vals.length };
  }

  /** One voiced sample against the note being sung and the change that may be starting. */
  function segStep(state, s, o) {
    const cur = state.cur;
    if (!cur) {
      state.cur = { t0: s.t, vals: [s.midi] };
      return;
    }
    const centre = median(cur.vals.slice(-8));
    if (Math.abs(s.midi - centre) <= o.jump) {
      cur.vals.push(s.midi);
      state.pend = null;
      return;
    }
    const pend = state.pend;
    if (pend && Math.abs(s.midi - median(pend.vals)) <= o.jump) pend.vals.push(s.midi);
    else state.pend = { t0: s.t, vals: [s.midi] };
    if (s.t - state.pend.t0 >= o.holdSec) {
      const done = closeNote(cur, state.pend.t0, o);
      if (done) state.notes.push(done);
      state.cur = state.pend;
      state.pend = null;
    }
  }

  /**
   * The notes in a pitch trace. `samples` are { t (seconds), midi | null } in
   * time order (null = no pitch). A new note starts when the pitch moves more
   * than `jump` semitones and stays there `holdSec`; a gap longer than
   * `gapSec` ends a note; notes shorter than `minSec` are dropped (a scoop, a
   * consonant). Vibrato of ±0.3 semitone stays one note.
   */
  function segmentNotes(samples, opts) {
    const o = Object.assign({}, SEG, opts || {});
    const list = smoothRun(samples || [], o.k, o.smoothSec);
    const state = { cur: null, pend: null, notes: [], lastVoiced: null };
    list.forEach((s) => {
      if (!finite(s.midi)) {
        if (state.cur && state.lastVoiced != null && s.t - state.lastVoiced > o.gapSec) {
          const done = closeNote(state.cur, state.lastVoiced, o);
          if (done) state.notes.push(done);
          state.cur = null;
          state.pend = null;
        }
        return;
      }
      state.lastVoiced = s.t;
      segStep(state, s, o);
    });
    const last = closeNote(state.cur, state.lastVoiced == null ? 0 : state.lastVoiced, o);
    if (last) state.notes.push(last);
    return state.notes;
  }

  /**
   * A lone note an octave away from both neighbours (the detector, or the
   * voice, jumping an octave for one note) moved back next to them, marked.
   */
  function repairOctaves(notes) {
    return (notes || []).map((n, i, a) => {
      const prev = a[i - 1];
      const next = a[i + 1];
      if (!prev || !next || Math.abs(prev.midi - next.midi) > 4) return n;
      const mid = (prev.midi + next.midi) / 2;
      const off = n.midi - mid;
      if (Math.abs(off) < 9) return n;
      const shift = 12 * Math.round(off / 12);
      return Math.abs(off - shift) <= 4 ? Object.assign({}, n, { midi: n.midi - shift, octaveFixed: true }) : n;
    });
  }

  function intervals(midis) {
    const out = [];
    for (let i = 1; i < midis.length; i++) out.push(midis[i] - midis[i - 1]);
    return out;
  }

  /** Edit-distance table on intervals: a substitution costs by its error, a missing or extra interval costs 1. */
  function intervalTable(tI, sI, tolCents) {
    const sub = (a, b) => {
      const err = Math.abs(a - b) * 100;
      return err <= tolCents ? 0 : Math.min(1, err / 200);
    };
    const D = [];
    for (let i = 0; i <= tI.length; i++) {
      D.push([]);
      for (let j = 0; j <= sI.length; j++) {
        if (!i || !j) D[i].push(i + j);
        else D[i].push(Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + sub(tI[i - 1], sI[j - 1])));
      }
    }
    return { D, sub };
  }

  /** The aligned interval pairs, walking the table back from its end. */
  function intervalPairs(tI, sI, tab) {
    const pairs = [];
    let i = tI.length;
    let j = sI.length;
    while (i > 0 && j > 0) {
      const d = tab.D[i][j];
      if (d === tab.D[i - 1][j - 1] + tab.sub(tI[i - 1], sI[j - 1])) {
        pairs.unshift({ ti: i - 1, si: j - 1, err: Math.round((sI[j - 1] - tI[i - 1]) * 100) });
        i--;
        j--;
      } else if (d === tab.D[i - 1][j] + 1) i--;
      else j--;
    }
    return pairs;
  }

  /** −1, 0 or +1: the direction of an interval, "same" within ±50 cents. */
  function dirOf(semis) {
    return Math.abs(semis) < 0.5 ? 0 : Math.sign(semis);
  }

  /**
   * A sung melody against the one played, by its intervals, so a learner who
   * sang the right tune in another key still matches; the key offset is
   * reported on its own. `target` and `sung` are MIDI numbers (fractional for
   * the sung ones). Returns how many intervals were within `tolCents`, the
   * contour, and `pass`: at least 80 % of the intervals right, the same
   * direction for every matched one, and at most one note missing or extra.
   */
  function alignMelody(target, sung, opts) {
    const o = Object.assign({ tolCents: 50 }, opts || {});
    const tI = intervals(target || []);
    const sI = intervals(sung || []);
    const out = { total: tI.length, correct: 0, pairs: [], contourOk: false, keyCents: null, extra: 0, missing: 0, pass: false };
    if (!tI.length || !sI.length) return out;
    const tab = intervalTable(tI, sI, o.tolCents);
    out.pairs = intervalPairs(tI, sI, tab);
    out.correct = out.pairs.filter((p) => Math.abs(p.err) <= o.tolCents).length;
    out.contourOk = out.pairs.length > 0 && out.pairs.every((p) => dirOf(tI[p.ti]) === dirOf(sI[p.si]));
    out.missing = Math.max(0, tI.length - out.pairs.length);
    out.extra = Math.max(0, sI.length - out.pairs.length);
    const first = out.pairs[0];
    if (first) out.keyCents = Math.round((sung[first.si] - target[first.ti]) * 100);
    out.pass = out.correct >= Math.ceil(0.8 * tI.length) && out.contourOk && Math.abs(sung.length - target.length) <= 1;
    return out;
  }

  /**
   * Weighted one-dimension staircase: two passes in a row move up a level,
   * one miss moves down (converges near 71 % success, Levitt 1971). Never
   * below 1 or above `max`. Returns a new state; the old one is not changed.
   */
  function staircase(state, passed, max) {
    const s = Object.assign({ level: 1, streak: 0 }, state || {});
    if (passed) {
      s.streak += 1;
      if (s.streak >= 2) {
        s.level = Math.min(max || 99, s.level + 1);
        s.streak = 0;
        s.moved = 1;
      } else s.moved = 0;
    } else {
      s.moved = s.level > 1 ? -1 : 0;
      s.level = Math.max(1, s.level - 1);
      s.streak = 0;
    }
    return s;
  }

  /** Mean power per bin between lo and hi Hz, in dB (null if the band is empty or out of reach). */
  function bandDb(spec, sr, lo, hi) {
    if (!spec || !spec.pow || !sr) return null;
    const hz = sr / spec.n;
    const a = Math.max(1, Math.floor(lo / hz));
    const b = Math.min(spec.pow.length - 1, Math.ceil(hi / hz));
    if (b < a) return null;
    let s = 0;
    for (let k = a; k <= b; k++) s += spec.pow[k];
    const mean = s / (b - a + 1);
    return mean > 1e-20 ? 10 * Math.log10(mean) : null;
  }

  /**
   * "Ring": the level of 2–4 kHz against 0.1–1 kHz, in dB (the band ratio a
   * voice-analysis display calls brightness). Louder singing raises it on its
   * own — the spectrum tilts flatter — so it is only ever compared at the
   * same level (twangVerdict). Null when the sample rate cannot reach 4 kHz.
   */
  function ringDb(spec, sr) {
    if (!sr || sr < 16000) return null;
    const hi = bandDb(spec, sr, 2000, 4000);
    const lo = bandDb(spec, sr, 100, 1000);
    return hi == null || lo == null ? null : hi - lo;
  }

  /**
   * Whether the microphone passes the 2–4 kHz band at all: a Bluetooth
   * hands-free link (8–16 kHz) leaves it almost empty while the context still
   * runs at 48 kHz. `specs` are a few frames' spectra; the test is the median
   * of 3.6–5 kHz against 0.1–1 kHz, more than 70 dB down meaning "no band".
   */
  function bandwidthOk(specs, sr) {
    if (!sr || sr < 16000 || !specs || !specs.length) return false;
    const gaps = specs.map((s) => {
      const hi = bandDb(s, sr, 3600, 5000);
      const lo = bandDb(s, sr, 100, 1000);
      return hi == null || lo == null ? -Infinity : hi - lo;
    });
    const m = median(gaps.filter((g) => g > -Infinity));
    return m != null && m > -70;
  }

  /**
   * Least-squares line y = a + k·x through { x, y } points. With fewer than
   * three points, or less than `minSpan` of x, the slope falls back to
   * `prior` and only the intercept is fitted. Returns { a, k, lo, hi, n, prior }.
   */
  function fitLine(points, prior, minSpan) {
    const p = (points || []).filter((q) => finite(q.x) && finite(q.y));
    if (!p.length) return null;
    const xs = p.map((q) => q.x);
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    const mx = xs.reduce((s, x) => s + x, 0) / p.length;
    const my = p.reduce((s, q) => s + q.y, 0) / p.length;
    let k = finite(prior) ? prior : 1;
    let usedPrior = true;
    if (p.length >= 3 && hi - lo >= (minSpan || 3)) {
      const sxx = p.reduce((s, q) => s + (q.x - mx) ** 2, 0);
      const sxy = p.reduce((s, q) => s + (q.x - mx) * (q.y - my), 0);
      // A flat or falling neutral line would credit "louder" as brighter: keep at least half the prior
      k = Math.max(sxy / sxx, 0.5 * (finite(prior) ? prior : 1));
      usedPrior = false;
    }
    return { a: my - k * mx, k, lo, hi, n: p.length, prior: usedPrior };
  }

  /**
   * Pitch and level across a change of shape (M → A, I → A): the median of
   * the last part before it against the first part after it.
   * before/after: [{ midi, db }]. Returns { blipCents, stepDb } (null parts when missing).
   */
  function transitionFacts(before, after) {
    const mb = median((before || []).map((s) => s.midi));
    const ma = median((after || []).map((s) => s.midi));
    const db0 = median((before || []).map((s) => s.db));
    const db1 = median((after || []).map((s) => s.db));
    return {
      blipCents: mb == null || ma == null ? null : Math.round((ma - mb) * 100),
      stepDb: db0 == null || db1 == null ? null : Math.round((db1 - db0) * 10) / 10
    };
  }

  /**
   * How far a vowel has moved from the learner's own /i/ towards their own
   * /a/, from the second formant (0 = still /i/, 1 = /a/), on a log scale.
   * Null when the endpoints are missing or too close to tell apart.
   */
  function vowelProgress(f2, f2i, f2a) {
    if (!(f2 > 0 && f2i > 0 && f2a > 0) || Math.abs(Math.log(f2i / f2a)) < 0.15) return null;
    return clamp(Math.log(f2i / f2) / Math.log(f2i / f2a), 0, 1);
  }

  /** The most one microphone frame stands for on a lesson's clock (the frame after a stall or a hidden tab). */
  const FRAME_MAX_SEC = 0.25;

  /**
   * Seconds of wall time a microphone frame stands for, up to FRAME_MAX_SEC:
   * the engine's uncapped `wallDtMs`, else its `dtMs`; one 60 fps frame for
   * one that says nothing. A lesson that weighs singing against the
   * reference's own timeline (sung under the starting note, sung over the
   * demo) runs on the wall clock, as the reference does. The engine caps
   * `dtMs` at 50 ms for the signal features, so at 5 frames a second it is a
   * quarter of the wall time, and a learner who came in early was judged.
   */
  function frameSec(frame) {
    const ms = frame ? (frame.wallDtMs != null ? frame.wallDtMs : frame.dtMs) : null;
    return Number.isFinite(ms) && ms > 0 ? Math.min(ms / 1000, FRAME_MAX_SEC) : 0.016;
  }

  /**
   * Seconds between two samples' times (`t`, `tc`), up to FRAME_MAX_SEC: what
   * a sample stands for when a lesson keeps its own clock. 0 for the first
   * (no `prev`) and for one out of order. A cap of 0.05 or 0.1 s here counted
   * a second at 5 frames a second as a quarter or a half (review RV58).
   */
  function stepSec(prev, t) {
    if (!finite(prev) || !finite(t)) return 0;
    return clamp(t - prev, 0, FRAME_MAX_SEC);
  }

  /**
   * What to say after a self-rating. Effort is the learner's 0–10 answer
   * (adapted Borg CR10, van Leer & van Mersbergen 2017); flags are the
   * discomfort boxes. Pain or hoarseness always wins (NIDCD voice-care
   * guidance); the effort cut-offs are a design choice, not a clinical norm.
   */
  function effortAdvice(effort, flags) {
    const f = flags || {};
    if (f.pain) return "pain";
    if (f.hoarse) return "hoarse";
    if (!finite(effort)) return null;
    if (effort >= 7) return "high";
    if (effort >= 4) return "mid";
    return "low";
  }

  /*
   * Step 3 read aloud, only for a listener who said they wear headphones. A
   * polite live region queues or cuts what it is given faster than it can be
   * spoken (MDN, ARIA live regions), and conversational speech runs at
   * 120–180 words a minute (Bragg et al., CHI 2018, who also measured blind
   * listeners at about 330): at 150 a minute a cue's own words set the gap,
   * and never less than SAY_MIN_MS, so a learner who is singing hears one
   * short sentence every few seconds, not a commentary.
   */
  const SAY_MIN_MS = 5000;
  const SAY_MS_PER_WORD = 400;

  /** Milliseconds a step-3 cue is given before the next may be announced. */
  function sayGapMs(text) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean).length;
    return Math.max(SAY_MIN_MS, words * SAY_MS_PER_WORD);
  }

  /**
   * Whether step 3's cue `text` is announced at `nowMs`: it is not empty, it
   * is not what was announced last (`said`: { text, at } or null), and that
   * one has had its time. A cue that changes inside the gap waits, and the
   * one standing when the gap ends is announced.
   */
  function sayNow(said, text, nowMs) {
    if (!text || (said && said.text === text)) return false;
    return !said || nowMs - said.at >= sayGapMs(said.text);
  }

  const Scoring = Object.freeze({
    FORMANTS,
    clamp,
    hzToMidi,
    midiToHz,
    median,
    meanAbs,
    segmentNotes,
    repairOctaves,
    intervals,
    alignMelody,
    staircase,
    bandDb,
    ringDb,
    bandwidthOk,
    fitLine,
    transitionFacts,
    vowelProgress,
    effortAdvice,
    sayGapMs,
    sayNow,
    SAY_MIN_MS,
    frameSec,
    stepSec,
    FRAME_MAX_SEC
  });
  global.VTClassScoring = Scoring;

  /* ——————————————————————— Browser side ——————————————————————— */

  if (typeof document === "undefined") return;
  const MK = global.VTPracticeModeKit;
  if (!MK) return;
  const L = MK.L;

  /** The four steps, in the words the learner sees. */
  function stageNames() {
    return [
      L("Escucha", "Listen"),
      L("Juntos", "Together"),
      L("Tú solo", "On your own"),
      L("¿Cómo fue?", "How was it?")
    ];
  }
  /** Who does what in each step, for the line under the pills. */
  function stageWho() {
    return [
      L("Yo lo hago: escucha sin cantar.", "I do it: listen, don't sing yet."),
      L("Lo hacemos juntos: canta con la guía.", "We do it together: sing with the guide."),
      L("Lo haces tú: la guía se calla y la app escucha.", "You do it: the guide goes quiet and the app listens."),
      L("Tú decides: ¿cuánto esfuerzo te costó?", "Your call: how much effort did it take?")
    ];
  }

  /**
   * The step pills, the replay / next buttons, then the who-line and the cue line. The buttons come before the
   * lines whose words change: a step change empties the cue and the mode writes it on its next paint, and its
   * phases re-wrap it, so buttons under it moved 20 to 41 px up to 110 ms after a tap on Next, and a second tap
   * could land on the words instead (docs/issues/nightly-flakes-2026-12.md section 25). On a screen on its side
   * the buttons already share the first row with the steps (css/scenes/class.css).
   */
  function stagesHtml() {
    const names = stageNames();
    const pills = names
      .map(
        (n, i) =>
          `<li class="cls-stage" data-cls-stage="${i}"${i === 0 ? ' aria-current="step"' : ""}><span class="cls-num" aria-hidden="true">${i + 1}</span><span>${n}</span></li>`
      )
      .join("");
    // data-cls-say: step 3's cue for a listener on headphones (sayCue). In
    // the markup from the start, empty: a live region added or filled in the
    // same moment is not reliably announced (MDN, ARIA live regions).
    return `
      <ol class="cls-stages" aria-label="${L("Pasos de la lección", "Lesson steps")}">${pills}</ol>
      <div class="cls-row">
        <button type="button" class="btn btn-sm cls-btn" data-cls-replay>${L("▶ Escuchar otra vez", "▶ Listen again")}</button>
        <button type="button" class="btn btn-sm cls-btn" data-cls-next>${L("Siguiente paso →", "Next step →")}</button>
        ${sayOptHtml()}
      </div>
      <p class="mode-meta cls-who" data-cls-who>${stageWho()[0]}</p>
      <p class="mode-meta cls-cue" data-cls-cue aria-live="polite"></p>
      <p class="cls-say" data-cls-say aria-live="polite" aria-atomic="true"></p>`;
  }

  /**
   * The opt-in: "read step 3 aloud, I am wearing headphones". Its name starts
   * with the words it shows (WCAG 2.5.3); the title says why it asks.
   */
  function sayOptHtml() {
    const name = L("Leer paso 3 en voz alta (llevo auriculares)", "Read step 3 aloud (I'm wearing headphones)");
    const why = L(
      "Solo con auriculares: por el altavoz, el micrófono oiría al lector de pantalla como si fuera tu voz.",
      "Headphones only: through the speaker, the microphone would hear the screen reader as your voice."
    );
    return `<button type="button" class="btn btn-sm cls-btn cls-say-opt" data-cls-say-opt aria-pressed="false" aria-label="${name}" title="${why}"><span aria-hidden="true">🎧</span><span class="cls-say-word">${L("Leer paso 3", "Read step 3")}</span></button>`;
  }

  /** Mark step `i` as the current one and say who does what in it. */
  function setStage(mode, i, cue) {
    if (!mode.hud) return;
    mode.hud.querySelectorAll("[data-cls-stage]").forEach((li) => {
      const n = Number(li.dataset.clsStage);
      li.classList.toggle("is-done", n < i);
      if (n === i) li.setAttribute("aria-current", "step");
      else li.removeAttribute("aria-current");
    });
    const who = mode.hud.querySelector("[data-cls-who]");
    if (who) who.textContent = stageWho()[clamp(i, 0, 3)];
    if (cue != null) setCue(mode, cue);
    // The rating belongs to step 4 only: a lesson that goes back for another
    // round ("Otra vuelta") does not keep it, live and tappable, over the lanes
    const rate = mode.hud.querySelector("[data-cls-rate]");
    if (rate) rate.hidden = i !== 3;
  }

  function setCue(mode, text) {
    const el = mode.hud && mode.hud.querySelector("[data-cls-cue]");
    if (el && el.textContent !== text) el.textContent = text;
    sayCue(mode);
  }

  /** Anchors of the 0–10 effort answer (adapted Borg CR10). */
  function effortAnchor(v) {
    const words = [
      L("nada de esfuerzo", "no effort at all"),
      L("muy poco", "very little"),
      L("poco", "a little"),
      L("moderado", "moderate"),
      L("algo fuerte", "somewhat strong"),
      L("fuerte", "strong"),
      L("fuerte", "strong"),
      L("muy fuerte", "very strong"),
      L("muy fuerte", "very strong"),
      L("casi máximo", "almost maximal"),
      L("máximo", "maximal")
    ];
    return words[clamp(Math.round(v), 0, 10)];
  }

  function adviceText(key) {
    const t = {
      pain: L(
        "Para por hoy. El dolor no es parte del ejercicio; si sigue, consulta a un profesional de la voz.",
        "Stop for today. Pain is not part of the exercise; if it continues, see a voice professional."
      ),
      // Four weeks, or sooner with a warning sign: the AAO-HNS guideline on
      // hoarseness (Stachler et al. 2018), as the catalog and the guide say
      hoarse: L(
        "Descansa la voz hoy. Si la ronquera dura más de cuatro semanas, consulta a un otorrino; antes, si hay dolor, te cuesta respirar o tragar, o trabajas con la voz.",
        "Rest your voice today. If hoarseness lasts more than four weeks, see an ear, nose and throat doctor; sooner if there is pain, trouble breathing or swallowing, or you work with your voice."
      ),
      high: L(
        "Mucho esfuerzo: baja el volumen, vuelve al hum o al trino, o descansa. La presencia no viene de empujar.",
        "That is a lot of effort: go softer, go back to the hum or the trill, or rest. Presence does not come from pushing."
      ),
      mid: L(
        "Prueba la siguiente pasada con menos fuerza: misma nota, más fácil.",
        "Try the next pass with less force: same note, easier."
      ),
      low: L("Así de cómodo es la meta.", "This level of comfort is the goal.")
    };
    return t[key] || "";
  }

  /** The self-assessment block: effort 0–10 and two discomfort boxes. Hidden until step 4. */
  function selfAssessHtml() {
    // The advice is written later, on a tap, outside the recording: its
    // pairs are recorded here (render) so a language switch can swap it
    ["pain", "hoarse", "high", "mid", "low"].forEach(adviceText);
    const chips = Array.from(
      { length: 11 },
      (_, v) =>
        `<button type="button" class="btn btn-sm cls-effort" data-cls-effort="${v}" aria-pressed="false" aria-label="${v} · ${effortAnchor(v)}">${v}</button>`
    ).join("");
    return `
      <fieldset class="cls-rate" data-cls-rate hidden>
        <legend>${L("¿Cuánto esfuerzo sentiste en la voz? 0 = nada · 10 = máximo", "How much effort did your voice take? 0 = none · 10 = maximal")}</legend>
        <div class="cls-effort-grid">${chips}</div>
        <p class="mode-meta muted" data-cls-anchor>${L("Tu respuesta no cambia la puntuación: es para ti.", "Your answer does not change any score: it is for you.")}</p>
        <div class="cls-flags">
          <label><input type="checkbox" data-cls-flag="pain" /> ${L("Molestia o dolor", "Discomfort or pain")}</label>
          <label><input type="checkbox" data-cls-flag="hoarse" /> ${L("Voz ronca o cansada", "Hoarse or tired voice")}</label>
        </div>
        <p class="mode-meta cls-advice" data-cls-advice aria-live="polite"></p>
      </fieldset>`;
  }

  /** Wire the self-assessment; answers go to mode.state.selfRate = { effort, flags }. */
  function bindSelfAssess(mode, onChange) {
    const box = mode.hud && mode.hud.querySelector("[data-cls-rate]");
    if (!box) return;
    const st = mode.state;
    st.selfRate = { effort: null, flags: {} };
    st.selfBox = box;
    const paint = () => {
      const r = st.selfRate;
      box.querySelectorAll("[data-cls-effort]").forEach((b) => {
        b.setAttribute("aria-pressed", String(Number(b.dataset.clsEffort) === r.effort));
      });
      const anchor = box.querySelector("[data-cls-anchor]");
      if (anchor && finite(r.effort)) anchor.textContent = `${r.effort}/10 · ${effortAnchor(r.effort)}`;
      const advice = box.querySelector("[data-cls-advice]");
      if (advice) advice.textContent = adviceText(effortAdvice(r.effort, r.flags));
      if (onChange) onChange(r);
    };
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-cls-effort]");
      if (!b || box.disabled) return;
      st.selfRate.effort = Number(b.dataset.clsEffort);
      paint();
      // The tap finishes the lesson now, not at Stop: one who answers and leaves did finish
      if (!st.stopped) reportComplete(mode, st.selfRate.effort);
    });
    box.addEventListener("change", (e) => {
      const c = e.target.closest("[data-cls-flag]");
      if (!c || box.disabled) return;
      st.selfRate.flags[c.dataset.clsFlag] = !!c.checked;
      paint();
      restSignal(st.selfRate);
    });
  }

  /**
   * Pain or hoarseness ticked: said to the app ("vt:class-rest" on the
   * window), which stops a routine here instead of opening its next
   * exercise (js/app.js onClassRest). Outside a routine nothing listens and
   * the advice line alone says to stop.
   */
  function restSignal(r) {
    const flag = effortAdvice(null, r && r.flags);
    if (flag !== "pain" && flag !== "hoarse") return;
    try {
      global.dispatchEvent(new CustomEvent("vt:class-rest", { detail: { flag } }));
    } catch {
      /* no CustomEvent: the advice line still says to stop */
    }
  }

  /* —— The lesson's own two events (js/analytics.js) —— */

  /**
   * The exercise this panel is for (js/app.js passes it to the mount), or
   * null: a panel mounted without one sends nothing rather than a guess.
   */
  function lessonId(mode) {
    return typeof mode.exerciseId === "string" && mode.exerciseId ? mode.exerciseId : null;
  }

  /** Hand an event to js/analytics.js, which decides whether anything is kept or sent (consent, opt-out, GPC). */
  function track(name, props) {
    try {
      global.VTAnalytics?.track?.(name, props || {});
    } catch {
      /* analytics must never break a lesson */
    }
  }

  /**
   * lesson_complete, once per take, at the first moment both hold: the take
   * reached step 4 (how was it?) while live, and the effort question has an
   * answer. That answer is what the event waits for, wherever it is given: a
   * chip during the take (sent at the tap, not held for Stop), or the rating
   * form when the take is saved after Stop (formRated). The pain and hoarse
   * boxes are optional and never finish a lesson. Step 4 reached by Next
   * counts as reached by a result: the event says the lesson was finished
   * and self-rated, never how it was sung. The mark is on the take's own
   * state, which the next take's mount replaces. Only the id goes: the
   * answer, the boxes and every measured fact stay on the device (docs/65).
   */
  function reportComplete(mode, effort) {
    const st = mode.state;
    const id = lessonId(mode);
    if (st.lessonDone || !st.clsRated || !finite(effort) || !id) return;
    st.lessonDone = true;
    track("lesson_complete", { exerciseId: id });
  }

  /**
   * The rating form's effort answer when js/app.js saves the take
   * (completeExercise): the step-4 answer carried there by selfRatePatch, or
   * one first given there after Stop. Only the panel of the exercise being
   * saved counts; a mode that never ran the kit's steps has no step 4.
   */
  function formRated(mode, exerciseId, effort) {
    if (!mode || !mode.state || !exerciseId || lessonId(mode) !== exerciseId) return;
    reportComplete(mode, effort);
  }

  /** The patch Stop writes for the self-rating: only what the learner answered. */
  function selfRatePatch(st) {
    // Stop is the last moment the answer reaches the rating form: the chips
    // and boxes go quiet, so a later tap cannot look as if it counted (the
    // form below still takes a change). The next take mounts a new panel.
    if (st && st.selfBox) st.selfBox.disabled = true;
    // Every lesson asks for this patch at Stop: the step buttons go with it
    if (st && st.lesson && typeof st.lesson.stop === "function") st.lesson.stop();
    const r = st && st.selfRate;
    return r && finite(r.effort) ? { effort: r.effort } : {};
  }

  /* —— Audio: the reference piano and a small demo voice —— */

  function piano() {
    return global.VTPiano || null;
  }

  /**
   * Unlock the output inside a tap (Safari needs it before any await). The
   * replay buttons call this first, then schedule.
   */
  function unlockInTap() {
    const P = piano();
    if (!P || typeof P.unlock !== "function") return;
    try {
      const p = P.unlock();
      if (p && p.catch) p.catch(() => {});
    } catch {
      /* output stays locked; the cue says so */
    }
  }

  /** Voice-like formant filters for one vowel, as gains on a band-pass bank. */
  function vowelBank(ctx, input, out, vowel, twang) {
    const f = FORMANTS[vowel] || FORMANTS.a;
    const bw = [70, 100, 130, 160];
    const gains = vowel === "m" ? [1.0, 0.05, 0.02, 0.01] : [1.0, 0.55, 0.32, 0.18];
    const bands = f.map((hz, i) => {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = hz;
      bp.Q.value = hz / bw[i];
      const g = ctx.createGain();
      g.gain.value = gains[i] * (twang && i >= 1 ? 1.9 : 1);
      input.connect(bp).connect(g).connect(out);
      return { bp, g };
    });
    return bands;
  }

  /** Move a bank to another vowel over [t0, t1] (an I → A or M → A glide). */
  function glideBank(bands, vowel, t0, t1) {
    const f = FORMANTS[vowel] || FORMANTS.a;
    const gains = vowel === "m" ? [1.0, 0.05, 0.02, 0.01] : [1.0, 0.55, 0.32, 0.18];
    bands.forEach((b, i) => {
      b.bp.frequency.setValueAtTime(b.bp.frequency.value, t0);
      b.bp.frequency.linearRampToValueAtTime(f[i], t1);
      b.g.gain.setValueAtTime(b.g.gain.value, t0);
      b.g.gain.linearRampToValueAtTime(gains[i], t1);
    });
  }

  /**
   * One sung segment of the demo voice: a sawtooth with a little vibrato
   * through four formant band-passes, on the piano's own output (so Stop
   * silences it and the bleed guard knows it is sounding).
   * seg: { at (ctx s), dur, midi, vowel, toVowel?, glideAt? (0–1), twang?, gain? }
   */
  function voiceSeg(P, seg) {
    const ctx = P.ctx;
    const t0 = seg.at;
    const t1 = t0 + seg.dur;
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(midiToHz(seg.midi), t0);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.2;
    const depth = ctx.createGain();
    depth.gain.value = 14;
    lfo.connect(depth).connect(osc.detune);
    const env = ctx.createGain();
    const peak = (seg.gain || 0.16) * (seg.twang ? 0.72 : 1);
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(peak, t0 + 0.07);
    env.gain.setValueAtTime(peak, Math.max(t0 + 0.08, t1 - 0.14));
    env.gain.exponentialRampToValueAtTime(0.0001, t1);
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = seg.vowel === "m" && !seg.toVowel ? 900 : 5200;
    env.connect(tone).connect(P.master);
    const bands = vowelBank(ctx, osc, env, seg.vowel, seg.twang);
    if (seg.toVowel) {
      const g0 = t0 + seg.dur * clamp(seg.glideAt == null ? 0.45 : seg.glideAt, 0.1, 0.9);
      glideBank(bands, seg.toVowel, g0, g0 + 0.28);
      tone.frequency.setValueAtTime(tone.frequency.value, g0);
      tone.frequency.linearRampToValueAtTime(5200, g0 + 0.28);
    }
    osc.start(t0);
    lfo.start(t0);
    osc.stop(t1 + 0.05);
    lfo.stop(t1 + 0.05);
    P.playing.push(osc, lfo);
    // Sounding for the bleed checks as the piano's notes are (isSounding)
    P.markSounding(t0, t1 + 0.05);
  }

  /**
   * Play a list of events on the audio clock, after the context is running.
   * events: [{ at (s from start), dur, midi, kind: "piano" | "voice", vel?,
   * vowel?, toVowel?, twang?, gain? }]. Resolves to a plan { t0 (ctx s),
   * endsAt, perf0 (performance.now ms of t0), gen } or null when the mode was
   * stopped or unmounted while the context resumed.
   */
  async function play(mode, events) {
    const P = piano();
    if (!P || typeof P.ensure !== "function") return null;
    const gen = (mode.state.playGen = (mode.state.playGen || 0) + 1);
    try {
      await P.ensure();
    } catch {
      return null;
    }
    const st = mode.state;
    if (!mode.hud || st.stopped || st.playGen !== gen || !P.ctx || P.ctx.state !== "running") return null;
    const t0 = P.ctx.currentTime + 0.12;
    let end = t0;
    (events || []).forEach((ev) => {
      const at = t0 + (ev.at || 0);
      if (ev.kind === "voice") voiceSeg(P, Object.assign({}, ev, { at }));
      else P.playNote(midiToHz(ev.midi), at, ev.dur, ev.vel == null ? 0.42 : ev.vel, ev.dur >= 2.5);
      end = Math.max(end, at + ev.dur);
    });
    const plan = { t0, endsAt: end, perf0: performance.now() + (t0 - P.ctx.currentTime) * 1000, gen };
    st.plan = plan;
    return plan;
  }

  /**
   * Where a plan stands now: "none", "playing", "done" (its last note ended
   * 0.3 s ago, room for the tail in the microphone) or "cut" (a Stop or the
   * app's own piano silenced it early).
   */
  function planState(plan) {
    const P = piano();
    if (!plan || !P || !P.ctx) return "none";
    // A cut stays a cut: once its planned end has passed, a silenced demo
    // would otherwise read "done", as if it had been heard to the end
    if (plan.cut) return "cut";
    const now = P.ctx.currentTime;
    if ((P.soundingUntil || 0) < plan.endsAt - 0.01 && now < plan.endsAt) {
      plan.cut = true;
      return "cut";
    }
    return now >= plan.endsAt + 0.3 ? "done" : "playing";
  }

  /** performance.now() ms of a moment `sec` after a plan's start, for the highway. */
  function perfAt(plan, sec) {
    return plan ? plan.perf0 + sec * 1000 : performance.now();
  }

  /** True while the app's piano or demo voice is sounding (with a short tail). */
  function refSounding() {
    const P = piano();
    try {
      return !!(P && P.isSounding && P.isSounding(0.25));
    } catch {
      return false;
    }
  }

  /* —— Microphone frames —— */

  /** A frame as { t (s), midi | null, db (before the MIC slider), clarity, sounding }. */
  function sampleOf(frame, nowMs) {
    const f = frame || {};
    const hz = f.rawFreq;
    const rms = (f.rms || 0) / (f.inputGain || 1);
    return {
      t: (nowMs == null ? performance.now() : nowMs) / 1000,
      midi: hz && hz > 0 ? hzToMidi(hz) : null,
      db: rms > 1e-6 ? 20 * Math.log10(rms) : -120,
      clarity: finite(f.clarity) ? f.clarity : null,
      sounding: !!f.sounding
    };
  }

  /**
   * The speaker-bleed probe. While the app plays and the learner is asked to
   * stay silent (step 1), count frames where the microphone hears a pitch.
   * Many such frames mean the reference reaches the microphone (no
   * headphones): later steps then cannot tell the learner's note from the
   * piano's, and say so instead of scoring it.
   */
  function bleedFeed(st, frame) {
    const b = (st.bleed = st.bleed || { frames: 0, heard: 0 });
    if (!refSounding()) return;
    b.frames += 1;
    if (frame && frame.sounding && frame.rawFreq) b.heard += 1;
  }
  function bleedHeard(st) {
    const b = st.bleed;
    return !!(b && b.frames >= 20 && b.heard / b.frames >= 0.4);
  }

  /** Whether the learner's input level can be trusted for level comparisons (no automatic gain). */
  function levelTrusted(frame) {
    return !(frame && frame.processedInput);
  }

  /* —— The shared four-step controller —— */

  /**
   * Run a step's code with the mode's language pairs recorded (js/practice-
   * modes.js recording), so every L() text a step writes during the take,
   * not only those written at render, is relabelled after a language switch.
   */
  function inStep(mode, fn) {
    return MK && MK.recording ? MK.recording(mode, fn) : fn();
  }

  function showButtons(mode, step) {
    const st = mode.state;
    const next = mode.$("[data-cls-next]");
    if (next) next.hidden = !st.live || !!st.stopped || st.stage >= 3;
    // Before Start a demo would play into the permission prompt and under
    // the take's own first demo (the idle panel is unmounted at Start)
    const rep = mode.$("[data-cls-replay]");
    if (rep) rep.hidden = !st.live || !!st.stopped || !(step && step.replay);
    // The read-aloud choice is made before step 3 and can be undone in it;
    // the rating step and the review have no use for it
    const say = mode.$("[data-cls-say-opt]");
    if (say) say.hidden = !!st.stopped || (!!st.live && st.stage >= 3);
  }

  /**
   * Step 3 is the learner's own: the app's live tuning readouts (the note and
   * cents in the stage corner, the tuning line under it) are hidden while it
   * runs (css/scenes/class.css "cls-measured"), so only the lesson's reduced
   * feedback is left. A class on the panel, not on the page, so a panel
   * that is unmounted mid-step takes it with it.
   */
  function markMeasured(mode) {
    const st = mode.state;
    if (!mode.hud) return;
    const measured = !!st.live && !st.stopped && st.stage === 2;
    mode.hud.classList.toggle("cls-measured", measured);
    // A screen reader speaking the cue through the speaker would be read as
    // the voice (the microphone runs without echo cancellation): in step 3
    // the cue is written but not announced; it is still in the page to read
    const cue = mode.hud.querySelector("[data-cls-cue]");
    if (cue) cue.setAttribute("aria-live", measured ? "off" : "polite");
    if (!measured) quietSay(mode);
  }

  /** The read-aloud choice, kept per device (a missing or refused store reads as no). */
  const SAY_KEY = "vt_cls_say_v1";
  function sayStored() {
    try {
      return global.localStorage.getItem(SAY_KEY) === "1";
    } catch {
      return false;
    }
  }
  function storeSay(on) {
    try {
      if (on) global.localStorage.setItem(SAY_KEY, "1");
      else global.localStorage.removeItem(SAY_KEY);
    } catch {
      /* the choice holds for this panel only */
    }
  }

  /**
   * Step 3's cue, announced in its own polite region, only for a listener
   * who said they wear headphones, and not when the step-1 probe heard the
   * speaker in the microphone (headphones off, or a Bluetooth link that
   * dropped back to the speaker): there the reader's voice would be measured
   * as the learner's. Throttled by sayNow; a frame calls it too, so a cue
   * that changed inside the gap is announced when the gap ends.
   */
  function sayCue(mode) {
    const st = mode.state;
    // Only while markMeasured has the panel in step 3 (its own test, so the two cannot disagree)
    if (!st || !st.sayOn || !mode.hud || !mode.hud.classList.contains("cls-measured") || bleedHeard(st)) return;
    const box = mode.hud.querySelector("[data-cls-say]");
    if (!box) return;
    const cue = mode.hud.querySelector("[data-cls-cue]");
    const text = cue ? cue.textContent.trim() : "";
    const now = performance.now();
    if (!sayNow(st.said, text, now)) return;
    // The first one names the step: the step pills change without a word
    box.textContent = st.said ? text : `${L("Paso 3", "Step 3")}. ${text}`;
    st.said = { text, at: now };
  }

  /** Leave the read-aloud region empty and forget what it said (a new step 3 starts afresh). */
  function quietSay(mode) {
    const st = mode.state;
    if (st) st.said = null;
    const box = mode.hud && mode.hud.querySelector("[data-cls-say]");
    if (box && box.textContent) box.textContent = "";
  }

  /** The toggle's tap: kept for the device, shown pressed, and step 3 read (or silenced) from now. */
  function setSay(mode, on) {
    const st = mode.state;
    st.sayOn = !!on;
    storeSay(st.sayOn);
    const b = mode.$("[data-cls-say-opt]");
    if (b) b.setAttribute("aria-pressed", String(st.sayOn));
    if (st.sayOn) sayCue(mode);
    else quietSay(mode);
  }

  function pageEs() {
    return MK && typeof MK.isEs === "function" ? MK.isEs() : null;
  }

  /**
   * The page's language changed during the take. The app relabels a running
   * panel only at Stop, so the kit's texts (step names, who-line, buttons,
   * the rating and its advice, all recorded at render) follow now through
   * the recorded pairs. A mode's own watcher repaints its facts.
   */
  function watchLang(mode) {
    const st = mode.state;
    const es = pageEs();
    if (es === st.clsEs) return;
    st.clsEs = es;
    if (typeof mode.relabel === "function") mode.relabel();
  }

  /** Leave the current step and enter step `i` (0–3); step 4 is the self-assessment. */
  function goStage(mode, steps, i) {
    const st = mode.state;
    if (!mode.hud) return;
    const cur = steps[st.stage];
    if (cur && cur.leave) inStep(mode, () => cur.leave.call(mode));
    st.stage = clamp(i, 0, 3);
    // Step 4 reached in the live take, what lesson_complete waits for (a mode's late move after Stop is not)
    if (st.stage === 3 && st.live && !st.stopped) st.clsRated = true;
    st.stageAt = performance.now();
    st.playGen = (st.playGen || 0) + 1;
    quietSay(mode);
    setStage(mode, st.stage, "");
    markMeasured(mode);
    const nx = steps[st.stage];
    showButtons(mode, nx);
    if (nx && nx.enter) inStep(mode, () => nx.enter.call(mode));
  }

  /**
   * Wire the four steps. steps: up to three { enter(), frame(frame, nowMs) →
   * "next" | void, replay(), leave() } called with the mode as `this`; the
   * fourth step (how was it?) is the kit's own self-assessment. Returns
   * { start(), frame(frame, nowMs), go(i), stop() }. start() runs on the first
   * microphone frame, so the demo never plays into a permission prompt or
   * under the app's own Start sound.
   */
  function lesson(mode, steps) {
    const st = mode.state;
    st.stage = 0;
    st.live = false;
    st.clsEs = pageEs();
    st.sayOn = sayStored();
    const api = {
      start() {
        if (st.live || st.stopped) return;
        st.live = true;
        // lesson_start: the take's first microphone frame, Idle → Listen in
        // docs/65 (not Start, which may still wait on the permission prompt)
        const id = lessonId(mode);
        if (id) track("lesson_start", { exerciseId: id });
        goStage(mode, steps, 0);
      },
      go(i) {
        goStage(mode, steps, i);
      },
      /** Stop: the take is over, so Next and Replay go (under the review they would move the steps or start a demo). */
      stop() {
        st.stopped = true;
        showButtons(mode, null);
        markMeasured(mode);
      },
      frame(frame, nowMs) {
        if (!st.live || st.stopped) return;
        watchLang(mode);
        const s = steps[st.stage];
        if (s && s.frame && inStep(mode, () => s.frame.call(mode, frame, nowMs)) === "next") goStage(mode, steps, st.stage + 1);
        sayCue(mode);
      }
    };
    if (mode.hud) {
      // The panel takes part in the stage's coach strip (css/scenes/class.css)
      mode.hud.classList.add("cls-panel");
      const opt = mode.$("[data-cls-say-opt]");
      if (opt) opt.setAttribute("aria-pressed", String(st.sayOn));
      mode.hud.addEventListener("click", (e) => {
        // The read-aloud choice is a setting: it works before Start too
        if (e.target.closest("[data-cls-say-opt]")) {
          if (!st.stopped) setSay(mode, !st.sayOn);
          return;
        }
        // Only a live take moves the steps or plays a demo: not before Start, not after Stop
        if (st.stopped || !st.live) return;
        if (e.target.closest("[data-cls-next]")) {
          goStage(mode, steps, st.stage + 1);
          return;
        }
        if (!e.target.closest("[data-cls-replay]")) return;
        unlockInTap();
        const s = steps[st.stage];
        if (s && s.replay) inStep(mode, () => s.replay.call(mode));
      });
      showButtons(mode, steps[0]);
    }
    return api;
  }

  global.VTClassKit = Object.freeze({
    S: Scoring,
    L,
    MK,
    stagesHtml,
    setStage,
    setCue,
    stageNames,
    selfAssessHtml,
    bindSelfAssess,
    selfRatePatch,
    formRated,
    effortAnchor,
    adviceText,
    unlockInTap,
    play,
    planState,
    perfAt,
    refSounding,
    sampleOf,
    bleedFeed,
    bleedHeard,
    levelTrusted,
    lesson
  });
})(typeof window !== "undefined" ? window : globalThis);
