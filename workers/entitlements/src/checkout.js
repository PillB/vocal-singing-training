/**
 * Checkouts the worker opens itself, bound to the account that asked, and the
 * billing portal a subscriber cancels from.
 *
 * Why this exists (VG-83). With a static payment link nothing ties the
 * purchase to the person who was signed in when they paid: the page has to
 * link it on the way back, and when the provider's webhook lands after the
 * buyer is back — which Creem and Stripe both document as ordinary — the one
 * link attempt answered "pending", nothing retried it, and the next page load
 * dropped the Pro the buyer had just paid for. What every serious
 * subscription integration does instead is bind the purchase at checkout:
 * the server creates the checkout for an authenticated user, puts its own
 * reference on it, and links the purchase inside the webhook, so the order in
 * which the browser and the webhook arrive stops mattering.
 *
 * Here that reference is `request_id`, which Creem's create-checkout call
 * takes and its `checkout.completed` event carries back on the checkout
 * object (docs.creem.io, API reference, CreateCheckoutRequest / CheckoutEntity,
 * read 21 November 2026). Three rules keep it from becoming a way to take
 * somebody else's purchase:
 *
 * - The reference is minted here, 128 random bits, never by the browser.
 * - It is only honoured for the one checkout the worker created with it: the
 *   row stores Creem's checkout id, and a webhook whose checkout id differs is
 *   not bound. A payment link can carry buyer-written metadata (Creem docs,
 *   Checkout Links), so nothing a buyer can type into a URL is trusted.
 * - Binding makes the account that opened the checkout the licence's payer
 *   (payers.js `claimAsPayer`, issue61). It moves the licence off an account
 *   that only linked a copy of it, with an audit row, and never off another
 *   payer, so a replayed or duplicated event changes nothing.
 *
 * What it does not defend against, stated rather than hidden: a checkout URL
 * the worker created for account A, forwarded to somebody else who then pays
 * through it, makes A Pro. That is true of every hosted checkout that is
 * created for a signed-in user (Stripe's `client_reference_id` included) and
 * is the price of binding at all; the page shows the address the checkout was
 * opened for, prefilled, which is the cue a payer has.
 *
 * Everything here takes injectables (`fetchImpl`, `now`, `timeoutMs`) so the
 * tests drive it with no network and no Workers runtime.
 */

"use strict";

import { deadlineMs } from "./deadline.js";
import { CHECKOUT_REF_TTL_SECONDS, changedRows, ensureSchema, hitRateLimit, mintId, noteHealthFlag, nowSec } from "./db.js";
import { findOpenSubscription, linkLicense, listLinkedLicenses } from "./grants.js";
import { ledgerReader } from "./ledger.js";
import { isOpenSubscription } from "./license.js";
import { addressProven, claimAsPayer, evidenceNames, payerLicences, payerLicencesNow } from "./payers.js";
import { emailConfigured } from "./email.js";
import { getEntitlement } from "./store.js";

/** Creem's two API hosts. Test keys only work on the test host, and live keys only on the live one. */
export const CREEM_LIVE_API = "https://api.creem.io";
export const CREEM_TEST_API = "https://test-api.creem.io";

/** Creem test-mode API keys start with this; live keys do not (docs.creem.io, Test Mode). */
export const CREEM_TEST_KEY_PREFIX = "creem_test_";

/** How long one call to Creem may take before the buyer is told to try again. */
export const CREEM_API_TIMEOUT_MS = 8000;

/** A reference this worker minted: `vtr_` and 22 base64url characters (16 random bytes). */
export const CHECKOUT_REF_PATTERN = /^vtr_[A-Za-z0-9_-]{22}$/;

/** How long a checkout reference is kept; the nightly sweep removes older rows (db.js). */
export { CHECKOUT_REF_TTL_SECONDS };

/**
 * Per account, `[limit, windowSeconds]`. A checkout costs one Creem call and
 * one D1 row; twelve an hour is far above anybody deciding between two plans
 * and far below what would matter to either budget.
 */
export const CHECKOUT_RATE_LIMIT = [12, 3600];
export const PORTAL_RATE_LIMIT = [30, 3600];

/** The plans a checkout can be opened for, and the variable naming each one's Creem product. */
const PLAN_PRODUCT_VARS = new Map([
  ["pro_monthly", "CREEM_PRODUCT_PRO_MONTHLY"],
  ["pro_yearly", "CREEM_PRODUCT_PRO_YEARLY"]
]);

/**
 * The currencies a checkout can be charged in, and the suffix of the variable
 * naming each one's product: US dollars everywhere, euros in the European
 * Union (VG-85, decided 2026-11-22), e.g. CREEM_PRODUCT_PRO_MONTHLY_EUR.
 */
const CURRENCY_SUFFIX = new Map([
  ["USD", ""],
  ["EUR", "_EUR"]
]);

/** Query parameters the return address must not carry in from the caller. */
const RETURN_PARAMS = ["billing", "plan", "provider", "checkout_id", "request_id", "signature"];

/** Longest return path accepted from the page. */
const MAX_RETURN_PATH = 512;

/**
 * A trimmed string variable, or "".
 * @param {Object} env Worker env bindings.
 * @param {string} key Variable name.
 * @returns {string} Value.
 */
function readVar(env, key) {
  return env && typeof env[key] === "string" ? env[key].trim() : "";
}

/**
 * The Creem API host this deployment's key works on. Chosen by the key rather
 * than by a second setting, because a second setting can disagree with the
 * key, and a test key sent to the live host is refused outright.
 * @param {Object} env Worker env bindings.
 * @returns {string} Base URL.
 */
export function creemApiBase(env) {
  return readVar(env, "CREEM_API_KEY").startsWith(CREEM_TEST_KEY_PREFIX) ? CREEM_TEST_API : CREEM_LIVE_API;
}

/**
 * The Creem product a plan is sold as in a currency, or "" when that plan has
 * none in it.
 * @param {string} plan Plan id.
 * @param {Object} env Worker env bindings.
 * @param {string} [currency] "USD" (the default) or "EUR".
 * @returns {string} Product id.
 */
