/**
 * Holding your note over a chord (s32, js/modes/chord-hold.js) in the
 * browser, with the synthetic singers in qa/voices/class-chord-hold.js.
 *
 * What must hold, each with the wrong behaviour it would catch:
 * - the four steps advance on their own (listen → together → on your own),
 *   the demo really sounds in step 1, and "your note" turns root → third →
 *   fifth, after which "How was it?" comes on its own;
 * - a singer who holds the note through every entry is counted: 6 entries
 *   over the three rounds;
 * - a singer who sings it right with the guide but slides onto each voice as
 *   it enters on its own is NOT counted as held, and is told a voice pulled
 *   it (the together step is never scored);
 * - with the speaker in the microphone, the same slides count neither way:
 *   "use headphones", never "held", never "pulled";
 * - Stop writes only the count step 3 measured plus the effort the learner
 *   gave; the scale self-rating (ownLane) stays theirs; with nothing
 *   measured it writes nothing;
 * - Spanish and English each render with no words of the other, and the
 *   panel fits a 360 px phone and a 740×360 landscape phone.
 * Screenshots of each step go to qa/screenshots/class-chord-hold-*.png.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { useVoice, playVoice, stopVoice } = require("./helpers/voice");
const { boot, openExercise, startPractice } = require("./helpers/e2e");

const EX = "s32-chord-hold";
const SHOTS = path.join(__dirname, "..", "qa", "screenshots");
/** What the learner sees: the viewport (a full-page capture draws the sticky header over the stage). */
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `class-chord-hold-${name}.png`) });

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
 * a predicate built in the page from a string (new Function) is refused.
 */
function snapshotScript() {
  const panelText = (panel, sel) => (panel && panel.querySelector(sel)?.textContent) || "";
  /** Each row of the facts list: its words, and its mark (✓ / ✗ / — with the screen-reader word and the cents). */
  const rows = (panel) =>
    [...(panel ? panel.querySelectorAll("[data-ch-facts] li") : [])].map((li) => ({
      text: li.querySelector("span").textContent,
      mark: li.querySelector("strong").textContent
    }));
  const counts = (t) => ({ rounds: t.rounds || 0, held: t.held || 0, measured: t.measured || 0, pulled: t.pulled || 0, bleed: t.bleed || 0 });
  const shown = (panel, sel) => !!panel && !panel.querySelector(sel).hidden;
  window.__chSnap = () => {
    const st = window.VTApp?.getState?.()?.modeInstance?.state || {};
    const panel = document.querySelector(".mode-chordHold");
    const pill = panel && panel.querySelector('[data-cls-stage][aria-current="step"]');
    return Object.assign(counts(st.tally || {}), {
      stage: st.stage,
      live: !!st.live,
      round: st.round,
      mine: st.ch && st.ch.mine,
      phase: (st.s3 && st.s3.phase) || null,
      pill: pill ? Number(pill.dataset.clsStage) : null,
      cue: panelText(panel, "[data-cls-cue]"),
      note: panelText(panel, "[data-ch-note]"),
      facts: rows(panel),
      bleedNote: shown(panel, "[data-ch-bleed]"),
      rateShown: shown(panel, "[data-cls-rate]")
    });
  };
}

const lesson = (page) => page.evaluate(() => window.__chSnap());

/** Wait until `pred` (a self-contained page function over window.__chSnap()) holds. */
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
      window.__chStop = JSON.parse(JSON.stringify(r));
      return r;
    };
  });
  await stopVoice(page);
  await page.locator("#btn-practice-stop").click();
  await page.waitForFunction(() => !!window.__chStop, null, { timeout: 8000 });
  return page.evaluate(() => window.__chStop);
}

const formValue = (page, name) =>
  page.evaluate((n) => {
    const el = document.querySelector(`#metrics-form [name="${n}"]`);
    return el ? { value: el.value, measured: el.dataset.measured || null, type: el.type } : null;
  }, name);

/** The demo is really playing now, in the step the lesson is on (not a later step's sound). */
function demoSounding(page, stage) {
  return page.waitForFunction(
    (s) => window.__chSnap().stage === s && window.VTPiano?.isSounding?.(0) && window.VTPiano.soundingUntil > window.VTPiano.ctx.currentTime,
    stage,
    { timeout: 5000 }
  );
}

