import test from "node:test";
import assert from "node:assert/strict";

import { hmacSha256Hex, verifyLicenseToken } from "../src/license.js";
import { buildMercadoPagoManifest } from "../src/mercadopago.js";
import * as entry from "../src/index.js";
import { handleRequest } from "../src/index.js";
import { MAX_BODY_BYTES } from "../src/limits.js";
import { getEntitlement } from "../src/store.js";
import { createTestEnv, TEST_ORIGIN } from "./fixtures.mjs";

const BASE = "https://entitlements.test";

/**
 * POST a JSON body to the worker.
 * @param {string} path Request path.
 * @param {unknown} body JSON body.
 * @param {{headers?: Object, origin?: string}} [options] Request options.
 * @returns {Request} Request object.
 */
function postJson(path, body, options) {
  const opts = options || {};
  return new Request(`${BASE}${path}`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      ...(opts.origin ? { Origin: opts.origin } : {}),
      ...(opts.headers || {})
    }
  });
}

/**
 * Build a signed Stripe webhook request.
 * @param {Object} event Stripe event.
 * @param {Object} env Env bindings.
 * @returns {Promise<Request>} Signed request.
 */
async function signedStripeRequest(event, env) {
  const raw = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = await hmacSha256Hex(env.STRIPE_WEBHOOK_SECRET, `${timestamp}.${raw}`);
  return postJson("/v1/webhooks/stripe", raw, {
    headers: { "Stripe-Signature": `t=${timestamp},v1=${signature}` }
  });
}

/**
 * A completed Stripe checkout event for a session id.
 * @param {string} sessionId Checkout session id.
 * @param {string} eventId Event id.
 * @param {Object} [overrides] Session/event overrides.
 * @returns {Object} Stripe event.
 */
function checkoutEvent(sessionId, eventId, overrides) {
  const opts = overrides || {};
  return {
    id: eventId,
    type: opts.type || "checkout.session.completed",
    created: opts.created,
    data: {
      object: {
        id: sessionId,
        mode: opts.mode,
        customer: "cus_router",
        subscription: opts.subscription === undefined ? "sub_router" : opts.subscription,
        payment_status: opts.paymentStatus || "paid",
        metadata: { plan: opts.plan || "pro_yearly" }
      }
    }
  };
}

/**
 * Deliver a signed Stripe event through the router.
 * @param {Object} env Env bindings.
 * @param {Object} event Stripe event.
 * @returns {Promise<Response>} Webhook response.
 */
async function deliverStripe(env, event) {
  return handleRequest(await signedStripeRequest(event, env), env);
}

/**
 * Claim a checkout session, payment or preapproval id and read the answer.
 * @param {Object} env Env bindings.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} sessionId Session, payment or preapproval id.
 * @returns {Promise<{status: number, body: Object}>} HTTP status and parsed body.
 */
async function claimFor(env, provider, sessionId) {
  const response = await handleRequest(postJson("/v1/claim", { provider, sessionId }), env);
  return { status: response.status, body: await response.json() };
}

let mpNotificationSeq = 0;

/**
 * Deliver a signed Mercado Pago notification whose API read answers `resource`.
 * @param {Object} env Env bindings.
 * @param {string} kind Notification kind ("payment", "subscription_preapproval", …).
 * @param {Object} resource What the Mercado Pago API returns for it.
 * @returns {Promise<Response>} Webhook response.
 */
async function deliverMercadoPago(env, kind, resource) {
  mpNotificationSeq += 1;
  const dataId = String(resource.id);
  const notification = { id: 7000 + mpNotificationSeq, type: kind, action: `${kind}.updated`, data: { id: dataId } };
  const ts = String(Math.floor(Date.now() / 1000));
  const requestId = `req-mp-${mpNotificationSeq}`;
  const v1 = await hmacSha256Hex(env.MP_WEBHOOK_SECRET, buildMercadoPagoManifest({ dataId, requestId, ts }));
  return handleRequest(
    postJson("/v1/webhooks/mercadopago", JSON.stringify(notification), {
      headers: { "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": requestId }
    }),
    env,
    { fetchImpl: async () => ({ ok: true, status: 200, async json() { return resource; } }) }
  );
}

/**
 * An ISO date some seconds away from now (negative is the past).
 * @param {number} seconds Offset from now.
 * @returns {string} ISO-8601 date.
 */
function isoIn(seconds) {
  return new Date((Math.floor(Date.now() / 1000) + seconds) * 1000).toISOString();
}

const DAY = 86400;

test("health reports booleans and the site origin, never key material", async () => {
  const env = createTestEnv();
  const response = await handleRequest(new Request(`${BASE}/v1/health`), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, {
    ok: true,
    stripeConfigured: true,
    mercadopagoConfigured: true,
    // The merchant-of-record rail. One secret, because its webhook carries
    // everything the store needs and nothing has to be read back.
    creemConfigured: true,
    // Opening a checkout bound to an account needs the API key and D1 as
    // well; this payments-only environment has neither, so both are false
    // and the page keeps to its static links (checkout-bound.test.mjs CK11
    // holds the true case).
    creemCheckoutConfigured: false,
    creemPortalConfigured: false,
    // Euros need that checkout and both euro products as well (VG-85;
    // checkout-currency.test.mjs CK45 holds the true case).
    creemEurConfigured: false,
    // No API key here, so no mode; "test" or "live" by the key's prefix
    // otherwise, never any of the key itself (asserted below).
    creemKeyMode: null,
    signingKeyConfigured: true,
    // The account layer reports itself here too. `createTestEnv` has no D1
    // binding and no auth configuration, which is exactly the shape a
    // payments-only deployment has.
    accountsConfigured: false,
    // Events need the same D1 binding, so a payments-only deployment has none.
    eventsEnabled: false,
    // Reports need it too, and for the same reason: a payments-only deployment
    // has nowhere to put one, so the page offers the copy-it-yourself way out.
    reportsEnabled: false,
    // The Libro de Reclamaciones needs D1 and its sealing key, and its copy
    // needs an email provider: none of the three is here.
    complaintsEnabled: false,
    complaintsEmailCopy: false,
    authMethods: { email: false, google: false, googleClientId: null, trialDays: 7 },
    siteOrigin: TEST_ORIGIN,
    // No deploy stamped a commit here, and the answer does not invent one.
    sourceSha: null
  });
  const text = JSON.stringify(body);
  assert.equal(text.includes(env.LICENSE_PRIVATE_KEY_PKCS8_B64), false);
  assert.equal(text.includes(env.STRIPE_WEBHOOK_SECRET), false);

  // The mode names which Creem API a key reaches, and nothing else of it.
  for (const [key, mode] of [["creem_test_sEcReT123", "test"], ["creem_sEcReT456", "live"]]) {
    const withKey = await (await handleRequest(new Request(`${BASE}/v1/health`), createTestEnv({ CREEM_API_KEY: key }))).json();
    assert.equal(withKey.creemKeyMode, mode);
    assert.equal(JSON.stringify(withKey).includes("sEcReT"), false);
  }

  const unconfigured = await handleRequest(
    new Request(`${BASE}/v1/health`),
    createTestEnv({ STRIPE_WEBHOOK_SECRET: "", MP_ACCESS_TOKEN: "", CREEM_WEBHOOK_SECRET: "" })
  );
  const unconfiguredBody = await unconfigured.json();
  assert.equal(unconfiguredBody.stripeConfigured, false);
  assert.equal(unconfiguredBody.mercadopagoConfigured, false);
  assert.equal(unconfiguredBody.creemConfigured, false);
});

test("health names the commit the deploy stamped, and only a whole commit id", async () => {
  const sha = "1421c884a6f0f7a1c0d6e5b4a3f2e1d0c9b8a7f6";
  const stamped = await (await handleRequest(new Request(`${BASE}/v1/health`), createTestEnv({ SOURCE_SHA: sha }))).json();
  assert.equal(stamped.sourceSha, sha);
  for (const odd of ["1421c88", "<script>alert(1)</script>", sha.toUpperCase(), `${sha}\n`]) {
    const body = await (await handleRequest(new Request(`${BASE}/v1/health`), createTestEnv({ SOURCE_SHA: odd }))).json();
    assert.equal(body.sourceSha, null, JSON.stringify(odd));
  }
});

test("unknown routes 404 and wrong methods 405", async () => {
  const env = createTestEnv();
  const missing = await handleRequest(new Request(`${BASE}/nope`), env);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { ok: false, reason: "not_found" });

  const webhookGet = await handleRequest(new Request(`${BASE}/v1/webhooks/stripe`), env);
  assert.equal(webhookGet.status, 405);
  assert.equal(webhookGet.headers.get("allow"), "POST");

  const mpGet = await handleRequest(new Request(`${BASE}/v1/webhooks/mercadopago`), env);
  assert.equal(mpGet.status, 405);

  const jwksPost = await handleRequest(postJson("/v1/jwks", {}), env);
  assert.equal(jwksPost.status, 405);

  const claimGet = await handleRequest(new Request(`${BASE}/v1/claim`), env);
  assert.equal(claimGet.status, 405);
});

test("CORS is restricted to the configured site origin", async () => {
  const env = createTestEnv();
  const preflight = await handleRequest(
    new Request(`${BASE}/v1/license`, { method: "OPTIONS", headers: { Origin: TEST_ORIGIN } }),
    env
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), TEST_ORIGIN);
  assert.equal(preflight.headers.get("vary"), "Origin");

  const foreign = await handleRequest(
    new Request(`${BASE}/v1/license`, { method: "OPTIONS", headers: { Origin: "https://evil.test" } }),
    env
  );
  assert.equal(foreign.headers.get("access-control-allow-origin"), null);

  const allowed = await handleRequest(
    new Request(`${BASE}/v1/health`, { headers: { Origin: TEST_ORIGIN } }),
    env
  );
  assert.equal(allowed.headers.get("access-control-allow-origin"), TEST_ORIGIN);
});

test("jwks serves the public key with a kid", async () => {
  const env = createTestEnv();
  const response = await handleRequest(new Request(`${BASE}/v1/jwks`), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.keys[0].kid, "k-test");
  assert.equal("d" in body.keys[0], false);
});

test("a webhook with a bad signature is refused and stores nothing", async () => {
  const env = createTestEnv();
  const request = postJson("/v1/webhooks/stripe", checkoutEvent("cs_bad", "evt_bad"), {
    headers: { "Stripe-Signature": `t=${Math.floor(Date.now() / 1000)},v1=${"a".repeat(64)}` }
  });
  const response = await handleRequest(request, env);
  assert.equal(response.status, 400);
  assert.equal(env.ENTITLEMENTS.store.size, 0);
});

test("webhook -> claim -> verifiable token, and the claim is idempotent", async () => {
  const env = createTestEnv();
  const webhook = await handleRequest(await signedStripeRequest(checkoutEvent("cs_flow", "evt_flow"), env), env);
  assert.equal(webhook.status, 200);

  const claim = await handleRequest(
    postJson("/v1/claim", { provider: "stripe", sessionId: "cs_flow" }, { origin: TEST_ORIGIN }),
    env
  );
  assert.equal(claim.status, 200);
  assert.equal(claim.headers.get("access-control-allow-origin"), TEST_ORIGIN);
  const body = await claim.json();
  assert.equal(body.ok, true);
  assert.equal(body.entitlement.plan, "pro_yearly");
  assert.equal(body.entitlement.status, "active");
  assert.equal("customerId" in body.entitlement, false);

  const verified = await verifyLicenseToken(body.token, env);
  assert.equal(verified.valid, true);
  assert.equal(verified.payload.sub, body.licenseId);
  assert.equal(verified.payload.aud, TEST_ORIGIN);

  // A replayed webhook must not mint a second license.
  const replay = await handleRequest(await signedStripeRequest(checkoutEvent("cs_flow", "evt_flow"), env), env);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), { ok: true, reason: "duplicate" });
  assert.equal([...env.ENTITLEMENTS.store.keys()].filter((key) => key.startsWith("lic:")).length, 1);

  // A fresh token for the same license, re-read live from KV.
  const license = await handleRequest(postJson("/v1/license", { licenseId: body.licenseId }), env);
  assert.equal(license.status, 200);
  const licenseBody = await license.json();
  assert.equal(licenseBody.licenseId, body.licenseId);
  assert.equal((await verifyLicenseToken(licenseBody.token, env)).valid, true);
});