export function creemProductFor(plan, env, currency) {
  const key = PLAN_PRODUCT_VARS.get(plan);
  const suffix = CURRENCY_SUFFIX.get(currency || "USD");
  return key && suffix !== undefined ? readVar(env, key + suffix) : "";
}

/**
 * Whether a European can be sold Pro in euros through the worker: everything
 * `creemCheckoutConfigured` needs, and a euro product for both plans. The page
 * shows € on its cards only when `/v1/health` says this, so a price is never
 * shown in a money the worker would then refuse to charge.
 * @param {Object} env Worker env bindings.
 * @returns {boolean}
 */
export function creemEurCheckoutConfigured(env) {
  return creemCheckoutConfigured(env)
    && Boolean(creemProductFor("pro_monthly", env, "EUR") && creemProductFor("pro_yearly", env, "EUR"));
}

/**
 * Whether the worker can open a Creem checkout and turn it into a licence:
 * an API key to open it with, a webhook secret to hear it was paid, a
 * database to remember whose it is, and at least one product to sell.
 * @param {Object} env Worker env bindings.
 * @returns {boolean} Whether `/v1/me/checkout` can answer.
 */
export function creemCheckoutConfigured(env) {
  return Boolean(
    readVar(env, "CREEM_API_KEY")
      && readVar(env, "CREEM_WEBHOOK_SECRET")
      && env && env.DB
      && (creemProductFor("pro_monthly", env) || creemProductFor("pro_yearly", env))
  );
}

/**
 * "test" for a creem_test_ key, "live" for any other, null with none.
 * @param {Object} env Worker env bindings.
 * @returns {"test"|"live"|null}
 */
export function creemKeyMode(env) {
  const key = readVar(env, "CREEM_API_KEY");
  if (!key) return null;
  return key.startsWith(CREEM_TEST_KEY_PREFIX) ? "test" : "live";
}

/**
 * Whether the worker can hand a Creem subscriber their billing portal.
 * @param {Object} env Worker env bindings.
 * @returns {boolean} Whether `/v1/me/billing-portal` can answer for Creem.
 */
export function creemPortalConfigured(env) {
  return Boolean(readVar(env, "CREEM_API_KEY") && env && env.DB);
}

/**
 * Whether a string is a reference this worker could have minted.
 * @param {unknown} value Candidate.
 * @returns {boolean} Whether it has the shape.
 */
export function isCheckoutRef(value) {
  return typeof value === "string" && CHECKOUT_REF_PATTERN.test(value);
}

/**
 * Whether a URL is one of Creem's own pages over https: what the worker will
 * hand back to the browser to navigate to. Anything else a compromised or
 * misbehaving answer names is refused rather than followed.
 * @param {unknown} value Candidate URL.
 * @returns {boolean} Whether it is a Creem page.
 */
export function isCreemPageUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return url.protocol === "https:" && !url.username && !url.password
    && (host === "creem.io" || host.endsWith(".creem.io"));
}

/**
 * The address Creem sends the buyer back to: a path on this site's own
 * origin, carrying `billing=success`, the rail and the plan. The page names
 * the path (the site may live under a sub-path, or move to a domain); the
 * origin is always `SITE_ORIGIN`, so the worker can never be made to send a
 * paying customer somewhere else.
 * @param {Object} env Worker env bindings.
 * @param {unknown} returnPath Path the page asked for.
 * @param {string} plan Plan id.
 * @returns {string|null} Absolute URL, or null when the path is not ours.
 */
export function returnUrlFor(env, returnPath, plan) {
  const origin = readVar(env, "SITE_ORIGIN");
  const path = typeof returnPath === "string" && returnPath ? returnPath : "/";
  if (!origin || path.length > MAX_RETURN_PATH || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    return null;
  }
  let url;
  try {
    url = new URL(path, origin);
  } catch {
    return null;
  }
  if (url.origin !== new URL(origin).origin) {
    return null;
  }
  RETURN_PARAMS.forEach((name) => url.searchParams.delete(name));
  url.hash = "";
  url.searchParams.set("billing", "success");
  url.searchParams.set("provider", "creem");
  url.searchParams.set("plan", plan);
  return url.toString();
}

/**
 * One JSON call to Creem's API. Never throws: a network failure or a deadline
 * is an answer, so the caller can tell the buyer to try again. A `body` of
 * null is a GET (a read); anything else is POSTed as JSON.
 * @param {Object} env Worker env bindings.
 * @param {string} path API path, e.g. "/v1/checkouts".
 * @param {Object|null} body JSON body, or null for a GET.
 * @param {{fetchImpl?: function, timeoutMs?: number}} [options] Injectables.
 * @returns {Promise<{ok: boolean, status: number, body: Object|null, reason?: string}>} Answer.
 */
