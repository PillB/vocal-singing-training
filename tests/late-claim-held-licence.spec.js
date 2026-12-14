/**
 * VG-110: a purchase claimed while the browser already holds a paid licence
 * is kept, and so is the licence it held.
 *
 * The defect. A buyer with no account (VG-88: a browser that cannot sign in
 * pays through a pasted link) already holds a licence, a cancelled plan still
 * inside its paid period or an older one, and buys again. The return page
 * asks the worker for the new licence for about 17 s; on Mercado Pago the
 * webhook is always later than that, so the checkout stays "pending". On the
 * next visit js/billing.js resumePendingClaim() saw the old licence, wrote
 * the checkout "superseded" and never asked again. When the old licence
 * ended, Pro ended, although the buyer had paid for the new one, and with no
 * account nothing else held it. «Comprobar mi pago» took the same shortcut.
 *
 * The mirror. Deleting the shortcut alone lets the claimed licence replace
 * the one held, which loses the held one instead (a monthly bought while a
 * paid-up year is held throws the year away). Keeping only whichever lasts
 * longer still throws one away: the year cancelled and the month renewing,
 * the browser keeps the year and the month is gone when the year ends. So the
 * oracle here is both directions: whichever of the two licences the worker
 * ends first, Pro carries on with the other.
 *
 * Correct, pinned here:
 * - a later visit claims the waiting checkout even though a licence is held,
 *   and so does «Comprobar mi pago»;
 * - neither licence is lost: the worker ending either one leaves Pro on the
 *   other, read from the worker's own fresh answer for it;
 * - controls, so a fix that keeps everything for ever fails too: the same
 *   licence claimed again is still one licence (ended by the worker, Pro
 *   ends), a licence the worker ends is never brought back, and a refused
 *   claim adds nothing.
 *
 * The oracle is the stand-in worker's view (which checkouts and licence ids
 * the page asks about) and what the page grants (VTBilling.getEntitlement),
 * never the shape of the stored records. Tokens are really signed with a
 * throwaway key; the stand-in stands at the shipped worker's host, so the
 * page's own Content Security Policy applies.
 */
const { test, expect } = require("@playwright/test");
const { mintLicense, patchBillingConfig } = require("./helpers/billing");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const API = "https://vocal-studio-entitlements.vocalstudio-pe.workers.dev";
const DAY = 86400;
/** Licence ids as the worker mints them: 43 characters of base64url. */
const HELD = "HeldHeldHeldHeldHeldHeldHeldHeldHeldHeld_01";
const BOUGHT = "BoughtBoughtBoughtBoughtBoughtBoughtBough02";
const CHECKOUT = "ch_vg110_late";

const now = () => Math.floor(Date.now() / 1000);

/**
 * The claims of an anonymous paid licence, as /v1/claim and /v1/license sign
 * them (workers/entitlements/src/license.js buildTokenPayload): no accountId.
 */
function paidClaims(sub, { plan, status, days, provider = "creem" }) {
  const t = now();
  const periodEnd = t + days * DAY;
  return { iss: "vocal-studio-entitlements", sub, aud: BASE, plan, status, provider, iat: t, exp: Math.min(t + 3 * DAY, periodEnd), periodEnd };
}

/**
 * The stand-in worker. `licences` maps a licence id to its claims, or to a
 * refusal `[status, body]` once the worker has ended it; `checkouts` maps a
 * checkout id to the licence id its webhook filed (absent: not landed, 202).
 */
function freshWorker(over) {
  return { licences: new Map(), checkouts: new Map(), claimLog: [], licenseLog: [], linkLog: [], ...(over || {}) };
}

const SESSION = "sess-vg110";
const ACCOUNT = { id: "acct_vg110", email: "buyer@example.test", trialUsed: true };

/** /v1/health of a worker that can sign somebody in. */
const health = () => ({ ok: true, signingKeyConfigured: true, accountsConfigured: true, authMethods: { email: true, google: false, googleClientId: null, trialDays: 7 }, siteOrigin: BASE });

/** The account's own answer: it names no licence (the purchases were made signed out). */
const meBody = () => ({ ok: true, account: ACCOUNT, entitlement: { pro: false, plan: null, status: "free", source: null, periodEnd: null }, grants: [], paid: [], licenseId: null, token: null, billingRails: [] });

/** The signed-in routes, or null when the request is not one of them. */
function accountAnswer(worker, path, request, body) {
  if (path === "/v1/auth/logout") return [200, { ok: true }];
  if (!["/v1/me", "/v1/me/link"].includes(path)) return null;
  const authed = (request.headers().authorization || "") === `Bearer ${SESSION}`;
  // Every link request is logged, with or without a session, so a link sent signed out is seen too.
  if (path === "/v1/me/link") worker.linkLog.push({ ...body, authed });
  if (!authed) return [401, { ok: false, reason: "no_session" }];
  if (path === "/v1/me") return [200, (worker.meBeforeLink && !worker.linkLog.some((b) => b.authed)) ? worker.meBeforeLink : worker.me || meBody()];
  // By default the link is taken but not made yet (202, as for a webhook not
  // landed), so nothing moves the account; `linkMade` answers as a made link does.
  return worker.linkMade ? [200, worker.me || meBody()] : [202, { ok: false, reason: "pending" }];
}