test("a cancellation propagates to the next /v1/license call", async () => {
  const env = createTestEnv();
  await handleRequest(await signedStripeRequest(checkoutEvent("cs_cancel", "evt_c1"), env), env);
  const claim = await handleRequest(postJson("/v1/claim", { provider: "stripe", sessionId: "cs_cancel" }), env);
  const { licenseId } = await claim.json();

  const now = Math.floor(Date.now() / 1000);
  await handleRequest(await signedStripeRequest({
    id: "evt_c2",
    type: "customer.subscription.deleted",
    data: { object: { id: "sub_router", status: "canceled", current_period_end: now - 10 } }
  }, env), env);

  const stored = await getEntitlement(env.ENTITLEMENTS, licenseId);
  assert.equal(stored.status, "canceled");

  const refused = await handleRequest(postJson("/v1/license", { licenseId }), env);
  assert.equal(refused.status, 403);
  const body = await refused.json();
  assert.equal(body.ok, false);
  assert.equal(body.reason, "inactive");
  assert.equal(body.token, undefined);
});

test("a cancellation mid-period still serves a token until the period ends", async () => {
  const env = createTestEnv();
  await handleRequest(await signedStripeRequest(checkoutEvent("cs_grace", "evt_g1"), env), env);
  const { licenseId } = await (await handleRequest(
    postJson("/v1/claim", { provider: "stripe", sessionId: "cs_grace" }),
    env
  )).json();

  const periodEnd = Math.floor(Date.now() / 1000) + 600;
  await handleRequest(await signedStripeRequest({
    id: "evt_g2",
    type: "customer.subscription.deleted",
    data: { object: { id: "sub_router", status: "canceled", current_period_end: periodEnd } }
  }, env), env);

  const response = await handleRequest(postJson("/v1/license", { licenseId }), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  const verified = await verifyLicenseToken(body.token, env);
  assert.equal(verified.valid, true);
  assert.equal(verified.payload.status, "canceled");
  assert.equal(verified.payload.exp, periodEnd, "the token must not outlive the paid period");
});

test("an unpaid checkout session yields no token until the async payment lands", async () => {
  const env = createTestEnv();
  await handleRequest(
    await signedStripeRequest(checkoutEvent("cs_async", "evt_a1", { paymentStatus: "unpaid" }), env),
    env
  );

  // Recorded, findable, but not entitling: the browser keeps polling.
  const pending = await handleRequest(
    postJson("/v1/claim", { provider: "stripe", sessionId: "cs_async" }),
    env
  );
  assert.equal(pending.status, 202);
  const pendingBody = await pending.json();
  assert.equal(pendingBody.ok, false);
  assert.equal(pendingBody.reason, "pending");
  assert.equal(pendingBody.token, undefined);
  assert.equal(pendingBody.entitlement.status, "pending");

  const licenseId = await env.ENTITLEMENTS.get("claim:stripe:cs_async");
  const direct = await handleRequest(postJson("/v1/license", { licenseId }), env);
  assert.equal(direct.status, 202, "a pending license is not a 403 either");

  // The money arrives.
  await handleRequest(
    await signedStripeRequest(
      checkoutEvent("cs_async", "evt_a2", { type: "checkout.session.async_payment_succeeded" }),
      env
    ),
    env
  );
  const settled = await handleRequest(
    postJson("/v1/claim", { provider: "stripe", sessionId: "cs_async" }),
    env
  );
  assert.equal(settled.status, 200);
  const body = await settled.json();
  assert.equal(body.entitlement.status, "active");
  assert.equal(body.licenseId, licenseId, "the same license, not a second one");
  assert.equal((await verifyLicenseToken(body.token, env)).valid, true);
});

test("an async payment failure leaves the session unentitled", async () => {
  const env = createTestEnv();
  await handleRequest(
    await signedStripeRequest(checkoutEvent("cs_fail", "evt_f1", { paymentStatus: "unpaid" }), env),
    env
  );
  await handleRequest(
    await signedStripeRequest(
      checkoutEvent("cs_fail", "evt_f2", {
        type: "checkout.session.async_payment_failed",
        paymentStatus: "unpaid"
      }),
      env
    ),
    env
  );
  const response = await handleRequest(
    postJson("/v1/claim", { provider: "stripe", sessionId: "cs_fail" }),
    env
  );
  // Refused, but not for good: the subscription's invoice can still be paid,
  // so the browser keeps the checkout to claim again (402, not 403).
  assert.equal(response.status, 402);
  const body = await response.json();
  assert.equal(body.reason, "suspended");
  assert.equal(body.token, undefined);
});

test("a subscription whose first payment failed issues no token", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await handleRequest(
    await signedStripeRequest(checkoutEvent("cs_inc", "evt_i1", { paymentStatus: "unpaid" }), env),
    env
  );
  await handleRequest(await signedStripeRequest({
    id: "evt_i2",
    type: "customer.subscription.created",
    created: now,
    data: { object: { id: "sub_router", status: "incomplete", current_period_end: now + 99999 } }
  }, env), env);

  const response = await handleRequest(
    postJson("/v1/claim", { provider: "stripe", sessionId: "cs_inc" }),
    env
  );
  assert.equal(response.status, 202, "an incomplete subscription must not fall into the past_due grace");
  assert.equal((await response.json()).entitlement.status, "pending");
});

test("a late event delivered after a cancellation cannot bring Pro back", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);

  await handleRequest(
    await signedStripeRequest(checkoutEvent("cs_order", "evt_o1", { created: now - 100 }), env),
    env
  );
  const { licenseId } = await (await handleRequest(
    postJson("/v1/claim", { provider: "stripe", sessionId: "cs_order" }),
    env
  )).json();

  await handleRequest(await signedStripeRequest({
    id: "evt_o2",
    type: "customer.subscription.deleted",
    created: now - 10,
    data: { object: { id: "sub_router", status: "canceled", current_period_end: now - 5 } }
  }, env), env);
  assert.equal((await handleRequest(postJson("/v1/license", { licenseId }), env)).status, 403);

  // Stripe retries an invoice.paid that was emitted before the cancellation.
  const late = await handleRequest(await signedStripeRequest({
    id: "evt_o3",
    type: "invoice.paid",
    created: now - 50,
    data: {
      object: {
        id: "in_late",
        subscription: "sub_router",
        lines: { data: [{ period: { end: now + 999999 } }] }
      }
    }
  }, env), env);
  assert.equal(late.status, 200);

  const stored = await getEntitlement(env.ENTITLEMENTS, licenseId);
  assert.equal(stored.status, "canceled");
  assert.equal(stored.periodEnd, now - 5);
  const refused = await handleRequest(postJson("/v1/license", { licenseId }), env);
  assert.equal(refused.status, 403, "a stale event must not renew a dead license");
});

test("a one-time Mercado Pago payment expires at the end of its interval", async () => {
  const env = createTestEnv();
  // Approved a minute ago, so the one-month period is genuinely live.
  const approvedUnix = Math.floor(Date.now() / 1000) - 60;
  const approved = new Date(approvedUnix * 1000).toISOString();
  const notification = { id: 950, type: "payment", action: "payment.created", data: { id: "PAY-1" } };
  const raw = JSON.stringify(notification);
  const ts = String(Math.floor(Date.now() / 1000));
  const v1 = await hmacSha256Hex(
    env.MP_WEBHOOK_SECRET,
    buildMercadoPagoManifest({ dataId: "pay-1", requestId: "req-p", ts })
  );
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        id: "PAY-1",
        status: "approved",
        date_approved: approved,
        date_last_updated: approved,
        payer: { id: 3 }
      };
    }
  });

  const response = await handleRequest(
    postJson("/v1/webhooks/mercadopago", raw, {
      headers: { "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": "req-p" }
    }),
    env,
    { fetchImpl }
  );
  assert.equal(response.status, 200);

  const claim = await handleRequest(
    postJson("/v1/claim", { provider: "mercadopago", sessionId: "PAY-1" }),
    env
  );
  assert.equal(claim.status, 200);
  const body = await claim.json();
  assert.equal(body.entitlement.status, "active");
  assert.equal(body.entitlement.periodEnd, approvedUnix + 2678400, "one month from approval, not forever");

  const verified = await verifyLicenseToken(body.token, env);
  assert.equal(verified.valid, true);
  assert.equal(verified.payload.periodEnd, approvedUnix + 2678400);

  // Once that interval is over, no further token is issued.
  const expired = { ...(await getEntitlement(env.ENTITLEMENTS, body.licenseId)), periodEnd: 1 };
  await env.ENTITLEMENTS.put(`lic:${body.licenseId}`, JSON.stringify(expired));
  const refused = await handleRequest(postJson("/v1/license", { licenseId: body.licenseId }), env);
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).reason, "inactive");
});

test("claim answers 202 while the webhook is still in flight and 400 on garbage", async () => {
  const env = createTestEnv();
  const pending = await handleRequest(postJson("/v1/claim", { provider: "stripe", sessionId: "cs_unknown" }), env);
  assert.equal(pending.status, 202);
  assert.deepEqual(await pending.json(), { ok: false, reason: "pending" });

  for (const body of [
    { provider: "paypal", sessionId: "x" },
    { provider: "stripe" },
    { provider: "stripe", sessionId: 12345 },
    { provider: "stripe", sessionId: "" },
    { provider: "stripe", sessionId: "x".repeat(201) },
    "not json at all"
  ]) {
    const response = await handleRequest(postJson("/v1/claim", body), env);
    assert.equal(response.status, 400, `expected 400 for ${JSON.stringify(body)}`);
  }
});

test("claim 404s when the index points at a license that is gone", async () => {
  const env = createTestEnv();
  await env.ENTITLEMENTS.put("claim:stripe:cs_orphan", "lic_missing");
  const response = await handleRequest(postJson("/v1/claim", { provider: "stripe", sessionId: "cs_orphan" }), env);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { ok: false, reason: "not_found" });
});

test("license 404s for unknown, malformed and deleted ids", async () => {
  const env = createTestEnv();
  for (const body of [{ licenseId: "nope" }, { licenseId: 1 }, {}, { licenseId: "A".repeat(43) }]) {
    const response = await handleRequest(postJson("/v1/license", body), env);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { ok: false, reason: "not_found" });
  }
});

test("the entry module exports only what the Workers runtime can start", () => {
  // workerd reads each named export of the entry module as a handler or a
  // class and refuses to start on anything else, so `wrangler dev` failed on
  // "Incorrect type for map entry 'MAX_BODY_BYTES'".
  for (const [name, value] of Object.entries(entry)) {
    if (name === "default") {
      assert.equal(typeof value.fetch, "function");
      assert.equal(typeof value.scheduled, "function");
    } else {
      assert.equal(typeof value, "function", `${name} is a ${typeof value}`);
    }
  }
});

test("oversized bodies are refused before any parsing", async () => {
  const env = createTestEnv();
  const huge = "x".repeat(MAX_BODY_BYTES + 1);
  const response = await handleRequest(postJson("/v1/claim", huge), env);
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { ok: false, reason: "body_too_large" });

  const webhook = await handleRequest(
    postJson("/v1/webhooks/stripe", huge, { headers: { "Stripe-Signature": "t=1,v1=aa" } }),
    env
  );
  assert.equal(webhook.status, 413);
});

test("a Mercado Pago notification is confirmed against the API before it is stored", async () => {
  const env = createTestEnv();
  const notification = { id: 900, type: "subscription_preapproval", action: "updated", data: { id: "pre_router" } };
  const raw = JSON.stringify(notification);
  const ts = String(Math.floor(Date.now() / 1000));
  const manifest = buildMercadoPagoManifest({ dataId: "pre_router", requestId: "req-router", ts });
  const v1 = await hmacSha256Hex(env.MP_WEBHOOK_SECRET, manifest);

  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(url);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          id: "pre_router",
          status: "authorized",
          payer_id: 12,
          reason: "Vocal Studio Pro anual",
          // Ahead of whatever day the suite runs: the claim reads the clock.
          next_payment_date: isoIn(60 * DAY)
        };
      }
    };
  };

  const request = postJson("/v1/webhooks/mercadopago", raw, {
    headers: { "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": "req-router" }
  });
  const response = await handleRequest(request, env, { fetchImpl });
  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["https://api.mercadopago.com/preapproval/pre_router"]);

  const claim = await handleRequest(
    postJson("/v1/claim", { provider: "mercadopago", sessionId: "pre_router" }),
    env
  );
  // What the API said is what was stored. An authorized mandate is not money,
  // so it waits for its first charge rather than signing (VG-84).
  assert.equal(claim.status, 202);
  const body = await claim.json();
  assert.equal(body.reason, "pending");
  assert.equal(body.token, undefined);
  assert.equal(body.entitlement.status, "active");
  assert.equal(body.entitlement.plan, "pro_yearly");
});

