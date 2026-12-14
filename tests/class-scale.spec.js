// @ts-check
/**
 * s29 M scales and s30 M → MA scales (js/modes/class-scale.js, mode classScale)
 * end to end, with a synthetic singer at the microphone (qa/voices/class-scale.js).
 *
 * What each test would catch (the wrong behaviour it models):
 *   - the Listen step moving on before its demo has played, or playing nothing
 *     (VTPiano reports the demo and the guide as sounding, on the audio clock)
 *   - step 2 being scored: nothing is measured until step 3 begins
 *   - an in-tune singer not counted, or a singer 60¢ flat counted
 *   - s30: a pitch jump at the M → A opening counted as smooth
 *   - the starting note in step 3 reaching the microphone through the speaker
 *     and landing note 1 for a learner who never sang
 *   - Stop writing anything but the measured count and the effort answer: the
 *     learner's own scale ratings (evenHum, easyOpen) must stay unmeasured
 *   - a replay in step 3 throwing away the notes the pass had landed
 *   - a demo the piano cut halfway moving the lesson on as if it had been heard
 *   - the picture's header naming the previous note for a moment after each landing
 *   - a language switch mid-take leaving Spanish (the kit's advice line) after Stop
 *   - s30: a hum that never opens written as a measured 0; s29: loudness earning notes
 *   - English in the Spanish lesson; a phone at 360 px or 740×360 scrolling sideways
 * Screenshots of each step and the result go to qa/screenshots/class-scale-*.png.
 */
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const { boot, openExercise, startPractice, stopPractice } = require("./helpers/e2e");
const { useVoice, playVoice } = require("./helpers/voice");
const { tapFloorLimit } = require("./helpers/tap-floor");

const SHOTS = path.join(__dirname, "..", "qa", "screenshots");

async function shot(page, name) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `class-scale-${name}.png`) });
}

/** The lesson as the test reads it. */
async function lesson(page) {
  return page.evaluate(() => {
    const m = window.VTApp.getState().modeInstance;
    const st = (m && m.state) || {};
    const P = window.VTPiano;
    const piano = () => ({
      sounding: !!(P && P.isSounding && P.isSounding(0)),
      soundingAhead: !!(P && P.ctx && P.soundingUntil > P.ctx.currentTime)
    });
    const bleed = () => !!(st.bleed && st.bleed.frames >= 20 && st.bleed.heard / st.bleed.frames >= 0.4);
    const text = (sel) => document.querySelector(sel)?.textContent || "";
    return Object.assign(piano(), {
      id: m && m.id,
      live: !!st.live,
      stage: st.stage,
      variant: st.variant,
      listening: !!st.soloListening,
      solo: st.solo ? { idx: st.solo.idx, landed: st.solo.landed.length, out: st.solo.gate.out } : null,
      passes: (st.passes || []).map((p) => ({ landed: p.landed, total: p.total, complete: p.complete, smoothOpens: p.smoothOpens, jumps: p.jumps, level: p.level })),
      planSec: st.plan ? st.plan.endsAt - st.plan.t0 : null,
      bleed: bleed(),
      cue: text("[data-cls-cue]"),
      note: text("[data-cs-note]:not([hidden])")
    });
  });
}

async function waitStage(page, n, timeout) {
  await page.waitForFunction((k) => window.VTApp.getState().modeInstance?.state?.stage === k && window.VTApp.getState().modeInstance.state.live, n, { timeout });
}

/** A metric field after Stop: its value and whether the mode marked it measured. */
async function metric(page, name) {
  return page.evaluate((n) => {
    const i = document.querySelector(`#metrics-form [name="${n}"]`);
    return i ? { value: i.value, measured: i.dataset.measured || null } : null;
  }, name);
}

async function open(page, id, opts = {}) {
  await useVoice(page);
  // Every take at the written octave (C3), with no automatic octave moves
  await page.addInitScript(() => {
    try {
      localStorage.setItem("vt_octave_shift", "0");
      localStorage.setItem("vt_range_auto", "0");
    } catch {
      /* the lesson still runs; the octave may differ */
    }
  });
  if (opts.viewport) await page.setViewportSize(opts.viewport);
  await boot(page, { lang: opts.lang || "es", mic: "real" });
  await openExercise(page, id);
}

