/**
 * Creem webhook support: signature verification and event -> entitlement mapping.
 *
 * Creem is a merchant of record: it sells to the customer in its own name,
 * handles the tax, and pays us. That is why it is the international rail here
 * and Stripe is not. A Peru-registered seller cannot be a Stripe merchant
 * (checked against stripe.com/global on 2026-11-03: Peru is not a supported
 * country), and a merchant of record needs no company in the customer's
 * country. Mercado Pago stays the Peruvian and Latin American rail, where it
 * takes the local methods Creem does not.
 *
 * No npm package: the signature check below is the documented scheme from
 * docs.creem.io implemented with WebCrypto HMAC-SHA256, and every field name
 * was read off docs.creem.io/code/webhooks on 2026-11-03 rather than
 * remembered, because each one decides whether somebody keeps what they paid
 * for.
 *
 * Everything here is a pure function over (rawBody, headers, env) so the test
 * suite can exercise it without a Workers runtime, as with stripe.js.
 *
 * Three things differ from Stripe enough to be worth stating:
 *
 * - **The signature carries no timestamp.** It is the HMAC-SHA256 of the raw
 *   body with the webhook secret, hex, in `creem-signature`, and nothing else.
 *   There is no replay window to enforce, so a captured body stays valid for
 *   ever and the `event:` marker is the whole of the replay defence. What
 *   makes that enough is that nothing here lengthens a period from *now*:
 *   every instant an update carries is read out of the body, so a replay sets
 *   the same period it set the first time, however long afterwards it arrives.
 *   The marker lives 30 days; a replay after that is not a way to buy time.
 *
 * - **A dispute carries no status and no reason.** Stripe's does, and treating
 *   every one of them as a chargeback took Pro from people whose money was
 *   never reversed (QA round 5, D3). Creem sends `dispute.created` with an
 *   amount, a transaction whose status is "chargeback", and no status of its
 *   own: there is no inquiry to tell apart, so there is no status check here.
 *   Inventing one would be inventing a field.
 *
 * - **Two time formats in one payload.** The envelope's `created_at`, and a
 *   refund's and a dispute's own `created_at`, are epoch milliseconds. A
 *   subscription's `current_period_start_date`, `current_period_end_date`,
 *   `last_transaction_date` and `canceled_at` are ISO 8601 strings. Reading
 *   either as the other is a thousand-fold error in a date that decides access,
 *   so the two are parsed by separate functions and `epochSeconds` refuses a
 *   number that is not plausibly a date in either unit.
 */

"use strict";

import { hmacSha256Hex, timingSafeEqual } from "./license.js";

/** The header Creem puts its signature in. */
export const CREEM_SIGNATURE_HEADER = "creem-signature";

/**
 * Event types this worker acts on. Anything else is acknowledged and ignored.
 *
 * `subscription.active` is deliberately not treated as money arriving: Creem's
 * own documentation says to use it for synchronization and `subscription.paid`
 * for activating access, and a status and a period end are all it is read for.
 */
export const HANDLED_CREEM_EVENT_TYPES = [
  "checkout.completed",
  "subscription.active",
  "subscription.paid",
  "subscription.trialing",
  "subscription.update",
  "subscription.paused",
  "subscription.past_due",
  "subscription.unpaid",
  "subscription.canceled",
  "subscription.expired",
  "refund.created",
  "dispute.created"
];

/**
 * Creem subscription status -> our entitlement status. A status Creem adds
 * later is "suspended": it never entitles until we know what it means.
 *
 * `scheduled_cancel` is a subscription that will not renew and has not ended:
 * the customer paid for the period they are in and keeps it, which is what
 * "active" means here.
 */
const STATUS_MAP = {
  active: "active",
  trialing: "active",
  scheduled_cancel: "active",
  past_due: "past_due",
  // A payment failed and was not collected: Creem's `subscription.unpaid`
  // says "The subscription moved to the `unpaid` status after failed payment
  // collection. Treat it like `subscription.past_due` in payment-recovery
  // UI, and suspend access according to your policy" (docs.creem.io/code/
  // webhooks, read 30 November 2026), and a pause charges nothing. Revoke,
  // as with Stripe's "unpaid" and "paused". That the payment may still be
  // retried or made from the portal is this repo's reading, not Creem's
  // words; a payment brings it back.
  unpaid: "suspended",
  paused: "suspended",
  canceled: "canceled",
  expired: "canceled"
};

/**
 * Verify a Creem webhook signature against the raw request body.
 *
 * The body must be the exact bytes Creem sent (request.text()), never
 * re-serialized JSON: a reordered key or a changed space is a different
 * message and will not match.
 *
 * @param {{rawBody: string, header: string, secret: string}} input Verification input.
 * @returns {Promise<{ok: boolean, reason?: string}>} Result; `reason` is a safe, secret-free code.
 */
export async function verifyCreemSignature(input) {
  const { rawBody, header, secret } = input;
  if (typeof secret !== "string" || secret.length === 0) {
    return { ok: false, reason: "secret_not_configured" };
  }
  if (typeof rawBody !== "string") {
    return { ok: false, reason: "missing_body" };
  }
  const candidate = typeof header === "string" ? header.trim().toLowerCase() : "";
  if (!candidate) {
    return { ok: false, reason: "missing_signature" };
  }
  const expected = await hmacSha256Hex(secret, rawBody);
  return timingSafeEqual(expected, candidate)
    ? { ok: true }
    : { ok: false, reason: "signature_mismatch" };
}