test("a Mercado Pago notification with a bad signature never reaches the API", async () => {
  const env = createTestEnv();
  let called = false;
  const fetchImpl = async () => {
    called = true;
    throw new Error("must not be called");
  };
  const request = postJson("/v1/webhooks/mercadopago", { type: "payment", data: { id: "1" } }, {
    headers: { "x-signature": `ts=${Math.floor(Date.now() / 1000)},v1=${"a".repeat(64)}` }
  });
  const response = await handleRequest(request, env, { fetchImpl });
  assert.equal(response.status, 400);
  assert.equal(called, false);
  assert.equal(env.ENTITLEMENTS.store.size, 0);
});

test("an API failure answers 500 so Mercado Pago retries", async () => {
  const env = createTestEnv();
  const notification = { id: 901, type: "payment", action: "payment.updated", data: { id: "77" } };
  const raw = JSON.stringify(notification);
  const ts = String(Math.floor(Date.now() / 1000));
  const v1 = await hmacSha256Hex(
    env.MP_WEBHOOK_SECRET,
    buildMercadoPagoManifest({ dataId: "77", ts })
  );
  const fetchImpl = async () => ({ ok: false, status: 503, async json() { return {}; } });
  const response = await handleRequest(
    postJson("/v1/webhooks/mercadopago", raw, { headers: { "x-signature": `ts=${ts},v1=${v1}` } }),
    env,
    { fetchImpl }
  );
  assert.equal(response.status, 500);
  assert.equal((await response.json()).reason, "api_error");

  // The retry must be processed, not dismissed as a replay.
  const retried = await handleRequest(
    postJson("/v1/webhooks/mercadopago", raw, { headers: { "x-signature": `ts=${ts},v1=${v1}` } }),
    env,
    {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json() {
          return { id: 77, status: "approved", external_reference: "pro_monthly" };
        }
      })
    }
  );
  assert.equal(retried.status, 200);
  assert.deepEqual(await retried.json(), { ok: true });
  const claim = await handleRequest(
    postJson("/v1/claim", { provider: "mercadopago", sessionId: "77" }),
    env
  );
  assert.equal(claim.status, 200);
});

test("a notification whose resource the API refuses is retried for a day, then acknowledged", async () => {
  /**
   * Deliver one signed notification for data.id 123456 (what the dashboard's
   * simulator sends) whose API read answers `fetchImpl`, at `now`.
   * @param {Object} env Env bindings.
   * @param {number} notificationId The notification's own id.
   * @param {function} fetchImpl What the API read does.
   * @param {number} now Unix seconds, for the worker's clock.
   * @returns {Promise<{status: number, body: Object}>} The webhook's answer.
   */
  async function deliver(env, notificationId, fetchImpl, now) {
    const raw = JSON.stringify({ id: notificationId, type: "payment", action: "payment.updated", data: { id: "123456" } });
    const ts = String(Math.floor(Date.now() / 1000));
    const v1 = await hmacSha256Hex(env.MP_WEBHOOK_SECRET, buildMercadoPagoManifest({ dataId: "123456", ts }));
    const response = await handleRequest(
      postJson("/v1/webhooks/mercadopago", raw, { headers: { "x-signature": `ts=${ts},v1=${v1}` } }),
      env,
      { fetchImpl, now }
    );
    return { status: response.status, body: await response.json() };
  }
  const answer = (status, body) => async () => ({ ok: status < 300, status, async json() { return body; } });
  const now = Math.floor(Date.now() / 1000);

  // Not found, or refused for this access token: retried while a read that
  // lags the notification, or a wrong token, can still be put right.
  for (const status of [404, 403]) {
    const env = createTestEnv();
    const refused = answer(status, { message: "Payment not found" });
    const first = await deliver(env, 1001, refused, now);
    assert.deepEqual([first.status, first.body.ok], [500, false], `${status}: first refusal`);
    assert.equal((await deliver(env, 1001, refused, now + 3600)).status, 500, `${status}: an hour on`);
    const dayOn = await deliver(env, 1001, refused, now + DAY + 60);
    assert.equal(dayOn.status, 200, `${status}: a day on, Mercado Pago is told to stop`);
    assert.equal(dayOn.body.ok, true);
    assert.equal(dayOn.body.reason, status === 404 ? "not_found" : "api_refused");
    const again = await deliver(env, 1001, refused, now + 2 * DAY);
    assert.deepEqual([again.status, again.body.reason], [200, "duplicate"], `${status}: and stays acknowledged`);
  }

  // A lagging read that turns up within the day is applied as usual.
  const env = createTestEnv();
  assert.equal((await deliver(env, 1002, answer(404, {}), now)).status, 500);
  const found = await deliver(env, 1002, answer(200, { id: 123456, status: "approved", external_reference: "pro_monthly" }), now + 900);
  assert.equal(found.status, 200);
  assert.deepEqual(found.body, { ok: true });
  assert.equal((await claimFor(env, "mercadopago", "123456")).status, 200);

  // The API's own trouble is retried for as long as Mercado Pago keeps trying.
  const unreachable = async () => {
    throw new TypeError("fetch failed");
  };
  const badJson = async () => ({ ok: true, status: 200, async json() { throw new SyntaxError("not json"); } });
  for (const [label, fetchImpl] of [["429", answer(429, {})], ["500", answer(500, {})], ["503", answer(503, {})],
    ["unreachable", unreachable], ["bad json", badJson]]) {
    const stuck = createTestEnv();
    assert.equal((await deliver(stuck, 1003, fetchImpl, now)).status, 500, `${label}: at once`);
    assert.equal((await deliver(stuck, 1003, fetchImpl, now + 3 * DAY)).status, 500, `${label}: three days on`);
  }
});

test("an unpaid Mercado Pago cash voucher waits, and one that expires unpaid never entitles", async () => {
  const env = createTestEnv();
  const voucher = {
    id: "PAY-VOUCHER",
    status: "pending",
    status_detail: "pending_waiting_payment",
    external_reference: "pro_yearly",
    date_created: isoIn(-3600),
    date_last_updated: isoIn(-3600),
    date_approved: null,
    // The voucher's own deadline, not a paid-through date.
    date_of_expiration: isoIn(3 * DAY),
    payer: { id: 7 }
  };
  assert.equal((await deliverMercadoPago(env, "payment", voucher)).status, 200);

  const waiting = await claimFor(env, "mercadopago", "PAY-VOUCHER");
  assert.equal(waiting.status, 202, "nobody has paid the voucher yet");
  assert.equal(waiting.body.reason, "pending");
  assert.equal(waiting.body.token, undefined);

  // The voucher runs out unpaid and Mercado Pago cancels the payment.
  await deliverMercadoPago(env, "payment", { ...voucher, status: "cancelled", status_detail: "expired", date_last_updated: isoIn(-60) });
  const expired = await claimFor(env, "mercadopago", "PAY-VOUCHER");
  assert.equal(expired.status, 403);
  assert.equal(expired.body.reason, "inactive");
  assert.equal(expired.body.token, undefined);
});

test("a Mercado Pago payment still under review, only authorized, or turned down buys no time", async () => {
  for (const [status, plan, expected] of [
    ["in_process", "pro_yearly", 202],
    ["authorized", "pro_monthly", 202],
    ["rejected", "pro_monthly", 403]
  ]) {
    const env = createTestEnv();
    const id = `PAY-${status}`;
    await deliverMercadoPago(env, "payment", {
      id,
      status,
      external_reference: plan,
      date_created: isoIn(-3600),
      date_last_updated: isoIn(-3600),
      payer: { id: 7 }
    });
    const claim = await claimFor(env, "mercadopago", id);
    assert.equal(claim.status, expected, status);
    assert.equal(claim.body.token, undefined, `${status} must not be signed`);
  }
});

test("a Mercado Pago renewal charge that has not gone through leaves the subscription as it was", async () => {
  const env = createTestEnv();
  const paidThrough = Math.floor(Date.now() / 1000) + DAY;
  await deliverMercadoPago(env, "subscription_preapproval", {
    id: "PRE-RENEW",
    status: "authorized",
    reason: "Vocal Studio Pro anual",
    next_payment_date: new Date(paidThrough * 1000).toISOString(),
    date_last_updated: isoIn(-20 * DAY),
    payer_id: 5
  });
  // The year it renews from was paid for: a mandate alone entitles nothing (VG-84).
  await deliverMercadoPago(env, "subscription_authorized_payment", {
    id: "AP-RENEW-PAID",
    preapproval_id: "PRE-RENEW",
    status: "processed",
    date_created: isoIn(-364 * DAY),
    debit_date: isoIn(-364 * DAY),
    date_last_updated: isoIn(-364 * DAY),
    payment: { id: 800, status: "approved", date_approved: isoIn(-364 * DAY) }
  });
  const before = await claimFor(env, "mercadopago", "PRE-RENEW");
  assert.equal(before.status, 200);
  assert.equal(before.body.entitlement.plan, "pro_yearly");
  assert.ok(before.body.entitlement.periodEnd >= paidThrough, "the year paid for runs at least to the next charge");

  for (const status of ["rejected", "in_process"]) {
    await deliverMercadoPago(env, "payment", {
      id: `PAY-REN-${status}`,
      status,
      metadata: { preapproval_id: "PRE-RENEW" },
      description: "Pro mensual",
      date_created: isoIn(-60),
      date_last_updated: isoIn(-60),
      payer: { id: 5 }
    });
    const after = await claimFor(env, "mercadopago", "PRE-RENEW");
    assert.equal(after.status, 200, `${status}: the period already paid for still holds`);
    assert.equal(after.body.entitlement.status, "active", `${status}: Mercado Pago retries; the charge is not a cancellation`);
    assert.equal(after.body.entitlement.periodEnd, before.body.entitlement.periodEnd,
      `${status}: a charge that did not go through buys no time, and takes none of the year already paid for`);
    assert.equal(after.body.entitlement.plan, "pro_yearly", `${status}: the charge's text cannot change the plan`);
  }
});

test("a Mercado Pago renewal charge that is not approved opens nothing on its own", async () => {
  // The charge's notification can land before its subscription's: the payment
  // id is then recorded against a license that knows nothing else yet.
  const env = createTestEnv();
  await deliverMercadoPago(env, "payment", {
    id: "PAY-ORPHAN",
    status: "rejected",
    metadata: { preapproval_id: "PRE-LATER" },
    date_created: isoIn(-60),
    date_last_updated: isoIn(-60),
    payer: { id: 5 }
  });
  const claim = await claimFor(env, "mercadopago", "PAY-ORPHAN");
  assert.notEqual(claim.status, 200);
  assert.equal(claim.body.token, undefined);
});

/** Subscription charges that have not brought money in, on the authorized-payment topic. */
const UNSETTLED_AUTHORIZED_PAYMENTS = [
  { label: "rejected", status: "recycling", payment: { id: 881, status: "rejected" } },
  { label: "in_process", status: "processed", payment: { id: 882, status: "in_process" } },
  { label: "pending", status: "processed", payment: { id: 883, status: "pending" } },
  { label: "no payment yet", status: "recycling" }
];

