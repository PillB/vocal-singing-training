/**
 * Vocal Studio entitlements worker.
 *
 * Receives Stripe and Mercado Pago webhooks, stores entitlements in KV and
 * issues short-lived ECDSA-signed license tokens the browser can verify against
 * the published JWKS.
 *
 * Accounts, saved progress and granted months live alongside it in D1 (see
 * api.js). Both halves issue the same signed token, so the browser has one
 * thing to verify whether the access was bought or given.
 *
 * Anonymous usage events and A/B results share the same D1 (see events.js):
 * POST /v1/events and /v1/events/forget from the site,
 * GET /v1/admin/experiments[/results] and GET /v1/admin/funnel for an admin.
 *
 * Bug reports and ideas are in the same D1 again (see reports.js):
 * POST /v1/reports from the site and GET /v1/reports/mine for the person who
 * sent them, GET /v1/admin/reports and POST /v1/admin/reports/update for us.
 *
 * The Libro de Reclamaciones too (see complaints-api.js): POST /v1/complaints
 * from the site, with no sign-in, and GET /v1/admin/complaints plus POST
 * /v1/admin/complaints/answer and /copy for us.
 *
 * GET /v1/geo answers where the edge thinks a request came from, so the page can
 * tell whether it is in a country that requires asking before anything is kept.
 * It reads nothing and stores nothing, and only browsers that already look
 * European ask for it.
 *
 * Bindings (see wrangler.toml and README.md):
 *   KV   ENTITLEMENTS
 *   D1   DB                (optional: without it the account routes answer 503
 *                           and the paid-only flow keeps working untouched)
 *   vars SITE_ORIGIN, LICENSE_KEY_ID, LICENSE_TTL_SECONDS,
 *        STRIPE_PRICE_PRO_MONTHLY, STRIPE_PRICE_PRO_YEARLY,
 *        MP_PLAN_PRO_MONTHLY, MP_PLAN_PRO_YEARLY,
 *        ADMIN_EMAILS, TRIAL_DAYS, GOOGLE_CLIENT_ID,
 *        EMAIL_PROVIDER, EMAIL_FROM, EMAIL_FROM_NAME, EVENTS_ENABLED,
 *        REPORTS_ENABLED
 *   secrets STRIPE_WEBHOOK_SECRET, MP_WEBHOOK_SECRET, MP_ACCESS_TOKEN,
 *        LICENSE_PRIVATE_KEY_PKCS8_B64, EVENTS_IP_KEY (optional),
 *        RESEND_API_KEY | BREVO_API_KEY | MAILERSEND_API_KEY
 *
 * Nothing in this file logs a secret, a token or a raw webhook body.
 *
 * Every named export of this module must be a function: the Workers runtime
 * takes the entry module's named exports for handlers and refuses to start
 * on anything else. Constants live in limits.js.
 */

"use strict";

import { readJsonBody, requireSession, routeAccountApi, authMethods, requireAdmin, lookUpClaimId } from "./api.js";
import { asksFirst, callerCountry, routeEventsApi } from "./events.js";
import {
  ensureSchema,
  HEALTH_FLAG_WINDOW_SECONDS,
  healthFlagKey,
  noteHealthFlag,
  readHealthFlag,
  sweepExpired,
  WEBHOOK_FAILED_FLAG
} from "./db.js";
import { cachedProbe } from "./probe-cache.js";
import {
  buildJwks,
  createLicenseToken,
  isAwaitingPayment,
  isDeclined,
  isLicenseIdShape,
  isSuspended,
  isTokenIssuable,
  licenseIdSecret
} from "./license.js";
import { reportsEnabled, routeReportsApi } from "./reports.js";
import { complaintsEnabled, routeComplaintsApi } from "./complaints-api.js";
import { emailConfigured } from "./email.js";
import { reconcileHealth, RECONCILE_CRON, runReconciliation } from "./reconcile.js";
import { routeMoneyApi } from "./revenue-report.js";
import { mapStripeEvent, verifyStripeSignature } from "./stripe.js";
import { CREEM_SIGNATURE_HEADER, creemCheckoutBinding, mapCreemEvent, verifyCreemSignature } from "./creem.js";
import { PAYER_EVIDENCE_FLAG, recordPayerEvidence } from "./payers.js";
import { bindCheckoutRef, creemCheckoutConfigured, creemCheckoutPayer, creemEurCheckoutConfigured, creemKeyMode, creemPortalConfigured, routeCheckoutApi } from "./checkout.js";
import { CLAIMABLE_PROVIDERS, MAX_BODY_BYTES, MAX_SESSION_ID_LENGTH } from "./limits.js";
import { confirmAndMapNotification, resolveNotificationTarget, verifyMercadoPagoSignature } from "./mercadopago.js";
import {
  clearEventSeen,
  getEntitlement,
  getLicenseIdForClaim,
  markEventSeen,
  noteRefusal,
  toPublicEntitlement,
  upsertEntitlement
} from "./store.js";
import { ledgerReader, runLedgerTransaction } from "./ledger.js";

/**
 * Mercado Pago API failures retried for as long as Mercado Pago keeps trying:
 * the API's own trouble (429, 5xx), a body that is not JSON, no answer at all.
 */
const RETRY_ALWAYS = new Set(["api_error", "api_bad_json", "api_unreachable"]);

/** How long a resource the API refuses (404, 403, …) is retried: one day. */
const RETRY_REFUSED_SECONDS = 86400;

