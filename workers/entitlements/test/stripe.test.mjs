import test from "node:test";
import assert from "node:assert/strict";

import { hmacSha256Hex } from "../src/license.js";
import {
  HANDLED_EVENT_TYPES,
  isCheckoutSessionPaid,
  mapStripeEvent,
  mapStripeStatus,
  normalizePlanId,
  parseStripeSignatureHeader,
  planForSubscription,
  planFromInterval,
  planFromPriceId,
  verifyStripeSignature
} from "../src/stripe.js";

const SECRET = "whsec_unit_test_secret";
const NOW = 1770000000;

/**
 * Build a valid Stripe-Signature header for a body.
 * @param {string} rawBody Raw request body.
 * @param {{timestamp?: number, secret?: string, extra?: string[]}} [options] Options.
 * @returns {Promise<string>} Header value.
 */
async function signHeader(rawBody, options) {
  const opts = options || {};
  const timestamp = Number.isFinite(opts.timestamp) ? opts.timestamp : NOW;
  const signature = await hmacSha256Hex(opts.secret || SECRET, `${timestamp}.${rawBody}`);
  const parts = [`t=${timestamp}`, ...(opts.extra || []).map((v) => `v1=${v}`), `v1=${signature}`];
  return parts.join(",");
}

test("parseStripeSignatureHeader reads the timestamp and every v1", () => {
  const parsed = parseStripeSignatureHeader("t=123,v1=aa,v0=zz,v1=BB");
  assert.equal(parsed.timestamp, 123);
  assert.deepEqual(parsed.signatures, ["aa", "bb"]);
  assert.deepEqual(parseStripeSignatureHeader(""), { timestamp: null, signatures: [] });
  assert.deepEqual(parseStripeSignatureHeader("garbage"), { timestamp: null, signatures: [] });
});

test("a correctly signed body is accepted", async () => {
  const body = JSON.stringify({ id: "evt_1", type: "invoice.paid" });
  const header = await signHeader(body);
  const result = await verifyStripeSignature({ rawBody: body, header, secret: SECRET, now: NOW });
  assert.deepEqual(result, { ok: true });
});

test("a body accompanied by several v1 signatures is accepted when one matches", async () => {
  const body = JSON.stringify({ id: "evt_2" });
  const header = await signHeader(body, { extra: ["0".repeat(64), "f".repeat(64)] });
  const result = await verifyStripeSignature({ rawBody: body, header, secret: SECRET, now: NOW });
  assert.equal(result.ok, true);
});

test("a body with only wrong v1 signatures is rejected", async () => {
  const body = JSON.stringify({ id: "evt_3" });
  const header = `t=${NOW},v1=${"0".repeat(64)},v1=${"f".repeat(64)}`;
  const result = await verifyStripeSignature({ rawBody: body, header, secret: SECRET, now: NOW });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "signature_mismatch");
});

test("a mutated body no longer matches its signature", async () => {
  const body = JSON.stringify({ id: "evt_4", amount: 100 });
  const header = await signHeader(body);
  const result = await verifyStripeSignature({
    rawBody: JSON.stringify({ id: "evt_4", amount: 999 }),
    header,
    secret: SECRET,
    now: NOW
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "signature_mismatch");
});

test("a signature made with another secret is rejected", async () => {
  const body = JSON.stringify({ id: "evt_5" });
  const header = await signHeader(body, { secret: "whsec_other" });
  const result = await verifyStripeSignature({ rawBody: body, header, secret: SECRET, now: NOW });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "signature_mismatch");
});

test("a stale or future timestamp is rejected even when the digest matches", async () => {
  const body = JSON.stringify({ id: "evt_6" });
  const stale = await signHeader(body, { timestamp: NOW - 301 });
  const staleResult = await verifyStripeSignature({ rawBody: body, header: stale, secret: SECRET, now: NOW });
  assert.equal(staleResult.ok, false);
  assert.equal(staleResult.reason, "timestamp_out_of_tolerance");

  const future = await signHeader(body, { timestamp: NOW + 301 });
  const futureResult = await verifyStripeSignature({ rawBody: body, header: future, secret: SECRET, now: NOW });
  assert.equal(futureResult.reason, "timestamp_out_of_tolerance");

  const edge = await signHeader(body, { timestamp: NOW - 300 });
  assert.equal((await verifyStripeSignature({ rawBody: body, header: edge, secret: SECRET, now: NOW })).ok, true);
});