test("a Mercado Pago charge that has not gone through, delivered before its subscription, never signs without an end", async () => {
  for (const charge of UNSETTLED_AUTHORIZED_PAYMENTS) {
    const env = createTestEnv();
    const preapprovalId = `PRE-AP-${charge.label}`;
    const chargeId = `AP-${charge.label}`;
    await deliverMercadoPago(env, "subscription_authorized_payment", {
      id: chargeId,
      preapproval_id: preapprovalId,
      status: charge.status,
      date_created: isoIn(-55),
      date_last_updated: isoIn(-55),
      ...(charge.payment ? { payment: charge.payment } : {})
    });
    const early = await claimFor(env, "mercadopago", chargeId);
    assert.equal(early.body.token, undefined, `${charge.label}: the charge opens nothing on its own`);

    // The subscription's own notification is older than the charge's.
    const paidThrough = Math.floor(Date.now() / 1000) + 20 * DAY;
    await deliverMercadoPago(env, "subscription_preapproval", {
      id: preapprovalId,
      status: "authorized",
      reason: "Vocal Studio Pro mensual",
      next_payment_date: new Date(paidThrough * 1000).toISOString(),
      date_last_updated: isoIn(-60),
      payer_id: 5
    });
    // No charge went through, so the authorized subscription waits for one and
    // signs nothing at all (VG-84; it used to sign up to its next charge date).
    // A first charge already turned down is not waited on "about an hour": it
    // answers 402 "declined", so the page can say to check the card.
    const claim = await claimFor(env, "mercadopago", preapprovalId);
    const declined = charge.label === "rejected";
    assert.equal(claim.status, declined ? 402 : 202, charge.label);
    assert.equal(claim.body.reason, declined ? "declined" : "pending", charge.label);
    assert.equal(claim.body.token, undefined, `${charge.label}: no money, no token`);
    const end = claim.body.entitlement.periodEnd;
    if (charge.label === "rejected") {
      assert.ok(end <= Math.floor(Date.now() / 1000), "rejected: a turned-down first charge leaves no period");
    } else {
      assert.equal(end, paidThrough, `${charge.label}: the subscription still sets the period`);
    }
  }
});

test("a Mercado Pago charge that has not gone through cannot reopen a subscription nobody paid for", async () => {
  for (const charge of UNSETTLED_AUTHORIZED_PAYMENTS) {
    const env = createTestEnv();
    const preapprovalId = `PRE-NEVER-${charge.label}`;
    const preapproval = {
      id: preapprovalId,
      status: "pending",
      reason: "Vocal Studio Pro mensual",
      next_payment_date: isoIn(30 * DAY),
      date_last_updated: isoIn(-120),
      payer_id: 5
    };
    await deliverMercadoPago(env, "subscription_preapproval", preapproval);
    await deliverMercadoPago(env, "subscription_preapproval", { ...preapproval, status: "cancelled", date_last_updated: isoIn(-60) });
    // A retry notice for the charge that never went through, newer than the cancellation.
    await deliverMercadoPago(env, "subscription_authorized_payment", {
      id: `AP-NEVER-${charge.label}`,
      preapproval_id: preapprovalId,
      status: charge.status,
      date_created: isoIn(-55),
      date_last_updated: isoIn(-55),
      ...(charge.payment ? { payment: charge.payment } : {})
    });
    const claim = await claimFor(env, "mercadopago", preapprovalId);
    assert.equal(claim.status, 403, charge.label);
    assert.equal(claim.body.token, undefined, `${charge.label}: no period was ever paid for`);
  }
});

test("a Mercado Pago subscription that was never authorized never entitles", async () => {
  const env = createTestEnv();
  const preapproval = {
    id: "PRE-PENDING",
    status: "pending",
    reason: "Vocal Studio Pro anual",
    // When Mercado Pago would charge, if the card were ever authorized.
    next_payment_date: isoIn(365 * DAY),
    date_last_updated: isoIn(-120),
    payer_id: 5
  };
  await deliverMercadoPago(env, "subscription_preapproval", preapproval);
  const waiting = await claimFor(env, "mercadopago", "PRE-PENDING");
  assert.equal(waiting.status, 202);
  assert.equal(waiting.body.token, undefined);

  await deliverMercadoPago(env, "subscription_preapproval", { ...preapproval, status: "cancelled", date_last_updated: isoIn(-60) });
  const cancelled = await claimFor(env, "mercadopago", "PRE-PENDING");
  assert.equal(cancelled.status, 403, "a subscription nobody paid for keeps no period");
  assert.equal(cancelled.body.token, undefined);
});

test("a refunded or charged-back Mercado Pago payment ends access at once", async () => {
  for (const [finalStatus, plan] of [["refunded", "pro_yearly"], ["charged_back", "pro_monthly"]]) {
    const env = createTestEnv();
    const id = `PAY-${finalStatus}`;
    const approved = isoIn(-2 * DAY);
    const payment = {
      id,
      status: "approved",
      external_reference: plan,
      date_created: approved,
      date_approved: approved,
      date_last_updated: approved,
      payer: { id: 7 }
    };
    await deliverMercadoPago(env, "payment", payment);
    const paid = await claimFor(env, "mercadopago", id);
    assert.equal(paid.status, 200, `${finalStatus}: paid first`);

    await deliverMercadoPago(env, "payment", { ...payment, status: finalStatus, date_last_updated: isoIn(-60) });
    const after = await handleRequest(postJson("/v1/license", { licenseId: paid.body.licenseId }), env);
    assert.equal(after.status, 403, `${finalStatus}: the money went back, so does the access`);
    const body = await after.json();
    assert.equal(body.reason, "inactive");
    assert.equal(body.token, undefined);
  }
});

test("a refunded Mercado Pago subscription charge ends access until a charge goes through again", async () => {
  const env = createTestEnv();
  await deliverMercadoPago(env, "subscription_preapproval", {
    id: "PRE-REFUND",
    status: "authorized",
    reason: "Vocal Studio Pro mensual",
    next_payment_date: isoIn(20 * DAY),
    date_last_updated: isoIn(-10 * DAY),
    payer_id: 5
  });
  const charge = {
    id: "AP-REFUND",
    preapproval_id: "PRE-REFUND",
    status: "processed",
    date_created: isoIn(-10 * DAY),
    date_last_updated: isoIn(-120),
    payment: { id: 991, status: "refunded", date_approved: isoIn(-10 * DAY) }
  };
  // The charge as it was when it went through: a mandate alone is not paid (VG-84).
  await deliverMercadoPago(env, "subscription_authorized_payment", {
    ...charge,
    date_last_updated: isoIn(-10 * DAY),
    payment: { ...charge.payment, status: "approved" }
  });
  const { body } = await claimFor(env, "mercadopago", "PRE-REFUND");
  const licenseId = body.licenseId;
  assert.equal(typeof licenseId, "string");

  await deliverMercadoPago(env, "subscription_authorized_payment", charge);
  const refused = await handleRequest(postJson("/v1/license", { licenseId }), env);
  assert.equal(refused.status, 402, "a refunded charge keeps none of the period it paid for");
  const refusedBody = await refused.json();
  assert.equal(refusedBody.reason, "suspended", "the subscription is still authorized and charges again");
  assert.equal(refusedBody.token, undefined);

  // Next month's charge goes through.
  await deliverMercadoPago(env, "subscription_authorized_payment", {
    ...charge,
    id: "AP-NEXT",
    date_created: isoIn(-60),
    date_last_updated: isoIn(-60),
    payment: { id: 992, status: "approved", date_approved: isoIn(-60) }
  });
  const restored = await handleRequest(postJson("/v1/license", { licenseId }), env);
  assert.equal(restored.status, 200);
});

test("a one-time Stripe checkout entitles for one plan interval, not forever", async () => {
  const env = createTestEnv();
  const paidAt = Math.floor(Date.now() / 1000) - 60;
  await deliverStripe(env, checkoutEvent("cs_once", "evt_once", {
    mode: "payment",
    subscription: null,
    plan: "pro_monthly",
    created: paidAt
  }));
  const claim = await claimFor(env, "stripe", "cs_once");
  assert.equal(claim.status, 200);
  assert.equal(claim.body.entitlement.periodEnd, paidAt + 2678400, "one month from the payment");
  const verified = await verifyLicenseToken(claim.body.token, env);
  assert.equal(verified.payload.periodEnd, paidAt + 2678400);

  // The same purchase made 400 days ago has run out.
  const old = createTestEnv();
  await deliverStripe(old, checkoutEvent("cs_old", "evt_old", {
    mode: "payment",
    subscription: null,
    plan: "pro_yearly",
    created: paidAt - 400 * DAY
  }));
  const expired = await claimFor(old, "stripe", "cs_old");
  assert.equal(expired.status, 403);
  assert.equal(expired.body.reason, "inactive");
  assert.equal(expired.body.token, undefined);
});

test("a one-time Stripe checkout paid by a delayed method counts from when the money arrived", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  const once = { mode: "payment", subscription: null, plan: "pro_monthly" };
  await deliverStripe(env, checkoutEvent("cs_once_async", "evt_oa1", { ...once, paymentStatus: "unpaid", created: now - 3 * DAY }));
  assert.equal((await claimFor(env, "stripe", "cs_once_async")).status, 202);
  await deliverStripe(env, checkoutEvent("cs_once_async", "evt_oa2", {
    ...once,
    type: "checkout.session.async_payment_succeeded",
    created: now - 60
  }));
  const settled = await claimFor(env, "stripe", "cs_once_async");
  assert.equal(settled.status, 200);
  assert.equal(settled.body.entitlement.periodEnd, now - 60 + 2678400);

  const failed = createTestEnv();
  await deliverStripe(failed, checkoutEvent("cs_once_fail", "evt_of1", { ...once, paymentStatus: "unpaid", created: now - 3 * DAY }));
  await deliverStripe(failed, checkoutEvent("cs_once_fail", "evt_of2", {
    ...once,
    type: "checkout.session.async_payment_failed",
    paymentStatus: "unpaid",
    created: now - 60
  }));
  const refused = await claimFor(failed, "stripe", "cs_once_fail");
  assert.equal(refused.status, 403, "a failed payment gets no interval");
  const periodEnd = refused.body.entitlement.periodEnd;
  assert.ok(periodEnd === null || periodEnd <= now, `no period ahead of now, got ${periodEnd}`);
});

test("a Stripe subscription that stopped paying or is paused gives no token, even as its period rolls on", async () => {
  for (const stripeStatus of ["unpaid", "paused", "a_status_stripe_adds_later"]) {
    const env = createTestEnv();
    const now = Math.floor(Date.now() / 1000);
    await deliverStripe(env, checkoutEvent("cs_stop", "evt_s1", { plan: "pro_monthly", created: now - 100 * DAY }));
    // Stripe keeps rolling an unpaid subscription's period forward.
    await deliverStripe(env, {
      id: "evt_s2",
      type: "customer.subscription.updated",
      created: now - 1,
      data: { object: { id: "sub_router", status: stripeStatus, current_period_end: now + 29 * DAY } }
    });
    const claim = await claimFor(env, "stripe", "cs_stop");
    assert.equal(claim.status, 402, `${stripeStatus}: retries are over, so is access`);
    assert.equal(claim.body.reason, "suspended", `${stripeStatus}: refused, not left polling`);
    assert.equal(claim.body.token, undefined);

    // Paying the open invoice brings it back. Stripe sends the invoice.paid
    // and the subscription's own update to active ("To move the subscription
    // to `active`, pay the most recent non-voided invoice"). The invoice alone
    // is money, not the status (VG-103): Stripe says to "confirm that its
    // status is `active` before extending the customer's access" (an older
    // invoice paid leaves it unpaid), so until the subscription says so it
    // stays refused. That
    // is the cost of the rule, pinned here: a lost subscription event keeps
    // a payer at 402 until Stripe's retry of it arrives.
    await deliverStripe(env, {
      id: "evt_s3",
      type: "invoice.paid",
      created: now,
      data: { object: { id: "in_back", subscription: "sub_router", lines: { data: [{ period: { end: now + 29 * DAY } }] } } }
    });
    assert.equal((await claimFor(env, "stripe", "cs_stop")).status, 402, `${stripeStatus}: the invoice alone does not say it is active`);
    await deliverStripe(env, {
      id: "evt_s4",
      type: "customer.subscription.updated",
      created: now,
      data: { object: { id: "sub_router", status: "active", current_period_end: now + 29 * DAY } }
    });
    assert.equal((await claimFor(env, "stripe", "cs_stop")).status, 200, `${stripeStatus}: paid again, and Stripe says active`);
  }
});