export async function callCreem(env, path, body, options) {
  const doFetch = (options && options.fetchImpl) || fetch;
  const read = body === null;
  const headers = { "x-api-key": readVar(env, "CREEM_API_KEY"), accept: "application/json" };
  let response;
  try {
    response = await doFetch(`${creemApiBase(env)}${path}`, {
      method: read ? "GET" : "POST",
      headers: read ? headers : { ...headers, "content-type": "application/json" },
      ...(read ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(deadlineMs(options, CREEM_API_TIMEOUT_MS))
    });
  } catch (error) {
    const timedOut = error && (error.name === "TimeoutError" || error.name === "AbortError");
    return { ok: false, status: 0, body: null, reason: timedOut ? "provider_timeout" : "provider_unreachable" };
  }
  let parsed = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  const ok = response.ok && parsed !== null && typeof parsed === "object";
  return { ok, status: response.status, body: parsed, reason: ok ? undefined : "provider_error" };
}

/**
 * Answer a refused or failed call to Creem with a status the page can act on.
 * Creem's own message is logged for the operator and never forwarded: it can
 * name the API key's environment, a product id or an internal error.
 * @param {Object} deps `{json, cors}`.
 * @param {{status: number, reason?: string, body?: Object|null}} answer Creem's answer.
 * @param {string} label Which call, for the log.
 * @returns {Response} 502 or 504.
 */
function providerFailure(deps, answer, label) {
  const detail = answer.body && typeof answer.body.message !== "undefined" ? String(answer.body.message).slice(0, 200) : "";
  console.warn(`creem ${label} failed`, answer.status, answer.reason || "", detail);
  const status = answer.reason === "provider_timeout" ? 504 : 502;
  return deps.json({ ok: false, reason: answer.reason || "provider_error" }, status, deps.cors);
}

/**
 * Session first, then the account's budget for this route. A refusal is the
 * Response to send; otherwise the signed-in account.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables, with `requireSession`.
 * @param {string} bucket Rate-limit bucket prefix.
 * @param {[number, number]} limit `[limit, windowSeconds]`.
 * @returns {Promise<{account?: Object, refusal?: Response}>} The account, or the refusal.
 */
async function signedInWithinBudget(request, env, deps, bucket, limit) {
  const at = nowSec(deps.now);
  const auth = await deps.requireSession(env, request, at);
  if (!auth.ok) {
    return { refusal: deps.json({ ok: false, reason: auth.reason }, 401, deps.cors) };
  }
  const limited = await hitRateLimit(env.DB, `${bucket}:acct:${auth.account.id}`, ...limit, at);
  if (!limited.ok) {
    return { refusal: deps.json({ ok: false, reason: "rate_limited", retryAfter: limited.retryAfter }, 429, deps.cors) };
  }
  return { account: auth.account };
}

/**
 * The currency a checkout asks to be charged in, or null for one not sold.
 * A body that names none is a page cached from before euros, which showed
 * dollars, so it is charged dollars.
 * @param {Object} body Parsed request body.
 * @returns {string|null} "USD", "EUR" or null.
 */
function askedCurrency(body) {
  const currency = body.currency === undefined ? "USD" : body.currency;
  return CURRENCY_SUFFIX.has(currency) ? currency : null;
}

/**
 * What a checkout request asks for, checked: the plan, its product in the
 * currency asked for, and the address to come back to. A refusal reason, or
 * the values. A currency with no product for the plan is refused, never
 * charged in another: the page showed that money (VG-85).
 * @param {Object} body Parsed request body.
 * @param {Object} env Worker env bindings.
 * @returns {{reason?: string, status?: number, plan?: string, currency?: string, productId?: string, successUrl?: string}} Result.
 */
function checkoutRequest(body, env) {
  const plan = body && body.plan;
  const provider = body && body.provider !== undefined ? body.provider : "creem";
  if (provider !== "creem" || !PLAN_PRODUCT_VARS.has(plan)) {
    return { reason: "bad_request", status: 400 };
  }
  const currency = askedCurrency(body);
  if (!currency) {
    return { reason: "invalid_currency", status: 400 };
  }
  const productId = creemProductFor(plan, env, currency);
  if (!productId && currency !== "USD") {
    return { reason: "currency_unavailable", status: 409 };
  }
  if (!productId) {
    return { reason: "plan_unavailable", status: 503 };
  }
  const successUrl = returnUrlFor(env, body.returnPath, plan);
  if (!successUrl) {
    return { reason: "bad_return_path", status: 400 };
  }
  return { plan, currency, productId, successUrl };
}

/**
 * How long a request holds its account's checkout attempt while it talks to
 * Creem. Longer than the call's own deadline (CREEM_API_TIMEOUT_MS) and the
 * D1 writes around it, so a live holder is never taken over; short enough
 * that a holder that died (the isolate was evicted mid-call, the tab closed)
 * blocks its account's next press for half a minute at most.
 */
export const CHECKOUT_LEASE_SECONDS = 30;

/** The states of an account's checkout attempt (schema.js `checkout_attempts`). */
export const ATTEMPT = Object.freeze({ calling: "calling", open: "open", retry: "retry", bound: "bound" });

/**
 * What Creem says a checkout is (CheckoutEntity `status`: pending,
 * processing, completed, expired; docs.creem.io, read 1 December 2026). Any
 * other value is treated as not known.
 */
const CHECKOUT_STATUSES = new Set(["pending", "processing", "completed", "expired"]);

/** Statuses under which money may be on its way, so no other checkout is opened. */
const PAYING_STATUSES = new Set(["processing", "completed"]);

/**
 * How long a checkout Creem calls paid may wait for its webhook before the
 * operator is told (`checkout_unbound` health flag): Creem retries a failed
 * delivery for a day, so an hour with nothing is worth a look.
 */
export const CHECKOUT_UNBOUND_FLAG_SECONDS = 3600;

/** The health flag a paid checkout raises when its webhook has not bound it in that time (db.js `noteHealthFlag`). */
export const CHECKOUT_UNBOUND_FLAG = "checkout_unbound";

/**
 * The refusal a request gets while another request holds its account's
 * attempt: 409, and when to ask again.
 * @param {number} seconds Seconds until the hold ends.
 * @returns {{refuse: {status: number, reason: string, retryAfter: number}}}
 */
function pendingRefusal(seconds) {
  const wait = Number.isFinite(seconds) ? Math.ceil(seconds) : 1;
  return { refuse: { status: 409, reason: "checkout_pending", retryAfter: Math.min(CHECKOUT_LEASE_SECONDS, Math.max(1, wait)) } };
}

/**
 * The body every call to Creem for this purchase sends, less its
 * `request_id`, as stored text. A reference is sent again only with this
 * exact body: a retry under the same `request_id` must not change what is
 * bought, where the buyer is sent back to, or whose address is prefilled.
 * @param {Object} asked Checked request (`productId`, `successUrl`).
 * @param {Object} account Signed-in account.
 * @returns {string} JSON text.
 */
function checkoutBodyText(asked, account) {
  // Prefilled so the receipt, the portal and the account share one address,
  // and so the payer sees whose checkout this is.
  return JSON.stringify({ product_id: asked.productId, success_url: asked.successUrl, customer: { email: account.email } });
}

/**
 * Whether a stored attempt is for exactly what is asked now: the same plan,
 * in the same currency, sold as the same product. Anything else is another
 * purchase (issue60: "changed product/currency cannot reuse it silently").
 * @param {Object} row Attempt row.
 * @param {{plan: string, currency: string, productId: string}} asked Checked request.
 * @returns {boolean}
 */
function samePurchase(row, asked) {
  return row.plan === asked.plan && row.currency === asked.currency && row.product_id === asked.productId;
}

/**
 * Take the account's attempt when it has none. The primary key on the
 * account makes this the one atomic reservation: D1 runs writes one at a
 * time, and the second of two INSERTs finds the first's row.
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @param {Object} asked Checked request, with `body` (checkoutBodyText).
 * @param {number} at Unix seconds.
 * @returns {Promise<{ref: string, lease: string}|null>} The hold, or null when the account already has an attempt.
 */
async function insertAttempt(db, accountId, asked, at) {
  const hold = { ref: mintId("vtr", 16), lease: mintId("lease", 16) };
  const inserted = await db
    .prepare(
      `INSERT INTO checkout_attempts (account_id, ref, plan, currency, product_id, request_body, state, lease,
                                      lease_until, tries, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'calling', ?7, ?8, 1, ?9, ?9)
       ON CONFLICT(account_id) DO NOTHING`
    )
    .bind(accountId, hold.ref, asked.plan, asked.currency, asked.productId, asked.body, hold.lease,
      at + CHECKOUT_LEASE_SECONDS, at)
    .run();
  return changedRows(inserted) > 0 ? hold : null;
}

/**
 * Take over an attempt nobody is calling Creem for (a lapsed lease, a failed
 * call, an expired checkout, one that was paid), as a compare-and-swap on the
 * state and the lease read, with the lease's expiry checked in the same
 * statement: of two requests that read the same row, one wins and the other
 * is told to wait.
 *
 * The reference is kept only when the very same call is retried after an
 * outcome nobody knows (a lapsed lease, a timeout, no answer, a 5xx): the
 * retry is the same attempt, under the same `request_id` and the same body.
 * Anything else gets a new reference: another body, an expired or paid
 * checkout, or a call Creem refused outright (a 4xx, which a reused
 * `request_id` might itself cause, since Creem documents nothing on reuse). A
 * checkout an unanswered call may have created was never handed to any
 * browser, so nobody can pay it.
 * @param {Object} db D1 binding.
 * @param {Object} row Attempt row as read.
 * @param {Object} asked Checked request, with `body`.
 * @param {number} at Unix seconds.
 * @param {boolean} fresh Whether a new reference is required whatever the row says.
 * @returns {Promise<Object>} `{hold}` or a pending refusal.
 */
async function takeOverAttempt(db, row, asked, at, fresh) {
  const status = Number(row.last_status) || 0;
  const unknownOutcome = row.state === ATTEMPT.calling || !(status >= 400 && status < 500);
  const keep = !fresh && unknownOutcome && row.request_body === asked.body;
  const hold = { ref: keep ? row.ref : mintId("vtr", 16), lease: mintId("lease", 16) };
  const taken = await db
    .prepare(
      `UPDATE checkout_attempts
       SET ref = ?3, plan = ?4, currency = ?5, product_id = ?6, request_body = ?7, state = 'calling', lease = ?8,
           lease_until = ?9, last_status = NULL, checkout_id = NULL, checkout_url = NULL,
           tries = CASE WHEN ref = ?3 THEN tries + 1 ELSE 1 END,
           created_at = CASE WHEN ref = ?3 THEN created_at ELSE ?10 END, updated_at = ?10
       WHERE account_id = ?1 AND ref = ?2 AND state = ?11 AND COALESCE(lease, '') = ?12
         AND (state <> 'calling' OR lease_until <= ?10)`
    )
    .bind(row.account_id, row.ref, hold.ref, asked.plan, asked.currency, asked.productId, asked.body, hold.lease,
      at + CHECKOUT_LEASE_SECONDS, at, row.state, row.lease || "")
    .run();
  return changedRows(taken) > 0 ? { hold } : pendingRefusal(1);
}

/**
 * Let go of a hold without a checkout: back to `retry`, with the status that
 * decided it (0 for no answer). Guarded by the lease, so a request that lost
 * its hold changes nothing. Best effort: if D1 refuses this write too, the
 * lease lapses on its own.
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @param {{ref: string, lease: string}} hold The hold.
 * @param {number} status HTTP status that decided it.
 * @param {number} at Unix seconds.
 * @returns {Promise<void>}
 */
async function releaseHold(db, accountId, hold, status, at) {
  try {
    await db
      .prepare(
        `UPDATE checkout_attempts SET state = 'retry', lease = NULL, lease_until = NULL, last_status = ?3, updated_at = ?4
         WHERE account_id = ?1 AND ref = ?2 AND state = 'calling' AND lease = ?5`
      )
      .bind(accountId, hold.ref, Number(status) || 0, at, hold.lease)
      .run();
  } catch (error) {
    console.warn("checkout attempt release failed; its lease will lapse", error && error.message);
  }
}

/**
 * What Creem says the attempt's checkout is now: `{known: true, status}` for
 * one of its documented statuses, `{known: false, answer}` for anything else
 * (an error, a timeout, an answer about another checkout, a status it does
 * not document).
 * @param {Object} env Worker env bindings.
 * @param {string} checkoutId Creem's checkout id.
 * @param {Object} deps Injectables.
 * @returns {Promise<{known: boolean, status?: string, answer?: Object}>}
 */
async function checkoutStatusAtCreem(env, checkoutId, deps) {
  const answer = await callCreem(env, `/v1/checkouts?checkout_id=${encodeURIComponent(checkoutId)}`, null, deps);
  const body = answer.ok ? answer.body : null;
  const status = body && body.id === checkoutId && typeof body.status === "string" ? body.status : "";
  return CHECKOUT_STATUSES.has(status) ? { known: true, status } : { known: false, answer };
}

/**
 * Creem says the attempt's checkout is paid or being paid. Once its webhook
 * has bound it (checkout_refs `bound_at`; set even when the link was
 * refused) the attempt is over, and the check for an open subscription that
 * follows every hold decides. Until then nothing else is opened, and an
 * operator hears of a paid checkout whose webhook has not come for an hour.
 * @param {Object} env Worker env bindings.
 * @param {Object} row Attempt row (state open).
 * @param {Object} asked Checked request.
 * @param {number} at Unix seconds.
 * @returns {Promise<Object>} `{hold}` or a refusal.
 */
async function paidAttempt(env, row, asked, at) {
  const ref = await env.DB.prepare("SELECT bound_at FROM checkout_refs WHERE ref = ?1").bind(row.ref).first();
  if (ref && ref.bound_at !== null && ref.bound_at !== undefined) {
    return takeOverAttempt(env.DB, row, asked, at, true);
  }
  if (at - Number(row.updated_at) >= CHECKOUT_UNBOUND_FLAG_SECONDS) {
    await noteHealthFlag(env.DB, CHECKOUT_UNBOUND_FLAG, `creem checkout ${row.checkout_id} paid, webhook not bound`, at, env.ENTITLEMENTS);
  }
  return { refuse: { status: 409, reason: "checkout_completing", plan: row.plan } };
}

/**
 * An account's attempt whose checkout is open at Creem: ask Creem what became
 * of it before anything else is opened (one GET).
 * - Paid or being paid: `paidAttempt`.
 * - Expired: a new attempt.
 * - Still payable, same purchase: the same page is handed back, and also when
 *   Creem cannot say (no new payable checkout is made either way).
 * - Still payable, another plan or currency: refused (409 `checkout_open`,
 *   naming the open one), because Creem cannot expire a checkout and two
 *   payable checkouts can become two subscriptions. The buyer finishes that
 *   one, or chooses again once Creem says it expired.
 * - Creem cannot say, another purchase: refused as a provider failure, since
 *   the open one might be being paid that moment.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @param {Object} row Attempt row (state open).
 * @param {Object} asked Checked request.
 * @param {number} at Unix seconds.
 * @returns {Promise<Object>} `{hold}`, `{resume}`, `{refuse}` or `{fail}`.
 */
async function reconcileOpenAttempt(env, deps, row, asked, at) {
  const now = await checkoutStatusAtCreem(env, row.checkout_id, deps);
  if (now.known && PAYING_STATUSES.has(now.status)) {
    return paidAttempt(env, row, asked, at);
  }
  if (now.known && now.status === "expired") {
    return takeOverAttempt(env.DB, row, asked, at, true);
  }
  if (samePurchase(row, asked)) {
    return { resume: { url: row.checkout_url, plan: row.plan } };
  }
  if (!now.known) {
    return { fail: now.answer.ok ? { status: now.answer.status, reason: "provider_error", body: null } : now.answer };
  }
  return { refuse: { status: 409, reason: "checkout_open", plan: row.plan, currency: row.currency, url: row.checkout_url } };
}

/**
 * Take the account's checkout attempt for what is asked, or say why not.
 *
 * Exactly one request per account talks to Creem at a time (issue60): the
 * account's row is inserted, or read and moved on by compare-and-swap, before
 * any call to Creem. Two tabs, two devices or two isolates pressing at once
 * therefore make one checkout; the other is told to wait (409
 * `checkout_pending`) and, asked again, is handed the same page.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @param {string} accountId Account id.
 * @param {Object} asked Checked request, with `body`.
 * @param {number} at Unix seconds.
 * @returns {Promise<Object>} `{hold: {ref, lease}}`, `{resume: {url, plan}}`, `{refuse}` or `{fail}`.
 */
async function takeCheckoutAttempt(env, deps, accountId, asked, at) {
  const hold = await insertAttempt(env.DB, accountId, asked, at);
  if (hold) {
    return { hold };
  }
  const row = await env.DB.prepare("SELECT * FROM checkout_attempts WHERE account_id = ?1").bind(accountId).first();
  if (!row) {
    // Swept between the two statements: asking again inserts.
    return pendingRefusal(1);
  }
  if (row.state === ATTEMPT.calling && Number(row.lease_until) > at) {
    return pendingRefusal(Number(row.lease_until) - at);
  }
  if (row.state === ATTEMPT.open) {
    return reconcileOpenAttempt(env, deps, row, asked, at);
  }
  // A lapsed lease, a failed call, or a checkout that was paid and bound (the
  // check for an open subscription after the hold decides that one).
  return takeOverAttempt(env.DB, row, asked, at, row.state === ATTEMPT.bound);
}

/**
 * Creem answered with a checkout: record it, and the reference that binds it,
 * in one batch, only while this request still holds the attempt. A request
 * whose lease was taken over while it waited on Creem hands its page to
 * nobody: that checkout is recorded nowhere and nobody can pay it.
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @param {{ref: string, lease: string}} hold The hold.
 * @param {{plan: string, checkoutId: string, url: string}} opened What Creem opened.
 * @param {number} at Unix seconds.
 * @returns {Promise<boolean>} Whether it was recorded under this hold.
 */
async function recordOpenedAttempt(db, accountId, hold, opened, at) {
  const [moved] = await db.batch([
    db
      .prepare(
        `UPDATE checkout_attempts
         SET state = 'open', checkout_id = ?3, checkout_url = ?4, lease = NULL, lease_until = NULL, updated_at = ?5
         WHERE account_id = ?1 AND ref = ?2 AND state = 'calling' AND lease = ?6`
      )
      .bind(accountId, hold.ref, opened.checkoutId, opened.url, at, hold.lease),
    db
      .prepare(
        `INSERT INTO checkout_refs (ref, account_id, plan, provider, checkout_id, created_at)
         SELECT ?1, ?2, ?3, 'creem', ?4, ?5
         WHERE EXISTS (SELECT 1 FROM checkout_attempts
                       WHERE account_id = ?2 AND ref = ?1 AND state = 'open' AND checkout_id = ?4)`
      )
      .bind(hold.ref, accountId, opened.plan, opened.checkoutId, at)
  ]);
  return changedRows(moved) > 0;
}

/**
 * Holding the attempt: ask Creem for the checkout, and record it. Before the
 * call, the open-subscription check is made again: the hold is what
 * serialises a press against the webhook (which binds and closes the attempt
 * in one batch, after the licence is linked), so a subscription bound
 * between the first check and the hold is seen here and nothing is opened.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @param {Object} account Signed-in account.
 * @param {Object} asked Checked request, with `body`.
 * @param {{ref: string, lease: string}} hold The hold.
 * @returns {Promise<Object>} `{url}`, `{refuse}` or `{fail, label}`.
 */
async function openHeldCheckout(env, deps, account, asked, hold) {
  const open = await findOpenSubscription(env.DB, ledgerReader(env), account.id);
  if (open) {
    await releaseHold(env.DB, account.id, hold, 409, nowSec(deps.now));
    return { refuse: { status: 409, reason: "subscription_open", provider: open.provider } };
  }
  const answer = await callCreem(env, "/v1/checkouts", { ...JSON.parse(asked.body), request_id: hold.ref }, deps);
  const url = answer.ok ? answer.body.checkout_url : null;
  const checkoutId = answer.ok && typeof answer.body.id === "string" ? answer.body.id : "";
  if (!answer.ok || !isCreemPageUrl(url) || !checkoutId) {
    const failed = answer.ok ? { status: answer.status, reason: "provider_error", body: null } : answer;
    await releaseHold(env.DB, account.id, hold, failed.status, nowSec(deps.now));
    return { fail: failed, label: answer.ok ? "checkout answer" : "checkout" };
  }
  const recorded = await recordOpenedAttempt(env.DB, account.id, hold, { plan: asked.plan, checkoutId, url }, nowSec(deps.now));
  return recorded ? { url } : pendingRefusal(1);
}

/**
 * POST /v1/me/checkout — open a Creem checkout for the signed-in account.
 *
 * Body: `{plan: "pro_monthly"|"pro_yearly", provider?: "creem", returnPath?: "/path/",
 * currency?: "USD"|"EUR"}` (no currency is "USD"). Answers `{ok: true, url}`
 * with the Creem page to send the buyer to; 409 `currency_unavailable` for a
 * currency with no product for that plan, 400 `invalid_currency` for any other.
 *
 * Refuses with 409 `{ok: false, reason: "subscription_open", provider}` while
 * the account already has an open subscription on any rail (license.js
 * `isOpenSubscription`, the same test `/v1/me`'s `billingRails` reads), and
 * names that rail so the page can send them to its Manage route instead. A
 * second subscription would charge every month beside the first: a renewal
 * being retried after the paid period charges again the day the card
 * recovers, and a first charge on its way is taken all the same (red team
 * rt2, money-3 and states-1). Creem's own route back from a failed renewal is
 * the old subscription: "If a retry succeeds, the subscription transitions
 * back to `active`", and "Customers can update their payment method through
 * the Customer Portal" (docs.creem.io, webhooks and Managing Subscriptions,
 * read 23 November 2026).
 * The price of the rule, stated: a subscriber who wants to change plan does it
 * on the provider's own pages (Creem's portal, or the upgrade Creem's API
 * offers the operator), not here.
 *
 * Before any call to Creem the request takes its account's one checkout
 * attempt (`takeCheckoutAttempt`, issue60), so presses that overlap (two tabs,
 * a double click, two isolates) make one payable checkout, not one each:
 * - 409 `checkout_pending` {retryAfter}: another request for this account is
 *   talking to Creem right now; nothing was asked of Creem;
 * - 200 with `resumed: true`: the account's open checkout for the same plan
 *   and currency, still payable at Creem, is handed back instead of a second;
 * - 409 `checkout_completing` {plan}: that checkout is paid or being paid,
 *   so nothing else is opened and the page waits for the webhook.
 * Read before the open-subscription check could see a webhook that had not
 * landed: the attempt row persists until it is superseded, swept or bound,
 * so the press after a payment finds it (`checkout_completing`, or once
 * bound, the subscription).
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps `{json, cors, now, fetchImpl, timeoutMs, requireSession, readJsonBody}`.
 * @returns {Promise<Response>} Response.
 */
export async function handleCreateCheckout(request, env, deps) {
  if (!creemCheckoutConfigured(env)) {
    return deps.json({ ok: false, reason: "checkout_unconfigured" }, 503, deps.cors);
  }
  const gate = await signedInWithinBudget(request, env, deps, "checkout", CHECKOUT_RATE_LIMIT);
  if (gate.refusal) {
    return gate.refusal;
  }
  const parsed = await deps.readJsonBody(request);
  const asked = parsed.ok ? checkoutRequest(parsed.body, env) : { reason: parsed.reason, status: 400 };
  if (asked.reason) {
    return deps.json({ ok: false, reason: asked.reason }, asked.status, deps.cors);
  }
  const open = await findOpenSubscription(env.DB, ledgerReader(env), gate.account.id);
  if (open) {
    return deps.json({ ok: false, reason: "subscription_open", provider: open.provider }, 409, deps.cors);
  }
  asked.body = checkoutBodyText(asked, gate.account);
  const taken = await takeCheckoutAttempt(env, deps, gate.account.id, asked, nowSec(deps.now));
  const outcome = taken.hold ? await openHeldCheckout(env, deps, gate.account, asked, taken.hold) : taken;
  return answerCheckout(deps, outcome, asked.plan);
}

/**
 * The Response for what became of a checkout request: the page to go to
 * (`resumed` when it is the account's checkout already open), a refusal with
 * its reason, or Creem's failure.
 * @param {Object} deps `{json, cors}`.
 * @param {Object} outcome `{url}`, `{resume}`, `{refuse}` or `{fail, label}`.
 * @param {string} plan The plan asked for.
 * @returns {Response} Response.
 */
function answerCheckout(deps, outcome, plan) {
  if (outcome.url) {
    return deps.json({ ok: true, url: outcome.url, plan, provider: "creem" }, 200, deps.cors);
  }
  if (outcome.resume) {
    return deps.json({ ok: true, url: outcome.resume.url, plan: outcome.resume.plan, provider: "creem", resumed: true }, 200, deps.cors);
  }
  if (outcome.refuse) {
    const { status, ...body } = outcome.refuse;
    return deps.json({ ok: false, ...body }, status, deps.cors);
  }
  return providerFailure(deps, outcome.fail, outcome.label || "checkout status");
}

/**
 * The Creem customer whose portal this account may open, or null: the newest
 * Creem licence the account may manage the billing of (payers.js
 * `payerLicencesNow`: proof it paid, never mere possession), whether or not it
 * holds that licence's Pro, since a payer who gave Pro away still manages
 * what they pay for. A licence the account only holds (linked by its id or
 * its checkout id, which a copy can do) gives Pro, never the payer's portal
 * (issue61).
 * @param {Object} env Worker env bindings.
 * @param {Object} account Signed-in account.
 * @param {number} at Unix seconds.
 * @returns {Promise<{customerId: string|null, providers: string[], heldOnly: string[]}>} The customer, every rail
 *   the account holds or pays on, and the Creem licences it holds with no authority over them.
 */
async function creemCustomerFor(env, account, at) {
  const mine = await payerLicencesNow(env, account, at);
  const providers = [];
  const heldOnly = [];
  let customerId = null;
  for (const licenseId of new Set([...(await listLinkedLicenses(env.DB, account.id)), ...mine])) {
    const record = await getEntitlement(ledgerReader(env), licenseId);
    if (!record || !record.provider) {
      continue;
    }
    providers.push(record.provider);
    const creemCustomer = record.provider === "creem" && typeof record.customerId === "string" && record.customerId;
    if (creemCustomer && mine.has(licenseId)) {
      customerId = customerId || creemCustomer;
    } else if (creemCustomer) {
      heldOnly.push(licenseId);
    }
  }
  return { customerId, providers: [...new Set(providers)], heldOnly };
}

/**
 * How a refused account gets to its billing. When the buyer address Creem
 * named for a licence it holds is its own but not yet proved (a Google
 * sign-in on a non-Gmail address): `email_code` where this worker can email a
 * sign-in code (one proves it), else `creem_own` (Creem's own sign-in with
 * that same address; telling them to sign in by code here would send them to
 * a sign-in that does not exist). Otherwise `creem_login`: the payer used
 * another address, someone else's or their own other one.
 * @param {Object} env Worker env bindings (DB).
 * @param {Object} account Account row.
 * @param {string[]} heldOnly Creem licences it holds without billing authority.
 * @returns {Promise<string>} The recovery to name.
 */
async function portalRecovery(env, account, heldOnly) {
  for (const licenseId of heldOnly) {
    if (await evidenceNames(env, account, licenseId)) {
      return emailConfigured(env) ? "email_code" : "creem_own";
    }
  }
  return "creem_login";
}

/**
 * POST /v1/me/billing-portal — the page a Creem subscriber cancels, changes
 * card or downloads invoices from.
 *
 * Peru's consumer code wants cancelling to be as easy as subscribing, and the
 * terms promise a management link in the Pro window; this is that link. A
 * subscriber on another rail is told which one (`provider`), because their
 * cancel route is on that rail's own pages and the page says where.
 *
 * Only the payer's account gets it (issue61): 403 `payer_unverified`
 * {recovery} for an account that holds a Creem licence it has not proved it
 * paid for, with no call to Creem at all (`portalRecovery` says which way in).
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps `{json, cors, now, fetchImpl, timeoutMs, requireSession}`.
 * @returns {Promise<Response>} Response.
 */
export async function handleBillingPortal(request, env, deps) {
  const gate = await signedInWithinBudget(request, env, deps, "portal", PORTAL_RATE_LIMIT);
  if (gate.refusal) {
    return gate.refusal;
  }
  const { customerId, providers, heldOnly } = await creemCustomerFor(env, gate.account, nowSec(deps.now));
  if (!customerId && heldOnly.length) {
    // The account holds a Creem licence without proof it paid for it.
    // Refused before Creem is asked anything.
    const recovery = await portalRecovery(env, gate.account, heldOnly);
    return deps.json({ ok: false, reason: "payer_unverified", providers, recovery }, 403, deps.cors);
  }
  if (!customerId) {
    return deps.json({ ok: false, reason: "no_portal", providers }, 404, deps.cors);
  }
  if (!creemPortalConfigured(env)) {
    return deps.json({ ok: false, reason: "portal_unconfigured", providers }, 503, deps.cors);
  }
  const answer = await callCreem(env, "/v1/customers/billing", { customer_id: customerId }, deps);
  if (!answer.ok) {
    return providerFailure(deps, answer, "portal");
  }
  const url = answer.body.customer_portal_link;
  if (!isCreemPageUrl(url)) {
    return providerFailure(deps, { status: answer.status, reason: "provider_error", body: null }, "portal answer");
  }
  return deps.json({ ok: true, url, provider: "creem" }, 200, deps.cors);
}

/**
 * Link a paid licence to the account that opened its checkout. Called from
 * the Creem webhook once the licence is recorded, and again for a duplicate
 * delivery, so a link that failed the first time is retried by Creem's own
 * retries.
 *
 * Opening the checkout is not on its own proof of who paid (issue61): the
 * page can be sent to anyone, and whoever pays it is Creem's customer, with
 * their card, invoices and address behind the portal. So the account becomes
 * the licence's payer only when the address Creem's signed event named as the
 * buyer (payers.js `payer_evidence`, kept by the webhook just before this,
 * first event wins) is the account's own, proved (`linkOpener`).
 * @param {Object} env Worker env bindings.
 * @param {{ref: string, checkoutId: string, licenseId: string}} input What the webhook carried.
 * @param {number} at Unix seconds.
 * @returns {Promise<{bound: boolean, payer?: boolean, reason?: string}>} Outcome; throws only when D1 does.
 */
export async function bindCheckoutRef(env, input, at) {
  if (!env.DB || !isCheckoutRef(input.ref) || !input.licenseId) {
    return { bound: false, reason: "nothing_to_bind" };
  }
  await ensureSchema(env.DB);
  const row = await env.DB
    .prepare(
      `SELECT r.account_id, r.checkout_id, a.email_normalized FROM checkout_refs r
       LEFT JOIN accounts a ON a.id = r.account_id WHERE r.ref = ?1`
    )
    .bind(input.ref)
    .first();
  if (!row) {
    return { bound: false, reason: "unknown_ref" };
  }
  if (!input.checkoutId || row.checkout_id !== input.checkoutId) {
    // Somebody else's checkout naming our reference: a payment link a buyer
    // wrote it into, or a copy. Not ours to bind.
    console.warn("creem checkout reference names another checkout; not bound");
    return { bound: false, reason: "checkout_mismatch" };
  }
  await noteSecondSubscription(env, row.account_id, input, at);
  const linked = await linkOpener(env, row, input, at);
  await env.DB.batch([
    env.DB
      .prepare("UPDATE checkout_refs SET license_id = ?2, bound_at = COALESCE(bound_at, ?3) WHERE ref = ?1")
      .bind(input.ref, input.licenseId, at),
    // The attempt is done: the next press finds the subscription it made.
    env.DB
      .prepare(
        `UPDATE checkout_attempts SET state = 'bound', lease = NULL, lease_until = NULL, updated_at = ?3
         WHERE account_id = ?1 AND ref = ?2`
      )
      .bind(row.account_id, input.ref, at)
  ]);
  return linked.ok ? { bound: true, payer: linked.payer } : { bound: false, reason: linked.reason };
}

/**
 * Give the account that opened a paid checkout its licence.
 * - Paid with the account's own address (exact, normalized, keyed), which the
 *   account has proved it receives mail at (payers.js `addressProven`): the
 *   payer (`claimAsPayer`, proof `checkout`), which also takes the licence
 *   back from any account that linked a copy first. An address not yet
 *   proved (a Google sign-in on a domain Google is not the authority for)
 *   gets Pro now and the billing once it is proved (`payerLicencesNow`):
 *   Creem may keep one customer per address, so the portal would show that
 *   address's other purchases too.
 * - Paid with another address (the page was sent to a parent, a friend, a
 *   company card): Pro for the account, first come as any link, and no
 *   billing authority. The buyer reaches the subscription where their own
 *   address does: Creem's sign-in by email, or this app signed in as them.
 * @param {Object} env Worker env bindings.
 * @param {{account_id: string, email_normalized: string|null}} row The checkout's account.
 * @param {{licenseId: string}} input What the webhook carried.
 * @param {number} at Unix seconds.
 * @returns {Promise<{ok: boolean, payer: boolean, reason?: string}>} Outcome.
 */
async function linkOpener(env, row, input, at) {
  const account = { id: row.account_id, email_normalized: row.email_normalized };
  if ((await evidenceNames(env, account, input.licenseId)) && (await addressProven(env.DB, account))) {
    return claimAsPayer(env.DB, { accountId: row.account_id, licenseId: input.licenseId, provider: "creem", proof: "checkout", at });
  }
  console.warn("creem checkout paid from another address, or from the account's own not yet proved; linked for Pro only, no billing authority");
  const linked = await linkLicense(env.DB, row.account_id, input.licenseId, "creem", at);
  return { ...linked, payer: false };
}

/**
 * A checkout of this account was paid while the account already pays for
 * another open subscription. The attempt row keeps presses to one payable
 * checkout at a time, so this is reachable only through a checkout the
 * account no longer tracks (one swept, or paid from a page kept from before
 * the attempt moved on). The payment is still linked: hiding a subscription
 * that charges would be worse. It is logged as an error and kept for the
 * operator to refund (`checkout_reviews`). Only subscriptions this account
 * pays for count: a licence it merely holds is somebody else's money.
 * @param {Object} env Worker env bindings.
 * @param {string} accountId Account id.
 * @param {{ref: string, licenseId: string}} input The binding.
 * @param {number} at Unix seconds.
 * @returns {Promise<void>}
 */
async function noteSecondSubscription(env, accountId, input, at) {
  let other = null;
  for (const licenseId of await payerLicences(env.DB, accountId)) {
    if (licenseId !== input.licenseId && isOpenSubscription(await getEntitlement(ledgerReader(env), licenseId))) {
      other = licenseId;
      break;
    }
  }
  if (!other) {
    return;
  }
  console.error("creem checkout paid while its account pays another open subscription; refund one");
  await env.DB
    .prepare(
      `INSERT INTO checkout_reviews (ref, account_id, license_id, other_license_id, kind, created_at)
       VALUES (?1, ?2, ?3, ?4, 'second_subscription', ?5) ON CONFLICT(ref) DO NOTHING`
    )
    .bind(input.ref, accountId, input.licenseId, other, at)
    .run();
}

/**
 * What a verified Creem `checkout.completed` says about its buyer: the
 * checkout's id (which names the licence) and the address the buyer paid
 * with, as Creem's signed event carries it on the checkout's customer. Null
 * for any other event, or a checkout with no id.
 * @param {Object} event Parsed, verified Creem event.
 * @returns {{checkoutId: string, email: string|null}|null}
 */
export function creemCheckoutPayer(event) {
  if (!event || event.eventType !== "checkout.completed" || !event.object || typeof event.object !== "object") {
    return null;
  }
  const object = event.object;
  const checkoutId = typeof object.id === "string" && object.id ? object.id : "";
  const customer = object.customer && typeof object.customer === "object" ? object.customer : null;
  const email = customer && typeof customer.email === "string" ? customer.email : null;
  return checkoutId ? { checkoutId, email } : null;
}

/**
 * Route the two paths this module answers, or null for any other. Tried
 * before the account router, which claims every `/v1/me` path.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {string} path Normalized path.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>|null} Response, or null when the path is not ours.
 */
export function routeCheckoutApi(request, env, path, deps) {
  const handler = path === "/v1/me/checkout" ? handleCreateCheckout
    : path === "/v1/me/billing-portal" ? handleBillingPortal
      : null;
  if (!handler) {
    return null;
  }
  if (request.method !== "POST") {
    return Promise.resolve(deps.json({ ok: false, reason: "method_not_allowed" }, 405, { ...deps.cors, allow: "POST" }));
  }
  if (!env.DB) {
    return Promise.resolve(deps.json({ ok: false, reason: "accounts_not_configured" }, 503, deps.cors));
  }
  return ensureSchema(env.DB).then(() => handler(request, env, deps));
}