async function answer(worker, key, request) {
  const path = new URL(request.url()).pathname;
  let body = {};
  try {
    body = request.postDataJSON() || {};
  } catch {
    body = {};
  }
  if (path === "/v1/events") return [200, { ok: true }];
  if (path === "/v1/health") return [200, health()];
  // `meGate`, a promise, holds the account's answer until it settles, so a case can act before the account has answered.
  if (path === "/v1/me" && worker.meGate) await worker.meGate;
  const signedIn = accountAnswer(worker, path, request, body);
  if (signedIn) return signedIn;
  if (path === "/v1/auth/methods") return [200, { ok: true, email: false, google: false, googleClientId: null, trialDays: 7 }];
  if (path === "/v1/claim") {
    worker.claimLog.push(body.sessionId);
    const id = worker.checkouts.get(body.sessionId);
    if (!id) return [202, { ok: false, reason: "pending" }];
    return tokenFor(worker, key, id);
  }
  if (path === "/v1/license") {
    worker.licenseLog.push(body.licenseId);
    // `licenseGate`, {id: promise}, holds the answer for that id (logged already) until it settles.
    if (worker.licenseGate?.[body.licenseId]) await worker.licenseGate[body.licenseId];
    return tokenFor(worker, key, body.licenseId);
  }
  return [404, { ok: false, reason: "not_stubbed" }];
}

async function tokenFor(worker, key, id) {
  const held = worker.licences.get(id);
  if (!held) return [404, { ok: false, reason: "not_found" }];
  if (Array.isArray(held)) return held;
  const fresh = { ...held, iat: now(), exp: Math.min(now() + 3 * DAY, held.periodEnd) };
  return [200, { ok: true, licenseId: id, token: await key.sign(fresh) }];
}

/**
 * Open the page as a buyer who holds `held` (a licence id with its claims)
 * and, optionally, a checkout still waiting for its licence.
 * @returns {Promise<{worker: object, key: object}>}
 */