test("missing pieces are refused with safe reasons", async () => {
  const body = "{}";
  assert.equal(
    (await verifyStripeSignature({ rawBody: body, header: "t=1", secret: SECRET, now: 1 })).reason,
    "missing_signature"
  );
  assert.equal(
    (await verifyStripeSignature({ rawBody: body, header: `v1=${"a".repeat(64)}`, secret: SECRET, now: NOW })).reason,
    "missing_timestamp"
  );
  assert.equal(
    (await verifyStripeSignature({ rawBody: body, header: "t=1,v1=aa", secret: "", now: 1 })).reason,
    "secret_not_configured"
  );
  assert.equal(
    (await verifyStripeSignature({ rawBody: undefined, header: "t=1,v1=aa", secret: SECRET, now: 1 })).reason,
    "missing_body"
  );
});

test("status mapping covers every Stripe subscription status we expect", () => {
  assert.equal(mapStripeStatus("active"), "active");
  assert.equal(mapStripeStatus("trialing"), "active");
  assert.equal(mapStripeStatus("past_due"), "past_due");
  // Retries are over (unpaid) or nothing is being charged (paused): Stripe says
  // to revoke access, and its period still rolls forward, so no grace.
  assert.equal(mapStripeStatus("unpaid"), "suspended");
  assert.equal(mapStripeStatus("paused"), "suspended");
  // A subscription whose first payment never succeeded gets no grace.
  assert.equal(mapStripeStatus("incomplete"), "pending");
  assert.equal(mapStripeStatus("canceled"), "canceled");
  assert.equal(mapStripeStatus("incomplete_expired"), "canceled");
  assert.equal(mapStripeStatus("something_new"), "suspended", "an unknown status never entitles");
});

test("plan mapping prefers price ids, then metadata, then the interval", () => {
  const env = { STRIPE_PRICE_PRO_MONTHLY: "price_m", STRIPE_PRICE_PRO_YEARLY: "price_y" };
  assert.equal(planFromPriceId("price_m", env), "pro_monthly");
  assert.equal(planFromPriceId("price_y", env), "pro_yearly");
  assert.equal(planFromPriceId("price_other", env), null);
  assert.equal(planFromInterval("month"), "pro_monthly");
  assert.equal(planFromInterval("month", 12), "pro_yearly");
  assert.equal(planFromInterval("year"), "pro_yearly");
  assert.equal(planFromInterval("week"), null);
  assert.equal(normalizePlanId("pro_yearly"), "pro_yearly");
  assert.equal(normalizePlanId("enterprise"), null);

  const byPrice = planForSubscription({ items: { data: [{ price: { id: "price_y" } }] } }, env);
  assert.deepEqual(byPrice, { plan: "pro_yearly", planSource: "price_id" });

  const byMetadata = planForSubscription(
    { metadata: { plan: "pro_yearly" }, items: { data: [{ price: { id: "price_unknown" } }] } },
    env
  );
  assert.deepEqual(byMetadata, { plan: "pro_yearly", planSource: "metadata" });

  // With a price table configured, a price that is not in it is not ours, and
  // its interval says nothing: reading the interval is how anything else sold
  // from the same Stripe account became Pro (QA round 4, QA-W-03).
  const unlisted = planForSubscription(
    { items: { data: [{ price: { id: "price_x", recurring: { interval: "year" } } }] } },
    env
  );
  assert.deepEqual(unlisted, { plan: undefined, planSource: "unlisted_price", unlisted: true });

  // Without one — which is how the repository ships — the interval and then a
  // default are all there is to go by, and nothing changes.
  const open = {};
  const byInterval = planForSubscription(
    { items: { data: [{ price: { id: "price_x", recurring: { interval: "year" } } }] } },
    open
  );
  assert.deepEqual(byInterval, { plan: "pro_yearly", planSource: "interval" });
  assert.deepEqual(planForSubscription({}, open), { plan: "pro_monthly", planSource: "default" });
  // A subscription with no price id at all is not "unlisted": there is nothing
  // to check against the table, so it falls through as it always did.
  assert.deepEqual(planForSubscription({}, env), { plan: "pro_monthly", planSource: "default" });
});

test("checkout.session.completed maps to an active entitlement keyed on the session", () => {
  const env = { STRIPE_PRICE_PRO_MONTHLY: "price_m" };
  const mapped = mapStripeEvent({
    id: "evt_10",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_123",
        customer: "cus_1",
        subscription: "sub_1",
        payment_status: "paid",
        metadata: { plan: "pro_yearly" }
      }
    }
  }, env);
  assert.equal(mapped.handled, true);
  assert.equal(mapped.update.claimId, "cs_test_123");
  assert.equal(mapped.update.subscriptionId, "sub_1");
  assert.equal(mapped.update.customerId, "cus_1");
  assert.equal(mapped.update.plan, "pro_yearly");
  assert.equal(mapped.update.status, "active");
  assert.equal(mapped.update.periodEnd, undefined);
});

