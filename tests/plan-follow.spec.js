/**
 * Two tabs of the app, one account: what tab B says of the plan after tab A changes it (red-team round 4, RT4-W-1,
 * QA-95). Every tab follows the licence another tab stores (QA-85), but the account's own answer (its entitlement,
 * whether its trial is used) was followed only when the session changed. So a trial started in tab A made tab B Pro
 * with a header that called it "Pro · activo" (a payment) over a panel that said "Plan gratis" and offered the trial
 * again (the worker refuses it: 409); and after the trial ended, tab B's header said "Ver Pro" over a panel that
 * still said "Prueba Pro · termina el …". Right: tab B's header, plan line and trial offer say what tab A's say,
 * without a reload, and tab B does not ask for the account again (`/v1/me`: an ask from a storage listener loops,
 * XT-2). That it runs no sync round of its own on it either (RV4-XT-1) is a node test's, whose timers run on demand.
 *
 * The real worker router answers (qa/admin/local-worker.mjs), with its own signing key, so the licence check that
 * grants Pro is the real one. Mutant SY111 (qa/mutate.mjs, syncing set); the node tests of the same follow, in
 * tests/node/sync-cross-tab.test.mjs, have SY110 and SY112 to SY116.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { pathToFileURL } = require("url");
const { patchBillingConfig } = require("./helpers/billing");

test.use({ bypassCSP: true, locale: "es-US", timezoneId: "America/Lima" });

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const API = "https://entitlements.test";
const REPO = path.join(__dirname, "..");

async function localWorker() {
  const { createLocalWorker } = await import(pathToFileURL(path.join(REPO, "qa", "admin", "local-worker.mjs")).href);
  return createLocalWorker({ origin: BASE, admins: "admin@example.com" });
}

/** A tab of the app on the worker, with Ana's session stored; `log` notes each request with the tab's name. */
async function openTab(context, worker, session, log, name) {
  const page = await context.newPage();
  await patchBillingConfig(page, { verification: { apiBaseUrl: API, publicKeyJwk: worker.publicKeyJwk, required: true } });
  await page.addInitScript((rec) => {
    try {
      localStorage.setItem("vt_tour_v1", "1");
      localStorage.setItem("vt_lang", "es");
      sessionStorage.setItem("vt_e2e", "1");
      if (!localStorage.getItem("vt_account_session_v1")) localStorage.setItem("vt_account_session_v1", JSON.stringify(rec));
    } catch {
      /* ignore */
    }
  }, session);
  await page.route("https://accounts.google.com/**", (route) => route.abort("failed"));
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const headers = { ...request.headers() };
    if (!headers.origin) headers.origin = BASE;
    const method = request.method();
    log.push({ tab: name, method, path: new URL(request.url()).pathname });
    const response = await worker.fetch(
      new Request(request.url(), { method, headers, body: method === "GET" || method === "HEAD" ? undefined : request.postDataBuffer() || undefined })
    );
    const out = {};
    response.headers.forEach((value, key) => {
      out[key] = value;
    });
    await route.fulfill({ status: response.status, headers: out, body: Buffer.from(await response.arrayBuffer()) });
  });
  await page.goto(`${BASE}/index.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.VTAccount?.getState().account?.email === "ana@example.com" && !!window.VTApp?.openAccount, null, { timeout: 15000 });
  return page;
}

/** What the tab says of the plan, read as it stands, with its account panel open: the header, the plan line, the trial offer. */
function surfaces(page) {
  return page.evaluate(() => ({
    header: document.querySelector("#btn-pricing").textContent.replace(/\s+/g, " ").trim(),
    planLine: document.querySelector("#account-plan").textContent.trim(),
    trialOffered: !document.querySelector("#btn-account-trial").hidden
  }));
}

/** Open the account panel and leave it open: from here it is redrawn only by what the page hears. */
async function panelOpen(page) {
  await page.evaluate(() => window.VTApp.openAccount());
  await expect(page.locator("#account-modal")).toBeVisible();
}

/** Ana's requests for her account (`/v1/me`) that tab `name` sent since `mark`. */
const askedMe = (log, mark, name) => log.slice(mark).filter((e) => e.tab === name && e.path === "/v1/me").length;

test("a trial started in tab A: tab B's header, plan line and trial offer say what tab A's say, without a reload (RT4-W-1)", async ({ context }) => {
  const worker = await localWorker();
  const ana = await worker.signIn("ana@example.com", { displayName: "Ana" });
  const session = { token: ana.token, expiresAt: ana.expiresAt };
  const log = [];
  const a = await openTab(context, worker, session, log, "A");
  const b = await openTab(context, worker, session, log, "B");
  await panelOpen(b);
  expect(await surfaces(b), "control: tab B offers Ana her trial").toMatchObject({ planLine: "Plan gratis", trialOffered: true });
  const mark = log.length;

  await panelOpen(a);
  await a.locator("#btn-account-trial").click();
  await expect(a.locator("#btn-pricing"), "control: tab A's header names the trial").toContainText("Prueba");
  await expect(a.locator("#account-plan"), "control: and its plan line").toContainText("Prueba Pro · termina el");
  const shownInA = await surfaces(a);
  expect(shownInA.trialOffered, "control: tab A offers it no more").toBe(false);

  // Wrong (1888096): tab B was Pro on the trial's licence, its header said "Pro · activo", and its open panel still
  // said "Plan gratis" and offered "Empezar 7 días gratis".
  await expect.poll(() => surfaces(b), { message: "tab B says what tab A says", timeout: 10000 }).toEqual(shownInA);
  expect(await b.evaluate(() => window.VTBilling.isPro()), "control: tab B is Pro on the trial's licence").toBe(true);
  expect(askedMe(log, mark, "B"), "tab B did not ask for the account again (XT-2)").toBe(0);
});

test("the trial ended, and tab A loaded again: tab B's open panel no longer names the trial (RT4-W-1)", async ({ context }) => {
  const worker = await localWorker();
  const ana = await worker.signIn("ana@example.com", { displayName: "Ana" });
  expect((await worker.call("POST", "/v1/me/trial", { token: ana.token, body: {} })).status, "control: Ana's trial runs").toBe(200);
  const session = { token: ana.token, expiresAt: ana.expiresAt };
  const log = [];
  const a = await openTab(context, worker, session, log, "A");
  const b = await openTab(context, worker, session, log, "B");
  await panelOpen(b);
  await expect.poll(() => surfaces(b), { message: "control: tab B reads the trial", timeout: 10000 }).toMatchObject({ planLine: expect.stringContaining("Prueba Pro · termina el"), trialOffered: false });

  // The trial ends; tab A is loaded again (the next day's visit) and asks the worker.
  await worker.sql("UPDATE grants SET ends_at = ?1 WHERE account_id = ?2", Math.floor(Date.now() / 1000) - 1, ana.accountId);
  const mark = log.length;
  await a.reload({ waitUntil: "domcontentloaded" });
  await a.waitForFunction(() => window.VTAccount?.getState().entitlement?.pro === false && window.VTLicense.getStatus().state === "none", null, { timeout: 15000 });
  await panelOpen(a);
  const shownInA = await surfaces(a);
  expect(shownInA, "control: tab A reads free, and offers no used trial").toMatchObject({ planLine: "Plan gratis", trialOffered: false });

  // Wrong (1888096, and main): tab B's header followed the licence away, its open panel still said
  // "Prueba Pro · termina el …".
  await expect.poll(() => surfaces(b), { message: "tab B says what tab A says", timeout: 10000 }).toEqual(shownInA);
  expect(await b.evaluate(() => window.VTBilling.isPro()), "control: tab B is not Pro").toBe(false);
  expect(askedMe(log, mark, "B"), "tab B did not ask for the account again (XT-2)").toBe(0);
});