async function open(page, { worker, key, held, pending, query, aside, session, startedDaysAgo = 0, revalidateHours = 24 * 365, path = "index.html" }) {
  const heldToken = held ? await key.sign(held.claims) : null;
  await page.addInitScript(
    ([licence, record, asideRaw, sess, ageMs]) => {
      try {
        if (sessionStorage.getItem("vg110_seeded")) return;
        sessionStorage.setItem("vg110_seeded", "1");
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", "es");
        if (licence) localStorage.setItem("vt_license_v1", JSON.stringify({ ...licence, storedAt: new Date().toISOString() }));
        if (record) localStorage.setItem("vt_billing_v1", JSON.stringify({ ...record, activatedAt: new Date(Date.now() - ageMs).toISOString() }));
        // What a page that kept a licence aside left behind (or what drift made of it).
        if (asideRaw !== null) localStorage.setItem("vt_license_held_v1", asideRaw);
        if (sess) localStorage.setItem("vt_account_session_v1", JSON.stringify({ token: sess, expiresAt: 4102444800 }));
        sessionStorage.setItem("vt_e2e", "1");
      } catch {
        /* ignore */
      }
    },
    [
      held ? { licenseId: held.id, token: heldToken } : null,
      pending || null,
      aside === undefined ? null : typeof aside === "string" ? aside : JSON.stringify(aside),
      session || null,
      startedDaysAgo * DAY * 1000
    ]
  );
  await page.route(`${API}/**`, async (route) => {
    const [status, body] = await answer(worker, key, route.request());
    return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  await patchBillingConfig(page, {
    verification: { apiBaseUrl: API, publicKeyJwk: key.publicKeyJwk, required: true, revalidateHours }
  });
  await page.goto(`${BASE}/${path}${query || ""}`, { waitUntil: "domcontentloaded" });
}

/** A checkout the return page left waiting, as a buyer who left and came back has it. */
const waiting = (status = "pending", plan = "pro_monthly") => ({
  status,
  plan,
  provider: "creem",
  region: "US",
  source: "checkout_return",
  expiresAt: null,
  sessionId: CHECKOUT,
  verified: false
});

/** What the page grants now. */
const granted = (page) =>
  page.evaluate(() => {
    const ent = window.VTBilling.getEntitlement();
    const lic = window.VTLicense.getStatus();
    return { pro: ent.pro, plan: ent.plan, licenseId: lic.licenseId, periodEndsAt: lic.periodEndsAt };
  });

/** Wait until the page grants Pro from `id`. */
async function onLicence(page, id) {
  await expect.poll(async () => (await granted(page)).licenseId, { timeout: 10000 }).toBe(id);
  expect((await granted(page)).pro).toBe(true);
}

/** Ask the page to re-check its licence with the worker, as its 24-hour re-check does. */
const recheck = (page) => page.evaluate(() => window.VTLicense.refresh());

/**
 * One re-check, the one that finds the other licence ended, leaves Pro on
 * `id`: not after the next load, or the next day's re-check.
 */
async function survivesOneCheck(page, id) {
  const out = await recheck(page);
  expect(out.ok).toBe(true);
  expect(out.claims.sub).toBe(id);
  await onLicence(page, id);
}

test.describe("VG-110 a purchase claimed while a paid licence is held", () => {
  let key;
  test.beforeAll(async () => {
    key = await mintLicense({ origin: BASE });
  });

  test("a later visit claims the waiting checkout although a cancelled licence is still held", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "canceled", days: 5 }) };
    worker.licences.set(HELD, held.claims);
    // The webhook landed after the return page gave up.
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    worker.checkouts.set(CHECKOUT, BOUGHT);
    await open(page, { worker, key, held, pending: waiting("pending", "pro_yearly") });

    await expect.poll(() => worker.claimLog.includes(CHECKOUT), { timeout: 10000 }).toBe(true);
    await onLicence(page, BOUGHT);
    expect((await granted(page)).plan).toBe("pro_yearly");
    const record = await page.evaluate(() => JSON.parse(localStorage.getItem("vt_billing_v1")));
    expect(record.status).toBe("active");
    // The cancelled month is not thrown away either: ended by the worker
    // only after the year, it is the year that carries on.
    worker.licences.set(BOUGHT, [403, { ok: false, reason: "inactive" }]);
    await survivesOneCheck(page, HELD);
  });

  test("«Comprobar mi pago» claims the waiting checkout although a licence is held", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "canceled", days: 5 }) };
    worker.licences.set(HELD, held.claims);
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    // Given up on by an earlier visit (pending past the page's own patience).
    await open(page, { worker, key, held, pending: waiting("unclaimed", "pro_yearly") });
    await onLicence(page, HELD);
    worker.checkouts.set(CHECKOUT, BOUGHT);

    const out = await page.evaluate(() => window.VTBilling.resumePendingClaim({ force: true }));
    expect(out && out.ok).toBe(true);
    expect(worker.claimLog).toContain(CHECKOUT);
    await onLicence(page, BOUGHT);
  });

  for (const [label, ends, survives] of [
    ["the year held ends first (refunded): the month bought carries on", HELD, BOUGHT],
    ["the month bought ends first (cancelled): the year held carries on", BOUGHT, HELD]
  ]) {
    test(`mirror: a month bought while a paid-up year is held; ${label}`, async ({ page }) => {
      const worker = freshWorker();
      const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_yearly", status: "active", days: 300 }) };
      worker.licences.set(HELD, held.claims);
      worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_monthly", status: "active", days: 30 }));
      worker.checkouts.set(CHECKOUT, BOUGHT);
      // Coming back from the checkout, with the webhook already in.
      await open(page, { worker, key, held, query: `?billing=success&plan=pro_monthly&checkout_id=${CHECKOUT}` });
      await expect.poll(() => worker.claimLog.includes(CHECKOUT), { timeout: 10000 }).toBe(true);
      // Both renew: the year, which runs longer, is the one in use; the month is held beside it.
      await onLicence(page, HELD);
      expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([BOUGHT]);

      worker.licences.set(ends, [403, { ok: false, reason: "inactive" }]);
      await survivesOneCheck(page, survives);
      // Settled on the survivor: asking again keeps it, and never brings back the one that ended.
      await recheck(page);
      await onLicence(page, survives);
    });

    test(`mirror on a later visit: a cancelled year held and a month bought late; ${label}`, async ({ page }) => {
      const worker = freshWorker();
      const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_yearly", status: "canceled", days: 200 }) };
      worker.licences.set(HELD, held.claims);
      worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_monthly", status: "active", days: 30 }));
      worker.checkouts.set(CHECKOUT, BOUGHT);
      await open(page, { worker, key, held, pending: waiting() });
      await expect.poll(() => worker.claimLog.includes(CHECKOUT), { timeout: 10000 }).toBe(true);
      await expect.poll(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("vt_billing_v1")).status)), { timeout: 10000 }).toBe("active");
      // The month renews and the year only runs to its date: the month, the plan being charged, is the one in use.
      await onLicence(page, BOUGHT);
      expect((await granted(page)).plan).toBe("pro_monthly");

      worker.licences.set(ends, [403, { ok: false, reason: "inactive" }]);
      await survivesOneCheck(page, survives);
    });
  }

  test("control: the licence already held, claimed again, is still one licence, and ends when the worker ends it", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 30 }) };
    worker.licences.set(HELD, held.claims);
    // The checkout waiting is the very purchase the held licence came from.
    worker.checkouts.set(CHECKOUT, HELD);
    await open(page, { worker, key, held, pending: waiting() });
    await expect.poll(() => worker.claimLog.includes(CHECKOUT), { timeout: 10000 }).toBe(true);
    await onLicence(page, HELD);

    worker.licences.set(HELD, [403, { ok: false, reason: "inactive" }]);
    await recheck(page);
    await recheck(page);
    await expect.poll(async () => (await granted(page)).pro, { timeout: 10000 }).toBe(false);
    expect((await granted(page)).licenseId).toBe(null);
  });

  test("control: both licences ended by the worker leave no Pro, and nothing is asked for again", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_yearly", status: "active", days: 300 }) };
    worker.licences.set(HELD, held.claims);
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_monthly", status: "active", days: 30 }));
    worker.checkouts.set(CHECKOUT, BOUGHT);
    await open(page, { worker, key, held, pending: waiting() });
    await expect.poll(() => worker.claimLog.includes(CHECKOUT), { timeout: 10000 }).toBe(true);
    await expect.poll(async () => (await granted(page)).pro, { timeout: 10000 }).toBe(true);

    worker.licences.set(HELD, [403, { ok: false, reason: "inactive" }]);
    worker.licences.set(BOUGHT, [404, { ok: false, reason: "not_found" }]);
    await recheck(page);
    await recheck(page);
    await expect.poll(async () => (await granted(page)).pro, { timeout: 10000 }).toBe(false);
    const asked = worker.licenseLog.length;
    await recheck(page);
    expect(worker.licenseLog.length).toBe(asked);
  });

  test("control: a refused claim (403 inactive) adds nothing and keeps the licence held", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "canceled", days: 5 }) };
    worker.licences.set(HELD, held.claims);
    worker.licences.set(BOUGHT, [403, { ok: false, reason: "inactive" }]);
    worker.checkouts.set(CHECKOUT, BOUGHT);
    await open(page, { worker, key, held, pending: waiting() });
    await expect.poll(() => worker.claimLog.includes(CHECKOUT), { timeout: 10000 }).toBe(true);
    await expect
      .poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("vt_billing_v1")).status), { timeout: 10000 })
      .toBe("unclaimed");
    await onLicence(page, HELD);
    // The refusal is about the checkout: the licence in use is still checked and in use.
    expect(await page.evaluate(() => window.VTLicense.getStatus().state)).toBe("ok");
    worker.licences.set(HELD, [403, { ok: false, reason: "inactive" }]);
    await recheck(page);
    await recheck(page);
    await expect.poll(async () => (await granted(page)).pro, { timeout: 10000 }).toBe(false);
    expect(worker.licenseLog).not.toContain(BOUGHT);
  });

  test("a claim answer whose signature does not hold takes nothing from the licence in use", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 30 }) };
    worker.licences.set(HELD, held.claims);
    // Signed with a key the page does not trust (a misconfigured or impostor worker).
    const stranger = await mintLicense({ origin: BASE });
    const forged = await stranger.sign(paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    await open(page, { worker, key, held });
    await onLicence(page, HELD);
    await page.route(`${API}/v1/claim`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, licenseId: BOUGHT, token: forged }) })
    );
    const out = await page.evaluate(() => window.VTLicense.claim({ provider: "creem", sessionId: "ch_forged" }));
    expect(out).toEqual({ ok: false, reason: "bad_signature" });
    await onLicence(page, HELD);
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([]);
  });
});