test("a Stripe subscription that turns active before a delayed payment settles gives no token yet", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, checkoutEvent("cs_delay", "evt_d1", { paymentStatus: "unpaid", created: now - 5 }));
  // Stripe documents that a subscription paid by a delayed method can go
  // straight to active while the payment is still processing.
  await deliverStripe(env, {
    id: "evt_d2",
    type: "customer.subscription.created",
    created: now - 5,
    data: { object: { id: "sub_router", status: "active", current_period_end: now + 365 * DAY } }
  });
  const waiting = await claimFor(env, "stripe", "cs_delay");
  assert.equal(waiting.status, 202, "the money has not arrived");
  assert.equal(waiting.body.reason, "pending");
  assert.equal(waiting.body.token, undefined);

  // The payment settles.
  await deliverStripe(env, {
    id: "evt_d3",
    type: "invoice.paid",
    created: now - 1,
    data: { object: { id: "in_settled", subscription: "sub_router", lines: { data: [{ period: { end: now + 365 * DAY } }] } } }
  });
  const settled = await claimFor(env, "stripe", "cs_delay");
  assert.equal(settled.status, 200);
  assert.equal((await verifyLicenseToken(settled.body.token, env)).valid, true);
});

test("the unpaid checkout counts even when it is delivered after the subscription's events", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, {
    id: "evt_r1",
    type: "customer.subscription.created",
    created: now - 4,
    data: { object: { id: "sub_router", status: "active", current_period_end: now + 365 * DAY } }
  });
  // Emitted a second earlier, delivered later.
  await deliverStripe(env, checkoutEvent("cs_late_unpaid", "evt_r2", { paymentStatus: "unpaid", created: now - 5 }));
  const claim = await claimFor(env, "stripe", "cs_late_unpaid");
  assert.equal(claim.status, 202);
  assert.equal(claim.body.token, undefined);
});

test("a first invoice that failed gives no grace to a checkout that was never paid", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, checkoutEvent("cs_first_fail", "evt_ff1", { paymentStatus: "unpaid", created: now - 10 }));
  await deliverStripe(env, {
    id: "evt_ff2",
    type: "invoice.payment_failed",
    created: now - 5,
    data: {
      object: {
        id: "in_first",
        subscription: "sub_router",
        billing_reason: "subscription_create",
        lines: { data: [{ period: { end: now + 30 * DAY } }] }
      }
    }
  });
  const claim = await claimFor(env, "stripe", "cs_first_fail");
  assert.notEqual(claim.status, 200);
  assert.equal(claim.body.token, undefined, "no month of Pro for a payment that failed");
});

test("a delayed payment that failed stays refused, whatever the subscription says next", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, {
    id: "evt_x1",
    type: "customer.subscription.created",
    created: now - 10,
    data: { object: { id: "sub_router", status: "incomplete", current_period_end: now + 365 * DAY } }
  });
  await deliverStripe(env, checkoutEvent("cs_failed", "evt_x2", { paymentStatus: "unpaid", created: now - 9 }));
  await deliverStripe(env, checkoutEvent("cs_failed", "evt_x3", {
    type: "checkout.session.async_payment_failed",
    paymentStatus: "unpaid",
    created: now - 8
  }));
  const failed = await claimFor(env, "stripe", "cs_failed");
  assert.equal(failed.status, 402, "the subscription's year was never paid for");
  assert.equal(failed.body.reason, "suspended", "but its invoice can still be paid");
  assert.equal(failed.body.token, undefined);

  // Stripe documents that the subscription can stay active after a delayed
  // payment fails, and its invoice events keep coming.
  await deliverStripe(env, {
    id: "evt_x4",
    type: "invoice.payment_failed",
    created: now - 6,
    data: { object: { id: "in_x", subscription: "sub_router", lines: { data: [{ period: { end: now + 30 * DAY } }] } } }
  });
  await deliverStripe(env, {
    id: "evt_x5",
    type: "customer.subscription.updated",
    created: now - 4,
    data: { object: { id: "sub_router", status: "active", current_period_end: now + 365 * DAY } }
  });
  const still = await claimFor(env, "stripe", "cs_failed");
  assert.equal(still.status, 402);
  assert.equal(still.body.token, undefined);
});

test("a subscription cancelled after its renewal kept failing keeps none of the unpaid period", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  const start = now - 51 * DAY;
  await deliverStripe(env, checkoutEvent("cs_dunning", "evt_n1", { plan: "pro_monthly", created: start }));
  await deliverStripe(env, {
    id: "evt_n2",
    type: "invoice.paid",
    created: start,
    data: { object: { id: "in_paid", subscription: "sub_router", lines: { data: [{ period: { end: start + 30 * DAY } }] } } }
  });
  await deliverStripe(env, {
    id: "evt_n3",
    type: "invoice.payment_failed",
    created: start + 30 * DAY,
    data: { object: { id: "in_unpaid", subscription: "sub_router", lines: { data: [{ period: { end: start + 60 * DAY } }] } } }
  });
  // Retries are exhausted and Stripe cancels the subscription. Its period end
  // is still the end of the month nobody paid for.
  await deliverStripe(env, {
    id: "evt_n4",
    type: "customer.subscription.deleted",
    created: now,
    data: { object: { id: "sub_router", status: "canceled", current_period_end: start + 60 * DAY, ended_at: now, canceled_at: now } }
  });
  const claim = await claimFor(env, "stripe", "cs_dunning");
  assert.equal(claim.status, 403, "the last paid period ended three weeks ago");
  assert.equal(claim.body.token, undefined);
});

test("Stripe saying it cancelled for a failed payment ends access when it ended", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, checkoutEvent("cs_reason", "evt_q1", { plan: "pro_monthly", created: now - 40 * DAY }));
  // The dunning events were never seen here; the cancellation says why.
  await deliverStripe(env, {
    id: "evt_q2",
    type: "customer.subscription.deleted",
    created: now,
    data: {
      object: {
        id: "sub_router",
        status: "canceled",
        current_period_end: now + 20 * DAY,
        ended_at: now,
        cancellation_details: { reason: "payment_failed" }
      }
    }
  });
  const claim = await claimFor(env, "stripe", "cs_reason");
  assert.equal(claim.status, 403);
  assert.equal(claim.body.token, undefined);
});

test("a paid subscription cancelled at once still keeps the period it paid for", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  const periodEnd = now + 20 * DAY;
  await deliverStripe(env, checkoutEvent("cs_paid_cancel", "evt_p1", { plan: "pro_monthly", created: now - 10 * DAY }));
  await deliverStripe(env, {
    id: "evt_p2",
    type: "invoice.paid",
    created: now - 10 * DAY,
    data: { object: { id: "in_p", subscription: "sub_router", lines: { data: [{ period: { end: periodEnd } }] } } }
  });
  await deliverStripe(env, {
    id: "evt_p3",
    type: "customer.subscription.deleted",
    created: now,
    data: {
      object: {
        id: "sub_router",
        status: "canceled",
        current_period_end: periodEnd,
        ended_at: now,
        cancellation_details: { reason: "cancellation_requested" }
      }
    }
  });
  const claim = await claimFor(env, "stripe", "cs_paid_cancel");
  assert.equal(claim.status, 200);
  const verified = await verifyLicenseToken(claim.body.token, env);
  assert.equal(verified.payload.status, "canceled");
  assert.equal(verified.payload.periodEnd, periodEnd);
});

test("a paid invoice for an earlier period cannot shorten a later one that was also paid", async () => {
  // Stripe can emit a paid invoice for an EARLIER period after a later one: a
  // redelivery with a fresh `created`, or collection re-attempted on an older
  // invoice. The event-ordering guard does not catch it, because by event time
  // it really is the newest thing we have heard. What is older is the PERIOD it
  // names, and that used to replace the period end outright — so a subscriber
  // who had paid two months was cut back to the end of the first
  // (QA round 5 re-attack, D2).
  //
  // An invoice reports one billing period, so its period end is a floor on
  // paid-through and never a ceiling. A subscription event still replaces it,
  // because `current_period_end` is the provider's current answer.
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  const MONTH = 31 * DAY;
  const invoice = (id, eventId, endsAt, createdAt) => ({
    id: eventId,
    type: "invoice.paid",
    created: createdAt,
    data: {
      object: {
        id,
        customer: "cus_router",
        subscription: "sub_router",
        lines: { data: [{ period: { start: endsAt - MONTH, end: endsAt } }] }
      }
    }
  });

  await deliverStripe(env, checkoutEvent("cs_order", "evt_o1", { mode: "subscription", created: now - 40 * DAY }));
  await deliverStripe(env, invoice("in_m1", "evt_o2", now - 9 * DAY, now - 40 * DAY));
  await deliverStripe(env, invoice("in_m2", "evt_o3", now + 22 * DAY, now - 9 * DAY));
  const claimed = await claimFor(env, "stripe", "cs_order");
  assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
  const licenseId = claimed.body.licenseId;
  const before = await getEntitlement(env.ENTITLEMENTS, licenseId);
  const paidThrough = before.periodEnd;
  assert.ok(paidThrough > now + 20 * DAY, `two months paid: ${paidThrough - now}`);

  // Month one arrives again, late, with a timestamp newer than month two's.
  const late = await deliverStripe(env, invoice("in_m1", "evt_o4", now - 9 * DAY, now - 8 * DAY));
  assert.equal(late.status, 200);
  const after = await getEntitlement(env.ENTITLEMENTS, licenseId);
  assert.equal(after.periodEnd, paidThrough, "the second month survived the first month's redelivery");
  assert.equal((await claimFor(env, "stripe", "cs_order")).status, 200, "and they are still Pro");

  // And the subscription's own event is still the authority, in both
  // directions: a plan moved to a shorter period really does shorten it.
  await deliverStripe(env, {
    id: "evt_o5",
    type: "customer.subscription.updated",
    created: now - 7 * DAY,
    data: {
      object: {
        id: "sub_router",
        customer: "cus_router",
        status: "active",
        items: { data: [{ price: { id: "price_x", recurring: { interval: "month", interval_count: 1 } } }] },
        current_period_end: now + 3 * DAY
      }
    }
  });
  const moved = await getEntitlement(env.ENTITLEMENTS, licenseId);
  assert.equal(moved.periodEnd, now + 3 * DAY, "a subscription event replaces the period end");
});

test("a delayed payment that settles after the subscription was cancelled at once buys no access", async () => {
  // Documented in the README: the cancellation came while nothing was paid,
  // and a deleted subscription stays as its deletion left it.
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, checkoutEvent("cs_late_money", "evt_lm1", {
    plan: "pro_monthly",
    paymentStatus: "unpaid",
    created: now - 4 * DAY
  }));
  await deliverStripe(env, {
    id: "evt_lm2",
    type: "customer.subscription.deleted",
    created: now - 3 * DAY,
    data: {
      object: {
        id: "sub_router",
        status: "canceled",
        current_period_end: now + 27 * DAY,
        ended_at: now - 3 * DAY,
        cancellation_details: { reason: "cancellation_requested" }
      }
    }
  });
  await deliverStripe(env, checkoutEvent("cs_late_money", "evt_lm3", {
    type: "checkout.session.async_payment_succeeded",
    plan: "pro_monthly",
    created: now - DAY
  }));
  const claim = await claimFor(env, "stripe", "cs_late_money");
  assert.equal(claim.status, 403);
  assert.equal(claim.body.token, undefined);
  assert.equal(claim.body.entitlement.periodEnd, now - 3 * DAY, "access ended when the subscription did");
});

test("an event from the same second as a cancellation cannot bring Pro back", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, checkoutEvent("cs_tie", "evt_t1", { plan: "pro_monthly", created: now - 40 * DAY }));
  // Dunning ends: Stripe emits the last failed invoice and the cancellation
  // in the same second, and delivers them in either order.
  await deliverStripe(env, {
    id: "evt_t2",
    type: "customer.subscription.deleted",
    created: now - 5,
    data: { object: { id: "sub_router", status: "canceled", current_period_end: now - 5, ended_at: now - 5 } }
  });
  assert.equal((await claimFor(env, "stripe", "cs_tie")).status, 403);

  await deliverStripe(env, {
    id: "evt_t3",
    type: "invoice.payment_failed",
    created: now - 5,
    data: { object: { id: "in_tie", subscription: "sub_router", lines: { data: [{ period: { end: now + 25 * DAY } }] } } }
  });
  const tie = await claimFor(env, "stripe", "cs_tie");
  assert.equal(tie.status, 403, "a same-second event must not undo the cancellation");
  assert.equal(tie.body.token, undefined);
});

