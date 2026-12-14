/**
 * Whose purchase it is, on a browser more than one person signs in on (a
 * family computer, a shared phone), and what happens to a licence bought
 * signed out when the buyer signs in to an account that has a token of its
 * own. Red-team findings authz-1, client-1 and money-1 (round one on the
 * subscription branch, fixed in d69fd73).
 *
 * The defects:
 * - authz-1 / client-1: Ana pays signed in and comes back before Creem's
 *   webhook, so the link to her account is answered 202 and kept as a
 *   pending link (vt_pending_link_v1). It named nobody. Ana signed out,
 *   Bruno signed in, and his sign-in sent Ana's checkout reference to
 *   /v1/me/link with his session: the worker links a purchase to whoever
 *   asks first, so Bruno got Ana's Pro (and her Creem portal) and Ana's own
 *   link was refused as already linked.
 * - client-1, second path: the checkout still waiting to be claimed
 *   (vt_billing_v1, status pending) also outlived sign-out. Claimed on
 *   Bruno's next visit, the anonymous licence it brings was linked to Bruno
 *   by the "never drop a paid licence before linking it" rule.
 * - money-1: a buyer the site could not sign in (VG-88) pays signed out and
 *   holds the licence in this browser with no account on it. Signing in
 *   later to an account with a trial or a gift running, the account's own
 *   token replaced the paid one and nothing linked it: when the trial ended
 *   the browser was free while Creem kept charging.
 *
 * The oracle is what the stand-in worker ends up holding (which account the
 * licence is linked to, and with whose session each link was asked for) and
 * what the next visit shows, plus what this page load sent: every request to
 * the worker is noted as it leaves (`window.__vtSent`), so "nothing was sent"
 * is read after the call that would have sent it has returned, not after a
 * sleep.
 *
 * Between one person signing out and the next signing in, the tab is
 * reloaded (they left; the next person opens the site later). In one tab the
 * return page's own claim keeps retrying for about 17 s after sign-out, which
 * is a separate gap (see the round's report), not what these pin.
 *
 * The worker is stood in for at the shipped worker's own host, which the
 * page's Content Security Policy allows, so these run under the real policy.
 * Licence tokens are signed with a throwaway key, so the check that grants
 * Pro is the real one. Each sign-in gets a new session token, as the real
 * worker issues them: a pending link that only matched the session it was
 * written under would never be retried by its own account after signing in
 * again, and the controls below would see it.
 */
const { test, expect } = require("@playwright/test");
const { mintLicense, patchBillingConfig } = require("./helpers/billing");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const API = "https://vocal-studio-entitlements.vocalstudio-pe.workers.dev";
const DAY = 86400;
const CODE = "424242";
const ANA = { key: "ana", id: "acct_owner_ana", email: "ana@example.test" };
const BRUNO = { key: "bruno", id: "acct_owner_bruno", email: "bruno@example.test" };
const PEOPLE = [ANA, BRUNO];
/** The one paid licence in these stories, as the worker mints ids: 43 base64url characters. */
const LIC = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";
/** Creem's checkout that licence came from. */
const CHECKOUT = "ch_owner_1";
const CHECKOUT_REF = { provider: "creem", sessionId: CHECKOUT };
/** The id of an account's own trial or gift, which is what a grant's token carries as `sub`. */
const GRANT_ID = "grant_owner_1";
const REFUSALS = { 202: "pending", 404: "not_found", 409: "already_linked" };
const FREE = { pro: false, provider: null, accountId: null };

/**
 * Mutable state of the stand-in worker. `landed`: Creem's webhook has
 * arrived, so the checkout has a licence. `owner`: the account that licence
 * is linked to (the first to link it keeps it, as grants.js linkLicense
 * does). `grants`: account id to "trial" or "gift", a token of its own.
 * `meGate`: a promise /v1/me waits on, for an account answer slower than the
 * page. `claimGate`: one /v1/claim waits on, for a claim slower than the
 * account's answer; `claimGateAfter` permits that many answers before
 * holding a request, and `claimsHeld` counts the claims that reached it.
 * `linkGate`: one /v1/me/link waits on, so no link answer stands in for the
 * account's own. `waiting`: checkout references of other purchases still
 * settling, answered 202 whatever else has landed.
 */
function freshWorker(over) {
  return {
    landed: false,
    owner: null,
    grants: {},
    sessions: new Map(),
    live: new Set(),
    links: [],
    claims: 0,
    meGate: null,
    // A path whose next request is refused (401), as the worker answers a session ended elsewhere.
    refuseNext: null,
    claimGate: null,
    claimGateAfter: 0,
    claimsHeld: 0,
    linkGate: null,
    waiting: new Set(),
    ...(over || {})
  };
}

/** A new session for `person`, as /v1/auth/email/verify issues one. */
function issueSession(worker, person) {
  const token = `sess-${person.key}-${worker.sessions.size + 1}`;
  worker.sessions.set(token, person.id);
  worker.live.add(token);
  return token;
}

/** The claims of the paid Creem licence; `accountId` only on one minted for an account. */
function licenceClaims(accountId) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: "vocal-studio-entitlements",
    sub: LIC,
    aud: BASE,
    plan: "pro_monthly",
    status: "active",
    provider: "creem",
    iat: now,
    exp: now + 3 * DAY,
    periodEnd: now + 30 * DAY,
    ...(accountId ? { accountId, source: "paid" } : {})
  };
}

/** The account's entitlement, as resolveEntitlement reports it: the paid licence outlasts a grant. */
function entitlementOf(worker, accountId) {
  const now = Math.floor(Date.now() / 1000);
  if (worker.owner === accountId) {
    return { pro: true, plan: "pro_monthly", status: "active", source: "paid", provider: "creem", periodEnd: now + 30 * DAY };
  }
  const kind = worker.grants[accountId];
  if (kind) return { pro: true, plan: "pro_monthly", status: "active", source: kind, provider: null, periodEnd: now + 7 * DAY };
  return { pro: false, plan: null, status: "free", source: null, provider: null, periodEnd: null };
}

/** The `/v1/me` body for an account; a grant's token names the grant and its kind (api.js licenseTokenForResolution). */
async function meBody(worker, license, accountId) {
  const person = PEOPLE.find((p) => p.id === accountId);
  const ent = entitlementOf(worker, accountId);
  const sub = ent.source === "paid" ? LIC : ent.pro ? GRANT_ID : null;
  const token = sub
    ? await license.sign({ ...licenceClaims(accountId), sub, source: ent.source, provider: ent.provider || ent.source })
    : null;
  return {
    ok: true,
    account: { id: person.id, email: person.email, role: "member", trialUsed: true, createdAt: 1 },
    entitlement: ent,
    grants: [],
    paid: [],
    billingRails: ent.source === "paid" ? ["creem"] : [],
    licenseId: sub,
    token
  };
}

/** `/v1/auth/email/verify`: a new session and the account as it stands. */
async function verifyAnswer(worker, license, body) {
  const person = PEOPLE.find((p) => p.email === body.email);
  if (!person || body.code !== CODE) return [401, { ok: false, reason: "bad_code" }];
  const sessionToken = issueSession(worker, person);
  return [200, { ...(await meBody(worker, license, person.id)), sessionToken, expiresAt: 4102444800 }];
}

/**
 * `/v1/me/link`, as the real route answers: 202 for a checkout whose webhook
 * has not landed, 409 for a purchase another account already holds, else the
 * purchase is now this account's.
 */
