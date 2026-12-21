/**
 * Harmony over a phrase (s33, js/modes/harmony-line.js) in the browser, with
 * the synthetic singers in qa/voices/class-harmony-line.js.
 *
 * What must hold, each with the wrong behaviour it would catch:
 * - the four steps advance on their own (listen → together → on your own),
 *   and the demo really sounds in step 1 (the piano is sounding then);
 * - a singer who keeps the harmony line on its own has its notes counted,
 *   and after the third phrase the lesson goes to "How was it?";
 * - a singer who sings the line with the guide but joins the melody alone is
 *   NOT counted, and each slip is marked (the together step is never scored);
 *   a note the page read no frame for (a stall) is left out, and a page that
 *   read under half the phrase fails, never passes (wrong: a lesson that
 *   stops listening after note 5 says "Sin oírte" for notes it heard);
 * - a speaker reaching the microphone is reported; the line sung alone still
 *   counts, and the speaker's melody heard while the learner is silent is not
 *   called a slip;
 * - Stop writes only the count step 3 measured plus the effort the learner
 *   gave; the scale self-rating (ownLine) stays theirs; with nothing measured
 *   it writes nothing; after Stop the step buttons are gone;
 * - a demo cut by something else stays cut (the lesson does not move on at
 *   its scheduled end) until the learner taps Listen again;
 * - a voice singing the line an octave up is told so, with the button that
 *   moves the exercise, and counts once the learner taps it;
 * - Spanish and English each render with no words of the other, and the
 *   panel fits a 360 px phone and a 740×360 landscape phone;
 * - a switch to English after Stop turns each result row and the summary
 *   whole: a row built from pieces already in Spanish ("Joined the melody:
 *   notas 1 y 2") would keep them (the control: Spanish before the switch);
 * - at 5 frames a second (a busy phone, each frame 0.2 s of wall time) the
 *   singer who keeps the line still counts 7 or more of 8 and Stop writes
 *   them (a 50 ms-a-frame clock scored 0 of 8, "short"), while the singer who
 *   joins the melody is still not counted (the control: the slower clock
 *   lets no wrong singer through); step 1's singing counter tells a
 *   singer to just listen after ~0.6 s of singing, not after 2.4 s; a singer
 *   50 cents sharp with a ±30-cent vibrato (0.25 Hz off the frame rate, so the
 *   frames read it drifting in and out of the band, resting in it for a whole
 *   note on every take) is not judged, where judging each frame on its own
 *   pitch counted notes in tune; and step 1 left after about 1.2 s
 *   has measured the speaker's level (a third of a second and 3 frames), so
 *   its melody in step 3 is the speaker, not a slip, where a 20-frame rule
 *   (4 s at 5 a second) left no level and called it "joined the melody";
 * - at 3 frames a second (each step a stall) a take sung right is not judged,
 *   and the cue says the device read too few frames, not "I didn't hear
 *   enough"; the phrase is asked for once more, then left uncounted and the
 *   lesson moves to phrase 2 (wrong: the same phrase again with no end), and
 *   Stop says why nothing was measured and writes nothing;
 * - at 10 frames a second (9.6 in the browser, the swing rule on) a singer
 *   50 cents sharp with a natural vibrato is judged and told "↑", where the
 *   rule withheld every such take ("I didn't hear enough"): each note is off
 *   or briefly in tune, each one off listed with "↑" exactly when its frames'
 *   centre sits above the band (wrong: no arrows). How many of the 8 are off
 *   depends on where the frames fall in the vibrato, 4 to 8 on CI, so the
 *   share is pinned over every phase in the Node test, not on one take.
 * Screenshots of each step go to qa/screenshots/class-harmony-line-*.png.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { useVoice, playVoice, stopVoice } = require("./helpers/voice");
const { useFrameRate, frameRateSeen } = require("./helpers/frame-rate");
const { boot, openExercise, startPractice, nextStep } = require("./helpers/e2e");

const EX = "s33-harmony-line";
const SHOTS = path.join(__dirname, "..", "qa", "screenshots");
/** What the learner sees: the viewport (a full-page capture draws the sticky header over the stage). */
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `class-harmony-line-${name}.png`) });

async function open(page, { lang = "es", viewport = null, fps = null } = {}) {
  if (viewport) await page.setViewportSize(viewport);
  // A busy phone: the page draws `fps` frames a second, and the engine analyses one microphone frame per drawn frame
  if (fps) await useFrameRate(page, fps);
  // The synthetic singer is the microphone (boot's "real" leaves getUserMedia to it)
  await useVoice(page);
  await page.addInitScript(snapshotScript);
  await page.addInitScript(() => {
    localStorage.setItem("vt_octave_shift", "0");
    localStorage.setItem("vt_range_auto", "0");
  });
  await boot(page, { lang, mic: "real" });
  await page.waitForFunction(() => !!window.VTApp?.openExercise && !!window.VTStorage, null, { timeout: 10000 });
  await openExercise(page, EX);
  await startPractice(page);
}

/**
 * The lesson as the learner sees it, plus the mode's counters, read in the
 * page. Installed with addInitScript: the app's CSP has no 'unsafe-eval', so
 * a predicate built in the page from a string is refused.
 */
function snapshotScript() {
  const modeState = () => window.VTApp?.getState?.()?.modeInstance?.state || {};
  const text = (panel, sel) => (panel && panel.querySelector(sel)?.textContent) || "";
  const shown = (panel, sel) => {
    const el = panel && panel.querySelector(sel);
    return !!el && !el.hidden;
  };
  const counts = (st) => {
    const r = st.last?.r;
    return {
      phase: st.s3?.phase || null,
      scored: st.tally?.scored || 0,
      ok: st.tally?.ok || 0,
      melody: st.tally?.melody || 0,
      notes: st.tally?.notes || 0,
      last: r ? { outcome: r.outcome, ok: r.ok, melody: r.melody, quiet: r.quiet, n: r.n, verdicts: r.notes.map((n) => n.verdict) } : null
    };
  };
  const view = (panel) => {
    const pill = panel && panel.querySelector('[data-cls-stage][aria-current="step"]');
    const facts = panel ? [...panel.querySelectorAll("[data-hl-facts] li")] : [];
    return {
      pill: pill ? Number(pill.dataset.clsStage) : null,
      cue: text(panel, "[data-cls-cue]"),
      phraseText: text(panel, "[data-hl-phrase]"),
      replay: text(panel, "[data-cls-replay]"),
      facts: facts.map((li) => li.textContent),
      bleed: shown(panel, "[data-hl-bleed]"),
      rateShown: shown(panel, "[data-cls-rate]"),
      moreShown: shown(panel, "[data-hl-more]")
    };
  };
  window.__hlSnap = () => {
    const st = modeState();
    const panel = document.querySelector(".mode-harmonyLine");
    return Object.assign({ stage: st.stage, live: !!st.live, idx: st.idx, heard: !!st.bleed && st.bleed.heard > 0, probeFrames: st.bleed?.frames || 0, dim: !!st.viz?.dim }, counts(st), view(panel));
  };
}