test("nothing that arrives after a Stripe subscription was deleted reopens it", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, checkoutEvent("cs_gone", "evt_g1", { plan: "pro_monthly", created: now - 40 * DAY }));
  await deliverStripe(env, {
    id: "evt_g2",
    type: "customer.subscription.deleted",
    created: now - 50,
    data: { object: { id: "sub_router", status: "canceled", current_period_end: now - 60, ended_at: now - 50 } }
  });
  // Stripe never reactivates a deleted subscription, so a newer event for it
  // (an old invoice paid late, say) does not bring the license back.
  await deliverStripe(env, {
    id: "evt_g3",
    type: "invoice.paid",
    created: now - 10,
    data: { object: { id: "in_late_paid", subscription: "sub_router", lines: { data: [{ period: { end: now + 25 * DAY } }] } } }
  });
  const claim = await claimFor(env, "stripe", "cs_gone");
  assert.equal(claim.status, 403);
  assert.equal(claim.body.token, undefined);
});

test("a failed invoice from the same second as the subscription going unpaid does not reopen it", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, checkoutEvent("cs_last_retry", "evt_l1", { plan: "pro_monthly", created: now - 60 * DAY }));
  // The last retry fails: Stripe marks the subscription unpaid and reports
  // the failed invoice in the same second.
  await deliverStripe(env, {
    id: "evt_l2",
    type: "customer.subscription.updated",
    created: now - 5,
    data: { object: { id: "sub_router", status: "unpaid", current_period_end: now + 20 * DAY } }
  });
  await deliverStripe(env, {
    id: "evt_l3",
    type: "invoice.payment_failed",
    created: now - 5,
    data: { object: { id: "in_last", subscription: "sub_router", lines: { data: [{ period: { end: now + 20 * DAY } }] } } }
  });
  const claim = await claimFor(env, "stripe", "cs_last_retry");
  assert.equal(claim.status, 402);
  assert.equal(claim.body.reason, "suspended");
  assert.equal(claim.body.token, undefined);
});

test("a Stripe subscription that stopped paying gets nothing back when it is then cancelled", async () => {
  const now = Math.floor(Date.now() / 1000);
  const cancelled = (id, periodEnd) => ({
    id,
    type: "customer.subscription.deleted",
    created: now - 60,
    data: {
      object: {
        id: "sub_router",
        status: "canceled",
        current_period_end: periodEnd,
        ended_at: now - 60,
        cancellation_details: { reason: "cancellation_requested" }
      }
    }
  });

  // Unpaid: retries ran out and Stripe keeps rolling the period forward; the
  // operator (or the customer, in the portal) then cancels it.
  const unpaid = createTestEnv();
  await deliverStripe(unpaid, checkoutEvent("cs_unpaid_cancel", "evt_u1", { plan: "pro_monthly", created: now - 100 * DAY }));
  await deliverStripe(unpaid, {
    id: "evt_u2",
    type: "invoice.paid",
    created: now - 100 * DAY,
    data: { object: { id: "in_u", subscription: "sub_router", lines: { data: [{ period: { end: now - 70 * DAY } }] } } }
  });
  for (const [id, created, periodEnd] of [["evt_u3", now - 40 * DAY, now - 10 * DAY], ["evt_u4", now - 10 * DAY, now + 20 * DAY]]) {
    await deliverStripe(unpaid, {
      id,
      type: "customer.subscription.updated",
      created,
      data: { object: { id: "sub_router", status: "unpaid", current_period_end: periodEnd } }
    });
  }
  assert.equal((await claimFor(unpaid, "stripe", "cs_unpaid_cancel")).status, 402, "unpaid: a payment could still bring it back");
  await deliverStripe(unpaid, cancelled("evt_u5", now + 20 * DAY));
  const afterUnpaid = await claimFor(unpaid, "stripe", "cs_unpaid_cancel");
  assert.equal(afterUnpaid.status, 403, "the rolled-forward month was never paid for");
  assert.equal(afterUnpaid.body.token, undefined);

  // Paused: a trial ended with no card on file, then the customer cancels.
  const paused = createTestEnv();
  await deliverStripe(paused, checkoutEvent("cs_paused_cancel", "evt_v1", {
    plan: "pro_monthly",
    paymentStatus: "no_payment_required",
    created: now - 20 * DAY
  }));
  await deliverStripe(paused, {
    id: "evt_v2",
    type: "customer.subscription.updated",
    created: now - 5 * DAY,
    data: { object: { id: "sub_router", status: "paused", current_period_end: now + 25 * DAY } }
  });
  await deliverStripe(paused, cancelled("evt_v3", now + 25 * DAY));
  const afterPaused = await claimFor(paused, "stripe", "cs_paused_cancel");
  assert.equal(afterPaused.status, 403, "nothing was paid after the trial");
  assert.equal(afterPaused.body.token, undefined);
});

test("a paid card checkout keeps its access when the subscription's creation, from the same second, arrives last", async () => {
  const env = createTestEnv();
  const at = Math.floor(Date.now() / 1000) - 30;
  // A card checkout: Stripe creates the subscription incomplete, takes the
  // payment and activates it within one second, and delivers in any order.
  await deliverStripe(env, {
    id: "evt_c1",
    type: "customer.subscription.updated",
    created: at,
    data: { object: { id: "sub_router", status: "active", current_period_end: at + 30 * DAY } }
  });
  await deliverStripe(env, {
    id: "evt_c2",
    type: "invoice.paid",
    created: at,
    data: { object: { id: "in_c", subscription: "sub_router", lines: { data: [{ period: { end: at + 30 * DAY } }] } } }
  });
  await deliverStripe(env, checkoutEvent("cs_card", "evt_c3", { plan: "pro_monthly", created: at }));
  await deliverStripe(env, {
    id: "evt_c4",
    type: "customer.subscription.created",
    created: at,
    data: { object: { id: "sub_router", status: "incomplete", current_period_end: at + 30 * DAY } }
  });
  const claim = await claimFor(env, "stripe", "cs_card");
  assert.equal(claim.status, 200, "a paid customer is not left waiting");
  assert.equal(claim.body.entitlement.status, "active");
  assert.equal((await verifyLicenseToken(claim.body.token, env)).valid, true);
});

test("a delayed payment that failed is refused, not awaited, after the subscription goes unpaid and active", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, checkoutEvent("cs_fail_then", "evt_h1", { paymentStatus: "unpaid", created: now - 10 }));
  await deliverStripe(env, checkoutEvent("cs_fail_then", "evt_h2", {
    type: "checkout.session.async_payment_failed",
    paymentStatus: "unpaid",
    created: now - 8
  }));
  assert.equal((await claimFor(env, "stripe", "cs_fail_then")).status, 402);
  for (const [id, status, created] of [["evt_h3", "unpaid", now - 6], ["evt_h4", "active", now - 4]]) {
    await deliverStripe(env, {
      id,
      type: "customer.subscription.updated",
      created,
      data: { object: { id: "sub_router", status, current_period_end: now + 20 * DAY } }
    });
  }
  const claim = await claimFor(env, "stripe", "cs_fail_then");
  // Not 202: nothing is on its way, so the browser must not keep polling. Not
  // 403 either: the subscription's invoice can still be paid.
  assert.equal(claim.status, 402, "the browser must not keep polling for a payment that failed");
  assert.equal(claim.body.reason, "suspended");
  assert.equal(claim.body.token, undefined);
});

test("a Stripe setup session posted to the claim gives no Pro", async () => {
  const env = createTestEnv();
  const now = Math.floor(Date.now() / 1000);
  await deliverStripe(env, checkoutEvent("cs_setup", "evt_setup", {
    mode: "setup",
    subscription: null,
    paymentStatus: "no_payment_required",
    created: now - 60
  }));
  const claim = await claimFor(env, "stripe", "cs_setup");
  assert.equal(claim.status, 403);
  assert.equal(claim.body.reason, "inactive");
  assert.equal(claim.body.token, undefined);
});

test("a Mercado Pago refund ends access whether it arrives before or after the cancellation", async () => {
  for (const order of ["refund first", "cancellation first"]) {
    const env = createTestEnv();
    const preapproval = {
      id: "PRE-ORDER",
      status: "authorized",
      reason: "Vocal Studio Pro anual",
      next_payment_date: isoIn(360 * DAY),
      date_last_updated: isoIn(-5 * DAY),
      payer_id: 5
    };
    await deliverMercadoPago(env, "subscription_preapproval", preapproval);
    await deliverMercadoPago(env, "subscription_authorized_payment", {
      id: "AP-ORDER",
      preapproval_id: "PRE-ORDER",
      status: "processed",
      date_created: isoIn(-5 * DAY),
      date_last_updated: isoIn(-5 * DAY),
      payment: { id: 41, status: "approved", date_approved: isoIn(-5 * DAY) }
    });
    assert.equal((await claimFor(env, "mercadopago", "PRE-ORDER")).status, 200, `${order}: paid first`);

    // The operator refunds the year's charge, then cancels the subscription;
    // the notifications land in either order.
    const refund = ["payment", {
      id: 41,
      status: "refunded",
      metadata: { preapproval_id: "PRE-ORDER" },
      date_approved: isoIn(-5 * DAY),
      date_created: isoIn(-5 * DAY),
      date_last_updated: isoIn(-120)
    }];
    const cancellation = ["subscription_preapproval", { ...preapproval, status: "cancelled", date_last_updated: isoIn(-60) }];
    for (const [kind, resource] of order === "refund first" ? [refund, cancellation] : [cancellation, refund]) {
      await deliverMercadoPago(env, kind, resource);
    }
    const claim = await claimFor(env, "mercadopago", "PRE-ORDER");
    assert.equal(claim.status, 403, `${order}: the year's money went back`);
    assert.equal(claim.body.token, undefined, order);
  }
});

test("refunding an earlier Mercado Pago charge leaves the month a later charge paid for", async () => {
  const env = createTestEnv();
  await deliverMercadoPago(env, "subscription_preapproval", {
    id: "PRE-OLD",
    status: "authorized",
    reason: "Vocal Studio Pro mensual",
    next_payment_date: isoIn(20 * DAY),
    date_last_updated: isoIn(-10 * DAY),
    payer_id: 5
  });
  await deliverMercadoPago(env, "subscription_authorized_payment", {
    id: "AP-OLD",
    preapproval_id: "PRE-OLD",
    status: "processed",
    date_created: isoIn(-40 * DAY),
    date_last_updated: isoIn(-40 * DAY),
    payment: { id: 51, status: "approved", date_approved: isoIn(-40 * DAY) }
  });
  await deliverMercadoPago(env, "subscription_authorized_payment", {
    id: "AP-NEW",
    preapproval_id: "PRE-OLD",
    status: "processed",
    date_created: isoIn(-10 * DAY),
    date_last_updated: isoIn(-10 * DAY),
    payment: { id: 52, status: "approved", date_approved: isoIn(-10 * DAY) }
  });
  assert.equal((await claimFor(env, "mercadopago", "PRE-OLD")).status, 200);

  // Last month's charge is refunded as a goodwill gesture.
  await deliverMercadoPago(env, "payment", {
    id: 51,
    status: "refunded",
    metadata: { preapproval_id: "PRE-OLD" },
    date_approved: isoIn(-40 * DAY),
    date_created: isoIn(-40 * DAY),
    date_last_updated: isoIn(-60)
  });
  const claim = await claimFor(env, "mercadopago", "PRE-OLD");
  assert.equal(claim.status, 200, "this month was paid by a later charge");
  assert.equal((await verifyLicenseToken(claim.body.token, env)).valid, true);

  // The refund of this month's charge does end it, and a later notification
  // of the still-authorized subscription does not re-open it.
  await deliverMercadoPago(env, "payment", {
    id: 52,
    status: "refunded",
    metadata: { preapproval_id: "PRE-OLD" },
    date_approved: isoIn(-10 * DAY),
    date_created: isoIn(-10 * DAY),
    date_last_updated: isoIn(-30)
  });
  assert.equal((await claimFor(env, "mercadopago", "PRE-OLD")).status, 402);
  await deliverMercadoPago(env, "subscription_preapproval", {
    id: "PRE-OLD",
    status: "authorized",
    reason: "Vocal Studio Pro mensual",
    next_payment_date: isoIn(20 * DAY),
    date_last_updated: isoIn(-10),
    payer_id: 5
  });
  const reopened = await claimFor(env, "mercadopago", "PRE-OLD");
  assert.equal(reopened.status, 402, "the refunded month stays closed");
  assert.equal(reopened.body.reason, "suspended", "until the still-authorized subscription charges again");
  assert.equal(reopened.body.token, undefined);
});

