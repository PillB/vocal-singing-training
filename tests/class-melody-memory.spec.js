/**
 * Melody memory (s31, js/modes/melody-memory.js) in the browser, with the
 * synthetic singers in qa/voices/class-melody-memory.js.
 *
 * What must hold, each with the wrong behaviour it would catch:
 * - the four steps advance on their own (listen → together → on your own),
 *   and the demo really sounds (the piano is sounding in step 1);
 * - a singer who sings the phrase back right on its own is counted, and two
 *   in a row move the level up; the second phrase, sung two semitones low,
 *   still counts and the key offset is reported apart;
 * - a singer who sings it right with the guide but wrong alone is NOT
 *   counted (the together step must never be scored);
 * - a speaker reaching the microphone is reported, and the turn alone is
 *   still measured;
 * - Stop writes only the counts step 3 measured plus the effort the learner
 *   gave; the scale self-rating (recallEase) stays theirs; with nothing
 *   measured it writes nothing;
 * - Spanish and English each render with no words of the other, and the
 *   panel fits a 360 px phone and a 740×360 landscape phone;
 * - a language switch after Stop (and one during the take) leaves no word of
 *   the old language in the panel: a text built from pieces once recorded
 *   "You started 2 semitones más grave que la nota de partida";
 * - a singer who comes in with the starting note is not judged (the capture
 *   drops what sounds under the reference, so it lost the start): the same
 *   phrase comes back, the level stays, nothing is counted;
 * - a demo cut short waits for "Listen again" instead of moving on at its
 *   planned end, and an octave change moves the phrase and plays the step again;
 * - on a busy phone (5 frames a second) a level-3 phrase sung right passes
 *   and the level stays, a wrong one misses and drops it, as at the native
 *   rate; sung right but faster than the demo it is never a miss (a note
 *   may fall between frames: not judged); at 4 frames a second one off-pitch frame under the starting note
 *   is no verdict ("early" needs two); at 3 frames a second a phrase sung
 *   right is not judged (the device was too slow), never a miss; and step 1
 *   counts what is sung outside the demo at the frame's wall time;
 * - on frames 100 and 150 ms apart in turn (about 8 a second, unevenly)
 *   phrases sung right are never a miss and never read a note between two:
 *   the kit's smoothing would average two frames into one there.
 * Screenshots of each step go to qa/screenshots/class-melody-memory-*.png.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { useVoice, playVoice, stopVoice } = require("./helpers/voice");
const { tapFloorLimit } = require("./helpers/tap-floor");
const { boot, openExercise, startPractice, nextStep } = require("./helpers/e2e");
const { useFrameRate, frameRateSeen } = require("./helpers/frame-rate");

const EX = "s31-melody-memory";
const SHOTS = path.join(__dirname, "..", "qa", "screenshots");
/** What the learner sees: the viewport (a full-page capture draws the sticky header over the stage). */
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `class-melody-memory-${name}.png`) });

async function open(page, { lang = "es", viewport = null, history = null, fps = null, delays = null } = {}) {
  if (viewport) await page.setViewportSize(viewport);
  if (fps) await useFrameRate(page, fps);
  // Frames `delays` ms apart in turn (uneven frames, as a busy phone's come)
  if (delays) {
    await page.addInitScript((ds) => {
      let k = 0;
      window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), ds[k++ % ds.length]);
      window.cancelAnimationFrame = (id) => clearTimeout(id);
    }, delays);
  }
  // The synthetic singer is the microphone (boot's "real" leaves getUserMedia to it)
  await useVoice(page);
  await page.addInitScript(snapshotScript);
  await page.addInitScript(() => {
    localStorage.setItem("vt_octave_shift", "0");
    localStorage.setItem("vt_range_auto", "0");
  });
  await boot(page, { lang, mic: "real" });
  await page.waitForFunction(() => !!window.VTApp?.openExercise && !!window.VTStorage, null, { timeout: 10000 });
  if (history) await page.evaluate(([id, m]) => window.VTStorage.saveExerciseResult(id, { metrics: m, score: null }), [EX, history]);
  await openExercise(page, EX);
  await startPractice(page);
}

/**
 * The lesson as the learner sees it, plus the mode's counters, read in the
 * page. Installed with addInitScript: the app's CSP has no 'unsafe-eval', so
 * a predicate built in the page from a string (new Function) is refused.
 */
function snapshotScript() {
  const modeState = () => window.VTApp?.getState?.()?.modeInstance?.state || {};
  const text = (panel, sel) => (panel && panel.querySelector(sel)?.textContent) || "";
  const shown = (panel, sel) => {
    const el = panel && panel.querySelector(sel);
    return !!el && !el.hidden;
  };
  const counts = (st) => ({
    level: st.stair?.level,
    phase: st.s3?.phase || null,
    scored: st.tally?.scored || 0,
    passed: st.tally?.passed || 0
  });
  const view = (panel) => {
    const pill = panel && panel.querySelector('[data-cls-stage][aria-current="step"]');
    const facts = panel ? [...panel.querySelectorAll("[data-mm-facts] li")] : [];
    return {
      pill: pill ? Number(pill.dataset.clsStage) : null,
      cue: text(panel, "[data-cls-cue]"),
      levelText: text(panel, "[data-mm-level]"),
      facts: facts.map((li) => li.textContent),
      bleed: shown(panel, "[data-mm-bleed]"),
      rateShown: shown(panel, "[data-cls-rate]")
    };
  };
  window.__mmSnap = () => {
    const st = modeState();
    const panel = document.querySelector(".mode-melodyMemory");
    return Object.assign({ stage: st.stage, live: !!st.live, item: st.item }, counts(st), view(panel));
  };
}