test.describe("chord hold lesson (s32)", () => {
  test.describe.configure({ timeout: 150_000 });

  test("a singer who holds the note: the steps advance, the demo sounds, three rounds count six entries, Stop writes only what was measured", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "chHold");

    // Round 1, step 1: starts on the first frame, the demo really sounds, your note is the root
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0 && s.pill === 0; });
    await demoSounding(page, 0);
    const l1 = await lesson(page);
    expect(l1.mine).toBe(48);
    expect(l1.note).toBe(" · tu nota: Do3 (fundamental)");
    expect(l1.cue).toContain("la voz canta tu nota (Do3)");
    await page.waitForTimeout(3500);
    await shot(page, "1-listen");

    // Step 2 on its own once the demo ended; nothing is scored there
    await until(page, () => { const s = window.__chSnap(); return s.stage === 1 && s.pill === 1; }, 12000);
    await demoSounding(page, 1);
    await page.waitForTimeout(3000);
    expect((await lesson(page)).measured).toBe(0);
    await shot(page, "2-together");

    // Step 3: the voices enter while the singer holds Do3, then the result
    await until(page, () => { const s = window.__chSnap(); return s.stage === 2 && s.pill === 2 && s.phase === "entry"; }, 15000);
    await page.waitForTimeout(3500);
    await shot(page, "3-solo");
    await until(page, () => window.__chSnap().phase === "result", 12000);
    const r1 = await lesson(page);
    expect([r1.rounds, r1.held, r1.measured, r1.pulled]).toEqual([1, 2, 2, 0]);
    expect(r1.cue).toBe("✓ Aguantaste 2 de 2 entradas: te quedaste en tu nota.");
    expect(r1.facts).toEqual([
      { text: "Entra Mi3: te quedaste en tu nota", mark: expect.stringMatching(/^✓aguantada [−+±]\d+¢ aprox\.$/) },
      { text: "Entra Sol3: te quedaste en tu nota", mark: expect.stringMatching(/^✓aguantada [−+±]\d+¢ aprox\.$/) }
    ]);
    // The rows push the highway down; its canvas is redrawn on the next frames
    await page.waitForTimeout(400);
    await shot(page, "3b-result");

    // Rounds 2 and 3 on their own: the third, then the fifth (skip the demos with Next)
    for (const [round, mine, note] of [[1, 52, " · tu nota: Mi3 (tercera)"], [2, 55, " · tu nota: Sol3 (quinta)"]]) {
      await page.waitForFunction((r) => { const s = window.__chSnap(); return s.stage === 0 && s.round === r; }, round, { timeout: 8000 });
      const s0 = await lesson(page);
      expect([s0.stage, s0.round, s0.mine, s0.note]).toEqual([0, round, mine, note]);
      for (let k = 0; k < 2; k++) await page.locator(".mode-chordHold [data-cls-next]").click();
      await page.waitForFunction((r) => window.__chSnap().rounds === r, round + 1, { timeout: 16000 });
      expect((await lesson(page)).held).toBe(2 * (round + 1));
    }

    // After the fifth's round, "How was it?" on its own, with the three rounds listed
    await until(page, () => { const s = window.__chSnap(); return s.stage === 3 && s.pill === 3; }, 8000);
    const r3 = await lesson(page);
    expect(r3.rateShown).toBe(true);
    expect(r3.facts).toEqual([
      { text: "Tu nota Do3: 2 de 2 entradas", mark: "✓aguantada ✓aguantada" },
      { text: "Tu nota Mi3: 2 de 2 entradas", mark: "✓aguantada ✓aguantada" },
      { text: "Tu nota Sol3: 2 de 2 entradas", mark: "✓aguantada ✓aguantada" }
    ]);
    await expect(page.locator(".mode-chordHold [data-ch-more]")).toBeVisible();
    await page.locator('.mode-chordHold [data-cls-effort="3"]').click();
    await shot(page, "4-rate");

    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ heldEntries: 6, effort: 3 });
    expect(res.summary).toBe("Aguantaste tu nota en 6 de 6 entradas (aprox.).");
    await page.waitForTimeout(600);
    expect((await formValue(page, "heldEntries")).value).toBe("6");
    // The scale self-rating stays the learner's: never marked as measured
    const own = await formValue(page, "ownLane");
    expect(own).not.toBeNull();
    expect(own.measured).toBeNull();
    await shot(page, "5-review");
  });

  test("a singer who holds it with the guide but slides onto each entering voice alone is not counted as held", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "chPulled");
    // Precondition: it really sings its note in the together step
    await until(page, () => window.__chSnap().stage === 1, 15000);
    await page.waitForFunction(
      () => {
        const st = window.VTApp.getState().modeInstance.state;
        const recent = st.trace.pts.filter((p) => p.m != null && p.t > performance.now() - 1500);
        return st.stage === 1 && recent.length > 20 && recent.every((p) => Math.abs(p.m - st.ch.mine) < 0.5);
      },
      null,
      { timeout: 8000 }
    );
    // The first round that gets a result, wherever it gets it
    await until(page, () => window.__chSnap().rounds >= 1, 30000);
    const r = await lesson(page);
    expect([r.held, r.measured, r.pulled]).toEqual([0, 2, 2]);
    expect(r.cue).toContain("Una voz te llevó: canta un poco más suave");
    expect(r.facts).toEqual([
      { text: "Entra Mi3: te fuiste hacia Mi3", mark: "✗no aguantada" },
      { text: "Entra Sol3: te fuiste hacia Sol3", mark: "✗no aguantada" }
    ]);
    await shot(page, "6-pulled");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ heldEntries: 0 });
    expect(res.summary).toBe("Aguantaste tu nota en 0 de 2 entradas (aprox.).");
    await page.waitForTimeout(600);
    expect(Number((await formValue(page, "heldEntries")).value || 0)).toBe(0);
    expect((await formValue(page, "ownLane")).measured).toBeNull();
  });

  test("a speaker reaching the microphone: the note shows, and the slides count neither way (never held, never pulled)", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "chBleed");
    await until(page, () => window.__chSnap().stage === 1, 15000);
    expect((await lesson(page)).bleedNote).toBe(true);
    await until(page, () => window.__chSnap().rounds >= 1, 30000);
    const r = await lesson(page);
    expect([r.held, r.measured, r.pulled, r.bleed]).toEqual([0, 0, 0, 2]);
    expect(r.cue).toBe("No te distingo del altavoz en esta vuelta: usa auriculares.");
    expect(r.facts).toEqual([
      { text: "Entra Mi3: no te distingo del altavoz", mark: "—no cuenta" },
      { text: "Entra Sol3: no te distingo del altavoz", mark: "—no cuenta" }
    ]);
    expect(r.bleedNote).toBe(true);
    await shot(page, "7-bleed");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    expect(res.summary).toContain("Sin entradas medidas");
  });

  test("English on a 360 px phone: no overflow, 44 px targets, and a Stop with nothing measured writes nothing", async ({ page }) => {
    await open(page, { lang: "en", viewport: { width: 360, height: 740 } });
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-chordHold");
    await expect(panel.locator('[data-cls-stage="0"]')).toContainText("Listen");
    await expect(panel.locator("[data-ch-note]")).toHaveText(" · your note: C3 (root)");
    await expect(panel.locator("[data-cls-cue]")).toContainText("the voice sings your note (C3)");
    const text = await panel.innerText();
    expect(text).not.toMatch(/\b(Escucha|Juntos|Tú solo|tu nota|Entra|Vuelta|Siguiente|Otra vuelta|aprox|esfuerzo|auriculares|Do3)\b/);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, "phone-en");
    for (let k = 0; k < 3; k++) await panel.locator("[data-cls-next]").click();
    await until(page, () => window.__chSnap().stage === 3, 3000);
    const fit = await page.evaluate(() => {
      const p = document.querySelector(".mode-chordHold");
      const tall = [...p.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().height));
      return { scrollW: document.documentElement.scrollWidth, w: innerWidth, panelRight: p.getBoundingClientRect().right, tall };
    });
    expect(fit.scrollW).toBeLessThanOrEqual(fit.w);
    expect(fit.panelRight).toBeLessThanOrEqual(fit.w);
    expect(fit.tall.length).toBeGreaterThan(5);
    fit.tall.forEach((h) => expect(h).toBeGreaterThanOrEqual(44));
    await expect(panel.locator("[data-ch-more]")).toHaveText("Another round →");
    await shot(page, "phone-en-rate");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    expect(res.summary).toBe("No entries measured: only step 3 (on your own) counts.");
  });

  test("Spanish on a landscape phone: the panel fits with no English in it, through step 3", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 740, height: 360 } });
    await playVoice(page, "chHold");
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-chordHold");
    const english = /\b(Listen|Together|On your own|How was it|Round|your note|enters|held|Next step|Another round|approx|headphones|speaker|C3)\b/i;
    expect(await panel.innerText()).not.toMatch(english);
    for (let k = 0; k < 2; k++) await panel.locator("[data-cls-next]").click();
    await until(page, () => window.__chSnap().phase === "result", 16000);
    expect(await panel.innerText()).not.toMatch(english);
    const fit = await page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, w: innerWidth }));
    expect(fit.scrollW).toBeLessThanOrEqual(fit.w);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, "landscape-es");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ heldEntries: 2 });
  });
});
