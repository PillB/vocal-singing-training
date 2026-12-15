/**
 * The rest suggestion after a long stretch of voice (js/voice-use.js) in the real page.
 *
 * Correct: a sung take (the synthetic 220 Hz microphone) adds voiced time to this profile's bag; once the stretch
 * passes 15 minutes the learner is told, and the words stay on the take's card after Stop, readable at phone width.
 * Wrong behaviours rejected:
 * - nothing counted: the engine never reports the voice it hears (the bag stays empty after a sung take);
 * - a silent microphone counted as voice (the control take adds nothing);
 * - the note only in a toast, which the Stop's own summary toast replaces in the same moment (the card is empty);
 * - the note cut or off screen at 360 px.
 */
const { test, expect } = require("@playwright/test");
const { boot, openExercise, startPractice } = require("./helpers/e2e");

const KEY = "vt_voice_use_v1";

async function take(page, ms) {
  await startPractice(page);
  await page.waitForTimeout(ms); // wall time on purpose: the engine counts the voice the microphone delivers in it
  await page.locator("#btn-practice-stop").click();
}

const bag = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "null"), KEY);

test("a sung take adds voiced time; a silent one adds none", async ({ page }) => {
  await boot(page, { lang: "es", mic: "tone" });
  await openExercise(page, "v1-diction");
  await take(page, 2500);
  const sung = await bag(page);
  expect(sung, "the take left a bag").not.toBeNull();
  expect(sung.daySec, `voiced seconds after 2,5 s of tone: ${sung.daySec}`).toBeGreaterThan(1);
  expect(sung.daySec).toBeLessThan(3.5);

  const quiet = await page.context().newPage();
  await boot(quiet, { lang: "es", mic: "silent" });
  await quiet.evaluate((k) => localStorage.removeItem(k), KEY);
  await openExercise(quiet, "v1-diction");
  await take(quiet, 2000);
  const none = await bag(quiet);
  expect(none ? none.daySec : 0, "a silent microphone is not voice").toBe(0);
});

for (const vp of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  test(`${vp.width}px: past 15 minutes the note stays on the take's card after Stop`, async ({ page }) => {
    await page.setViewportSize(vp);
    await boot(page, { lang: "es", mic: "tone" });
    // Fourteen minutes and 59 seconds already in this stretch, the last voice a moment ago.
    await page.evaluate((k) => {
      localStorage.setItem(k, JSON.stringify({ v: 1, day: window.VTDays.dayKey(), daySec: 899, blockSec: 899, lastVoiceAt: Date.now(), nudged: false }));
      window.VTVoiceUse.reset();
      sessionStorage.removeItem("vt_e2e"); // toasts on
    }, KEY);
    await openExercise(page, "v1-diction");
    await expect(page.locator("#rate-rest"), "no note before the take").toBeHidden();
    await take(page, 2500);
    const note = page.locator("#rate-rest");
    await expect(note).toBeVisible();
    await expect(note).toContainText("unos 15 minutos desde tu última pausa larga");
    const box = await note.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, cut: el.scrollWidth > el.clientWidth + 1 };
    });
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(vp.width);
    expect(box.cut, "the note wraps, it is not cut").toBe(false);
    const after = await bag(page);
    expect(after.nudged, "told once for this stretch").toBe(true);

    // The next take goes live: the old take's note leaves the card.
    await startPractice(page);
    await expect(note).toBeHidden();
    await page.locator("#btn-practice-stop").click();
  });
}
