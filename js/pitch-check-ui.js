/**
 * The "Chequeo de afinación" screen: a dialog that runs the unaided pitch
 * check (js/pitch-check.js) and keeps its record.
 *
 * What the learner sees while it runs, and what never shows: which trial of
 * how many, whether to listen or sing, how long the answer window has left
 * and whether the microphone hears a sound at all. Never the pitch, a note
 * name being sung, cents, a direction (higher, lower), a lane or a score: the
 * check measures singing without help, and any of those is help
 * (tests/pitch-check.spec.js reads the screen on every frame of a run).
 *
 * The flow: an intro, a warm-up "uu" on a comfortable note (the key comes
 * from it), five notes with a voice model, five on the piano, one practice
 * pattern and six four-note patterns, then the result, compared with the
 * previous check only when the change is larger than the measurement noise.
 * Hidden tab: the check pauses and the trial in progress runs again.
 * Closing it before the end keeps nothing.
 */
(function (global) {
  "use strict";
  const PC = global.VTPitchCheck;
  if (!PC || typeof document === "undefined") return;

  /** Stimulus lengths (s): one note, and each note of a pattern with its step. */
  const STIM = { single: 1.2, note: 0.5, step: 0.62 };
  /** From the end of the stimulus to the answer window (ms): its tail has stopped by then. */
  const GAP_MS = 450;
  /** From the end of an answer to the next stimulus (ms). */
  const BETWEEN_MS = 700;
  /** An answer ends early once this much was sung and then this much quiet followed. */
  const EARLY = { single: { voicedMs: 900, quietMs: 600 }, pattern: { voicedMs: 1500, quietMs: 900 } };
  /** The warm-up: ends after this much sung and a short quiet, or at its time-out. */
  const WARM = { voicedMs: 1500, quietMs: 400, timeoutMs: 7000 };
  /** The /u/ of "du" for the voice model: formant (Hz) and bandwidth (Hz), men's and women's (Peterson & Barney 1952). */
  const FORMANTS = {
    male: [[300, 60], [870, 90], [2240, 140]],
    female: [[370, 60], [950, 90], [2670, 150]]
  };

  const st = {
    phase: "closed",
    run: null,
    engine: null,
    opener: null,
    heard: false,
    hidden: false,
    options: {}
  };

  function isEs() {
    if (global.VTI18n && global.VTI18n.lang) return global.VTI18n.lang === "es";
    return (document.documentElement.lang || "es").startsWith("es");
  }
  function L(es, en) {
    return isEs() ? es : en;
  }
  function el(id) {
    return document.getElementById(id);
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
  function fmt(n, places) {
    const s = Number(n).toFixed(places || 0);
    return isEs() ? s.replace(".", ",") : s;
  }

  /* —— Sound: the piano and a sung "du" —— */

  /** Harmonic amplitudes of a glottal source (−12 dB an octave) through the vowel's formants. */
  function voiceSpectrum(f0, set) {
    const n = Math.max(1, Math.min(40, Math.floor(5000 / f0)));
    const imag = new Float32Array(n + 1);
    for (let k = 1; k <= n; k++) {
      const f = k * f0;
      let h = 1 / (k * k);
      set.forEach(([F, B]) => {
        h *= (F * F) / Math.sqrt(Math.pow(F * F - f * f, 2) + Math.pow(B * f, 2));
      });
      imag[k] = h;
    }
    return imag;
  }

  /**
   * A voice model on "du" at f0 Hz from t0 (context time) for dur s: a
   * steady vowel with a 5 Hz vibrato of ±8 cents (the SSAP's models sang with
   * little vibrato), on the piano's output so the piano's Stop silences it.
   */
  function playVoice(P, f0, t0, dur) {
    const ctx = P.ctx;
    const set = f0 < 200 ? FORMANTS.male : FORMANTS.female;
    const imag = voiceSpectrum(f0, set);
    const wave = ctx.createPeriodicWave(new Float32Array(imag.length), imag);
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(wave);
    osc.frequency.setValueAtTime(f0, t0);
    const vib = ctx.createOscillator();
    vib.frequency.value = 5;
    const depth = ctx.createGain();
    depth.gain.value = 8;
    vib.connect(depth).connect(osc.detune);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.55, t0 + 0.06);
    g.gain.setValueAtTime(0.55, t0 + Math.max(0.07, dur - 0.08));
    g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(P.master);
    osc.start(t0);
    vib.start(t0);
    osc.stop(t0 + dur + 0.02);
    vib.stop(t0 + dur + 0.02);
    P.playing.push(osc, vib);
    P.soundingUntil = Math.max(P.soundingUntil || 0, t0 + dur + 0.05);
  }

  /**
   * Play a trial's stimulus; resolves to when it ends, in performance.now()
   * time (or null when the audio cannot play).
   */
  async function playStimulus(trial) {
    const P = global.VTPiano;
    if (!P || typeof P.ensure !== "function") return null;
    await P.ensure();
    if (!P.ctx || !P.master) return null;
    const lead = 0.05;
    const t0 = P.ctx.currentTime + lead;
    const single = trial.targets.length === 1;
    trial.targets.forEach((m, i) => {
      const f = PC.midiToHz(m);
      const at = t0 + i * STIM.step;
      const dur = single ? STIM.single : STIM.note;
      if (trial.kind === "piano") P.playNote(f, at, dur, 0.5, true);
      else playVoice(P, f, at, dur);
    });
    const total = single ? STIM.single : (trial.targets.length - 1) * STIM.step + STIM.note;
    return performance.now() + (lead + total) * 1000;
  }

  /* —— The microphone —— */

  /** The sensitivity the learner set for practice, so a soft voice is heard here too. */
  function savedSensitivity() {
    try {
      const n = Number(localStorage.getItem("vt_mic_sens"));
      return n >= 1 && n <= 10 ? n : null;
    } catch {
      return null;
    }
  }

  async function startMic() {
    const E = global.VTPracticeEngine;
    if (!E) throw new Error("no engine");
    const eng = new E();
    const sens = savedSensitivity();
    if (sens) eng.setSensitivity(sens);
    eng.onFrame = (frame) => onFrame(frame);
    st.engine = eng;
    await eng.start({ record: false });
    if (st.engine !== eng || !eng.running) throw eng.lastCaptureError || new Error("microphone did not start");
    return eng;
  }

  function stopMic() {
    const eng = st.engine;
    st.engine = null;
    if (eng) {
      eng.onFrame = null;
      try {
        eng.stop();
      } catch {
        /* already stopped */
      }
    }
  }

  /* —— The run —— */

  function newRun() {
    const base = PC.list().filter((r) => r.key && Number.isFinite(r.key.tonic)).pop() || null;
    return {
      startedAt: performance.now(),
      baseKey: base ? base.key : null,
      key: null,
      trials: [],
      results: [],
      idx: 0,
      samples: [],
      voicedMs: 0,
      quietMs: 0,
      from: 0,
      answerAt: 0,
      processed: false,
      sampleRate: null,
      frames: 0,
      frameTime: 0,
      slowTime: 0
    };
  }

  function sampleOf(frame) {
    const heard = frame.sounding !== false && Number.isFinite(frame.rawFreq) && frame.rawFreq > 0;
    // Nothing the app itself is playing may count as the learner's note
    const ours = !!(global.VTPiano && global.VTPiano.isSounding && global.VTPiano.isSounding(0.05));
    // Wall time since the frame before (the engine's dtMs stops at 50 ms): a slow phone's frames still add up to the note's length
    return { hz: heard && !ours ? frame.rawFreq : null, dt: Number(frame.wallDtMs) || Number(frame.dtMs) || 16 };
  }

  function collect(run, frame) {
    const s = sampleOf(frame);
    run.samples.push(s);
    // How often this device read the pitch: kept with the record (a slow one reads too few times for a note)
    run.frames += 1;
    run.frameTime += s.dt;
    if (s.dt > 1000 / PC.MIN_READINGS_PER_SEC) run.slowTime += s.dt;
    if (s.hz) {
      run.voicedMs += s.dt;
      run.quietMs = 0;
    } else run.quietMs += s.dt;
    if (frame.processedInput) run.processed = true;
    if (frame.sampleRate) run.sampleRate = frame.sampleRate;
    setHeard(!!s.hz);
  }

  function onFrame(frame) {
    const run = st.run;
    if (!run || !frame || st.hidden) return;
    const now = performance.now();
    if (st.phase === "warm") return warmFrame(run, frame, now);
    if (st.phase === "listen") {
      setHeard(false);
      if (run.answerAt && now >= run.answerAt) beginAnswer(run, now);
      return;
    }
    if (st.phase === "answer") answerFrame(run, frame, now);
  }

  function warmFrame(run, frame, now) {
    collect(run, frame);
    const enough = run.voicedMs >= WARM.voicedMs && run.quietMs >= WARM.quietMs;
    if (enough || now - run.from >= WARM.timeoutMs) endWarm(run);
  }

  function endWarm(run) {
    const meas = PC.measureNote(run.samples);
    const comfort = meas.status === "ok" ? meas.sung : null;
    const shift = typeof global.VTGetOctaveShift === "function" ? Number(global.VTGetOctaveShift()) || 0 : 0;
    run.key = PC.chooseKey(comfort, run.baseKey, shift);
    run.trials = PC.planTrials(run.key.tonic).filter((t, i) => !st.options.only || st.options.only.includes(i));
    run.samples = [];
    showBlock(run);
  }

  function beginAnswer(run, now) {
    run.samples = [];
    run.voicedMs = 0;
    run.quietMs = 0;
    run.from = now;
    st.phase = "answer";
    paintTrial(run);
  }

  function answerFrame(run, frame, now) {
    collect(run, frame);
    const trial = run.trials[run.idx];
    const kind = trial.targets.length === 1 ? "single" : "pattern";
    const timedOut = now - run.from >= PC.TIMEOUT_MS[kind];
    const early = run.voicedMs >= EARLY[kind].voicedMs && run.quietMs >= EARLY[kind].quietMs;
    setRemain(1 - (now - run.from) / PC.TIMEOUT_MS[kind]);
    if (timedOut || early) endAnswer(run, timedOut);
  }

  function endAnswer(run, timedOut) {
    const trial = run.trials[run.idx];
    run.results.push(PC.scoreTrial(trial, run.samples, { timedOut }));
    run.samples = [];
    run.idx += 1;
    st.phase = "between";
    setHeard(false);
    if (run.idx >= run.trials.length) return finish(run);
    const next = run.trials[run.idx];
    if (next.kind !== trial.kind) return showBlock(run);
    setTimeout(() => {
      if (st.run === run && st.phase === "between") startTrial(run);
    }, BETWEEN_MS);
  }

  async function startTrial(run) {
    st.phase = "listen";
    run.answerAt = 0;
    paintTrial(run);
    const trial = run.trials[run.idx];
    let end = null;
    try {
      end = await playStimulus(trial);
    } catch {
      end = null;
    }
    if (st.run !== run || st.phase !== "listen") return;
    if (end == null) return fail("sound");
    run.answerAt = end + GAP_MS;
  }

  /**
   * How this device read the pitch during the check, kept with the record:
   * the mean frame time (ms) and the share of the time spent in frames
   * slower than 11 a second, too slow for a note (a check on a loaded or old
   * device can be told apart later, and the pilot can leave it out).
   */
  function readRate(run) {
    if (!run.frames || !run.frameTime) return { frameMs: null, slowShare: null };
    return { frameMs: Math.round(run.frameTime / run.frames), slowShare: Math.round((100 * run.slowTime) / run.frameTime) / 100 };
  }

  function finish(run) {
    st.phase = "done";
    stopMic();
    const record = PC.makeRecord({
      trials: run.results,
      key: run.key,
      startedAt: run.startedAt,
      endedAt: performance.now(),
      env: { processedInput: !!run.processed, sampleRate: run.sampleRate || null, partial: !!st.options.only, ...readRate(run) }
    });
    const saved = PC.save(record);
    paintResult(record, saved);
    paintEntry();
  }

  function fail(why) {
    st.phase = "error";
    stopMic();
    global.VTPiano?.stopAll?.();
    paintError(why);
  }

  /* —— Painting —— */

  function body() {
    return el("pc-body");
  }

  function setScreen(html, focusSel) {
    const b = body();
    if (!b) return;
    b.innerHTML = html;
    const target = focusSel ? b.querySelector(focusSel) : null;
    if (target) target.focus({ preventScroll: false });
  }

  function setHeard(on) {
    if (st.heard === on) return;
    st.heard = on;
    const dot = el("pc-heard");
    if (!dot) return;
    dot.dataset.on = on ? "1" : "0";
    dot.textContent = on ? L("Te escucho", "Hearing you") : L("Silencio", "Quiet");
  }

  function setRemain(frac) {
    const bar = el("pc-remain");
    if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, frac)).toFixed(3)})`;
  }

  function lastLine() {
    const o = PC.outcome();
    if (!o.latest) return "";
    const s = o.latest.summary;
    return `<p class="pc-note muted">${esc(
      L(`Tu último chequeo: ${fmt(s.meanAbs, 0)}¢ de error medio, ${s.pctWithin} % de notas a menos de 50¢.`, `Your last check: ${fmt(s.meanAbs, 0)}¢ mean error, ${s.pctWithin}% of notes within 50¢.`)
    )}</p>`;
  }

  function paintIntro() {
    setScreen(
      `<p class="pc-lead">${esc(L("Mide cómo afinas sin ayuda: escuchas una nota o un patrón y lo repites. Unos 3 minutos.", "Measures how you sing in tune without help: you hear a note or a pattern and sing it back. About 3 minutes."))}</p>
      <ul class="pc-list">
        <li>${esc(L("Mientras cantas no verás tu afinación: así se mide lo que ya sabes hacer.", "You will not see your pitch while you sing: that is how it measures what you can already do."))}</li>
        <li>${esc(L("Un lugar tranquilo, el teléfono a un palmo de la boca. Con auriculares, mejor.", "A quiet place, the phone a hand's width from your mouth. Earphones help."))}</li>
        <li>${esc(L("Es una medida aproximada con el micrófono, no un diagnóstico.", "It is an approximate measure from the microphone, not a diagnosis."))}</li>
      </ul>
      ${lastLine()}
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" id="pc-start">${esc(L("Empezar", "Start"))}</button>
        <button type="button" class="btn btn-ghost" id="pc-later">${esc(L("Ahora no", "Not now"))}</button>
      </div>`,
      "#pc-start"
    );
    el("pc-start")?.addEventListener("click", begin);
    el("pc-later")?.addEventListener("click", () => close());
  }

  function liveBlock(title, line, remain) {
    return `<h4 class="pc-step" id="pc-step" tabindex="-1">${esc(title)}</h4>
      <p class="pc-phase" id="pc-phase" role="status">${esc(line)}</p>
      <div class="pc-remain-track" aria-hidden="true"${remain ? "" : " hidden"}><div class="pc-remain" id="pc-remain"></div></div>
      <p class="pc-heard" id="pc-heard" data-on="0">${esc(L("Silencio", "Quiet"))}</p>
      <p class="pc-progress muted" id="pc-progress"></p>`;
  }

  function paintWarm() {
    st.heard = null;
    setScreen(liveBlock(L("Para empezar: tu nota cómoda", "First: your comfortable note"), L("Canta «uu» en una nota cómoda, sin esfuerzo, unos 3 segundos.", "Sing “oo” on a comfortable note, easily, for about 3 seconds."), false), "#pc-step");
  }

  const BLOCK_TEXT = {
    voice: ["Notas con voz", "Notes with a voice", "Una voz canta una nota. Escúchala entera y luego cántala en «du».", "A voice sings one note. Hear all of it, then sing it back on “doo”."],
    piano: ["Notas con piano", "Notes on the piano", "El piano toca una nota. Escúchala entera y luego cántala en «du».", "The piano plays one note. Hear all of it, then sing it back on “doo”."],
    pattern: ["Patrones de 4 notas", "Four-note patterns", "La voz canta 4 notas. Luego cántalas tú, cada una en «du», separadas. El primero es de práctica.", "The voice sings 4 notes. Then sing them back, each on “doo”, apart. The first one is practice."]
  };

  function showBlock(run) {
    st.phase = "block";
    const t = BLOCK_TEXT[run.trials[run.idx].kind];
    setScreen(
      `<h4 class="pc-step" tabindex="-1">${esc(L(t[0], t[1]))}</h4>
      <p class="pc-lead">${esc(L(t[2], t[3]))}</p>
      <p class="pc-progress muted">${esc(progressText(run))}</p>
      <div class="modal-actions"><button type="button" class="btn btn-primary" id="pc-go">${esc(L("Continuar", "Continue"))}</button></div>`,
      "#pc-go"
    );
    el("pc-go")?.addEventListener("click", () => {
      if (st.run === run && st.phase === "block") startTrial(run);
    });
  }

  function progressText(run) {
    const done = run.idx;
    const all = run.trials.length;
    return L(`${done} de ${all} hechos`, `${done} of ${all} done`);
  }

  function trialTitle(run) {
    const trial = run.trials[run.idx];
    const same = run.trials.filter((t) => t.kind === trial.kind && !t.practice);
    const k = same.indexOf(trial) + 1;
    if (trial.practice) return L("Patrón de práctica", "Practice pattern");
    if (trial.kind === "pattern") return L(`Patrón ${k} de ${same.length}`, `Pattern ${k} of ${same.length}`);
    return L(`Nota ${k} de ${same.length}`, `Note ${k} of ${same.length}`);
  }

  function paintTrial(run) {
    const listen = st.phase === "listen";
    const line = listen ? L("Escucha…", "Listen…") : L("Tu turno: canta", "Your turn: sing");
    if (!el("pc-phase")) {
      st.heard = null;
      setScreen(liveBlock(trialTitle(run), line, true), "#pc-step");
    }
    const step = el("pc-step");
    if (step) step.textContent = trialTitle(run);
    const ph = el("pc-phase");
    if (ph) {
      ph.textContent = line;
      ph.dataset.phase = listen ? "listen" : "answer";
    }
    const pr = el("pc-progress");
    if (pr) pr.textContent = progressText(run);
    setRemain(listen ? 0 : 1);
  }

  function blockRows(s) {
    const rows = [
      ["voice", L("Con voz", "Voice model")],
      ["piano", L("Con piano", "Piano")],
      ["pattern", L("Patrones", "Patterns")]
    ];
    return rows
      .map(([k, name]) => {
        const b = s.blocks[k];
        if (!b || !b.total) return "";
        // Two unbreakable halves: on a phone the value wraps between them, never inside "a menos de 50¢"
        const v = b.measured
          ? [`${fmt(b.meanAbs, 0)}¢ · ${b.pctWithin} %`, L("a menos de 50¢", "within 50¢")]
          : [L("sin medir", "not measured")];
        return `<li><span>${esc(name)}</span> <strong>${v.map((t) => `<span class="pc-nowrap">${esc(t)}</span>`).join(" ")}</strong></li>`;
      })
      .join("");
  }

  function leanLine(s) {
    if (!Number.isFinite(s.meanSigned) || Math.abs(s.meanSigned) < 15) return L("Sin tendencia clara a quedar alto o bajo.", "No clear lean sharp or flat.");
    return s.meanSigned > 0
      ? L(`Tiendes a quedar alto (${fmt(s.meanSigned, 0)}¢ de media).`, `You lean sharp (${fmt(s.meanSigned, 0)}¢ on average).`)
      : L(`Tiendes a quedar bajo (${fmt(s.meanSigned, 0)}¢ de media).`, `You lean flat (${fmt(s.meanSigned, 0)}¢ on average).`);
  }

  /** The comparison with the previous check, in words; only a change larger than the noise gets an arrow. */
  function changeLine(rec) {
    const o = PC.outcome();
    const ch = o.latest && o.latest.id === rec.id ? o.change : null;
    if (!ch) return o.count <= 1 ? L("Es tu punto de partida. Repite el chequeo en 2 a 4 semanas para ver si cambia.", "This is your starting point. Repeat the check in 2 to 4 weeks to see whether it changes.") : "";
    const nums = `${fmt(ch.from, 0)}¢ → ${fmt(ch.to, 0)}¢`;
    if (ch.change === "better") return L(`↑ Mejoró: ${nums} de error medio, más que el margen de medida (±${fmt(ch.bar, 0)}¢).`, `↑ Better: ${nums} mean error, more than the measurement margin (±${fmt(ch.bar, 0)}¢).`);
    if (ch.change === "worse") return L(`↓ Empeoró: ${nums} de error medio, más que el margen de medida (±${fmt(ch.bar, 0)}¢).`, `↓ Worse: ${nums} mean error, more than the measurement margin (±${fmt(ch.bar, 0)}¢).`);
    return L(`→ Sin cambio medible: ${nums}, dentro del margen de medida (±${fmt(ch.bar, 0)}¢).`, `→ No measurable change: ${nums}, within the measurement margin (±${fmt(ch.bar, 0)}¢).`);
  }

  function paintResult(rec, saved) {
    const s = rec.summary;
    const head = s.valid
      ? `<p class="pc-score"><strong>${esc(fmt(s.meanAbs, 0))}¢</strong> ${esc(L("de error medio por nota", "mean error per note"))}</p>
         <p class="pc-lead">${esc(L(`${s.pctWithin} % de las notas a menos de 50¢ (medio semitono) de la nota pedida.`, `${s.pctWithin}% of notes within 50¢ (half a semitone) of the note asked for.`))}</p>
         <ul class="pc-blocks">${blockRows(s)}</ul>
         <p>${esc(leanLine(s))}</p>
         <p class="pc-change">${esc(changeLine(rec))}</p>`
      : `<p class="pc-lead">${esc(noOutcomeText(s, missCause(rec)))}</p>`;
    const notMeasured = s.total - s.measured;
    setScreen(
      `<h4 class="pc-step" tabindex="-1">${esc(L("Resultado", "Result"))}</h4>
      ${head}
      ${s.valid && notMeasured ? `<p class="muted">${esc(missedText(notMeasured, missCause(rec)))}</p>` : ""}
      <p class="muted">${esc(saved ? L("Guardado en este navegador. Medida aproximada con el micrófono, no un diagnóstico.", "Saved in this browser. An approximate measure from the microphone, not a diagnosis.") : L("No se pudo guardar en este navegador.", "It could not be saved in this browser."))}</p>
      <div class="modal-actions"><button type="button" class="btn btn-primary" id="pc-done">${esc(L("Cerrar", "Close"))}</button></div>`,
      ".pc-step"
    );
    el("pc-done")?.addEventListener("click", () => close());
  }

  /**
   * Why a check's scored notes went unmeasured: "slow" when at least half
   * were read under 11 times a second (the device, not the voice: closing
   * other apps helps, a quieter room does not), else "sound".
   */
  function missCause(rec) {
    const missed = PC.trialsOf(rec)
      .filter((t) => !t.practice)
      .flatMap((t) => t.notes)
      .filter((n) => n.status !== "ok");
    const few = missed.filter((n) => n.reason === "few").length;
    return missed.length && few * 2 >= missed.length ? "slow" : "sound";
  }

  function noOutcomeText(s, cause) {
    const count = L(`No pudimos medir suficientes notas (${s.measured} de ${s.total}), así que no hay resultado esta vez.`, `We could not measure enough notes (${s.measured} of ${s.total}), so there is no result this time.`);
    const tip =
      cause === "slow"
        ? L("Este dispositivo leyó tu voz muy pocas veces por segundo para medirla bien. Cierra otras apps y pestañas y vuelve a intentarlo.", "This device read your voice too few times a second to measure it well. Close other apps and tabs and try again.")
        : L("Prueba en un lugar más tranquilo, más cerca del micrófono.", "Try a quieter place, closer to the microphone.");
    return `${count} ${tip}`;
  }

  function missedText(n, cause) {
    return cause === "slow"
      ? L(`${n} notas sin medir (el dispositivo leyó tu voz muy pocas veces): no cuentan.`, `${n} notes not measured (the device read your voice too few times): they do not count.`)
      : L(`${n} notas sin medir (silencio o muy cortas): no cuentan.`, `${n} notes not measured (silence or too short): they do not count.`);
  }

  function paintError(why) {
    const text =
      why === "mic"
        ? L("No pudimos usar el micrófono. Revisa el permiso del navegador para este sitio y vuelve a intentarlo.", "We could not use the microphone. Check this site's microphone permission in the browser and try again.")
        : L("No pudimos reproducir el sonido. Sube el volumen del dispositivo y vuelve a intentarlo.", "We could not play the sound. Turn the device volume up and try again.");
    setScreen(
      `<h4 class="pc-step" tabindex="-1">${esc(L("No se pudo hacer el chequeo", "The check could not run"))}</h4>
      <p class="pc-lead" role="alert">${esc(text)}</p>
      <p class="muted">${esc(L("No se guardó nada.", "Nothing was saved."))}</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" id="pc-retry">${esc(L("Reintentar", "Try again"))}</button>
        <button type="button" class="btn btn-ghost" id="pc-close-err">${esc(L("Cerrar", "Close"))}</button>
      </div>`,
      ".pc-step"
    );
    el("pc-retry")?.addEventListener("click", () => {
      st.run = null;
      paintIntro();
    });
    el("pc-close-err")?.addEventListener("click", () => close());
  }

  function paintPaused() {
    setScreen(
      `<h4 class="pc-step" tabindex="-1">${esc(L("En pausa", "Paused"))}</h4>
      <p class="pc-lead">${esc(L("Saliste de la página: la nota que sonaba se repetirá.", "You left the page: the note that was playing will run again."))}</p>
      <div class="modal-actions"><button type="button" class="btn btn-primary" id="pc-resume">${esc(L("Continuar", "Continue"))}</button></div>`,
      "#pc-resume"
    );
    el("pc-resume")?.addEventListener("click", resume);
  }

  /* —— Open, start, pause, close —— */

  async function begin() {
    // The tap itself unlocks the audio output, before the permission prompt (iOS)
    const P = global.VTPiano;
    const unlocking = P && typeof P.ensure === "function" ? P.ensure() : null;
    P?.stopAll?.();
    st.run = newRun();
    st.phase = "starting";
    paintWarm();
    try {
      await unlocking;
      await startMic();
    } catch {
      if (st.phase === "starting") fail("mic");
      return;
    }
    if (st.phase !== "starting") return;
    st.run.from = performance.now();
    st.phase = "warm";
  }

  function pause() {
    if (!["warm", "listen", "answer", "between"].includes(st.phase)) return;
    st.hidden = true;
    global.VTPiano?.stopAll?.();
    st.resumeTo = st.phase === "warm" ? "warm" : "trial";
    st.phase = "paused";
    paintPaused();
  }

  function resume() {
    const run = st.run;
    if (!run || st.phase !== "paused") return;
    st.hidden = false;
    run.samples = [];
    run.voicedMs = 0;
    run.quietMs = 0;
    if (st.resumeTo === "warm") {
      paintWarm();
      run.from = performance.now();
      st.phase = "warm";
      return;
    }
    st.heard = null;
    setScreen(liveBlock(trialTitle(run), L("Escucha…", "Listen…"), true), "#pc-step");
    startTrial(run);
  }

  function onKey(e) {
    if (e.key !== "Escape" || st.phase === "closed") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }

  /**
   * Open the dialog on its intro.
   * @param {Element} [opener] What to give focus back to.
   * @param {{only?: number[]}} [options] Test runs: only these trials (by index in planTrials).
   */
  function open(opener, options) {
    const box = el("pitch-check");
    if (!box || st.phase !== "closed") return false;
    st.options = options && typeof options === "object" ? options : {};
    st.opener = opener || null;
    st.phase = "intro";
    st.hidden = false;
    box.hidden = false;
    paintIntro();
    global.VTFocusTrap?.activate?.(box, { initialFocus: "#pc-start", returnFocus: opener || null });
    document.addEventListener("keydown", onKey, true);
    return true;
  }

  /** Close it, wherever it is: a check that has not finished keeps nothing. */
  function close() {
    const box = el("pitch-check");
    if (st.phase === "closed") return;
    const live = ["starting", "warm", "listen", "answer", "between", "block", "paused"].includes(st.phase);
    st.phase = "closed";
    st.run = null;
    stopMic();
    if (live) global.VTPiano?.stopAll?.();
    document.removeEventListener("keydown", onKey, true);
    if (box) box.hidden = true;
    global.VTFocusTrap?.release?.(box);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") pause();
  });

  /** The change between the last two checks, in a few words, or "". */
  function changeWords(ch) {
    if (!ch) return "";
    if (ch.change === "better") return L("↑ mejoró más que el margen de medida", "↑ better by more than the measurement margin");
    if (ch.change === "worse") return L("↓ empeoró más que el margen de medida", "↓ worse by more than the measurement margin");
    return L("→ sin cambio medible", "→ no measurable change");
  }

  /** The modes whose takes are scored on singing in tune: their score card carries the check's line. */
  const PITCH_MODES = new Set(PC.PITCH_MODES);

  /**
   * The check's word on progress (VTPitchCheck.advice), in one sentence:
   * the only place the app says whether someone sings more in tune.
   * @returns {{ text: string, cta: boolean }}
   */
  function progressWords(adv) {
    const o = adv.outcome;
    const s = o.latest && o.latest.summary;
    const days = (n) => L(n === 1 ? "1 día" : `${n} días`, n === 1 ? "1 day" : `${n} days`);
    if (adv.kind === "first") {
      return { cta: true, text: L("¿Afinas mejor que antes? Lo dice el Chequeo de afinación: 3 minutos sin ayudas en pantalla.", "Singing more in tune than before? The pitch check tells you: 3 minutes with no help on screen.") };
    }
    const err = L(`${fmt(s.meanAbs, 0)}¢ de error medio`, `${fmt(s.meanAbs, 0)}¢ mean error`);
    if (adv.kind === "repeat") {
      return { cta: true, text: L(`Tu último Chequeo de afinación fue hace ${days(adv.days)} (${err}): repítelo para ver si cambió.`, `Your last pitch check was ${days(adv.days)} ago (${err}): take it again to see whether it changed.`) };
    }
    if (adv.kind === "wait") {
      return { cta: false, text: L(`Chequeo de afinación: ${err}. Repítelo en ${days(adv.dueIn)} para ver si cambió.`, `Pitch check: ${err}. Take it again in ${days(adv.dueIn)} to see whether it changed.`) };
    }
    const ch = o.change;
    return {
      cta: false,
      text: L(
        `Chequeo de afinación: ${fmt(ch.from, 0)}¢ → ${fmt(ch.to, 0)}¢ de error medio · ${changeWords(ch)} (margen ${fmt(ch.bar, 0)}¢).`,
        `Pitch check: ${fmt(ch.from, 0)}¢ → ${fmt(ch.to, 0)}¢ mean error · ${changeWords(ch)} (margin ${fmt(ch.bar, 0)}¢).`
      )
    };
  }

  /**
   * Under the score of a pitch exercise's take: the check's line, with a
   * button to take it when one is due. "" for any other exercise. A take's
   * score is sung with help on screen; whether you sing more in tune is the
   * check's to say.
   * @param {string} mode the exercise's practice mode
   */
  function scoreLine(mode) {
    if (!PITCH_MODES.has(mode)) return "";
    const w = progressWords(PC.advice());
    const cta = w.cta ? `<button type="button" class="btn btn-sm" data-pitch-check-open>${esc(L("Hacer el chequeo", "Take the check"))}</button>` : "";
    return `<div class="score-check" id="score-check"><p>${esc(w.text)}</p>${cta}</div>`;
  }

  /** Historial's card: the last result, or what the check is for. */
  function paintEntry() {
    const line = el("pc-entry-line");
    if (!line) return;
    const o = PC.outcome();
    if (!o.latest) {
      line.textContent = L("3 minutos sin ayuda en pantalla: mide cómo afinas hoy para compararlo dentro de unas semanas.", "3 minutes with no help on screen: measures how you sing in tune today, to compare in a few weeks.");
      return;
    }
    const s = o.latest.summary;
    const head = L(`Último: ${fmt(s.meanAbs, 0)}¢ de error medio, ${s.pctWithin} % de notas a menos de 50¢`, `Last: ${fmt(s.meanAbs, 0)}¢ mean error, ${s.pctWithin}% of notes within 50¢`);
    const ch = changeWords(o.change);
    line.textContent = ch ? `${head} · ${ch}.` : `${head}.`;
  }

  function bind() {
    paintEntry();
    // The interface language changed: the card speaks the new one
    new MutationObserver(paintEntry).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    el("pc-close")?.addEventListener("click", () => close());
    // Any button that opens it, those drawn later too (the score card's)
    document.addEventListener("click", (e) => {
      const b = e.target && e.target.closest ? e.target.closest("[data-pitch-check-open]") : null;
      if (b) open(b);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();

  global.VTPitchCheckUI = {
    open,
    close,
    paintEntry,
    scoreLine,
    isOpen: () => st.phase !== "closed",
    /** For tests and the synthetic singer: where the run is, never shown to the learner. */
    debug: () => {
      const run = st.run;
      const trial = run && run.trials[run.idx];
      return { phase: st.phase, idx: run ? run.idx : -1, kind: trial ? trial.kind : null, targets: trial ? trial.targets.slice() : null, key: run ? run.key : null };
    }
  };
})(window);