async function linkAnswer(worker, license, who, body) {
  const settling = !!body.sessionId && worker.waiting.has(body.sessionId);
  const known = settling || body.licenseId === LIC || (body.provider === "creem" && body.sessionId === CHECKOUT);
  let status = 200;
  if (!known) status = 404;
  else if (body.sessionId && (settling || !worker.landed)) status = 202;
  else if (worker.owner && worker.owner !== who) status = 409;
  else worker.owner = who;
  worker.links.push({ who, body, status });
  if (status !== 200) return [status, { ok: false, reason: REFUSALS[status] }];
  return [200, await meBody(worker, license, who)];
}

/** `/v1/claim`: pending until the webhook lands, then the anonymous licence. */
async function claimAnswer(worker, license) {
  worker.claims += 1;
  if (!worker.landed) return [202, { ok: false, reason: "pending" }];
  return [200, { ok: true, token: await license.sign(licenceClaims(null)), licenseId: LIC }];
}

/** The routes that need no session, or null. */
function openRoute(worker, license, path, body) {
  if (path === "/v1/events") return [200, { ok: true }];
  if (path === "/v1/health") return [200, health()];
  if (path === "/v1/auth/methods") return [200, { ok: true, email: true, google: false, googleClientId: null, trialDays: 7 }];
  if (path === "/v1/auth/email/start") return [200, { ok: true, sent: true, expiresInSeconds: 900 }];
  if (path === "/v1/auth/email/verify") return verifyAnswer(worker, license, body);
  if (path === "/v1/claim") return claimAnswer(worker, license);
  return null;
}

/** The routes that carry a session: sign-out, and /v1/me and below, for whoever it belongs to. */
async function sessionRoute(worker, license, request, path, body) {
  const token = (request.headers().authorization || "").replace(/^Bearer /, "");
  const who = worker.live.has(token) ? worker.sessions.get(token) : null;
  if (path === "/v1/auth/logout") {
    worker.live.delete(token);
    return [200, { ok: true }];
  }
  if (!who || worker.refuseNext === path) {
    worker.refuseNext = null;
    return [401, { ok: false, reason: "no_session" }];
  }
  if (path === "/v1/me") return [200, await meBody(worker, license, who)];
  if (path === "/v1/me/link") return linkAnswer(worker, license, who, body);
  if (path === "/v1/me/progress") return [200, { ok: true, profiles: [], rev: 0, doc: null, updatedAt: 1 }];
  // Nobody in these stories is an admin: the admin page shows its "not an admin" gate, with its Salir.
  if (path.startsWith("/v1/admin/")) return [403, { ok: false, reason: "forbidden" }];
  return [404, { ok: false, reason: "not_found" }];
}

/** What the stand-in worker answers, as `[status, body]`. */
async function answer(worker, license, request) {
  const path = new URL(request.url()).pathname;
  let body = {};
  try {
    body = request.postDataJSON() || {};
  } catch {
    body = {};
  }
  if (path === "/v1/me" && worker.meGate) await worker.meGate;
  if (path === "/v1/me/link" && worker.linkGate) await worker.linkGate;
  if (path === "/v1/claim" && worker.claimGate && worker.claims >= worker.claimGateAfter) {
    worker.claimsHeld += 1;
    await worker.claimGate;
  }
  return openRoute(worker, license, path, body) || sessionRoute(worker, license, request, path, body);
}

/** The worker's health: accounts and Creem configured. */
function health() {
  return {
    ok: true,
    signingKeyConfigured: true,
    accountsConfigured: true,
    creemConfigured: true,
    creemCheckoutConfigured: true,
    creemPortalConfigured: true,
    mercadopagoConfigured: true,
    authMethods: { email: true, google: false, googleClientId: null, trialDays: 7 },
    siteOrigin: BASE
  };
}

/**
 * Runs in the page before any of its scripts, on every load: seeds storage
 * once per tab, and notes every request to the worker as it leaves, so a
 * request the page sent is in `window.__vtSent` the moment the call that
 * sent it returns.
 * @param {{api: string, session: string|null, stored: string|null, pending: object|null, claim: object|null, lic: string}} seed What to seed.
 */
function seedAndWatch(seed) {
  const put = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  try {
    localStorage.setItem("vt_tour_v1", "1");
    localStorage.setItem("vt_lang", "en");
    sessionStorage.setItem("vt_e2e", "1");
    if (!sessionStorage.getItem("vt_seeded")) {
      sessionStorage.setItem("vt_seeded", "1");
      if (seed.session) put("vt_account_session_v1", { token: seed.session, expiresAt: 4102444800 });
      if (seed.stored) put("vt_license_v1", { licenseId: seed.lic, token: seed.stored, storedAt: new Date().toISOString() });
      if (seed.pending) put("vt_pending_link_v1", seed.pending);
      if (seed.claim) put("vt_billing_v1", seed.claim);
    }
  } catch {
    /* ignore */
  }
  const sent = [];
  window.__vtSent = sent;
  const send = window.fetch;
  const note = (url, init) => {
    const headers = (init && init.headers) || {};
    sent.push({ path: new URL(url).pathname, auth: headers.authorization || "", body: (init && init.body) || null });
  };
  window.fetch = function watched(input, init) {
    const url = String((input && input.url) || input);
    if (url.startsWith(seed.api)) note(url, init);
    return send.apply(this, arguments);
  };
}

/**
 * Stand the worker in, and optionally leave a session (issued by the
 * stand-in), a licence token, a pending link and a checkout waiting to be
 * claimed (as the return page writes it) in storage.
 * @param {import('@playwright/test').Page} page Page.
 * @param {object} worker From `freshWorker`.
 * @param {object} license From `mintLicense`.
 * @param {{session?: string, stored?: string, pending?: object, claim?: object}} [opts] Extras.
 */
