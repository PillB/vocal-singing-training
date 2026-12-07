// @ts-check
/**
 * s34 I → A on one note (js/modes/vowel-bridge.js, mode vowelBridge) end to
 * end, with a synthetic singer at the microphone (qa/voices/class-vowel-bridge.js)
 * whose vowel has real formants, so the app's LPC reader sees I open to A.
 *
 * What each test would catch (the wrong behaviour it models):
 *   - the Listen step moving on before its demo has played, or playing nothing
 *     (VTPiano reports the demo and the guide as sounding, on the audio clock)
 *   - step 2 being scored: nothing is measured until step 3 begins
 *   - a clean I → A not counted; an A pushed 12 dB louder counted as clean;
 *     an I that only gets louder (never opens) counted as an opening; a 60¢
 *     pitch drop at the opening read as smooth (through the real detector)
 *   - automatic gain ignored (a level it evened out judged); Stop in step 3
 *     losing the breaths already read; under automatic gain, an opening read
 *     only from the balance (a voice above 300 Hz) judged, or written as a
 *     measured zero, or summed up as "0 of 3 clean"
 *   - a demo cut short moving the lesson on as if heard; an octave change in
 *     step 3 leaving the old octave's note as the cue
 *   - three result rows while singing, squeezing the pitch picture in landscape
 *   - the note of each breath in step 3 reaching the microphone through the
 *     speaker and being read as a breath of a learner who never sang
 *   - Stop writing anything but the measured count and the effort answer: the
 *     learner's own "same space" rating must stay unmeasured
 *   - a language switch after Stop leaving Spanish note names (Do3) in the
 *     English result rows
 *   - English in the Spanish lesson (and Spanish in the English one); a phone
 *     at 360 px or 740×360 scrolling sideways, buttons under 44 px
 * Screenshots of each step and the result go to qa/screenshots/class-vowel-bridge-*.png.
 */
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const { boot, openExercise, startPractice, stopPractice } = require("./helpers/e2e");
const { useVoice, playVoice } = require("./helpers/voice");
const { tapFloorLimit } = require("./helpers/tap-floor");

const SHOTS = path.join(__dirname, "..", "qa", "screenshots");
const ID = "s34-i-to-a";

async function shot(page, name) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `class-vowel-bridge-${name}.png`) });
}