test("a Mercado Pago subscription stopped before its first charge is processed keeps the month it paid for", async () => {
  const MONTH = 2678400;
  /**
   * Subscribe, pay, and pause or cancel two minutes later. The worker reads
   * Mercado Pago when it processes each notification, so the subscription's
   * own notification already says it stopped, and it is processed before the
   * charge's.
   * @param {Object} env Env bindings.
   * @param {string} id Preapproval id.
   * @param {string} status "cancelled" | "paused".
   * @param {string} topic Which notification brings the charge.
   * @param {number} approvedAt When the charge went through, unix seconds.
   * @returns {Promise<void>} Resolves when both are delivered.
   */
  async function payThenStop(env, id, status, topic, approvedAt) {
    const at = (offset) => new Date((approvedAt + offset) * 1000).toISOString();
    await deliverMercadoPago(env, "subscription_preapproval", {
      id,
      status,
      reason: "Vocal Studio Pro mensual",
      next_payment_date: at(30 * DAY),
      date_last_updated: at(120),
      payer_id: 5
    });
    await deliverMercadoPago(env, topic, topic === "payment"
      ? {
        id: `PAY-${id}`,
        status: "approved",
        metadata: { preapproval_id: id },
        date_created: at(-5),
        date_approved: at(0),
        date_last_updated: at(6),
        payer: { id: 5 }
      }
      : {
        id: `AP-${id}`,
        preapproval_id: id,
        status: "processed",
        date_created: at(-5),
        date_last_updated: at(5),
        payment: { id: 61, status: "approved", date_approved: at(0) }
      });
  }

  const now = Math.floor(Date.now() / 1000);
  for (const status of ["cancelled", "paused"]) {
    for (const topic of ["subscription_authorized_payment", "payment"]) {
      const label = `${status}, charge on ${topic}`;
      const env = createTestEnv();
      const id = `PRE-QUICK-${status}-${topic}`;
      await payThenStop(env, id, status, topic, now - 5 * DAY);
      const claim = await claimFor(env, "mercadopago", id);
      assert.equal(claim.status, 200, `${label}: the money arrived`);
      assert.equal(claim.body.entitlement.status, "canceled", label);
      assert.equal(claim.body.entitlement.periodEnd, now - 5 * DAY + MONTH, `${label}: one month from the charge`);
      const verified = await verifyLicenseToken(claim.body.token, env);
      assert.equal(verified.valid, true, label);
      assert.ok(verified.payload.exp <= now - 5 * DAY + MONTH, `${label}: the token ends with the month`);

      // The same, a month on: the month it paid for is over.
      const later = createTestEnv();
      await payThenStop(later, id, status, topic, now - 40 * DAY);
      const over = await claimFor(later, "mercadopago", id);
      assert.equal(over.status, 403, `${label}: nothing past the month it paid for`);
      assert.equal(over.body.entitlement.periodEnd, now - 40 * DAY + MONTH, label);
      assert.equal(over.body.token, undefined, label);
    }
  }
});

test("a yearly Mercado Pago subscriber who stops at once keeps the year when the charge is processed first", async () => {
  /**
   * Subscribe to the yearly plan, pay, and pause or cancel two minutes later.
   * Every notification about the charge is processed before the
   * subscription's own, which already says it stopped: the license is first
   * heard of through a charge, and a charge does not say its plan.
   * @param {Object} env Env bindings.
   * @param {string} id Preapproval id.
   * @param {string} status "cancelled" | "paused".
   * @param {string} topic Which notification brings the charge.
   * @param {number} approvedAt When the charge went through, unix seconds.
   * @param {number} yearEnd The same date a year on, unix seconds.
   * @returns {Promise<void>} Resolves when both are delivered.
   */
  async function payThenStop(env, id, status, topic, approvedAt, yearEnd) {
    const at = (offset) => new Date((approvedAt + offset) * 1000).toISOString();
    await deliverMercadoPago(env, topic, topic === "payment"
      ? {
        id: `PAY-${id}`,
        status: "approved",
        metadata: { preapproval_id: id },
        date_created: at(-5),
        date_approved: at(0),
        date_last_updated: at(6),
        payer: { id: 5 }
      }
      : {
        id: `AP-${id}`,
        preapproval_id: id,
        status: "processed",
        date_created: at(-5),
        date_last_updated: at(5),
        payment: { id: 62, status: "approved", date_approved: at(0) }
      });
    await deliverMercadoPago(env, "subscription_preapproval", {
      id,
      status,
      reason: "Vocal Studio Pro anual",
      auto_recurring: { frequency: 12, frequency_type: "months" },
      next_payment_date: at(yearEnd - approvedAt),
      date_last_updated: at(120),
      payer_id: 5
    });
  }

  const now = Math.floor(Date.now() / 1000);
  // Day 60 of the year it paid for.
  const approvedAt = now - 60 * DAY;
  // The same date next year, counted on the calendar: 366 days when the year
  // spans 29 February, whatever day the suite runs.
  const nextYear = new Date(approvedAt * 1000);
  nextYear.setUTCMonth(nextYear.getUTCMonth() + 12);
  const yearEnd = Math.floor(nextYear.getTime() / 1000);
  for (const status of ["cancelled", "paused"]) {
    for (const topic of ["subscription_authorized_payment", "payment"]) {
      const label = `${topic}, then ${status}`;
      const env = createTestEnv();
      const id = `PRE-YEAR-${status}-${topic}`;
      await payThenStop(env, id, status, topic, approvedAt, yearEnd);
      const claim = await claimFor(env, "mercadopago", id);
      assert.equal(claim.status, 200, `${label}: the year was paid for`);
      assert.equal(claim.body.entitlement.plan, "pro_yearly", label);
      assert.equal(claim.body.entitlement.status, "canceled", label);
      assert.equal(claim.body.entitlement.periodEnd, yearEnd, `${label}: one year from the charge`);
      const verified = await verifyLicenseToken(claim.body.token, env);
      assert.equal(verified.valid, true, label);
      assert.equal(verified.payload.periodEnd, yearEnd, label);
      assert.ok(verified.payload.exp <= yearEnd, `${label}: the token ends with the year`);
    }
  }
});

/**
 * A yearly subscription's notifications on the day its card was authorized
 * and its first charge was turned down, 35 seconds later, and on the day it
 * stopped. Each entry is the notification kind and what the API answers.
 * @param {string} id Preapproval id.
 * @param {number} start When the subscription was created, unix seconds.
 * @returns {Object<string, [string, Object]>} Notifications by name.
 */
function declinedFirstChargeSteps(id, start) {
  const at = (offset) => new Date((start + offset) * 1000).toISOString();
  const nextYear = new Date((start + 55) * 1000);
  nextYear.setUTCMonth(nextYear.getUTCMonth() + 12);
  const preapproval = (status, updated, nextPayment) => ["subscription_preapproval", {
    id,
    status,
    reason: "Vocal Studio Pro anual",
    auto_recurring: { frequency: 12, frequency_type: "months" },
    next_payment_date: nextPayment,
    date_created: at(0),
    date_last_updated: at(updated),
    payer_id: 5
  }];
  return {
    pending: preapproval("pending", 0, null),
    authorized: preapproval("authorized", 20, nextYear.toISOString()),
    declined: ["subscription_authorized_payment", {
      id: `AP-${id}`,
      preapproval_id: id,
      status: "recycling",
      date_created: at(50),
      debit_date: at(50),
      date_last_updated: at(60),
      payment: { id: 93, status: "rejected" }
    }],
    declinedPayment: ["payment", {
      id: `PAY-${id}`,
      status: "rejected",
      metadata: { preapproval_id: id },
      date_created: at(50),
      date_last_updated: at(60),
      payer: { id: 5 }
    }],
    // Five days on. Mercado Pago may clear the next charge date or leave it.
    cancelled: preapproval("cancelled", 5 * DAY, null),
    cancelledKeepsDate: preapproval("cancelled", 5 * DAY, nextYear.toISOString()),
    paused: preapproval("paused", 5 * DAY, null)
  };
}

test("a Mercado Pago subscription whose first charge was turned down keeps nothing once it stops, in any order", async () => {
  const start = Math.floor(Date.now() / 1000) - 60 * DAY;
  const orders = [
    ["pending", "declined", "authorized", "cancelled"],
    ["declined", "authorized", "cancelled"],
    ["pending", "authorized", "declined", "cancelled"],
    ["pending", "declined", "authorized", "cancelledKeepsDate"],
    ["pending", "declined", "authorized", "paused"],
    ["pending", "declinedPayment", "authorized", "cancelled"],
    ["pending", "authorized", "cancelled", "declined"]
  ];
  for (const [index, order] of orders.entries()) {
    const label = order.join(" > ");
    const env = createTestEnv();
    const id = `PRE-DECLINED-${index}`;
    const steps = declinedFirstChargeSteps(id, start);
    for (const name of order) {
      const response = await deliverMercadoPago(env, ...steps[name]);
      assert.equal(response.status, 200, `${label}: ${name}`);
    }
    const claim = await claimFor(env, "mercadopago", id);
    assert.equal(claim.status, 403, `${label}: nothing was ever paid for`);
    assert.equal(claim.body.token, undefined, label);
  }

  // Before it stops, an authorized subscription whose only charge was turned
  // down signs nothing. It used to run to its next charge date, a year away,
  // on a card that never paid (VG-84). It is not "waiting" either (202, "about
  // an hour"): its card was turned down, and Mercado Pago retries it, so it
  // answers 402 "declined" and the browser keeps asking (VG-84 review).
  const env = createTestEnv();
  const steps = declinedFirstChargeSteps("PRE-DECLINED-RUNNING", start);
  for (const name of ["pending", "declined", "authorized"]) {
    await deliverMercadoPago(env, ...steps[name]);
  }
  const running = await claimFor(env, "mercadopago", "PRE-DECLINED-RUNNING");
  assert.equal(running.status, 402);
  assert.equal(running.body.reason, "declined");
  assert.equal(running.body.entitlement.status, "active");
  assert.equal(running.body.token, undefined);
  assert.ok(running.body.entitlement.periodEnd < Date.parse(steps.authorized[1].next_payment_date) / 1000,
    "the next charge date is not a period anybody paid for");
});

test("a Mercado Pago subscription whose first charge goes through on a retry keeps the year, even once it stops", async () => {
  const start = Math.floor(Date.now() / 1000) - 60 * DAY;
  const at = (offset) => new Date((start + offset) * 1000).toISOString();
  // The retry went through three days in, before the subscriber stopped.
  const retriedAt = start + 3 * DAY;
  const nextYear = new Date(retriedAt * 1000);
  nextYear.setUTCMonth(nextYear.getUTCMonth() + 12);
  const yearEnd = Math.floor(nextYear.getTime() / 1000);
  for (const topic of ["subscription_authorized_payment", "payment"]) {
    for (const retryLast of [true, false]) {
      const label = `retry on ${topic}${retryLast ? ", processed last" : ", processed before the stop"}`;
      const env = createTestEnv();
      const id = `PRE-RETRIED-${topic}-${retryLast}`;
      const steps = declinedFirstChargeSteps(id, start);
      const retry = topic === "payment"
        ? ["payment", {
          id: `PAY-RETRY-${id}`,
          status: "approved",
          metadata: { preapproval_id: id },
          date_created: at(3 * DAY - 5),
          date_approved: at(3 * DAY),
          date_last_updated: at(3 * DAY + 6),
          payer: { id: 5 }
        }]
        : ["subscription_authorized_payment", {
          ...steps.declined[1],
          status: "processed",
          date_last_updated: at(3 * DAY + 5),
          payment: { id: 94, status: "approved", date_approved: at(3 * DAY) }
        }];
      const order = retryLast
        ? [steps.pending, steps.declined, steps.authorized, steps.cancelled, retry]
        : [steps.pending, steps.declined, steps.authorized, retry, steps.cancelled];
      for (const step of order) {
        await deliverMercadoPago(env, ...step);
      }
      const claim = await claimFor(env, "mercadopago", id);
      assert.equal(claim.status, 200, `${label}: the year was paid for`);
      assert.equal(claim.body.entitlement.status, "canceled", label);
      assert.equal(claim.body.entitlement.periodEnd, yearEnd, `${label}: one year from the retry`);
      const verified = await verifyLicenseToken(claim.body.token, env);
      assert.equal(verified.valid, true, label);
      assert.ok(verified.payload.exp <= yearEnd, label);
    }
  }
});

