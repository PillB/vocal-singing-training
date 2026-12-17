/**
 * Score integrity in the browser (gap 6 of the Dec 7 review): what a take saves
 * is what was measured or what the learner answered.
 *
 * Wrong behaviours these reject, each seen on main (1421c88):
 *  - s9: the mode measured accuracy 5, and the save wrote the pitch game's own
 *    reading over it (4 here; 2 when the game had heard nothing);
 *  - s3: a take the game heard nothing in saved accuracy 2 of 5, and s3's song
 *    mode turns the game off, so that was every s3 take, sung or silent;
 *  - the game's reading replaced an accuracy the learner had answered;
 *  - one tap on "Fácil" copied 5 into every self-rating the learner never moved;
 *  - "Guardar con estos detalles" on an untouched form saved each slider's
 *    starting 3, so v5 read 6.0 / 10 for a take nobody rated;
 *  - 6.9 last time and 7.0 now drew "↑";
 *  - s1: the engine's 12 s of fry, tone and bridged gaps was saved as the
 *    longest hold, where the mode measured 2.9 s of clear /A/.
 * Each has a control that must still pass. Node half: tests/node/score-integrity.test.mjs.
 */
const { test, expect } = require("@playwright/test");
const { useVoice, playVoice, stopVoice } = require("./helpers/voice");
const { clickAtRest } = require("./helpers/e2e");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ voice?: boolean, clock?: boolean, lang?: string, progress?: object }} opts
 */
async function boot(page, opts = {}) {
  if (opts.clock) await page.clock.install({ time: new Date("2026-12-07T10:00:00-05:00") });
  await page.addInitScript(
    ({ lang, progress }) => {
      try {
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", lang);
        sessionStorage.setItem("vt_e2e", "1");
        sessionStorage.setItem("vt_rate_e2e", "1");
        // The synthetic singers sing at the written octave
        localStorage.setItem("vt_octave_shift", "0");
        localStorage.setItem("vt_range_auto", "0");
        if (progress && !sessionStorage.getItem("vt_seeded")) {
          sessionStorage.setItem("vt_seeded", "1");
          localStorage.setItem("vt_progress_v1", JSON.stringify(progress));
        }
      } catch {
        /* ignore */
      }
    },
    { lang: opts.lang || "es", progress: opts.progress || null }
  );
  // A synthetic singer for every test: the silent ones simply never play it
  await useVoice(page);
  await page.goto(BASE + "/?e2e", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp?.openExercise && !!window.VTStorage);
}

async function open(page, id) {
  await page.evaluate((x) => window.VTApp.openExercise(x), id);
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
}

const live = (page) => page.evaluate(() => !!window.VTApp.getState().practiceLive);

async function start(page) {
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => live(page), { timeout: 10000 }).toBe(true);
}

/** Sing `voice` for `ms` of real time, then Detener. */
async function sing(page, voice, ms) {
  await start(page);
  await playVoice(page, voice);
  await page.waitForTimeout(ms);
  await stopVoice(page);
  await page.locator("#btn-practice-stop").click();
  await expect.poll(() => live(page)).toBe(false);
}

/** The newest saved take of an exercise, and the hold log. */
const saved = (page, id) =>
  page.evaluate((x) => {
    const h = window.VTStorage.getProgress()?.[x]?.history || [];
    return { takes: h.length, take: h[0] || null, holds: window.VTStorage.getHoldLogs() };
  }, id);

/** The details form as the learner sees it: each field's value, shown text and where it came from. */
const form = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll("#metrics-form input")].map((i) => [
        i.name,
        { value: i.value, shown: document.querySelector(`.scale-val[data-for="${i.name}"]`)?.textContent ?? null, measured: i.dataset.measured === "1" }
      ])
    )
  );

/**
 * Pixels of the accent colour (#6eb4e8, a slider's thumb) in a screenshot of `locator`: an unrated slider has none,
 * a rated one shows its thumb. Read back through a canvas, as no PNG decoder ships with the tests.
 */
async function accentPixels(page, locator) {
  const png = (await locator.screenshot()).toString("base64");
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (Math.abs(px[i] - 110) < 30 && Math.abs(px[i + 1] - 180) < 30 && Math.abs(px[i + 2] - 232) < 30) n++;
    }
    return n;
  }, png);
}

/**
 * Sets a 1–5 slider from the keyboard, as a learner would: trusted key events.
 * A script's fill() fires untrusted events, which the app rightly does not take
 * as the learner's own rating (only the hand or the keys are theirs).
 */
