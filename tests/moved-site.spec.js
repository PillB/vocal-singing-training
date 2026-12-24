// @ts-check
/**
 * The old address after the move, in a real browser (qa/build-moved-site.mjs, js/moved.js, docs/55
 * "After the move"). The forwarding site is built from this checkout and served at the real old
 * URL through request interception, so the browser runs it with the old origin, its own policy and
 * GitHub Pages' 404.html behaviour; the new address is intercepted too and only records arrivals.
 *
 * MF1 a page forwards to the same page on the new address with its query and anchor
 * MF2 the home forwards with ?from=old, so the new site offers to bring the practice
 * MF3 a path the app never had lands on 404.html and still forwards, path and query kept
 * MF4 without scripts the meta refresh still forwards to the same page
 * MF5 the bridge page does not forward: the new address opens it to bring the practice
 * MF6 no forwarder breaks its own policy (the script is the repository's own file)
 *
 * LIVE_MOVED=1 runs the same forwarding against the real GitHub Pages site and the real domain.
 */
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const OLD = "https://pillb.github.io/vocal-singing-training/";
const NEW = "https://arialto.com";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json" };

let site = "";

test.beforeAll(async () => {
  const { buildMovedSite } = await import("../qa/build-moved-site.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "moved-spec-"));
  site = path.join(dir, "site");
  buildMovedSite(path.join(__dirname, ".."), site);
});

/** Serves the built site at the old URL the way Pages does: a missing path gets 404.html with status 404. */
async function serveOld(context) {
  await context.route(`${OLD}**`, (route) => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname.slice("/vocal-singing-training/".length)) || "index.html";
    const file = path.join(site, rel.endsWith("/") ? `${rel}index.html` : rel);
    const found = file.startsWith(site) && fs.existsSync(file) && fs.statSync(file).isFile();
    const served = found ? file : path.join(site, "404.html");
    route.fulfill({ status: found ? 200 : 404, contentType: TYPES[path.extname(served)] || "application/octet-stream", body: fs.readFileSync(served) });
  });
  const arrived = [];
  await context.route(`${NEW}/**`, (route) => {
    arrived.push(route.request().url());
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>new address</title><p>new address</p>" });
  });
  return arrived;
}

function policyErrors(page) {
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

const describeLocal = process.env.LIVE_MOVED === "1" ? test.describe.skip : test.describe;

describeLocal("the old address forwards to the new one", () => {
  test("MF1 a page forwards to the same page with its query and anchor", async ({ page, context }) => {
    const arrived = await serveOld(context);
    await page.goto(`${OLD}guide.html?lang=en#voz`);
    await page.waitForURL(`${NEW}/guide.html?lang=en#voz`);
    expect(arrived).toEqual([`${NEW}/guide.html?lang=en`]);
  });

  test("MF2 the home forwards with ?from=old, a payment return's query kept", async ({ page, context }) => {
    await serveOld(context);
    await page.goto(OLD);
    await page.waitForURL(`${NEW}/?from=old`);
    await page.goto(`${OLD}?billing=success&session_id=cs_test_1`);
    await page.waitForURL(`${NEW}/?billing=success&session_id=cs_test_1&from=old`);
  });

  test("MF3 a path the app never had lands on 404.html and still forwards", async ({ page, context }) => {
    await serveOld(context);
    const response = await page.goto(`${OLD}old/link.html?x=1`);
    expect(response && response.status()).toBe(404);
    await page.waitForURL(`${NEW}/old/link.html?x=1`);
  });

  test("MF5 the bridge page stays, pointing to the new address", async ({ page, context }) => {
    const arrived = await serveOld(context);
    await page.goto(`${OLD}move.html`);
    await expect(page.locator("html")).toHaveAttribute("data-move", /\w+/);
    await expect(page.locator(".move-visit a[data-move-go]").first()).toHaveAttribute("href", `${NEW}/?from=old`);
    expect(page.url()).toBe(`${OLD}move.html`);
    expect(arrived).toEqual([]);
  });

  test("MF6 no forwarder breaks its own policy", async ({ page, context }) => {
    await serveOld(context);
    const errors = policyErrors(page);
    for (const at of ["", "guide.html", "voz/", "voice/", "privacy.html", "admin.html"]) {
      await page.goto(`${OLD}${at}`);
      await page.waitForURL(new RegExp(`^${NEW.replace(/\./g, "\\.")}/`));
    }
    expect(errors).toEqual([]);
  });
});

describeLocal("without scripts", () => {
  test.use({ javaScriptEnabled: false });

  test("MF4 the meta refresh still forwards to the same page", async ({ page, context }) => {
    await serveOld(context);
    await page.goto(`${OLD}terms.html`);
    await page.waitForURL(`${NEW}/terms.html`);
  });
});

const describeLive = process.env.LIVE_MOVED === "1" ? test.describe : test.describe.skip;

describeLive("the real old address after the move", () => {
  test("a page and the home forward to the app's own domain", async ({ page }) => {
    await page.goto(`${OLD}guide.html?lang=en`);
    // The forwarder sends /guide.html; the production package serves with html_handling "auto-trailing-slash", so
    // Cloudflare answers 307 to /guide and keeps the query (the local fixture above has no such hop).
    await page.waitForURL(`${NEW}/guide?lang=en`);
    await page.goto(OLD);
    await page.waitForURL(/^https:\/\/arialto\.com\/\?from=old$/);
    const response = await page.request.get(`${OLD}move.html`);
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain("data-move-go");
  });
});