/**
 * Read an id from a field Creem sends either expanded or as a string.
 * `checkout.completed` nests the whole subscription; `subscription.paid` sends
 * the same field as an id.
 * @param {unknown} value Field value.
 * @returns {string|null} Id or null.
 */
function idOf(value) {
  if (typeof value === "string" && value) {
    return value;
  }
  if (value && typeof value === "object" && typeof value.id === "string" && value.id) {
    return value.id;
  }
  return null;
}

/**
 * Seconds from a numeric Creem timestamp, in either unit it sends.
 *
 * Milliseconds is what the documented payloads carry, and milliseconds read as
 * seconds would put a 2026 event in the year 56000 — a period end nothing
 * would ever end. Seconds read as milliseconds would put it in 1970 and end
 * access at once. Neither is a mistake worth leaving to a field name, so the
 * magnitude decides: from 1e11 up it can only be milliseconds (seconds that
 * large is the year 5138), and below it can only be seconds (milliseconds that
 * small is 1973). Anything outside both ranges is no date at all.
 * @param {unknown} value Candidate timestamp.
 * @returns {number|null} Unix seconds or null.
 */
export function epochSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    return null;
  }
  if (n >= 1e11) {
    return Math.floor(n / 1000);
  }
  return n >= 1e9 ? Math.floor(n) : null;
}

/**
 * Seconds from an ISO 8601 date string, which is what every date on a Creem
 * subscription is.
 * @param {unknown} value Candidate date string.
 * @returns {number|null} Unix seconds or null.
 */