async function install(page, worker, license, opts) {
  const o = opts || {};
  await patchBillingConfig(page, {
    verification: { publicKeyJwk: license.publicKeyJwk, required: true, revalidateHours: 24 * 365 }
  });
  await page.route(`${API}/**`, async (route) => {
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    }
    const [status, body] = await answer(worker, license, route.request());
    return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
  await page.addInitScript(seedAndWatch, { api: API, session: o.session || null, stored: o.stored || null, pending: o.pending || null, claim: o.claim || null, lic: LIC });
}

/** Load a page of the site and wait for the account layer. */
async function open(page, query) {
  await page.goto(`${BASE}/index.html${query || ""}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTBilling && !!window.VTAccount && !!window.VTLicense, null, { timeout: 10000 });
}

/** Wait until the page knows the account signed in is `person`. */
async function accountIs(page, person) {
  await page.waitForFunction((id) => window.VTAccount.getState().account?.id === id, person.id, { timeout: 10000 });
}

/** Open the account panel, from the phone menu when that is where the door is. */
async function openPanel(page) {
  if (await page.locator("#account-modal").isVisible()) return;
  if (!(await page.locator("#btn-account").isVisible()) && (await page.locator("#btn-more").isVisible())) {
    await page.click("#btn-more");
  }
  await page.click("#btn-account");
  await expect(page.locator("#account-modal")).toBeVisible();
}

/** Sign in through the panel's emailed-code form, as a person would. */
async function signInByCode(page, person) {
  await openPanel(page);
  await expect(page.locator("#account-signin")).toBeVisible();
  await page.fill("#account-email", person.email);
  await page.click("#account-email-submit");
  await expect(page.locator("#account-code-form")).toBeVisible();
  await page.fill("#account-code", CODE);
  await page.click("#account-code-submit");
  await expect(page.locator("#account-logged-in")).toBeVisible();
  await accountIs(page, person);
}

/** Sign out from the panel's own button. */
async function signOutByPanel(page) {
  await openPanel(page);
  await page.click("#btn-logout");
  await expect(page.locator("#account-logged-out")).toBeVisible({ timeout: 8000 });
}

/** Open the Pro dialog. */
async function openPricing(page) {
  await page.locator("#btn-pro, #btn-pricing, [data-open-pricing]").first().click();
  await expect(page.locator("#pricing-modal")).toBeVisible();
}

/** Close the Pro dialog. */
async function closePricing(page) {
  await page.click("#pricing-close");
  await expect(page.locator("#pricing-modal")).toBeHidden();
}

/**
 * The pending link as stored, or null. The page keeps a list of them (red
 * team states-2); these cases make one at most, so that one entry comes back,
 * and a list of several comes back whole, which no single reference matches.
 */
function pendingNow(page) {
  return page.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem("vt_pending_links_v2") || "null");
    return Array.isArray(kept) && kept.length === 1 ? kept[0] : kept;
  });
}

/** Whether this browser still has a checkout waiting for its licence. */
function claimWaiting(page) {
  return page.evaluate(() => window.VTBilling.hasPendingClaim());
}

/** What this browser's licence says right now. */
function licenceNow(page) {
  return page.evaluate(() => {
    const claims = window.VTLicense.getClaims();
    return { pro: !!claims, provider: claims?.provider || null, accountId: claims?.accountId || null };
  });
}

/**
 * The requests to `path` this page load has sent, each as `{who, body}`:
 * `who` is the account whose session it carried (null for none).
 */
async function sentTo(page, worker, path) {
  const sent = await page.evaluate(() => window.__vtSent.slice());
  return sent
    .filter((r) => r.path === path)
    .map((r) => ({ who: worker.sessions.get(r.auth.replace(/^Bearer /, "")) || null, body: r.body ? JSON.parse(r.body) : null }));
}

/** The links the stand-in worker was asked for under `person`'s sessions. */
function linksBy(worker, person) {
  return worker.links.filter((l) => l.who === person.id).map((l) => l.body);
}

/**
 * Ana pays signed in and comes back before the webhook: her link is told to
 * wait and kept, and the checkout waits for its licence. She signs out and
 * leaves (the tab is loaded again, signed out).
 */
async function anaPaysAndLeaves(page, worker, license) {
  await install(page, worker, license, { session: issueSession(worker, ANA) });
  await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
  await accountIs(page, ANA);
  await expect.poll(() => linksBy(worker, ANA), { timeout: 5000 }).toContainEqual(CHECKOUT_REF);
  expect(worker.links.map((l) => l.status), "precondition: the webhook is later than Ana").not.toContain(200);
  await expect.poll(() => pendingNow(page)).toMatchObject(CHECKOUT_REF);
  await signOutByPanel(page);
  await open(page, "");
}

// authz-1, client-1: the pending link names who wrote it, and only they retry it.
test.describe("a pending link is retried only by the account that wrote it", () => {
  test.use({ locale: "en-US", timezoneId: "America/New_York" });

  test("Ana's pending link is not sent with Bruno's session when he signs in after her on the same browser", async ({ page }) => {
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker();
    await anaPaysAndLeaves(page, worker, license);
    // Kept for Ana, not dropped at sign-out: the control below links it to her.
    expect(await pendingNow(page)).toMatchObject(CHECKOUT_REF);
    // The webhook lands: from here, whoever links that checkout gets it.
    worker.landed = true;

    await signInByCode(page, BRUNO);
    // Wrong (before): his sign-in sent Ana's checkout reference with his
    // session, the worker linked it to him, and Ana's own link got a 409.
    expect(await sentTo(page, worker, "/v1/me/link")).toEqual([]);

    // His next visit, and the in-page retry (called as its timer would), do not either.
    await open(page, "");
    await accountIs(page, BRUNO);
    expect(await page.evaluate(() => window.VTAccount.retryPendingLink())).toBeNull();
    expect(await sentTo(page, worker, "/v1/me/link")).toEqual([]);
    expect(linksBy(worker, BRUNO)).toEqual([]);
    expect(worker.owner).toBeNull();
    expect(await licenceNow(page)).toEqual(FREE);
  });

  test("control: Ana, signing back in after Bruno has been and gone, links it to herself", async ({ page }) => {
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker();
    await anaPaysAndLeaves(page, worker, license);
    worker.landed = true;
    await signInByCode(page, BRUNO);
    await signOutByPanel(page);

    // A new session for Ana: the record has to name her account, not only the session that wrote it.
    await signInByCode(page, ANA);
    await expect.poll(() => worker.owner, { timeout: 5000 }).toBe(ANA.id);
    expect(linksBy(worker, ANA).at(-1)).toEqual(CHECKOUT_REF);
    expect(linksBy(worker, BRUNO)).toEqual([]);
    await expect.poll(() => pendingNow(page)).toBeNull();
    await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
  });

  test("a pending link that names nobody (stored before this fix) is not sent with whoever signs in", async ({ page }) => {
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker({ landed: true });
    // The record as the code before d69fd73 wrote it: the checkout and when, nothing about who.
    await install(page, worker, license, { pending: { ...CHECKOUT_REF, at: Date.now() - 60000 } });
    await open(page, "");
    await signInByCode(page, BRUNO);
    // Wrong: with nobody named, anybody's session would do.
    expect(await sentTo(page, worker, "/v1/me/link")).toEqual([]);
    expect(await page.evaluate(() => window.VTAccount.retryPendingLink())).toBeNull();
    expect(await sentTo(page, worker, "/v1/me/link")).toEqual([]);
    expect(worker.owner).toBeNull();
  });

  test("control: a pending link written before the page heard from the account is retried by the session that wrote it", async ({ page }) => {
    const license = await mintLicense({ origin: BASE });
    let answerMe;
    const worker = freshWorker({ meGate: new Promise((resolve) => (answerMe = resolve)) });
    await install(page, worker, license, { session: issueSession(worker, ANA) });
    await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
    await expect.poll(() => linksBy(worker, ANA), { timeout: 5000 }).toEqual([CHECKOUT_REF]);
    await expect.poll(() => pendingNow(page)).toMatchObject(CHECKOUT_REF);
    // Precondition: the reference was kept before the page knew whose account this is.
    expect(await page.evaluate(() => window.VTAccount.getState().account)).toBeNull();

    worker.meGate = null;
    answerMe();
    await accountIs(page, ANA);
    // Wrong: taken for nobody's, the session that wrote it never asks again
    // (the account's answer is often slower than the page, so this is the usual case).
    await expect.poll(() => linksBy(worker, ANA).length, { timeout: 5000 }).toBeGreaterThanOrEqual(2);
    expect(linksBy(worker, ANA).every((b) => b.sessionId === CHECKOUT)).toBe(true);
  });
});

// client-1, second path: the checkout waiting for its licence goes at sign-out.
test.describe("signing out drops a checkout still waiting to be claimed", () => {
  test.use({ locale: "en-US", timezoneId: "America/New_York" });

  test("Ana's checkout waiting for its licence goes when she signs out, so Bruno's visits neither claim nor link it", async ({ page }) => {
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker();
    await install(page, worker, license, { session: issueSession(worker, ANA) });
    await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
    await accountIs(page, ANA);
    await expect.poll(() => claimWaiting(page)).toBe(true);
    await expect.poll(() => worker.claims, { timeout: 5000 }).toBeGreaterThan(0);

    await signOutByPanel(page);
    // Wrong (before): it stayed, for the next visit to claim.
    expect(await claimWaiting(page)).toBe(false);

    // Ana leaves; the next visit claims nothing and offers nobody "I already paid" for it.
    await open(page, "");
    expect(await sentTo(page, worker, "/v1/claim")).toEqual([]);
    await openPricing(page);
    await expect(page.locator("#btn-recheck-payment")).toBeHidden();
    await closePricing(page);

    // The webhook lands; Bruno signs in on this browser and comes back.
    worker.landed = true;
    await signInByCode(page, BRUNO);
    await open(page, "");
    await accountIs(page, BRUNO);
    // A later refresh, as the sync and the licence refresher make.
    await page.evaluate(() => window.VTAccount.refresh());
    // Wrong (before): the claim brought Ana's licence into the browser and
    // the next refresh linked it to Bruno by its id.
    expect(await sentTo(page, worker, "/v1/claim")).toEqual([]);
    expect(await sentTo(page, worker, "/v1/me/link")).toEqual([]);
    expect(worker.owner).toBeNull();
    expect(await licenceNow(page)).toEqual(FREE);
  });

  test("control: a buyer who paid signed out (VG-88) keeps the checkout waiting until its licence lands", async ({ page }) => {
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker();
    await install(page, worker, license);
    await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
    await expect.poll(() => claimWaiting(page)).toBe(true);
    await expect.poll(() => worker.claims, { timeout: 5000 }).toBeGreaterThan(0);
    await openPricing(page);
    await expect(page.locator("#btn-recheck-payment")).toBeVisible();

    // Their next visit: still waiting. Nobody signed out, so nothing drops it.
    await open(page, "");
    expect(await claimWaiting(page)).toBe(true);

    // The webhook lands, and the visit after picks the licence up, with no account to link it to.
    worker.landed = true;
    await open(page, "");
    await expect.poll(() => licenceNow(page), { timeout: 8000 }).toEqual({ pro: true, provider: "creem", accountId: null });
    expect(await sentTo(page, worker, "/v1/me/link")).toEqual([]);
  });
});

// money-1: the VG-88 buyer's licence is linked before a trial or gift token replaces it.
test.describe("a paid licence held in the browser is linked before the account's own token replaces it", () => {
  test.use({ locale: "en-US", timezoneId: "America/New_York" });

  for (const kind of ["trial", "gift"]) {
    test(`a licence bought signed out is linked to the account before its ${kind} token replaces it, and outlasts the ${kind}`, async ({ page }) => {
      const license = await mintLicense({ origin: BASE });
      const worker = freshWorker({ landed: true, grants: { [ANA.id]: kind } });
      await install(page, worker, license, { stored: await license.sign(licenceClaims(null)) });
      await open(page, "");
      await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: null });

      await signInByCode(page, ANA);
      // Wrong (before): the account's own token replaced the paid one and nothing was linked.
      await expect.poll(() => linksBy(worker, ANA), { timeout: 5000 }).toEqual([{ licenseId: LIC }]);
      expect(worker.owner).toBe(ANA.id);

      // The trial or gift ends; the purchase is still on the account.
      delete worker.grants[ANA.id];
      await open(page, "");
      await accountIs(page, ANA);
      await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
    });
  }

  test("control: when the account's answer names that same licence, no link is sent", async ({ page }) => {
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker({ landed: true, owner: ANA.id });
    await install(page, worker, license, { stored: await license.sign(licenceClaims(null)) });
    await open(page, "");
    await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: null });

    await signInByCode(page, ANA);
    expect(await sentTo(page, worker, "/v1/me/link")).toEqual([]);
    await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
    expect(worker.links).toEqual([]);
  });
});

test.describe("round two: the claim already running, and a session the worker refused", () => {
  test.use({ locale: "en-US", timezoneId: "America/New_York" });

  test("a claim still retrying when Ana signs out stops, so the licence it would bring is not linked to Bruno", async ({ page }) => {
    // Wrong (round one's fix): the stored claim went at sign-out, but the
    // return page's own claim kept retrying in the tab (about 17 s). When the
    // webhook landed inside that window it stored Ana's licence, and Bruno's
    // next load linked it to Bruno by id.
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker();
    await install(page, worker, license, { session: issueSession(worker, ANA) });
    await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
    await accountIs(page, ANA);
    await expect.poll(() => worker.claims, { timeout: 5000 }).toBeGreaterThan(0);
    await signOutByPanel(page);
    expect(await claimWaiting(page), "the stored claim went at sign-out").toBe(false);
    // Same tab, moments later: Bruno signs in, and the webhook lands.
    await signInByCode(page, BRUNO);
    worker.landed = true;
    // Long enough for the old loop's remaining tries (1.5 + 3 + 5 + 8 s from the return).
    await page.waitForTimeout(12000);
    await page.evaluate(() => window.VTAccount.refresh());
    expect(linksBy(worker, BRUNO), "nothing of Ana's is linked under Bruno's session").toEqual([]);
    expect(worker.owner).toBeNull();
    expect(await licenceNow(page), "and Bruno's browser holds no licence of hers").toEqual(FREE);
  });

  test("a claim waiting on the worker's answer when Ana signs out asks about her checkout no more", async ({ page }) => {
    // Wrong: the sign-out was checked only on an answer that brought a
    // licence. A "still settling" (202) answer to a claim sent before she
    // signed out sent the loop round again, so the page went on asking the
    // worker about Ana's checkout (about 17 s), and at the end showed a
    // purchase still being checked to whoever was there.
    const license = await mintLicense({ origin: BASE });
    let answerClaim;
    const worker = freshWorker({ claimGate: new Promise((resolve) => (answerClaim = resolve)) });
    await install(page, worker, license, { session: issueSession(worker, ANA) });
    await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
    await accountIs(page, ANA);
    await expect.poll(() => worker.claimsHeld, { timeout: 5000 }).toBeGreaterThan(0);
    await signOutByPanel(page);
    expect(await claimWaiting(page), "precondition: the stored claim went at sign-out").toBe(false);
    const asked = worker.claimsHeld;
    worker.claimGate = null;
    answerClaim();
    await expect.poll(() => worker.claims, { message: "precondition: the claim she signed out during has had its 202" }).toBe(asked);
    // Longer than the first retry (1.5 s), with room for a loaded runner; the control below sees that retry.
    await page.waitForTimeout(3500);
    expect(worker.claims, "nothing more is asked about Ana's checkout").toBe(asked);
  });

  test("control: with nobody signing out, a claim answered 202 asks again within that wait", async ({ page }) => {
    // Wrong: a claim that never asks again would pass the case above without
    // checking the sign-out at all. Same steps, without the sign-out.
    const license = await mintLicense({ origin: BASE });
    let answerClaim;
    const worker = freshWorker({ claimGate: new Promise((resolve) => (answerClaim = resolve)) });
    await install(page, worker, license, { session: issueSession(worker, ANA) });
    await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
    await accountIs(page, ANA);
    await expect.poll(() => worker.claimsHeld, { timeout: 5000 }).toBeGreaterThan(0);
    const asked = worker.claimsHeld;
    worker.claimGate = null;
    answerClaim();
    await expect.poll(() => worker.claims).toBe(asked);
    await page.waitForTimeout(3500);
    expect(worker.claims, "the claim asked again: the wait above is long enough to see it").toBeGreaterThan(asked);
  });

  test("a session refused (401) after the return wrote its records keeps the claim, so Ana's purchase reaches her when she signs in again", async ({ page }) => {
    // Wrong (round one's fix): every forgotten session dropped the claim, a
    // 401 included. The pending link, written before the account answered,
    // names only the lapsed session, so after Ana signed in again nothing
    // could bring her purchase to her account or to this browser.
    const license = await mintLicense({ origin: BASE });
    let answerMe;
    const worker = freshWorker({ meGate: new Promise((resolve) => (answerMe = resolve)) });
    const lapsed = issueSession(worker, ANA);
    worker.live.delete(lapsed); // expired, or signed out everywhere from another device, while at the checkout
    await install(page, worker, license, { session: lapsed });
    await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
    await expect.poll(() => claimWaiting(page)).toBe(true);
    await expect.poll(() => pendingNow(page)).toMatchObject(CHECKOUT_REF);
    worker.meGate = null;
    answerMe();
    await expect.poll(() => page.evaluate(() => window.VTAccount.getState().signedIn)).toBe(false);
    expect(await claimWaiting(page), "a refused session is not a sign-out: the claim stays").toBe(true);
    // Ana comes back later and signs in again (a new session); the webhook has landed.
    await open(page, "");
    await signInByCode(page, ANA);
    worker.landed = true;
    await open(page, "");
    await accountIs(page, ANA);
    await expect.poll(() => worker.owner, { timeout: 10000 }).toBe(ANA.id);
    await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
  });

  test("control: a licence that lands before the account has answered is not linked under a session not yet heard from (it may be refused)", async ({ page }) => {
    // Wrong: the licence the return page's claim brings is linked by id at once, under a session the
    // account has not answered for. That one is refused (401), and the link it leaves names only it.
    const license = await mintLicense({ origin: BASE });
    let answerMe;
    const worker = freshWorker({ landed: true, meGate: new Promise((resolve) => (answerMe = resolve)) });
    const lapsed = issueSession(worker, ANA);
    worker.live.delete(lapsed);
    await install(page, worker, license, { session: lapsed });
    await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
    // Precondition: the claim has brought the licence while /v1/me waits
    await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: null });
    expect(await page.evaluate(() => window.VTAccount.getState().account), "precondition: the account has not answered").toBeFalsy();
    await page.waitForTimeout(300);
    const byId = async () => (await sentTo(page, worker, "/v1/me/link")).filter((r) => r.body && r.body.licenseId);
    expect(await byId(), "no link by licence id before the account answers").toEqual([]);
    worker.meGate = null;
    answerMe();
    await expect.poll(() => page.evaluate(() => window.VTAccount.getState().signedIn)).toBe(false);
    expect(await byId(), "nor after it refused the session").toEqual([]);
  });

  test("a licence the claim brings after the account has answered is linked then, not on the next load", async ({ page }) => {
    // Wrong: only the account's answer linked a held licence, so when /v1/me
    // answered before the claim did, Ana's purchase sat unlinked in this
    // browser until she loaded a page again (the case above, about one run in
    // five under load). Here the claim is held until the account has answered.
    const license = await mintLicense({ origin: BASE });
    let answerMe;
    const worker = freshWorker({ meGate: new Promise((resolve) => (answerMe = resolve)) });
    const lapsed = issueSession(worker, ANA);
    worker.live.delete(lapsed);
    await install(page, worker, license, { session: lapsed });
    await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
    await expect.poll(() => claimWaiting(page)).toBe(true);
    worker.meGate = null;
    answerMe();
    await expect.poll(() => page.evaluate(() => window.VTAccount.getState().signedIn)).toBe(false);
    await open(page, "");
    await signInByCode(page, ANA);
    let releaseClaim;
    worker.claimGate = new Promise((resolve) => (releaseClaim = resolve));
    worker.landed = true;
    await open(page, "");
    await accountIs(page, ANA);
    await expect.poll(() => worker.claimsHeld, { timeout: 5000 }).toBeGreaterThan(0);
    expect(worker.owner, "control: nothing is linked while the claim is still out").toBeNull();
    releaseClaim();
    await expect.poll(() => worker.owner, { timeout: 5000 }).toBe(ANA.id);
    await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
    expect(linksBy(worker, ANA).filter((b) => b.licenseId), "one link, not one per billing change").toHaveLength(1);
  });

  test("control: a licence that lands before the account has answered waits for that answer, which already names it, so no link goes", async ({ page }) => {
    // Wrong: linking whatever lands at once, before /v1/me, sent a link for a
    // licence the account already holds (B147's duplicate), under a session
    // the worker might be about to refuse.
    const license = await mintLicense({ origin: BASE });
    let answerMe;
    let releaseClaim;
    const accountAnswer = new Promise((resolve) => (answerMe = resolve));
    const worker = freshWorker({
      landed: true,
      owner: ANA.id,
      // The return page's pending link would answer for the account too (a link's answer is adopted).
      meGate: accountAnswer,
      linkGate: accountAnswer,
      claimGate: new Promise((resolve) => (releaseClaim = resolve))
    });
    await install(page, worker, license, { session: issueSession(worker, ANA) });
    await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
    // The account has asked (so it is listening) and has no answer yet; the claim is out.
    await expect.poll(async () => (await sentTo(page, worker, "/v1/me")).length).toBeGreaterThan(0);
    await expect.poll(() => worker.claimsHeld).toBeGreaterThan(0);
    releaseClaim();
    await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: null });
    expect((await sentTo(page, worker, "/v1/me/link")).filter((r) => r.body?.licenseId), "nothing linked before the account answers").toEqual([]);
    worker.meGate = null;
    worker.linkGate = null;
    answerMe();
    await accountIs(page, ANA);
    await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
    expect((await sentTo(page, worker, "/v1/me/link")).filter((r) => r.body?.licenseId), "the account names it: no link at all").toEqual([]);
  });
});

/** A checkout waiting for its licence, as the return page stores it (js/billing.js startReturnClaim). */
function waitingClaim() {
  return {
    status: "pending",
    plan: "pro_monthly",
    provider: "creem",
    region: "US",
    source: "checkout_return",
    activatedAt: new Date().toISOString(),
    expiresAt: null,
    sessionId: CHECKOUT,
    verified: false
  };
}

// Round three: the review of the race fix above (three reviewers, each finding retried by a skeptic).
test.describe("round three: a licence that lands, other checkouts of Ana's, and the other tabs", () => {
  test.use({ locale: "en-US", timezoneId: "America/New_York" });
  const OTHER = "ch_owner_other";
  const OTHER_REF = { provider: "creem", sessionId: OTHER };

  test("a checkout of Ana's own still settling does not hold back the licence that lands: it is linked to her in the same load", async ({ page }) => {
    // Wrong (the race fix's second version): with any reference of hers pending, the licence that landed
    // only had that reference retried (202 again) and was never linked itself, so this purchase stayed
    // off her account until another load, the very gap the race fix closes.
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker({ landed: true, waiting: new Set([OTHER]) });
    await install(page, worker, license, {
      session: issueSession(worker, ANA),
      pending: { ...OTHER_REF, at: Date.now(), acct: ANA.id },
      claim: waitingClaim()
    });
    let releaseClaim;
    worker.claimGate = new Promise((resolve) => (releaseClaim = resolve));
    await open(page, "");
    await accountIs(page, ANA);
    await expect.poll(() => worker.claimsHeld, { message: "precondition: the stored claim is out, waiting" }).toBeGreaterThan(0);
    await expect.poll(() => linksBy(worker, ANA), { message: "precondition: her other checkout was asked about" }).toContainEqual(OTHER_REF);
    expect([worker.owner, await licenceNow(page)], "precondition: nothing linked or held before the claim answers").toEqual([null, FREE]);
    releaseClaim();
    await expect.poll(() => worker.owner, { timeout: 5000 }).toBe(ANA.id);
    await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
    expect(linksBy(worker, ANA).filter((b) => b.licenseId), "one link by licence id").toEqual([{ licenseId: LIC }]);
    // Her other checkout is still settling, and still kept for her.
    await expect.poll(() => pendingNow(page)).toMatchObject({ ...OTHER_REF, acct: ANA.id });
  });

  test("Ana signs out in another tab while this tab's claim still retries: Bruno, signed in there next, is not given her purchase, and she is when she signs in again", async ({ page }) => {
    // Wrong (before): a sign-out stopped the claim only in the tab that signed out. This tab's return page
    // kept retrying (about 17 s), stored Ana's licence once the webhook landed, and linked it at once to
    // Bruno, whom this tab had followed; Ana's own link was then refused as already linked (409).
    test.setTimeout(90000);
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker();
    const tabA = page;
    const tabB = await page.context().newPage();
    await install(tabA, worker, license, { session: issueSession(worker, ANA) });
    await install(tabB, worker, license, {});
    const returnedAt = Date.now();
    await open(tabA, `?billing=success&checkout_id=${CHECKOUT}`);
    await accountIs(tabA, ANA);
    await expect.poll(() => worker.claims, { timeout: 5000 }).toBeGreaterThan(0);
    await expect.poll(() => pendingNow(tabA), { timeout: 8000 }).toMatchObject({ ...CHECKOUT_REF, acct: ANA.id });
    await open(tabB, "");
    await accountIs(tabB, ANA);
    await signOutByPanel(tabB);
    await signInByCode(tabB, BRUNO);
    await accountIs(tabA, BRUNO);
    worker.landed = true;
    // Until the return page's last try (1.5 + 3 + 5 + 8 s after it began) has been and gone.
    await tabA.waitForTimeout(Math.max(0, returnedAt + 20000 - Date.now()));
    expect(linksBy(worker, BRUNO), "nothing of Ana's is linked under Bruno's session").toEqual([]);
    expect(worker.owner).toBeNull();
    expect(await licenceNow(tabA), "and the tab Bruno is in holds no licence of hers").toEqual(FREE);

    // Bruno leaves; Ana signs in again later: her own link brings her purchase to her.
    await signOutByPanel(tabB);
    await signInByCode(tabB, ANA);
    await expect.poll(() => worker.owner, { timeout: 8000 }).toBe(ANA.id);
    expect(linksBy(worker, ANA).at(-1)).toEqual(CHECKOUT_REF);
    await open(tabB, "");
    await expect.poll(() => licenceNow(tabB)).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
  });

  test("control: a session the worker refused, heard in another tab first, drops no claim: this tab's goes on and keeps Ana's licence", async ({ page }) => {
    // Wrong (the other way to stop the claim, at every sign-out this tab follows): a refused session is not
    // a sign-out (VG-88). The buyer is still at the screen, and the claim is what brings their purchase.
    test.setTimeout(60000);
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker();
    const tabA = page;
    const tabB = await page.context().newPage();
    const session = issueSession(worker, ANA);
    // Tab B was open before the checkout, so it has no claim of its own to pick up.
    await install(tabB, worker, license, { session });
    await install(tabA, worker, license, {});
    await open(tabB, "");
    await accountIs(tabB, ANA);
    await open(tabA, `?billing=success&checkout_id=${CHECKOUT}`);
    await accountIs(tabA, ANA);
    await expect.poll(() => worker.claims, { timeout: 5000 }).toBeGreaterThan(0);
    // Signed out everywhere from another device; tab B asks first and is refused.
    worker.live.delete(session);
    await tabB.evaluate(() => window.VTAccount.refresh());
    await expect.poll(() => tabA.evaluate(() => window.VTAccount.getState().signedIn)).toBe(false);
    expect(await claimWaiting(tabA), "precondition: the claim is still waiting").toBe(true);
    worker.landed = true;
    await expect.poll(() => licenceNow(tabA), { timeout: 20000 }).toEqual({ pro: true, provider: "creem", accountId: null });
    expect(worker.links.filter((l) => l.status === 200), "linked to nobody: no account is signed in").toEqual([]);
  });
});

/**
 * What this browser keeps of the purchase: whether a licence is stored, and the status of billing's purchase record
 * (null when there is none).
 */
function keptNow(page) {
  return page.evaluate(() => ({
    licence: !!localStorage.getItem("vt_license_v1"),
    purchase: JSON.parse(localStorage.getItem("vt_billing_v1") || "null")?.status || null
  }));
}

/**
 * Two tabs of the app with Ana signed in. Tab A holds a checkout waiting for its licence, as the return page leaves it,
 * and claims it as a load does (`window.__claim`, the claim's own promise); the webhook is late, so the claim is told
 * to ask again.
 */
async function claimingInTabA(context, worker, license) {
  const session = issueSession(worker, ANA);
  const tabs = [];
  for (let i = 0; i < 2; i += 1) {
    const page = await context.newPage();
    await install(page, worker, license, { session });
    await open(page, "");
    await accountIs(page, ANA);
    tabs.push(page);
  }
  await tabs[0].evaluate((sessionId) => {
    const at = new Date().toISOString();
    localStorage.setItem("vt_billing_v1", JSON.stringify({ status: "pending", plan: "pro_monthly", provider: "creem", source: "checkout_return", activatedAt: at, expiresAt: null, sessionId, verified: false }));
    window.__claim = window.VTBilling.resumePendingClaim();
  }, CHECKOUT);
  await expect.poll(() => worker.claims, { timeout: 5000, message: "control: tab A's claim is waiting for the webhook" }).toBe(1);
  return tabs;
}

test.describe("round three: a claim running in another tab, and Salir on a page without billing", () => {
  test.use({ locale: "en-US", timezoneId: "America/New_York" });

  test("Salir in another tab stops this tab's claim: the licence is neither stored on the signed-out browser nor linked to whoever signs in next (RT3-XT-1)", async ({ context }) => {
    // Wrong (round two): only the tab that signed out stopped its claims. Tab A followed the sign-out in memory,
    // its claim stored the licence when the webhook landed, both tabs were Pro signed out, and the next person's
    // sign-in asked the worker to link Ana's purchase to their account.
    const license = await mintLicense({ origin: BASE });
    // Let the initial 202 through, then hold the retry at the worker. The
    // UI sign-out can take longer than the 1.5 s retry delay on CI; without
    // this gate a second 202 can arrive and the exact-count control flakes.
    let releaseClaim;
    const worker = freshWorker({
      claimGateAfter: 1,
      claimGate: new Promise((resolve) => (releaseClaim = resolve))
    });
    const [a, b] = await claimingInTabA(context, worker, license);
    try {
      await expect.poll(() => worker.claimsHeld, { timeout: 10000, message: "control: tab A's retry is in flight" }).toBe(1);
      // Observe the real storage event, not just the separate account
      // event. The app's listener was installed before this observer.
      await a.evaluate(() => {
        window.__claimDropSeen = false;
        window.addEventListener("storage", function dropped(e) {
          if (e.key !== "vt_billing_v1" || e.newValue !== null) return;
          window.__claimDropSeen = true;
          window.removeEventListener("storage", dropped);
        });
      });
      await signOutByPanel(b);
      await expect.poll(() => a.evaluate(() => window.VTAccount.getState().signedIn), { message: "control: tab A followed the sign-out" }).toBe(false);
      await expect.poll(() => a.evaluate(() => window.__claimDropSeen), { message: "control: tab A received the dropped purchase event" }).toBe(true);
      expect(worker.claims, "only the first pending answer has been sent").toBe(1);
      worker.landed = true;
    } finally {
      worker.claimGate = null;
      releaseClaim();
    }
    const res = await a.evaluate(() => window.__claim);
    expect(worker.claims, "control: the held retry was answered with the licence").toBe(2);
    expect(res.ok, "the claim reports no licence").toBe(false);
    expect(res.reason, "the late successful response is cancelled").toBe("cancelled");
    expect(await keptNow(a), "nothing of Ana's purchase is kept on the signed-out browser").toEqual({ licence: false, purchase: null });
    expect(await licenceNow(a)).toEqual(FREE);
    expect(await licenceNow(b)).toEqual(FREE);
    await signInByCode(b, BRUNO);
    await b.evaluate(() => window.VTAccount.refresh());
    expect(linksBy(worker, BRUNO), "nothing of Ana's is linked under Bruno's session").toEqual([]);
    expect(worker.owner).toBeNull();
  });

  test("control: a claim answered while Ana is still signed in stores her licence, in both tabs", async ({ context }) => {
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker();
    const [a, b] = await claimingInTabA(context, worker, license);
    worker.landed = true;
    const res = await a.evaluate(() => window.__claim);
    expect(res.ok).toBe(true);
    expect(await keptNow(a)).toEqual({ licence: true, purchase: "active" });
    // Since PR #69 a licence that lands after the account has answered is linked to that account at once, and the
    // licence the link brings back names it.
    await expect.poll(() => worker.owner, { message: "the purchase is Ana's on the worker" }).toBe(ANA.id);
    await expect.poll(() => licenceNow(a)).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
    await expect.poll(() => licenceNow(b), { message: "tab B takes it up from storage" }).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
  });

  for (const salir of [true, false]) {
    test(
      salir
        ? "Salir on the admin page drops the checkout still waiting for its licence: the app's next load, signed out, neither claims it nor is Pro (RT3-XT-2)"
        : "control: leaving the admin page without Salir, the app's next load claims the checkout still waiting",
      async ({ page }) => {
        // Wrong (round two): admin.html loads no js/billing.js, so its sign-out left the record, and the app's next
        // load claimed Ana's licence signed out, for whoever used the browser next.
        const license = await mintLicense({ origin: BASE });
        const worker = freshWorker();
        await install(page, worker, license, { session: issueSession(worker, ANA) });
        await open(page, `?billing=success&checkout_id=${CHECKOUT}`);
        await accountIs(page, ANA);
        await expect.poll(() => worker.claims, { timeout: 5000 }).toBeGreaterThan(0);
        expect(await claimWaiting(page), "control: the checkout waits for its licence").toBe(true);
        await page.goto(`${BASE}/admin.html`, { waitUntil: "domcontentloaded" });
        await expect(page.locator("body")).toHaveAttribute("data-gate", "notAdmin", { timeout: 10000 });
        if (salir) {
          await page.locator("#admin-signout").click();
          await expect(page.locator("body")).toHaveAttribute("data-gate", "signedOut");
        }
        worker.landed = true;
        await open(page, "");
        if (salir) {
          expect(await sentTo(page, worker, "/v1/claim"), "the next load claims nothing").toEqual([]);
          expect(await keptNow(page)).toEqual({ licence: false, purchase: null });
          expect(await licenceNow(page)).toEqual(FREE);
        } else {
          expect(await sentTo(page, worker, "/v1/claim"), "the next load claims it").toHaveLength(1);
          // Ana is still signed in here, so her account links it too.
          await expect.poll(() => licenceNow(page), { timeout: 8000 }).toMatchObject({ pro: true, provider: "creem" });
        }
      }
    );
  }
});

/** What the return page says once a claim stopped by a sign-out comes back (pricing.toast.verifyStopped, en). */
const STOPPED =
  "You were signed out, so this browser stopped waiting for your payment to be confirmed. Sign in again with the account you paid with. If you were charged and Pro doesn’t switch on, contact support with your receipt.";
/** What it says of a claim that will be asked again (pricing.toast.verifyFailed, en). */
const ASKED_AGAIN =
  "The provider hasn’t confirmed the payment yet. We check again each time you open the app, for up to 7 days after the payment, and when you tap “Check my payment”. If you were charged and Pro doesn’t switch on, contact support with your receipt.";
const VERIFIED = "Payment verified — Pro is active in this browser.";

/** Show this tab's toasts (the e2e flag hides them) and note each one as it is written, so none replaced is missed. */
async function noteToasts(page) {
  await page.addInitScript(() => {
    sessionStorage.setItem("vt_debug", "1");
    window.__toasts = [];
    document.addEventListener("DOMContentLoaded", () => {
      const el = document.getElementById("toast");
      const note = () => el.textContent && window.__toasts.push(el.textContent);
      if (el) new MutationObserver(note).observe(el, { childList: true, characterData: true, subtree: true });
    });
  });
}

/** The toasts tab `page` has shown, in order. */
function toastsOf(page) {
  return page.evaluate(() => window.__toasts.slice());
}

/**
 * Two tabs of the app with Ana signed in. Tab B is open first; tab A is the return page from Creem's checkout, come
 * back before the webhook: its claim is told to ask again (202) and keeps asking, as the page does. Tab B, loaded
 * before there was a purchase to claim, claims nothing.
 */
async function returnPageWaiting(context, worker, license) {
  const session = issueSession(worker, ANA);
  const b = await context.newPage();
  await install(b, worker, license, { session });
  await open(b, "");
  await accountIs(b, ANA);
  const a = await context.newPage();
  await install(a, worker, license, { session });
  await noteToasts(a);
  await open(a, `?billing=success&checkout_id=${CHECKOUT}`);
  await accountIs(a, ANA);
  expect(await sentTo(b, worker, "/v1/claim"), "control: tab B claims nothing").toEqual([]);
  await expect.poll(() => worker.claims, { timeout: 5000, message: "control: the return page's claim waits for the webhook" }).toBeGreaterThan(0);
  expect(await claimWaiting(a), "control: the checkout waits for its licence").toBe(true);
  return { a, b };
}

test.describe("round three, review: what the return page says of a claim a sign-out stopped", () => {
  test.use({ locale: "en-US", timezoneId: "America/New_York" });

  for (const where of ["in another tab", "here"]) {
    test(`Salir ${where} while the return page's claim waits: it says the browser stopped waiting, and promises no check it will not make (CR-XT1-TOAST)`, async ({ context }) => {
      // Wrong (QA-91 as first written): the stopped claim fell through to "We check again each time you open the
      // app … and when you tap “Check my payment”", while the sign-out had dropped the purchase record, so no load
      // checked again and the button was gone. Before QA-91, in another tab, it said "Payment verified".
      const license = await mintLicense({ origin: BASE });
      const worker = freshWorker();
      const { a, b } = await returnPageWaiting(context, worker, license);
      await signOutByPanel(where === "here" ? a : b);
      await expect.poll(() => a.evaluate(() => window.VTAccount.getState().signedIn), { message: "control: the return page is signed out" }).toBe(false);
      worker.landed = true;
      await expect.poll(() => toastsOf(a), { timeout: 15000, message: "the return page says the browser stopped waiting" }).toContain(STOPPED);
      const said = await toastsOf(a);
      expect(said, "nothing promises a check that will not come").not.toContain(ASKED_AGAIN);
      expect(said, "nor says Pro is on").not.toContain(VERIFIED);
      expect(await claimWaiting(a), "control: nothing is left here to check again").toBe(false);
      expect(await licenceNow(a)).toEqual(FREE);
    });
  }

  test("control: a refused session heard in another tab first stops no claim: the return page's goes on and the purchase lands here (VG-88, QA-94)", async ({ context }) => {
    // Wrong (QA-91 as first merged): every sign-out this tab followed stopped its claim, a refused session's too, so
    // the buyer, still at the screen (VG-88), was told the payment would be checked again, and saw Pro only after
    // another load. Only the purchase record going, which a sign-out drops and a refusal keeps, stops it (QA-94).
    const license = await mintLicense({ origin: BASE });
    const worker = freshWorker();
    const { a, b } = await returnPageWaiting(context, worker, license);
    // The worker refuses Ana's session (ended elsewhere, or expired) when tab B next asks with it; tab A follows.
    worker.refuseNext = "/v1/me";
    await b.evaluate(() => window.VTAccount.refresh());
    await expect.poll(() => a.evaluate(() => window.VTAccount.getState().signedIn), { message: "control: tab A followed the refusal" }).toBe(false);
    expect(await claimWaiting(a), "control: the refusal dropped no purchase record").toBe(true);
    worker.landed = true;
    await expect.poll(() => toastsOf(a), { timeout: 15000, message: "the return page says Pro is on" }).toContain(VERIFIED);
    expect(await toastsOf(a)).not.toContain(STOPPED);
    expect(await keptNow(a), "the licence is kept, and billing records the purchase").toEqual({ licence: true, purchase: "active" });
    await expect.poll(() => licenceNow(a)).toMatchObject({ pro: true, provider: "creem" });
  });
});

