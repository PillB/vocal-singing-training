// @ts-check
/**
 * The class-2 lesson frame shared by s29–s35 (js/modes/class-kit.js) and the
 * app wiring around it: a mode that sounds its own reference starts without a
 * "the piano could not start" toast; the four steps advance only once the
 * lesson is live; the effort answer given inside the lesson reaches the rating
 * form, is never answered by the one-tap rating, and never moves the score.
 * Each test models the wrong behaviour it guards against (qa/mutants/class-kit.mjs).
 */
const { test, expect } = require("@playwright/test");
const { boot, openExercise, startPractice, stopPractice } = require("./helpers/e2e");

/** Credit the take with 20 s of practice: a rating needs 15 s (canSaveRatedTake). */
async function creditTake(page) {
  await page.evaluate(() => {
    const sp = window.VTApp.getState().sessionPractice;
    sp.everStarted = true;
    sp.accumulatedMs = Math.max(sp.accumulatedMs || 0, 20000);
  });
}

/** Every toast the page shows, in order (window.__toasts). */
async function watchToasts(page) {
  await page.addInitScript(() => {
    // Toasts are quiet under automation unless vt_debug is on (js/app.js toast)
    sessionStorage.setItem("vt_debug", "1");
    window.__toasts = [];
    const hook = () => {
      const t = document.getElementById("toast");
      if (!t) return;
      new MutationObserver(() => {
        const s = (t.textContent || "").trim();
        if (s && window.__toasts[window.__toasts.length - 1] !== s) window.__toasts.push(s);
      }).observe(t, { attributes: true, childList: true, characterData: true, subtree: true });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hook);
    else hook();
  });
}

async function liveToast(page) {
  await page.waitForFunction(() => (window.__toasts || []).some((s) => /^(En vivo|Live) · |piano/i.test(s)), null, { timeout: 8000 });
  return page.evaluate(() => window.__toasts.slice());
}

test.describe("class lessons: the shared frame", () => {
  test("own reference: Start with the piano on says live, not 'the piano could not start'", async ({ page }) => {
    await watchToasts(page);
    await boot(page, { lang: "es" });
    for (const id of ["s28-vocal-function", "s29-m-scale", "s31-melody-memory"]) {
      await openExercise(page, id);
      await expect(page.locator("#chk-auto-piano")).toBeChecked();
      await page.evaluate(() => (window.__toasts.length = 0));
      await startPractice(page);
      const toasts = await liveToast(page);
      expect(toasts.join(" | "), id).not.toMatch(/No se pudo iniciar el piano/);
      expect(toasts.some((s) => /^En vivo · /.test(s)), `${id}: ${toasts.join(" | ")}`).toBe(true);
      // The piano is ready for the lesson's own demo: its context runs
      expect(await page.evaluate(() => window.VTPiano?.ctx?.state)).toBe("running");
      await stopPractice(page);
    }
  });

  test("four steps: Next waits for the lesson to go live, then walks listen → together → on your own → how was it", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    const pills = page.locator("#mode-hud .cls-stage");
    await expect(pills).toHaveCount(4);
    await expect(pills).toHaveText(["1Escucha", "2Juntos", "3Tú solo", "4¿Cómo fue?"]);
    // Before Start the lesson is not live: Next is hidden and a click does nothing
    await expect(page.locator("#mode-hud [data-cls-next]")).toBeHidden();
    await page.evaluate(() => document.querySelector("#mode-hud [data-cls-next]")?.click());
    await expect(pills.nth(0)).toHaveAttribute("aria-current", "step");
    await expect(page.locator("#mode-hud [data-cls-rate]")).toBeHidden();
    await startPractice(page);
    const next = page.locator("#mode-hud [data-cls-next]");
    await expect(next).toBeVisible();
    for (const i of [1, 2, 3]) {
      await next.click();
      await expect(pills.nth(i)).toHaveAttribute("aria-current", "step");
      await expect(pills.nth(i - 1)).toHaveClass(/is-done/);
    }
    // The last step has no Next, and shows the effort question
    await expect(next).toBeHidden();
    await expect(page.locator("#mode-hud [data-cls-rate]")).toBeVisible();
    await expect(page.locator("#mode-hud [data-cls-effort]")).toHaveCount(11);
    await stopPractice(page);
  });

  test("effort answer: carried to the rating form, kept by the one-tap rating, never scored", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    await startPractice(page);
    const next = page.locator("#mode-hud [data-cls-next]");
    for (let i = 0; i < 3; i++) await next.click();
    await page.locator('#mode-hud [data-cls-effort="7"]').click();
    await expect(page.locator('#mode-hud [data-cls-effort="7"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#mode-hud [data-cls-advice]")).toContainText("Mucho esfuerzo");
    await page.locator('#mode-hud [data-cls-flag="pain"]').check();
    await expect(page.locator("#mode-hud [data-cls-advice]")).toContainText("Para por hoy");
    await stopPractice(page);
    await creditTake(page);
    const effort = page.locator('#metrics-form select[name="effort"]');
    await expect(effort).toHaveValue("7");
    // The learner's own 1–5 rating stays theirs: not marked as measured
    expect(await page.locator('#metrics-form input[name="evenHum"]').getAttribute("data-measured")).toBeNull();
    // The one-tap rating answers the slider, never the effort list
    await page.locator('.rate-btn[data-feel="easy"]').first().click();
    await expect(effort).toHaveValue("7");
    await expect(page.locator('#metrics-form input[name="evenHum"]')).toHaveValue("5");
    // The score card lists the effort as an answer that is not scored
    const row = page.locator(".breakdown li", { hasText: "Esfuerzo que sentiste" });
    await expect(row).toContainText("Tu respuesta: 7/10 · no puntúa");
    await expect(row.locator("strong")).toHaveText("—");
  });

  test("effort answer: left unanswered, the one-tap rating does not answer it for the learner", async ({ page }) => {
    await boot(page, { lang: "en" });
    await openExercise(page, "s30-m-to-ma");
    await startPractice(page);
    await stopPractice(page);
    await creditTake(page);
    const effort = page.locator('#metrics-form select[name="effort"]');
    await expect(effort).toHaveValue("");
    await page.locator('.rate-btn[data-feel="hard"]').first().click();
    await expect(effort).toHaveValue("");
    await expect(page.locator(".breakdown li", { hasText: "Effort you felt" })).toContainText("Not answered · not scored");
  });
});