async function start(page, voice) {
  await startPractice(page);
  await playVoice(page, voice);
  // The lesson goes live on the first microphone frame
  await page.waitForFunction(() => !!window.VTApp.getState().modeInstance?.state?.live, null, { timeout: 10000 });
}

/** Next step, by the lesson's own button. */
async function next(page) {
  await page.locator("[data-cls-next]").click();
}

/** Every visible word of the lesson panel. */
async function panelText(page) {
  return page.evaluate(() => {
    const p = document.querySelector(".mode-panel.mode-classScale");
    return p ? p.innerText : "";
  });
}

const ENGLISH = /\b(Listen|Together|On your own|How was it|notes? in tune|Another pass|approx\.|the guide|Don't sing|Next step|level)\b/;
const SPANISH = /\b(Escucha|Juntos|Tú solo|Cómo fue|afinadas|Otra pasada|aprox\.|la guía|Siguiente paso|volumen)\b/;

test.describe("class lesson · M scales (classScale)", () => {
  test("s29: four steps advance by themselves, the demo and the guide sound, an in-tune singer lands 9 notes, Stop writes scaleNotes and effort only", async ({ page }) => {
    test.setTimeout(90000);
    await open(page, "s29-m-scale");
    const evenBefore = await metric(page, "evenHum");
    expect(evenBefore, "the rating form has the learner's own evenHum scale").toBeTruthy();
    await start(page, "classScaleRight");

    // 1 · Listen: the demo is scheduled for 9 notes of 0.7 s and really sounds
    await page.waitForFunction(() => window.VTPiano?.isSounding?.(0), null, { timeout: 5000 });
    let s = await lesson(page);
    expect(s.id).toBe("classScale");
    expect(s.stage, "the Listen step moved on before its demo played").toBe(0);
    expect(s.planSec).toBeCloseTo(9 * 0.7, 1);
    expect(s.sounding && s.soundingAhead).toBe(true);
    expect(s.solo, "the mic is scored during the demo").toBeNull();
    expect(s.cue).toMatch(/Escucha la escala en M/);
    await shot(page, "1-listen");
    // Still listening halfway through the demo: the step does not move on early
    await page.waitForTimeout(2500);
    expect((await lesson(page)).stage, "the Listen step moved on before its demo ended").toBe(0);

    // 2 · Together: the guide sounds, nothing is scored
    await waitStage(page, 1, 12000);
    await page.waitForFunction(() => window.VTPiano?.isSounding?.(0), null, { timeout: 5000 });
    await page.waitForTimeout(2500);
    s = await lesson(page);
    // A 0.6 s lead-in, then 9 notes 0.7 s apart, the last one held 92 % of its slot
    expect(s.planSec).toBeCloseTo(0.6 + 8 * 0.7 + 0.92 * 0.7, 2);
    expect(s.solo, "step 2 is scored").toBeNull();
    expect(s.passes).toEqual([]);
    expect(s.cue).toMatch(/Tararea con el piano/);
    await shot(page, "2-together");

    // Every frame of step 3, the picture's header must name the chip that is current
    // (it lagged a paint behind, "3 · Mi3" over the "4 Fa3" chip, after each landing)
    await page.evaluate(() => {
      const m = window.VTApp.getState().modeInstance;
      const orig = m.onFrame;
      window.__csHead = { frames: 0, wrong: [] };
      m.onFrame = function (frame) {
        orig.call(this, frame);
        const st = this.state;
        if (st.stage !== 2 || !st.viz || !st.viz.steps[st.viz.i]) return;
        const want = `Tú solo · ${st.viz.steps[st.viz.i].label.replace(" ", " · ")}`;
        window.__csHead.frames += 1;
        if (st.viz.head !== want && window.__csHead.wrong.length < 5) window.__csHead.wrong.push(`${st.viz.head} ≠ ${want}`);
      };
    });

    // 3 · On your own: the starting note, then the singer alone
    await waitStage(page, 2, 12000);
    s = await lesson(page);
    expect(s.listening, "the gate is open while the starting note sounds").toBe(true);
    expect(s.planSec).toBeCloseTo(1.2, 1);
    await page.waitForFunction(() => {
      const st = window.VTApp.getState().modeInstance.state;
      return st.solo && st.solo.landed.length >= 4;
    }, null, { timeout: 12000 });
    await shot(page, "3-on-your-own");

    // 4 · How was it?: one full pass of 9 notes moved the lesson on
    await waitStage(page, 3, 15000);
    const head = await page.evaluate(() => window.__csHead);
    expect(head.frames, "precondition: step 3 frames were checked").toBeGreaterThan(200);
    expect(head.wrong, "the header named another note than the current chip").toEqual([]);
    s = await lesson(page);
    expect(s.passes).toHaveLength(1);
    expect(s.passes[0]).toMatchObject({ landed: 9, total: 9, complete: true });
    expect(s.passes[0].level.louder).toBe(false);
    await expect(page.locator("[data-cls-rate]")).toBeVisible();
    await expect(page.locator("[data-cs-facts]")).toBeVisible();
    await expect(page.locator('[data-cs-v="notes"]')).toHaveText("9/9");
    await expect(page.locator("[data-cs-again]")).toBeVisible();
    await expect(page.locator("[data-cs-again]")).toHaveText(/un tono más arriba \(Re3\)/);
    await page.locator('[data-cls-effort="3"]').click();
    await shot(page, "4-how-was-it");
    const words = await panelText(page);
    expect(words, "English in the Spanish lesson").not.toMatch(ENGLISH);

    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "scaleNotes"))?.value).toBe("9");
    expect((await metric(page, "effort"))?.value).toBe("3");
    const even = await metric(page, "evenHum");
    expect(even?.measured, "Stop wrote the learner's own 'even hum' rating").toBeNull();
    expect(even?.value).toBe(evenBefore?.value);
    const summary = await page.evaluate(() => window.VTApp.getState().rate?.summary || "");
    expect(summary).toMatch(/9 de 9 notas afinadas/);
    await shot(page, "5-result");
  });

  test("s29: a singer 60¢ flat sings the whole pass and lands nothing; Stop writes nothing measured", async ({ page }) => {
    test.setTimeout(60000);
    await open(page, "s29-m-scale");
    await start(page, "classScaleFlat");
    await next(page);
    await waitStage(page, 1, 3000);
    await next(page);
    await waitStage(page, 2, 3000);
    await page.waitForFunction(() => !window.VTApp.getState().modeInstance.state.soloListening, null, { timeout: 6000 });
    // The pass is 9 × 0.7 s; wait it out
    await page.waitForTimeout(7500);
    const s = await lesson(page);
    expect(s.stage).toBe(2);
    // Precondition: the microphone heard the singer (pitched frames) during these 7.5 s
    const voiced = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      const from = performance.now() - 7500;
      return st.trace.pts.filter((p) => p.m != null && p.t >= from).length;
    });
    expect(voiced, "the flat singer was not heard at all (precondition)").toBeGreaterThan(150);
    expect(s.solo.landed, "a note 60¢ flat landed").toBe(0);
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "evenHum")) != null).toBe(true);
    expect((await metric(page, "scaleNotes"))?.value).toBe("");
    expect((await metric(page, "effort"))?.value).toBe("");
    expect((await metric(page, "evenHum"))?.measured).toBeNull();
  });

  test("s30 (English): the demo opens each note to A, an in-tune singer opens 9 notes with no jump, Stop writes smoothOpens and effort only", async ({ page }) => {
    test.setTimeout(75000);
    await open(page, "s30-m-to-ma", { lang: "en" });
    await start(page, "classScaleRight");
    await page.waitForFunction(() => window.VTPiano?.isSounding?.(0), null, { timeout: 5000 });
    let s = await lesson(page);
    expect(s.variant).toBe("ma");
    expect(s.planSec).toBeCloseTo(9 * 1.1, 1);
    expect(s.cue).toMatch(/starts on mmm and opens to MA/);
    await shot(page, "ma-1-listen");
    await next(page);
    await waitStage(page, 1, 3000);
    await next(page);
    await waitStage(page, 2, 3000);
    await waitStage(page, 3, 20000);
    s = await lesson(page);
    expect(s.passes[0]).toMatchObject({ landed: 9, complete: true, smoothOpens: 9, jumps: 0 });
    await expect(page.locator('[data-cs-v="third"]')).toHaveText("9/9");
    await page.locator('[data-cls-effort="2"]').click();
    await shot(page, "ma-4-how-was-it");
    const words = await panelText(page);
    expect(words, "Spanish in the English lesson").not.toMatch(SPANISH);
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "smoothOpens"))?.value).toBe("9");
    expect((await metric(page, "effort"))?.value).toBe("2");
    expect((await metric(page, "easyOpen"))?.measured, "Stop wrote the learner's own 'opened without forcing' rating").toBeNull();
    expect((await metric(page, "scaleNotes")), "s30 has no scaleNotes field to write").toBeNull();
    await shot(page, "ma-5-result");
  });

  test("s30: a singer whose pitch jumps 80¢ at every opening lands the notes but opens none smoothly", async ({ page }) => {
    test.setTimeout(60000);
    await open(page, "s30-m-to-ma");
    await start(page, "classScaleJolt");
    await next(page);
    await waitStage(page, 1, 3000);
    await next(page);
    await waitStage(page, 2, 3000);
    await waitStage(page, 3, 20000);
    const s = await lesson(page);
    expect(s.passes[0].landed, "the M of each note is in tune (precondition)").toBe(9);
    expect(s.passes[0].smoothOpens, "an 80¢ jump at the opening counted as smooth").toBe(0);
    expect(s.passes[0].jumps).toBeGreaterThanOrEqual(7);
    await expect(page.locator("[data-cs-note]")).toContainText(/saltó al abrir/);
    await shot(page, "ma-jolt");
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "smoothOpens"))?.value).toBe("0");
    expect((await metric(page, "easyOpen"))?.measured).toBeNull();
  });

  test("bleed: with the speaker in the microphone, step 2 says so and the starting note lands nothing for a silent learner", async ({ page }) => {
    test.setTimeout(60000);
    await open(page, "s29-m-scale");
    await start(page, "classScaleBleed");
    // 1 · Listen: the demo reaches the microphone
    await page.waitForFunction(() => {
      const b = window.VTApp.getState().modeInstance.state.bleed;
      return b && b.frames >= 30 && b.heard / b.frames >= 0.4;
    }, null, { timeout: 9000 });
    await next(page);
    await waitStage(page, 1, 3000);
    await page.waitForTimeout(600);
    let s = await lesson(page);
    expect(s.bleed).toBe(true);
    expect(s.note).toMatch(/auriculares/);
    await shot(page, "bleed-together");
    await next(page);
    await waitStage(page, 2, 3000);
    // The starting note rings (1.2 s) and is heard by the mic; then 2.5 s of silence
    await page.waitForFunction(() => !window.VTApp.getState().modeInstance.state.soloListening, null, { timeout: 6000 });
    await page.waitForTimeout(2500);
    s = await lesson(page);
    expect(s.solo.landed, "the piano's starting note landed a note for a learner who never sang").toBe(0);
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "evenHum")) != null).toBe(true);
    expect((await metric(page, "scaleNotes"))?.value).toBe("");
  });

  test("replay in step 3: the starting note sounds again and the notes the pass had landed are kept, not thrown away", async ({ page }) => {
    test.setTimeout(60000);
    await open(page, "s29-m-scale");
    await start(page, "classScaleRight");
    await next(page);
    await waitStage(page, 1, 3000);
    await next(page);
    await waitStage(page, 2, 3000);
    await page.waitForFunction(() => window.VTApp.getState().modeInstance.state.solo?.landed.length >= 4, null, { timeout: 12000 });
    await page.locator("[data-cls-replay]").click();
    const s = await lesson(page);
    expect(s.stage).toBe(2);
    expect(s.solo?.landed, "the replay starts a new pass").toBe(0);
    expect(s.passes, "the pass cut by the replay was thrown away").toHaveLength(1);
    const kept = s.passes[0].landed;
    expect(kept).toBeGreaterThanOrEqual(4);
    expect(s.passes[0].complete).toBe(false);
    // The starting note sounds again and the new pass is listening to it, not to the speaker
    await page.waitForFunction(() => window.VTPiano?.isSounding?.(0), null, { timeout: 5000 });
    expect((await lesson(page)).listening).toBe(true);
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "scaleNotes"))?.value).toBe(String(kept));
    expect((await metric(page, "evenHum"))?.measured).toBeNull();
  });

  test("cut demo: a demo the piano silenced halfway keeps the Listen step, says so, and plays again on replay", async ({ page }) => {
    test.setTimeout(60000);
    await open(page, "s29-m-scale");
    await start(page, "classScaleRight");
    await page.waitForFunction(() => window.VTPiano?.isSounding?.(0), null, { timeout: 5000 });
    await page.waitForTimeout(800);
    // Something else (the app's own reference button, a hot-applied option) silences the piano
    const endsIn = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      window.VTPiano.stopAll();
      return st.plan.endsAt - window.VTPiano.ctx.currentTime;
    });
    expect(endsIn, "precondition: the demo was cut well before its end").toBeGreaterThan(3);
    // Past the demo's planned end (+0.3 s tail): a lesson reading the clock alone would move on now
    await page.waitForTimeout((endsIn + 1.2) * 1000);
    let s = await lesson(page);
    expect(s.stage, "a cut demo moved the lesson on as if it had been heard").toBe(0);
    expect(s.cue).toMatch(/se cortó/);
    await shot(page, "cut-demo");
    await page.locator("[data-cls-replay]").click();
    await page.waitForFunction(() => window.VTPiano?.isSounding?.(0), null, { timeout: 5000 });
    // The cue repaints a few times a second
    await expect(page.locator("[data-cls-cue]")).toHaveText(/Escucha la escala en M/);
    expect((await lesson(page)).stage).toBe(0);
    // The replayed demo, heard to its end, moves the lesson on
    await waitStage(page, 1, 12000);
    await stopPractice(page);
  });

  test("language switched mid-take (es → en): after Stop the whole panel, the kit's advice line included, reads in English", async ({ page }) => {
    test.setTimeout(45000);
    await open(page, "s29-m-scale");
    await start(page, "classScaleRight");
    await next(page);
    await waitStage(page, 1, 3000);
    await next(page);
    await waitStage(page, 2, 3000);
    await next(page);
    await waitStage(page, 3, 3000);
    await page.locator('[data-cls-effort="3"]').click();
    await expect(page.locator("[data-cls-advice]")).toHaveText(/Así de cómodo es la meta/);
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await page.waitForTimeout(300);
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "evenHum")) != null).toBe(true);
    const words = await panelText(page);
    expect(words).toMatch(/This level of comfort is the goal/);
    expect(words).toMatch(/How was it\?/);
    expect(words, "Spanish left in the panel after the switch").not.toMatch(/\b(Escucha|Juntos|Tú solo|Cómo fue|afinadas|Otra pasada|aprox\.|la guía|meta|cómodo|esfuerzo|moderado|Molestia|ronca|pasada)\b/);
    await shot(page, "relabel-en");
  });

  test("s30: a hum that never opens to MA lands the notes, says no opening was heard, and Stop writes no smoothOpens (no measured 0)", async ({ page }) => {
    test.setTimeout(60000);
    await open(page, "s30-m-to-ma");
    await start(page, "classScaleHum");
    await next(page);
    await waitStage(page, 1, 3000);
    await next(page);
    await waitStage(page, 2, 3000);
    await waitStage(page, 3, 20000);
    const s = await lesson(page);
    expect(s.passes[0], "the hum is in tune and no opening was read").toMatchObject({ landed: 9, complete: true, smoothOpens: 0, jumps: 0 });
    await expect(page.locator("[data-cs-note]")).toContainText(/En 9 notas no se oyó la apertura de M a A: empieza en mmm y luego abre/);
    // Not "0 of 9 opened with no jump": nothing about the openings could be read
    await expect(page.locator("[data-cls-cue]")).toHaveText(/9 de 9 notas afinadas; no se pudo leer ninguna apertura a MA/);
    await shot(page, "ma-hum");
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "easyOpen")) != null).toBe(true);
    expect((await metric(page, "smoothOpens"))?.value, "a detector that heard no opening wrote a measured 0").toBe("");
    expect((await metric(page, "easyOpen"))?.measured).toBeNull();
    const summary = await page.evaluate(() => window.VTApp.getState().rate?.summary || "");
    expect(summary).toMatch(/9 de 9 notas afinadas; no se pudo leer ninguna apertura a MA/);
  });

  test("s29: a singer 14 dB louder at the top lands the same 9 notes (loudness earns nothing) and is told the top got louder", async ({ page }) => {
    test.setTimeout(60000);
    await open(page, "s29-m-scale");
    await start(page, "classScaleLoud");
    await next(page);
    await waitStage(page, 1, 3000);
    await next(page);
    await waitStage(page, 2, 3000);
    await waitStage(page, 3, 20000);
    const s = await lesson(page);
    expect(s.passes[0]).toMatchObject({ landed: 9, complete: true });
    expect(s.passes[0].level?.louder, `the louder top was not flagged (${JSON.stringify(s.passes[0].level)})`).toBe(true);
    // Spanish numbers: a decimal comma ("+11,2 dB"), never "+11.2 dB"
    await expect(page.locator("[data-cs-note]")).toContainText(/la parte alta salió más fuerte \(\+\d+,\d dB sobre la primera nota\)/);
    await expect(page.locator('[data-cs-v="third"]')).toHaveText(/^\+\d+,\d dB$/);
    await shot(page, "louder");
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "scaleNotes"))?.value).toBe("9");
    expect((await metric(page, "evenHum"))?.measured, "the level verdict was written into the learner's own rating").toBeNull();
  });

  for (const vp of [
    { name: "phone-360", width: 360, height: 740 },
    { name: "landscape-740", width: 740, height: 360 }
  ]) {
    test(`${vp.name}: the lesson panel fits without sideways scroll and its buttons are 44 px`, async ({ page }) => {
      test.setTimeout(45000);
      await open(page, "s29-m-scale", { viewport: { width: vp.width, height: vp.height } });
      await start(page, "classScaleRight");
      const fits = async () =>
        page.evaluate(() => ({
          page: document.documentElement.scrollWidth,
          view: window.innerWidth,
          panelRight: Math.max(...[...document.querySelectorAll(".mode-panel.mode-classScale *")].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().right))
        }));
      let f = await fits();
      expect(f.page, "the page scrolls sideways at step 1").toBeLessThanOrEqual(f.view);
      expect(f.panelRight).toBeLessThanOrEqual(f.view + 1);
      await shot(page, `${vp.name}-1`);
      await next(page);
      await waitStage(page, 1, 3000);
      await next(page);
      await waitStage(page, 2, 3000);
      await next(page);
      await waitStage(page, 3, 3000);
      await expect(page.locator("[data-cls-rate]")).toBeVisible();
      f = await fits();
      expect(f.page, "the page scrolls sideways at step 4").toBeLessThanOrEqual(f.view);
      expect(f.panelRight).toBeLessThanOrEqual(f.view + 1);
      // Below the floor by more than float noise: the hover lift measures a 44 px button as 43.999996
      // (CI, Ubuntu fonts), see tests/helpers/tap-floor.js.
      const small = await page.evaluate((floor) =>
        [...document.querySelectorAll(".mode-panel.mode-classScale button")]
          .filter((b) => b.getClientRects().length && getComputedStyle(b).visibility !== "hidden")
          .map((b) => ({ t: b.textContent.trim().slice(0, 20), w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height }))
          .filter((r) => r.w < floor || r.h < floor)
      , tapFloorLimit(44));
      expect(small, "buttons under 44 px").toEqual([]);
      await shot(page, `${vp.name}-4`);
      await stopPractice(page);
    });
  }
});