/**
 * Back from a checkout no account was bound to, with a session the worker has since refused (ended elsewhere,
 * expired, disabled) still in the browser: the return page's claim is answered with the licence before the
 * account's own answer, the 401, comes (`meGate` holds it). `back` is the return page.
 */
async function claimLandsBeforeRefusal(back, license) {
  let answerMe;
  const worker = freshWorker({ landed: true, meGate: new Promise((resolve) => (answerMe = resolve)) });
  const lapsed = issueSession(worker, ANA);
  worker.live.delete(lapsed);
  await install(back, worker, license, { session: lapsed });
  await open(back, `?billing=success&checkout_id=${CHECKOUT}`);
  await expect.poll(() => licenceNow(back), { timeout: 8000, message: "control: the claim landed before the account answered" }).toEqual({ pro: true, provider: "creem", accountId: null });
  expect(await keptNow(back), "control: billing recorded the purchase").toEqual({ licence: true, purchase: "active" });
  return { worker, lapsed, refuse: () => ((worker.meGate = null), answerMe()) };
}

/** Ana signs in again in a load of the app, and the purchase held in this browser goes to her account by its id. */
async function anaLinksItOnSignIn(page, worker) {
  await signInByCode(page, ANA);
  await expect.poll(() => worker.owner, { timeout: 10000, message: "Ana's purchase reaches her account" }).toBe(ANA.id);
  expect(linksBy(worker, ANA), "linked by the licence's id, under her new session").toContainEqual({ licenseId: LIC });
  expect(linksBy(worker, BRUNO)).toEqual([]);
  await expect.poll(() => licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: ANA.id });
}

