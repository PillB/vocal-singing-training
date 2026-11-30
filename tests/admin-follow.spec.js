/**
 * The admin page follows the session the browser stores, and a refusal forgets only the session it refused
 * (QA-76, red-team round 1 of PR #59). admin.js answered a 401 by signing out whatever session the page held by
 * then: after the page had followed Bruno's sign-in in another tab, a request sent as Ana that came back 401 deleted
 * Bruno's stored session, signed out every tab, and revoked it on the server. The wrong behaviour is modelled by
 * holding Ana's request while she signs out everywhere and Bruno signs in; its mutants are SY62 and SY63.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { pathToFileURL } = require("url");
const { patchBillingConfig } = require("./helpers/billing");

test.use({ bypassCSP: true });

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const API = "https://entitlements.test";
const REPO = path.join(__dirname, "..");

async function localWorker() {
  const { createLocalWorker } = await import(pathToFileURL(path.join(REPO, "qa", "admin", "local-worker.mjs")).href);
  return createLocalWorker({ origin: BASE, admins: "ana@example.com" });
}

/** Route a page to the worker; `hooks.before(entry)` may return a promise to wait on before the worker answers. */
async function wire(page, worker, rec, log, hooks) {
  await patchBillingConfig(page, { verification: { apiBaseUrl: API, publicKeyJwk: worker.publicKeyJwk, required: true } });
  await page.addInitScript(
    ({ rec }) => {
      try {
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", "es");
        const fresh = !sessionStorage.getItem("vt_follow_e2e");
        sessionStorage.setItem("vt_follow_e2e", "1");
        if (!fresh || rec === undefined) return;
        if (rec) localStorage.setItem("vt_account_session_v1", JSON.stringify(rec));
      } catch {
        /* ignore */
      }
    },
    { rec }
  );
  await page.route("https://accounts.google.com/**", (route) => route.abort("failed"));
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const headers = { ...request.headers() };
    if (!headers.origin) headers.origin = BASE;
    const method = request.method();
    const entry = {
      tab: hooks.name,
      method,
      path: new URL(request.url()).pathname,
      token: (headers.authorization || "").replace(/^Bearer /, "")
    };
    log.push(entry);
    const wait = hooks.before && hooks.before(entry);
    if (wait) await wait;
    const response = await worker.fetch(
      new Request(request.url(), {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : request.postDataBuffer() || undefined
      })
    );
    entry.status = response.status;
    const out = {};
    response.headers.forEach((value, key) => {
      out[key] = value;
    });
    await route.fulfill({ status: response.status, headers: out, body: Buffer.from(await response.arrayBuffer()) });
  });
}


test("a 401 for the session the admin page used to hold leaves the one another tab has since signed in", async ({ context }) => {
  const worker = await localWorker();
  const ana = await worker.signIn("ana@example.com", { displayName: "Ana" });
  const log = [];
  let releaseSweep;
  const sweepGate = new Promise((r) => (releaseSweep = r));
  let sweepHeld;
  const sweepReached = new Promise((r) => (sweepHeld = r));

  const admin = await context.newPage();
  const hold = { name: "admin", before: (e) => (e.path === "/v1/admin/sweep" ? (sweepHeld(e), sweepGate) : null) };
  await wire(admin, worker, { token: ana.token, expiresAt: ana.expiresAt }, log, hold);
  await admin.goto(`${BASE}/admin.html`, { waitUntil: "domcontentloaded" });
  await expect(admin.locator("body"), "control: Ana is the admin").toHaveAttribute("data-gate", "admin", { timeout: 15000 });

  const app = await context.newPage();
  await wire(app, worker, undefined, log, { name: "app" });
  await app.goto(`${BASE}/admin.html?app`, { waitUntil: "domcontentloaded" });
  await expect(app.locator("body")).toHaveAttribute("data-gate", "admin", { timeout: 15000 });

  // The admin runs the clean-up as Ana; the answer is held on the way. (Lists and searches drop an answer that
  // arrives after the page changed hands; this one reports whatever comes back.)
  await admin.locator("#sweep-run").dispatchEvent("click");
  expect((await sweepReached).token, "control: the request went out as Ana").toBe(ana.token);

  // In the other tab Ana signs out everywhere, and Bruno signs in.
  await app.evaluate(() => window.VTAccount.signOut({ everywhere: true }));
  const bruno = await worker.signIn("bruno@example.com", { displayName: "Bruno" });
  await app.evaluate((rec) => localStorage.setItem("vt_account_session_v1", JSON.stringify(rec)), { token: bruno.token, expiresAt: bruno.expiresAt });

  // The admin page follows Bruno, who is not an admin: it says so, rather than Ana's tools.
  await expect(admin.locator("body"), "the admin page follows the new session").toHaveAttribute("data-gate", "notAdmin", { timeout: 10000 });

  // Ana's held request now comes back 401.
  releaseSweep();
  await expect.poll(() => log.some((e) => e.path === "/v1/admin/sweep" && e.status === 401), { message: "control: Ana's request was refused" }).toBe(true);
  await admin.waitForTimeout(800);
  expect(log.filter((e) => e.path === "/v1/auth/logout" && e.token === bruno.token), "Bruno's session is not revoked").toEqual([]);
  expect((await worker.call("GET", "/v1/me", { token: bruno.token })).status, "and the worker still knows it").toBe(200);
  const stored = await app.evaluate(() => JSON.parse(localStorage.getItem("vt_account_session_v1") || "null")?.token);
  expect(stored, "the browser still holds Bruno's session").toBe(bruno.token);
  await expect(admin.locator("body")).toHaveAttribute("data-gate", "notAdmin");
});
