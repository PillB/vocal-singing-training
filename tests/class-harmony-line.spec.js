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
 *   notas 1 y 2") would keep them (the control: Spanish before the switch).
 * Screenshots of each step go to qa/screenshots/class-harmony-line-*.png.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { useVoice, playVoice, stopVoice } = require("./helpers/voice");
const { boot, openExercise, startPractice } = require("./helpers/e2e");

const EX = "s33-harmony-line";
const SHOTS = path.join(__dirname, "..", "qa", "screenshots");
/** What the learner sees: the viewport (a full-page capture draws the sticky header over the stage). */
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `class-harmony-line-${name}.png`) });

async function open(page, { lang = "es", viewport = null } = {}) {
  if (viewport) await page.setViewportSize(viewport);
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
  const next = page.locator(".mode-harmonyLine [data-cls-next]");
  await until(page, () => window.__hlSnap().stage === 0, 10000);
  await next.click();
  await until(page, () => window.__hlSnap().stage === 1, 3000);
  await next.click();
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
    // Skip listening; precondition: it really sings the line in the together step
    await page.locator(".mode-harmonyLine [data-cls-next]").click();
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
    expect(r.last.ok).toBe(0);
    expect(r.last.melody).toBeGreaterThanOrEqual(7);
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
      expect(fit.rows, `${w}×${h}: the result's rows`).toBe(unknown ? 3 : 2);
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
    await page.locator(".mode-harmonyLine [data-cls-next]").click();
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
    const next = page.locator(".mode-harmonyLine [data-cls-next]");
    await next.click();
    await next.click();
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
    const next = page.locator(".mode-harmonyLine [data-cls-next]");
    await next.click();
    await next.click();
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
    const next = page.locator(".mode-harmonyLine [data-cls-next]");
    await next.click();
    await next.click();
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
    for (let k = 0; k < 3; k++) await panel.locator("[data-cls-next]").click();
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
    await panel.locator("[data-cls-next]").click();
    await panel.locator("[data-cls-next]").click();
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
    const next = page.locator(".mode-harmonyLine [data-cls-next]");
    await next.click();
    await until(page, () => window.__hlSnap().stage === 1, 3000);
    await next.click();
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
});