/**
 * Hold each signature check, once gating is on, until the test lets that
 * one through (installed before the page's scripts, which capture
 * SubtleCrypto.prototype.verify at load), so something can happen between
 * the checks a claim makes: the claimed licence's, then the stored one's.
 */
function gateSignatureChecks(initial = false) {
  const verify = SubtleCrypto.prototype.verify;
  window.__gating = initial;
  window.__held = [];
  SubtleCrypto.prototype.verify = function gatedVerify(...args) {
    if (!window.__gating) return verify.apply(this, args);
    return new Promise((resolve) => window.__held.push(resolve)).then(() => verify.apply(this, args));
  };
}

/** Wait until `n` signature checks have reached the gate, and let the n-th through. */
async function passCheck(page, n) {
  await expect.poll(() => page.evaluate(() => window.__held.length), { timeout: 10000 }).toBe(n);
  await page.evaluate((i) => window.__held[i](), n - 1);
}

/** Start a claim of CHECKOUT with every signature check held at the gate. */
async function claimAtGate(page) {
  await page.evaluate((sessionId) => {
    window.__gating = true;
    window.__claimOut = null;
    window.VTLicense.claim({ provider: "creem", sessionId }).then((out) => {
      window.__claimOut = out;
    });
  }, CHECKOUT);
}

test.describe("VG-110 what happens while a claimed licence is being checked", () => {
  let key;
  test.beforeAll(async () => {
    key = await mintLicense({ origin: BASE });
  });

  test("a sign-out while the claimed licence is checked stores nothing, beside or in use", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 30 }) };
    worker.licences.set(HELD, held.claims);
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    worker.checkouts.set(CHECKOUT, BOUGHT);
    await page.addInitScript(gateSignatureChecks);
    await open(page, { worker, key, held });
    await onLicence(page, HELD);
    await claimAtGate(page);
    await passCheck(page, 1);
    // Signed out (js/account.js forget(), then dropPendingClaim()) while the
    // stored licence is checked: the purchase is no longer this browser's.
    await expect.poll(() => page.evaluate(() => window.__held.length), { timeout: 10000 }).toBe(2);
    await page.evaluate(() => window.VTAccount.signOut());
    await page.evaluate(() => window.__held[1]());
    await expect.poll(() => page.evaluate(() => window.__claimOut), { timeout: 10000 }).toEqual({ ok: false, reason: "cancelled" });
    const left = await page.evaluate(() => ({ inUse: localStorage.getItem("vt_license_v1"), aside: window.VTLicense.heldLicenceIds() }));
    expect(left).toEqual({ inUse: null, aside: [] });
    expect((await granted(page)).pro).toBe(false);
  });

  test("a licence another tab stores while the claimed one is checked is kept, not overwritten", async ({ page }) => {
    const OTHER = "OtherTab".repeat(6).slice(0, 42) + "4";
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "canceled", days: 5 }) };
    worker.licences.set(HELD, held.claims);
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    worker.licences.set(OTHER, paidClaims(OTHER, { plan: "pro_monthly", status: "active", days: 30 }));
    worker.checkouts.set(CHECKOUT, BOUGHT);
    const otherToken = await key.sign(paidClaims(OTHER, { plan: "pro_monthly", status: "active", days: 30 }));
    await page.addInitScript(gateSignatureChecks);
    await open(page, { worker, key, held });
    await onLicence(page, HELD);
    await claimAtGate(page);
    await passCheck(page, 1);
    // Another tab of this browser stores its own licence while this one checks the stored one.
    await expect.poll(() => page.evaluate(() => window.__held.length), { timeout: 10000 }).toBe(2);
    await page.evaluate(([id, token]) => {
      localStorage.setItem("vt_license_v1", JSON.stringify({ licenseId: id, token, storedAt: new Date().toISOString() }));
    }, [OTHER, otherToken]);
    await page.evaluate(() => window.__held[1]());
    await expect.poll(() => page.evaluate(() => window.__claimOut && window.__claimOut.ok), { timeout: 10000 }).toBe(true);
    const kept = await page.evaluate(() => [window.VTLicense.getStatus().licenseId, ...window.VTLicense.heldLicenceIds()]);
    expect(kept).toContain(OTHER);
    expect(kept).toContain(BOUGHT);
  });
});

