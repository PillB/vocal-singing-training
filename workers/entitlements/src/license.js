/**
 * License token minting and verification.
 *
 * Token format (compact JWS-like, three base64url parts joined by "."):
 *   header    {"alg":"ES256","typ":"VSL","kid":"<LICENSE_KEY_ID>"}
 *   payload   {"iss","sub","aud","plan","status","provider","iat","exp","periodEnd"}
 *   signature ECDSA P-256 / SHA-256 over ASCII `header.payload`,
 *             raw IEEE-P1363 64-byte output, base64url, no padding.
 *
 * Nothing in this module reads process/global secrets: everything comes from
 * the `env` object that the Worker (or a test) passes in.
 */

"use strict";

/** Issuer claim baked into every token. */
export const TOKEN_ISSUER = "vocal-studio-entitlements";

/** Token `typ` header value. */
export const TOKEN_TYPE = "VSL";

/** Default token lifetime when LICENSE_TTL_SECONDS is unset (72h). */
export const DEFAULT_TTL_SECONDS = 259200;

/** Hard bounds so a typo in env cannot mint a decade-long token. */
const MIN_TTL_SECONDS = 60;
const MAX_TTL_SECONDS = 2592000;

/** Plan ids this worker is willing to issue. */
export const PLAN_IDS = ["pro_monthly", "pro_yearly"];

/**
 * Entitlement status values.
 * "pending" means a checkout completed but the money has not arrived yet
 * (delayed payment methods); it never entitles, and the routes answer 202 so
 * the browser keeps polling.
 * "suspended" means a subscription that stopped paying without being
 * cancelled (Stripe "unpaid" or "paused"); it never entitles either, and the
 * routes answer 402 (see isSuspended): nothing is on its way, but a payment
 * can still bring it back.
 */
export const STATUS_IDS = ["active", "past_due", "canceled", "pending", "suspended"];

/**
 * How long one paid interval lasts, used to give payment-only records (no
 * subscription lifecycle to follow) an enforceable period end.
 * Monthly gets 31 days so a 31-day month never expires early. Yearly gets 365
 * days, and periodEndForPlan runs it to the same date next year when that is
 * later, so a year that spans 29 February (366 days) never expires early.
 */
export const PLAN_INTERVAL_SECONDS = {
  pro_monthly: 2678400,
  pro_yearly: 31536000
};

/**
 * Period end for a single charge: when it was paid plus one plan interval. A
 * yearly charge runs at least to the same date and time next year (a charge
 * on 29 February, to 1 March).
 * @param {string} plan Plan id.
 * @param {number} chargedAt Unix seconds the charge was approved.
 * @returns {number|null} Unix seconds, or null when either input is unusable.
 */