const lesson = (page) => page.evaluate(() => window.__mmSnap());

/** Wait until `pred` (a self-contained page function over window.__mmSnap()) holds. */
function until(page, pred, timeout = 30000) {
  return page.waitForFunction(pred, null, { timeout });
}

/** Record what the mode's onStop returns (the patches Stop writes), then Stop. */
async function stopAndRead(page) {
  await page.evaluate(() => {
    // A second take's Stop must not read the first one's answer
    window.__mmStop = null;
    const m = window.VTApp.getState().modeInstance;
    const orig = m.onStop;
    m.onStop = function (ctx) {
      const r = orig.call(this, ctx);
      window.__mmStop = JSON.parse(JSON.stringify(r));
      return r;
    };
  });
  await stopVoice(page);
  await page.locator("#btn-practice-stop").click();
  await page.waitForFunction(() => !!window.__mmStop, null, { timeout: 8000 });
  return page.evaluate(() => window.__mmStop);
}

const formValue = (page, name) =>
  page.evaluate((n) => {
    const el = document.querySelector(`#metrics-form [name="${n}"]`);
    return el ? { value: el.value, measured: el.dataset.measured || null, type: el.type } : null;
  }, name);

test.describe("melody memory lesson (s31)", () => {
  test.describe.configure({ timeout: 120_000 });

  test("a singer who sings it back right: the steps advance, the demo sounds, two passes move the level up, Stop writes only what was measured", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 } });
    await playVoice(page, "mmEcho");

    // Step 1 starts on the first frame and the piano really sounds
    await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0 && s.pill === 0; });
    // ...in step 1 itself: step 2's demo sounding later must not stand in for it
    await page.waitForFunction(() => window.__mmSnap().stage === 0 && window.VTPiano?.isSounding?.(0) && window.VTPiano.soundingUntil > window.VTPiano.ctx.currentTime, null, { timeout: 5000 });
    const l1 = await lesson(page);
    expect(l1.levelText).toBe(" · nivel 1/6");
    expect(l1.cue).toContain("suena 3 veces");
    await page.waitForTimeout(1500);
    await shot(page, "1-listen");

    // Step 2 on its own once the demo has ended; nothing is scored there
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 1 && s.pill === 1; }, 15000);
    await page.waitForFunction(() => window.VTPiano.isSounding(0), null, { timeout: 4000 });
    await page.waitForTimeout(1300);
    expect((await lesson(page)).scored).toBe(0);
    await shot(page, "2-together");

    // Step 3: the learner's turn, then the result
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 2 && s.pill === 2 && s.phase === "sing"; }, 15000);
    await page.waitForTimeout(1200);
    await shot(page, "3-solo");
    await until(page, () => { const s = window.__mmSnap(); return s.phase === "result"; }, 12000);
    const r1 = await lesson(page);
    expect(r1.scored).toBe(1);
    expect(r1.passed).toBe(1);
    expect(r1.level).toBe(1);
    expect(r1.cue).toContain("(2 de 2 pasos). Una más bien y subes de nivel");
    // All matched: one row that says so (the rows list only what missed)
    expect(r1.facts).toEqual([expect.stringMatching(/^Los 2 pasos coinciden\s*✓\s*coincide$/)]);
    await shot(page, "3b-result");

    // The next phrase starts at step 1 on its own; skip its listening (Next)
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 0 && s.item === 2; }, 8000);
    await nextStep(page.locator(".mode-melodyMemory"));
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 1; }, 3000);
    await until(page, () => { const s = window.__mmSnap(); return s.phase === "result" && s.scored === 2; }, 25000);
    const r2 = await lesson(page);
    expect(r2.passed).toBe(2);
    expect(r2.level).toBe(2);
    expect(r2.levelText).toBe(" · nivel 2/6");
    expect(r2.cue).toContain("subes al nivel 2");
    // Sung two semitones low: counted, and the key is reported apart, as information
    expect(r2.facts.some((f) => f.includes("Empezaste 2 semitonos más grave que la nota de partida"))).toBe(true);

    // Step 4 through Next: the effort answer
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 0 && s.item === 3; }, 8000);
    for (let k = 0; k < 3; k++) await nextStep(page.locator(".mode-melodyMemory"));
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 3 && s.pill === 3; }, 3000);
    expect((await lesson(page)).rateShown).toBe(true);
    await expect(page.locator(".mode-melodyMemory [data-mm-more]")).toBeVisible();
    // "Say how much effort it took. Then you can keep going": the button comes after the rating, in reading order
    const order = await page.evaluate(() => {
      const p = document.querySelector(".mode-melodyMemory");
      return p.querySelector("[data-cls-rate]").compareDocumentPosition(p.querySelector("[data-mm-more]")) & Node.DOCUMENT_POSITION_FOLLOWING;
    });
    expect(order).toBeTruthy();
    await page.locator('.mode-melodyMemory [data-cls-effort="3"]').click();
    // The chip's colour eases in over 0.15 s: a capture at once shows it half-way, dark on dark
    await page.waitForTimeout(400);
    await shot(page, "4-rate");

    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ phrasesRight: 2, topLevel: 2, effort: 3 });
    expect(res.summary).toContain("2 de 2 frases cantadas bien");
    await page.waitForTimeout(600);
    expect((await formValue(page, "phrasesRight")).value).toBe("2");
    expect((await formValue(page, "topLevel")).value).toBe("2");
    // The scale self-rating stays the learner's: never marked as measured
    const ease = await formValue(page, "recallEase");
    expect(ease).not.toBeNull();
    expect(ease.measured).toBeNull();
    await shot(page, "5-review");

    // The review, switched to English: every text whole in English, the key row included
    const facts = page.locator(".mode-melodyMemory [data-mm-facts]");
    await expect(facts).toContainText("Empezaste 2 semitonos más grave que la nota de partida");
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await expect(facts).toContainText("You started 2 semitones lower than the starting note. That's fine: the steps are what count.");
    const words = await page.locator(".mode-melodyMemory").innerText();
    expect(words).toContain("All 2 steps match");
    expect(words, "Spanish left in the panel after the switch").not.toMatch(/\b(Empezaste|semitonos|más grave|nota de partida|No importa|cuentan|pasos|coinciden|Seguir|frases?|nivel|Escucha|Juntos|Tú solo|Cómo fue)\b/);
  });

  test("a language switch during the take rebuilds the result's rows from its state: with the recorded words' mending turned off, they still turn", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "mmEcho");
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 2 && s.phase === "result"; }, 40000);
    // The mode has painted this result under its own key, in Spanish
    await page.waitForFunction(() => /^true\|2\|result\|/.test(window.VTApp.getState().modeInstance?.state?.factsKey || ""), null, { timeout: 2000 });
    // relabel() mends the words it recorded; a text it cannot mend is modelled by turning it off, so only the
    // mode's own rebuild can turn the rows now
    const at = await page.evaluate(() => {
      window.VTApp.getState().modeInstance.relabel = () => {};
      const s = window.__mmSnap();
      return { stage: s.stage, item: s.item, phase: s.phase };
    });
    // Control: the result's row is in Spanish before the switch
    expect((await lesson(page)).facts).toEqual([expect.stringMatching(/^Los 2 pasos coinciden\s*✓\s*coincide$/)]);
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await until(page, () => /^All 2 steps match/.test(window.__mmSnap().facts[0] || ""), 2000);
    const s = await lesson(page);
    expect({ stage: s.stage, item: s.item, phase: s.phase }, "the same result, rebuilt in English").toEqual(at);
    await stopAndRead(page);
  });

  test("a singer who gets it right with the guide but wrong alone is not counted", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "mmWrong");
    // Precondition: it really sings in the together step (the right phrase)
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 1; }, 15000);
    await page.waitForFunction(
      () => {
        const st = window.VTApp.getState().modeInstance.state;
        return st.stage === 1 && st.trace.pts.filter((p) => p.m != null && p.t > performance.now() - 1500).length > 20;
      },
      null,
      { timeout: 6000 }
    );
    // The first phrase that gets a result, wherever it gets it
    await until(page, () => { const s = window.__mmSnap(); return s.scored >= 1; }, 25000);
    const r = await lesson(page);
    expect(r.passed).toBe(0);
    expect(r.cue).toContain("no coincidió");
    expect(r.facts.some((f) => /✗\s*no coincide$/.test(f))).toBe(true);
    // The strip resizes as the facts appear: let the highway redraw before the shot
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 250)))));
    await shot(page, "6-wrong");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ phrasesRight: 0, topLevel: 1 });
    const right = await formValue(page, "phrasesRight");
    expect(Number(right.value || 0)).toBe(0);
  });

  test("a speaker reaching the microphone is reported, and the turn alone is still measured", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "mmBleed");
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 1; }, 15000);
    const l = await lesson(page);
    expect(l.bleed).toBe(true);
    await until(page, () => { const s = window.__mmSnap(); return s.scored >= 1; }, 20000);
    const r = await lesson(page);
    expect(r.passed).toBe(1);
    expect(r.bleed).toBe(true);
    await shot(page, "7-bleed");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ phrasesRight: 1, topLevel: 1 });
  });

  test("English on a 360 px phone: no overflow, 44 px targets, and a Stop with nothing measured writes nothing", async ({ page }) => {
    await open(page, { lang: "en", viewport: { width: 360, height: 740 } });
    await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-melodyMemory");
    await expect(panel.locator('[data-cls-stage="0"]')).toContainText("Listen");
    await expect(panel.locator("[data-mm-level]")).toContainText("level 1/6");
    await expect(panel.locator("[data-cls-cue]")).toContainText("plays 3 times");
    const text = await panel.innerText();
    expect(text).not.toMatch(/\b(Escucha|Juntos|Tú solo|Nivel|frase|Siguiente|Cuenta solo|esfuerzo)\b/);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, "phone-en");
    for (let k = 0; k < 3; k++) await nextStep(panel);
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 3; }, 3000);
    const fit = await page.evaluate(() => {
      const p = document.querySelector(".mode-melodyMemory");
      const tall = [...p.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().height));
      return { scrollW: document.documentElement.scrollWidth, w: innerWidth, panelRight: p.getBoundingClientRect().right, tall };
    });
    expect(fit.scrollW).toBeLessThanOrEqual(fit.w);
    expect(fit.panelRight).toBeLessThanOrEqual(fit.w);
    expect(fit.tall.length).toBeGreaterThan(5);
    fit.tall.forEach((h) => expect(h).toBeGreaterThanOrEqual(44));
    await page.locator('.mode-melodyMemory [data-cls-effort="2"]').click();
    await page.waitForTimeout(400);
    await shot(page, "phone-en-rate");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ effort: 2 });
    expect(res.summary).toContain("No phrases measured");

    // Start again: a new take from step 1, its own phrase and an unanswered rating
    await page.locator("#btn-practice-start").click();
    await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0 && s.item === 1 && s.scored === 0 && !s.rateShown; }, 10000);
    const effort = await page.evaluate(() => window.VTApp.getState().modeInstance.state.selfRate?.effort);
    expect(effort, "the new take carried the last take's effort").toBeNull();
    // Its demo sounds again (the app's Start plays nothing for this lesson: the lesson does)
    await page.waitForFunction(() => window.__mmSnap().stage === 0 && window.VTPiano.isSounding(0), null, { timeout: 5000 });
    const res2 = await stopAndRead(page);
    expect(res2.patches, "a second take with nothing answered writes nothing").toEqual({});
  });

  test("Spanish on a landscape phone resumes one level below the last take, with no English in the panel", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 740, height: 360 }, history: { topLevel: 4 } });
    await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-melodyMemory");
    await expect(panel.locator("[data-mm-level]")).toContainText("nivel 3/6");
    expect((await lesson(page)).level).toBe(3);
    const text = await panel.innerText();
    expect(text).not.toMatch(/\b(Listen|Together|On your own|How was it|Level|phrase|Next step|Keep going|Only step|counts|approx|guide|headphones)\b/i);
    const fit = await page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, w: innerWidth }));
    expect(fit.scrollW).toBeLessThanOrEqual(fit.w);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, "landscape-es");
    // Switched to English during the take: the cue and the panel's fixed texts follow at once, not only at Stop
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await expect(panel.locator("[data-cls-cue]")).toContainText("The phrase plays 3 times", { timeout: 3000 });
    await expect(panel.locator(".mode-title")).toContainText("Melody memory", { timeout: 3000 });
    await expect(panel.locator("[data-cls-next]")).toHaveText("Next step →");
    const live = await panel.innerText();
    expect(live, "Spanish left in the running panel after the switch").not.toMatch(/\b(Memoria|nivel|Escucha|Juntos|Tú solo|Cómo fue|Siguiente|otra vez|frase)\b/);
    await shot(page, "landscape-en-switched");
    // Step 4 on its side: "Keep going" is on screen, 44 px tall, and a tap at its centre reaches it
    for (let k = 0; k < 3; k++) await nextStep(panel);
    await until(page, () => window.__mmSnap().stage === 3, 3000);
    const more = panel.locator("[data-mm-more] button");
    await expect(more).toHaveText("Keep going: another phrase →");
    await more.scrollIntoViewIfNeeded();
    const hit = await more.evaluate((b) => {
      const r = b.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { h: r.height, inView: r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, self: !!top && (top === b || b.contains(top)) };
    });
    expect(hit).toEqual({ h: expect.any(Number), inView: true, self: true });
    expect(hit.h).toBeGreaterThanOrEqual(tapFloorLimit(44));
    await shot(page, "landscape-en-rate");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    await expect(panel.locator("[data-mm-level]")).toHaveText(" · level 3/6");
    const after = await panel.innerText();
    expect(after, "Spanish left in the panel after a switch during the take").not.toMatch(/\b(Memoria|nivel|Escucha|Juntos|Tú solo|Cómo fue|frases?|Sin frases|cuenta|paso|esfuerzo|Siguiente)\b/);
  });

  test("a singer who comes in with the starting note is not judged: the same phrase comes back, the level stays, nothing is counted", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 } });
    await playVoice(page, "mmEarly");
    await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0 && s.item === 1; }, 8000);
    await nextStep(page.locator(".mode-melodyMemory"));
    // Precondition: it really sings under the starting note (step 3's cue phase)
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 2 && s.phase === "cue"; }, 12000);
    await page.waitForFunction(() => { const st = window.VTApp.getState().modeInstance.state; return st.s3 && st.s3.early >= 0.25; }, null, { timeout: 4000 });
    await until(page, () => window.__mmSnap().phase === "result", 15000);
    const r = await lesson(page);
    expect(r.scored, "a turn whose start was lost under the reference was judged").toBe(0);
    expect(r.passed).toBe(0);
    expect(r.level).toBe(1);
    expect(r.cue).toContain("Empezaste antes de que acabara la nota de partida: no cuenta");
    expect(r.facts).toEqual([]);
    // The highway says it too, and marks no step as matched or missed
    const viz = await page.evaluate(() => {
      const v = window.VTApp.getState().modeInstance.state.viz;
      return { head: v.head, steps: v.steps.map((s) => s.label), marks: v.marks.length };
    });
    expect(viz.head).toBe("Sin puntuar: la frase vuelve");
    expect(viz.steps.every((l) => l === "?")).toBe(true);
    expect(viz.marks).toBe(0);
    await shot(page, "8-early");
    // The same phrase comes back from its first step
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 0 && s.item === 1 && s.phase === null; }, 8000);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
  });

  // CI (browser shard 2, PR #67): on a busy runner the early turn above went unseen. The lesson timed
  // singing under the starting note with the engine's dtMs, capped at 50 ms a frame: at 5 frames a
  // second a quarter of the time the note sounds. It now counts the frames' wall time (frameSec).
  test("at 5 frames a second (a busy phone), a phrase rushed under the starting note is still seen as early, and the turn is not judged", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, fps: 5 });
    const seen = await frameRateSeen(page);
    expect(seen.medianWallMs, `precondition: the lesson gets about 5 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(150);
    await playVoice(page, "mmRush");
    await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0 && s.item === 1; }, 8000);
    await nextStep(page.locator(".mode-melodyMemory"));
    await until(page, () => window.__mmSnap().phase === "result", 25000);
    const early = await page.evaluate(() => window.VTApp.getState().modeInstance.state.s3.early);
    const r = await lesson(page);
    // It is off the starting note for 0.6 s of the note's 1.1 s (its second note, held: half of the
    // level-1 phrases come back to their first note, and sung as written only 0.3 s was off). Wrong (before):
    // 3 frames of 50 ms, 0.15 s, under the 0.25 s that makes a lost take "early": it was "not heard enough".
    expect(early, "seconds counted off the starting note while it sounds").toBeGreaterThanOrEqual(0.35);
    expect([r.scored, r.passed, r.level]).toEqual([0, 0, 1]);
    expect(r.cue).toContain("Empezaste antes de que acabara la nota de partida: no cuenta");
    await stopAndRead(page);
  });

  // Review RV58: at 5-8 frames a second the capture counted each frame as 0.1 s at most, so a level-3 phrase
  // sung whole (5-6 notes) read as "not heard"; at 6 a second, before the kit's smoothing kept to its own
  // time, as a miss that dropped the level. Each voice at 5 frames a second and at the native rate (control):
  // the right one passes and stays on level 3 (two in a row move up), the wrong one misses and drops to 2.
  for (const [voice, fps] of [["mmEcho", 5], ["mmEcho", null], ["mmWrong", 5], ["mmWrong", null]]) {
    const right = voice === "mmEcho";
    const rate = fps ? "at 5 frames a second (a busy phone)" : "at the native frame rate (control)";
    test(`${rate}, a level-3 phrase sung ${right ? "back right passes and the level does not drop" : "back wrong alone misses and the level drops, as at any rate"}`, async ({ page }) => {
      await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, history: { topLevel: 4 }, fps });
      const seen = await frameRateSeen(page);
      if (fps) expect(seen.medianWallMs, `precondition: about 5 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(150);
      else expect(seen.medianWallMs, `precondition: the native rate (${JSON.stringify(seen)})`).toBeLessThan(50);
      await playVoice(page, voice);
      await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0 && s.item === 1 && s.level === 3; }, 8000);
      await nextStep(page.locator(".mode-melodyMemory"));
      await until(page, () => window.__mmSnap().phase === "result", 40000);
      const take = await page.evaluate(() => {
        const st = window.VTApp.getState().modeInstance.state;
        const cap = st.s3.cap;
        const gaps = cap.samples.slice(1).map((x, i) => x.t - cap.samples[i].t).sort((a, b) => a - b);
        return { outcome: st.last.r.outcome, slow: !!st.last.r.slow, target: st.target, notes: (st.last.r.notes || []).map((n) => +n.midi.toFixed(1)), sound: +cap.sound.toFixed(2), need: cap.need, gapMs: Math.round(1000 * gaps[gaps.length >> 1]) };
      });
      const r = await lesson(page);
      // The capture counted the wall time sung: the voice sings each note 0.5 s (qa/voices NOTE_MS), so n notes are
      // n · 0.5 s, within two frames. Wrong (before): 0.1 s a frame at 5 frames a second counted half of it, which
      // read "not heard" or a pass depending on the phrase's length and the frames' phase
      const sungSec = take.target.length * 0.5;
      expect(Math.abs(take.sound - sungSec), `${sungSec} s sung (${JSON.stringify(take)})`).toBeLessThanOrEqual(0.45);
      expect(take.sound, `sung seconds counted (${JSON.stringify(take)})`).toBeGreaterThanOrEqual(take.need);
      if (fps) expect(take.gapMs, "the turn's own frames came about 0.2 s apart").toBeGreaterThanOrEqual(150);
      expect(take.outcome, JSON.stringify(take)).toBe(right ? "pass" : "miss");
      expect([r.scored, r.passed, r.level]).toEqual(right ? [1, 1, 3] : [1, 0, 2]);
      expect(r.cue).toContain(right ? "Una más bien y subes de nivel" : "Volvemos al nivel 2");
      await stopAndRead(page);
    });
  }

  // Review RV58 (second pass): a learner who sings the phrase right but faster than the demo, 0.7 of its 0.45 s a
  // note (0.315 s), gets one frame on some notes at 5 frames a second; the segmenter cannot start a note on one
  // frame, the take reads a note short, and it was a miss that dropped the level (the hole rule then needed three
  // frames over a whole 0.45 s note). The frame left on that note is off the notes the take kept: the take is not
  // judged, never a miss. A page that stalls in the phrase leaves it counted too little: not judged either, and the
  // cue says the device was slow (CI run 50713320991 said "not heard" to a learner who sang it whole; the Node test
  // "a stall hid part of the singing" pins it). The control: the same singer at the native rate passes.
  for (const fps of [5, null]) {
    const rate = fps ? "at 5 frames a second (a busy phone)" : "at the native frame rate (control)";
    test(`${rate}, a level-3 phrase sung back right but faster than the demo is ${fps ? "never a miss: the level does not drop" : "a pass"}`, async ({ page }) => {
      await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, history: { topLevel: 4 }, fps });
      const seen = await frameRateSeen(page);
      if (fps) expect(seen.medianWallMs, `precondition: about 5 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(150);
      else expect(seen.medianWallMs, `precondition: the native rate (${JSON.stringify(seen)})`).toBeLessThan(50);
      await playVoice(page, "mmQuick");
      await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0 && s.item === 1 && s.level === 3; }, 8000);
      await nextStep(page.locator(".mode-melodyMemory"));
      await until(page, () => window.__mmSnap().phase === "result", 40000);
      const take = await page.evaluate(() => {
        const st = window.VTApp.getState().modeInstance.state;
        const cap = st.s3.cap;
        const voiced = cap.samples.filter((x) => x.midi != null);
        const M = window.VTClassLogic.melodyMemory;
        const raw = M.judge(st.target, cap.samples);
        // The frames themselves, for a red on CI: [s after the turn opened, MIDI or null]
        const frames = cap.samples.map((x) => [+(x.t - cap.t0).toFixed(2), x.midi == null ? null : +x.midi.toFixed(1)]);
        const heard = { sound: +cap.sound.toFixed(2), need: cap.need, unseen: +M.unseenSec(cap).toFixed(2), frames };
        return { outcome: st.last.r.outcome, slow: !!st.last.r.slow, n: st.target.length, kept: raw.sung.length, voiced: voiced.length, span: +(voiced[voiced.length - 1].t - voiced[0].t).toFixed(2), heard };
      });
      const r = await lesson(page);
      // Precondition: the learner sang the phrase faster than the demo's 0.45 s a note (one voiced stretch of n notes)
      expect(take.span, JSON.stringify(take)).toBeLessThan(0.4 * take.n);
      if (fps) {
        // Wrong (before): a miss, back to level 2
        expect(take.outcome === "pass" || (take.outcome === "unheard" && take.slow), JSON.stringify(take)).toBe(true);
        expect(r.level, JSON.stringify(take)).toBe(3);
        expect(r.cue).toContain(take.outcome === "pass" ? "Una más bien y subes de nivel" : "El dispositivo iba demasiado lento para seguir las notas: no cuenta");
      } else {
        expect([take.outcome, take.kept], JSON.stringify(take)).toEqual(["pass", take.n]);
        expect([r.scored, r.passed, r.level]).toEqual([1, 1, 3]);
      }
      await stopAndRead(page);
    });
  }

  // Review of the slow-phone fix: frames 100 and 150 ms apart in turn. The kit smooths over 0.12 s each side,
  // which then holds two frames, and the median of two is their mean: a note invented between two real ones. A
  // phrase sung right read as a miss and dropped the level in 3 of 8 runs, with a note invented in 6 of 8. Under
  // about 13 frames a second the lesson now segments frame by frame (sparseNotes). Three phrases, so that a note
  // invented in any one of them shows (each run invents one in about three of four phrases)
  test("at about 8 frames a second, 100 and 150 ms apart in turn, three phrases sung right: none is a miss and none reads a note between two", async ({ page }) => {
    test.setTimeout(200_000);
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, history: { topLevel: 4 }, delays: [100, 150] });
    const seen = await frameRateSeen(page, 2);
    expect(seen.medianWallMs, `precondition: about 8 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(95);
    expect(seen.medianWallMs, `precondition: about 8 frames a second (${JSON.stringify(seen)})`).toBeLessThanOrEqual(160);
    await playVoice(page, "mmEcho");
    const takes = [];
    for (let item = 1; item <= 3; item++) {
      await page.waitForFunction((k) => { const s = window.__mmSnap(); return s.live && s.stage === 0 && s.item === k; }, item, { timeout: 15000 });
      await nextStep(page.locator(".mode-melodyMemory"));
      await page.waitForFunction((k) => { const s = window.__mmSnap(); return s.item === k && s.stage === 2 && s.phase === "result"; }, item, { timeout: 45000 });
      takes.push(
        await page.evaluate(() => {
          const st = window.VTApp.getState().modeInstance.state;
          const s = st.s3.cap.samples;
          const gaps = s.slice(1).map((x, i) => x.t - s[i].t).sort((a, b) => a - b);
          return {
            outcome: st.last.r.outcome,
            slow: !!st.last.r.slow,
            target: st.target,
            notes: (st.last.r.notes || []).map((n) => `${n.midi.toFixed(1)}/${n.n}`),
            shortGap: gaps[Math.floor(gaps.length * 0.1)],
            longGap: gaps[Math.floor(gaps.length * 0.9)]
          };
        })
      );
    }
    const r = await lesson(page);
    for (const t of takes) {
      // Precondition: the turn's own frames came unevenly, both gaps (a timer fires a few ms late)
      expect(t.shortGap, JSON.stringify(t)).toBeLessThan(0.125);
      expect(t.longGap, JSON.stringify(t)).toBeGreaterThan(0.14);
      // Not judged (the frames may have lost a note) is allowed; a miss is not. Wrong (before): a miss, a level down
      expect(t.outcome === "pass" || (t.outcome === "unheard" && t.slow), JSON.stringify(t)).toBe(true);
      // Wrong (before): a pass with a note invented between two, the kit's mean of two frames
      expect(t.notes.length, JSON.stringify(t)).toBeLessThanOrEqual(t.target.length);
    }
    expect(takes.filter((t) => t.outcome === "pass").length, JSON.stringify(takes)).toBeGreaterThanOrEqual(2);
    expect(r.level, JSON.stringify(takes)).toBeGreaterThanOrEqual(3);
    await stopAndRead(page);
  });

  /**
   * One or two frames under the starting note read a fifth above it, as a detector glitch or a piano partial
   * would (the frames counted from the first one in "cue"); every cue shown before the turn is recorded.
   */
  async function glitchUnderCue(page, which) {
    await page.evaluate((list) => {
      const m = window.VTApp.getState().modeInstance;
      const orig = m.onFrame;
      window.__mmCues = [];
      let n = 0;
      m.onFrame = function (frame, ...rest) {
        const st = this.state;
        if (st.s3 && st.s3.phase === "cue" && frame) {
          n += 1;
          if (list.includes(n)) {
            frame.rawFreq = 440 * Math.pow(2, (st.target[0] + 7 - 69) / 12);
            frame.sounding = true;
          }
        }
        const out = orig.call(this, frame, ...rest);
        if (st.stage === 2 && st.s3 && st.s3.phase !== "result") window.__mmCues.push(document.querySelector(".mode-melodyMemory [data-cls-cue]")?.textContent || "");
        return out;
      };
    }, which);
  }

  // Review RV58: a frame stands for up to 0.25 s, all of EARLY_SEC, so at 4 frames a second (or on the frame after
  // a 300 ms stall) ONE off-pitch frame under the starting note made a silent turn "early" ("you came in before the
  // starting note ended") and showed "wait for the starting note to end". Two frames still do (the control).
  for (const which of [[2], [1, 2]]) {
    const one = which.length === 1;
    test(`at 4 frames a second, ${one ? "one off-pitch frame under the starting note is no verdict: a silent turn is 'not heard', not 'early', and no warning shows" : "two off-pitch frames under the starting note make the silent turn 'early' and show the warning (control)"}`, async ({ page }) => {
      await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, fps: 4 });
      const seen = await frameRateSeen(page);
      expect(seen.medianWallMs, `precondition: about 4 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(240);
      await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0 && s.item === 1; }, 8000);
      await glitchUnderCue(page, which);
      await nextStep(page.locator(".mode-melodyMemory"));
      await until(page, () => window.__mmSnap().phase === "result", 30000);
      const s3 = await page.evaluate(() => {
        const st = window.VTApp.getState().modeInstance.state;
        return { early: st.s3.early, earlyN: st.s3.earlyN, outcome: st.last.r.outcome, cues: [...new Set(window.__mmCues)] };
      });
      const r = await lesson(page);
      // Precondition: the glitch reached the lesson as singing off the note, and nothing else did: each frame worth
      // a quarter second (S.frameSec caps it there), so as many quarter seconds as glitched frames
      expect(s3.early, JSON.stringify(s3)).toBeGreaterThanOrEqual(0.24 * which.length);
      expect(s3.early, JSON.stringify(s3)).toBeLessThanOrEqual(0.25 * which.length + 1e-9);
      const warned = s3.cues.some((c) => c.includes("Espera a que acabe la nota de partida"));
      expect([r.scored, r.level]).toEqual([0, 1]);
      if (one) {
        expect(s3.outcome).toBe("unheard");
        expect(warned, `cues before the turn: ${JSON.stringify(s3.cues)}`).toBe(false);
        expect(r.cue).toContain("No te oí lo bastante");
      } else {
        expect(s3.outcome).toBe("early");
        expect(warned, `cues before the turn: ${JSON.stringify(s3.cues)}`).toBe(true);
        expect(r.cue).toContain("Empezaste antes de que acabara la nota de partida");
      }
      await stopAndRead(page);
    });
  }

  // Under about 4.4 frames a second a level-3 note (0.45 s) gets fewer than the two frames the segmenter needs
  // to start it: a phrase sung right read as a miss and dropped the level. The take is now not judged, and the
  // cue says why; the level stays. (The native-rate control is the level-3 test above: the same singer passes.)
  test("at 3 frames a second a level-3 phrase sung right is not judged and the level stays: the cue says the device was too slow", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, history: { topLevel: 4 }, fps: 3 });
    const seen = await frameRateSeen(page);
    expect(seen.medianWallMs, `precondition: about 3 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(300);
    await playVoice(page, "mmEcho");
    await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0 && s.item === 1 && s.level === 3; }, 8000);
    await nextStep(page.locator(".mode-melodyMemory"));
    await until(page, () => window.__mmSnap().phase === "result", 40000);
    const take = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      return { outcome: st.last.r.outcome, slow: !!st.last.r.slow, sound: +st.s3.cap.sound.toFixed(2), need: st.s3.cap.need };
    });
    // Precondition: the learner was heard (enough sound to judge): what is missing is the frames, not the voice
    expect(take.sound, JSON.stringify(take)).toBeGreaterThanOrEqual(take.need);
    expect([take.outcome, take.slow]).toEqual(["unheard", true]);
    const r = await lesson(page);
    expect([r.scored, r.passed, r.level]).toEqual([0, 0, 3]);
    expect(r.cue).toContain("El dispositivo iba demasiado lento para seguir las notas: no cuenta");
    await stopAndRead(page);
  });

  // Step 1 counts the seconds the learner sang while nothing played (for "Just listen for now"). The piano's guard
  // (VTClassKit.refSounding) covers the whole demo, scheduled up front, so in a take that plays to its end one frame
  // counts: the one on which the demo reads done. Timed with the engine's 50 ms-capped dtMs, at 5 frames a second
  // that frame was a quarter of its wall time. Controls: the same learner at the native rate (one 1/60 s frame), and
  // a learner silent in step 1 at 5 frames a second (nothing counted).
  for (const [voice, fps] of [["mmHum", 5], ["mmHum", null], ["mmEcho", 5]]) {
    const hums = voice === "mmHum";
    const rate = fps ? "at 5 frames a second" : "at the native frame rate (control)";
    test(`${rate}, step 1 counts ${hums ? "the singing outside the demo at the frame's wall time" : "nothing for a learner who listens in silence (control)"}`, async ({ page }) => {
      await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, fps });
      await until(page, () => { const s = window.__mmSnap(); return s.live && s.stage === 0 && s.item === 1; }, 8000);
      await page.evaluate(() => {
        const m = window.VTApp.getState().modeInstance;
        const orig = m.onFrame;
        window.__mmListen = { voiced: 0, sung: 0, told: false };
        m.onFrame = function (frame, ...rest) {
          const st = this.state;
          const was = st.stage;
          const out = orig.call(this, frame, ...rest);
          if (was === 0) {
            if (frame && frame.sounding && frame.rawFreq) window.__mmListen.voiced += 1;
            window.__mmListen.sung = Math.max(window.__mmListen.sung, st.sungInListen || 0);
            window.__mmListen.told = window.__mmListen.told || window.__mmSnap().cue.includes("Solo escucha por ahora");
          }
          return out;
        };
      });
      const seen = await frameRateSeen(page);
      if (fps) expect(seen.medianWallMs, `precondition: about 5 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(150);
      else expect(seen.medianWallMs, `precondition: the native rate (${JSON.stringify(seen)})`).toBeLessThan(50);
      await playVoice(page, voice);
      // Step 1 ends on its own once the phrase has played three times
      await until(page, () => window.__mmSnap().stage === 1, 30000);
      const heard = await page.evaluate(() => Object.assign({}, window.__mmListen, { sung: +window.__mmListen.sung.toFixed(3) }));
      if (hums) {
        // Precondition: the learner was heard through step 1, not only on the frame that counts
        expect(heard.voiced, JSON.stringify(heard)).toBeGreaterThanOrEqual(fps ? 10 : 100);
        // Wrong (the capped dtMs): 0.05 s at 5 frames a second
        if (fps) expect(heard.sung, JSON.stringify(heard)).toBeGreaterThanOrEqual(0.15);
        else expect([heard.sung > 0, heard.sung < 0.05], JSON.stringify(heard)).toEqual([true, true]);
      } else {
        expect(heard.voiced, JSON.stringify(heard)).toBe(0);
        expect([heard.sung, heard.told], JSON.stringify(heard)).toEqual([0, false]);
      }
      await stopAndRead(page);
    });
  }

  test("a demo cut short waits for a replay instead of moving on, and an octave change moves the phrase and plays the step again", async ({ page }) => {
    await open(page, { lang: "es" });
    await page.waitForFunction(() => window.__mmSnap().stage === 0 && window.VTApp.getState().modeInstance.state.stepPlan && window.VTPiano.isSounding(0), null, { timeout: 8000 });
    const plan = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      window.VTPiano.stopAll();
      return { endsAt: st.stepPlan.endsAt, t0: st.stepPlan.t0, first: st.target[0], tonic: st.tonic };
    });
    // Past the demo's planned end: still step 1, and the cue says what to do
    await page.waitForFunction((end) => window.VTPiano.ctx.currentTime > end + 0.8, plan.endsAt, { timeout: 12000 });
    const cut = await lesson(page);
    expect(cut.stage, "a cut demo moved the lesson on as if heard").toBe(0);
    expect(cut.cue).toContain("La demo se cortó");
    // …and the highway no longer counts repetitions of a demo that is silent
    expect(await page.evaluate(() => window.VTApp.getState().modeInstance.state.viz.head)).toBe("Se cortó: toca «Escuchar otra vez»");
    await shot(page, "9-cut");
    // One octave up: the phrase moves 12 semitones and the step plays again, in the new octave
    await page.locator("#btn-oct-up").click();
    await page.waitForFunction((p) => {
      const st = window.VTApp.getState().modeInstance.state;
      return st.tonic === p.tonic + 12 && st.stepPlan && st.stepPlan.t0 > p.endsAt && window.VTPiano.isSounding(0);
    }, plan, { timeout: 8000 });
    const moved = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      return { first: st.target[0], stage: st.stage, cue: document.querySelector(".mode-melodyMemory [data-cls-cue]").textContent };
    });
    expect(moved.first).toBe(plan.first + 12);
    expect(moved.stage).toBe(0);
    expect(moved.cue).not.toContain("se cortó");
    // Heard whole this time: the lesson moves on by itself
    await until(page, () => window.__mmSnap().stage === 1, 15000);
    await stopAndRead(page);
  });
});