test("a Mercado Pago charge turned down after one that went through leaves the year it paid for", async () => {
  // Paid sixty days ago; a charge out of schedule was turned down thirty days
  // ago, and the subscriber cancelled ten days later.
  const now = Math.floor(Date.now() / 1000);
  const paidAt = now - 60 * DAY;
  const at = (offset) => new Date((paidAt + offset) * 1000).toISOString();
  const nextYear = new Date(paidAt * 1000);
  nextYear.setUTCMonth(nextYear.getUTCMonth() + 12);
  const yearEnd = Math.floor(nextYear.getTime() / 1000);
  const preapproval = (status, updated, nextPayment) => ({
    id: "PRE-PAID-THEN-DECLINED",
    status,
    reason: "Vocal Studio Pro anual",
    next_payment_date: nextPayment,
    date_last_updated: at(updated),
    payer_id: 5
  });
  const env = createTestEnv();
  await deliverMercadoPago(env, "subscription_preapproval", preapproval("authorized", -30, nextYear.toISOString()));
  await deliverMercadoPago(env, "subscription_authorized_payment", {
    id: "AP-PAID",
    preapproval_id: "PRE-PAID-THEN-DECLINED",
    status: "processed",
    date_created: at(-5),
    debit_date: at(-5),
    date_last_updated: at(5),
    payment: { id: 95, status: "approved", date_approved: at(0) }
  });
  await deliverMercadoPago(env, "subscription_authorized_payment", {
    id: "AP-DECLINED",
    preapproval_id: "PRE-PAID-THEN-DECLINED",
    status: "recycling",
    date_created: at(30 * DAY),
    debit_date: at(30 * DAY),
    date_last_updated: at(30 * DAY + 10),
    payment: { id: 96, status: "rejected" }
  });
  await deliverMercadoPago(env, "subscription_preapproval", preapproval("cancelled", 40 * DAY, null));
  const claim = await claimFor(env, "mercadopago", "PRE-PAID-THEN-DECLINED");
  assert.equal(claim.status, 200, "the year was paid for");
  assert.equal(claim.body.entitlement.status, "canceled");
  assert.equal(claim.body.entitlement.periodEnd, yearEnd, "one year from the charge that went through");
});

test("a yearly Mercado Pago subscriber keeps the year when the first charge is processed before the subscription", async () => {
  // Bought 40 days ago. The subscription's own notification was last changed
  // when it was authorized, a few seconds before its first charge went
  // through, so processed after the charge it is the older of the two.
  const authorizedAt = Math.floor(Date.now() / 1000) - 40 * DAY;
  const at = (offset) => new Date((authorizedAt + offset) * 1000).toISOString();
  const approvedAt = authorizedAt + 3;
  const nextYear = new Date(approvedAt * 1000);
  nextYear.setUTCMonth(nextYear.getUTCMonth() + 12);
  const yearEnd = Math.floor(nextYear.getTime() / 1000);
  const preapproval = (id) => ["subscription_preapproval", {
    id,
    status: "authorized",
    reason: "Vocal Studio Pro",
    auto_recurring: { frequency: 12, frequency_type: "months" },
    next_payment_date: at(365 * DAY),
    date_created: at(-30),
    last_modified: at(0),
    payer_id: 5
  }];
  const charge = (id, topic) => topic === "payment"
    ? ["payment", {
      id: `PAY-${id}`,
      status: "approved",
      metadata: { preapproval_id: id },
      date_created: at(2),
      date_approved: at(3),
      date_last_updated: at(4),
      payer: { id: 5 }
    }]
    : ["subscription_authorized_payment", {
      id: `AP-${id}`,
      preapproval_id: id,
      status: "processed",
      date_created: at(2),
      debit_date: at(2),
      date_last_updated: at(5),
      payment: { id: 95, status: "approved", date_approved: at(3) }
    }];
  for (const topic of ["payment", "subscription_authorized_payment"]) {
    for (const chargeFirst of [true, false]) {
      const label = `${topic}${chargeFirst ? " first" : " last"}`;
      const env = createTestEnv();
      const id = `PRE-YEARLY-${topic}-${chargeFirst}`;
      const steps = chargeFirst ? [charge(id, topic), preapproval(id)] : [preapproval(id), charge(id, topic)];
      for (const step of steps) {
        assert.equal((await deliverMercadoPago(env, ...step)).status, 200, label);
      }
      const claim = await claimFor(env, "mercadopago", id);
      assert.equal(claim.status, 200, `${label}: day 40 of a year paid for`);
      assert.equal(claim.body.entitlement.plan, "pro_yearly", label);
      assert.equal(claim.body.entitlement.status, "active", label);
      assert.equal(claim.body.entitlement.periodEnd, yearEnd, `${label}: a year from the charge, not a month`);
    }
  }
});

test("a Stripe subscriber who pays and cancels at once keeps the month, in whatever order the events arrive", async () => {
  const T = Math.floor(Date.now() / 1000) - 3600;
  const periodEnd = T + 30 * DAY;
  const subscription = (status, extra) => ({
    id: "sub_quick",
    customer: "cus_quick",
    status,
    metadata: { plan: "pro_monthly" },
    items: { data: [{ price: { id: "price_m", recurring: { interval: "month", interval_count: 1 } }, current_period_end: periodEnd }] },
    ...extra
  });
  // A card checkout, and the customer cancels a minute later.
  const events = [
    ["customer.subscription.created", subscription("incomplete"), T],
    ["customer.subscription.deleted", subscription("canceled", {
      ended_at: T + 60,
      cancellation_details: { reason: "cancellation_requested" }
    }), T + 60],
    ["invoice.paid", { id: "in_quick", customer: "cus_quick", subscription: "sub_quick", lines: { data: [{ period: { end: periodEnd } }] } }, T],
    ["customer.subscription.updated", subscription("active"), T],
    ["checkout.session.completed", {
      id: "cs_quick", mode: "subscription", customer: "cus_quick", subscription: "sub_quick", payment_status: "paid", metadata: { plan: "pro_monthly" }
    }, T + 1]
  ];
  const orders = (items) => (items.length <= 1
    ? [items]
    : items.flatMap((item, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest])));
  const outcomes = {};
  for (const order of orders(events)) {
    const env = createTestEnv();
    for (const [index, [type, object, created]] of order.entries()) {
      await deliverStripe(env, { id: `evt_quick_${index}_${type}`, type, created, data: { object } });
    }
    const claim = await claimFor(env, "stripe", "cs_quick");
    const outcome = `${claim.status} ${claim.body.entitlement && claim.body.entitlement.status} ${claim.body.entitlement && claim.body.entitlement.periodEnd === periodEnd ? "month" : claim.body.entitlement && claim.body.entitlement.periodEnd}`;
    outcomes[outcome] = (outcomes[outcome] || 0) + 1;
  }
  assert.deepEqual(outcomes, { "200 canceled month": 120 }, "every order keeps the month it paid for");
});

test("a first month's checkout delivered after a dunning cancellation does not pay for the month the cancellation ended", async () => {
  const T = Math.floor(Date.now() / 1000) - 20 * DAY;
  const p1 = T + 30 * DAY;
  const p2 = T + 60 * DAY;
  const endedAt = p1 + 2 * DAY;
  const subscription = (status, periodEnd, extra) => ({
    id: "sub_late_cs",
    customer: "cus_late_cs",
    status,
    metadata: { plan: "pro_monthly" },
    items: { data: [{ price: { id: "price_m", recurring: { interval: "month", interval_count: 1 } }, current_period_end: periodEnd }] },
    ...extra
  });
  const invoice = (id, periodEnd) => ({ id, customer: "cus_late_cs", subscription: "sub_late_cs", lines: { data: [{ period: { end: periodEnd } }] } });
  // The first month is paid; the renewal fails, and the customer cancels two
  // days into dunning, with nothing paid for the second month.
  const events = {
    created: ["customer.subscription.created", subscription("incomplete", p1), T],
    paid1: ["invoice.paid", invoice("in_late_1", p1), T],
    active: ["customer.subscription.updated", subscription("active", p1), T],
    checkout: ["checkout.session.completed", {
      id: "cs_late_cs", mode: "subscription", customer: "cus_late_cs", subscription: "sub_late_cs", payment_status: "paid", metadata: { plan: "pro_monthly" }
    }, T + 1],
    failed2: ["invoice.payment_failed", invoice("in_late_2", p2), p1],
    pastDue: ["customer.subscription.updated", subscription("past_due", p2), p1],
    deleted: ["customer.subscription.deleted", subscription("canceled", p2, {
      ended_at: endedAt,
      cancellation_details: { reason: "cancellation_requested" }
    }), endedAt]
  };
  const orders = {
    "in the order they happened": ["created", "paid1", "active", "checkout", "failed2", "pastDue", "deleted"],
    "the checkout last": ["created", "paid1", "active", "failed2", "pastDue", "deleted", "checkout"],
    "the first invoice last": ["created", "active", "checkout", "failed2", "pastDue", "deleted", "paid1"]
  };
  for (const [name, keys] of Object.entries(orders)) {
    const env = createTestEnv();
    for (const [index, key] of keys.entries()) {
      const [type, object, created] = events[key];
      const response = await deliverStripe(env, { id: `evt_late_cs_${index}_${key}`, type, created, data: { object } });
      assert.equal(response.status, 200, `${name}: ${type}`);
    }
    const claim = await claimFor(env, "stripe", "cs_late_cs");
    assert.equal(claim.status, 200, name);
    assert.equal(claim.body.entitlement.status, "canceled", name);
    assert.equal(claim.body.entitlement.periodEnd, endedAt, `${name}: the second month was never paid for`);
  }
});

test("a yearly Stripe subscription bought through a link that names no plan stays yearly, in any order", async () => {
  // No price ids configured and no metadata.plan: only the subscription's
  // price interval says the plan. The checkout lands a second after the rest.
  const T = Math.floor(Date.now() / 1000) - 60;
  const yearEnd = T + 365 * DAY;
  const subscription = (status) => ({
    id: "sub_yearly_link",
    customer: "cus_yl",
    status,
    metadata: {},
    items: { data: [{ price: { id: "price_y", recurring: { interval: "year", interval_count: 1 } }, current_period_end: yearEnd }] }
  });
  const events = [
    ["customer.subscription.created", subscription("incomplete"), T],
    ["invoice.paid", { id: "in_yl", customer: "cus_yl", subscription: "sub_yearly_link", lines: { data: [{ price: { id: "price_y" }, period: { end: yearEnd } }] } }, T],
    ["customer.subscription.updated", subscription("active"), T],
    ["checkout.session.completed", {
      id: "cs_yearly_link", mode: "subscription", customer: "cus_yl", subscription: "sub_yearly_link", payment_status: "paid", metadata: {}
    }, T + 1]
  ];
  const orders = (items) => (items.length <= 1
    ? [items]
    : items.flatMap((item, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest])));
  const plans = {};
  for (const order of orders(events)) {
    const env = createTestEnv({ STRIPE_PRICE_PRO_MONTHLY: "", STRIPE_PRICE_PRO_YEARLY: "" });
    for (const [index, [type, object, created]] of order.entries()) {
      await deliverStripe(env, { id: `evt_yl_${index}_${type}`, type, created, data: { object } });
    }
    const claim = await claimFor(env, "stripe", "cs_yearly_link");
    assert.equal(claim.status, 200);
    const verified = await verifyLicenseToken(claim.body.token, env);
    plans[verified.payload.plan] = (plans[verified.payload.plan] || 0) + 1;
  }
  assert.deepEqual(plans, { pro_yearly: 24 }, "the token says the plan that was bought");
});