/** The lesson as the test reads it. */
async function lesson(page) {
  return page.evaluate(() => {
    const m = window.VTApp.getState().modeInstance;
    const st = (m && m.state) || {};
    const P = window.VTPiano;
    const text = (sel) => document.querySelector(sel)?.textContent || "";
    const pass = st.pass;
    // The piano, read apart (one function kept under the complexity ceiling)
    const piano = () => ({
      sounding: !!(P && P.isSounding && P.isSounding(0)),
      soundingAhead: !!(P && P.ctx && P.soundingUntil > P.ctx.currentTime),
      planSec: st.plan ? st.plan.endsAt - st.plan.t0 : null
    });
    return {
      id: m && m.id,
      live: !!st.live,
      stage: st.stage,
      ...piano(),
      listening: !!st.soloListening,
      pass: pass ? { idx: pass.idx, started: pass.rep.started, reps: pass.reps.map((r) => ({ reason: r.reason, clean: r.clean, measure: r.measure, stepDb: r.stepDb, blip: r.blipCents })) } : null,
      passes: (st.passes || []).map((p) => ({ sung: p.sung, read: p.read, clean: p.clean, pushed: p.pushed })),
      lastPass: st.lastPass ? { total: st.lastPass.total, sung: st.lastPass.sung, read: st.lastPass.read, clean: st.lastPass.clean, pushed: st.lastPass.pushed, reasons: st.lastPass.reps.map((r) => r.reason), steps: st.lastPass.reps.map((r) => r.stepDb) } : null,
      bleed: !!(st.bleed && st.bleed.frames >= 20 && st.bleed.heard / st.bleed.frames >= 0.4),
      openNow: st.openNow,
      head: (st.viz || {}).head,
      right: (st.viz || {}).right,
      cue: text("[data-cls-cue]"),
      note: text("[data-vb-note]:not([hidden])")
    };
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

async function open(page, opts = {}) {
  await useVoice(page);
  // Every take at the written octave (C3) unless asked, with no automatic octave moves
  await page.addInitScript((shift) => {
    try {
      localStorage.setItem("vt_octave_shift", String(shift));
      localStorage.setItem("vt_range_auto", "0");
    } catch {
      /* the lesson still runs; the octave may differ */
    }
  }, opts.shift || 0);
  if (opts.viewport) await page.setViewportSize(opts.viewport);
  await boot(page, { lang: opts.lang || "es", mic: "real" });
  await openExercise(page, ID);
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

/** Straight to step 3 by the lesson's own buttons. */
async function toSolo(page) {
  await next(page);
  await waitStage(page, 1, 3000);
  await next(page);
  await waitStage(page, 2, 3000);
}

/** Every visible word of the lesson panel. */
async function panelText(page) {
  return page.evaluate(() => {
    const p = document.querySelector(".mode-panel.mode-vowelBridge");
    return p ? p.innerText : "";
  });
}

const ENGLISH = /\b(Listen|Together|On your own|How was it|clean|louder|opening|approx\.|the guide|Don't sing|Next step|Another pass|level|pitch)\b/;
const SPANISH = /(Escucha|Juntos|Tú solo|Cómo fue|limpia|más fuerte|aperturas?|aprox\.|la guía|Siguiente paso|Otra pasada|nivel|afinación)/;

test.describe("class lesson · I to A on one note (vowelBridge)", () => {
  test("four steps advance by themselves, the demo and the guide sound, a clean I → A counts on all 3 notes, Stop writes cleanOpens and effort only", async ({ page }) => {
    test.setTimeout(100000);
    await open(page);
    const spaceBefore = await metric(page, "sameSpace");
    expect(spaceBefore, "the rating form has the learner's own sameSpace scale").toBeTruthy();
    await start(page, "vowelBridgeRight");

    // 1 · Listen: the demo is scheduled for 3 breaths of 3 s with 0.8 s between, and really sounds
    await page.waitForFunction(() => window.VTPiano?.isSounding?.(0), null, { timeout: 5000 });
    let s = await lesson(page);
    expect(s.id).toBe("vowelBridge");
    expect(s.stage, "the Listen step moved on before its demo played").toBe(0);
    expect(s.planSec).toBeCloseTo(3 * 3 + 2 * 0.8, 1);
    expect(s.sounding && s.soundingAhead).toBe(true);
    expect(s.pass, "the mic is scored during the demo").toBeNull();
    expect(s.cue).toMatch(/la guía canta I y la abre a A/);
    await shot(page, "1-listen");
    await page.waitForTimeout(3000);
    s = await lesson(page);
    expect(s.stage, "the Listen step moved on before its demo ended").toBe(0);
    expect(s.bleed, "a singer silent during the demo read as speaker bleed").toBe(false);

    // 2 · Together: the guide sounds, the singer sings along, nothing is scored
    await waitStage(page, 1, 14000);
    await page.waitForFunction(() => window.VTPiano?.isSounding?.(0), null, { timeout: 5000 });
    // The first note alone (1.4 s), then the guide's three breaths
    expect((await lesson(page)).planSec).toBeCloseTo(1.4 + 3 * 3 + 2 * 0.8, 1);
    await page.waitForTimeout(3500);
    s = await lesson(page);
    expect(s.stage).toBe(1);
    expect(s.pass, "step 2 is scored").toBeNull();
    expect(s.passes).toEqual([]);
    expect(s.cue).toMatch(/Canta I-A con la guía/);
    await shot(page, "2-together");

    // 3 · On your own: each note on the piano, then the singer alone
    await waitStage(page, 2, 16000);
    s = await lesson(page);
    // The singer sang three whole breaths with the guide: none of them is kept
    expect(s.passes, "a breath sung with the guide (step 2) was measured").toEqual([]);
    expect(s.listening, "the gate is open while the first note sounds").toBe(true);
    expect(s.planSec).toBeCloseTo(1.2, 1);
    await expect(page.locator("[data-cls-cue]")).toHaveText(/Escucha tu nota, Do3/);
    // The picture says it too: the cue line may be scrolled under the page's header
    await expect.poll(async () => (await lesson(page)).right).toBe("escucha la nota");
    await page.waitForFunction(() => (window.VTApp.getState().modeInstance.state.pass?.reps.length || 0) >= 1, null, { timeout: 12000 });
    s = await lesson(page);
    expect(s.pass.reps[0]).toMatchObject({ reason: "clean", clean: true, measure: "f2" });
    await expect(page.locator("[data-vb-facts]")).toBeVisible();
    await expect(page.locator('[data-vb-row="0"] [data-vb-v]')).toHaveText(/✓ limpia/);
    await shot(page, "3-on-your-own");

    // 4 · How was it?: three breaths moved the lesson on
    await waitStage(page, 3, 20000);
    s = await lesson(page);
    expect(s.lastPass).toMatchObject({ total: 3, sung: 3, read: 3, clean: 3, pushed: 0 });
    // The A's own extra level stays under the +6 dB allowance
    s.lastPass.steps.forEach((db) => expect(db).toBeLessThanOrEqual(6));
    await expect(page.locator("[data-cls-rate]")).toBeVisible();
    await expect(page.locator("[data-vb-again]")).toBeVisible();
    await expect(page.locator("[data-cls-cue]")).toHaveText(/3 de 3 aperturas limpias/);
    await expect.poll(async () => (await lesson(page)).head).toBe("Tu pasada: 3 de 3 limpias");
    await page.locator('[data-cls-effort="3"]').click();
    await shot(page, "4-how-was-it");
    const words = await panelText(page);
    expect(words, "English in the Spanish lesson").not.toMatch(ENGLISH);

    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "cleanOpens"))?.value).toBe("3");
    expect((await metric(page, "effort"))?.value).toBe("3");
    const space = await metric(page, "sameSpace");
    expect(space?.measured, "Stop wrote the learner's own 'same space' rating").toBeNull();
    expect(space?.value).toBe(spaceBefore?.value);
    const summary = await page.evaluate(() => window.VTApp.getState().rate?.summary || "");
    expect(summary).toMatch(/3 de 3 aperturas de I a A limpias/);
    await shot(page, "5-result");
  });

  test("English: an A pushed 12 dB over the I opens but is not clean on any note; Stop writes cleanOpens 0", async ({ page }) => {
    test.setTimeout(60000);
    await open(page, { lang: "en" });
    await start(page, "vowelBridgeLoud");
    await toSolo(page);
    await waitStage(page, 3, 25000);
    const s = await lesson(page);
    expect(s.lastPass.read, "the vowel was read on every breath (precondition)").toBe(3);
    expect(s.lastPass.clean, "an A pushed 12 dB louder counted as clean").toBe(0);
    expect(s.lastPass.reasons).toEqual(["pushed", "pushed", "pushed"]);
    s.lastPass.steps.forEach((db) => expect(db).toBeGreaterThan(6));
    await expect(page.locator("[data-vb-note]")).toContainText(/Open the space, not the volume/);
    await expect(page.locator('[data-vb-row="2"] [data-vb-v]')).toHaveText(/A \+\d+ dB louder/);
    const words = await panelText(page);
    expect(words, "Spanish in the English lesson").not.toMatch(SPANISH);
    await shot(page, "loud-en");
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "cleanOpens"))?.value).toBe("0");
    expect((await metric(page, "sameSpace"))?.measured).toBeNull();
  });

  test("automatic gain on: the same pushed A is not judged on level and the panel says why; Stop after two breaths writes those two", async ({ page }) => {
    test.setTimeout(60000);
    await open(page);
    await start(page, "vowelBridgeLoud");
    // The browser ignored the request to leave the input alone (what the engine reads from the track's settings)
    await page.evaluate(() => (window.VTApp.getState().practice.processedInput = true));
    await toSolo(page);
    await page.waitForFunction(() => (window.VTApp.getState().modeInstance.state.pass?.reps.length || 0) >= 2, null, { timeout: 16000 });
    const s = await lesson(page);
    expect(s.stage, "Stop is to land mid-pass (precondition)").toBe(2);
    expect(s.pass.reps.map((r) => r.measure)).toEqual(["f2", "f2"]);
    // The same singer is "pushed" on every note with the level trusted (the English test)
    expect(s.pass.reps.map((r) => r.reason), "a level read through automatic gain was judged").toEqual(["clean", "clean"]);
    await expect(page.locator("[data-vb-note]")).toContainText(/ajusta el volumen por su cuenta.*el nivel no se compara/);
    // Mid-pass only the latest breath's row shows; it has no dB (the level is not compared)
    await expect(page.locator('[data-vb-row="1"] [data-vb-v]')).toBeVisible();
    await expect(page.locator('[data-vb-row="1"] [data-vb-v]')).toHaveText(/✓ limpia · [+−±]\d+¢$/);
    await shot(page, "agc");
    // Stop mid-pass: the two breaths already read are kept
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "cleanOpens"))?.value).toBe("2");
    expect((await metric(page, "sameSpace"))?.measured).toBeNull();
  });

  test("two octaves up (above 300 Hz: no formants, the balance only) under automatic gain: no opening is judged, the panel says why, Stop writes no measured zero", async ({ page }) => {
    test.setTimeout(60000);
    await open(page, { shift: 2 });
    await start(page, "vowelBridgeRight");
    await page.evaluate(() => (window.VTApp.getState().practice.processedInput = true));
    await toSolo(page);
    await waitStage(page, 3, 25000);
    const s = await lesson(page);
    const reps = await page.evaluate(() => window.VTApp.getState().modeInstance.state.lastPass.reps.map((r) => ({ measure: r.measure, reason: r.reason })));
    const bal = reps.map((r, k) => (r.measure === "bal" ? k : -1)).filter((k) => k >= 0);
    // Precondition: C5–E5 (above 300 Hz) are read from the balance, never F2; a
    // busy machine may leave a breath unread (too few frames at one end), which is not judged either
    expect(reps.every((r) => r.measure === "bal" || r.measure === null), `a breath was read from F2 two octaves up: ${JSON.stringify(reps)}`).toBe(true);
    expect(bal.length, `the balance was not the reading (precondition): ${JSON.stringify(reps)}`).toBeGreaterThanOrEqual(2);
    // The balance falls with a fade as with an opening, and the gain hides the fade: not judged either way
    expect(bal.map((k) => reps[k].reason), "an opening read from the balance under automatic gain was judged").toEqual(bal.map(() => "autoGain"));
    expect(s.lastPass).toMatchObject({ sung: 3, read: 0, clean: 0 });
    await expect(page.locator(`[data-vb-row="${bal[0]}"] [data-vb-v]`)).toHaveText("no legible (volumen automático)");
    const advice = reps[2].measure === "bal" ? /ajusta el volumen por su cuenta.*brillo de la voz.*no se cuenta/ : /No se pudo leer la vocal/;
    await expect(page.locator("[data-vb-note]")).toContainText(advice);
    // Not "0 de 3 aperturas limpias": none could be judged
    await expect(page.locator("[data-cls-cue]")).toHaveText(/Se te oyó, pero la apertura de la vocal no se pudo leer/);
    await shot(page, "agc-high");
    await stopPractice(page);
    await expect.poll(async () => page.evaluate(() => window.VTApp.getState().rate?.summary || "")).toMatch(/no se pudo leer/);
    expect((await metric(page, "cleanOpens"))?.value, "breaths that could not be judged were written as a measured zero").toBe("");
    expect((await metric(page, "sameSpace"))?.measured).toBeNull();
  });

  test("a pass finished in Spanish and stopped: a language switch after Stop turns the rows' note names (Do3 → C3), not only their results", async ({ page }) => {
    test.setTimeout(60000);
    await open(page);
    await start(page, "vowelBridgeRight");
    await toSolo(page);
    await waitStage(page, 3, 25000);
    const names = () => page.locator("[data-vb-facts] [data-vb-name]").allTextContents();
    // Control: fixed-Do names in Spanish, at step 4 and still after Stop
    expect(await names()).toEqual(["Do3", "Re3", "Mi3"]);
    await stopPractice(page);
    await expect.poll(async () => page.evaluate(() => window.VTApp.getState().modeInstance?.state?.stopped)).toBe(true);
    expect(await names()).toEqual(["Do3", "Re3", "Mi3"]);
    // After Stop only the app's relabel() runs: it swaps the pairs the panel recorded
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await expect.poll(names, { message: "a Spanish note name was left in the English rows" }).toEqual(["C3", "D3", "E3"]);
    const facts = await page.locator("[data-vb-facts]").innerText();
    expect(facts, "Spanish left in the result rows after the switch").not.toMatch(SPANISH);
    expect(facts).not.toMatch(/\b(Do|Re|Mi)\d/);
  });

  test("the pitch dropping 60¢ as the mouth opens reads 'jump' on every note, through the real pitch detector; nothing counts", async ({ page }) => {
    test.setTimeout(60000);
    await open(page);
    await start(page, "vowelBridgeJump");
    await toSolo(page);
    await waitStage(page, 3, 25000);
    const s = await lesson(page);
    expect(s.lastPass.read, "the vowel was read on every breath (precondition)").toBe(3);
    expect(s.lastPass.reasons, "a 60¢ drop at the opening counted as smooth").toEqual(["jump", "jump", "jump"]);
    const blips = await page.evaluate(() => window.VTApp.getState().modeInstance.state.lastPass.reps.map((r) => r.blipCents));
    blips.forEach((c) => expect(c).toBeLessThan(-35));
    await expect(page.locator('[data-vb-row="1"] [data-vb-v]')).toHaveText(/salto de −\d+¢/);
    await expect(page.locator("[data-vb-note]")).toContainText(/La afinación se movió −\d+¢ al abrir/);
    await shot(page, "jump");
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "cleanOpens"))?.value).toBe("0");
  });

  test("louder is not an opening: an I held and made 10 dB louder reads 'no opening' on every note", async ({ page }) => {
    test.setTimeout(60000);
    await open(page);
    await start(page, "vowelBridgeStay");
    await toSolo(page);
    await waitStage(page, 3, 25000);
    const s = await lesson(page);
    expect(s.lastPass.sung, "the singer was heard on every note (precondition)").toBe(3);
    expect(s.lastPass.clean, "a louder I counted as an opening").toBe(0);
    expect(s.lastPass.reasons).toEqual(["noOpen", "noOpen", "noOpen"]);
    await expect(page.locator("[data-vb-note]")).toContainText(/No se oyó el cambio de I a A/);
    await shot(page, "stay");
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "cleanOpens"))?.value).toBe("0");
  });

  test("bleed: with the speaker in the microphone, step 2 says so and each note in step 3 is never read as a breath", async ({ page }) => {
    test.setTimeout(60000);
    await open(page);
    await start(page, "vowelBridgeBleed");
    // 1 · Listen: the demo reaches the microphone
    await page.waitForFunction(() => {
      const b = window.VTApp.getState().modeInstance.state.bleed;
      return b && b.frames >= 30 && b.heard / b.frames >= 0.4;
    }, null, { timeout: 9000 });
    await next(page);
    await waitStage(page, 1, 3000);
    await page.waitForTimeout(800);
    let s = await lesson(page);
    expect(s.bleed).toBe(true);
    expect(s.note).toMatch(/auriculares/);
    await shot(page, "bleed-together");
    await next(page);
    await waitStage(page, 2, 3000);
    // The gate itself: shut on every look while the note sounds (a breath also
    // needs 150 ms of quiet before it, a second guard; this checks the first)
    const looks = await page.evaluate(async () => {
      const out = [];
      const P = window.VTPiano;
      const t0 = performance.now();
      while (performance.now() - t0 < 2000) {
        const st = window.VTApp.getState().modeInstance.state;
        out.push({ sounding: !!P.isSounding(0), listening: !!st.soloListening });
        await new Promise((r) => setTimeout(r, 25));
      }
      return out;
    });
    const ringing = looks.filter((x) => x.sounding);
    expect(ringing.length, "the note was not seen sounding (precondition)").toBeGreaterThan(15);
    expect(ringing.filter((x) => !x.listening).length, "the gate was open while the note sounded").toBe(0);
    // The first note rings (1.2 s) and is heard by the mic: wait on the audio
    // clock until it and its tail are over, then 3 s of silence
    await page.waitForFunction(
      () => {
        const st = window.VTApp.getState().modeInstance.state;
        const P = window.VTPiano;
        return !!(st.plan && P && P.ctx && P.ctx.currentTime > st.plan.endsAt + 0.4);
      },
      null,
      { timeout: 6000 }
    );
    await page.waitForTimeout(3000);
    s = await lesson(page);
    expect(s.stage).toBe(2);
    expect(s.pass.started, "the piano's note started a breath for a learner who never sang").toBe(false);
    expect(s.pass.reps, "the piano's note was read as a breath").toEqual([]);
    await stopPractice(page);
    await expect.poll(async () => (await metric(page, "sameSpace")) != null).toBe(true);
    expect((await metric(page, "cleanOpens"))?.value).toBe("");
    expect((await metric(page, "effort"))?.value).toBe("");
  });

  test("language switched during step 3: after Stop the cue, the result rows, the note names and the summary read in English", async ({ page }) => {
    test.setTimeout(60000);
    await open(page);
    await start(page, "vowelBridgeRight");
    await toSolo(page);
    await page.waitForFunction(() => (window.VTApp.getState().modeInstance.state.pass?.reps.length || 0) >= 1, null, { timeout: 12000 });
    await expect(page.locator('[data-vb-row="0"] [data-vb-name]')).toHaveText("Do3");
    await expect(page.locator('[data-vb-row="0"] [data-vb-v]')).toHaveText(/✓ limpia/);
    await page.evaluate(() => document.getElementById("btn-lang").click());
    await page.waitForFunction(() => window.VTI18n.lang === "en");
    await waitStage(page, 3, 20000);
    await stopPractice(page);
    await expect(page.locator('[data-vb-row="0"] [data-vb-v]')).toHaveText(/✓ clean/);
    await expect(page.locator('[data-vb-row="0"] [data-vb-name]')).toHaveText("C3");
    await expect(page.locator("[data-cls-cue]")).toHaveText(/clean openings/);
    const words = await panelText(page);
    expect(words, "Spanish left in the lesson's panel after the switch").not.toMatch(SPANISH);
    const summary = await page.evaluate(() => window.VTApp.getState().rate?.summary || "");
    expect(summary).toMatch(/I-to-A openings clean/);
  });

  test("a demo cut short keeps step 1 until ▶ Listen again; an octave change in step 3 sounds the next note again in the new octave", async ({ page }) => {
    test.setTimeout(90000);
    await open(page);
    await start(page, "vowelBridgeRight");
    await page.waitForFunction(() => window.VTPiano?.isSounding?.(0) && window.VTApp.getState().modeInstance.state.plan, null, { timeout: 6000 });
    // Something else silences the piano mid-demo (the kit reports the plan "done" once its time is up)
    const endsAt = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      window.VTPiano.stopAll();
      return st.plan.endsAt;
    });
    await page.waitForFunction((e) => window.VTPiano.ctx.currentTime > e + 0.8, endsAt, { timeout: 14000 });
    let s = await lesson(page);
    expect(s.stage, "a cut demo moved the lesson on as if it had been heard").toBe(0);
    expect(s.cue).toMatch(/se cortó/);
    expect(s.head, "the picture still reads as if the demo played").toBe("Se cortó: toca ▶ Escuchar otra vez");
    await shot(page, "cut");
    // ▶ Listen again: the whole demo again, and heard whole it moves on
    await page.locator("[data-cls-replay]").click();
    await page.waitForFunction((e) => {
      const st = window.VTApp.getState().modeInstance.state;
      return st.plan && st.plan.t0 > e && window.VTPiano.isSounding(0);
    }, endsAt, { timeout: 6000 });
    s = await lesson(page);
    expect(s.planSec).toBeCloseTo(3 * 3 + 2 * 0.8, 1);
    await expect(page.locator("[data-cls-cue]")).toHaveText(/la guía canta I y la abre a A/);
    await waitStage(page, 1, 14000);
    await next(page);
    await waitStage(page, 2, 3000);
    // Step 3: the first breath read, the second note's cue scheduled and sounding
    await expect(page.locator("#btn-oct-up")).toBeVisible();
    await page.waitForFunction(() => {
      const st = window.VTApp.getState().modeInstance.state;
      const p = st.pass;
      return p && p.reps.length === 1 && !p.rep.started && st.plan && !st.pending && window.VTPiano.isSounding(0);
    }, null, { timeout: 12000 });
    // The + press in the same task as the look, so it lands while that note still rings
    const before = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      const out = { t0: st.plan.t0, midi: st.pass.rep.midi, started: st.pass.rep.started };
      document.getElementById("btn-oct-up").click();
      return out;
    });
    expect(before).toMatchObject({ midi: 50, started: false });
    // The next note moves an octave up and sounds again, on a new plan
    await page.waitForFunction((b) => {
      const st = window.VTApp.getState().modeInstance.state;
      return st.pass.rep.midi === b.midi + 12 && st.plan && st.plan.t0 > b.t0 && window.VTPiano.isSounding(0);
    }, before, { timeout: 4000 });
    s = await lesson(page);
    expect(s.stage).toBe(2);
    expect(s.listening, "the gate opened while the new octave's note sounds").toBe(true);
    // The breath read before the change keeps its own note
    expect(await page.evaluate(() => window.VTApp.getState().modeInstance.state.pass.reps[0].midi)).toBe(48);
    await page.waitForFunction(() => window.VTApp.getState().modeInstance.state.pass.reps.length >= 2, null, { timeout: 12000 });
    const second = await page.evaluate(() => {
      const r = window.VTApp.getState().modeInstance.state.pass.reps[1];
      return { midi: r.midi, reason: r.reason };
    });
    expect(second).toEqual({ midi: 62, reason: "clean" });
    // Its row names the note it was sung on, not the one the row first showed (Re3)
    await expect(page.locator('[data-vb-row="1"] [data-vb-name]')).toHaveText("Re4");
    await stopPractice(page);
  });

  for (const vp of [
    { name: "phone-360", width: 360, height: 740 },
    { name: "landscape-740", width: 740, height: 360 },
    { name: "desktop-1280", width: 1280, height: 800 }
  ]) {
    test(`${vp.name}: the lesson panel and its results fit without sideways scroll and its buttons are 44 px`, async ({ page }) => {
      test.setTimeout(60000);
      await open(page, { viewport: { width: vp.width, height: vp.height } });
      await start(page, "vowelBridgeRight");
      const fits = async () =>
        page.evaluate(() => ({
          page: document.documentElement.scrollWidth,
          view: window.innerWidth,
          panelRight: Math.max(...[...document.querySelectorAll(".mode-panel.mode-vowelBridge *")].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().right))
        }));
      let f = await fits();
      expect(f.page, "the page scrolls sideways at step 1").toBeLessThanOrEqual(f.view);
      expect(f.panelRight).toBeLessThanOrEqual(f.view + 1);
      await shot(page, `${vp.name}-1`);
      await toSolo(page);
      // Mid step 3, with a result row filled in
      await page.waitForFunction(() => (window.VTApp.getState().modeInstance.state.pass?.reps.length || 0) >= 1, null, { timeout: 12000 });
      await expect(page.locator("[data-vb-facts]")).toBeVisible();
      // One row while singing (the latest breath): three squeezed the pitch picture to a sliver in landscape
      await expect(page.locator("[data-vb-facts] li:not([hidden])")).toHaveCount(1);
      f = await fits();
      expect(f.page, "the page scrolls sideways at step 3").toBeLessThanOrEqual(f.view);
      expect(f.panelRight).toBeLessThanOrEqual(f.view + 1);
      await shot(page, `${vp.name}-3`);
      await waitStage(page, 3, 25000);
      await expect(page.locator("[data-cls-rate]")).toBeVisible();
      await expect(page.locator("[data-vb-facts]")).toBeVisible();
      // At step 4 every note's row is back
      await expect(page.locator("[data-vb-facts] li:not([hidden])")).toHaveCount(3);
      f = await fits();
      expect(f.page, "the page scrolls sideways at step 4").toBeLessThanOrEqual(f.view);
      expect(f.panelRight, "the result rows run off the screen").toBeLessThanOrEqual(f.view + 1);
      // Below the floor by more than float noise: the hover lift measures a 44 px button as 43.999996
      // (CI, Ubuntu fonts), see tests/helpers/tap-floor.js.
      const small = await page.evaluate((floor) =>
        [...document.querySelectorAll(".mode-panel.mode-vowelBridge button")]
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