export function periodEndForPlan(plan, chargedAt) {
  const interval = PLAN_INTERVAL_SECONDS[plan];
  if (!interval || !Number.isFinite(chargedAt)) {
    return null;
  }
  const start = Math.floor(chargedAt);
  if (plan !== "pro_yearly") {
    return start + interval;
  }
  const date = new Date(start * 1000);
  date.setUTCMonth(date.getUTCMonth() + 12);
  const nextYear = Math.floor(date.getTime() / 1000);
  // A time past what a Date can hold has no calendar: count the interval.
  return Number.isFinite(nextYear) ? Math.max(start + interval, nextYear) : start + interval;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Module-scope key cache, keyed by the base64 PKCS#8 material so a redeploy or
 * a key rotation inside the same isolate cannot serve a stale key.
 * @type {Map<string, Promise<{privateKey: CryptoKey, publicKey: CryptoKey, publicJwk: Object}>>}
 */
const keyCache = new Map();

/**
 * Encode bytes as unpadded base64url.
 * @param {Uint8Array|ArrayBuffer} input Raw bytes.
 * @returns {string} base64url text.
 */
export function bytesToBase64Url(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Decode unpadded (or padded) base64url text into bytes.
 * @param {string} value base64url text.
 * @returns {Uint8Array} Raw bytes.
 */
export function base64UrlToBytes(value) {
  const normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Decode standard base64 (with or without padding/whitespace) into bytes.
 * @param {string} value base64 text.
 * @returns {Uint8Array} Raw bytes.
 */
export function base64ToBytes(value) {
  const cleaned = String(value).replace(/\s+/g, "");
  return base64UrlToBytes(cleaned);
}

/**
 * Encode a UTF-8 string as unpadded base64url.
 * @param {string} value Text to encode.
 * @returns {string} base64url text.
 */
export function stringToBase64Url(value) {
  return bytesToBase64Url(textEncoder.encode(value));
}

/**
 * Decode unpadded base64url text back into a UTF-8 string.
 * @param {string} value base64url text.
 * @returns {string} Decoded text.
 */
export function base64UrlToString(value) {
  return textDecoder.decode(base64UrlToBytes(value));
}

/**
 * Mint an opaque license id: 32 random bytes as base64url.
 * Doubles as the bearer "license key" the browser stores.
 * @returns {string} 43-character base64url id.
 */
export function generateLicenseId() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/**
 * The key license ids are derived under: `LICENSE_ID_KEY` when it is set,
 * otherwise one derived from the signing key, so any deploy that can sell Pro
 * can also agree with itself without a salt anybody could read in this
 * repository. (`events.js` derives its address key the same way.)
 *
 * Rotating the signing key changes what a NEW license id would be derived as.
 * It cannot orphan an existing one: a license is found through its indexes
 * first, and derivation is only what two writers who find nothing agree on.
 * Set `LICENSE_ID_KEY` to pin it across a rotation.
 * @param {Object} env Worker env bindings.
 * @returns {string} Key, or "" when neither secret exists.
 */
export function licenseIdSecret(env) {
  const own = env && typeof env.LICENSE_ID_KEY === "string" ? env.LICENSE_ID_KEY.trim() : "";
  if (own) {
    return own;
  }
  const signing = env && typeof env.LICENSE_PRIVATE_KEY_PKCS8_B64 === "string"
    ? env.LICENSE_PRIVATE_KEY_PKCS8_B64.trim()
    : "";
  return signing ? `license-id:${signing}` : "";
}

/**
 * The license id for a thing the provider will keep naming.
 *
 * Two webhooks for a brand-new customer, processed at the same moment, each
 * look for a license, each find none — KV has no compare-and-swap and is
 * eventually consistent — and each used to mint a random id. The claim index
 * then pointed at one record and the subscription index at the other, so the
 * copy the customer holds never heard of a renewal or a cancellation (QA round
 * 4, QA-W-01). Deriving the id from the subscription (or the one-off payment)
 * it belongs to means writers who cannot see each other still agree, with no
 * registry and no extra read.
 *
 * It is an HMAC, not a hash, so the id tells nobody what it was derived from:
 * it travels in a signed token and in the browser's storage, and a Stripe
 * subscription id is not something to publish.
 * @param {string} secret Key from `licenseIdSecret`.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} key The provider id this license belongs to.
 * @returns {Promise<string|null>} A 43-character id, or null when it cannot be
 *   derived (no secret, or nothing to derive from).
 */
export async function deriveLicenseId(secret, provider, key) {
  if (!secret || typeof provider !== "string" || !provider || typeof key !== "string" || !key) {
    return null;
  }
  const mac = await crypto.subtle.sign(
    "HMAC",
    await crypto.subtle.importKey("raw", textEncoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
    textEncoder.encode(`license-id:v1:${provider}:${key}`)
  );
  return bytesToBase64Url(new Uint8Array(mac));
}

/**
 * True when a string looks like a license id we could have minted.
 * @param {unknown} value Candidate id.
 * @returns {boolean} Whether the shape is plausible.
 */
export function isLicenseIdShape(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

/**
 * Resolve the configured token lifetime in seconds.
 * @param {Object} env Worker env bindings.
 * @returns {number} Clamped TTL in seconds.
 */
export function resolveTtlSeconds(env) {
  const raw = Number.parseInt(String(env && env.LICENSE_TTL_SECONDS), 10);
  if (!Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_TTL_SECONDS;
  }
  return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, raw));
}

/**
 * Resolve the key id advertised in the token header and the JWKS.
 * @param {Object} env Worker env bindings.
 * @returns {string} Key id.
 */
export function resolveKeyId(env) {
  const raw = env && typeof env.LICENSE_KEY_ID === "string" ? env.LICENSE_KEY_ID.trim() : "";
  return raw || "k1";
}

/**
 * Import (and cache) the signing key material configured in env.
 * Derives the matching public key/JWK from the private key, so there is only
 * ever one secret to rotate.
 * @param {Object} env Worker env bindings (needs LICENSE_PRIVATE_KEY_PKCS8_B64).
 * @returns {Promise<{privateKey: CryptoKey, publicKey: CryptoKey, publicJwk: Object}>} Key bundle.
 */
export function importLicenseKeys(env) {
  const material = env && typeof env.LICENSE_PRIVATE_KEY_PKCS8_B64 === "string"
    ? env.LICENSE_PRIVATE_KEY_PKCS8_B64.trim()
    : "";
  if (!material) {
    return Promise.reject(new Error("LICENSE_PRIVATE_KEY_PKCS8_B64 is not configured"));
  }
  const cached = keyCache.get(material);
  if (cached) {
    return cached;
  }
  const pending = (async () => {
    const pkcs8 = base64ToBytes(material);
    const privateKey = await crypto.subtle.importKey(
      "pkcs8",
      pkcs8,
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign"]
    );
    const privateJwk = await crypto.subtle.exportKey("jwk", privateKey);
    const publicJwk = {
      kty: "EC",
      crv: "P-256",
      x: privateJwk.x,
      y: privateJwk.y,
      ext: true,
      key_ops: ["verify"]
    };
    const publicKey = await crypto.subtle.importKey(
      "jwk",
      publicJwk,
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["verify"]
    );
    return { privateKey, publicKey, publicJwk };
  })();
  keyCache.set(material, pending);
  pending.catch(() => keyCache.delete(material));
  return pending;
}

/**
 * Build the JWKS document served at GET /v1/jwks.
 * @param {Object} env Worker env bindings.
 * @returns {Promise<{keys: Object[]}>} JWK set including kid/alg/use.
 */
export async function buildJwks(env) {
  const { publicJwk } = await importLicenseKeys(env);
  return {
    keys: [
      {
        kty: publicJwk.kty,
        crv: publicJwk.crv,
        x: publicJwk.x,
        y: publicJwk.y,
        alg: "ES256",
        use: "sig",
        kid: resolveKeyId(env),
        key_ops: ["verify"]
      }
    ]
  };
}

/**
 * Compute the token expiry for an entitlement.
 *
 * A token never outlives the period that was actually paid for, whatever the
 * status: that is what stops a one-off payment (no subscription lifecycle to
 * follow) from becoming lifetime Pro. A renewal moves `periodEnd` forward and
 * the next token follows it.
 *
 * @param {Object} entitlement Stored entitlement record.
 * @param {number} issuedAt Unix seconds.
 * @param {number} ttlSeconds Configured lifetime.
 * @returns {number} Unix seconds.
 */
export function computeExpiry(entitlement, issuedAt, ttlSeconds) {
  const exp = issuedAt + ttlSeconds;
  const periodEnd = entitlement && Number.isFinite(entitlement.periodEnd) ? entitlement.periodEnd : null;
  if (periodEnd !== null && periodEnd < exp) {
    return periodEnd;
  }
  return exp;
}

/**
 * True when an entitlement still deserves a token.
 *
 * Rules, in order:
 *   - an unknown status, "pending" (money not in yet) or "suspended" (a
 *     subscription that stopped paying) never entitles;
 *   - a license recorded unpaid (`paid: false`) never entitles until a
 *     payment is confirmed, whatever status the provider reports since;
 *     records stored before `paid` existed have none and go by status alone;
 *   - a known period end that has passed never entitles, whatever the status —
 *     access stops at the end of what was paid for until a renewal moves it;
 *   - "canceled" needs a future period end, so it stops at once when we have
 *     no period to run out.
 *
 * @param {Object} entitlement Stored entitlement record.
 * @param {number} nowSeconds Unix seconds.
 * @returns {boolean} Whether a token may be issued.
 */
export function isTokenIssuable(entitlement, nowSeconds) {
  if (!entitlement || typeof entitlement !== "object") {
    return false;
  }
  if (!STATUS_IDS.includes(entitlement.status)
    || entitlement.status === "pending"
    || entitlement.status === "suspended") {
    return false;
  }
  if (entitlement.paid === false) {
    return false;
  }
  const periodEnd = Number.isFinite(entitlement.periodEnd) ? entitlement.periodEnd : null;
  if (periodEnd !== null && periodEnd <= nowSeconds) {
    return false;
  }
  if (entitlement.status === "canceled") {
    return periodEnd !== null;
  }
  return true;
}

/**
 * What a subscription's dated payment facts say about it at `at` (VG-100):
 * "open" when it was last said to be owing (a renewal that failed, a
 * subscription said past due, unpaid, paused or still waiting for its first
 * payment, another invoice that failed while it already owed: `owingAt`) at
 * or before then and has neither been paid at or after that nor said to be
 * active after it by then; "cleared" when it has; null when nothing owing is
 * known by then.
 *
 * The facts are a log (`dunningFacts`, store.js `noteDunning`), not one
 * latest time of each kind, because they are processed in any order: kept as
 * the latest only, a decline after a cancellation, processed before it,
 * hid the failed renewal before it (VG-122). Reading only the facts at or
 * before `at` is what makes the answer the same in every order: a payment
 * made after a deletion, processed before it, does not clear the debt the
 * deletion ended.
 *
 * A payment in the same second as the debt clears it, and an "active" in the
 * same second does not. Money taken is the stronger fact; Stripe sends a
 * renewal's subscription, still active, before the attempt that fails.
 * @param {Object} entitlement Stored entitlement record.
 * @param {number} at Unix seconds.
 * @returns {"open"|"cleared"|null}
 */
export function dunningStateAt(entitlement, at) {
  if (!entitlement || !Array.isArray(entitlement.dunningFacts) || !Number.isFinite(at)) {
    return null;
  }
  const known = entitlement.dunningFacts.filter((fact) => Array.isArray(fact) && fact[0] <= at);
  let owedAt = null;
  for (const [t, kind] of known) {
    if ((kind === "owed" || (kind === "owedIfOwing" && owingAt(known, t))) && !(owedAt >= t)) {
      owedAt = t;
    }
  }
  if (owedAt === null) {
    return null;
  }
  const cleared = known.some(([t, kind]) => (kind === "paid" && t >= owedAt) || (kind === "active" && t > owedAt));
  return cleared ? "cleared" : "open";
}

/**
 * Whether the subscription was owing at `t` by its debts and returns to
 * active, later payments aside: the latest debt at or before `t` with no
 * "active" strictly after it and no payment in its own second. A Stripe plan
 * change's invoice that failed is a debt only then (`owedIfOwing`): a
 * paid-up subscription whose plan change failed is left with a pending
 * update and stays paid up, while one already past due stays past due
 * through the next failed attempt, which comes with no subscription event,
 * even after an older invoice is paid.
 *
 * A payment in the debt's own second ends it, as in `dunningStateAt`: a card
 * checkout's subscription is created `incomplete`, paid and made active in
 * one second, and that debt is no debt at all. Without this, its whole first
 * period read as owing until some later event said active.
 * @param {Array} facts Dated facts known at the time asked about.
 * @param {number} t Unix seconds.
 * @returns {boolean}
 */
function owingAt(facts, t) {
  let owed = null;
  let active = null;
  for (const [ft, kind] of facts) {
    if (ft <= t && kind === "owed" && !(owed >= ft)) {
      owed = ft;
    } else if (ft <= t && kind === "active" && !(active >= ft)) {
      active = ft;
    }
  }
  return owed !== null && !(active > owed) && !facts.some(([ft, kind]) => kind === "paid" && ft === owed);
}

/**
 * True while a license waits for money that has not arrived yet, so the routes
 * answer 202 and the browser keeps polling instead of giving up on a 403.
 * That is a "pending" record, or one the provider already treats as live (a
 * subscription can turn active while a delayed payment is still settling)
 * whose payment has not been confirmed. A payment that failed is not on its
 * way, whatever status a later event left the record in, and neither is a
 * Mercado Pago subscription whose first charge was turned down or whose money
 * went back: that is a refusal Mercado Pago may still undo by charging again
 * (402, see `isSuspended`), and told "about an hour" the buyer would wait for
 * a card that keeps failing (VG-84 review).
 * @param {Object} entitlement Stored entitlement record.
 * @returns {boolean} Whether the payment is still expected.
 */
export function isAwaitingPayment(entitlement) {
  if (!entitlement || typeof entitlement !== "object") {
    return false;
  }
  if (entitlement.paymentFailed === true && entitlement.paid !== true) {
    return false;
  }
  if (entitlement.status === "pending") {
    return true;
  }
  return entitlement.paid === false
    && (entitlement.status === "active" || entitlement.status === "past_due")
    && !(entitlement.provider === "mercadopago"
      && (declinedSinceLastCharge(entitlement) || Number.isFinite(entitlement.reversedAt)));
}

/**
 * True while a licence is a subscription its provider has not ended: one that
 * can still charge a card (a renewal on schedule, a renewal being retried
 * after the paid period, a first charge on its way) or be resumed. Whether it
 * gives Pro right now does not matter: a renewal being retried after the paid
 * period gives none and still charges.
 *
 * It is the one test of "open" behind both answers that depend on it:
 * `/v1/me/checkout` refuses a second checkout for an account that has one
 * (two subscriptions would both charge every month), and `/v1/me` names its
 * rail in `billingRails` (through `isManagedSubscription` below) so the page
 * can offer "Manage or cancel".
 *
 * Open means all four:
 *   - a subscription id: a one-off payment (Mercado Pago Checkout Pro, a
 *     payment link) has none, and nothing ever charges it again;
 *   - not "canceled": the provider ended it. Creem: "the subscription status
 *     will be terminal only when status is changed to `canceled`"
 *     (docs.creem.io/code/webhooks, read 23 November 2026);
 *   - not "pending": a Mercado Pago preapproval nobody authorized has no card
 *     behind it, so nothing will be charged;
 *   - no `endedAt`: a deletion on record (Stripe's, or Creem's cancellation).
 * @param {Object} entitlement Stored entitlement record.
 * @returns {boolean} Whether the subscription is still open.
 */
export function isOpenSubscription(entitlement) {
  if (!entitlement || typeof entitlement !== "object" || !entitlement.provider || !entitlement.subscriptionId) {
    return false;
  }
  return entitlement.status !== "canceled"
    && entitlement.status !== "pending"
    && !Number.isFinite(entitlement.endedAt);
}

/**
 * True when `/v1/me` should name a licence's rail in `billingRails`: an open
 * subscription (`isOpenSubscription`) that is not still waiting for its money.
 * The page reads a rail there, while Pro is off, as "your subscription is
 * still open, but Pro is off: usually a payment that didn't go through". A
 * subscription whose first charge is on its way (`isAwaitingPayment`: a
 * Mercado Pago one is charged about an hour after it is authorized) has not
 * lapsed, so it is left out. It still counts as open for the checkout guard,
 * because that charge will be taken and a second checkout would be another.
 * @param {Object} entitlement Stored entitlement record.
 * @returns {boolean} Whether the page should offer it for managing.
 */
export function isManagedSubscription(entitlement) {
  return isOpenSubscription(entitlement) && !isAwaitingPayment(entitlement);
}

/**
 * True when a license is refused now but a later payment on the same
 * subscription can entitle it again, so the routes answer 402
 * `{reason:"suspended"}` rather than 403 `{reason:"inactive"}`. The site's
 * client forgets a license it is answered 403 for, and a browser with no
 * account then never asks for it again, so 403 is kept for what no payment
 * can undo. Suspended means, on a subscription that has not been deleted:
 *   - status "suspended": it stopped paying without being cancelled (Stripe
 *     "unpaid" or "paused"), and paying the open invoice or resuming it
 *     makes it active again;
 *   - status "past_due": a renewal in dunning whose paid period is over.
 *     The provider is still retrying the card, and when a retry goes through
 *     Pro comes back. (A Stripe subscription in past_due has its period
 *     rolled forward and keeps Pro until that period is over, so it gets
 *     this answer only after that.) Creem
 *     reports exactly this with `subscription.expired` ("Payment retries can
 *     happen at this stage", docs.creem.io/code/webhooks, read 23 November
 *     2026), and a buyer who paid without an account has only this browser's
 *     licence id to get Pro back with (red team rt2, truth-1);
 *   - a payment that failed with nothing paid since (a delayed payment method
 *     that did not clear): the subscription's invoice can still be paid;
 *   - an "active" one whose period a refund ended while a later period, not
 *     yet known to be paid, was already on record (`awaitsLaterPayment`):
 *     that period's own payment gives it back;
 *   - a Mercado Pago subscription still authorized, whatever ended its
 *     period: the paid interval running out before the next charge is
 *     processed, a charge turned down, or a charge's money going back (a
 *     refund, a chargeback). Mercado Pago charges an authorized subscription
 *     again (it retries a declined instalment and goes on generating the next
 *     ones) until it cancels it, which arrives as its own notice. Its renewal
 *     can be processed after the paid interval ends, and answered 403 then,
 *     a paying subscriber's browser forgot its license at the renewal (VG-84
 *     review).
 *   - a Creem subscription that still reads "active" and was not set to
 *     cancel, whose period is over: its renewal has not been paid yet. A
 *     renewal that failed reads "active" from its period end until Creem's
 *     daily check sends `subscription.expired` ("Creem checks once a day for
 *     subscriptions whose `current_period_end_date` fell on the previous
 *     day"), and any other event in the retry period carries the same
 *     "active" snapshot ("Status remains 'active' during retry period"). It
 *     answered 403 there, and a buyer who paid without an account, whose
 *     browser asked in that window, lost the licence id they get Pro back
 *     with when the retry goes through (found reviewing the merge,
 *     2026-11-23). A cancellation the customer scheduled reads "active" too
 *     until `subscription.canceled` arrives, and no payment undoes it, so the
 *     record keeps `cancelScheduled` from Creem's own `scheduled_cancel` (or
 *     an "active" snapshot carrying `canceled_at`) and that one is refused,
 *     as is a period a refund or a chargeback ended.
 *   - a subscription that still reads "active", whose period is over, with
 *     a renewal that failed and was not paid since (`dunningStateAt`): the
 *     failed invoice was heard and the subscription's own `past_due` was
 *     not yet. Stripe retries it as it would a `past_due` one. Since a
 *     failed invoice is money, not a status (VG-103), this record read as a
 *     period that simply ran out and answered 403 (red team of VG-103,
 *     QA-W-07's shape).
 * Never a one-off payment (nothing charges it again), a deleted Stripe
 * subscription, a paused or cancelled Mercado Pago one, a Creem one set to
 * cancel with no debt open (with one open, a retry may still be paid, so it
 * is 402 by the clause above), or a Stripe period that ran out while the
 * subscription still reads "active" and nothing failed.
 * @param {Object} entitlement Stored entitlement record.
 * @param {number} nowSeconds Unix seconds.
 * @returns {boolean} Whether the refusal can still be undone by a payment.
 */
export function isSuspended(entitlement, nowSeconds) {
  if (!entitlement || typeof entitlement !== "object" || !entitlement.subscriptionId
    || Number.isFinite(entitlement.endedAt) || isTokenIssuable(entitlement, nowSeconds)) {
    return false;
  }
  if (entitlement.status === "suspended" || entitlement.status === "past_due") {
    return true;
  }
  if (entitlement.paymentFailed === true && entitlement.paid !== true) {
    return true;
  }
  return entitlement.status === "active"
    && (chargedAgainByItself(entitlement) || awaitsLaterPayment(entitlement) || dunningStateAt(entitlement, nowSeconds) === "open");
}

/**
 * Whether a refund ended a period that ran past what its payment bought, with
 * the later period's own payment not yet known (store.js `endPeriodAtReversal`
 * keeps that period as `periodEndIfPaid`): the switch to yearly whose invoice
 * is processed after the refund of month one, a renewal's. That payment
 * gives the period back when it comes, so the refusal is 402, not a 403 on
 * which the browser forgets its licence.
 * @param {Object} entitlement Stored entitlement record (not deleted).
 * @returns {boolean}
 */
function awaitsLaterPayment(entitlement) {
  return Number.isFinite(entitlement.periodEndIfPaid) && entitlement.periodEndIfPaid > entitlement.periodEnd;
}

/**
 * Whether the provider of a subscription that still reads "active" goes on
 * charging it by itself: a Mercado Pago one until Mercado Pago cancels it, a
 * Creem one unless the customer set it to cancel or its period was ended by
 * money going back (a refund or a chargeback caps the period at the
 * reversal, `endReversedPeriod`; nothing says Creem charges that card again).
 * @param {Object} entitlement Stored entitlement record.
 * @returns {boolean}
 */
function chargedAgainByItself(entitlement) {
  if (entitlement.provider === "mercadopago") {
    return true;
  }
  const at = periodMoneyBackAt(entitlement);
  const endedByReversal = Number.isFinite(at) && entitlement.periodEnd <= at;
  return entitlement.provider === "creem" && entitlement.cancelScheduled !== true && !endedByReversal;
}

/**
 * When the money of the payment that bought the period went back, as the
 * record knows it: from its list of reversed payments (store.js
 * `mergeReversedPayments`), or from the reversal it holds when that names
 * the same payment or a payment the record never heard (`heardPayment`). A
 * record that names no payment for its period has only the reversal it
 * holds. A chargeback of an older Creem month takes that
 * slot with the latest charge's time (creem.js `reverseLatestCharge`), and
 * read alone it ended a month another payment bought: 403, which a browser
 * reads as a lost licence, while month three's charge was still due (VG-134).
 * @param {Object} entitlement Stored entitlement record.
 * @returns {number|null|undefined} Unix seconds, or none.
 */
function periodMoneyBackAt(entitlement) {
  const buyer = entitlement.periodPaymentId;
  if (typeof buyer !== "string" || !buyer) {
    return entitlement.reversedAt;
  }
  const listed = entitlement.reversedPayments && typeof entitlement.reversedPayments === "object" ? entitlement.reversedPayments[buyer] : undefined;
  if (Number.isFinite(listed)) {
    return listed;
  }
  const reversed = entitlement.reversedPaymentId;
  if (reversed === buyer || !heardPayment(entitlement, reversed)) {
    return entitlement.reversedAt;
  }
  return null;
}

/**
 * Whether the record's log holds a payment by `paymentId`: a payment the
 * worker processed. The reversal the record holds that names another payment
 * than the period's buyer is an older month's only when that payment was
 * heard. One never heard (its `subscription.paid` lost after Creem's day of
 * retries) may be the newest charge, and read as an older month's it left a
 * chargeback of month two, with month two's notice lost, at 402 waiting for
 * a renewal, where the same money with that notice processed answers 403
 * (round 8's red team). So is a reversal that names no payment, as the
 * store's arithmetic reads it. Creem's reversal names the transaction's own
 * period (`period_end`), which would answer this without the log; that route
 * is in the registry (VG-137).
 * @param {Object} entitlement Stored entitlement record.
 * @param {unknown} paymentId The payment the reversal names.
 * @returns {boolean}
 */
function heardPayment(entitlement, paymentId) {
  const facts = Array.isArray(entitlement.dunningFacts) ? entitlement.dunningFacts : [];
  return typeof paymentId === "string" && paymentId !== ""
    && facts.some((fact) => Array.isArray(fact) && fact[1] === "paid" && fact[3] === paymentId);
}

/**
 * True when a refused Mercado Pago subscription is off because a charge was
 * turned down and none has gone through since, so the routes say "declined"
 * rather than "suspended" and the buyer can be told to check the card,
 * rather than to wait. Only meaningful for a record `isSuspended` holds.
 * @param {Object} entitlement Stored entitlement record.
 * @returns {boolean} Whether the refusal is an outstanding decline.
 */
export function isDeclined(entitlement) {
  return Boolean(entitlement) && entitlement.provider === "mercadopago"
    && entitlement.status === "active" && declinedSinceLastCharge(entitlement);
}

/**
 * Whether a charge was turned down after the latest one that went through,
 * or with none ever through. A charge and a decline dated the same instant
 * are the same invoice turned down and then collected on its debit date: the
 * charge counts as since.
 * @param {Object} entitlement Stored entitlement record.
 * @returns {boolean} Whether a decline is outstanding.
 */
function declinedSinceLastCharge(entitlement) {
  return Number.isFinite(entitlement.declinedAt) && !(entitlement.chargedAt >= entitlement.declinedAt);
}

/**
 * Build the token payload for an entitlement.
 * @param {Object} entitlement Stored entitlement record.
 * @param {Object} env Worker env bindings.
 * @param {number} nowSeconds Unix seconds.
 * @returns {Object} Payload object in the documented claim order.
 */
export function buildTokenPayload(entitlement, env, nowSeconds) {
  const issuedAt = Math.floor(nowSeconds);
  const periodEnd = Number.isFinite(entitlement.periodEnd) ? Math.floor(entitlement.periodEnd) : null;
  return {
    iss: TOKEN_ISSUER,
    sub: entitlement.licenseId,
    aud: (env && env.SITE_ORIGIN) || "",
    plan: entitlement.plan,
    status: entitlement.status,
    provider: entitlement.provider,
    iat: issuedAt,
    exp: computeExpiry({ ...entitlement, periodEnd }, issuedAt, resolveTtlSeconds(env)),
    periodEnd
  };
}

/**
 * Sign an arbitrary payload object into the compact token format.
 * @param {Object} payload Claim set.
 * @param {Object} env Worker env bindings.
 * @returns {Promise<string>} `header.payload.signature`.
 */
export async function signPayload(payload, env) {
  const { privateKey } = await importLicenseKeys(env);
  const header = { alg: "ES256", typ: TOKEN_TYPE, kid: resolveKeyId(env) };
  const signingInput = `${stringToBase64Url(JSON.stringify(header))}.${stringToBase64Url(JSON.stringify(payload))}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    textEncoder.encode(signingInput)
  );
  return `${signingInput}.${bytesToBase64Url(signature)}`;
}

/**
 * Mint a license token for a stored entitlement.
 * @param {Object} entitlement Stored entitlement record.
 * @param {Object} env Worker env bindings.
 * @param {number} [nowSeconds] Unix seconds (defaults to the clock).
 * @returns {Promise<{token: string, payload: Object}>} Token and its payload.
 */
export async function createLicenseToken(entitlement, env, nowSeconds) {
  const now = Number.isFinite(nowSeconds) ? nowSeconds : Math.floor(Date.now() / 1000);
  const payload = buildTokenPayload(entitlement, env, now);
  const token = await signPayload(payload, env);
  return { token, payload };
}

/**
 * Verify a license token against the configured key pair.
 * Used by the test-suite and by any server-side re-check; the browser runs the
 * same algorithm against the published JWK.
 * @param {string} token Compact token.
 * @param {Object} env Worker env bindings.
 * @param {{now?: number, audience?: string, issuer?: string}} [options] Verification options.
 * @returns {Promise<{valid: boolean, reason?: string, header?: Object, payload?: Object}>} Result.
 */
export async function verifyLicenseToken(token, env, options) {
  const opts = options || {};
  const now = Number.isFinite(opts.now) ? opts.now : Math.floor(Date.now() / 1000);
  if (typeof token !== "string" || token.length === 0) {
    return { valid: false, reason: "missing_token" };
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { valid: false, reason: "malformed" };
  }
  let header;
  let payload;
  try {
    header = JSON.parse(base64UrlToString(parts[0]));
    payload = JSON.parse(base64UrlToString(parts[1]));
  } catch {
    return { valid: false, reason: "malformed" };
  }
  if (!header || header.alg !== "ES256" || header.typ !== TOKEN_TYPE) {
    return { valid: false, reason: "bad_header" };
  }
  let signatureBytes;
  try {
    signatureBytes = base64UrlToBytes(parts[2]);
  } catch {
    return { valid: false, reason: "malformed" };
  }
  if (signatureBytes.length !== 64) {
    return { valid: false, reason: "bad_signature_length" };
  }
  const { publicKey } = await importLicenseKeys(env);
  const verified = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    signatureBytes,
    textEncoder.encode(`${parts[0]}.${parts[1]}`)
  );
  if (!verified) {
    return { valid: false, reason: "bad_signature" };
  }
  const expectedIssuer = opts.issuer || TOKEN_ISSUER;
  if (payload.iss !== expectedIssuer) {
    return { valid: false, reason: "bad_issuer" };
  }
  const expectedAudience = opts.audience !== undefined ? opts.audience : (env && env.SITE_ORIGIN);
  if (expectedAudience && payload.aud !== expectedAudience) {
    return { valid: false, reason: "bad_audience" };
  }
  if (!Number.isFinite(payload.exp) || payload.exp <= now) {
    return { valid: false, reason: "expired" };
  }
  if (Number.isFinite(payload.iat) && payload.iat > now + 300) {
    return { valid: false, reason: "issued_in_future" };
  }
  return { valid: true, header, payload };
}

/**
 * Reset the module-scope key cache. Test-only helper.
 * @returns {void}
 */
export function clearKeyCache() {
  keyCache.clear();
}

/**
 * HMAC-SHA256 a message with a UTF-8 secret and return lowercase hex.
 * Shared by both webhook signature verifiers.
 * @param {string} secret Shared secret (never logged).
 * @param {string} message Message to sign.
 * @returns {Promise<string>} Lowercase hex digest.
 */
export async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, textEncoder.encode(message));
  const bytes = new Uint8Array(mac);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Length-aware constant-time string comparison (ASCII/hex inputs).
 * @param {string} a First value.
 * @param {string} b Second value.
 * @returns {boolean} Whether the values match.
 */
export function timingSafeEqual(a, b) {
  const left = typeof a === "string" ? a : "";
  const right = typeof b === "string" ? b : "";
  let diff = left.length ^ right.length;
  const max = Math.max(left.length, right.length);
  for (let i = 0; i < max; i += 1) {
    diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return diff === 0;
}