test.describe("VG-110 a checkout an older page left \"superseded\"", () => {
  let key;
  test.beforeAll(async () => {
    key = await mintLicense({ origin: BASE });
  });

  test("is asked about again within the week a pending one is", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "canceled", days: 5 }) };
    worker.licences.set(HELD, held.claims);
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    worker.checkouts.set(CHECKOUT, BOUGHT);
    await open(page, { worker, key, held, pending: waiting("superseded", "pro_yearly"), startedDaysAgo: 2 });
    await expect.poll(() => worker.claimLog.includes(CHECKOUT), { timeout: 10000 }).toBe(true);
    await onLicence(page, BOUGHT);
  });

  test("a final answer to it (403 inactive) is recorded as for any checkout, and the next visit does not ask again", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 20 }) };
    worker.licences.set(HELD, held.claims);
    worker.licences.set(BOUGHT, [403, { ok: false, reason: "inactive" }]);
    worker.checkouts.set(CHECKOUT, BOUGHT);
    await open(page, { worker, key, held, pending: waiting("superseded"), startedDaysAgo: 1 });
    await expect
      .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("vt_billing_v1"))), { timeout: 10000 })
      .toMatchObject({ status: "unclaimed", claimReason: "inactive" });
    expect(worker.claimLog).toEqual([CHECKOUT]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await onLicence(page, HELD);
    await page.waitForTimeout(1000);
    expect(worker.claimLog).toEqual([CHECKOUT]);
  });

  test("control: past that week it is left as it is, neither asked about nor turned into an unconfirmed payment", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 20 }) };
    worker.licences.set(HELD, held.claims);
    worker.checkouts.set(CHECKOUT, HELD);
    await open(page, { worker, key, held, pending: waiting("superseded"), startedDaysAgo: 8 });
    await onLicence(page, HELD);
    // The page has settled its licence; give any claim it would send time to go out.
    await page.waitForTimeout(1500);
    expect(worker.claimLog).toEqual([]);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("vt_billing_v1")).status)).toBe("superseded");
  });
});