const lesson = (page) => page.evaluate(() => window.__hlSnap());

/**
 * From now on, record outside the mode the audio-clock time of every frame
 * the running mode receives, and the note windows of each take it judges.
 * notesRead() then says which notes of a phrase the page read at all.
 */
function watchFrames(page) {
  return page.evaluate(() => {
    const m = window.VTApp.getState().modeInstance;
    const orig = m.onFrame;
    const rec = (window.__hlRead = { tc: [], judged: [] });
    let seen = null;
    m.onFrame = function (frame) {
      const P = window.VTPiano;
      if (P && P.ctx) rec.tc.push(P.ctx.currentTime);
      const out = orig.apply(this, arguments);
      const st = this.state;
      const take = st.s3 && st.s3.take;
      if (st.last && st.last !== seen && take) {
        seen = st.last;
        rec.judged.push({ outcome: st.last.r.outcome, wins: take.wins.map((w) => [w.a, w.b]) });
      }
      return out;
    };
  });
}

/**
 * Whether each note of the first scored phrase (with `last`, of the take
 * judged last) was read: no gap between two frames longer than the mode's
 * own stall (VTClassScoring.FRAME_MAX_SEC) touches its window. A page that
 * stalls (CI run 50569910008: no frame for 2.8 s over notes 6–8) sends no
 * frame for a note, and the lesson says it did not hear it ("Sin oírte"):
 * such a note tests nothing about a slip, or about a note sung off.
 */
function notesRead(page, last = false) {
  return page.evaluate((last) => {
    const rec = window.__hlRead;
    const take = last ? rec.judged[rec.judged.length - 1] : rec.judged.find((j) => j.outcome === "scored");
    const max = window.VTClassScoring.FRAME_MAX_SEC;
    const stalls = rec.tc.flatMap((t, i) => (i > 0 && t - rec.tc[i - 1] > max ? [[rec.tc[i - 1], t]] : []));
    const read = take ? take.wins.map(([a, b]) => !stalls.some(([p, q]) => p < b && q > a)) : [];
    return { read, stalls: stalls.map(([p, q]) => [Number(p.toFixed(2)), Number(q.toFixed(2))]) };
  }, last);
}

/** Wait until `pred` (a self-contained page function over window.__hlSnap()) holds. */
function until(page, pred, timeout = 30000) {
  return page.waitForFunction(pred, null, { timeout });
}

/** Record what the mode's onStop returns (the patches Stop writes), then Stop. */
async function stopAndRead(page) {
  await page.evaluate(() => {
    const m = window.VTApp.getState().modeInstance;
    const orig = m.onStop;
    m.onStop = function (ctx) {
      const r = orig.call(this, ctx);
      window.__hlStop = JSON.parse(JSON.stringify(r));
      return r;
    };
  });
  await stopVoice(page);
  await page.locator("#btn-practice-stop").click();
  await page.waitForFunction(() => !!window.__hlStop, null, { timeout: 8000 });
  return page.evaluate(() => window.__hlStop);
}

const formValue = (page, name) =>
  page.evaluate((n) => {
    const el = document.querySelector(`#metrics-form [name="${n}"]`);
    return el ? { value: el.value, measured: el.dataset.measured || null, type: el.type } : null;
  }, name);

/** Skip to step 3 of the phrase now in step 1 (Next twice), then wait for its result. */
async function soloOfNext(page, scored) {
  const panel = page.locator(".mode-harmonyLine");
  await until(page, () => window.__hlSnap().stage === 0, 10000);
  await nextStep(panel);
  await until(page, () => window.__hlSnap().stage === 1, 3000);
  await nextStep(panel);
  await until(page, () => window.__hlSnap().stage === 2, 3000);
  await page.waitForFunction((n) => window.__hlSnap().phase === "result" && window.__hlSnap().scored === n, scored, { timeout: 20000 });
  return lesson(page);
}

