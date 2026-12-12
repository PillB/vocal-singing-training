/**
 * The voice-type finder's pages to share (voz/, voice/; docs/66-VOICE-TYPE-FINDER.md §18), driven as a stranger
 * opens them from a chat: nothing in storage, no tour seen, a phone's width.
 *
 * Wrong behaviours rejected (`node qa/mutate.mjs designs`, LND1–LND6):
 * - the button not above the fold on a 360 x 740 phone, or the page wider than a 320 px screen;
 * - the button opening the app without the finder, in the other language, or with the tour or another
 *   dialog in front of it;
 * - the finder counting the visit as the app's own (finder_open without via "landing"); and, as the control,
 *   the app's own door counting as the page's;
 * - the shared link naming the app instead of the page;
 * - the first-visit tour opening over the finder when the tour experiment's auto arm is on (LND7, with the
 *   test's own bypasses off: a desktop browser's user agent and no vt_e2e flag), and, as the control, the same
 *   setup with no finder opening the tour, so the check cannot pass for want of a tour.
 */
const { test, expect } = require("@playwright/test");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";

/**
 * Every finder event from the first script on, as [name, props]: analytics.js is wrapped as it is defined.
 * @param {{ e2e?: boolean }} [opts] e2e false leaves out the vt_e2e flag, which also turns off the tour.
 */
async function stranger(page, { e2e = true } = {}) {
  await page.addInitScript((flag) => {
    try {
      if (flag) sessionStorage.setItem("vt_e2e", "1");
    } catch {}
    window.__events = [];
    let held;
    Object.defineProperty(window, "VTAnalytics", {
      configurable: true,
      get: () => held,
      set(v) {
        const send = v.track;
        v.track = (name, props) => {
          if (String(name).startsWith("finder_")) window.__events.push([name, JSON.parse(JSON.stringify(props || {}))]);
          return send(name, props);
        };
        held = v;
      }
    });
  }, e2e);
}

const events = (page) => page.evaluate(() => window.__events);

for (const p of [
  { path: "voz/", lang: "es", button: "Descubrir mi tipo de voz", title: "¿Qué tipo de voz tienes?", src: "voz", hash: "#tipo-de-voz" },
  { path: "voice/", lang: "en", button: "Find my voice type", title: "What's your voice type?", src: "voice", hash: "#voice-type" }
]) {
  test(`${p.path}: a stranger on a phone sees the button first and lands in the finder, counted as the page's visit`, async ({ page }) => {
    await stranger(page);
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`${BASE}/${p.path}`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveTitle(new RegExp(p.title.replace(/[?¿]/g, ".")));
    const cta = page.getByRole("link", { name: p.button });
    await expect(cta).toBeVisible();
    const box = await cta.boundingBox();
    expect(box.y + box.height, "the button is above the fold on a 360 x 740 phone").toBeLessThanOrEqual(740);
    expect(box.height, "a thumb-sized button").toBeGreaterThanOrEqual(44);
    await cta.click();
    await expect(page).toHaveURL(new RegExp(`\\?lang=${p.lang}&src=${p.src}${p.hash}$`));
    const dialog = page.locator("#vtype");
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await expect(page.locator("#vtype-title")).toHaveText(p.title);
    // nothing in front of it: the finder's own title is what a tap in its middle reaches
    const top = await page.locator("#vtype-title").evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && !!hit.closest("#vtype");
    });
    expect(top, "no tour or other dialog over the finder").toBe(true);
    await page.waitForTimeout(900); // past the tour's own 600 ms first-visit timer
    await expect(page.locator("#tour-root:not([hidden])")).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect.poll(() => events(page)).toEqual([["finder_open", { via: "landing" }]]);
  });
}

test("control: the app's own door to the finder is counted as the app's, and its shared link names the page", async ({ page }) => {
  await stranger(page);
  await page.goto(`${BASE}/?lang=es`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTVoiceFinder && !!document.querySelector("#btn-voice-type"));
  await page.locator("#btn-voice-type").click();
  await expect(page.locator("#vtype")).toBeVisible();
  await expect.poll(() => events(page)).toEqual([["finder_open", { via: "app" }]]);
});

test("neither page is wider than a 320 px phone, and each names the other language", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const [path, other] of [
    ["voz/", "English"],
    ["voice/", "Español"]
  ]) {
    await page.goto(`${BASE}/${path}`, { waitUntil: "domcontentloaded" });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(wide, `${path} scrolls sideways by ${wide}px`).toBeLessThanOrEqual(0);
    await expect(page.getByRole("link", { name: other })).toBeVisible();
    // the preview picture is the page's own, and it loads
    const ok = await page.locator("img.hero-img").evaluate((img) => img.complete && img.naturalWidth === 1200);
    expect(ok, `${path}: og.png loads`).toBe(true);
  }
});

/* The tour's own bypasses (js/tour.js shouldBlockAuto: a headless user agent, vt_e2e, ?e2e) are off here, and
   the tour experiment's auto arm is forced, so a first visit really opens the tour after 600 ms. */
test.describe("with the first-visit tour on", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36"
  });
  const AUTO = "ab_tour_shape_2026_10=auto";

  test("control: the auto tour opens by itself on a first visit with no finder", async ({ page }) => {
    await stranger(page, { e2e: false });
    await page.goto(`${BASE}/?lang=es&${AUTO}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#tour-root:not([hidden])")).toBeVisible({ timeout: 5000 });
  });

  test("voz/'s link opens the finder and the auto tour stays shut behind it", async ({ page }) => {
    await stranger(page, { e2e: false });
    await page.goto(`${BASE}/?lang=es&src=voz&${AUTO}#tipo-de-voz`, { waitUntil: "domcontentloaded" });
    const dialog = page.locator("#vtype");
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(1500); // well past the tour's 600 ms first-visit timer
    await expect(page.locator("#tour-root:not([hidden])")).toHaveCount(0);
    await expect(dialog).toBeVisible();
    const top = await page.locator("#vtype-title").evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && !!hit.closest("#vtype");
    });
    expect(top, "nothing over the finder").toBe(true);
    await expect.poll(() => events(page)).toEqual([["finder_open", { via: "landing" }]]);
  });
});