test.describe("VG-110 licences held aside, other pages and drift", () => {
  let key;
  test.beforeAll(async () => {
    key = await mintLicense({ origin: BASE });
  });

  test("a licence held aside with none in use (an older page cleared it) is used on the next load", async ({ page }) => {
    const worker = freshWorker();
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    await open(page, { worker, key, aside: [{ licenseId: BOUGHT, at: new Date().toISOString() }] });
    await onLicence(page, BOUGHT);
    expect(worker.licenseLog).toEqual([BOUGHT]);
  });

  test("malformed held storage is read safely: only well-formed ids are asked about, at most four, each once", async ({ page }) => {
    const worker = freshWorker();
    const ids = ["A", "B", "C", "D", "E"].map((c) => c.repeat(42) + "1");
    for (const id of ids) worker.licences.set(id, [404, { ok: false, reason: "not_found" }]);
    const aside = [
      { licenseId: "short" },
      { licenseId: 42 },
      null,
      "not-an-object",
      { licenseId: ids[0] },
      { licenseId: ids[0] },
      ...ids.slice(1).map((licenseId) => ({ licenseId }))
    ];
    await open(page, { worker, key, aside });
    // Settled: every id read has been asked about and dropped.
    await expect.poll(() => page.evaluate(() => window.VTLicense.getStatus().state), { timeout: 10000 }).toBe("none");
    await expect.poll(() => page.evaluate(() => window.VTLicense.heldLicenceIds()), { timeout: 10000 }).toEqual([]);
    expect(worker.licenseLog).toEqual(ids.slice(0, 4));
    expect((await granted(page)).pro).toBe(false);
    // Each answered for good (404): dropped, so the next check asks nothing.
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([]);
  });

  for (const raw of ["{not json", "{\"licenseId\":\"x\"}", "null"]) {
    test(`held storage that is not a list (${raw}) grants nothing and asks nothing`, async ({ page }) => {
      const worker = freshWorker();
      await open(page, { worker, key, aside: raw });
      await expect.poll(() => page.evaluate(() => window.VTLicense.getStatus().state), { timeout: 10000 }).toBe("none");
      expect(worker.licenseLog).toEqual([]);
      expect((await granted(page)).pro).toBe(false);
    });
  }

  test("a held licence the worker cannot be asked about now (503) is kept, and used once it answers", async ({ page }) => {
    const worker = freshWorker();
    worker.licences.set(BOUGHT, [503, { ok: false, reason: "unavailable" }]);
    await open(page, { worker, key, aside: [{ licenseId: BOUGHT }] });
    await expect.poll(() => worker.licenseLog.length, { timeout: 10000 }).toBe(1);
    expect((await granted(page)).pro).toBe(false);
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([BOUGHT]);
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    await recheck(page);
    await onLicence(page, BOUGHT);
  });

  test("signed in, a licence held aside is linked to the account, and a sign-out then forgets it", async ({ page }) => {
    const worker = freshWorker();
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 30 }) };
    worker.licences.set(HELD, held.claims);
    await open(page, { worker, key, held, aside: [{ licenseId: BOUGHT }], session: SESSION });
    // Neither independent network request is a completion signal for the
    // other. Require both, including their identity, before checking sign-out.
    await expect.poll(() => [...new Set(worker.linkLog.map((b) => b.licenseId))].sort(), {
      timeout: 10000, message: "both the held-aside and in-use licence must be linked"
    }).toEqual([BOUGHT, HELD].sort());
    expect(worker.linkLog.every((b) => b.authed)).toBe(true);
    // The account answers "nothing" while the link waits: that ends the licence in use, not the id being linked.
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([BOUGHT]);

    await page.evaluate(() => window.VTAccount.signOut());
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([]);
    const asked = worker.licenseLog.length;
    await recheck(page);
    expect(worker.licenseLog.length).toBe(asked);
    expect((await granted(page)).pro).toBe(false);
  });

  for (const signout of [false, true]) {
    test(`account answer before stored signature: ${signout ? "sign-out wins" : "both purchases are linked"}`, async ({ page }) => {
      const worker = freshWorker();
      const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 30 }) };
      worker.licences.set(HELD, held.claims);
      worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
      await page.addInitScript(gateSignatureChecks, true);
      // Mark the actual successful /me body read, while letting the real
      // WebCrypto call remain blocked. Do not mock its signature result.
      await page.addInitScript(() => {
        const fetch = window.fetch.bind(window);
        window.__meRead = false;
        window.fetch = async (...args) => {
          const response = await fetch(...args);
          if (String(args[0]).endsWith("/v1/me") && response.ok) {
            const json = response.json.bind(response);
            response.json = async () => {
              const data = await json();
              window.__meRead = true;
              return data;
            };
          }
          return response;
        };
      });
      await open(page, { worker, key, held, aside: [{ licenseId: BOUGHT }], session: SESSION });
      await expect.poll(() => page.evaluate(() => window.__held.length), { timeout: 10000, message: "initial signature is blocked" }).toBe(1);
      await page.waitForFunction(() => window.__meRead, null, { timeout: 10000 });
      try {
        expect(await page.evaluate(() => ({
          token: !!localStorage.getItem("vt_license_v1"),
          pro: !!window.VTLicense.getClaims(),
          account: window.VTAccount.getState().account
        })), "a successful account response cannot clear or trust an unchecked token").toEqual({ token: true, pro: false, account: null });
        expect(worker.linkLog, "no links until the initial signature settles").toEqual([]);
        if (signout) await page.evaluate(() => window.VTAccount.signOut());
      } finally {
        await page.evaluate(() => {
          window.__gating = false;
          window.__held[0]();
        });
      }
      await page.evaluate(() => window.VTAccount.refresh());
      if (signout) {
        expect(await page.evaluate(() => window.VTAccount.getState().signedIn)).toBe(false);
        expect(await page.evaluate(() => localStorage.getItem("vt_license_v1"))).toBeNull();
        expect(worker.linkLog).toEqual([]);
      } else {
        await expect.poll(() => [...new Set(worker.linkLog.map((b) => b.licenseId))].sort(), {
          timeout: 10000, message: "both valid purchases are linked after verification"
        }).toEqual([BOUGHT, HELD].sort());
        expect(worker.linkLog.every((b) => b.authed)).toBe(true);
      }
    });
  }

  test("signed in, a purchase claimed after the account answered and held aside is linked then, before a sign-out can forget it", async ({ page }) => {
    const worker = freshWorker();
    // A paid-up year in use, bought signed out; the month bought later lands only after the account has answered.
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_yearly", status: "active", days: 300 }) };
    worker.licences.set(HELD, held.claims);
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_monthly", status: "active", days: 30 }));
    await open(page, { worker, key, held, pending: waiting("unclaimed"), session: SESSION });
    // The account has answered: it named neither licence, and the one in use is being linked by its own rule.
    await expect.poll(() => worker.linkLog.some((b) => b.licenseId === HELD && b.authed), { timeout: 10000 }).toBe(true);
    expect(worker.linkLog.some((b) => b.licenseId === BOUGHT)).toBe(false);

    worker.checkouts.set(CHECKOUT, BOUGHT);
    const out = await page.evaluate(() => window.VTBilling.resumePendingClaim({ force: true }));
    expect(out && out.ok).toBe(true);
    // The year outlasts the month: the year stays in use and the month is held beside it.
    await onLicence(page, HELD);
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([BOUGHT]);
    // Linked as it lands, not on the next load: a sign-out before then would forget it.
    await expect.poll(() => worker.linkLog.filter((b) => b.licenseId === BOUGHT && b.authed).length, { timeout: 5000 }).toBe(1);
    // Once per page: the link is kept pending by the account (202 here), so the next change the page hears does not send it again.
    await recheck(page);
    await page.waitForTimeout(500);
    expect(worker.linkLog.filter((b) => b.licenseId === BOUGHT).length).toBe(1);
    await page.evaluate(() => window.VTAccount.signOut());
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([]);
    expect(worker.linkLog.filter((b) => b.licenseId === BOUGHT).length).toBe(1);
  });

  test("signed in, a held licence the account already names is taken from the account and never sent to be linked", async ({ page }) => {
    let release;
    const worker = freshWorker({ meGate: new Promise((resolve) => (release = resolve)) });
    // Not answerable by its id just now: only the account's answer can move it.
    worker.licences.set(BOUGHT, [503, { ok: false, reason: "unavailable" }]);
    const linked = { ...paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }), accountId: ACCOUNT.id, source: "paid" };
    worker.me = { ...meBody(), entitlement: { pro: true, plan: "pro_yearly", status: "active", source: "paid", provider: "creem", periodEnd: linked.periodEnd }, licenseId: BOUGHT, token: await key.sign(linked) };
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 30 }) };
    worker.licences.set(HELD, held.claims);
    // The page hears a change before the account has answered: a waiting checkout claimed on load (the licence in use, again).
    worker.checkouts.set(CHECKOUT, HELD);
    await open(page, { worker, key, held, pending: waiting(), aside: [{ licenseId: BOUGHT }], session: SESSION });
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("vt_billing_v1")).status), { timeout: 10000 }).toBe("active");
    await page.waitForTimeout(300);
    release();
    await onLicence(page, BOUGHT);
    await expect.poll(() => page.evaluate(() => window.VTLicense.heldLicenceIds()), { timeout: 5000 }).toEqual([]);
    await recheck(page);
    await page.waitForTimeout(500);
    // The licence in use is linked before the account's token replaces it (VG-83); the one the account names never is.
    expect(worker.linkLog.some((b) => b.licenseId === HELD)).toBe(true);
    expect(worker.linkLog.filter((b) => b.licenseId === BOUGHT)).toEqual([]);
  });

  test("signed in, a held licence the account has linked is no longer held, so the next load does not link it again", async ({ page }) => {
    const worker = freshWorker({ linkMade: true });
    // The worker cannot answer for it by its id just now, so the page cannot take it up itself: only the link moves it.
    worker.licences.set(BOUGHT, [503, { ok: false, reason: "unavailable" }]);
    // Linked, the account names the licence and signs its own token for it.
    const linked = { ...paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }), accountId: ACCOUNT.id, source: "paid" };
    worker.me = { ...meBody(), entitlement: { pro: true, plan: "pro_yearly", status: "active", source: "paid", provider: "creem", periodEnd: linked.periodEnd }, licenseId: BOUGHT, token: await key.sign(linked) };
    // Before the link is made the account answers with nothing: the id is linked, and held until it is.
    worker.meBeforeLink = meBody();
    await open(page, { worker, key, aside: [{ licenseId: BOUGHT }], session: SESSION });
    await expect.poll(() => worker.linkLog.filter((b) => b.licenseId === BOUGHT).length, { timeout: 10000 }).toBe(1);
    await expect.poll(() => page.evaluate(() => window.VTLicense.heldLicenceIds()), { timeout: 10000 }).toEqual([]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.evaluate(() => window.VTAccount.refresh());
    expect(worker.linkLog.filter((b) => b.licenseId === BOUGHT).length).toBe(1);
  });

  test("signed in, a held licence linked to an account that names another licence of its own is no longer held either", async ({ page }) => {
    const worker = freshWorker({ linkMade: true });
    worker.licences.set(BOUGHT, [503, { ok: false, reason: "unavailable" }]);
    // The account answers with its own longer licence, before and after the link: the link is made, and the account holds the purchase.
    const ACCOUNT_LIC = "AccountAccountAccountAccountAccountAccoun03";
    const own = { ...paidClaims(ACCOUNT_LIC, { plan: "pro_yearly", status: "active", days: 365 }), accountId: ACCOUNT.id, source: "paid" };
    worker.me = { ...meBody(), entitlement: { pro: true, plan: "pro_yearly", status: "active", source: "paid", provider: "creem", periodEnd: own.periodEnd }, licenseId: ACCOUNT_LIC, token: await key.sign(own) };
    await open(page, { worker, key, aside: [{ licenseId: BOUGHT }], session: SESSION });
    await onLicence(page, ACCOUNT_LIC);
    await expect.poll(() => worker.linkLog.filter((b) => b.licenseId === BOUGHT && b.authed).length, { timeout: 10000 }).toBe(1);
    await expect.poll(() => page.evaluate(() => window.VTLicense.heldLicenceIds()), { timeout: 10000 }).toEqual([]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.evaluate(() => window.VTAccount.refresh());
    expect(worker.linkLog.filter((b) => b.licenseId === BOUGHT).length).toBe(1);
  });

  test("signed in, an account that answers \"nothing\" ends the licence in use but keeps the ids still being linked", async ({ page }) => {
    const worker = freshWorker();
    // Not answerable by id just now (so the page cannot take it up itself), and the link is not made yet (202).
    worker.licences.set(BOUGHT, [503, { ok: false, reason: "unavailable" }]);
    await open(page, { worker, key, aside: [{ licenseId: BOUGHT }], session: SESSION });
    await expect.poll(() => worker.linkLog.some((b) => b.licenseId === BOUGHT && b.authed), { timeout: 10000 }).toBe(true);
    await page.evaluate(() => window.VTAccount.refresh());
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([BOUGHT]);
    expect((await granted(page)).pro).toBe(false);
  });

  test("an account's own token is replaced by a claimed purchase, and is not held aside: the account holds it", async ({ page }) => {
    const worker = freshWorker();
    const ACCOUNT_LIC = "AccountAccountAccountAccountAccountAccoun03";
    const accountClaims = { ...paidClaims(ACCOUNT_LIC, { plan: "pro_monthly", status: "active", days: 30 }), accountId: ACCOUNT.id, source: "paid" };
    worker.me = { ...meBody(), entitlement: { pro: true, plan: "pro_monthly", status: "active", source: "paid", provider: "creem", periodEnd: accountClaims.periodEnd }, licenseId: ACCOUNT_LIC, token: await key.sign(accountClaims) };
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    worker.checkouts.set(CHECKOUT, BOUGHT);
    // The account answers only after the claim is placed, so its answer cannot tidy up what the claim did.
    let release;
    worker.meGate = new Promise((resolve) => (release = resolve));
    await open(page, { worker, key, held: { id: ACCOUNT_LIC, claims: accountClaims }, pending: waiting("pending", "pro_yearly"), session: SESSION });
    await expect.poll(() => worker.claimLog.includes(CHECKOUT), { timeout: 10000 }).toBe(true);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("vt_billing_v1")).status), { timeout: 10000 }).toBe("active");
    await onLicence(page, BOUGHT);
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([]);
    release();
    await expect.poll(() => worker.linkLog.some((b) => b.licenseId === BOUGHT && b.authed), { timeout: 10000 }).toBe(true);
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([]);
  });

  test("control: signed out, nothing held aside is sent to any account", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 30 }) };
    worker.licences.set(HELD, held.claims);
    await open(page, { worker, key, held, aside: [{ licenseId: BOUGHT }] });
    await onLicence(page, HELD);
    await page.waitForTimeout(1000);
    expect(worker.linkLog).toEqual([]);
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([BOUGHT]);
  });
});