async function setSlider(page, sel, v) {
  await page.locator(sel).focus();
  await page.keyboard.press("Home");
  for (let i = 1; i < v; i++) await page.keyboard.press("ArrowRight");
  await expect(page.locator(sel)).toHaveValue(String(v));
}

/** A real (trusted) click on a 1–5 slider where its thumb sits at `v` (the page draws a 24 px thumb). */
async function clickAtValue(page, sel, v) {
  const box = await page.locator(sel).boundingBox();
  const x = 12 + ((v - 1) / 4) * (box.width - 24);
  await page.locator(sel).click({ position: { x, y: box.height / 2 } });
}

test.describe("score integrity", () => {
  test.describe.configure({ timeout: 90_000 });

  test("s9: a measured accuracy plus Fácil saves the measurement, not the game's reading", async ({ page }) => {
    await boot(page);
    await open(page, "s9-pitch-match");
    await sing(page, "matchListen", 16500);
    const f = await form(page);
    // Precondition: the mode measured accuracy (it locks notes and patches on Stop)
    expect(f.accuracy.measured, "precondition: s9 measured accuracy on Stop").toBe(true);
    const measured = f.accuracy.value;
    // The game's own reading differs, or the test could not tell which one was saved
    const game = await page.evaluate(() => {
      const s = window.VTAppPitchGameSnap || window.VTApp.getState().pitchGame?.snapshot?.();
      const p = s ? s.accuracyPct : 0;
      return String(p >= 80 ? 5 : p >= 60 ? 4 : p >= 40 ? 3 : 2);
    });
    expect(game, "precondition: the game's own reading is another number").not.toBe(measured);
    await page.locator("#rate-more").evaluate((el) => (el.open = true));
    // A click that leaves the measured value where it was is not the learner's own rating of it
    await clickAtValue(page, "#m-accuracy", Number(measured));
    expect(await page.locator("#m-accuracy").inputValue(), "precondition: the click left the measured value").toBe(measured);
    await page.locator('.rate-btn[data-feel="easy"]').click();
    await expect(page.locator("#score-result")).toBeVisible();
    const s = await saved(page, "s9-pitch-match");
    expect(s.takes).toBe(1);
    // Wrong (main): the game's reading replaced the measurement at the save
    expect(s.take.metrics.accuracy).toBe(measured);
    expect(s.take.metrics.precision).toBe(f.precision.value);
    // Where each number came from is kept with the take
    expect(s.take.ratedBy).toMatchObject({ accuracy: "mode", precision: "mode", matches: "mode" });
    expect(s.take.feel).toBe("easy");
    // The score card says which rows were measured
    await expect(page.locator("#score-result .breakdown li", { hasText: "Precisión" }).first()).toContainText("medido");
  });

  test("s3: a take the pitch game heard nothing in leaves accuracy unrated (not 2 of 5)", async ({ page }) => {
    await boot(page, { clock: true });
    await open(page, "s3-song-stanzas");
    await start(page);
    // A silent take: no voice is played. Long enough to save (15 s).
    await page.clock.fastForward(17000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => live(page)).toBe(false);
    expect(await page.evaluate(() => (window.VTAppPitchGameSnap || {}).accuracyPct ?? 0), "precondition: the game heard nothing").toBe(0);
    await page.locator('.rate-btn[data-feel="easy"]').click();
    await expect(page.locator("#score-result")).toBeVisible();
    const s = await saved(page, "s3-song-stanzas");
    // Wrong (main): accuracy 2, a measurement of nothing
    expect(s.take.metrics.accuracy).toBe("");
    expect(s.take.ratedBy?.accuracy).toBeUndefined();
    // Control: the tap is kept, as itself
    expect(s.take.feel).toBe("easy");
  });

  test("s3: a sung take leaves accuracy to the learner (its song mode runs no pitch game)", async ({ page }) => {
    await boot(page);
    await open(page, "s3-song-stanzas");
    await sing(page, "songPhrases", 16500);
    // Precondition: s3's song mode turns the game off, so it heard nothing however well the take went
    expect(await page.evaluate(() => window.VTApp.getState().pitchGame?.snapshot().heardMs ?? 0)).toBe(0);
    await page.locator("#rate-more").evaluate((el) => (el.open = true));
    await page.locator("#btn-complete").click();
    await expect(page.locator("#score-result")).toBeVisible();
    let s = await saved(page, "s3-song-stanzas");
    // Wrong (main): every s3 take saved accuracy 2 of 5, sung or not, and s3 read as the weakest skill
    expect(s.take.metrics.accuracy).toBe("");
    expect(s.take.ratedBy?.accuracy).toBeUndefined();
    // Control: the learner's own answer is saved, as theirs
    await page.locator("#m-accuracy").focus();
    await page.keyboard.press("Home");
    await expect(page.locator('.scale-val[data-for="accuracy"]')).toHaveText("1");
    await page.locator("#btn-complete").click();
    s = await saved(page, "s3-song-stanzas");
    expect(s.takes, "the same take, rated again").toBe(1);
    expect(s.take.metrics.accuracy).toBe("1");
    expect(s.take.ratedBy.accuracy).toBe("self");
  });

  // No shipped exercise runs the game into a slider its mode measures or into one the learner may answer first
  // today (s3's song mode turns the game off, s9's mode measures its own), so the game here is a stand-in that heard
  // 5 s of singing, 90 % in tune, and the mode's measure a stand-in for one written on Stop.
  test("the game's reading fills a slider left alone, never the mode's measure or the learner's own answer", async ({ page }) => {
    await boot(page, { clock: true });
    await open(page, "s3-song-stanzas");
    await start(page);
    await page.clock.fastForward(17000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => live(page)).toBe(false);
    await page.evaluate(() => {
      const snap = { heardMs: 5000, accuracyPct: 90, maxCombo: 50 };
      const st = window.VTApp.getState();
      st.pitchGame = { snapshot: () => snap, accuracyPct: () => snap.accuracyPct, totalMs: snap.heardMs };
      // The rating reads the stopped take's game (QA-86)
      st.rate.pitch = snap;
      // The mode measured accuracy 4 on Stop, as applyMetricPatches writes it
      const acc = document.querySelector("#m-accuracy");
      acc.value = "4";
      acc.dataset.ratedBy = "mode";
      acc.dataset.measured = "1";
    });
    await page.locator("#rate-more").evaluate((el) => (el.open = true));
    await page.locator("#btn-complete").click();
    await expect(page.locator("#score-result")).toBeVisible();
    let s = await saved(page, "s3-song-stanzas");
    // Wrong: the game's 5 written over the mode's 4 at the save
    expect(s.take.metrics.accuracy).toBe("4");
    expect(s.take.ratedBy.accuracy).toBe("mode");
    // Control: left to no one, the save takes the game's reading, as the game's
    await page.evaluate(() => {
      const acc = document.querySelector("#m-accuracy");
      delete acc.dataset.ratedBy;
      delete acc.dataset.measured;
    });
    await page.locator("#btn-complete").click();
    s = await saved(page, "s3-song-stanzas");
    expect(s.take.metrics.accuracy).toBe("5");
    expect(s.take.ratedBy.accuracy).toBe("game");
    // The learner answers 1, a number the game never writes
    await page.locator("#m-accuracy").focus();
    await page.keyboard.press("Home");
    await page.locator("#btn-complete").click();
    s = await saved(page, "s3-song-stanzas");
    expect(s.takes).toBe(1);
    // Wrong: the save writes the game's 5 over the learner's 1
    expect(s.take.metrics.accuracy).toBe("1");
    expect(s.take.ratedBy.accuracy).toBe("self");
  });

  test("one tap does not answer the sliders: v5 Fácil keeps them unrated and counts the tap once", async ({ page }) => {
    await boot(page, { clock: true });
    await open(page, "v5-neutral-ears");
    await start(page);
    await page.clock.fastForward(17000);
    await page.locator("#btn-practice-stop").click();
    await clickAtRest(page.locator('.rate-btn[data-feel="easy"]'));
    await expect(page.locator("#score-result .score-big")).toHaveText("10.0 / 10");
    const s = await saved(page, "v5-neutral-ears");
    // Wrong (main): { personaReady: "5", storyStructure: "5", confidence: "5" }
    expect(s.take.metrics).toEqual({ personaReady: "", storyStructure: "", confidence: "" });
    expect(s.take.ratedBy).toEqual({});
    // The card shows one row for the tap and the three sliders as not rated
    await expect(page.locator("#score-result .breakdown li")).toHaveCount(4);
    await expect(page.locator("#score-result .breakdown li", { hasText: "Sin calificar" })).toHaveCount(3);
    // The sliders themselves still read unrated
    const f = await form(page);
    expect(f.personaReady.shown).toBe("—");
    // Control: a slider the learner moves after the tap is theirs, and a second tap keeps it
    await page.locator("#rate-more").evaluate((el) => (el.open = true));
    await setSlider(page, "#m-confidence", 2);
    await page.locator('.rate-btn[data-feel="ok"]').click();
    const again = await saved(page, "v5-neutral-ears");
    expect(again.takes).toBe(1);
    expect(again.take.metrics).toEqual({ personaReady: "", storyStructure: "", confidence: "2" });
    expect(again.take.ratedBy).toEqual({ confidence: "self" });
    // 2 and 3 of 10: 5.0
    await expect(page.locator("#score-result .score-big")).toHaveText("5.0 / 10");
  });

  test("an untouched details form saves 'not rated', not 6.0 / 10", async ({ page }) => {
    await boot(page, { clock: true });
    await open(page, "v5-neutral-ears");
    await start(page);
    await page.clock.fastForward(17000);
    await page.locator("#btn-practice-stop").click();
    await page.locator("#rate-more").evaluate((el) => (el.open = true));
    // Before anything is touched each slider reads unrated, also to a screen reader
    const before = await form(page);
    expect(before.personaReady.shown).toBe("—");
    await expect(page.locator("#m-personaReady")).toHaveAttribute("aria-valuetext", "Sin calificar");
    // ...and shows no thumb: one waiting in the middle reads as a 3 nobody gave
    expect(await accentPixels(page, page.locator("#m-personaReady")), "an unrated slider shows no thumb").toBe(0);
    await page.locator("#btn-complete").click();
    await expect(page.locator("#score-result")).toBeVisible();
    // Wrong (main): "6.0 / 10" from three untouched 3s
    await expect(page.locator("#score-result .score-big")).toHaveText("—");
    await expect(page.locator("#rate-note")).toContainText("sin calificar");
    const s = await saved(page, "v5-neutral-ears");
    expect(s.takes).toBe(1);
    expect(s.take.score).toBe(null);
    expect(s.take.auto).toBeUndefined();
    expect(s.take.metrics).toEqual({ personaReady: "", storyStructure: "", confidence: "" });
    // No score means nothing to compare and no "last score" of 0
    expect(await page.evaluate(() => window.VTStorage.getProgress()["v5-neutral-ears"].lastScore)).toBe(null);
    // Control: a slider moved from the keyboard is the learner's, even at its starting 3
    await page.locator("#m-storyStructure").focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator('.scale-val[data-for="storyStructure"]')).toHaveText("3");
    // Control: an answered slider shows its thumb (the detector sees one)
    expect(await accentPixels(page, page.locator("#m-storyStructure")), "an answered slider shows its thumb").toBeGreaterThan(40);
    // ...and so is a click on the middle of a track, which leaves it at 3 and fires no input event
    await page.locator("#m-confidence").click();
    expect(await page.locator("#m-confidence").inputValue(), "precondition: the click left the value at 3").toBe("3");
    await expect(page.locator('.scale-val[data-for="confidence"]')).toHaveText("3");
    await page.locator("#btn-complete").click();
    const rated = await saved(page, "v5-neutral-ears");
    expect(rated.takes).toBe(1);
    expect(rated.take.metrics).toEqual({ personaReady: "", storyStructure: "3", confidence: "3" });
    expect(rated.take.ratedBy).toEqual({ storyStructure: "self", confidence: "self" });
    expect(rated.take.score).toBe(6);
  });

  test("a new take after a save starts its sliders unrated again: '—', not the 3 they reset to", async ({ page }) => {
    await boot(page, { clock: true });
    await open(page, "v5-neutral-ears");
    await start(page);
    await page.clock.fastForward(17000);
    await page.locator("#btn-practice-stop").click();
    await page.locator("#rate-more").evaluate((el) => (el.open = true));
    await setSlider(page, "#m-storyStructure", 2);
    // Control: a rated slider shows its own number
    await expect(page.locator('.scale-val[data-for="storyStructure"]')).toHaveText("2");
    await page.locator("#btn-complete").click();
    await expect(page.locator("#score-result")).toBeVisible();
    // Take 2 in the same open: the slider goes back to its starting 3, unrated
    await start(page);
    expect(await page.locator("#m-storyStructure").inputValue(), "precondition: reset to its starting value").toBe("3");
    expect(await page.locator("#m-storyStructure").getAttribute("data-rated-by")).toBeNull();
    // Wrong: it reads "3", a rating nobody gave this take
    await expect(page.locator('.scale-val[data-for="storyStructure"]')).toHaveText("—");
    await expect(page.locator("#m-storyStructure")).toHaveAttribute("aria-valuetext", "Sin calificar");
  });

  for (const [prev, expectText, notText] of [
    [6.9, "Más o menos igual", "↑"],
    [6.0, "↑", "Más o menos igual"],
    [8.0, "↓", "Más o menos igual"]
  ]) {
    test(`progress: last time ${prev}, now 7.0 reads "${expectText}"`, async ({ page }) => {
      const at = "2026-12-05T15:00:00.000Z";
      await boot(page, {
        clock: true,
        progress: {
          "v4-articulation-pen": {
            completedCount: 1,
            lastScore: prev,
            lastAt: at,
            history: [{ id: "old", at, day: "2026-12-05", metrics: { clarityPen: "3", clarityAfter: "4" }, score: prev, notes: "", durationSec: 60 }]
          }
        }
      });
      await open(page, "v4-articulation-pen");
      await start(page);
      await page.clock.fastForward(17000);
      await page.locator("#btn-practice-stop").click();
      await page.locator("#rate-more").evaluate((el) => (el.open = true));
      await setSlider(page, "#m-clarityPen", 3);
      await setSlider(page, "#m-clarityAfter", 4);
      await page.locator("#btn-complete").click();
      await expect(page.locator("#score-result .score-big")).toHaveText("7.0 / 10");
      const line = page.locator("#score-result .score-compare");
      await expect(line).toContainText(expectText);
      await expect(line).not.toContainText(notText);
      await expect(line).toContainText(String(prev.toFixed(1)));
    });
  }

  test("English: a change under one point reads 'about the same'", async ({ page }) => {
    const at = "2026-12-05T15:00:00.000Z";
    await boot(page, {
      clock: true,
      lang: "en",
      progress: { "v4-articulation-pen": { completedCount: 1, lastScore: 6.9, lastAt: at, history: [{ id: "old", at, day: "2026-12-05", metrics: {}, score: 6.9, notes: "", durationSec: 60 }] } }
    });
    await open(page, "v4-articulation-pen");
    await start(page);
    await page.clock.fastForward(17000);
    await page.locator("#btn-practice-stop").click();
    await page.locator("#rate-more").evaluate((el) => (el.open = true));
    await setSlider(page, "#m-clarityPen", 3);
    await setSlider(page, "#m-clarityAfter", 4);
    await page.locator("#btn-complete").click();
    await expect(page.locator("#score-result .score-compare")).toContainText("About the same");
  });

  test("s1: the longest hold saved is the mode's clear /A/, not the engine's fry and bridged gaps", async ({ page }) => {
    await boot(page);
    await open(page, "s1-vocal-fry");
    await sing(page, "fryClear", 16500);
    const best = await page.evaluate(() => window.VTApp.getState().modeInstance?.state?.viz?.best || 0);
    // Precondition: the mode measured clear holds, and none of them past 3.4 s (tests/exercise-viz-pitch.spec.js)
    expect(best, "precondition: a clear hold was measured").toBeGreaterThanOrEqual(2);
    expect(best).toBeLessThan(3.4);
    // What the learner sees before saving is already the mode's number
    expect(Number((await form(page)).maxHold.value)).toBeCloseTo(best, 1);
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#score-result")).toBeVisible();
    const s = await saved(page, "s1-vocal-fry");
    // Wrong (main): 12 s saved, from the engine's voicing
    expect(Number(s.take.metrics.maxHold)).toBeLessThanOrEqual(3.5);
    expect(Number(s.take.metrics.maxHold)).toBeCloseTo(best, 1);
    expect(s.take.ratedBy?.maxHold).toBe("mode");
    // The hold log, which the best-hold stat and the Pro trend read, holds the same number
    expect(s.holds.length).toBeGreaterThanOrEqual(1);
    expect(Math.max(...s.holds.map((h) => Number(h.seconds)))).toBeLessThanOrEqual(3.5);
  });

  test("no 'new record' banner for seconds held", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => {
      for (let i = 0; i < 25; i++) window.VTStorage.saveExerciseResult("s4-lip-trills", { score: 7, durationSec: 60, metrics: {} });
      window.VTStorage.addHoldLog(9.4);
    });
    const moment = await page.evaluate(() => window.VTValuePulse.suggestUpgradeMoment(window.VTValuePulse.compute(), { pro: false }));
    // Wrong (main): { id: "hold_pr", ... } for a 9.4 s hold
    expect(moment?.id ?? null).toBe(null);
    // And no text for it is left to show if something asks for it by name
    expect(await page.evaluate(() => window.VTI18n.t("value.moment.hold_pr"))).toBe("value.moment.hold_pr");
  });
});