test("a subscription's checkout that names no plan leaves the plan to the subscription", () => {
  const checkout = (object) => mapStripeEvent({
    id: "evt_plan",
    type: "checkout.session.completed",
    created: NOW,
    data: { object: { id: "cs_plan", payment_status: "paid", metadata: {}, ...object } }
  }, { STRIPE_PRICE_PRO_MONTHLY: "", STRIPE_PRICE_PRO_YEARLY: "" }).update;
  const recurring = checkout({ mode: "subscription", subscription: "sub_plan" });
  assert.equal(recurring.plan, undefined, "the subscription's price says it, not a default");
  assert.equal(recurring.planSource, undefined);
  const named = checkout({ mode: "subscription", subscription: "sub_plan", metadata: { plan: "pro_yearly" } });
  assert.deepEqual([named.plan, named.planSource], ["pro_yearly", "metadata"]);
  const once = checkout({ mode: "payment", subscription: null });
  assert.deepEqual([once.plan, once.planSource], ["pro_monthly", "default"], "a one-time payment has nothing else to go by");
});

test("a checkout whose money arrived is entitled for one interval from it, subscription or not", () => {
  const once = mapStripeEvent({
    id: "evt_once",
    type: "checkout.session.completed",
    created: NOW,
    data: { object: { id: "cs_once", mode: "payment", subscription: null, payment_status: "paid" } }
  }, {});
  assert.equal(once.update.subscriptionId, null);
  assert.equal(once.update.periodEndFromCharge, NOW);

  // A subscription's checkout is bounded by the same interval, and used to be
  // left to the subscription's own events. That was right whenever they
  // arrived and wrong when they did not: `periodEnd` stayed null, which is for
  // ever (QA round 4, QA-W-05). It is a floor, not a ceiling — each of those
  // events sets a longer period and wins — so the only case it changes is the
  // one where none of them ever comes.
  const recurring = mapStripeEvent({
    id: "evt_rec",
    type: "checkout.session.completed",
    created: NOW,
    data: { object: { id: "cs_rec", mode: "subscription", subscription: "sub_rec", payment_status: "paid" } }
  }, {});
  assert.equal(recurring.update.periodEndFromCharge, NOW);

  // Money that has not arrived, or never will, buys no interval.
  for (const [type, paymentStatus] of [
    ["checkout.session.completed", "unpaid"],
    ["checkout.session.async_payment_failed", "unpaid"]
  ]) {
    const mapped = mapStripeEvent({
      id: "evt_x",
      type,
      created: NOW,
      data: { object: { id: "cs_x", mode: "payment", subscription: null, payment_status: paymentStatus } }
    }, {});
    assert.equal(mapped.update.periodEndFromCharge, undefined, type);
  }
});

test("a setup session saves a card and buys nothing", () => {
  for (const object of [
    { id: "cs_setup", mode: "setup", subscription: null, payment_status: "no_payment_required" },
    { id: "cs_unknown", subscription: null, payment_status: "paid" }
  ]) {
    const mapped = mapStripeEvent({
      id: "evt_setup",
      type: "checkout.session.completed",
      created: NOW,
      data: { object }
    }, {});
    assert.equal(mapped.handled, true, object.id);
    assert.equal(mapped.update.status, "canceled", object.id);
    assert.equal(mapped.update.paid, false, object.id);
    assert.equal(mapped.update.periodEndFromCharge, undefined, `${object.id}: no interval for nothing bought`);
  }
  // A subscription's checkout with nothing to pay yet (a trial) still entitles.
  const trial = mapStripeEvent({
    id: "evt_trial",
    type: "checkout.session.completed",
    created: NOW,
    data: { object: { id: "cs_trial", mode: "subscription", subscription: "sub_t", payment_status: "no_payment_required" } }
  }, {});
  assert.equal(trial.update.status, "active");
});

test("a completed-but-unpaid session is pending, not active", () => {
  // Delayed payment methods complete the session before the money arrives.
  for (const object of [
    { id: "cs_2", payment_status: "unpaid", status: "complete" },
    { id: "cs_2", payment_status: "unpaid", status: "open" },
    { id: "cs_2", status: "complete" }
  ]) {
    const mapped = mapStripeEvent({ id: "evt_11", type: "checkout.session.completed", data: { object } }, {});
    assert.equal(mapped.update.status, "pending", JSON.stringify(object));
  }
  assert.equal(isCheckoutSessionPaid({ payment_status: "paid" }), true);
  assert.equal(isCheckoutSessionPaid({ payment_status: "no_payment_required" }), true);
  assert.equal(isCheckoutSessionPaid({ status: "complete" }), false);
  assert.equal(isCheckoutSessionPaid(null), false);
});

