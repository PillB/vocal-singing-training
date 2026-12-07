/**
 * The browser's own reading of the manifest: Chromium parses it (DevTools
 * protocol Page.getAppManifest) and judges whether the page can be installed
 * (Page.getInstallabilityErrors). The oracle is the browser, not a copy of the
 * rules: a manifest that is valid JSON but that Chromium refuses (an icon it
 * cannot fetch, a scope it does not accept) fails here and not in the Node test.
 *
 * Wrong behaviour rejected (gap 15): main at 1421c88 has no manifest, so the
 * browser reports "no-manifest" and an Android learner cannot install the app.
 */
const { test, expect } = require("@playwright/test");
const { boot } = require("./helpers/e2e");

test("Chromium reads the manifest with no errors and finds the app installable", async ({ page }) => {
  await boot(page);
  await expect(page.locator("#start-panel")).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const manifest = await cdp.send("Page.getAppManifest");
  expect(manifest.url, "a manifest is linked").toMatch(/manifest\.webmanifest$/);
  expect(manifest.errors, "Chromium's parser reports nothing").toEqual([]);
  const parsed = manifest.parsed || JSON.parse(manifest.data || "{}");
  expect(parsed.display ?? JSON.parse(manifest.data).display).toBe("standalone");
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  expect(installabilityErrors.map((e) => e.errorId), "nothing stops installing").toEqual([]);
  // Control: the same check on a page with no manifest does report it
  await page.goto("/privacy.html");
  const none = await cdp.send("Page.getInstallabilityErrors");
  expect(none.installabilityErrors.map((e) => e.errorId)).toContain("no-manifest");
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