test.describe("round four: a refused session keeps the purchase no account brought (RT4-XT-1)", () => {
  test.use({ locale: "es-US", timezoneId: "America/Lima" });

  test("the claim lands before the worker refuses the session: the licence stays, and Ana's next sign-in links it", async ({ page }) => {
    // Wrong (1888096, and main): forget() cleared every licence on the 401. Billing had already dropped the checkout
    // id and the pending link names only the lapsed session, so after "Pago verificado" Pro went and nothing could
    // bring the purchase back. The other order (the 401 first) kept it: one purchase, two outcomes.
    const license = await mintLicense({ origin: BASE });
    const { worker, refuse } = await claimLandsBeforeRefusal(page, license);
    refuse();
    await expect.poll(() => page.evaluate(() => window.VTAccount.getState().signedIn), { message: "control: the refused session is forgotten" }).toBe(false);
    expect(await keptNow(page), "a refused session is not a sign-out: the licence stays").toEqual({ licence: true, purchase: "active" });
    expect(await licenceNow(page)).toEqual({ pro: true, provider: "creem", accountId: null });
    // Ana comes back later.
    await open(page, "");
    await expect.poll(() => licenceNow(page), { message: "Pro on her purchase, signed out" }).toEqual({ pro: true, provider: "creem", accountId: null });
    await anaLinksItOnSignIn(page, worker);
  });

  test("the return page closed before the account answered, and guide.html meets the refusal: the licence stays, and Ana's next sign-in links it", async ({ context }) => {
    // Wrong (1888096, a regression of QA-88): guide.html and admin.html load no js/license.js, and forget() removed
    // vt_license_v1 by key on the refusal too.
    const license = await mintLicense({ origin: BASE });
    const back = await context.newPage();
    const { worker, lapsed, refuse } = await claimLandsBeforeRefusal(back, license);
    await back.close();
    refuse();
    const guide = await context.newPage();
    await install(guide, worker, license, { session: lapsed });
    await guide.goto(`${BASE}/guide.html`, { waitUntil: "domcontentloaded" });
    await guide.waitForFunction(() => !!window.VTAccount, null, { timeout: 10000 });
    expect(await guide.evaluate(() => typeof window.VTLicense), "control: no licence script on the guide").toBe("undefined");
    await expect.poll(() => guide.evaluate(() => !!localStorage.getItem("vt_account_session_v1")), { timeout: 10000, message: "control: the guide met the refusal" }).toBe(false);
    expect(await keptNow(guide), "the licence stays").toEqual({ licence: true, purchase: "active" });
    await guide.close();
    const app = await context.newPage();
    await install(app, worker, license);
    await open(app, "");
    await expect.poll(() => licenceNow(app), { message: "the app's next load is Pro on her purchase, signed out" }).toEqual({ pro: true, provider: "creem", accountId: null });
    await anaLinksItOnSignIn(app, worker);
  });

  test("control: Salir after the claim landed drops the licence, so the next person is not Pro on it (XT-1, QA-88)", async ({ page }) => {
    const license = await mintLicense({ origin: BASE });
    const { worker, lapsed, refuse } = await claimLandsBeforeRefusal(page, license);
    worker.live.add(lapsed); // the session stands: this is a sign-out, not a refusal
    await page.evaluate(() => window.VTAccount.signOut());
    refuse(); // the account's answer, for a session no longer here, is dropped
    expect(await keptNow(page), "a sign-out leaves no licence behind").toEqual({ licence: false, purchase: "active" });
    expect(await licenceNow(page), "and the page is not Pro").toEqual(FREE);
  });
});