test.describe("harmony line lesson (s33)", () => {
  test.describe.configure({ timeout: 150_000 });

  test("a singer who keeps the line: the steps advance, the demo sounds, each phrase counts, then How was it?, and Stop writes only what was measured", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "hlLine");

    // Step 1 starts on the first frame and the piano really sounds, in step 1 itself
    await until(page, () => { const s = window.__hlSnap(); return s.live && s.stage === 0 && s.pill === 0; });
    await page.waitForFunction(() => window.__hlSnap().stage === 0 && window.VTPiano?.isSounding?.(0) && window.VTPiano.soundingUntil > window.VTPiano.ctx.currentTime, null, { timeout: 5000 });
    const l1 = await lesson(page);
    expect(l1.phraseText).toBe(" · frase 1/3");
    expect(l1.cue).toContain("la melodía sola");
    await page.waitForTimeout(1500);
    await shot(page, "1-listen");
    // The second pass: the melody with the learner's line on the piano
    await until(page, () => window.__hlSnap().cue.includes("con tu línea en el piano"), 12000);
    await page.waitForTimeout(800);
    await shot(page, "1b-listen-line");

    // Step 2 on its own once the demo has ended; nothing is scored there
    await until(page, () => { const s = window.__hlSnap(); return s.stage === 1 && s.pill === 1; }, 15000);
    await page.waitForFunction(() => window.VTPiano.isSounding(0), null, { timeout: 4000 });
    await page.waitForTimeout(3000);
    const l2 = await lesson(page);
    expect(l2.scored).toBe(0);
    // Together, the learner's trace is drawn whole (concurrent feedback is the point of this step)
    expect(l2.dim).toBe(false);
    await shot(page, "2-together");

    // Step 3: the learner's turn alone, then the result
    await until(page, () => { const s = window.__hlSnap(); return s.stage === 2 && s.pill === 2 && s.phase === "sing"; }, 15000);
    const s3 = await lesson(page);
    expect(s3.replay).toBe("▶ Otra vez");
    await page.waitForTimeout(2500);
    await shot(page, "3-solo");
    // On your own the trace fades: feedback fades as the learner takes over
    expect(await lesson(page)).toMatchObject({ stage: 2, phase: "sing", dim: true });
    await until(page, () => window.__hlSnap().phase === "result", 12000);
    const r1 = await lesson(page);
    expect(r1.scored).toBe(1);
    expect(r1.last).toMatchObject({ outcome: "scored", n: 8, melody: 0 });
    expect(r1.last.ok).toBeGreaterThanOrEqual(7);
    expect(r1.cue).toMatch(/de 8 notas de tu línea afinadas/);
    expect(r1.facts[0]).toMatch(/^Tu línea afinada \(aprox\.\): [78] de 8/);
    expect(r1.facts.some((f) => f.includes("A la melodía"))).toBe(false);
    await page.waitForTimeout(400);
    // The result shows the line whole again
    expect((await lesson(page)).dim).toBe(false);
    await shot(page, "3b-result");

    // Phrases 2 and 3: skip their listening and together steps
    const r2 = await soloOfNext(page, 2);
    expect(r2.idx).toBe(1);
    expect(r2.phraseText).toBe(" · frase 2/3");
    expect(r2.last).toMatchObject({ outcome: "scored", n: 7, melody: 0 });
    expect(r2.last.ok).toBeGreaterThanOrEqual(6);
    const r3 = await soloOfNext(page, 3);
    expect(r3.idx).toBe(2);
    expect(r3.last).toMatchObject({ outcome: "scored", n: 5, melody: 0 });
    expect(r3.last.ok).toBeGreaterThanOrEqual(4);

    // After the third phrase: How was it?, with the effort answer and another round
    await until(page, () => { const s = window.__hlSnap(); return s.stage === 3 && s.pill === 3; }, 8000);
    // The panel repaints within 100 ms of the step change
    await until(page, () => window.__hlSnap().moreShown, 2000);
    const l4 = await lesson(page);
    expect(l4.rateShown).toBe(true);
    expect(l4.moreShown).toBe(true);
    expect(l4.notes).toBe(20);
    // The round is over: no phrase number that would read as the next phrase
    expect(l4.phraseText).toBe("");
    await page.locator('.mode-harmonyLine [data-cls-effort="2"]').click();
    await shot(page, "4-rate");

    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ harmonyNotes: l4.ok, effort: 2 });
    expect(l4.ok).toBeGreaterThanOrEqual(17);
    expect(res.summary).toContain(`${l4.ok} de 20 notas de tu línea afinadas (aprox.)`);
    await page.waitForTimeout(600);
    expect((await formValue(page, "harmonyNotes")).value).toBe(String(l4.ok));
    // The scale self-rating stays the learner's: never marked as measured
    const own = await formValue(page, "ownLine");
    expect(own).not.toBeNull();
    expect(own.measured).toBeNull();
    await shot(page, "5-review");
  });

  test("a singer who joins the melody alone is not counted, and each slip is marked", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 } });
    await playVoice(page, "hlMelody");
    await until(page, () => window.__hlSnap().live, 8000);
    await watchFrames(page);
    // Skip listening; precondition: it really sings the line in the together step
    await nextStep(page.locator(".mode-harmonyLine"));
    await until(page, () => window.__hlSnap().stage === 1, 3000);
    await page.waitForFunction(
      () => {
        const st = window.VTApp.getState().modeInstance.state;
        const recent = st.stage === 1 ? st.trace.pts.filter((p) => p.m != null && p.t > performance.now() - 1500) : [];
        return recent.length > 20 && recent.some((p) => Math.abs(p.m - 48) < 0.4);
      },
      null,
      { timeout: 8000 }
    );
    // The first phrase that gets a result, wherever it gets it
    await until(page, () => window.__hlSnap().scored >= 1, 30000);
    const r = await lesson(page);
    // Every note it read but one is a slip, as before with all 8 read; a note in a page stall is left out, and a
    // page that read under half the phrase proves nothing: red, not passed (docs/issues/nightly-flakes-2026-12.md, section 31)
    const { read, stalls } = await notesRead(page);
    const verdicts = r.last.verdicts;
    const heard = verdicts.filter((v, i) => read[i]);
    const why = `verdicts ${verdicts}; read ${read}; stalls ${JSON.stringify(stalls)}`;
    if (heard.length < verdicts.length) test.info().annotations.push({ type: "page stall", description: why });
    expect(heard.length, `precondition: the page read half the phrase or more (${why})`).toBeGreaterThanOrEqual(4);
    expect(r.last.ok).toBe(0);
    expect(heard.filter((v) => v === "melody").length, why).toBeGreaterThanOrEqual(heard.length - 1);
    expect(heard.filter((v) => v === "quiet"), `a note the page read is never "not heard" (${why})`).toEqual([]);
    expect(r.cue).toMatch(/En \d notas te fuiste a la melodía \(♪\)\.$/);
    expect(r.facts.some((f) => /^A la melodía: notas [0-9, y]+♪/.test(f))).toBe(true);
    // Step 1 was skipped, so the speaker was (almost always) never measured: the slip count says it is approximate.
    // Next lands a moment after the demo starts, so the probe may have had its 20 frames: then the row must not show
    const unknown = r.probeFrames < 20;
    expect(r.facts.some((f) => f.startsWith("Con altavoz, «a la melodía» es aproximado")), `the speaker probe had ${r.probeFrames} frames`).toBe(unknown);
    await page.waitForTimeout(300);
    await shot(page, "6-wrong");
    // The fullest result on a phone, upright and on its side, while the same result is on screen
    for (const [w, h, name] of [[360, 740, "6-wrong-phone"], [740, 360, "6-wrong-landscape"]]) {
      await page.setViewportSize({ width: w, height: h });
      const fit = await page.evaluate(() => {
        const rows = [...document.querySelectorAll(".mode-harmonyLine [data-hl-facts] li")];
        return { scrollW: document.documentElement.scrollWidth, w: innerWidth, rows: rows.length, right: Math.max(...rows.map((li) => li.getBoundingClientRect().right)) };
      });
      expect(fit.scrollW, `${w}×${h}: no sideways scroll`).toBeLessThanOrEqual(fit.w);
      // Notes lost to a page stall add the row that says so ("Sin oírte: notas 6, 7 y 8")
      expect(fit.rows, `${w}×${h}: the result's rows`).toBe((unknown ? 3 : 2) + (verdicts.includes("quiet") ? 1 : 0));
      expect(fit.right, `${w}×${h}: rows inside the screen`).toBeLessThanOrEqual(fit.w);
      await page.locator(".mode-harmonyLine [data-hl-facts]").scrollIntoViewIfNeeded();
      await shot(page, name);
    }
    expect((await lesson(page)).phase, "the screenshots show the result").toBe("result");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ harmonyNotes: 0 });
    expect(res.summary).toMatch(/^0 de 8 notas de tu línea afinadas \(aprox\.\) · \d a la melodía$/);
  });

  test("a speaker reaching the microphone is reported; the line sung alone counts and the speaker's melody is not a slip", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "hlBleed");
    // Step 1 runs whole: that is where the speaker is heard
    await until(page, () => window.__hlSnap().stage === 1, 25000);
    const l = await lesson(page);
    expect(l.bleed).toBe(true);
    await nextStep(page.locator(".mode-harmonyLine"));
    await until(page, () => window.__hlSnap().scored >= 1, 20000);
    const r = await lesson(page);
    expect(r.bleed).toBe(true);
    // Four notes sung, then the speaker's melody alone: not called a slip
    expect(r.last.verdicts.slice(0, 4)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(r.last.melody).toBe(0);
    expect(r.last.quiet).toBeGreaterThanOrEqual(3);
    expect(r.facts.some((f) => f.startsWith("Se oyó sobre todo el altavoz: notas"))).toBe(true);
    expect(r.facts.some((f) => f.includes("A la melodía"))).toBe(false);
    await page.waitForTimeout(400);
    await shot(page, "7-bleed");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ harmonyNotes: r.last.ok });
  });

  test("a language switch during step 3: the result and, after Stop, the whole panel read in English with no Spanish left", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "hlLine");
    await until(page, () => window.__hlSnap().live, 8000);
    const panel = page.locator(".mode-harmonyLine");
    await nextStep(panel);
    await nextStep(panel);
    await until(page, () => window.__hlSnap().phase === "result", 20000);
    // Control: the result is in Spanish before the switch
    expect((await lesson(page)).facts[0]).toMatch(/^Tu línea afinada \(aprox\.\)/);
    // The mode has painted this result under its own key: a switch now can only show through the language
    // in that key (a switch inside the first repaint of the result would be relabelled even without it)
    await page.waitForFunction(() => /\|result\|/.test(window.VTApp.getState().modeInstance?.state?.factsKey || ""), null, { timeout: 2000 });
    await page.evaluate(() => document.getElementById("btn-lang").click());
    await page.waitForFunction(() => window.VTI18n.lang === "en", null, { timeout: 4000 });
    // The lesson's own cue and facts follow within a repaint, while this same result is still on screen
    // (not later, when the next phrase would rebuild the panel anyway: that would hide a panel that ignores the switch)
    const before = await lesson(page);
    await until(page, () => /^Your line in tune \(approx\.\)/.test(window.__hlSnap().facts[0] || ""), 2000);
    const flipped = await lesson(page);
    expect({ stage: flipped.stage, phase: flipped.phase, idx: flipped.idx }, "the same result, relabelled").toEqual({ stage: before.stage, phase: "result", idx: before.idx });
    const res = await stopAndRead(page);
    expect(res.summary).toMatch(/^\d of 8 notes of your line in tune \(approx\.\)/);
    const words = await page.evaluate(() => document.querySelector(".mode-harmonyLine").innerText);
    expect(words, "no Spanish left in the lesson's panel").not.toMatch(/[áéíóúñ¿¡«»]|\b(canta|escucha|nota|notas|tú|guía|esfuerzo|frase|línea|melodía|afinadas?|vuelta|otra)\b/i);
    expect(words).toContain("On your own");
  });

  test("a language switch during step 3 rebuilds the result from its state: with the recorded words' mending turned off, the facts still turn", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "hlLine");
    await until(page, () => window.__hlSnap().live, 8000);
    const panel = page.locator(".mode-harmonyLine");
    await nextStep(panel);
    await nextStep(panel);
    await until(page, () => window.__hlSnap().phase === "result", 20000);
    await page.waitForFunction(() => /\|result\|/.test(window.VTApp.getState().modeInstance?.state?.factsKey || ""), null, { timeout: 2000 });
    // relabel() mends the words it recorded; a text it cannot mend (written outside a step, or a piece of a
    // longer one) is modelled by turning it off. Only the mode's own rebuild can turn the facts now.
    const idx = await page.evaluate(() => {
      window.VTApp.getState().modeInstance.relabel = () => {};
      return window.__hlSnap().idx;
    });
    // Control: the result is in Spanish before the switch
    expect((await lesson(page)).facts[0]).toMatch(/^Tu línea afinada \(aprox\.\)/);
    await page.evaluate(() => document.getElementById("btn-lang").click());
    await until(page, () => /^Your line in tune \(approx\.\)/.test(window.__hlSnap().facts[0] || ""), 2000);
    const s = await lesson(page);
    expect({ phase: s.phase, idx: s.idx }, "the same result, rebuilt in English").toEqual({ phase: "result", idx });
    await stopAndRead(page);
  });

  test("a switch to English after Stop: every result row and the summary turn whole, with no Spanish piece left (slips, an octave, brief, off and unheard notes)", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "hlMixed");
    await until(page, () => window.__hlSnap().live, 8000);
    const panel = page.locator(".mode-harmonyLine");
    await nextStep(panel);
    await nextStep(panel);
    await until(page, () => window.__hlSnap().phase === "result" && window.__hlSnap().scored === 1, 20000);
    const r = await lesson(page);
    // Precondition: the phrase holds the pieces a row builds from (a noun, a list with "y", the octave's words)
    const count = (v) => r.last.verdicts.filter((x) => x === v).length;
    expect(count("melody"), "two slips onto the melody").toBeGreaterThanOrEqual(2);
    expect(count("octave"), "the line an octave up").toBeGreaterThanOrEqual(1);
    expect(count("short"), "the line found but held too briefly").toBeGreaterThanOrEqual(1);
    // Stop in Spanish: the take is over, so only the app's relabel() can turn the panel now
    const res = await stopAndRead(page);
    expect(res.summary).toMatch(/ · \d a la melodía$/);
    const es = await lesson(page);
    // Control: before the switch the rows and the summary are Spanish, built from the pieces a mixed pair would keep
    expect(es.facts.some((f) => /^A la melodía: notas [0-9, ]+ y \d/.test(f)), es.facts.join(" | ")).toBe(true);
    expect(es.facts.some((f) => /^Tu línea, una octava más arriba: notas? \d/.test(f))).toBe(true);
    expect(es.facts.some((f) => /^Afinadas, pero por poco tiempo: notas? \d/.test(f))).toBe(true);
    expect(es.cue).toMatch(/^\d de 8 notas de tu línea afinadas \(aprox\.\) · \d a la melodía$/);
    await page.evaluate(() => document.getElementById("btn-lang").click());
    await page.waitForFunction(() => window.VTI18n.lang === "en", null, { timeout: 4000 });
    await until(page, () => /^Your line in tune \(approx\.\)/.test(window.__hlSnap().facts[0] || ""), 3000);
    const en = await lesson(page);
    expect(en.facts.length, "the same rows, relabelled").toBe(es.facts.length);
    expect(en.facts.some((f) => /^Joined the melody: notes [0-9, ]+ and \d/.test(f)), en.facts.join(" | ")).toBe(true);
    expect(en.facts.some((f) => /^Your line, an octave higher: notes? \d/.test(f))).toBe(true);
    expect(en.facts.some((f) => /^In tune, but too briefly: notes? \d/.test(f))).toBe(true);
    const SPANISH = /[áéíóúñ¿¡«»]|\b(nota|notas|y|de|tu|sin|con|afinadas?|desafinadas|alta|baja|poco|tiempo|altavoz|auriculares|usa|octava|arriba|abajo)\b/i;
    en.facts.forEach((f) => expect(f, "a result row in English").not.toMatch(SPANISH));
    expect(en.cue).toMatch(/^\d of 8 notes of your line in tune \(approx\.\) · \d onto the melody$/);
    const words = await page.evaluate(() => document.querySelector(".mode-harmonyLine").innerText);
    expect(words, "no Spanish left in the lesson's panel").not.toMatch(/[áéíóúñ¿¡«»]|\b(canta|escucha|nota|notas|y|tú|guía|esfuerzo|frase|línea|melodía|afinadas?|vuelta|otra)\b/i);
  });

  test("English on a 360 px phone: no overflow, 44 px targets, and a Stop with nothing measured writes nothing", async ({ page }) => {
    await open(page, { lang: "en", viewport: { width: 360, height: 740 } });
    await until(page, () => { const s = window.__hlSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-harmonyLine");
    await expect(panel.locator('[data-cls-stage="0"]')).toContainText("Listen");
    await expect(panel.locator("[data-hl-phrase]")).toContainText("phrase 1/3");
    await expect(panel.locator("[data-cls-cue]")).toContainText("the melody alone");
    const text = await panel.innerText();
    expect(text).not.toMatch(/\b(Escucha|Juntos|Tú solo|frase|Siguiente|melodía|línea|esfuerzo|Otra)\b/);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, "phone-en");
    for (let k = 0; k < 3; k++) await nextStep(panel);
    await until(page, () => window.__hlSnap().stage === 3, 3000);
    const fit = await page.evaluate(() => {
      const p = document.querySelector(".mode-harmonyLine");
      const tall = [...p.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().height));
      return { scrollW: document.documentElement.scrollWidth, w: innerWidth, panelRight: p.getBoundingClientRect().right, tall };
    });
    expect(fit.scrollW).toBeLessThanOrEqual(fit.w);
    expect(fit.panelRight).toBeLessThanOrEqual(fit.w);
    expect(fit.tall.length).toBeGreaterThan(5);
    fit.tall.forEach((h) => expect(h).toBeGreaterThanOrEqual(44));
    await expect(panel.locator("[data-hl-more]")).toHaveText("Another round →");
    await shot(page, "phone-en-rate");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    expect(res.summary).toContain("No notes measured");
  });

  test("Spanish on a landscape phone: the panel fits, with no English in it", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 740, height: 360 } });
    await until(page, () => { const s = window.__hlSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-harmonyLine");
    await expect(panel.locator("[data-hl-phrase]")).toContainText("frase 1/3");
    const read = async () => panel.innerText();
    expect(await read()).not.toMatch(/\b(Listen|Together|On your own|How was it|phrase|Next step|Again|Another round|melody|line|approx|guide|headphones)\b/i);
    await nextStep(panel);
    await nextStep(panel);
    await until(page, () => window.__hlSnap().stage === 2, 3000);
    await expect(panel.locator("[data-cls-replay]")).toHaveText("▶ Otra vez");
    expect(await read()).not.toMatch(/\b(Listen|Together|On your own|How was it|phrase|Next step|Again|Another round|melody|line|approx|guide|headphones)\b/i);
    const fit = await page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, w: innerWidth }));
    expect(fit.scrollW).toBeLessThanOrEqual(fit.w);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, "landscape-es");
    // Control: in step 3 both step buttons are there to tap
    await expect(panel.locator("[data-cls-next]")).toBeVisible();
    await expect(panel.locator("[data-cls-replay]")).toBeVisible();
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    // The take is over: the step buttons go, so nothing can move the pills or restart a step under the review
    await expect(panel.locator("[data-cls-next]")).toBeHidden();
    await expect(panel.locator("[data-cls-replay]")).toBeHidden();
    expect((await lesson(page)).pill).toBe(2);
    // Start again: a new take mounts a new lesson from step 1, its buttons back, nothing carried over
    await startPractice(page);
    await until(page, () => { const s = window.__hlSnap(); return s.live && s.stage === 0 && s.pill === 0 && s.scored === 0; }, 10000);
    await expect(page.locator(".mode-harmonyLine [data-cls-next]")).toBeVisible();
    await expect(page.locator(".mode-harmonyLine [data-cls-replay]")).toHaveText("▶ Escuchar otra vez");
    await page.waitForFunction(() => window.VTPiano.isSounding(0), null, { timeout: 5000 });
  });

  test("a cut demo stays cut: the lesson waits for Listen again instead of moving on at the demo's scheduled end", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "hlLine");
    await page.waitForFunction(
      () => {
        const st = window.VTApp.getState().modeInstance.state;
        return st.stage === 0 && !!st.stepPlan && window.VTPiano.isSounding(0);
      },
      null,
      { timeout: 10000 }
    );
    // Something else silences the piano (a context rebuild, the app's own sound): the demo is cut
    const endsAt = await page.evaluate(() => {
      window.VTPiano.stopAll();
      return window.VTApp.getState().modeInstance.state.stepPlan.endsAt;
    });
    await until(page, () => window.__hlSnap().cue.includes("La demo se cortó"), 3000);
    // Well past the demo's scheduled end (and the kit's 0.3 s tail): still step 1, still saying why
    await page.waitForFunction((end) => window.VTPiano.ctx.currentTime > end + 0.8, endsAt, { timeout: 20000 });
    const held = await lesson(page);
    expect({ stage: held.stage, pill: held.pill, cut: held.cue.includes("La demo se cortó") }).toEqual({ stage: 0, pill: 0, cut: true });
    // Listen again plays it from the start
    await page.locator(".mode-harmonyLine [data-cls-replay]").click();
    await page.waitForFunction(() => window.VTPiano.isSounding(0), null, { timeout: 5000 });
    await until(page, () => window.__hlSnap().cue.includes("la melodía sola"), 4000);
    expect((await lesson(page)).stage).toBe(0);
  });

  test("a voice an octave up: nothing counts, the lesson says so and which button moves the exercise; after +, the same voice counts", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "hlOctave");
    await until(page, () => window.__hlSnap().live, 8000);
    const panel = page.locator(".mode-harmonyLine");
    await nextStep(panel);
    await until(page, () => window.__hlSnap().stage === 1, 3000);
    await nextStep(panel);
    await until(page, () => window.__hlSnap().phase === "result" && window.__hlSnap().scored === 1, 20000);
    const r = await lesson(page);
    expect(r.last.ok).toBe(0);
    expect(r.last.melody).toBe(0);
    expect(r.last.verdicts.filter((v) => v === "octave").length).toBeGreaterThanOrEqual(7);
    expect(r.cue).toMatch(/Sonó una octava más arriba: toca «\+» junto a octava\.$/);
    expect(r.facts.some((f) => /^Tu línea, una octava más arriba: notas [0-9, y]+8ª/.test(f))).toBe(true);
    // Never called off pitch: the notes were right, in another octave
    expect(r.facts.some((f) => f.startsWith("Desafinadas"))).toBe(false);
    await page.waitForTimeout(300);
    await shot(page, "8-octave");
    // The learner follows the advice; the next phrase is in the voice's octave and counts
    await page.locator("#btn-oct-up").click();
    await page.waitForFunction(() => window.VTApp.getState().modeInstance.state.tonic === 60, null, { timeout: 3000 });
    const r2 = await soloOfNext(page, 2);
    expect(r2.idx).toBe(1);
    expect(r2.last.verdicts.filter((v) => v === "octave")).toEqual([]);
    expect(r2.last.ok).toBeGreaterThanOrEqual(6);
  });

  /** Open at 5 frames a second and check it took: a throttle that did not take proves nothing. */
  async function openSlow(page) {
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, fps: 5 });
    const seen = await frameRateSeen(page);
    expect(seen.medianWallMs, `precondition: the lesson gets about 5 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(150);
  }
  /** Skip to step 3 of the first phrase and wait for its result; also the frame rate during step 3 itself. */
  async function firstSolo(page) {
    const panel = page.locator(".mode-harmonyLine");
    await until(page, () => { const s = window.__hlSnap(); return s.live && s.stage === 0; }, 15000);
    await nextStep(panel);
    await until(page, () => window.__hlSnap().stage === 1, 5000);
    await nextStep(panel);
    await until(page, () => window.__hlSnap().stage === 2, 5000);
    // Measured while step 3 plays its count-in and first notes (1 s of its 8)
    const slow = await frameRateSeen(page);
    await until(page, () => window.__hlSnap().phase === "result", 30000);
    return { r: await lesson(page), slow };
  }

  test("at 5 frames a second, the singer who keeps the line counts 7 or more of 8 notes, and Stop writes them", async ({ page }) => {
    await openSlow(page);
    await playVoice(page, "hlLine");
    const { r, slow } = await firstSolo(page);
    // Precondition: step 3 itself ran slow
    expect(slow.medianWallMs, `step 3's frames (${JSON.stringify(slow)})`).toBeGreaterThanOrEqual(150);
    // Wrong (a 50 ms-a-frame clock): 0 of 8, every note "short", and Stop wrote harmonyNotes 0
    expect(r.last).toMatchObject({ outcome: "scored", n: 8, melody: 0 });
    expect(r.last.ok, `verdicts: ${r.last.verdicts}`).toBeGreaterThanOrEqual(7);
    expect(r.cue).toMatch(/de 8 notas de tu línea afinadas/);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ harmonyNotes: r.last.ok });
  });

  test("at 5 frames a second, the singer who joins the melody on its own is still not counted, and each slip is marked", async ({ page }) => {
    await openSlow(page);
    await playVoice(page, "hlMelody");
    const { r, slow } = await firstSolo(page);
    expect(slow.medianWallMs, `step 3's frames (${JSON.stringify(slow)})`).toBeGreaterThanOrEqual(150);
    // As at 60 frames a second: nothing in tune, the slips counted apart (the slower clock lets no wrong singer through)
    expect(r.last.outcome).toBe("scored");
    expect(r.last.ok).toBe(0);
    expect(r.last.melody, `verdicts: ${r.last.verdicts}`).toBeGreaterThanOrEqual(7);
    expect(r.cue).toMatch(/En \d notas te fuiste a la melodía \(♪\)\.$/);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ harmonyNotes: 0 });
  });

  test("at 5 frames a second, a singer who sings while it should listen is told to just listen after about 0.6 s of singing, not 2.4 s", async ({ page }) => {
    await openSlow(page);
    await playVoice(page, "silent");
    await page.waitForFunction(
      () => {
        const st = window.VTApp.getState().modeInstance.state;
        return st.stage === 0 && !!st.stepPlan && window.VTPiano.isSounding(0);
      },
      null,
      { timeout: 10000 }
    );
    // Step 1 counts singing only while the app's speaker is silent (so the speaker heard back is not taken
    // for the learner). Here it is reported silent, as when the output is interrupted, while the demo's plan
    // runs on: the learner's voice is all the microphone has
    const t0 = await page.evaluate(() => {
      window.VTPiano.isSounding = () => false;
      const h = window.__VTVoice.h;
      h.setPitch(130.81, 0.01);
      h.voiceOn(0.4, 0.02);
      return performance.now();
    });
    await until(page, () => window.__hlSnap().cue.includes("Solo escucha por ahora"), 6000);
    const got = await page.evaluate((start) => ({ early: window.VTApp.getState().modeInstance.state.early, sec: (performance.now() - start) / 1000, stage: window.__hlSnap().stage }), t0);
    expect(got.stage, "still step 1").toBe(0);
    expect(got.early).toBeGreaterThanOrEqual(0.6);
    // Seconds counted against seconds sung (the page's own clock): about all of it. Wrong (50 ms a frame at
    // 5 a second): a quarter, so the cue only came after 2.4 s and the ratio reads about 0.25
    expect(got.early / got.sec, `${got.early.toFixed(2)} s counted in ${got.sec.toFixed(2)} s`).toBeGreaterThanOrEqual(0.5);
    await stopVoice(page);
  });

  test("at 5 frames a second, a singer 50 cents sharp with a ±30-cent vibrato is never counted in tune: the phrase is not judged", async ({ page }) => {
    await openSlow(page);
    // The vibrato 0.25 Hz faster than the frames come, so 5 frames a second read it as a slow drift in and out of
    // the band (one at the frame rate itself reads as a steady tone: a blind spot the lesson states). The drift
    // rests in the band about 1.6 s of its 4 s (|50 + 30 sin| <= 40 for 39 % of it): longer than a note's 0.8 s
    // plus its 0.65 s window, and step 3's 6.4 s of notes hold a whole cycle and a rest, so the frames read a note
    // in tune on every take. At 0.4 Hz the rest was 1 s, and 1 take in 9 read none: a take that tests nothing,
    // where the rule's removal survived (main's mutation run 50136730561, docs/issues/nightly-flakes-2026-12.md
    // section 27)
    const seen = await frameRateSeen(page);
    const vibHz = 1000 / seen.medianWallMs + 0.25;
    await page.evaluate((v) => (window.__hlVibHz = v), vibHz);
    await playVoice(page, "hlOffVib");
    const { r, slow } = await firstSolo(page);
    expect(slow.medianWallMs, `step 3's frames (${JSON.stringify(slow)})`).toBeGreaterThanOrEqual(150);
    // Precondition: the frames read the voice inside the band and outside it (the pitches the take kept, cents from each note)
    const cents = await page.evaluate(() => [].concat(...window.VTApp.getState().modeInstance.state.s3.take.acc.map((a) => a.cents)));
    const inBand = cents.filter((c) => Math.abs(c) <= 40).length;
    expect(inBand, `cents read: ${cents} (vibrato ${vibHz.toFixed(2)} Hz)`).toBeGreaterThanOrEqual(2);
    expect(cents.length - inBand, `cents read: ${cents}`).toBeGreaterThanOrEqual(2);
    // Precondition: the frames read a note in tune on their own (the drift rested in the band for a note's window),
    // so judging the take would count it. A take with none is judged alike with the rule or without it
    expect(r.last.ok, `the take tests the rule: notes read in tune (verdicts ${r.last.verdicts}; cents ${cents})`).toBeGreaterThanOrEqual(1);
    // Wrong (each frame judged on its own pitch, nothing else): those notes counted in tune
    const counted = r.last.outcome === "scored" ? r.last.ok : 0;
    expect(counted, `${r.last.outcome}: ${r.last.verdicts}; cents ${cents}`).toBe(0);
    const why = await page.evaluate(() => window.VTApp.getState().modeInstance.state.last.r.why);
    expect({ outcome: r.last.outcome, why }).toEqual({ outcome: "unheard", why: "sparse" });
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
  });

  test("at too few frames a second to judge (3), the cue says so, asks once more, then leaves the phrase uncounted and moves on; Stop says why", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, fps: 3 });
    const seen = await frameRateSeen(page);
    expect(seen.medianWallMs, `precondition: about 3 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(280);
    await playVoice(page, "hlLine");
    const why = () => page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      return { why: st.last && st.last.r.why, sparse: st.sparse, idx: st.idx };
    });
    const panel = page.locator(".mode-harmonyLine");
    await until(page, () => { const s = window.__hlSnap(); return s.live && s.stage === 0; }, 15000);
    await nextStep(panel);
    await until(page, () => window.__hlSnap().stage === 1, 8000);
    await nextStep(panel);
    await until(page, () => window.__hlSnap().stage === 2 && window.__hlSnap().phase === "result", 40000);
    const first = await lesson(page);
    expect(await why(page)).toEqual({ why: "sparse", sparse: 1, idx: 0 });
    // Wrong: "No te oí lo bastante" (sing louder) to a learner the microphone heard all along
    expect(first.cue).toBe("Este dispositivo mide tu voz pocas veces por segundo y no pude juzgar la frase: cierra otras apps o pestañas y cántala otra vez.");
    expect(first.scored).toBe(0);
    // The same phrase once more: its result after a second take
    await until(page, () => window.__hlSnap().phase !== "result", 12000);
    await until(page, () => window.__hlSnap().stage === 2 && window.__hlSnap().phase === "result", 40000);
    const second = await lesson(page);
    expect(await why(page)).toEqual({ why: "sparse", sparse: 2, idx: 0 });
    expect(second.cue).toBe("Este dispositivo mide tu voz pocas veces por segundo y no pude juzgar la frase: queda sin contar y seguimos.");
    await shot(page, "sparse-moves-on");
    // Then phrase 2 from its first step. Wrong: step 3 of phrase 1 again, with no end
    await until(page, () => window.__hlSnap().stage === 0 && window.__hlSnap().idx === 1, 12000);
    expect((await lesson(page)).phraseText).toContain("frase 2/3");
    expect(await why(page)).toMatchObject({ sparse: 0, idx: 1 });
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    expect(res.summary).toBe("Sin notas medidas: este dispositivo midió tu voz pocas veces por segundo para juzgarla.");
  });

  test("at 10 frames a second, a singer 50 cents sharp with a natural vibrato is judged and told it is sharp, not withheld", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, fps: 10 });
    await playVoice(page, "hlOffVib");
    await until(page, () => window.__hlSnap().live, 8000);
    await watchFrames(page);
    // The take on screen, its verdicts and the cents it kept for each note, read at once
    const read = () =>
      page.evaluate(() => {
        const s = window.VTApp.getState().modeInstance.state;
        return { snap: window.__hlSnap(), perStep: s.s3.take.sec / s.s3.take.steps, kept: s.s3.take.acc.map((a) => a.cents.slice()) };
      });
    await firstSolo(page);
    let st = await read();
    // The take's centre read from the frames it kept, to the cent as the lesson rounds it (keepCents(), noteResult())
    const centre = (xs) => {
      const b = [...xs].sort((x, y) => x - y);
      const m = b.length >> 1;
      return b.length ? Math.round(b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2) : null;
    };
    // By design the swing rule may withhold a take that judging could add a note in tune to (withheld()): one with
    // a note read in tune (about 1 in 100 at 10 a second), or one the frames read inside the band overall. Which
    // takes those are depends on where the frames fall in the vibrato (tests/node/class-harmony-line.test.mjs
    // runs every phase); the next take is the test
    if (st.snap.last.ok > 0 || !(centre([].concat(...st.kept)) > 40)) {
      await until(page, () => window.__hlSnap().phase !== "result", 12000);
      await until(page, () => window.__hlSnap().phase === "result", 30000);
      st = await read();
    }
    const res = st.snap;
    const all = [].concat(...st.kept);
    const mid = st.kept.map(centre);
    // A note a page stall sent no frame for is left out (notesRead()); a page that read under half the phrase fails
    const { read: heard, stalls } = await notesRead(page, true);
    const tested = heard.flatMap((ok, i) => (ok ? [i] : []));
    expect(tested.length, `notes read: ${heard}, stalls ${JSON.stringify(stalls)}`).toBeGreaterThanOrEqual(4);
    // Preconditions: the swing rule ran (on average over 0.1 s between frames); the frames read the voice inside
    // the band and out of it; and sharp overall and on every note, so the take is off on one side (offOneSide())
    expect(st.perStep, `seconds per frame ${st.perStep}`).toBeGreaterThan(0.1);
    const inBand = all.filter((c) => Math.abs(c) <= 40).length;
    expect(inBand, `cents read: ${all}`).toBeGreaterThanOrEqual(2);
    expect(all.length - inBand, `cents read: ${all}`).toBeGreaterThanOrEqual(2);
    expect(centre(all), `cents read: ${all}`).toBeGreaterThan(40);
    expect(tested.filter((i) => !(mid[i] > 0)), `each note's centre: ${mid}`).toEqual([]);
    // Wrong (the swing rule on a take with no note in tune): "unheard", "No te oí lo bastante", never '↑'
    const verdicts = `verdicts: ${res.last.verdicts}; each note's centre: ${mid}`;
    expect(res.last.outcome, verdicts).toBe("scored");
    expect(res.last.ok, verdicts).toBe(0);
    // Each note sung is off, or on its note too briefly where its frames rested in the band: never in tune, quiet
    // or the melody. How many of each depends on the frames' phase (4 to 8 off on CI); the rate is pinned on every
    // phase in tests/node/class-harmony-line.test.mjs
    expect(tested.filter((i) => !["miss", "short"].includes(res.last.verdicts[i])), verdicts).toEqual([]);
    // The rows: each note off listed with '↑' exactly when its frames' centre sits above the band (a note in tune
    // is never called high), none with '↓'; and the notes briefly in tune in their own row
    const row = (head) => (res.facts.find((f) => f.startsWith(head)) || "").slice(head.length);
    const off = row("Desafinadas (↑ alta, ↓ baja): ").match(/\d+[↑↓]?/g) || [];
    const brief = (row("Afinadas, pero por poco tiempo: ").match(/\d+/g) || []).map(Number);
    const listed = (i) => off.find((x) => parseInt(x, 10) === i + 1);
    const was = (v) => tested.filter((i) => res.last.verdicts[i] === v);
    expect(tested.filter((i) => listed(i) !== undefined).map(listed), `facts: ${res.facts.join(" | ")}; ${verdicts}`).toEqual(
      was("miss").map((i) => `${i + 1}${mid[i] > 40 ? "↑" : ""}`)
    );
    expect(brief.filter((n) => tested.includes(n - 1)), `facts: ${res.facts.join(" | ")}`).toEqual(was("short").map((i) => i + 1));
    expect(off.filter((x) => x.endsWith("↑")).length, `facts: ${res.facts.join(" | ")}`).toBeGreaterThanOrEqual(1);
  });

  test("at 5 frames a second, step 1 left after about a second has measured the speaker: in step 3 its melody is the speaker, not a slip", async ({ page }) => {
    // The speaker from the demo's first note (openSlow's 1 s check would leave the probe's first second silent)
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, fps: 5 });
    await playVoice(page, "hlBleed");
    const seen = await frameRateSeen(page);
    expect(seen.medianWallMs, `precondition: about 5 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(150);
    // Step 1 until the lesson has 1.2 s of the speaker's level, while the kit's own probe still has under 20 frames
    await page.waitForFunction(
      () => {
        const st = window.VTApp.getState().modeInstance.state;
        return st.stage === 0 && st.live && st.bleedSec >= 1.2 && st.bleedDb.length >= 3;
      },
      null,
      { timeout: 20000 }
    );
    const probe = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      return { sec: st.bleedSec, levels: st.bleedDb.length, kitFrames: st.bleed ? st.bleed.frames : 0 };
    });
    // Precondition: a count of 20 frames (a third of a second at 60 a second, 4 s at 5) would not trust it yet
    expect(probe.levels, JSON.stringify(probe)).toBeLessThan(20);
    const panel = page.locator(".mode-harmonyLine");
    await nextStep(panel);
    await until(page, () => window.__hlSnap().stage === 1, 5000);
    await nextStep(panel);
    await until(page, () => window.__hlSnap().stage === 2, 5000);
    await until(page, () => window.__hlSnap().phase === "result", 30000);
    const r = await lesson(page);
    // Four notes sung, then the speaker's melody alone at the level step 1 measured: not a slip. Wrong (a level
    // trusted only after 20 frames): no level, and those notes read "joined the melody"
    expect(r.last.outcome).toBe("scored");
    expect(r.last.verdicts.slice(0, 4).filter((v) => v === "ok").length, `verdicts: ${r.last.verdicts}`).toBeGreaterThanOrEqual(3);
    expect(r.last.melody, `verdicts: ${r.last.verdicts}`).toBe(0);
    expect(r.last.quiet).toBeGreaterThanOrEqual(3);
    expect(r.facts.some((f) => f.startsWith("Se oyó sobre todo el altavoz: notas")), r.facts.join(" | ")).toBe(true);
    expect(r.facts.some((f) => f.includes("A la melodía"))).toBe(false);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ harmonyNotes: r.last.ok });
  });
});