test("an async payment outcome settles a pending session either way", () => {
  const session = { id: "cs_async", subscription: "sub_async", payment_status: "paid" };
  const succeeded = mapStripeEvent({
    id: "evt_ok",
    type: "checkout.session.async_payment_succeeded",
    data: { object: session }
  }, {});
  assert.equal(succeeded.handled, true);
  assert.equal(succeeded.update.status, "active");
  assert.equal(succeeded.update.claimId, "cs_async");

  const failed = mapStripeEvent({
    id: "evt_no",
    type: "checkout.session.async_payment_failed",
    data: { object: { ...session, payment_status: "unpaid" } }
  }, {});
  assert.equal(failed.handled, true);
  assert.equal(failed.update.status, "canceled");
  assert.equal(failed.update.paymentFailed, true, "the failure is kept until money arrives");
  assert.equal(succeeded.update.paymentFailed, undefined);
  assert.equal(HANDLED_EVENT_TYPES.includes("checkout.session.async_payment_succeeded"), true);
  assert.equal(HANDLED_EVENT_TYPES.includes("checkout.session.async_payment_failed"), true);
});

test("only events that confirm money arrived mark a license paid", () => {
  const event = (type, object) => mapStripeEvent({ id: "evt_p", type, created: NOW, data: { object } }, {});
  const session = { id: "cs_p", subscription: "sub_p" };
  assert.equal(event("checkout.session.completed", { ...session, payment_status: "paid" }).update.paid, true);
  assert.equal(event("checkout.session.completed", { ...session, payment_status: "no_payment_required" }).update.paid, true);
  assert.equal(event("checkout.session.completed", { ...session, payment_status: "unpaid" }).update.paid, false);
  assert.equal(event("checkout.session.async_payment_succeeded", session).update.paid, true);
  assert.equal(event("checkout.session.async_payment_failed", session).update.paid, false);
  assert.equal(event("invoice.paid", { id: "in_p", subscription: "sub_p" }).update.paid, true);
  assert.equal(event("invoice.payment_failed", { id: "in_p", subscription: "sub_p" }).update.paid, undefined);
  assert.equal(event("customer.subscription.updated", { id: "sub_p", status: "active" }).update.paid, undefined);
});

test("a cancellation says when it took effect, and whether it was ever paid for", () => {
  const event = (type, object) => mapStripeEvent({ id: "evt_c", type, created: NOW, data: { object } }, {});
  const failed = event("checkout.session.async_payment_failed", { id: "cs_c", subscription: "sub_c" });
  assert.equal(failed.update.endedAt, NOW, "a failed payment ends when Stripe said so");

  const requested = event("customer.subscription.deleted", {
    id: "sub_c",
    current_period_end: NOW + 1000,
    ended_at: NOW - 5,
    cancellation_details: { reason: "cancellation_requested" }
  });
  assert.equal(requested.update.endedAt, NOW - 5);
  assert.equal(requested.update.endsAt, undefined, "a paid period cancelled early is kept");
  assert.equal(requested.update.periodEnd, NOW + 1000);

  for (const object of [
    { id: "sub_c", current_period_end: NOW + 1000, ended_at: NOW - 5, cancellation_details: { reason: "payment_failed" } },
    { id: "sub_c", current_period_end: NOW + 1000, ended_at: NOW - 5, cancellation_details: { reason: "payment_disputed" } },
    { id: "sub_c", status: "incomplete_expired", current_period_end: NOW + 1000, ended_at: NOW - 5 }
  ]) {
    const type = object.status ? "customer.subscription.updated" : "customer.subscription.deleted";
    assert.equal(event(type, object).update.endsAt, NOW - 5, JSON.stringify(object));
  }

  const live = event("customer.subscription.updated", { id: "sub_c", status: "active" });
  assert.equal(live.update.endedAt, null);
  assert.equal(live.update.terminal, false);
  assert.equal(requested.update.terminal, true, "a deleted subscription never comes back");
});

test("every mapped event carries the time it happened", () => {
  const mapped = mapStripeEvent({
    id: "evt_t",
    type: "customer.subscription.updated",
    created: 1770000123,
    data: { object: { id: "sub_t", status: "active" } }
  }, {});
  assert.equal(mapped.update.occurredAt, 1770000123);

  const undated = mapStripeEvent({
    id: "evt_u",
    type: "customer.subscription.updated",
    data: { object: { id: "sub_u", status: "active" } }
  }, {});
  assert.equal(undated.update.occurredAt, null);
});

