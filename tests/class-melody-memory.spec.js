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
 *   panel fits a 360 px phone and a 740×360 landscape phone.
 * Screenshots of each step go to qa/screenshots/class-melody-memory-*.png.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { useVoice, playVoice, stopVoice } = require("./helpers/voice");
const { boot, openExercise, startPractice } = require("./helpers/e2e");

const EX = "s31-melody-memory";
const SHOTS = path.join(__dirname, "..", "qa", "screenshots");
/** What the learner sees: the viewport (a full-page capture draws the sticky header over the stage). */
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `class-melody-memory-${name}.png`) });

async function open(page, { lang = "es", viewport = null, history = null } = {}) {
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
    await open(page, { lang: "es" });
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
    await page.locator(".mode-melodyMemory [data-cls-next]").click();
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
    for (let k = 0; k < 3; k++) await page.locator(".mode-melodyMemory [data-cls-next]").click();
    await until(page, () => { const s = window.__mmSnap(); return s.stage === 3 && s.pill === 3; }, 3000);
    expect((await lesson(page)).rateShown).toBe(true);
    await expect(page.locator(".mode-melodyMemory [data-mm-more]")).toBeVisible();
    await page.locator('.mode-melodyMemory [data-cls-effort="3"]').click();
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
    for (let k = 0; k < 3; k++) await panel.locator("[data-cls-next]").click();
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
    await shot(page, "phone-en-rate");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    expect(res.summary).toContain("No phrases measured");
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
    // Level 3 shows no guide lanes in step 3, and its cue explains the turn
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
  });
});