/**
 * CORS headers for a request, restricted to the configured site origin.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @returns {Object} Header map (possibly empty).
 */
export function corsHeaders(request, env) {
  const allowed = env && typeof env.SITE_ORIGIN === "string" ? env.SITE_ORIGIN.trim() : "";
  const origin = request.headers.get("Origin");
  const headers = { vary: "Origin" };
  if (!allowed || !origin || origin !== allowed) {
    return headers;
  }
  return {
    ...headers,
    "access-control-allow-origin": allowed,
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-max-age": "86400"
  };
}

/**
 * Build a JSON response with CORS, no-store caching and nosniff.
 * @param {unknown} body Serializable body.
 * @param {number} status HTTP status.
 * @param {Object} [headers] Extra headers.
 * @returns {Response} JSON response.
 */
export function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      // A JSON body is never a page or a script, whatever a browser would
      // guess from its bytes (red team AUTHN-7).
      "x-content-type-options": "nosniff",
      ...(headers || {})
    }
  });
}

/**
 * Read the request body as raw text, enforcing the size cap.
 * Stripe signatures are computed over these exact bytes, so the body is never
 * re-serialized.
 * @param {Request} request Incoming request.
 * @returns {Promise<{ok: boolean, text?: string, reason?: string}>} Body or refusal.
 */
export async function readRawBody(request) {
  const declared = Number.parseInt(request.headers.get("content-length") || "", 10);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return { ok: false, reason: "body_too_large" };
  }
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > MAX_BODY_BYTES) {
    return { ok: false, reason: "body_too_large" };
  }
  return { ok: true, text: new TextDecoder().decode(buffer) };
}

/**
 * Parse JSON text, returning null instead of throwing.
 * @param {string} text JSON text.
 * @returns {Object|null} Parsed object or null.
 */