test("subscription events map status, plan and period end", () => {
  const env = { STRIPE_PRICE_PRO_YEARLY: "price_y" };
  const subscription = {
    id: "sub_2",
    customer: "cus_2",
    status: "past_due",
    current_period_end: 1780000000,
    items: { data: [{ price: { id: "price_y", recurring: { interval: "year" } } }] }
  };
  const updated = mapStripeEvent({
    id: "evt_12",
    type: "customer.subscription.updated",
    data: { object: subscription }
  }, env);
  assert.equal(updated.update.status, "past_due");
  assert.equal(updated.update.plan, "pro_yearly");
  assert.equal(updated.update.subscriptionId, "sub_2");
  assert.equal(updated.update.periodEnd, 1780000000);

  const deleted = mapStripeEvent({
    id: "evt_13",
    type: "customer.subscription.deleted",
    data: { object: { ...subscription, status: "active" } }
  }, env);
  assert.equal(deleted.update.status, "canceled");
});

test("subscription period end is read from the item on the newer API shape", () => {
  const mapped = mapStripeEvent({
    id: "evt_14",
    type: "customer.subscription.updated",
    data: {
      object: {
        id: "sub_3",
        status: "active",
        items: { data: [{ current_period_end: 1781111111, price: { recurring: { interval: "month" } } }] }
      }
    }
  }, {});
  assert.equal(mapped.update.periodEnd, 1781111111);
  assert.equal(mapped.update.plan, "pro_monthly");
});

test("invoice.paid renews and invoice.payment_failed dunning-flags the same subscription, neither saying its status", () => {
  const paid = mapStripeEvent({
    id: "evt_15",
    type: "invoice.paid",
    created: 1787400000,
    data: {
      object: {
        id: "in_1",
        customer: "cus_3",
        subscription: "sub_4",
        lines: { data: [{ price: { id: "price_m" }, period: { end: 1790000000 } }] }
      }
    }
  }, { STRIPE_PRICE_PRO_MONTHLY: "price_m" });
  // An invoice is money, not the subscription's status (VG-103): Stripe says
  // to "retrieve the associated subscription and confirm that its status is
  // `active` before extending the customer's access", and "A paid invoice
  // doesn't necessarily transition the subscription to `active` when status
  // resolution uses all invoices". Wrong: "active", which put Pro back on an
  // `unpaid` subscription whose customer paid an older invoice.
  assert.equal(paid.update.status, undefined);
  assert.equal(paid.update.moneyOnly, true, "judged by the clock, never moving it");
  assert.equal(paid.update.impliedStatus, "active", "only a license waiting for its first payment is lifted");
  assert.equal(paid.update.paid, true);
  assert.equal(paid.update.subscriptionId, "sub_4");
  assert.equal(paid.update.plan, "pro_monthly");
  assert.equal(paid.update.periodEnd, 1790000000);

  const failed = mapStripeEvent({
    id: "evt_16",
    type: "invoice.payment_failed",
    created: 1790000000,
    data: {
      object: {
        id: "in_2",
        parent: { subscription_details: { subscription: "sub_4" } },
        lines: { data: [{ period: { end: 1792600000 } }] }
      }
    }
  }, {});
  // Wrong: "past_due", which a declined attempt on an `unpaid`
  // subscription's open invoice turned into a grace that entitles. The
  // dunning is a fact with its own time (VG-100), and the failed invoice
  // paid for no period.
  assert.equal(failed.update.status, undefined);
  assert.equal(failed.update.pastDueAt, 1790000000);
  assert.equal(failed.update.periodEnd, undefined);
  assert.equal(failed.update.impliedStatus, undefined);
  assert.equal(failed.update.subscriptionId, "sub_4");
  assert.equal(failed.update.plan, undefined, "unknown plan must not clobber the stored one");
});

test("events we cannot key onto a license are acknowledged but not applied", () => {
  assert.equal(mapStripeEvent({ id: "e", type: "customer.created", data: { object: {} } }, {}).handled, false);
  assert.equal(mapStripeEvent({ id: "e", type: "invoice.paid", data: { object: { lines: { data: [] } } } }, {}).reason, "no_license_identity");
  assert.equal(mapStripeEvent(null, {}).reason, "malformed_event");
  assert.equal(mapStripeEvent({ id: "e", type: "invoice.paid" }, {}).reason, "missing_object");
});
