/**
 * Defects the random explorer (qa/explore) found, each as the shortest path a
 * person takes to it. docs/79-IMPROVEMENT-LOOP.md has the rounds.
 */
const { test, expect } = require("@playwright/test");
const { boot, openExercise } = require("./helpers/e2e");
const { useVoice } = require("./helpers/voice");

const focusPlace = (page, dialog) =>
  page.evaluate((sel) => {
    const d = document.querySelector(sel);
    return { open: !d.hidden, inside: d.contains(document.activeElement), on: document.activeElement?.id || document.activeElement?.tagName };
  }, dialog);

test("starting the trial from the plans keeps the keyboard in the dialog, and Enter again does not close it", async ({ page }) => {
  await boot(page, { mic: "silent" });
  await page.locator("#btn-pricing").click();
  const start = page.locator("#btn-start-trial");
  await expect(start).toBeVisible();
  await start.focus();
  await page.keyboard.press("Enter");
  // The precondition: the press took its own button away (else there is nothing to lose focus from)
  await expect(start).toBeHidden({ timeout: 5000 });
  await expect.poll(() => focusPlace(page, "#pricing-modal"), { timeout: 3000 }).toMatchObject({ open: true, inside: true });
  await page.keyboard.press("Enter");
  expect((await focusPlace(page, "#pricing-modal")).open).toBe(true);
  // From there Tab goes to a control of the dialog, not to the page behind it
  await page.keyboard.press("Tab");
  const at = await focusPlace(page, "#pricing-modal");
  expect(at.inside, `Tab went to ${at.on}`).toBe(true);
  expect(at.on).not.toBe("pricing-modal");
});

test("a take left halfway is let go whole: nothing loads its deleted recording", async ({ page }) => {
  const missing = [];
  page.on("console", (m) => {
    if (/ERR_FILE_NOT_FOUND/.test(m.text()) && m.location().url.startsWith("blob:")) missing.push(m.location().url);
  });
  await page.addInitScript(() => {
    window.__released = [];
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = (u) => { window.__released.push(u); revoke.call(URL, u); };
  });
  await boot(page, { mic: "tone" });
  await useVoice(page);
  await page.reload();
  await openExercise(page, "v5-neutral-ears");
  await page.locator("#btn-practice-start").click();
  await expect(page.locator("#btn-practice-stop")).toBeVisible({ timeout: 12000 });
  await page.waitForTimeout(600);
  await page.goBack();
  // The precondition: the recorder delivered a take and the app refused it
  await expect.poll(() => page.evaluate(() => window.__released.length), { timeout: 5000 }).toBeGreaterThan(0);
  const held = await page.evaluate(() => ({ url: window.VTApp.getState().practice.recUrl, released: window.__released }));
  expect(held.released, `the engine still points at a released take: ${held.url}`).not.toContain(held.url);
  await page.waitForTimeout(500);
  expect(missing).toEqual([]);
});
