// Temporary CI probe for tests/session-sets.spec.js "Escape closes it and gives the focus back" (nightly
// 47357818592, macOS WebKit): after Escape, a click on "Rutinas por objetivo" left the picker closed and
// the page 91 px lower. This records every scroll, focus, pointer event and change of the sheet's
// `hidden`, with the caller's stack, on the runner where it happened.
const { test, expect } = require("@playwright/test");
const { scrollLog } = require("./scroll-log");
const { clickAtRest } = require("../helpers/e2e");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
test.use({ timezoneId: "America/Lima", locale: "es-PE" });

for (const how of ["locator.click", "clickAtRest", "mouse at centre"]) test(`probe: reopen the goal picker after Escape (${how})`, async ({ page }) => {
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
  if ((await more.getAttribute("aria-expanded")) === "false") await clickAtRest(more);
  await clickAtRest(page.locator("#btn-sets"));
  await expect(page.locator("#sets-sheet")).toBeVisible();
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
  await expect(page.locator("#sets-close")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#sets-sheet")).toBeHidden();
  await expect(page.locator("#btn-sets")).toBeFocused();
  await page.evaluate(() => { window.__scrollLog.length = 0; });
  const before = await page.evaluate(() => ({ y: Math.round(scrollY), box: (() => { const b = document.getElementById("btn-sets").getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; })() }));
  if (how === "clickAtRest") await clickAtRest(page.locator("#btn-sets"));
  else if (how === "mouse at centre") {
    // No scroll of Playwright's at all: the press goes where the button is
    const b = await page.locator("#btn-sets").boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  } else await page.locator("#btn-sets").click();
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => ({ y: Math.round(scrollY), open: !document.getElementById("sets-sheet").hidden, log: window.__scrollLog }));
  console.log(`PROBE[${how}] open=${after.open} y ${before.y}->${after.y} btn=${JSON.stringify(before.box)} ${after.open && after.y === before.y ? "" : JSON.stringify(after.log.slice(0, 80))}`);
});
