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

// The HTML standard has a browser say nothing when a focused control goes away; Chromium sends "focusout" all the same.
for (const silent of [false, true]) test(`starting the trial from the plans keeps the keyboard in the dialog, and Enter again does not close it${silent ? ", where the browser does not say focus went" : ""}`, async ({ page }) => {
  if (silent) await page.addInitScript(() => window.addEventListener("focusout", (e) => { if (!e.relatedTarget) e.stopImmediatePropagation(); }, true));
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

test("a double click on Stop ends the take and starts no other; a later press of Start does", async ({ page }) => {
  await boot(page, { mic: "tone" });
  await useVoice(page);
  await page.reload();
  await openExercise(page, "v5-neutral-ears");
  const [start, stop] = [page.locator("#btn-practice-start"), page.locator("#btn-practice-stop")];
  await start.click();
  await expect(stop).toBeVisible({ timeout: 12000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    window.__pressed = [];
    document.addEventListener("click", (e) => window.__pressed.push(e.target.id), true);
  });
  await stop.dblclick();
  // The precondition: Start had taken Stop's place under the second press
  expect(await page.evaluate(() => window.__pressed)).toEqual(["btn-practice-stop", "btn-practice-start"]);
  await expect(page.locator("#playback-area audio")).toHaveCount(1);
  expect(await page.evaluate(() => window.VTApp.getState().practiceLive)).toBe(false);
  await page.waitForTimeout(600);
  await start.click();
  await expect(stop).toBeVisible({ timeout: 12000 });
});

test("a double click on Start starts the take and leaves it running", async ({ page }) => {
  await boot(page, { mic: "tone" });
  await useVoice(page);
  await page.reload();
  await openExercise(page, "v5-neutral-ears");
  await page.evaluate(() => {
    window.__pressed = [];
    document.addEventListener("click", (e) => window.__pressed.push(e.target.id), true);
  });
  const box = await page.locator("#btn-practice-start").boundingBox();
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2, { delay: 120 });
  // The precondition: Stop had taken Start's place under the second press
  expect(await page.evaluate(() => window.__pressed)).toEqual(["btn-practice-start", "btn-practice-stop"]);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.VTApp.getState().practiceLive)).toBe(true);
  await page.locator("#btn-practice-stop").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive)).toBe(false);
});

test("a double tap on Stop ends the take and starts no other, where the browser counts each tap as a first", async ({ page }) => {
  await boot(page, { mic: "tone" });
  await useVoice(page);
  await page.reload();
  await openExercise(page, "v5-neutral-ears");
  await page.locator("#btn-practice-start").click();
  await expect(page.locator("#btn-practice-stop")).toBeVisible({ timeout: 12000 });
  await page.waitForTimeout(800);
  const live = () => page.evaluate(() => !!(window.VTApp.getState().practiceStarting || window.VTApp.getState().practiceLive));
  const tap = (id) => page.evaluate((i) => {
    const el = document.getElementById(i);
    if (el.hidden || el.disabled) throw new Error(`${i} is not there to be tapped`);
    el.dispatchEvent(new PointerEvent("click", { bubbles: true, cancelable: true, detail: 1, pointerType: "touch" }));
  }, id);
  await tap("btn-practice-stop");
  await tap("btn-practice-start");
  expect(await live()).toBe(false);
  // The control: the same tap a moment later does start
  await page.waitForTimeout(600);
  await tap("btn-practice-start");
  expect(await live()).toBe(true);
});

test("a press meant for Stop that comes just after the clock ended the take starts no other", async ({ page }) => {
  await boot(page, { mic: "tone" });
  await useVoice(page);
  await page.reload();
  await openExercise(page, "v23-clear-speech");
  await page.locator("#btn-practice-start").click();
  await expect(page.locator("#btn-practice-stop")).toBeVisible({ timeout: 12000 });
  await page.waitForTimeout(800);
  const after = await page.evaluate(async () => {
    const state = window.VTApp.getState();
    if (!state.timer.running) throw new Error("this exercise has no step clock to run out");
    state.timer.endAt = performance.now();
    while (state.practiceLive) await new Promise((r) => setTimeout(r, 10));
    const start = document.getElementById("btn-practice-start");
    const offered = !start.hidden && !start.disabled;
    start.click();
    return { offered, starting: !!(state.practiceStarting || state.practiceLive) };
  });
  expect(after).toEqual({ offered: true, starting: false });
});

for (const [name, opener, dialog, width] of [
  ["the account panel", "#btn-account", "#account-modal", 390],
  ["the problem report", "footer button:has-text('Reportar')", "#vt-report-overlay", 360]
]) {
  test(`a double click on what opens ${name} leaves the keyboard inside it`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 740 : 844 });
    await boot(page, { mic: "silent" });
    await page.waitForFunction(() => !!window.VTFocusTrap && !!window.VTPracticeModes);
    await page.locator(opener).first().dblclick({ delay: 10 });
    await expect(page.locator(dialog)).toBeVisible();
    await page.waitForTimeout(300);
    const at = await focusPlace(page, dialog);
    expect(at.inside, `focus is on ${at.on}`).toBe(true);
  });
}

test("a press on the page behind the tour leaves the keyboard in its card", async ({ page }) => {
  await boot(page, { mic: "silent" });
  await page.locator("#btn-tour").click();
  const card = page.locator(".tour-card");
  await expect(card.locator(":focus")).toHaveCount(1);
  // A corner of the window the card does not cover
  const box = await card.boundingBox();
  const { width, height } = page.viewportSize();
  const spot = { x: box.x > 40 ? 5 : width - 5, y: box.y > 40 ? 5 : height - 5 };
  await page.evaluate(() => {
    window.__lost = 0;
    document.addEventListener("focusout", (e) => { if (!e.relatedTarget) window.__lost++; });
  });
  await page.mouse.click(spot.x, spot.y);
  // The precondition: the press did take focus away, and the tour is still open
  await expect.poll(() => page.evaluate(() => window.__lost)).toBeGreaterThan(0);
  await expect(card).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.querySelector(".tour-card").contains(document.activeElement))).toBe(true);
});
