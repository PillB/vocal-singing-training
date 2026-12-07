// Temporary CI probe for tests/session-sets.spec.js "Escape closes it and gives the focus back" (nightly
// 47357818592, macOS WebKit): after Escape, a click on "Rutinas por objetivo" left the picker closed and
// the page 91 px lower. This records every scroll, focus, pointer event and change of the sheet's
// `hidden`, with the caller's stack, on the runner where it happened.
const { test, expect } = require("@playwright/test");
const { scrollLog } = require("./scroll-log");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
test.use({ timezoneId: "America/Lima", locale: "es-PE" });

test("probe: reopen the goal picker after Escape", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-09-23T10:00:00-05:00") });
  await page.addInitScript(() => {
    localStorage.setItem("vt_tour_v1", "1");
    localStorage.setItem("vt_lang", "es");
    sessionStorage.setItem("vt_e2e", "1");
    sessionStorage.setItem("vt_sets_e2e", "1");
    if (!sessionStorage.getItem("vt_seeded")) {
      sessionStorage.setItem("vt_seeded", "1");
      localStorage.setItem("vt_settings_v1", JSON.stringify({ lastTab: "vocal" }));
      const days = {};
      for (const k of ["2026-09-20", "2026-09-21", "2026-09-22"]) days[k] = { sec: 240, n: 2, ex: ["s4-lip-trills"] };
      localStorage.setItem("vt_days_v1", JSON.stringify({ v: 1, days, rest: { bank: 1, earnedAt: 0, used: [] }, backfilled: true }));
    }
  });
  await page.addInitScript(scrollLog);
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const sheet = document.getElementById("sets-sheet");
      const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "hidden");
      Object.defineProperty(sheet, "hidden", {
        get() { return desc.get.call(this); },
        set(v) {
          window.__scrollLog.push({ kind: "sheet.hidden=" + v, y: Math.round(scrollY), at: (new Error().stack || "").split("\n").slice(1, 6).map((s) => s.trim().replace(/https?:\/\/[^/]+/, "")).join(" < ") });
          desc.set.call(this, v);
        }
      });
    });
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTLoop && !!window.VTDays && !!window.VTSets);
  await page.clock.runFor(500);
  const more = page.locator("#btn-more-ways");
  if ((await more.getAttribute("aria-expanded")) === "false") await more.click();
  await page.locator("#btn-sets").click();
  await expect(page.locator("#sets-sheet")).toBeVisible();
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
  await expect(page.locator("#sets-close")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#sets-sheet")).toBeHidden();
  await expect(page.locator("#btn-sets")).toBeFocused();
  await page.evaluate(() => { window.__scrollLog.length = 0; });
  const before = await page.evaluate(() => ({ y: Math.round(scrollY), box: (() => { const b = document.getElementById("btn-sets").getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; })() }));
  await page.locator("#btn-sets").click();
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => ({ y: Math.round(scrollY), open: !document.getElementById("sets-sheet").hidden, log: window.__scrollLog }));
  console.log(`PROBE open=${after.open} y ${before.y}->${after.y} btn=${JSON.stringify(before.box)} ${after.open && after.y === before.y ? "" : JSON.stringify(after.log.slice(0, 80))}`);
});

// The mechanism, forced: on a window too short to show the button, Playwright must scroll before it
// clicks. With the page's `scroll-behavior: smooth`, does the click land where the button was?
for (const centred of [false, true]) {
  test(`probe: a click Playwright must scroll to (${centred ? "centred first, instantly" : "as the test clicks"})`, async ({ page }) => {
    await page.clock.install({ time: new Date("2026-09-23T10:00:00-05:00") });
    await page.addInitScript(() => {
      localStorage.setItem("vt_tour_v1", "1");
      localStorage.setItem("vt_lang", "es");
      sessionStorage.setItem("vt_e2e", "1");
      sessionStorage.setItem("vt_sets_e2e", "1");
      localStorage.setItem("vt_settings_v1", JSON.stringify({ lastTab: "vocal" }));
      const days = {};
      for (const k of ["2026-09-20", "2026-09-21", "2026-09-22"]) days[k] = { sec: 240, n: 2, ex: ["s4-lip-trills"] };
      localStorage.setItem("vt_days_v1", JSON.stringify({ v: 1, days, rest: { bank: 1, earnedAt: 0, used: [] }, backfilled: true }));
    });
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.VTApp && !!window.VTLoop && !!window.VTDays && !!window.VTSets);
    await page.clock.runFor(500);
    const more = page.locator("#btn-more-ways");
    if ((await more.getAttribute("aria-expanded")) === "false") await more.click();
    const top = await page.evaluate(() => Math.round(document.getElementById("btn-sets").getBoundingClientRect().top));
    await page.setViewportSize({ width: 1280, height: Math.max(200, top - 10) });
    if (centred) {
      await page.locator("#btn-sets").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    }
    await page.locator("#btn-sets").click();
    await page.waitForTimeout(600);
    const open = await page.evaluate(() => !document.getElementById("sets-sheet").hidden);
    console.log(`PROBE ${centred ? "centred" : "plain"} open=${open} y=${await page.evaluate(() => Math.round(scrollY))}`);
  });
}