function parseJsonObject(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Issue a fresh token for an entitlement, or explain why we will not:
 * 202 while an async payment is still settling, 402 while it is refused but a
 * later payment on its subscription can bring it back, 403 once nothing can.
 * The 402 says "declined" when a Mercado Pago charge was turned down and none
 * has gone through since, so the page can tell the buyer to check the card
 * rather than to wait, and "suspended" otherwise.
 *
 * The 402 is for the site's client as it is deployed: js/license.js forgets
 * the license on a 403 and keeps it on any other refusal, and js/billing.js
 * stops retrying a checkout's claim on reason "inactive" and keeps retrying on
 * any other. A browser that forgot its license never gets Pro back from it.
 * @param {Object} record Stored entitlement record.
 * @param {Object} env Worker env bindings.
 * @param {Object} cors CORS headers.
 * @returns {Promise<Response>} Response.
 */
async function respondWithToken(record, env, cors) {
  const now = Math.floor(Date.now() / 1000);
  if (isAwaitingPayment(record)) {
    // A delayed payment method has not settled yet; the browser keeps polling.
    return json({ ok: false, reason: "pending", entitlement: toPublicEntitlement(record) }, 202, cors);
  }
  if (!isTokenIssuable(record, now)) {
    return isSuspended(record, now)
      ? json({ ok: false, reason: isDeclined(record) ? "declined" : "suspended", entitlement: toPublicEntitlement(record) }, 402, cors)
      : json({ ok: false, reason: "inactive", entitlement: toPublicEntitlement(record) }, 403, cors);
  }
  const { token } = await createLicenseToken(record, env, now);
  return json(
    { ok: true, licenseId: record.licenseId, token, entitlement: toPublicEntitlement(record) },
    200,
    cors
  );
}

/**
 * The clock these handlers run on: injected in tests, the real one otherwise.
 * @param {{now?: number}} [options] Router options.
 * @returns {number} Unix seconds.
 */
function clockSeconds(options) {
  return options && Number.isFinite(options.now) ? Math.floor(options.now) : Math.floor(Date.now() / 1000);
}

/**
 * Run a verified webhook's work and, if it fails for any reason, leave a row
 * saying so.
 *
 * Only what runs after the signature has verified is wrapped. The recorder
 * used to wrap whole handlers, so anything that threw before verification
 * raised the alarm as well: an unsigned POST whose `data.id` was
 * `{"toString":1}`, or a body stream that broke half way, turned
 * `/v1/health?probe=1` red for an hour, and replaced the detail of a real
 * failure recorded in that hour. Nobody can be allowed to raise the one alarm
 * that says purchases may be going unrecorded.
 *
 * The row is in D1, which is a different service and a different daily budget
 * from KV, and that is the whole point: KV meters writes separately from reads,
 * so past the free plan's 1,000 writes a day `kv.put` throws while `kv.get`
 * keeps answering, and `/v1/health?probe=1` — which reads and must only read —
 * went on saying 200 through the one failure that costs money. `noteHealthFlag`
 * never throws, and the error is rethrown unchanged so the provider still
 * retries.
 *
 * @param {Object} env Worker env bindings.
 * @param {string} rail Provider name, a fixed string from this module.
 * @param {{now?: number}} [options] Router options.
 * @param {Function} run The verified work: the ledger transaction, which
 *   writes the event's idempotency marker first.
 * @returns {Promise<Response>} Whatever the work returned.
 */
async function recordingFailure(env, rail, options, run) {
  try {
    return await run();
  } catch (error) {
    await noteHealthFlag(env.DB, WEBHOOK_FAILED_FLAG, `${rail}: ${error && error.message}`, clockSeconds(options), env.ENTITLEMENTS);
    throw error;
  }
}

/**
 * Handle POST /v1/webhooks/stripe.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {{now?: number}} [options] Injectable clock, for tests.
 * @returns {Promise<Response>} Response.
 */
async function handleStripeWebhook(request, env, options) {
  const body = await readRawBody(request);
  if (!body.ok) {
    return json({ ok: false, reason: body.reason }, 413);
  }
  const verified = await verifyStripeSignature({
    rawBody: body.text,
    header: request.headers.get("Stripe-Signature") || "",
    secret: env.STRIPE_WEBHOOK_SECRET
  });
  if (!verified.ok) {
    console.warn("stripe webhook rejected", verified.reason);
    return json({ ok: false, reason: verified.reason }, 400);
  }
  const event = parseJsonObject(body.text);
  if (!event || typeof event.id !== "string") {
    return json({ ok: false, reason: "malformed_event" }, 400);
  }
  return recordingFailure(env, "stripe", options,
    () => runLedgerTransaction(env, (kv) => applyStripeEvent(kv, event, env, options), ledgerOptions(options)));
}

/**
 * Options for a ledger transaction from the router's: its clock, and any
 * test injectables (sleep, randomness, attempts) under `ledger`.
 * @param {Object} [options] Router options.
 * @returns {Object} Ledger options.
 */
function ledgerOptions(options) {
  return { now: options && options.now, ...((options && options.ledger) || {}) };
}

/**
 * Money went back on a payment this worker has never heard of. Usually that is
 * a payment taken outside this product, on the same account, which will never
 * match and must not be retried for ever. But it is also what an out-of-order
 * delivery looks like — a refund ahead of the checkout that paid — so it is
 * retried for a day from the first attempt, the same window a resource Mercado
 * Pago's API has not caught up on gets (and the whole of Creem's own 24 hours
 * of retries), and then acknowledged.
 * @param {Object} kv The ledger (or KV) the event is being applied to.
 * @param {string} provider "stripe" | "creem".
 * @param {string} eventId Provider event id.
 * @param {string} label Event type, for the log.
 * @param {{now?: number}} [options] Injectable clock.
 * @returns {Promise<Response>} 500 while worth retrying, then 200.
 */
async function answerUnknownLicense(kv, provider, eventId, label, options) {
  const waitedFor = await noteRefusal(kv, provider, eventId, clockSeconds(options));
  console.warn(`${provider} event names a license we do not know`, label, waitedFor);
  if (waitedFor < RETRY_REFUSED_SECONDS) {
    await clearEventSeen(kv, provider, eventId);
    return json({ ok: false, reason: "unknown_license" }, 500);
  }
  return json({ ok: true, reason: "unknown_license" }, 200);
}

/**
 * Apply one verified Stripe event to the ledger.
 *
 * With D1 this runs inside one ledger transaction, so the event's marker is
 * written with its effect or not at all, and a delivery that dies half way
 * leaves nothing for its retry to be dismissed by. Without D1 it runs against
 * KV as before, and the marker is dropped again if the apply throws.
 * @param {Object} kv The ledger transaction, or the KV namespace.
 * @param {Object} event Parsed Stripe event.
 * @param {Object} env Worker env bindings.
 * @param {{now?: number}} [options] Injectable clock.
 * @returns {Promise<Response>} Response for Stripe.
 */
async function applyStripeEvent(kv, event, env, options) {
  const fresh = await markEventSeen(kv, "stripe", event.id);
  if (!fresh) {
    return json({ ok: true, reason: "duplicate" }, 200);
  }
  const mapped = mapStripeEvent(event, env);
  if (!mapped.handled) {
    return json({ ok: true, reason: mapped.reason }, 200);
  }
  try {
    const { record, missing } = await upsertEntitlement(kv, mapped.update, { idSecret: licenseIdSecret(env) });
    if (missing) {
      return await answerUnknownLicense(kv, "stripe", event.id, event.type, options);
    }
    console.log("stripe entitlement updated", event.type, record.status, record.plan);
  } catch (error) {
    // The marker is already set; drop it so Stripe's retry is not dismissed.
    await clearEventSeen(kv, "stripe", event.id);
    throw error;
  }
  return json({ ok: true }, 200);
}

/**
 * Handle POST /v1/webhooks/creem.
 *
 * The same shape as the Stripe handler, and for the same reasons: the raw body
 * is read once (the signature is over those exact bytes), the event id is
 * marked seen before anything is applied, and the marker is dropped again if
 * the apply throws so Creem's retry is not dismissed as a duplicate.
 *
 * Creem's signature carries no timestamp, so a replay of a captured body
 * verifies for ever and this marker is the whole of the defence. Creem retries
 * an automatic delivery with the same event id, and a manual resend from the
 * dashboard gets a new one, which is exactly the behaviour the marker wants.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {{now?: number}} [options] Injectable clock, for tests.
 * @returns {Promise<Response>} Response.
 */
async function handleCreemWebhook(request, env, options) {
  const body = await readRawBody(request);
  if (!body.ok) {
    return json({ ok: false, reason: body.reason }, 413);
  }
  const verified = await verifyCreemSignature({
    rawBody: body.text,
    header: request.headers.get(CREEM_SIGNATURE_HEADER) || "",
    secret: env.CREEM_WEBHOOK_SECRET
  });
  if (!verified.ok) {
    console.warn("creem webhook rejected", verified.reason);
    return json({ ok: false, reason: verified.reason }, 400);
  }
  const event = parseJsonObject(body.text);
  if (!event || typeof event.id !== "string") {
    return json({ ok: false, reason: "malformed_event" }, 400);
  }
  return recordingFailure(env, "creem", options, async () => {
    const outcome = { licenseId: null };
    const response = await runLedgerTransaction(env, (kv) => applyCreemEvent(kv, event, env, options, outcome), ledgerOptions(options));
    await bindCreemCheckout(env, event, outcome, options);
    return response;
  });
}

/**
 * Keep the buyer's evidence for the licence a Creem checkout bought, and link
 * it to the account that opened the checkout (checkout.js). Runs after the
 * ledger has committed, for a fresh delivery and for a duplicate alike: the
 * duplicate is how a link that failed is retried, because the event marker
 * committed with the licence and Creem would otherwise never be heard from
 * again for this checkout. A failure here
 * throws, so Creem retries and the alarm row is written; the licence itself
 * is already recorded, and the page's own link is the second way in.
 * @param {Object} env Worker env bindings.
 * @param {Object} event Parsed, verified Creem event.
 * @param {{licenseId: string|null}} outcome What the ledger transaction recorded.
 * @param {{now?: number}} [options] Injectable clock.
 * @returns {Promise<void>} Resolves when bound, or when there is nothing to bind.
 */
async function bindCreemCheckout(env, event, outcome, options) {
  const paid = creemCheckoutPayer(event);
  if (!paid || !env.DB) {
    return;
  }
  const licenseId = outcome.licenseId
    || await getLicenseIdForClaim(ledgerReader(env), "creem", paid.checkoutId);
  const at = clockSeconds(options);
  await ensureSchema(env.DB);
  // Who paid, as Creem's signed event says, for any checkout: the one way a
  // buyer who paid without an account later proves it (payers.js, issue61).
  if (licenseId && !(await recordPayerEvidence(env, { licenseId, provider: "creem", email: paid.email }, at))) {
    console.warn("creem checkout.completed named no buyer address; its billing stays with Creem's own sign-in");
    await noteHealthFlag(env.DB, PAYER_EVIDENCE_FLAG, `creem checkout ${paid.checkoutId} named no buyer address`, at, env.ENTITLEMENTS);
  }
  const binding = creemCheckoutBinding(event);
  if (!binding) {
    return;
  }
  const result = await bindCheckoutRef(env, { ...binding, licenseId }, at);
  if (result.bound) {
    console.log("creem checkout bound to its account");
  }
}

/**
 * Apply one verified Creem event to the ledger (see `applyStripeEvent`).
 * @param {Object} kv The ledger transaction, or the KV namespace.
 * @param {Object} event Parsed Creem event.
 * @param {Object} env Worker env bindings.
 * @param {{now?: number}} [options] Injectable clock.
 * @returns {Promise<Response>} Response for Creem.
 */
async function applyCreemEvent(kv, event, env, options, outcome) {
  const fresh = await markEventSeen(kv, "creem", event.id);
  if (!fresh) {
    return json({ ok: true, reason: "duplicate" }, 200);
  }
  const mapped = mapCreemEvent(event, env);
  if (!mapped.handled) {
    return json({ ok: true, reason: mapped.reason }, 200);
  }
  try {
    const { record, missing } = await upsertEntitlement(kv, mapped.update, { idSecret: licenseIdSecret(env) });
    if (missing) {
      return await answerUnknownLicense(kv, "creem", event.id, event.eventType, options);
    }
    if (outcome) {
      outcome.licenseId = record.licenseId;
    }
    console.log("creem entitlement updated", event.eventType, record.status, record.plan);
  } catch (error) {
    await clearEventSeen(kv, "creem", event.id);
    throw error;
  }
  return json({ ok: true }, 200);
}

/** Answer a Mercado Pago notification that was not applied: 500 and the marker dropped while it is worth retrying, 200 once it is not. */
async function answerUnappliedNotification(kv, target, mapped, options) {
  console.warn("mercadopago notification not applied", target.kind, mapped.reason, mapped.status || "");
  // No access token is the operator's fault, not the notification's: thrown,
  // so nothing is kept, the health probe hears of it, and Mercado Pago keeps
  // retrying until the token is there. It used to be answered 200 with the
  // marker kept, which lost every notification sent while it was missing.
  if (mapped.reason === "access_token_not_configured") {
    throw new Error("MP_ACCESS_TOKEN is not configured");
  }
  // 500 so Mercado Pago retries when the API itself failed; 200 when we
  // simply do not care about this notification kind. A resource the API
  // refuses (not found, forbidden) is retried for a day from the first
  // refusal, which covers a read that lags the notification and gives an
  // operator time to fix an access token, and then acknowledged: Mercado
  // Pago otherwise retries a simulated or foreign notification forever.
  let retry = RETRY_ALWAYS.has(mapped.reason);
  if (!retry && (mapped.reason === "not_found" || mapped.reason === "api_refused")) {
    const now = options && Number.isFinite(options.now) ? Math.floor(options.now) : Math.floor(Date.now() / 1000);
    const refusedFor = await noteRefusal(kv, "mercadopago", target.eventId, now);
    retry = refusedFor < RETRY_REFUSED_SECONDS;
  }
  if (retry) {
    await clearEventSeen(kv, "mercadopago", target.eventId);
    return json({ ok: false, reason: mapped.reason }, 500);
  }
  return json({ ok: true, reason: mapped.reason }, 200);
}

/**
 * Handle POST /v1/webhooks/mercadopago.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {URL} url Parsed request URL.
 * @param {{fetchImpl?: function}} [options] Injectable fetch, for tests.
 * @returns {Promise<Response>} Response.
 */
async function handleMercadoPagoWebhook(request, env, url, options) {
  const body = await readRawBody(request);
  if (!body.ok) {
    return json({ ok: false, reason: body.reason }, 413);
  }
  const notification = parseJsonObject(body.text) || {};
  const target = resolveNotificationTarget(notification, url);
  const verified = await verifyMercadoPagoSignature({
    header: request.headers.get("x-signature") || "",
    dataId: target.id,
    requestId: request.headers.get("x-request-id"),
    secret: env.MP_WEBHOOK_SECRET
  });
  if (!verified.ok) {
    console.warn("mercadopago webhook rejected", verified.reason);
    return json({ ok: false, reason: verified.reason }, 400);
  }
  if (!target.kind || !target.id) {
    return json({ ok: true, reason: "missing_target" }, 200);
  }
  return recordingFailure(env, "mercadopago", options,
    () => runLedgerTransaction(env, (kv) => applyMercadoPagoNotification(kv, target, env, options), ledgerOptions(options)));
}

/**
 * Confirm one Mercado Pago notification against the API and apply it to the
 * ledger (see `applyStripeEvent`). The API read is repeated if the ledger
 * transaction has to run again, which is safe: it is a read.
 * @param {Object} kv The ledger transaction, or the KV namespace.
 * @param {Object} target What the notification names.
 * @param {Object} env Worker env bindings.
 * @param {{fetchImpl?: function, now?: number}} [options] Injectables.
 * @returns {Promise<Response>} Response for Mercado Pago.
 */
async function applyMercadoPagoNotification(kv, target, env, options) {
  const fresh = await markEventSeen(kv, "mercadopago", target.eventId);
  if (!fresh) {
    return json({ ok: true, reason: "duplicate" }, 200);
  }
  try {
    const mapped = await confirmAndMapNotification(target, env, options || {});
    if (!mapped.handled) {
      // Awaited here, not returned bare: a KV call that throws in there must
      // still reach the catch below and drop the marker.
      return await answerUnappliedNotification(kv, target, mapped, options);
    }
    const { record } = await upsertEntitlement(kv, mapped.update, { idSecret: licenseIdSecret(env) });
    console.log("mercadopago entitlement updated", target.kind, record.status, record.plan);
  } catch (error) {
    await clearEventSeen(kv, "mercadopago", target.eventId);
    throw error;
  }
  return json({ ok: true }, 200);
}

/**
 * Handle POST /v1/claim.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} cors CORS headers.
 * @param {{now?: number}} [options] Injectable clock, for tests.
 * @returns {Promise<Response>} Response.
 */
async function handleClaim(request, env, cors, options) {
  const body = await readRawBody(request);
  if (!body.ok) {
    return json({ ok: false, reason: body.reason }, 413, cors);
  }
  const payload = parseJsonObject(body.text);
  const provider = payload && payload.provider;
  const sessionId = payload && payload.sessionId;
  if (typeof provider !== "string" || !CLAIMABLE_PROVIDERS.has(provider)) {
    return json({ ok: false, reason: "bad_request" }, 400, cors);
  }
  if (typeof sessionId !== "string" || !sessionId || sessionId.length > MAX_SESSION_ID_LENGTH) {
    return json({ ok: false, reason: "bad_request" }, 400, cors);
  }
  const found = await lookUpClaimId(env, request, provider, sessionId, clockSeconds(options));
  if (found.refused) {
    return json({ ok: false, reason: "rate_limited", retryAfter: found.refused.retryAfter }, 429, cors);
  }
  if (!found.licenseId) {
    // The webhook may simply not have landed yet; the client retries on 202.
    return json({ ok: false, reason: "pending" }, 202, cors);
  }
  const record = await getEntitlement(ledgerReader(env), found.licenseId);
  if (!record) {
    return json({ ok: false, reason: "not_found" }, 404, cors);
  }
  return respondWithToken(record, env, cors);
}

/**
 * Handle POST /v1/license.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} cors CORS headers.
 * @returns {Promise<Response>} Response.
 */
async function handleLicense(request, env, cors) {
  const body = await readRawBody(request);
  if (!body.ok) {
    return json({ ok: false, reason: body.reason }, 413, cors);
  }
  const payload = parseJsonObject(body.text);
  const licenseId = payload && payload.licenseId;
  if (!isLicenseIdShape(licenseId)) {
    return json({ ok: false, reason: "not_found" }, 404, cors);
  }
  const record = await getEntitlement(ledgerReader(env), licenseId);
  if (!record) {
    return json({ ok: false, reason: "not_found" }, 404, cors);
  }
  return respondWithToken(record, env, cors);
}

/** D1 liveness (`SELECT 1`, which needs no schema) and, once that answers, the webhook-failure flag. */
async function probeDatabase(env, deps, checks) {
  try {
    await env.DB.prepare("SELECT 1 AS ok").first();
    checks.db = "ok";
  } catch {
    checks.db = "error";
  }
  if (checks.db === "ok") {
    try {
      const flag = await readHealthFlag(env.DB, WEBHOOK_FAILED_FLAG, clockSeconds(deps));
      checks.writes = flag.current ? "failing" : "ok";
    } catch {
      // No schema yet, which is a deployment nobody has used rather than a
      // deployment that is broken.
      checks.writes = "unknown";
    }
  }
}

/**
 * One KV read, recorded in `checks.kv` as "ok" or "error". The key it reads is
 * the webhook-failure flag a webhook leaves when D1 would not take its row
 * (see `noteHealthFlag`), so the read that proves KV answers also tells the
 * probe about a write D1 refused.
 */
async function probeKv(env, checks, deps) {
  try {
    const stamp = Number(await env.ENTITLEMENTS.get(healthFlagKey(WEBHOOK_FAILED_FLAG)));
    checks.kv = "ok";
    if (Number.isFinite(stamp) && stamp > 0 && clockSeconds(deps) - stamp < HEALTH_FLAG_WINDOW_SECONDS) {
      checks.writes = "failing";
    }
  } catch {
    checks.kv = "error";
  }
}

/**
 * The daily reconciliation's state (reconcile.js `reconcileHealth`), in
 * `checks.reconcile`: one more D1 statement, read only once `SELECT 1` has
 * answered. A table that is not there yet is a deployment that has not run
 * it, "unknown", not a broken one.
 */
async function probeReconcile(env, deps, checks) {
  if (checks.db !== "ok") {
    return;
  }
  try {
    checks.reconcile = (await reconcileHealth(env, clockSeconds(deps))).state;
  } catch {
    checks.reconcile = "unknown";
  }
}

/** Reconciliation states that turn the probe red: a confirmed mismatch, a job that stopped, a job that failed. */
const RECONCILE_RED = new Set(["mismatch", "stale", "failing"]);

/** What `?probe=1` reports: one read of each bound binding, "skipped" for one that is not bound. */
async function runHealthProbe(env, deps) {
  const checks = { db: "skipped", kv: "skipped", writes: "unknown", reconcile: "skipped" };
  if (env.DB) {
    await probeDatabase(env, deps, checks);
    await probeReconcile(env, deps, checks);
  }
  if (env.ENTITLEMENTS) {
    await probeKv(env, checks, deps);
  }
  return checks;
}

/** The health route's configuration booleans, read out of `env` and never out of a binding. */
function healthConfiguration(env) {
  return {
    stripeConfigured: Boolean(env.STRIPE_WEBHOOK_SECRET),
    mercadopagoConfigured: Boolean(env.MP_WEBHOOK_SECRET && env.MP_ACCESS_TOKEN),
    // The merchant-of-record rail. One secret, because Creem needs no
    // server-side read to decide an entitlement: its webhook carries the
    // whole of what the store needs, unlike Mercado Pago.
    creemConfigured: Boolean(env.CREEM_WEBHOOK_SECRET),
    // Whether the worker can open a Creem checkout bound to the signed-in
    // account (API key, webhook secret, database, a product), and hand a
    // subscriber their billing portal (API key, database). The page opens
    // checkouts through the worker only when the first is true.
    creemCheckoutConfigured: creemCheckoutConfigured(env),
    creemPortalConfigured: creemPortalConfigured(env),
    // And whether it can sell in euros: both euro products as well (VG-85).
    // The page shows a European € only when this is true.
    creemEurConfigured: creemEurCheckoutConfigured(env),
    // Which Creem API the key reaches, so the gate can check a live key went
    // in before going live (a creem_test_ key sells nothing real).
    creemKeyMode: creemKeyMode(env),
    signingKeyConfigured: Boolean(env.LICENSE_PRIVATE_KEY_PKCS8_B64),
    accountsConfigured: Boolean(env.DB),
    eventsEnabled: Boolean(env.DB) && String(env.EVENTS_ENABLED || "").trim().toLowerCase() !== "false",
    reportsEnabled: reportsEnabled(env),
    // The Libro de Reclamaciones files Hojas (database, sealing key, switch),
    // and can email each consumer their copy at once, which the regulation
    // requires (DS 011-2011-PCM art. 4-B). Either false before a paid launch
    // is a release blocker (docs/70-LIBRO-DE-RECLAMACIONES.md).
    complaintsEnabled: complaintsEnabled(env),
    complaintsEmailCopy: emailConfigured(env),
    authMethods: authMethods(env),
    siteOrigin: env.SITE_ORIGIN || "",
    // The main commit this worker was built from, stamped by the deploy wrapper
    // (workers/entitlements/scripts/deploy-main.mjs). Without it, a worker months
    // behind main looked the same from outside as a current one. null when it was
    // deployed some other way, so the answer never claims a commit it cannot name.
    sourceSha: /^[0-9a-f]{40}$/.test(String(env.SOURCE_SHA || "")) ? env.SOURCE_SHA : null
  };
}

/**
 * Handle GET /v1/health.
 *
 * Without `?probe=1`, booleans read out of the configuration and nothing else:
 * no database, no KV, no way to fail. With it, one read of each binding as well,
 * and a 503 if either refuses — see the comment in the body for what that costs
 * and why it reads rather than writes.
 * @param {Object} env Worker env bindings.
 * @param {Object} cors CORS headers.
 * @param {URL} [url] Parsed request URL, for `?probe=1`.
 * @returns {Promise<Response>} Response with booleans only.
 */
async function handleHealth(env, cors, url, deps) {
  // `?probe=1` is the only part of this route that can fail, and the reason it
  // exists is that the rest of it cannot. Everything below is read out of the
  // configuration, so this route answered `ok: true` with
  // `accountsConfigured: true` while D1 was past its daily row limit and every
  // account route was answering 500. "Configured" and "working" are different
  // questions and only one of them was being asked.
  //
  // Reads only, deliberately. A write probe would spend the scarce thing: the
  // KV free tier allows 1,000 writes a day against 100,000 reads
  // (developers.cloudflare.com/kv/platform/pricing, read 3 November 2026), so a
  // probe once a minute would eat the day's writes before noon. One D1 row read
  // and one KV read per call, 1,440 a day at a probe a minute, which is 0.03% of
  // D1's 5,000,000 daily row reads and 1.4% of KV's 100,000 reads.
  //
  // It is unauthenticated, like the rest of the route, so the honest statement of
  // the exposure is this: at the Workers free plan's ceiling of 100,000 requests
  // a day, probes alone would also reach KV's read ceiling — but a flood that
  // large has already stopped the worker by the request limit, so this cannot be
  // the thing that breaks first. Since the audit of 2026-12-08 one answer is
  // also reused for 30 seconds per isolate (src/probe-cache.js), so a single
  // caller repeating the probe spends the bindings at most twice a minute.
  //
  // Nothing about the failure is reported but that it failed. This route is
  // public, and a database error message is not ours to publish.
  // One more thing the reads above cannot see, and it is the failure this whole
  // document ranks first. KV meters writes separately from reads: past the free
  // plan's 1,000 writes a day, `kv.put` throws while `kv.get` keeps answering.
  // So a purchase that cannot be recorded left this probe entirely green, and
  // §4.1 of docs/43 claimed the free alarm caught "KV refusing" when it caught
  // KV *reads* refusing. QA found that on 2026-11-04.
  //
  // A failing webhook now writes one row into D1 — a different service and a
  // different budget — and this reads it. That is a second D1 statement per
  // probe, so two row reads a call: 2,880 a day at a probe a minute, against
  // D1's 5,000,000. It was written as one statement first, by having the flag
  // read double as the liveness check, and that was wrong in a way worth
  // recording: `health_flags` does not exist until `ensureSchema` has run, so a
  // freshly deployed worker that nobody had signed into yet reported its
  // database broken. A probe whose first answer on a good deploy is a false
  // alarm is worse than a probe that spends one more row read. So liveness is
  // still `SELECT 1`, which needs no schema, and a flag read that cannot find
  // its table says `unknown` rather than condemning anything.
  const probe = url && url.searchParams.get("probe") === "1";
  const probed = probe ? await cachedProbe(env, clockSeconds(deps), () => runHealthProbe(env, deps)) : undefined;
  const checks = probed && probed.checks;
  // The reconciliation (reconcile.js) adds one statement and one way to be
  // red: a difference with a provider that outlasted the providers' own
  // retries, a daily job that stopped running, or one whose last run failed.
  const working =
    !probe || (checks.db !== "error" && checks.kv !== "error" && checks.writes !== "failing" && !RECONCILE_RED.has(checks.reconcile));
  return json(
    {
      ok: working,
      ...(probe ? { probe: checks, probeAgeSeconds: probed.age } : {}),
      ...healthConfiguration(env)
    },
    working ? 200 : 503,
    cors
  );
}

/**
 * Handle GET /v1/geo.
 *
 * The country the edge already knows, and whether that country's law wants the
 * visitor asked before statistics are kept (events.js ASK_FIRST_COUNTRIES). No
 * database, no rate limit and nothing stored: it is cheaper than the 404 it
 * replaces, and js/region-gate.js only asks when a browser's own time zone or
 * language already looks European, so nobody else pays a request for it.
 *
 * `placed` is false when the edge cannot say where the request came from (a unit
 * test, Tor's "T1", Cloudflare's "XX", `wrangler dev` without --remote), and the
 * page treats that as no answer at all rather than as "not in Europe": it keeps
 * whatever its own clock said, which is the safe direction. `askFirst` is false
 * in that case because the ingest route must not turn away events from every
 * unplaceable address in the world.
 * @param {Request} request Incoming request.
 * @param {Object} cors CORS headers.
 * @returns {Response} Response.
 */
function handleGeo(request, cors) {
  const country = callerCountry(request);
  return json({ ok: true, country: country || null, placed: !!country, askFirst: asksFirst(request) }, 200, cors);
}

/**
 * POST /v1/webhooks/*: refuse any other method, then run the rail's handler.
 *
 * Each handler wraps its own verified work in `recordingFailure`, from the
 * ledger transaction on. That still covers the write most likely to fail —
 * `markEventSeen`, the idempotency marker, is the transaction's first — and
 * everything after it: a refused write, a refused read, a bug. What it no
 * longer covers is the work before the signature, which anybody can make
 * throw (see `recordingFailure`).
 */
function routeWebhook(request, env, url, path, options) {
  if (request.method !== "POST") {
    return json({ ok: false, reason: "method_not_allowed" }, 405, { allow: "POST" });
  }
  if (path === "/v1/webhooks/stripe") {
    return handleStripeWebhook(request, env, options);
  }
  return path === "/v1/webhooks/creem"
    ? handleCreemWebhook(request, env, options)
    : handleMercadoPagoWebhook(request, env, url, options);
}

/** GET /v1/jwks: the published signing key, cacheable because it is public. */
async function handleJwks(request, env, cors) {
  if (request.method !== "GET") {
    return json({ ok: false, reason: "method_not_allowed" }, 405, { ...cors, allow: "GET" });
  }
  const jwks = await buildJwks(env);
  // The public key is public: let browsers and CDNs cache it.
  return json(jwks, 200, { ...cors, "cache-control": "public, max-age=600" });
}

/** The paths this module answers itself, ahead of the sub-routers (webhooks, claim, license, JWKS, geo); null for any other. */
function routeOwnPaths(request, env, url, path, cors, options) {
  if (path === "/v1/webhooks/stripe"
    || path === "/v1/webhooks/mercadopago"
    || path === "/v1/webhooks/creem") {
    return routeWebhook(request, env, url, path, options);
  }

  if (path === "/v1/claim" || path === "/v1/license") {
    if (request.method !== "POST") {
      return json({ ok: false, reason: "method_not_allowed" }, 405, { ...cors, allow: "POST" });
    }
    return path === "/v1/claim" ? handleClaim(request, env, cors, options) : handleLicense(request, env, cors);
  }

  if (path === "/v1/jwks") {
    return handleJwks(request, env, cors);
  }

  if (path === "/v1/geo") {
    if (request.method !== "GET") {
      return json({ ok: false, reason: "method_not_allowed" }, 405, { ...cors, allow: "GET" });
    }
    return handleGeo(request, cors);
  }
  return null;
}

/**
 * The events, reports, complaints, checkout and revenue routers, then the
 * account router, tried in that order; the first answer wins, null if none
 * claims the path. Each of the first five runs before the account router
 * because it claims every /v1/admin/ and /v1/me path and would answer theirs
 * with a 404.
 */
async function routeSubRouters(request, env, url, path, cors, options) {
  const o = options || {};
  const base = { json, cors, now: o.now };
  const routers = [
    () => routeEventsApi(request, env, url, path, { ...base, presets: o.presets, requireAdmin }),
    () => routeReportsApi(request, env, url, path, { ...base, requireAdmin, requireSession, readJsonBody }),
    () =>
      routeComplaintsApi(request, env, url, path, {
        ...base,
        fetchImpl: o.fetchImpl,
        timeoutMs: o.timeoutMs,
        requireAdmin,
        readJsonBody
      }),
    () =>
      routeCheckoutApi(request, env, path, {
        ...base,
        fetchImpl: o.fetchImpl,
        timeoutMs: o.timeoutMs,
        requireSession,
        readJsonBody
      }),
    () =>
      routeMoneyApi(request, env, url, path, {
        ...base,
        fetchImpl: o.fetchImpl,
        timeoutMs: o.timeoutMs,
        requireAdmin,
        readJsonBody
      })
  ];
  for (const route of routers) {
    const response = await route();
    if (response) {
      return response;
    }
  }
  return routeAccountApi(request, env, url, path, { ...base, fetchImpl: o.fetchImpl });
}

/**
 * Route one request. Exported so tests can drive the router directly.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {{fetchImpl?: function, now?: number, presets?: Object}} [options]
 *   Injectables for tests: fetch, the clock, and the experiment registry.
 * @returns {Promise<Response>} Response.
 */
export async function handleRequest(request, env, options) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const cors = corsHeaders(request, env);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { ...cors, "x-content-type-options": "nosniff" } });
  }

  const ownResponse = routeOwnPaths(request, env, url, path, cors, options);
  if (ownResponse) {
    return ownResponse;
  }

  const routedResponse = await routeSubRouters(request, env, url, path, cors, options);
  if (routedResponse) {
    return routedResponse;
  }

  if (path === "/v1/health") {
    if (request.method !== "GET") {
      return json({ ok: false, reason: "method_not_allowed" }, 405, { ...cors, allow: "GET" });
    }
    return handleHealth(env, cors, url, options);
  }

  return json({ ok: false, reason: "not_found" }, 404, cors);
}