export function isoSeconds(value) {
  if (typeof value !== "string" || !value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * Map a Creem product id to a plan id using the configured env bindings. The
 * euro products (VG-85) are the same two plans, sold in the European Union.
 * Each id is read trimmed, as the checkout route reads it (checkout.js
 * readVar): a stray space in wrangler.toml used to open a checkout for the
 * product and then refuse that product's own webhook as not ours.
 * @param {unknown} productId Creem product id.
 * @param {Object} env Worker env bindings.
 * @returns {string|null} Plan id or null.
 */
export function planFromProductId(productId, env) {
  if (typeof productId !== "string" || !productId || !env) {
    return null;
  }
  const names = (value) => typeof value === "string" && value.trim() === productId;
  if (names(env.CREEM_PRODUCT_PRO_MONTHLY) || names(env.CREEM_PRODUCT_PRO_MONTHLY_EUR)) {
    return "pro_monthly";
  }
  if (names(env.CREEM_PRODUCT_PRO_YEARLY) || names(env.CREEM_PRODUCT_PRO_YEARLY_EUR)) {
    return "pro_yearly";
  }
  return null;
}

/**
 * Whether the operator has written down which Creem products are theirs.
 *
 * The same rule as the Stripe price table: where these are filled in they are
 * an allow-list as well as a label, so a donation or a one-off lesson sold
 * from the same Creem account cannot entitle; where they are empty — which is
 * how the repository ships — a product says only what it says. A euro
 * product counts as much as a dollar one: a table of euro products alone is
 * still a table.
 * @param {Object} env Worker env bindings.
 * @returns {boolean} Whether at least one product id is configured.
 */
export function creemProductTableConfigured(env) {
  const read = (key) => (env && typeof env[key] === "string" ? env[key].trim() : "");
  return Boolean(read("CREEM_PRODUCT_PRO_MONTHLY") || read("CREEM_PRODUCT_PRO_YEARLY")
    || read("CREEM_PRODUCT_PRO_MONTHLY_EUR") || read("CREEM_PRODUCT_PRO_YEARLY_EUR"));
}

/**
 * What a product id is, as far as this worker is concerned.
 * @param {unknown} productId Creem product id.
 * @param {Object} env Worker env bindings.
 * @returns {"ours"|"unlisted"|"no_table"} Verdict.
 */
export function productVerdict(productId, env) {
  if (planFromProductId(productId, env)) {
    return "ours";
  }
  if (typeof productId !== "string" || !productId || !creemProductTableConfigured(env)) {
    return "no_table";
  }
  return "unlisted";
}

/**
 * Map a Creem billing period to a plan id.
 *
 * Creem writes these as "every-month", "every-year", "every-3-months". A
 * period this does not recognise, and a multi-month one, read as monthly: the
 * plan is only used to bound a period when the subscription's own
 * `current_period_end_date` is missing, and a month is the short, safe
 * direction to be wrong in.
 * @param {unknown} period Creem `billing_period`.
 * @returns {string|null} Plan id or null.
 */
export function planFromBillingPeriod(period) {
  const value = String(period === undefined || period === null ? "" : period).toLowerCase();
  if (!value) {
    return null;
  }
  if (value.includes("year") || value.includes("annual")) {
    return "pro_yearly";
  }
  return value.includes("month") || value.includes("day") || value.includes("week")
    ? "pro_monthly"
    : null;
}

/**
 * Derive the plan for a Creem product: its id in the product table, then its
 * own billing period, then a month.
 *
 * Metadata is never read. On Creem the buyer can write it: a payment link
 * passes `?metadata[key]=value` into the checkout and "Metadata is included
 * in webhook events" (Creem docs, Checkout Links, read 12 November 2026), and
 * the site's own links write none. Read ahead of the allow-list, `metadata[plan]`
 * on a donation's link turned the donation into Pro (B22); read ahead of the
 * billing period with no table written down (how the repository ships),
 * `?metadata[plan]=pro_yearly` on the monthly link counted one monthly charge
 * as a year wherever the store counts a plan's interval from the charge
 * (red-team WH-2, 18 November 2026). The product, its id and its billing
 * period are the seller's statements; a product with neither is sold as the
 * shorter plan.
 * @param {Object} product Creem product object (or its id).
 * @param {Object} env Worker env bindings.
 * @returns {{plan: string|undefined, planSource: string, unlisted?: boolean}} Plan and how we got it.
 */
export function planForProduct(product, env) {
  const productId = idOf(product);
  const byProduct = planFromProductId(productId, env);
  if (byProduct) {
    return { plan: byProduct, planSource: "product_id" };
  }
  if (productVerdict(productId, env) === "unlisted") {
    // Not ours. The plan stays unnamed and the caller suspends the record,
    // rather than turning somebody else's purchase into Pro. The remedy for a
    // product of ours missing from the table is to add its id.
    return { plan: undefined, planSource: "unlisted_product", unlisted: true };
  }
  const byPeriod = planFromBillingPeriod(product && product.billing_period);
  if (byPeriod) {
    return { plan: byPeriod, planSource: "billing_period" };
  }
  return { plan: "pro_monthly", planSource: "default" };
}

/**
 * Map a Creem subscription status to our entitlement status.
 * @param {unknown} status Creem subscription status.
 * @returns {string} "active" | "past_due" | "suspended" | "canceled".
 */
export function mapCreemStatus(status) {
  return STATUS_MAP[String(status)] || "suspended";
}

/**
 * The period end a Creem subscription names, in seconds.
 * @param {Object} subscription Creem subscription object.
 * @returns {number|null} Unix seconds or null.
 */
function subscriptionPeriodEnd(subscription) {
  // `current_period_end_date` and nothing else. `canceled_at` is when the
  // customer or the merchant cancelled: Creem's API reference describes it as
  // "The date and time when the subscription was canceled, if applicable" and
  // marks it nullable, while `current_period_end_date` is merely optional and
  // `scheduled_cancel` is a documented status (read 3 November 2026). So for a
  // subscription that will not renew, the cancel date is the click and is
  // always in the past, and reading it as a period end replaced the end of a
  // month that had been paid for with the moment somebody changed their mind.
  // An absent period end is no statement, not a guess.
  //
  // Measured honesty: with `periodEndIsFloor` now true for every subscription
  // event (see below), restoring this fallback changes no outcome that can be
  // constructed — a cancel date is always at or before the period the record
  // already holds, so the floor discards it, and no mutant of this line dies.
  // It is removed because it is the wrong reading of the field, and because the
  // floor above it is a judgement that may be revisited, at which point this
  // line would be load-bearing and wrong again.
  return isoSeconds(subscription && subscription.current_period_end_date) || null;
}

/**
 * The transaction id a Creem object names, which is this rail's payment
 * identity: money going back names the same `tran_...` the money arriving
 * did, so a refund can say whether it is the payment that bought the period
 * the license is in without working it out from dates.
 * @param {Object} object The event's object.
 * @returns {string|null} Transaction id or null.
 */
function transactionIdOf(object) {
  return (
    idOf(object && object.last_transaction_id) ||
    idOf(object && object.last_transaction) ||
    idOf(object && object.transaction) ||
    idOf(object && object.order && object.order.transaction) ||
    null
  );
}

/**
 * Map `checkout.completed` onto an entitlement update.
 *
 * The checkout's own id is the claim id: Creem sends the browser back to the
 * site with `checkout_id` in the query, and that is what /v1/claim is asked
 * with. The subscription arrives nested here and as a bare id later, so both
 * shapes are read through `idOf`.
 * @param {Object} checkout Creem checkout object.
 * @param {Object} env Worker env bindings.
 * @returns {Object} Entitlement update descriptor.
 */
function mapCheckout(checkout, env) {
  const subscription = checkout && checkout.subscription;
  const { plan, planSource, unlisted } = planForProduct(checkout && checkout.product, env);
  const paid = checkoutPaid(checkout);
  return {
    provider: "creem",
    claimId: idOf(checkout && checkout.id),
    subscriptionId: idOf(subscription),
    customerId: idOf(checkout && checkout.customer),
    plan,
    planSource,
    status: unlisted ? "suspended" : (paid ? "active" : "pending"),
    paid: paid && !unlisted ? true : undefined,
    // The transaction behind this checkout, so money going back can find the
    // access it bought. A one-time pass has no later event at all, so this is
    // the only name its refund will ever have to match.
    paymentId: paid && !unlisted ? transactionIdOf(checkout) : null,
    // A nested subscription may already carry its period; when it does not,
    // `periodEndFromCharge` below bounds this to one plan interval from the
    // checkout, so a subscription whose own events never arrive sells a month
    // rather than a lifetime.
    periodEnd: subscriptionPeriodEnd(subscription && typeof subscription === "object" ? subscription : null),
    // The nested subscription is the one it was when the checkout completed. A
    // resent checkout (VG-116) or a late one carries that first period, so it
    // may lengthen what is stored and never shorten a period a renewal named,
    // as on every subscription event of this rail (see mapSubscription).
    //
    // Measured honesty: since a checkout is dated by its order
    // (`creemStateTime`), a late or resent one is refused as stale before its
    // period is read, and no mutant of this line dies. It stays because it
    // is the rule of this rail. A payload with no order time, resent, is
    // dated by the resend, and then the month counted from that charge time
    // outruns this floor anyway (VG-125, a todo test).
    periodEndIsFloor: true
  };
}

/** Whether a checkout says its money arrived: the checkout completed and its order is paid or names no status. */
function checkoutPaid(checkout) {
  // Creem sends this event when the checkout is finished and the order is
  // paid; an unfinished one is not sent at all. The order's own status is
  // still checked, because a status this worker does not recognise must not
  // read as money having arrived.
  const orderStatus = String((checkout && checkout.order && checkout.order.status) || "");
  return String((checkout && checkout.status) || "") === "completed"
    && (orderStatus === "" || orderStatus === "paid");
}

/**
 * Map a `subscription.*` event onto an entitlement update.
 *
 * `paid` is set only by `subscription.paid`, which is the event Creem's own
 * documentation says to activate access on. The others carry a status and a
 * period and say nothing about money.
 *
 * The period a paid event names is a floor, never a ceiling, for the same
 * reason a Stripe invoice's is: it reports a period that WAS paid for rather
 * than the subscription's current state, so applying it out of order can only
 * ever lengthen access. Dropping it as stale is what lost a customer a month
 * they had paid for on the Stripe side (QA round 5, D2) — a refund capped the
 * period, and the renewal that should have carried it past the refund arrived
 * stamped a second earlier and was discarded.
 * @param {Object} subscription Creem subscription object.
 * @param {Object} env Worker env bindings.
 * @param {string} eventType The event's type.
 * @returns {Object} Entitlement update descriptor.
 */
function mapSubscription(subscription, env, eventType) {
  const paid = eventType === "subscription.paid";
  const { plan, planSource, unlisted } = planForProduct(subscriptionProduct(subscription), env);
  const status = subscriptionEventStatus(subscription, eventType);
  return {
    provider: "creem",
    claimId: null,
    subscriptionId: idOf(subscription && subscription.id),
    customerId: idOf(subscription && subscription.customer),
    plan,
    planSource,
    status: unlisted && status !== "canceled" ? "suspended" : status,
    cancelScheduled: cancelScheduledOf(subscription),
    paid: paid && !unlisted ? true : undefined,
    paymentId: paid && !unlisted ? transactionIdOf(subscription) : null,
    periodEnd: subscriptionPeriodEnd(subscription),
    // On this rail a subscription event's period can only ever LENGTHEN access,
    // paid or not. That is a change of policy, made on 2026-11-03, and the
    // reasoning is worth keeping because it is a judgement rather than a fact.
    //
    // It used to be only `subscription.paid` that was a floor, on the ground
    // that a state event is the subscription's own current answer and a
    // downward correction should be applied. The trouble is that no Creem event
    // can be shown to make one. A plan change produces a NEW period end, which
    // is later, not earlier. Ending a subscription early is `canceled`,
    // `expired` or `scheduled_cancel` with a `canceled_at`, none of which needs
    // `current_period_end_date` to move backwards. What demonstrably does
    // produce an earlier end is a snapshot serialised before the period rolled
    // over, which is the same documented silence that let a paid renewal buy
    // nothing (VG-53): the docs do not say what a renewal's period dates hold.
    //
    // So the two readings are both guesses, and the tie-break is the direction
    // of the error. Treating the answer as current risks locking a paying
    // subscriber out of a month they paid for. Treating it as a floor risks
    // leaving a provider-side downward correction unapplied for at most one
    // period, after which access stops unless a renewal is paid, and a
    // cancellation of an unpaid subscription or a refund ends it sooner
    // through its own path, none of which reads this field. Everywhere else in
    // this worker the same tie-break goes the same way.
    periodEndIsFloor: true,
    endedAt: status === "canceled" ? creemEndedAt(subscription, eventType) : undefined,
    // Only a cancellation ends a Creem subscription for good: the event, an
    // expiry whose snapshot says canceled or scheduled_cancel
    // (`subscriptionEventStatus`), or money going back whose subscription says
    // canceled (`reversalEnding`). Creem's docs:
    // "the subscription status will be terminal only when status is changed
    // to `canceled`", and `subscription.canceled` "also fires when a
    // scheduled cancellation takes effect at the end of the period"
    // (docs.creem.io/code/webhooks; the creem-api skill's WEBHOOKS page:
    // "Only act on subscription.canceled for terminal state", both read 23
    // November 2026). So nothing after it (a late expiry, a stray payment)
    // reopens it. What it leaves is the period its own snapshot names: Creem's
    // example of the event carries `current_period_end_date`, and a period
    // only ever lengthens (`periodEndIsFloor`), so a renewal paid before the
    // cancellation keeps its month. The cost, measured rather than assumed: a
    // cancellation whose snapshot names no period end, processed before the
    // renewal it followed, leaves that renewal's month unrestored, because
    // store.js `restoreDeletedPeriod` only gives back the period of a
    // subscription that was not paid up when it ended.
    //
    // `subscription.expired` used to be the terminal one, on the unsourced
    // belief that Creem never brings an expired subscription back. Creem says
    // the opposite (see `subscriptionEventStatus`), and the belief cost a
    // subscriber in dunning their Manage button and, once the retry charged
    // the card, the Pro they had paid for (red team rt2, truth-1).
    terminal: status === "canceled"
  };
}

/**
 * When a cancelled Creem subscription ended: its `canceled_at`; for an expiry
 * that carries a scheduled cancellation into effect and names no
 * `canceled_at` (Creem's example of one has null), the end of the period it
 * ran to, which is when Creem says it "transitions to `canceled`"; otherwise
 * null, and the event's own time stands in (`stampCreemUpdate`).
 *
 * Not the event's time for that expiry: an expiry "doesn't change the
 * subscription", so its `updated_at` is when the customer asked to cancel,
 * mid-period, and the cancellation would be dated weeks before it took effect.
 * @param {Object} subscription Creem subscription object.
 * @param {string} eventType The event's type.
 * @returns {number|null} Unix seconds or null.
 */
function creemEndedAt(subscription, eventType) {
  const canceledAt = isoSeconds(subscription && subscription.canceled_at);
  if (Number.isFinite(canceledAt) || eventType !== "subscription.expired") {
    return canceledAt;
  }
  return subscription.status === "scheduled_cancel" ? isoSeconds(subscription.current_period_end_date) : null;
}

/** The product a subscription names: its own `product`, else the first item's `product_id`. */
function subscriptionProduct(subscription) {
  const item = subscription && Array.isArray(subscription.items) ? subscription.items[0] : null;
  return (subscription && subscription.product) || (item && item.product_id);
}

/**
 * Our status for a subscription event: a cancellation ends it whatever its
 * snapshot says, an expiry is a renewal being retried, and any other event
 * reads the subscription's own status.
 *
 * `subscription.expired` is not an ending. Creem: "The subscription was
 * expired, given that the `current_period_end_date` has been reached without
 * a new payment. Payment retries can happen at this stage", "The event
 * doesn't change the subscription, and `status` shows its current value"
 * (docs.creem.io/code/webhooks), and "Status remains 'active' during retry
 * period" (the creem-api skill's WEBHOOKS page), both read 23 November 2026.
 * So an expiry whose snapshot still says active is our "past_due": the
 * period is over and gives no Pro (`isTokenIssuable` reads the period end),
 * the subscription is still open and charging (`isOpenSubscription`), and a
 * `subscription.paid` from a retry that goes through brings Pro back. An
 * expiry whose snapshot says anything else keeps what it says: a cancelled
 * one stays cancelled, a paused one suspended.
 *
 * The exception is read from Creem's own status, before it is mapped: an
 * expiry whose snapshot says `scheduled_cancel` is a cancellation the
 * customer asked for taking effect, and so "canceled". `STATUS_MAP` reads
 * `scheduled_cancel` as active, which is right while its period runs, but
 * Creem says such a subscription "remains active until
 * `current_period_end_date`, after which it transitions to `canceled`", and
 * nothing retries it. Read as dunning, it told a customer who chose to
 * cancel that a payment had failed, and refused them a new checkout until
 * `subscription.canceled` arrived (red team rt2, verification of truth-1).
 * @param {Object} subscription Creem subscription object.
 * @param {string} eventType The event's type.
 * @returns {string} Our status.
 */
function subscriptionEventStatus(subscription, eventType) {
  if (eventType === "subscription.canceled") {
    return "canceled";
  }
  const raw = subscription && subscription.status;
  if (eventType === "subscription.expired" && raw === "scheduled_cancel") {
    return "canceled";
  }
  const status = mapCreemStatus(raw);
  return eventType === "subscription.expired" && status === "active" ? "past_due" : status;
}

/**
 * Whether the customer set this subscription to cancel at its period end:
 * true for Creem's `scheduled_cancel`, or a subscription still `active` or
 * `trialing` that carries a `canceled_at` (the cancellation it is waiting
 * for); false for one that renews; undefined for anything else, which leaves
 * the record's answer as it was. Both read "active" in our status, and only
 * this tells a renewal that has not been paid yet (kept: 402) from a
 * cancellation taking effect (refused: 403) once the period is over
 * (`isSuspended`).
 * @param {Object} subscription Creem subscription object.
 * @returns {boolean|undefined}
 */
function cancelScheduledOf(subscription) {
  const raw = subscription && subscription.status;
  if (raw === "scheduled_cancel") {
    return true;
  }
  if (raw !== "active" && raw !== "trialing") {
    return undefined;
  }
  return Number.isFinite(isoSeconds(subscription.canceled_at));
}

/**
 * Whether a Creem refund put back everything the customer paid.
 *
 * Three signals, each sufficient on its own, because each one alone has been
 * seen to miss money that had in fact gone back:
 *
 * 1. The transaction's own status. `refunded` against `partialRefund` is
 *    Creem's verdict, and it is the only signal that sees a refund quoted net
 *    of a tax the customer paid: the docs' own example pays 1210 for a 1000
 *    product, so a 1000 refund of one looks partial by every amount rule and
 *    is not. (The documented statuses are pending, paid, refunded,
 *    partialRefund, chargedBack, uncollectible, declined, canceled, void.)
 * 2. The transaction's cumulative `refunded_amount` — "the amount that has
 *    been refunded", a property of the transaction and not of this refund —
 *    which is the only signal that sees money returned in two halves.
 * 3. This refund's own `refund_amount` against what was paid, which is what
 *    this function had at first and is still right for the ordinary case of
 *    one refund for the whole charge.
 *
 * A genuine partial refund trips none of the three, so the direction of being
 * wrong is unchanged: a goodwill gesture does not end a month somebody paid
 * for. What the three cost together is a refund of everything whose
 * transaction reports no status and no cumulative total and quotes less than
 * `amount_paid`; that reads as partial, which is the safe way round.
 * @param {Object} refund Creem refund object (the `object` of a refund.created).
 * @returns {boolean} Whether all of the money went back.
 */
export function isFullCreemRefund(refund) {
  const transaction = (refund && refund.transaction) || null;
  if (transaction && transaction.status === "refunded") {
    return true;
  }
  const paid = transactionAmountPaid(transaction);
  if (!Number.isFinite(paid) || paid <= 0) {
    return false;
  }
  const cumulative = Number(transaction && transaction.refunded_amount);
  if (Number.isFinite(cumulative) && cumulative >= paid) {
    return true;
  }
  const back = Number(refund && refund.refund_amount);
  return Number.isFinite(back) && back >= paid;
}

/** What a transaction says was paid: `amount_paid` when present, else `amount`, as a Number (NaN or 0 when neither reads). */
function transactionAmountPaid(transaction) {
  return Number(
    transaction && transaction.amount_paid !== undefined && transaction.amount_paid !== null
      ? transaction.amount_paid
      : transaction && transaction.amount
  );
}

/**
 * Map a refund or a dispute onto an entitlement update.
 *
 * Both name the transaction whose money went back, and the store reads them
 * by that id: the same id as the period's buyer means the money for *this*
 * period went back. A different id is read as an earlier period's only when
 * the worker processed that transaction's own payment (license.js
 * `heardPayment`); one it never heard may be the newest charge. The payload
 * also carries the transaction's `created_at` and the period it paid for
 * (`period_start`, `period_end`; docs.creem.io/code/webhooks), which this
 * mapping does not read yet: that route is in the registry (VG-137).
 * `reverseLatestCharge` is the fallback for a record that never recorded a
 * transaction id, and never mints anything — `requireExisting` is what keeps
 * money going back from creating a license.
 *
 * When the subscription it embeds already says it was cancelled, the
 * cancellation applies too (`reversalEnding`).
 * @param {Object} object Creem refund or dispute object.
 * @returns {Object} Entitlement update descriptor.
 */
function mapReversal(object) {
  return {
    provider: "creem",
    claimId: null,
    // So the reversal can still be matched to a license that only ever heard
    // of its subscription. It writes no entitlement of its own: with
    // `requireExisting` an unknown subscription is a miss, not a new license.
    subscriptionId: idOf(object && object.subscription),
    customerId: idOf(object && object.customer),
    paymentId: transactionIdOf(object),
    requireExisting: true,
    isReversal: true,
    reverseLatestCharge: true,
    ...reversalEnding(object)
  };
}

/**
 * The cancellation a refund or a dispute carries, when the subscription it
 * embeds says it is over: `{status: "canceled", terminal: true, endedAt}`,
 * else nothing.
 *
 * Creem's own example of `refund.created` embeds the subscription with
 * `status: "canceled"` and its `canceled_at` (docs.creem.io/code/webhooks,
 * read 23 November 2026): refunding a subscription's charge there usually
 * cancels it. Left unread, the refunded customer's record stayed an open
 * subscription, so `/v1/me/checkout` refused them a new one (409
 * `subscription_open`) and `/v1/me` offered a subscription to manage that
 * Creem had already ended, unless a separate `subscription.canceled` came
 * (red team rt2, verification of money-3). A snapshot is safe to apply in
 * any order when it says "canceled", because on Creem that is terminal: no
 * later state can follow it.
 *
 * Only an ending is read here. A snapshot that says active (Creem's example
 * of `dispute.created`) changes nothing, because the subscription may still
 * charge, and a refund that is not full is not mapped at all
 * (`isFullCreemRefund`): its cancellation, if any, comes through
 * `subscription.canceled`.
 * @param {Object} object Creem refund or dispute object.
 * @returns {Object} The fields to add, or an empty object.
 */
function reversalEnding(object) {
  const subscription = object && object.subscription;
  if (!subscription || typeof subscription !== "object"
    || mapCreemStatus(subscription.status) !== "canceled") {
    return {};
  }
  return { status: "canceled", terminal: true, endedAt: isoSeconds(subscription.canceled_at) };
}

/**
 * Creem's own names for an environment that is not production. Its API
 * documentation gives `mode` as test, prod or sandbox; its webhook examples
 * also show `local`. Only the three that are certainly not production are
 * listed, so an unrecognised value — a live one Creem renames, or one it adds
 * — still entitles. Refusing an unknown mode would mean a renamed production
 * value silently stops every real sale, which is a worse way to be wrong than
 * honouring a mode we have not heard of.
 */
const NON_PRODUCTION_MODES = new Set(["test", "sandbox", "local"]);

/**
 * Whether an event from this environment may change an entitlement.
 *
 * A Creem test-mode purchase moves no money. If a test event can reach the
 * live endpoint with a valid signature, honouring it hands out the paid tier
 * for nothing, so by default it does not. `CREEM_ALLOW_TEST_MODE = "true"`
 * lets it through, which is what you want while proving the rail works and is
 * the one setting to put back before the first real sale.
 * @param {Object} object The event's own object.
 * @param {Object} env Worker env bindings.
 * @returns {boolean} Whether the event may entitle.
 */
export function creemModeAllowed(object, env) {
  const mode = typeof (object && object.mode) === "string" ? object.mode.trim().toLowerCase() : "";
  if (!NON_PRODUCTION_MODES.has(mode)) {
    return true;
  }
  return String((env && env.CREEM_ALLOW_TEST_MODE) || "").trim().toLowerCase() === "true";
}

/**
 * Map a verified Creem event onto an entitlement update descriptor.
 *
 * Returns `handled: false` with a safe reason for an event we subscribe to but
 * cannot key onto a license; the caller still answers 200 so Creem stops
 * retrying.
 * @param {Object} event Parsed Creem event.
 * @param {Object} env Worker env bindings.
 * @returns {{handled: boolean, reason?: string, update?: Object}} Mapping result.
 */
export function mapCreemEvent(event, env) {
  if (!event || typeof event !== "object" || typeof event.eventType !== "string") {
    return { handled: false, reason: "malformed_event" };
  }
  const object = event.object && typeof event.object === "object" ? event.object : null;
  if (!object) {
    return { handled: false, reason: "missing_object" };
  }
  if (!creemModeAllowed(object, env)) {
    return { handled: false, reason: "test_mode" };
  }
  let update = null;
  switch (event.eventType) {
    case "checkout.completed":
      update = mapCheckout(object, env);
      break;
    case "subscription.active":
    case "subscription.paid":
    case "subscription.trialing":
    case "subscription.update":
    case "subscription.paused":
    case "subscription.past_due":
    case "subscription.unpaid":
    case "subscription.canceled":
    case "subscription.expired":
      update = mapSubscription(object, env, event.eventType);
      break;
    case "refund.created":
      if (!isFullCreemRefund(object)) {
        return { handled: false, reason: "partial_refund" };
      }
      update = mapReversal(object);
      break;
    case "dispute.created":
      update = mapReversal(object);
      break;
    default:
      return { handled: false, reason: "unhandled_event_type" };
  }
  if (!update.subscriptionId && !update.claimId && !update.paymentId) {
    return { handled: false, reason: "no_license_identity" };
  }
  stampCreemUpdate(update, event, object);
  return { handled: true, update };
}

/**
 * When the state an event carries was true: the object's own last edit (a
 * checkout's, its order's creation), never later than the envelope that sent
 * it, and the envelope alone when the object names no time.
 *
 * The envelope's `created_at` is when the event was SENT, and a manual resend
 * from the dashboard gets a new one (docs.creem.io/code/webhooks: "a manual
 * resend is sent with a new `id` and `created_at`"), while the object stays
 * the snapshot sent the first time. Dated by the envelope, an old pause or an
 * old checkout resent after newer events is taken for the newest thing Creem
 * has said (VG-115, VG-116). A subscription's `updated_at` is "the date and
 * time when the subscription was last updated" (SubscriptionEntity, required),
 * and Creem's own Convex component orders subscription writes by it. A
 * checkout carries no time of its own; its order's `created_at` is when the
 * money was taken. The order's `updated_at` is not used: an order edited
 * later (a refund note) would date the purchase after newer events.
 *
 * Bounded by the envelope, because an object cannot have been edited after
 * the event carrying it was sent: a clock-skewed or forged `updated_at` far in
 * the future would otherwise make one event outrank every later one.
 * @param {{eventType: string, created_at?: unknown}} event Creem event envelope.
 * @param {Object} object The event's object.
 * @returns {number|null} Unix seconds or null.
 */
function creemStateTime(event, object) {
  const sent = epochSeconds(event.created_at);
  const own = objectEditedAt(event.eventType, object);
  return Number.isFinite(own) && Number.isFinite(sent) ? Math.min(own, sent) : (own ?? sent);
}

/** The object's own time: a checkout's order creation, otherwise the object's `updated_at`. */
function objectEditedAt(eventType, object) {
  if (eventType === "checkout.completed") {
    const order = object.order && typeof object.order === "object" ? object.order : null;
    return isoSeconds(order && order.created_at);
  }
  return isoSeconds(object.updated_at);
}

/**
 * When a Creem event says the subscription owed money, so a cancellation can
 * tell, in any order, whether it ended a subscription that was not paid up
 * (store.js `noteDunning`, VG-100).
 *
 * An expiry is dunning from the end of the period it reached: "the
 * `current_period_end_date` has been reached without a new payment". Not from
 * the expiry's own time: it "doesn't change the subscription", so its
 * `updated_at` is the last change, often the last payment, and dunning dated
 * there would read as cleared by that payment. `subscription.past_due` ("a
 * payment attempt fails"), `subscription.unpaid` ("after failed payment
 * collection"; its example has already rolled the period forward, so no
 * expiry follows it) and any snapshot whose own status is past_due, unpaid
 * or paused say it from when they were taken. A pause owes nothing new, but
 * nothing is paid for the time it lasts, and a subscription cancelled while
 * paused keeps none of the rest of its period, now in any order (VG-124).
 * @param {Object} update Mapped update, already dated.
 * @param {string} eventType The event's type.
 * @param {Object} object The event's object.
 * @returns {number|null} Unix seconds or null.
 */
function creemPastDueAt(update, eventType, object) {
  if (update.status === "past_due" && eventType === "subscription.expired") {
    return isoSeconds(object.current_period_end_date) ?? update.occurredAt;
  }
  return update.status === "past_due" || CREEM_OWING.includes(object.status) ? update.occurredAt : null;
}

/** Creem statuses that say a subscription is not paid up, besides past_due (`creemPastDueAt`). */
const CREEM_OWING = ["unpaid", "paused"];

/**
 * When a Creem event says the subscription is active again: `subscription.active`
 * "fires whenever an existing subscription changes back to `active` from
 * another status, for example when a paused subscription resumes", and when
 * a retry of a past-due renewal succeeds. Not `subscription.update`, which is
 * sent "without a change of status": Creem's status "remains 'active' during
 * retry period" (the creem-api skill's WEBHOOKS page, read 23 November
 * 2026), so an "active" snapshot says nothing about a debt.
 * @param {Object} update Mapped update, already dated.
 * @param {string} eventType The event's type.
 * @returns {number|null} Unix seconds or null.
 */
function creemActiveAt(update, eventType) {
  return eventType === "subscription.active" && update.status === "active" ? update.occurredAt : null;
}

/** Write onto a mapped update when it happened: occurredAt, and from it reversedAt, endedAt and periodEndFromCharge. */
function stampCreemUpdate(update, event, object) {
  // When the state was true, so a retried, delayed or resent delivery cannot
  // undo a newer one. Creem guarantees neither ordering nor exactly-once
  // delivery: it makes five attempts over 24 hours and a manual resend gets a
  // new id and a new created_at (see creemStateTime).
  update.occurredAt = creemStateTime(event, object);
  if (update.isReversal) {
    update.reversedAt = update.occurredAt ?? epochSeconds(object.created_at);
    // A refund or a dispute carries no status, plan or period, so it stays
    // off the clock those are ordered by, as on the Mercado Pago rail. On it,
    // a pause (or a resume) made before the refund but delivered after it was
    // refused as stale, and the subscription kept the state the pause ended.
    update.occurredAt = null;
  }
  if (update.status === "canceled" && !Number.isFinite(update.endedAt)) {
    update.endedAt = update.occurredAt;
  }
  const pastDueAt = creemPastDueAt(update, event.eventType, object);
  if (Number.isFinite(pastDueAt)) {
    update.pastDueAt = pastDueAt;
  }
  const activeAt = creemActiveAt(update, event.eventType);
  if (Number.isFinite(activeAt)) {
    update.activeAt = activeAt;
  }
  // Money arriving buys one plan interval from the moment it arrived. A floor,
  // never a ceiling: it only ever lengthens a period, and the subscription's
  // own period end replaces it. It is also what records when the latest charge
  // went through, which is what a reversal naming no transaction falls back to.
  //
  // The case it closes is a webhook endpoint that hears `checkout.completed`
  // and nothing else — a secret rotated between events, a subscription event
  // dropped — which before the same bound on the Stripe side sold one month
  // and gave Pro for life (QA round 4, QA-W-05).
  if (update.paid === true) {
    update.periodEndFromCharge = isoSeconds(object.last_transaction_date)
      ?? update.occurredAt
      ?? epochSeconds(object.created_at);
  }
}

/**
 * What a verified Creem event says about whose checkout it was, for
 * checkout.js `bindCheckoutRef`: the `request_id` the worker put on the
 * checkout it opened, and Creem's own id for that checkout. Only
 * `checkout.completed` names both; every other event answers null, and so
 * does a checkout with no `request_id` (one opened from a payment link).
 *
 * Metadata is not read here either: a payment link writes it from the URL
 * (see `planForProduct`), and `request_id` is what the create-checkout call
 * sets, server to server.
 * @param {Object} event Parsed, verified Creem event.
 * @returns {{ref: string, checkoutId: string}|null} The binding, or null.
 */
export function creemCheckoutBinding(event) {
  if (!event || event.eventType !== "checkout.completed") {
    return null;
  }
  const object = event.object && typeof event.object === "object" ? event.object : null;
  const ref = object && typeof object.request_id === "string" ? object.request_id : "";
  const checkoutId = idOf(object && object.id);
  return ref && checkoutId ? { ref, checkoutId } : null;
}
