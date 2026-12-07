/**
 * The browser's own reading of the manifest: Chromium parses it (DevTools
 * protocol Page.getAppManifest) and lists every property it ignored. The
 * oracle is the browser, not a copy of the rules: a manifest that is valid JSON
 * but that Chromium refuses in part (a start_url on another origin, a display
 * that is not a string, an icon with no valid size) fails here and not in the
 * Node test.
 *
 * Not used as an oracle: Page.getInstallabilityErrors. The Chromium this suite
 * runs reports no error for a page with no manifest at all (privacy.html, tried
 * 2026-12-07), so an empty list there cannot tell a good manifest from none.
 *
 * Wrong behaviour rejected (gap 15): main at 1421c88 has no manifest, so an
 * Android learner cannot install the app and an iPhone learner's Home Screen
 * icon opens a browser tab, which shares Safari's 7-day storage rule.
 */
const { test, expect } = require("@playwright/test");
const { boot } = require("./helpers/e2e");

/** Chromium's reading of the page's manifest: its address, what it ignored, and the scope it settled on. */
async function chromiumReads(page) {
  const cdp = await page.context().newCDPSession(page);
  const m = await cdp.send("Page.getAppManifest");
  await cdp.detach();
  return { url: m.url, errors: m.errors.map((e) => e.message), scope: m.parsed?.scope, data: m.data ? JSON.parse(m.data) : null };
}

test("Chromium reads the manifest and ignores none of it", async ({ page }) => {
  await boot(page);
  await expect(page.locator("#start-panel")).toBeVisible();
  const read = await chromiumReads(page);
  expect(read.url, "a manifest is linked").toMatch(/\/manifest\.webmanifest$/);
  expect(read.errors, "Chromium's parser ignored nothing").toEqual([]);
  expect(read.scope, "the scope is the app's folder").toBe(new URL("./", page.url()).href);
  expect(read.data.display).toBe("standalone");
});

test("control: the same reading does report a manifest Chromium ignores in part", async ({ page }) => {
  await page.route("**/manifest.webmanifest", (r) =>
    r.fulfill({ contentType: "application/manifest+json", body: JSON.stringify({ display: 5, start_url: "https://other.example/", icons: [{ src: "x.png", sizes: "big" }] }) })
  );
  await boot(page);
  const read = await chromiumReads(page);
  expect(read.errors.join(" | ")).toMatch(/start_url/);
  expect(read.errors.join(" | ")).toMatch(/display/);
  expect(read.errors.join(" | ")).toMatch(/icon/);
});

test("every icon the manifest names is served as a PNG", async ({ page, request }) => {
  await boot(page);
  const res = await request.get("/manifest.webmanifest");
  expect(res.status()).toBe(200);
  const manifest = await res.json();
  for (const icon of manifest.icons) {
    const r = await request.get(new URL(icon.src, page.url()).href);
    expect(r.status(), icon.src).toBe(200);
    expect(r.headers()["content-type"], icon.src).toMatch(/image\/png/);
  }
});