export default {
  /**
   * Daily housekeeping (the first cron in wrangler.toml): expired sign-in
   * codes and sessions, stale rate-limit buckets, and usage events, exposures
   * and ingest counters past retention. The privacy page promises the 180
   * days, so this runs on its own rather than waiting for an admin to press
   * sweep. The second cron is the reconciliation with the payment providers.
   * @param {Object} event Scheduled event.
   * @param {Object} env Worker env bindings.
   * @returns {Promise<void>} Resolves when done.
   */
  async scheduled(event, env) {
    if (!env.DB) {
      return;
    }
    // Two crons, one invocation each, so each has the invocation's own
    // subrequest and query limits: the reconciliation's cron reads the
    // providers (reconcile.js), any other sweeps.
    if (event && event.cron === RECONCILE_CRON) {
      const outcome = await runReconciliation(env, { trigger: "cron" });
      if (outcome.ok && outcome.status === "failed") {
        throw new Error("reconciliation failed");
      }
      return;
    }
    await ensureSchema(env.DB);
    const report = await sweepExpired(env.DB, undefined, env.ENTITLEMENTS);
    if (report.failed.length) {
      // Thrown after every other table was swept, so the cron run shows as
      // failed in the dashboard rather than passing in silence.
      throw new Error(`sweep failed: ${report.failed.join(", ")}`);
    }
  },

  /**
   * Worker entry point.
   * @param {Request} request Incoming request.
   * @param {Object} env Worker env bindings.
   * @returns {Promise<Response>} Response.
   */
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      // Message only — never the request body, headers or any secret.
      console.error("unhandled error", error && error.message);
      // With the site's CORS headers, as every other answer has, so the page
      // reads a 500 it can retry or explain; without them the browser hides
      // the response and the page can only report a network failure (audit D1-8).
      return json({ ok: false, reason: "internal_error" }, 500, corsHeaders(request, env));
    }
  }
};
