/**
 * Shared by tests/keep-progress.spec.js (the projects' own engines) and tests/keep-progress-agents.spec.js (other
 * browsers' user agents in Chromium): a learner with or without an account, a Home Screen launch, storage the
 * browser keeps, and a saved recording.
 */
const { expect } = require("@playwright/test");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
// The account worker js/billing-config.js names: answered here, so "signed in" does not hang on a live network
const API = "https://vocal-studio-entitlements.vocalstudio-pe.workers.dev";

/** The worker as it answers a learner with no plan: signed in when the test seeds a session, 401 otherwise. */
async function routeAccounts(page, signedIn) {
  await page.route(`${API}/**`, (route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const json = (status, data) => route.fulfill({ status, contentType: "application/json", headers: cors, body: JSON.stringify(data) });
    const path = new URL(req.url()).pathname;
    if (path === "/v1/auth/methods") return json(200, { ok: true, providers: ["email"], email: true, google: false });
    if (path === "/v1/me" && signedIn) {
      return json(200, {
        ok: true,
        account: { id: "acc_keep_1", email: "learner@example.test" },
        entitlement: { pro: false, plan: null, status: "free", source: null, periodEnd: null },
        grants: [],
        paid: [],
        licenseId: null,
        token: null
      });
    }
    if (path === "/v1/me") return json(401, { ok: false, reason: "no_session" });
    return json(404, { ok: false, reason: "not_found" });
  });
}


/**
 * @param {import('@playwright/test').Page} page
 * @param {{ lang?: string, signedIn?: boolean, standalone?: boolean, persisted?: boolean, touchPoints?: number, laterAt?: number }} [opts]
 */
async function boot(page, opts = {}) {
  await routeAccounts(page, !!opts.signedIn);
  await page.addInitScript(
    ({ lang, signedIn, standalone, persisted, touchPoints, laterAt }) => {
      try {
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", lang);
        sessionStorage.setItem("vt_e2e", "1");
        if (signedIn) {
          localStorage.setItem("vt_account_session_v1", JSON.stringify({ token: "test-session", expiresAt: Math.floor(Date.now() / 1000) + 86400 }));
        }
      } catch {
        /* ignore */
      }
      if (laterAt) {
        try {
          localStorage.setItem("vt_keep_notice_later_v1", String(laterAt));
        } catch {
          /* ignore */
        }
      }
      if (standalone) Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
      // An iPad asking for desktop sites sends a Mac's agent; only its touch points tell it from a Mac
      if (touchPoints) Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => touchPoints, configurable: true });
      if (persisted && window.StorageManager) {
        window.StorageManager.prototype.persisted = () => Promise.resolve(true);
      } else if (persisted) {
        // Playwright's WebKit build has no StorageManager (Safari has had it since 15.2): stand in for the one Safari
        // hands a Home Screen app whose storage it keeps
        const kept = { persisted: () => Promise.resolve(true), persist: () => Promise.resolve(true), estimate: () => Promise.resolve({}) };
        Object.defineProperty(navigator, "storage", { value: kept, configurable: true });
      }
    },
    {
      lang: opts.lang || "es",
      signedIn: !!opts.signedIn,
      standalone: !!opts.standalone,
      persisted: !!opts.persisted,
      touchPoints: opts.touchPoints || 0,
      laterAt: opts.laterAt || 0
    }
  );
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTStorage);
}

/** Keep one recording through the app's own storage, then come back to the site. */
async function saveRecordingAndReturn(page) {
  await page.evaluate(() =>
    window.VTStorage.saveRecording({ exerciseId: "s4-lip-trills", blob: new Blob([new Uint8Array(256)], { type: "audio/mp4" }), label: "take" })
  );
  expect(await page.evaluate(async () => (await window.VTStorage.listRecordings()).length), "precondition: a recording is saved").toBe(1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTStorage);
  await expect(page.locator("#view-home")).toHaveClass(/active/);
}

const notice = (page) => page.locator("#keep-progress");

module.exports = { API, routeAccounts, boot, saveRecordingAndReturn, notice };