test.describe("VG-110 with tabs that follow each other (#66: QA-88, XT-1, XT-6, RT4-XT-1)", () => {
  let key;
  test.beforeAll(async () => {
    key = await mintLicense({ origin: BASE });
  });

  /** What this browser has stored, read from one of its pages. */
  const stored = (page) =>
    page.evaluate(() => ({
      inUse: JSON.parse(localStorage.getItem("vt_license_v1") || "null")?.licenseId || null,
      held: localStorage.getItem("vt_license_held_v1")
    }));

  test("signing out on a page without js/license.js forgets the ids held aside too, as the app's own sign-out does", async ({ page }) => {
    const worker = freshWorker();
    const held = { id: HELD, claims: paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 30 }) };
    worker.licences.set(HELD, held.claims);
    await open(page, { worker, key, held, aside: [{ licenseId: BOUGHT }], session: SESSION, path: "guide.html" });
    await page.waitForFunction(() => !!window.VTAccount && !window.VTLicense);
    expect((await stored(page)).held).not.toBeNull();
    await page.evaluate(() => window.VTAccount.signOut());
    // The next person on this browser finds neither the licence nor the ids to take it up again by.
    expect(await stored(page)).toEqual({ inUse: null, held: null });
  });

  test("a session the worker refused keeps the ids held aside, as it keeps an unlinked purchase: the next sign-in links them", async ({ page }) => {
    const worker = freshWorker();
    // Not answerable by id just now, so the page cannot take it up itself.
    worker.licences.set(BOUGHT, [503, { ok: false, reason: "unavailable" }]);
    await open(page, { worker, key, aside: [{ licenseId: BOUGHT }], session: "sess-lapsed" });
    await expect.poll(() => page.evaluate(() => window.VTAccount.getState().signedIn), { timeout: 10000 }).toBe(false);
    expect(await page.evaluate(() => window.VTLicense.heldLicenceIds())).toEqual([BOUGHT]);
    // Control: a sign-out the person makes forgets them (see "sign-out then forgets it").
  });

  test("a tab taking up a held licence stores nothing over the licence another tab stored meanwhile", async ({ context }) => {
    let release;
    const worker = freshWorker({ licenseGate: { [BOUGHT]: new Promise((resolve) => (release = resolve)) } });
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    const other = paidClaims(HELD, { plan: "pro_monthly", status: "active", days: 30 });
    worker.licences.set(HELD, other);
    const a = await context.newPage();
    // Nothing in use and a licence held aside: this tab asks the worker for it on load.
    await open(a, { worker, key, aside: [{ licenseId: BOUGHT }] });
    await expect.poll(() => worker.licenseLog.includes(BOUGHT), { timeout: 10000 }).toBe(true);
    const b = await context.newPage();
    await open(b, { worker, key });
    const token = await key.sign(other);
    await b.evaluate(([t, id]) => window.VTLicense.adopt(t, id), [token, HELD]);
    await expect.poll(() => a.evaluate(() => window.VTLicense.getStatus().licenseId), { timeout: 5000 }).toBe(HELD);
    release();
    await a.waitForTimeout(800);
    expect((await stored(a)).inUse).toBe(HELD);
    expect(await a.evaluate(() => window.VTLicense.getStatus().licenseId)).toBe(HELD);
    expect(await b.evaluate(() => window.VTLicense.getStatus().licenseId)).toBe(HELD);
  });

  test("a tab taking up a held licence stores nothing once another tab has cleared the licences (a sign-out there)", async ({ context }) => {
    let release;
    const worker = freshWorker({ licenseGate: { [BOUGHT]: new Promise((resolve) => (release = resolve)) } });
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    const a = await context.newPage();
    await open(a, { worker, key, aside: [{ licenseId: BOUGHT }] });
    await expect.poll(() => worker.licenseLog.includes(BOUGHT), { timeout: 10000 }).toBe(true);
    const b = await context.newPage();
    await open(b, { worker, key });
    // What a sign-out in that tab does to the licences (js/account.js forgetLicence).
    await b.evaluate(() => window.VTLicense.clear());
    release();
    await a.waitForTimeout(800);
    expect(await stored(a)).toEqual({ inUse: null, held: null });
    expect((await granted(a)).pro).toBe(false);
    expect((await granted(b)).pro).toBe(false);
  });

  test("control: with no other tab, the held licence answered is taken up", async ({ page }) => {
    let release;
    const worker = freshWorker({ licenseGate: { [BOUGHT]: new Promise((resolve) => (release = resolve)) } });
    worker.licences.set(BOUGHT, paidClaims(BOUGHT, { plan: "pro_yearly", status: "active", days: 365 }));
    await open(page, { worker, key, aside: [{ licenseId: BOUGHT }] });
    await expect.poll(() => worker.licenseLog.includes(BOUGHT), { timeout: 10000 }).toBe(true);
    release();
    await onLicence(page, BOUGHT);
    expect((await stored(page)).inUse).toBe(BOUGHT);
  });
});
