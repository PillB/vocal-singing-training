/**
 * What using the live app by hand showed on 2026-12-25 (docs/80-UX-WALKTHROUGH.md), each as what the person sees.
 * Wrong behaviour each test turns red on: qa/mutants/walkthrough.mjs, WALK1 to WALK13.
 * The note about taking turns: tests/noise-bleed.spec.js. The address move: tests/origin-move.spec.js, MV7.
 */
const { test, expect } = require("@playwright/test");
const { boot, clickAtRest, openExercise } = require("./helpers/e2e");

const PHONE = { width: 412, height: 839 };
const SMALL = { width: 360, height: 640 };
const box = (page, sel) => page.locator(sel).evaluate((e) => {
  const { left, top, right, bottom } = e.getBoundingClientRect();
  return { left, top, right, bottom };
});
const meet = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

test("on a small phone the note lanes keep a readable height during a take", async ({ page }) => {
  await page.setViewportSize(SMALL);
  await boot(page, { mic: "tone" });
  await openExercise(page, "s1-vocal-fry");
  await page.locator("#btn-practice-start").click();
  await expect(page.locator("#btn-practice-stop")).toBeVisible({ timeout: 12000 });
  const seen = async () => (await box(page, "#hud-bottom-rail")).top - (await box(page, "#pitch-block")).top;
  await expect.poll(seen, { timeout: 5000 }).toBeGreaterThanOrEqual(100);
  // Detener did not pay for it
  expect((await box(page, "#btn-practice-stop")).bottom).toBeLessThanOrEqual(SMALL.height);
});

for (const lang of ["es", "en"]) test(`the page-layout menu's words end before its arrow on a phone (${lang})`, async ({ page }) => {
  await page.setViewportSize(SMALL);
  await boot(page, { mic: "silent", lang });
  for (const value of ["a", "b"]) {
    const room = await page.locator("#site-version").evaluate((s, v) => {
      s.value = v;
      const c = getComputedStyle(s);
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
      const word = ctx.measureText(s.selectedOptions[0].textContent.trim()).width;
      // The arrow's left edge: 1rem and its own 0.3rem from the right
      return s.clientWidth - parseFloat(c.paddingLeft) - word - 1.3 * 16;
    }, value);
    expect(room, `px between the word and the arrow, design ${value}`).toBeGreaterThanOrEqual(2);
  }
});

test("after Stop, with a picture's review on the screen, a button leads to the question below it and goes once it is answered", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await boot(page, { mic: "tone" });
  const jump = page.locator("#btn-rate-jump");
  await openExercise(page, "s4-lip-trills");
  await expect(jump).toBeHidden();
  await page.locator("#btn-practice-start").click();
  await expect(page.locator("#btn-practice-stop")).toBeVisible({ timeout: 12000 });
  await expect(jump).toBeHidden();
  await page.waitForTimeout(1500);
  await page.locator("#btn-practice-stop").click();
  const answers = page.locator(".rate-row");
  await expect(jump).toBeVisible({ timeout: 5000 });
  // The precondition: the answers really are out of sight
  expect((await box(page, ".rate-row")).bottom).toBeGreaterThan(PHONE.height);
  await jump.click();
  await expect(answers).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#rate-q")).toBeFocused();
  await expect(jump).toBeHidden();
  // A new take leaves nothing of it
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(jump).toBeVisible();
  await page.locator("#btn-practice-start").click();
  await expect(page.locator("#btn-practice-stop")).toBeVisible({ timeout: 12000 });
  await expect(jump).toBeHidden();
});

test("the sentence stays while the lanes keep 110 px, and gives way at 90", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, { mic: "tone" });
  await openExercise(page, "s3-song-stanzas");
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => !!window.VTApp.getState().practiceLive), { timeout: 12000 }).toBe(true);
  // The top rail grows during a take when its words wrap; here by as much as leaves the lanes `px`, whatever the font
  const leave = (px) => page.evaluate(async (want) => {
    const rail = document.getElementById("hud-top-rail");
    const lanes = () => document.getElementById("hud-bottom-rail").getBoundingClientRect().top
      - document.getElementById("pitch-block").getBoundingClientRect().top;
    const row = rail.appendChild(document.createElement("div"));
    row.style.cssText = `flex: 0 0 auto; width: 100%; height: ${lanes() - want}px`;
    await new Promise((done) => setTimeout(done, 400));
    return { lanes: Math.round(lanes()), relief: document.getElementById("highway-stage").getAttribute("data-relief") };
  }, px);
  const readable = await leave(110);
  expect(readable.lanes, "control: the rail took the room").toBeLessThan(118);
  expect(readable.relief, "nothing is taken from a reader whose lanes can be read").toBeNull();
  expect((await leave(90)).relief, "squeezed, the sentence gives its lines").toBe("cue");
});

test("a take too short to save is told so once, beside the answers", async ({ page }) => {
  await page.setViewportSize(SMALL);
  await boot(page, { mic: "tone" });
  await openExercise(page, "v2-volume");
  await page.locator("#btn-practice-start").click();
  await expect(page.locator("#btn-practice-stop")).toBeVisible({ timeout: 12000 });
  await page.waitForTimeout(1500);
  await page.locator("#btn-practice-stop").click();
  await clickAtRest(page.locator("#btn-rate-jump"));
  await page.evaluate(() => {
    // e2e mode keeps toasts quiet: without this the toast could never show and the test could not fail
    sessionStorage.setItem("vt_debug", "1");
    document.getElementById("toast").classList.remove("show");
    document.getElementById("toast").textContent = "";
  });
  await page.locator('.rate-btn[data-feel="ok"]').click();
  await expect(page.locator("#rate-note")).toHaveText(/^Faltan \d+ s para que cuente como práctica: sigue un poco más\.$/);
  await expect(page.locator("#toast")).toBeEmpty();
});

test("on Historial no two cards touch", async ({ page }) => {
  await boot(page, { mic: "silent" });
  await page.locator("#btn-history").click();
  await expect(page.locator("#pc-entry")).toBeVisible();
  const gaps = await page.locator("#view-history").evaluate((v) => {
    const cards = [...v.children].filter((e) => e.classList.contains("card") && e.offsetParent);
    return cards.slice(1).map((c, i) => Math.round(c.getBoundingClientRect().top - cards[i].getBoundingClientRect().bottom));
  });
  expect(gaps.length, "control: there are cards to compare").toBeGreaterThan(0);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(8);
});

test("a message about signing in does not lie on the sign-in dialog's own words", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await boot(page, { mic: "silent" });
  await page.evaluate(() => {
    // Toasts are not drawn in an automated page unless asked for
    sessionStorage.setItem("vt_debug", "1");
    const d = document.createElement("div");
    d.id = "fixture";
    d.setAttribute("role", "dialog");
    d.style.cssText = "position:fixed;inset:10px 10px auto;z-index:200;background:#123;padding:16px";
    d.innerHTML = '<h2>Guarda tu progreso</h2><p id="fixture-text">Crear tu cuenta es gratis e incluye 7 días de Pro sin tarjeta. El mismo botón sirve si ya tienes cuenta.</p>';
    document.body.append(d);
    window.VTToast("Entra o crea tu cuenta gratis para empezar la prueba");
  });
  await expect(page.locator("#toast")).toHaveClass(/show/);
  // Where it stands once its entrance (0.25 s) has ended: on its way in it is above the dialog
  await page.waitForTimeout(500);
  expect(meet(await box(page, "#toast"), await box(page, "#fixture-text")), "the message over the dialog's sentence").toBe(false);
  await expect(page.locator("#toast")).not.toHaveClass(/toast-quiet/);
});

test("Google's button stands in a light frame, so the browser paints no white box round it", async ({ page }) => {
  await boot(page, { mic: "silent" });
  expect(await page.locator("#account-google").evaluate((e) => getComputedStyle(e).colorScheme)).toBe("light");
});

test("a Spanish page names the notes in Spanish under the lanes and in the corner; an English one in letters", async ({ page }) => {
  await boot(page, { mic: "silent" });
  await openExercise(page, "s9-pitch-match");
  const names = await page.evaluate(() => {
    const f = window.VTPitchUtils.noteNameIn;
    return [["C4", true], ["C#4", true], ["Bb3", true], ["—", true], ["F", true], ["C4", false], ["A-1", true]].map(([n, es]) => f(n, es));
  });
  expect(names).toEqual(["Do4", "Do♯4", "La♯3", "—", "F", "C4", "La-1"]);
});

test("an address that does not exist gets a page with a way back, in both languages, at any depth", async ({ page, baseURL }) => {
  const { readFileSync } = require("node:fs");
  const { join } = require("node:path");
  const html = readFileSync(join(__dirname, "..", "404.html"), "utf8");
  await page.route("**/a/b/typo", (r) => r.fulfill({ status: 404, contentType: "text/html", body: html }));
  await page.goto(new URL("/a/b/typo", baseURL || process.env.BASE_URL || "http://127.0.0.1:8765").href);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Esta página no existe");
  await expect(page.locator("[lang=en] h2")).toHaveText("This page doesn’t exist");
  const hrefs = await page.locator("a").evaluateAll((a) => a.map((e) => new URL(e.href).pathname));
  expect(new Set(hrefs)).toEqual(new Set(["/", "/guide"]));
  await page.getByRole("link", { name: "Ir a practicar" }).click();
  await expect(page.locator("#start-panel")).toBeVisible();
});
