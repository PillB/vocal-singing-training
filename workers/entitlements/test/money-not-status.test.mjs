/**
 * VG-103: a charge or an invoice must not assert the subscription's status.
 *
 * What the providers document (read 2026-11-30):
 *
 * Stripe, docs.stripe.com/billing/subscriptions/overview ("Subscription
 * statuses" and "Payment statuses"):
 *   - `unpaid`: "Revoke access to your product when the subscription is
 *     `unpaid` [...] To move the subscription to `active`, pay the most recent
 *     non-voided invoice or manually mark it as uncollectible when status
 *     resolution uses the most recent invoice, or settle applicable
 *     outstanding invoices when status resolution uses all invoices."
 *   - a payment that succeeds leaves the subscription "`active`, if the
 *     invoice or invoices governing subscription status are settled;
 *     otherwise, the existing `past_due` or `unpaid` status".
 * Stripe, docs.stripe.com/api/events/types:
 *   - `invoice.payment_failed` "Occurs whenever an invoice payment attempt
 *     fails, due to either a declined payment [...]" (a customer paying the
 *     open invoice of an unpaid subscription by hand with a declined card);
 *   - `customer.subscription.updated` "Occurs whenever a subscription changes
 *     (e.g., [...] changing the status from trial to active)".
 * Stripe, docs.stripe.com/billing/subscriptions/webhooks ("Track active
 * subscriptions"): "After receiving `invoice.paid`, retrieve the associated
 * subscription and confirm that its status is `active` before extending the
 * customer's access expiry date. A paid invoice doesn't necessarily
 * transition the subscription to `active` when status resolution uses all
 * invoices."
 *
 * Mercado Pago, PUT /preapproval/{id} reference: `canceled` is "Preapproval
 * terminated. This is an irreversible state." The authorized-payments guide:
 * an instalment "will be pending in a `waiting for gateway` status until the
 * payment is resolved", so an instalment due before a cancellation can be
 * approved after it. Nothing in the docs says Mercado Pago charges a
 * cancelled preapproval again.
 *
 * The defect, before the fix (src/stripe.js `mapInvoice`: `status: paid ?
 * "active" : "past_due"`; src/mercadopago.js `mapPaymentResource` and
 * `mapAuthorizedPaymentResource`: an approved subscription charge was
 * `status: "active"` and moved the record's clock): an invoice or a charge
 * newer than the subscription's own last event overwrote its status.
 *
 * The fix: an invoice and a subscription's charge are money (`moneyOnly`):
 * judged by the clock, never moving it, and saying no status, except that a
 * paid one lifts a license still waiting for its first payment ("pending",
 * `impliedStatus`). A failed invoice says dunning (`pastDueAt`, VG-100). The
 * subscription's own events say its status. The cost, pinned in
 * test/router.test.mjs: a payer whose subscription event is lost stays at 402
 * until Stripe's retry of it arrives.
 *
 *   - Stripe marked the subscription `unpaid` (no token, 402). The customer
 *     then tries the open invoice with a declined card, or pays an OLDER open
 *     invoice: Stripe leaves the subscription unpaid and sends no subscription
 *     event, but the worker reads past_due / active and hands out Pro until
 *     the rolled-forward period end. Delivered before the unpaid event, the
 *     invoice also makes it stale, with the same result.
 *   - Mercado Pago: a charge approved after the preapproval was cancelled
 *     sets the record "active" for good (no later preapproval event comes for
 *     an irreversible state). Its money buys its interval, which is right and
 *     is kept below as a control; but once that interval is refunded the
 *     routes answer 402 "suspended" (a later payment can bring it back) where
 *     a cancellation answers 403, and nothing will ever charge it again.
 *     Delivered before the cancellation notice, the charge makes the
 *     cancellation stale and the record never reads cancelled at all.
 *
 * Controls, green before the fix and after it: paying the open (most recent)
 * invoice of an unpaid subscription brings Pro back (Stripe sends
 * `invoice.paid` and `customer.subscription.updated` to `active`, either
 * order); a Mercado Pago charge approved after a cancellation still buys the
 * interval it paid for; a still-authorized Mercado Pago subscription whose
 * charge is refunded answers 402, because Mercado Pago charges it again.
 *
 * Every expected value is written by hand from the payloads below.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { handleRequest } from "../src/index.js";
import { ledgerReader } from "../src/ledger.js";
import { hmacSha256Hex, isOpenSubscription } from "../src/license.js";
import { buildMercadoPagoManifest } from "../src/mercadopago.js";
import { getEntitlement, getLicenseIdForClaim, getLicenseIdForSubscription } from "../src/store.js";
import { createAccountEnv, createTestEnv } from "./fixtures.mjs";

const NO_WAIT = { sleep: async () => {}, random: () => 0 };
const DAY = 86400;
/** One month as the store counts a monthly charge (31 days, src/license.js PLAN_INTERVAL_SECONDS.pro_monthly). */
const MONTH = 31 * DAY;
const NOW = Math.floor(Date.now() / 1000);
const iso = (s) => new Date(s * 1000).toISOString();
const ENVS = [["KV", () => createTestEnv()], ["D1", () => createAccountEnv()]];

// ------------------------------------------------------------------ delivery

function post(pathname, raw, headers) {
  return new Request(`https://entitlements.test${pathname}`, {
    method: "POST",
    body: raw,
    headers: { "content-type": "application/json", ...headers }
  });
}

async function answer(res) {
  return { status: res.status, body: await res.json() };
}

async function deliverStripe(env, event) {
  const raw = JSON.stringify(event);
  const ts = Math.floor(Date.now() / 1000);
  const sig = await hmacSha256Hex(env.STRIPE_WEBHOOK_SECRET, `${ts}.${raw}`);
  const a = await answer(await handleRequest(post("/v1/webhooks/stripe", raw, { "Stripe-Signature": `t=${ts},v1=${sig}` }), env, { ledger: NO_WAIT }));
  assert.equal(a.status, 200, `${event.type} ${event.id} answered ${a.status} ${JSON.stringify(a.body)}`);
  return a;
}

let mpSeq = 0;
async function deliverMercadoPago(env, topic, resource) {
  mpSeq += 1;
  const dataId = String(resource.id);
  const notification = { id: 10300 + mpSeq, type: topic, action: "updated", data: { id: dataId } };
  const ts = String(Math.floor(Date.now() / 1000));
  const requestId = `req-vg103-${mpSeq}`;
  const v1 = await hmacSha256Hex(env.MP_WEBHOOK_SECRET, buildMercadoPagoManifest({ dataId, requestId, ts }));
  const fetchImpl = async () => ({ ok: true, status: 200, async json() { return resource; } });
  const req = post("/v1/webhooks/mercadopago", JSON.stringify(notification), { "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": requestId });
  const a = await answer(await handleRequest(req, env, { ledger: NO_WAIT, fetchImpl }));
  assert.equal(a.status, 200, `${topic} ${dataId} answered ${a.status} ${JSON.stringify(a.body)}`);
  return a;
}

async function recordFor(env, provider, subscriptionId) {
  const store = ledgerReader(env);
  const id = await getLicenseIdForSubscription(store, provider, subscriptionId);
  assert.ok(id, `${provider} ${subscriptionId} has a license`);
  return { id, record: await getEntitlement(store, id) };
}

/** The browser's refresh of a licence it holds: the observable answer. */
async function refresh(env, licenseId) {
  const res = await handleRequest(post("/v1/license", JSON.stringify({ licenseId }), { "cf-connecting-ip": "203.0.113.103" }), env, { ledger: NO_WAIT });
  return answer(res);
}

// ------------------------------------------------------------------ Stripe

/*
 * A monthly Stripe subscription, B = NOW - 80 days:
 *   B       in_1 (B .. B+30) paid
 *   B+30    in_2 (B+30 .. B+60) fails: past_due
 *   B+60    the period rolls; in_3 (B+60 .. B+90) fails too: past_due
 *   B+75    retries are over: Stripe marks the subscription `unpaid`
 *           (current_period_end B+90 = NOW+10 days)
 * At B+75 the record must be suspended: no token, 402 "suspended".
 * Then at B+76 (NOW - 4 days) one of:
 *   "declined"  the customer tries in_3, the open invoice, with a declined
 *               card: invoice.payment_failed in_3, nothing else;
 *   "older"     the customer pays in_2, an OLDER open invoice: invoice.paid
 *               in_2; in_3 still governs, so Stripe leaves it unpaid and
 *               sends no subscription event;
 *   "open"      the customer pays in_3, the most recent invoice: invoice.paid
 *               in_3 AND customer.subscription.updated to active.
 */
const B = NOW - 80 * DAY;
const PAID_AT = B + 76 * DAY;
const PRICE = { id: "price_vg103_m", recurring: { interval: "month", interval_count: 1 } };

const subEvent = (id, status, created, periodEnd) => ({
  id, type: "customer.subscription.updated", created,
  data: { object: { id: "sub_vg103", customer: "cus_vg103", status, current_period_end: periodEnd, items: { data: [{ price: PRICE, current_period_end: periodEnd }] } } }
});
const invoiceEvent = (id, type, created, invoiceId, periodStart, periodEnd, pi) => ({
  id, type, created,
  data: { object: {
    id: invoiceId, subscription: "sub_vg103", customer: "cus_vg103", ...(pi ? { payment_intent: pi } : {}),
    lines: { data: [{ period: { start: periodStart, end: periodEnd }, price: { id: PRICE.id } }] }
  } }
});

const STRIPE_SET_UP = [
  { id: "evt_vg103_1", type: "customer.subscription.created", created: B, data: subEvent("x", "active", B, B + 30 * DAY).data },
  invoiceEvent("evt_vg103_2", "invoice.paid", B, "in_vg103_1", B, B + 30 * DAY, "pi_vg103_1"),
  invoiceEvent("evt_vg103_3", "invoice.payment_failed", B + 30 * DAY, "in_vg103_2", B + 30 * DAY, B + 60 * DAY, null),
  subEvent("evt_vg103_4", "past_due", B + 30 * DAY, B + 60 * DAY),
  invoiceEvent("evt_vg103_5", "invoice.payment_failed", B + 60 * DAY, "in_vg103_3", B + 60 * DAY, B + 90 * DAY, null),
  subEvent("evt_vg103_6", "past_due", B + 60 * DAY, B + 90 * DAY)
];
const UNPAID = subEvent("evt_vg103_7", "unpaid", B + 75 * DAY, B + 90 * DAY);
const LATE = {
  declined: [invoiceEvent("evt_vg103_8d", "invoice.payment_failed", PAID_AT, "in_vg103_3", B + 60 * DAY, B + 90 * DAY, null)],
  older: [invoiceEvent("evt_vg103_8o", "invoice.paid", PAID_AT, "in_vg103_2", B + 30 * DAY, B + 60 * DAY, "pi_vg103_2")],
  open: [
    invoiceEvent("evt_vg103_8p", "invoice.paid", PAID_AT, "in_vg103_3", B + 60 * DAY, B + 90 * DAY, "pi_vg103_3"),
    subEvent("evt_vg103_9p", "active", PAID_AT, B + 90 * DAY)
  ]
};

/**
 * Deliver the set-up, the `unpaid` event and the late events of `what`.
 * "provider order": unpaid, then the late events. "late first": the late
 * events are processed before the unpaid event (Stripe retried the unpaid
 * event: it guarantees neither order nor exactly-once, and retries for days).
 * "subscription first" (open only): the subscription's own event before its invoice.
 */
async function stripeUnpaidThen(makeEnv, what, order) {
  const env = makeEnv();
  for (const event of STRIPE_SET_UP) {
    await deliverStripe(env, event);
  }
  const late = order === "subscription first" ? [...LATE[what]].reverse() : LATE[what];
  const sequence = order === "late first" ? [...late, UNPAID] : [UNPAID, ...late];
  for (const event of sequence) {
    await deliverStripe(env, event);
  }
  const { id, record } = await recordFor(env, "stripe", "sub_vg103");
  return { record, answer: await refresh(env, id) };
}

// One test per store and case, so a failure on D1 is not hidden behind one on KV.
for (const [store, makeEnv] of ENVS) {
  test(`Stripe precondition, ${store}: a subscription marked unpaid answers 402 suspended with no token`, async () => {
    const env = makeEnv();
    for (const event of [...STRIPE_SET_UP, UNPAID]) {
      await deliverStripe(env, event);
    }
    const { id, record } = await recordFor(env, "stripe", "sub_vg103");
    assert.equal(record.status, "suspended");
    assert.equal(record.periodEnd, B + 90 * DAY, "the unpaid period rolled forward, ten days ahead");
    const a = await refresh(env, id);
    assert.equal(a.status, 402, JSON.stringify(a.body));
    assert.equal(a.body.reason, "suspended");
    assert.equal(a.body.token, undefined);
  });

  for (const [what, label] of [["declined", "a declined attempt on its open invoice"], ["older", "paying an older invoice"]]) {
    for (const order of ["provider order", "late first"]) {
      test(`VG-103, Stripe, ${store}, ${order}: an unpaid subscription stays suspended after ${label}`, async () => {
        const { record, answer: a } = await stripeUnpaidThen(makeEnv, what, order);
        // Wrong before the fix: the invoice's own "past_due"/"active"
        // overwrote "suspended" (or, processed first, made the unpaid event
        // stale), and the rolled-forward period handed out a token for ten
        // more days, though Stripe left the subscription unpaid and sent no
        // subscription event.
        assert.equal(a.status, 402, `${a.status} ${a.body.reason || ""} status=${a.body.entitlement && a.body.entitlement.status} periodEnd=NOW+${a.body.entitlement && (a.body.entitlement.periodEnd - NOW)}s token=${Boolean(a.body.token)}`);
        assert.equal(a.body.reason, "suspended");
        assert.equal(a.body.token, undefined, "no Pro for an unpaid subscription");
        assert.equal(record.status, "suspended", "Stripe left it unpaid");
      });
    }
  }

  for (const order of ["provider order", "subscription first", "late first"]) {
    test(`VG-103 control, Stripe, ${store}, ${order}: paying the most recent invoice of an unpaid subscription brings Pro back`, async () => {
      const { record, answer: a } = await stripeUnpaidThen(makeEnv, "open", order);
      // Wrong (a careless fix that ignores money): the subscription stays
      // suspended after the customer paid the invoice that governs it.
      assert.equal(record.status, "active");
      assert.equal(a.status, 200, JSON.stringify(a.body));
      assert.ok(typeof a.body.token === "string" && a.body.token.length > 0, "a token");
      assert.equal(a.body.entitlement.periodEnd, B + 90 * DAY, "to the period in_3 paid for");
    });
  }
}

// ------------------------------------------------------------------ Mercado Pago

/*
 * A monthly Mercado Pago subscription, M = NOW - 40 days:
 *   M         authorized, first instalment approved at M + 1h (its month ran
 *             out at M + 1h + 31 days = NOW - 9 days)
 *   M+30      instalment 2 due; its payment is waiting for the gateway
 *   M+30 +1h  the buyer cancels: `cancelled` is irreversible
 *   M+30 +2h  instalment 2 is approved (L = NOW - 10 days + 2h)
 *   NOW-2d    instalment 2 is refunded
 */
const M = NOW - 40 * DAY;
const DUE = M + 30 * DAY;
const CANCEL = DUE + 3600;
const LATE_APPROVAL = DUE + 7200;
const REFUND = NOW - 2 * DAY;

const preapproval = (id, status, updated, next) => ({
  id, status, reason: "Vocal Studio Pro mensual", payer_id: 103,
  auto_recurring: { frequency: 1, frequency_type: "months", transaction_amount: 19.9, currency_id: "PEN" },
  date_created: iso(M), last_modified: iso(updated), next_payment_date: next === null ? null : iso(next)
});

/** A charge of the subscription on `topic`, approved at `approvedAt`, in `status`, last edited at `editedAt`. */
function mpCharge(topic, pre, n, status, dueAt, approvedAt, editedAt) {
  if (topic === "payment") {
    return ["payment", {
      id: 103000 + n, status, preapproval_id: pre, payer: { id: 103 }, transaction_amount: 19.9, currency_id: "PEN",
      date_created: iso(dueAt), date_approved: iso(approvedAt), date_last_updated: iso(editedAt)
    }];
  }
  return ["subscription_authorized_payment", {
    id: 203000 + n, type: "scheduled", preapproval_id: pre, status: "processed", retry_attempt: 1,
    date_created: iso(dueAt - 2 * DAY), debit_date: iso(dueAt), last_modified: iso(editedAt),
    payment: { id: 103000 + n, status, status_detail: status === "approved" ? "accredited" : "refunded", date_approved: iso(approvedAt) }
  }];
}

/**
 * Authorize, pay month one, optionally cancel, the late charge, optionally its refund.
 * @param {string} order "provider order" | "charge first" (the charge processed before the cancellation notice) | "never cancelled".
 */
async function mercadoPagoLateCharge(makeEnv, topic, order, refunded) {
  const env = makeEnv();
  const pre = `pre-vg103-${topic}-${order}`.replace(/\s/g, "");
  const steps = [
    ["subscription_preapproval", preapproval(pre, "authorized", M + 60, M + 30 * DAY)],
    mpCharge(topic, pre, 1, "approved", M + 3600, M + 3600, M + 3605)
  ];
  const cancel = ["subscription_preapproval", preapproval(pre, "cancelled", CANCEL, null)];
  const late = mpCharge(topic, pre, 2, "approved", DUE, LATE_APPROVAL, LATE_APPROVAL + 5);
  if (order === "provider order") {
    steps.push(cancel, late);
  } else if (order === "charge first") {
    steps.push(late, cancel);
  } else {
    steps.push(["subscription_preapproval", preapproval(pre, "authorized", DUE + 60, DUE + 30 * DAY)], late);
  }
  if (refunded) {
    steps.push(mpCharge(topic, pre, 2, "refunded", DUE, LATE_APPROVAL, REFUND));
  }
  for (const [t, resource] of steps) {
    await deliverMercadoPago(env, t, resource);
  }
  const { id, record } = await recordFor(env, "mercadopago", pre);
  return { record, answer: await refresh(env, id) };
}

const MP_TOPICS = ["payment", "subscription_authorized_payment"];

for (const [store, makeEnv] of ENVS) {
  for (const topic of MP_TOPICS) {
    for (const order of ["provider order", "charge first"]) {
      test(`VG-103 control, Mercado Pago, ${store}, ${topic}, ${order}: a charge approved after a cancellation still buys the month it paid for`, async () => {
        const { answer: a } = await mercadoPagoLateCharge(makeEnv, topic, order, false);
        // Wrong (a careless fix that drops the charge): the money arrived and
        // buys nothing. One month from its approval, as the store counts a charge.
        assert.equal(a.status, 200, JSON.stringify(a.body));
        assert.equal(a.body.entitlement.periodEnd, LATE_APPROVAL + MONTH);
      });

      test(`VG-103, Mercado Pago, ${store}, ${topic}, ${order}: a cancelled subscription stays cancelled after a charge approved later`, async () => {
        const { record } = await mercadoPagoLateCharge(makeEnv, topic, order, false);
        // Wrong before the fix: the charge set it "active" ("charge first":
        // the cancellation was then refused as stale), so the worker held an
        // open subscription Mercado Pago calls irreversibly terminated.
        assert.equal(record.status, "canceled", "canceled is irreversible");
      });

      test(`VG-103, Mercado Pago, ${store}, ${topic}, ${order}: the refund of a charge approved after a cancellation answers 403, as the cancellation does`, async () => {
        const { answer: a } = await mercadoPagoLateCharge(makeEnv, topic, order, true);
        // Wrong before the fix: 402 "suspended", which tells the browser a
        // later payment can bring it back; nothing charges a cancelled
        // preapproval.
        assert.equal(a.status, 403, JSON.stringify(a.body));
        assert.equal(a.body.reason, "inactive");
        assert.equal(a.body.token, undefined);
      });
    }

    test(`VG-103 control, Mercado Pago, ${store}, ${topic}: a still-authorized subscription whose charge is refunded answers 402, because it is charged again`, async () => {
      const { record, answer: a } = await mercadoPagoLateCharge(makeEnv, topic, "never cancelled", true);
      // Wrong (a careless fix that answers 403 to every refund): the browser
      // forgets the licence the next charge would bring back.
      assert.equal(record.status, "active");
      assert.equal(a.status, 402, JSON.stringify(a.body));
      assert.equal(a.body.reason, "suspended");
      assert.equal(a.body.token, undefined);
    });
  }
}

/*
 * Found by the red team of round 4: the FIRST instalment. Mercado Pago
 * charges it "after approximately one hour since the subscription", and it
 * "will be pending in a `waiting for gateway` status until the payment is
 * resolved", so it can be approved after the buyer cancelled. Processed
 * while the licence is still "pending" (no `authorized` notice processed
 * yet), its money lifts the pending licence. Round 4 also moved the clock to
 * the approval there, so the cancellation, sent before it, was refused as
 * stale: the subscription stayed active and open for good, answered 402
 * "suspended" after the month the charge bought, and refused every new
 * checkout (409). Round 3 kept it cancelled in both orders; main kept it
 * active and open in both.
 */
const FIRST_DUE = M + 3600;
const FIRST_CANCEL = FIRST_DUE + 600;
const FIRST_APPROVED = M + 7200;

async function mercadoPagoFirstInstalmentAfterCancel(makeEnv, topic, pendingFirst, order) {
  const env = makeEnv();
  const pre = `pre-vg103-first-${topic}-${pendingFirst}-${order}`.replace(/\s/g, "");
  const steps = pendingFirst ? [["subscription_preapproval", preapproval(pre, "pending", M - 120, null)]] : [];
  const charge = mpCharge(topic, pre, 3, "approved", FIRST_DUE, FIRST_APPROVED, FIRST_APPROVED + 5);
  const cancel = ["subscription_preapproval", preapproval(pre, "cancelled", FIRST_CANCEL, null)];
  steps.push(...(order === "charge first" ? [charge, cancel] : [cancel, charge]));
  for (const [t, resource] of steps) {
    await deliverMercadoPago(env, t, resource);
  }
  const { id, record } = await recordFor(env, "mercadopago", pre);
  return { record, answer: await refresh(env, id) };
}

for (const [store, makeEnv] of ENVS) {
  for (const topic of MP_TOPICS) {
    for (const pendingFirst of [true, false]) {
      const start = pendingFirst ? "a pending subscription" : "a subscription first heard of through its charge";
      for (const order of ["provider order", "charge first"]) {
        test(`VG-103, Mercado Pago, ${store}, ${topic}, ${order}: ${start} cancelled before its first instalment was approved stays cancelled and closed`, async () => {
          const { record, answer: a } = await mercadoPagoFirstInstalmentAfterCancel(makeEnv, topic, pendingFirst, order);
          const label = `${JSON.stringify(a.body)}, status ${record.status}`;
          assert.equal(record.status, "canceled", label);
          assert.equal(isOpenSubscription(record), false, label);
          // The month the late charge bought ended nine days ago: over, and
          // nothing charges a cancelled preapproval again.
          assert.equal(a.status, 403, label);
          assert.equal(a.body.reason, "inactive", label);
        });
      }
    }
  }
}

// ------------------------------------------------------------------ a pause is not an ending

/*
 * Mercado Pago's `paused` is reversible, and this worker reads it as
 * "canceled" (mapPreapprovalStatus), so a charge can no longer be what
 * reopens it: the preapproval's own `authorized` notice is. A monthly
 * subscription, P = NOW - 20 days: authorized and charged at P, paused at
 * P+5, reactivated at P+8, charged again at P+8 +1h.
 */
const P = NOW - 20 * DAY;
const PAUSE = P + 5 * DAY;
const RESUME = P + 8 * DAY;
const CHARGE_2 = RESUME + 3600;

async function mercadoPagoPausedThenResumed(makeEnv, topic, order) {
  const env = makeEnv();
  const pre = `pre-vg103-pause-${topic}`;
  const resumed = ["subscription_preapproval", preapproval(pre, "authorized", RESUME, RESUME + 30 * DAY)];
  const charge2 = mpCharge(topic, pre, 4, "approved", RESUME, CHARGE_2, CHARGE_2 + 5);
  const steps = [
    ["subscription_preapproval", preapproval(pre, "authorized", P + 60, P + 30 * DAY)],
    mpCharge(topic, pre, 3, "approved", P + 3600, P + 3600, P + 3605),
    ["subscription_preapproval", preapproval(pre, "paused", PAUSE, null)],
    ...(order === "provider order" ? [resumed, charge2] : [charge2])
  ];
  for (const [t, resource] of steps) {
    await deliverMercadoPago(env, t, resource);
  }
  const before = await recordFor(env, "mercadopago", pre);
  if (order !== "provider order") {
    await deliverMercadoPago(env, ...resumed);
  }
  const { id, record } = await recordFor(env, "mercadopago", pre);
  return { before: before.record, record, answer: await refresh(env, id) };
}

for (const [store, makeEnv] of ENVS) {
  for (const topic of MP_TOPICS) {
    for (const order of ["provider order", "reactivation notified last"]) {
      // Only the provider order is a control (green on main too): on main the
      // charge said "active", which the other order's cost pin below refuses.
      test(`VG-103${order === "provider order" ? " control" : ""}, Mercado Pago, ${store}, ${topic}, ${order}: a paused subscription reactivated and charged again is open, with the month it paid for`, async () => {
        const { before, record, answer: a } = await mercadoPagoPausedThenResumed(makeEnv, topic, order);
        // Wrong (a careless fix that also drops the preapproval's own
        // notice, or freezes a "canceled" status): it stays cancelled, and a
        // second checkout is let through for a subscription still charging.
        assert.equal(record.status, "active");
        assert.equal(isOpenSubscription(record), true, "the checkout guard sees it open");
        assert.equal(a.status, 200, JSON.stringify(a.body));
        assert.equal(a.body.entitlement.periodEnd, CHARGE_2 + MONTH, "the month the second charge bought");
        if (order !== "provider order") {
          // The cost of the rule, pinned: until the reactivation notice
          // arrives, the charge buys its month but cannot say the
          // subscription is open again, so the record reads cancelled.
          assert.equal(before.status, "canceled", "a charge does not reopen it");
          assert.equal(before.periodEnd, CHARGE_2 + MONTH, "but its money counts at once");
        }
      });
    }
  }
}

// ------------------------------------------------------------------ round 2: what money still settles

/*
 * Found by the red team of this fix. A subscription bought through a Payment
 * Link with a delayed method (SEPA Direct Debit), the price table filled in
 * and no `metadata.plan` on the link: Stripe makes the subscription active
 * at once ("a subscription can become `active` while its first payment is
 * still processing ... wait for the `invoice.paid` event"), the checkout
 * completes unpaid, a second later, and says "pending"; days later the
 * invoice is paid and the async payment succeeds, and nothing changes the
 * subscription's status, so no subscription event follows. Since the invoice
 * says no status (VG-103), the record stayed "pending" (202) for the whole
 * month, in all 24 orders; on main the invoice said "active". "Pending" means
 * waiting for the first money, so the money settles it.
 */
const SEPA_T0 = NOW - 3 * DAY;
const SEPA_SETTLED = NOW - 120;
const SEPA_END = SEPA_T0 + 30 * DAY;
const SEPA_PRICE = { id: "price_vg103_sepa", recurring: { interval: "month", interval_count: 1 } };
const sepaSub = { id: "sub_vg103s", customer: "cus_vg103s", status: "active", current_period_end: SEPA_END, items: { data: [{ price: SEPA_PRICE, current_period_end: SEPA_END }] } };
const sepaSession = (paymentStatus) => ({ id: "cs_vg103s", object: "checkout.session", mode: "subscription", subscription: "sub_vg103s", customer: "cus_vg103s", payment_status: paymentStatus, status: "complete" });
const SEPA = {
  created: { id: "evt_s1", type: "customer.subscription.created", created: SEPA_T0, data: { object: sepaSub } },
  checkout: { id: "evt_s2", type: "checkout.session.completed", created: SEPA_T0 + 1, data: { object: sepaSession("unpaid") } },
  invoicePaid: { id: "evt_s3", type: "invoice.paid", created: SEPA_SETTLED, data: { object: { id: "in_vg103s", subscription: "sub_vg103s", customer: "cus_vg103s", payment_intent: "pi_vg103s", lines: { data: [{ period: { start: SEPA_T0, end: SEPA_END }, price: { id: SEPA_PRICE.id } }] } } } },
  settled: { id: "evt_s4", type: "checkout.session.async_payment_succeeded", created: SEPA_SETTLED, data: { object: sepaSession("paid") } }
};
const SEPA_ENVS = [["KV", () => createTestEnv({ STRIPE_PRICE_PRO_MONTHLY: SEPA_PRICE.id })], ["D1", () => createAccountEnv({ STRIPE_PRICE_PRO_MONTHLY: SEPA_PRICE.id })]];

function permutationsOf(items) {
  return items.length <= 1 ? [items] : items.flatMap((x, i) => permutationsOf([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [x, ...rest]));
}

async function stripeAnswer(makeEnv, events, subscriptionId) {
  const env = makeEnv();
  for (const event of events) {
    await deliverStripe(env, event);
  }
  const { id, record } = await recordFor(env, "stripe", subscriptionId);
  return { record, answer: await refresh(env, id) };
}

for (const [store, makeEnv] of SEPA_ENVS) {
  test(`VG-103, Stripe, ${store}: a SEPA subscriber whose money cleared is Pro in all 24 orders, with no subscription event after the money`, async () => {
    for (const order of permutationsOf([SEPA.created, SEPA.checkout, SEPA.invoicePaid, SEPA.settled])) {
      const { record, answer: a } = await stripeAnswer(makeEnv, order, "sub_vg103s");
      // Wrong before round 2: 202 "pending" until the next renewal.
      assert.equal(a.status, 200, `${order.map((e) => e.id).join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}`);
      assert.equal(record.periodEnd, SEPA_END, order.map((e) => e.id).join(" > "));
    }
  });

  test(`VG-103, Stripe, ${store}: the same subscriber heard only through invoice.paid is Pro in all six orders, a later "pending" checkout included`, async () => {
    // With no async_payment_succeeded, nothing after the money moves the
    // record's clock past the checkout's "pending" (SEPA_T0 + 1), so the
    // checkout processed last is not stale. Main kept 200 here (its invoice
    // said "active" and moved the clock); letting that "pending" re-pend a
    // record whose money is confirmed answers 202 for the whole month.
    for (const order of permutationsOf([SEPA.created, SEPA.checkout, SEPA.invoicePaid])) {
      const { record, answer: a } = await stripeAnswer(makeEnv, order, "sub_vg103s");
      assert.equal(a.status, 200, `${order.map((e) => e.id).join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}`);
    }
  });

  test(`VG-103 control, Stripe, ${store}: the same subscriber before the money clears waits (202), in either order`, async () => {
    for (const order of [[SEPA.created, SEPA.checkout], [SEPA.checkout, SEPA.created]]) {
      const { answer: a } = await stripeAnswer(makeEnv, order, "sub_vg103s");
      assert.equal(a.status, 202, `${order.map((e) => e.id).join(" > ")}: ${JSON.stringify(a.body)}`);
    }
  });
}

/*
 * QA-W-07's shape after VG-103: a renewal that failed, heard only through its
 * invoice (the subscription's own past_due late or lost). On main the failed
 * invoice said past_due and moved the period to the end of the month nobody
 * paid for (200 throughout it; a whole year on a yearly plan). Round 1 made
 * it money only, and the record read as a period that simply ran out: 403,
 * and a browser without an account forgets its licence, though Stripe is
 * still retrying and a retry that goes through brings Pro back. The record
 * knows the renewal failed (`dunningStateAt`), so it answers 402 now.
 */
const W_B = NOW - 40 * DAY;
const W_E1 = W_B + 30 * DAY;
const W_E2 = W_E1 + 30 * DAY;
const W_SET_UP = [
  { id: "evt_w1", type: "customer.subscription.created", created: W_B, data: subEvent("x", "active", W_B, W_E1).data },
  invoiceEvent("evt_w2", "invoice.paid", W_B, "in_w1", W_B, W_E1, "pi_w1")
];
const W_FAILED = invoiceEvent("evt_w3", "invoice.payment_failed", W_E1 + 3600, "in_w2", W_E1, W_E2, null);
const W_RETRY_PAID = invoiceEvent("evt_w4", "invoice.paid", W_E1 + 3 * DAY, "in_w2", W_E1, W_E2, "pi_w2");

for (const [store, makeEnv] of ENVS) {
  test(`VG-103, Stripe, ${store}: a renewal that failed, heard only through its invoice, answers 402 after the paid period, not 200 and not 403`, async () => {
    const { record, answer: a } = await stripeAnswer(makeEnv, [...W_SET_UP, W_FAILED], "sub_vg103");
    // Wrong on main: 200 to W_E2 (status past_due). Wrong in round 1: 403 "inactive".
    assert.equal(record.periodEnd, W_E1, "no month nobody paid for");
    assert.equal(a.status, 402, JSON.stringify(a.body));
    assert.equal(a.body.reason, "suspended");
  });

  test(`VG-103 control, Stripe, ${store}: the retry paid brings Pro back, and a period that ran out with nothing failed answers 403`, async () => {
    const retried = await stripeAnswer(makeEnv, [...W_SET_UP, W_FAILED, W_RETRY_PAID], "sub_vg103");
    assert.equal(retried.answer.status, 200, JSON.stringify(retried.answer.body));
    assert.equal(retried.record.periodEnd, W_E2);
    const ranOut = await stripeAnswer(makeEnv, W_SET_UP, "sub_vg103");
    assert.equal(ranOut.answer.status, 403, JSON.stringify(ranOut.answer.body));
  });
}

// ------------------------------------------------------------------ round 3: what the round-2 rules broke

/*
 * Found by the red team of round 2. A SEPA subscription bought in Checkout:
 * Stripe makes it active at once, and when the debit fails "the invoice
 * remains `open` and the subscription becomes `past_due`"; the checkout says
 * async_payment_failed ("Email the customer and request that they attempt
 * the payment again"). The customer then pays the open invoice: invoice.paid
 * and customer.subscription.updated to active ("pay the most recent
 * non-voided invoice"). The failed debit leaves the license refused until
 * money arrives, so the "active" processed before the money is held back;
 * since the invoice stopped saying "active" (VG-103), nothing lifted the
 * refusal, the record stayed "canceled" (no billing rail, no checkout guard),
 * and a failure redelivered after the payment cut the month at the failed
 * debit (403, the browser forgets its licence). On main the invoice said
 * "active": 200 and open in every order.
 */
const F_T0 = NOW - 6 * DAY;
const F_FAILED = F_T0 + 4 * DAY;
const F_PAID = F_T0 + 5 * DAY;
const F_END = F_T0 + 30 * DAY;
const F_PRICE = { id: "price_vg103_failed_first", recurring: { interval: "month", interval_count: 1 } };
const fSub = (status) => ({ id: "sub_vg103f", customer: "cus_vg103f", status, current_period_end: F_END, items: { data: [{ price: F_PRICE, current_period_end: F_END }] } });
const fSession = (paymentStatus) => ({ id: "cs_vg103f", object: "checkout.session", mode: "subscription", subscription: "sub_vg103f", customer: "cus_vg103f", payment_status: paymentStatus, status: "complete" });
const fInvoice = (paid) => ({ id: "in_vg103f", subscription: "sub_vg103f", customer: "cus_vg103f", billing_reason: "subscription_create", ...(paid ? { payment_intent: "pi_vg103f" } : {}), lines: { data: [{ period: { start: F_T0, end: F_END }, price: { id: F_PRICE.id } }] } });
const FAILED_FIRST = {
  setUp: [
    { id: "evt_f1", type: "customer.subscription.created", created: F_T0, data: { object: fSub("active") } },
    { id: "evt_f2", type: "checkout.session.completed", created: F_T0 + 1, data: { object: fSession("unpaid") } }
  ],
  asyncFailed: { id: "evt_f3", type: "checkout.session.async_payment_failed", created: F_FAILED, data: { object: fSession("unpaid") } },
  invoiceFailed: { id: "evt_f4", type: "invoice.payment_failed", created: F_FAILED, data: { object: fInvoice(false) } },
  pastDue: { id: "evt_f5", type: "customer.subscription.updated", created: F_FAILED, data: { object: fSub("past_due") } },
  invoicePaid: { id: "evt_f6", type: "invoice.paid", created: F_PAID, data: { object: fInvoice(true) } },
  active: { id: "evt_f7", type: "customer.subscription.updated", created: F_PAID, data: { object: fSub("active") } }
};
const F_ENVS = [["KV", () => createTestEnv({ STRIPE_PRICE_PRO_MONTHLY: F_PRICE.id })], ["D1", () => createAccountEnv({ STRIPE_PRICE_PRO_MONTHLY: F_PRICE.id })]];

for (const [store, makeEnv] of F_ENVS) {
  test(`VG-103, Stripe, ${store}: a SEPA debit that failed, then the open invoice paid, is Pro and active, with the subscription open, in all 120 orders`, async () => {
    const { asyncFailed, invoiceFailed, pastDue, invoicePaid, active } = FAILED_FIRST;
    for (const order of permutationsOf([asyncFailed, invoiceFailed, pastDue, invoicePaid, active])) {
      const { record, answer: a } = await stripeAnswer(makeEnv, [...FAILED_FIRST.setUp, ...order], "sub_vg103f");
      const label = `${order.map((e) => e.id).join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}, periodEnd ${record.periodEnd - NOW}`;
      // Wrong in round 2: 200 with the record "canceled" (not open), or 403
      // with the month cut at the failed debit. Wrong in round 3: "past_due"
      // on the paid subscriber in five orders, shown as a payment pending
      // until the subscription's next event.
      assert.equal(a.status, 200, label);
      assert.equal(isOpenSubscription(record), true, label);
      assert.equal(record.status, "active", label);
    }
  });

  test(`VG-103 control, Stripe, ${store}: the same debit failed and not paid is refused (402) and keeps its licence, in all six orders`, async () => {
    const { asyncFailed, invoiceFailed, pastDue } = FAILED_FIRST;
    for (const order of permutationsOf([asyncFailed, invoiceFailed, pastDue])) {
      const { answer: a } = await stripeAnswer(makeEnv, [...FAILED_FIRST.setUp, ...order], "sub_vg103f");
      assert.equal(a.status, 402, `${order.map((e) => e.id).join(" > ")}: ${JSON.stringify(a.body)}`);
    }
  });
}

/*
 * Found by the red team of round 3: the same failed debit, and Stripe's own
 * dunning marks the subscription `unpaid` before the customer pays ("After
 * retries end, your failed payment settings [...] determine whether the
 * subscription remains past_due or changes to unpaid"); paying the most
 * recent invoice makes it active again. In round 3 the lift by money did not
 * move the record's clock, so an `unpaid` sent before the payment and
 * processed after it overwrote the lifted "active"; and an
 * async_payment_failed processed after the `unpaid` left a refused record the
 * money did not lift, because only a "canceled" one counted as waiting for
 * its first money. Both left the paying customer at 402 "suspended", with the
 * subscription's own "active" already dropped, until its next event. Main
 * answered 200 in every order (its invoice said "active" and moved the clock).
 */
const F_UNPAID = { id: "evt_f8", type: "customer.subscription.updated", created: F_FAILED + 12 * 3600, data: { object: fSub("unpaid") } };

/*
 * Found by the red team of round 3: the same failed debit, paid two hours
 * before the renewal, and the renewal paid too, with the payment's events
 * delivered after the renewal's (Stripe retries a failed delivery "for up to
 * three days"). The failed debit held the renewal's snapshot back, and
 * dropped its time with it; the money lifted the hold but not the clock, so
 * the first month's own "active", sent at the payment and processed last,
 * was taken for the newest and put the period back to the first month's end:
 * 403, though both months were paid. Main answered 200 to the renewed end.
 */
const N_R = NOW - 5 * DAY;
const N_T0 = N_R - 30 * DAY;
const N_F = N_T0 + 6 * DAY;
const N_P = N_R - 7200;
const N_END2 = N_R + 30 * DAY;
const nSub = (status, end) => ({ id: "sub_vg103n", customer: "cus_vg103n", status, current_period_end: end, items: { data: [{ price: F_PRICE, current_period_end: end }] } });
const nSession = { id: "cs_vg103n", object: "checkout.session", mode: "subscription", subscription: "sub_vg103n", customer: "cus_vg103n", payment_status: "unpaid", status: "complete" };
const nInvoice = (invoiceId, reason, start, end, paid) => ({
  id: invoiceId, subscription: "sub_vg103n", customer: "cus_vg103n", billing_reason: reason, ...(paid ? { payment_intent: `pi_${invoiceId}` } : {}),
  lines: { data: [{ period: { start, end }, price: { id: F_PRICE.id } }] }
});
const NEAR_RENEWAL = {
  setUp: [
    { id: "evt_n1", type: "customer.subscription.created", created: N_T0, data: { object: nSub("active", N_R) } },
    { id: "evt_n2", type: "checkout.session.completed", created: N_T0 + 1, data: { object: nSession } },
    { id: "evt_n3", type: "checkout.session.async_payment_failed", created: N_F, data: { object: nSession } },
    { id: "evt_n4", type: "invoice.payment_failed", created: N_F, data: { object: nInvoice("in_vg103n1", "subscription_create", N_T0, N_R, false) } },
    { id: "evt_n5", type: "customer.subscription.updated", created: N_F, data: { object: nSub("past_due", N_R) } }
  ],
  firstPaid: { id: "evt_n6", type: "invoice.paid", created: N_P, data: { object: nInvoice("in_vg103n1", "subscription_create", N_T0, N_R, true) } },
  firstActive: { id: "evt_n7", type: "customer.subscription.updated", created: N_P, data: { object: nSub("active", N_R) } },
  renewed: { id: "evt_n8", type: "customer.subscription.updated", created: N_R, data: { object: nSub("active", N_END2) } },
  renewalPaid: { id: "evt_n9", type: "invoice.paid", created: N_R + 3600, data: { object: nInvoice("in_vg103n2", "subscription_cycle", N_R, N_END2, true) } },
  renewalFailed: { id: "evt_n10", type: "invoice.payment_failed", created: N_R + 3600, data: { object: nInvoice("in_vg103n2", "subscription_cycle", N_R, N_END2, false) } },
  renewalPastDue: { id: "evt_n11", type: "customer.subscription.updated", created: N_R + 3600, data: { object: nSub("past_due", N_END2) } }
};

for (const [store, makeEnv] of F_ENVS) {
  test(`VG-103, Stripe, ${store}: a SEPA debit that failed, then marked unpaid, then paid, is Pro and active in all 720 orders`, async () => {
    const { asyncFailed, invoiceFailed, pastDue, invoicePaid, active } = FAILED_FIRST;
    for (const order of permutationsOf([asyncFailed, invoiceFailed, pastDue, F_UNPAID, invoicePaid, active])) {
      const { record, answer: a } = await stripeAnswer(makeEnv, [...FAILED_FIRST.setUp, ...order], "sub_vg103f");
      const label = `${order.map((e) => e.id).join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}`;
      // Wrong in round 3: 402 "suspended" in 60 orders, "past_due" in 12.
      assert.equal(a.status, 200, label);
      assert.equal(record.status, "active", label);
    }
  });

  test(`VG-103 control, Stripe, ${store}: the same debit marked unpaid and not paid is refused (402), in all 24 orders`, async () => {
    const { asyncFailed, invoiceFailed, pastDue } = FAILED_FIRST;
    for (const order of permutationsOf([asyncFailed, invoiceFailed, pastDue, F_UNPAID])) {
      const { answer: a } = await stripeAnswer(makeEnv, [...FAILED_FIRST.setUp, ...order], "sub_vg103f");
      assert.equal(a.status, 402, `${order.map((e) => e.id).join(" > ")}: ${JSON.stringify(a.body)}`);
    }
  });

  test(`VG-103, Stripe, ${store}: a SEPA debit that failed, paid just before a paid renewal, is Pro to the renewed end in all 24 orders`, async () => {
    const { firstPaid, firstActive, renewed, renewalPaid } = NEAR_RENEWAL;
    for (const order of permutationsOf([firstPaid, firstActive, renewed, renewalPaid])) {
      const { record, answer: a } = await stripeAnswer(makeEnv, [...NEAR_RENEWAL.setUp, ...order], "sub_vg103n");
      const label = `${order.map((e) => e.id).join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}, periodEnd ${record.periodEnd - NOW}`;
      // Wrong in round 3: 403 with the first month's end in three orders.
      assert.equal(a.status, 200, label);
      assert.equal(record.status, "active", label);
      assert.equal(record.periodEnd, N_END2, label);
    }
  });

  test(`VG-103, Stripe, ${store}: the same debit paid, then a renewal that failed, is past due to the renewed end in all 24 orders`, async () => {
    // Found by the round-4 sweep: the renewal's past_due, processed before the
    // first payment, was held back by the failed debit and dropped, so the
    // lift said "active" on the first month's ended period with a debt open:
    // 402 where Stripe's own order gives the past-due grace (200 to the
    // renewed end), in 12 of the 24 orders in round 3. Main answered 403 in 8.
    const { firstPaid, firstActive, renewalFailed, renewalPastDue } = NEAR_RENEWAL;
    for (const order of permutationsOf([firstPaid, firstActive, renewalFailed, renewalPastDue])) {
      const { record, answer: a } = await stripeAnswer(makeEnv, [...NEAR_RENEWAL.setUp, ...order], "sub_vg103n");
      const label = `${order.map((e) => e.id).join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}, periodEnd ${record.periodEnd - NOW}`;
      assert.equal(a.status, 200, label);
      assert.equal(record.status, "past_due", label);
      assert.equal(record.periodEnd, N_END2, label);
    }
  });

  test(`VG-103, Stripe, ${store}: the same debit paid, a renewal that failed, and the failure notice itself processed late, is past due to the renewed end in all 24 orders`, async () => {
    // Found while checking round 5: when the renewal's "active" is processed
    // before the failed debit's own notice, that notice is older and changes
    // no state, the renewal's past_due after it is held back, and the money
    // for the first month, older than the renewal, changed no state either:
    // the hold was lifted with the past_due still held, and the payer showed
    // "active": round 4 in 1 of these 24 orders (and in 210 of the 5,040
    // orders of a longer history), main and round 3 in 4. The past_due is
    // now applied when older money lifts the hold.
    const [created, checkout, asyncFailed, firstFailed, firstPastDue] = NEAR_RENEWAL.setUp;
    const { firstPaid, firstActive, renewed, renewalFailed, renewalPastDue } = NEAR_RENEWAL;
    const groups = { failed: [asyncFailed, firstFailed, firstPastDue], paid: [firstPaid, firstActive], renewed: [renewed], renewalFailed: [renewalFailed, renewalPastDue] };
    for (const order of permutationsOf(Object.keys(groups))) {
      const { record, answer: a } = await stripeAnswer(makeEnv, [created, checkout, ...order.flatMap((k) => groups[k])], "sub_vg103n");
      const label = `${order.join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}, periodEnd ${record.periodEnd - NOW}`;
      assert.equal(a.status, 200, label);
      assert.equal(record.status, "past_due", label);
      assert.equal(record.periodEnd, N_END2, label);
    }
  });

  test(`VG-103, Stripe, ${store}: the same history, the renewal then paid on retry, keeps the renewed month when the first month's payment is refunded, in all 120 orders, also with a card saved after paying`, async () => {
    // Money that lifts the hold onto the renewal's period did not pay for it:
    // named that period's buyer, it kept the renewal's own payment from
    // claiming it, and refunding the first month ended a renewal paid by its
    // own invoice (403 in 24 of these 480 checks on round 5, 12 on round 4;
    // `main` right). The card the customer paid with, saved to the subscription ten
    // minutes later, sends a snapshot after the money; processed first, it
    // makes the money older than the record's state, and the lift goes
    // through `liftHoldByOlderMoney`. Control: refunding the renewal's
    // payment ends it.
    const [created, checkout, asyncFailed, firstFailed, firstPastDue] = NEAR_RENEWAL.setUp;
    const { firstPaid, firstActive, renewed, renewalFailed, renewalPastDue } = NEAR_RENEWAL;
    const retried = [
      { id: "evt_n12", type: "invoice.paid", created: N_R + 2 * DAY, data: { object: nInvoice("in_vg103n2", "subscription_cycle", N_R, N_END2, true) } },
      { id: "evt_n13", type: "customer.subscription.updated", created: N_R + 2 * DAY, data: { object: nSub("active", N_END2) } }
    ];
    const groups = { failed: [asyncFailed, firstFailed, firstPastDue], paid: [firstPaid, firstActive], renewed: [renewed], renewalFailed: [renewalFailed, renewalPastDue], retried };
    const refund = (invoiceId, chargedAt) => ({ id: `evt_n_refund_${invoiceId}`, type: "charge.refunded", created: N_R + 4 * DAY, data: { object: {
      id: `ch_${invoiceId}`, object: "charge", payment_intent: `pi_${invoiceId}`, customer: "cus_vg103n", created: chargedAt, refunded: true, amount: 1990, amount_refunded: 1990
    } } });
    const cardSaved = { id: "evt_n14", type: "customer.subscription.updated", created: N_P + 600, data: { object: nSub("active", N_R) } };
    for (const order of permutationsOf(Object.keys(groups))) {
      for (const lead of [[], [cardSaved]]) {
        const events = [created, checkout, ...lead, ...order.flatMap((k) => groups[k])];
        const label = `${lead.length ? "cardSaved > " : ""}${order.join(" > ")}`;
        const first = await stripeAnswer(makeEnv, [...events, refund("in_vg103n1", N_P)], "sub_vg103n");
        assert.equal(first.answer.status, 200, `${label}, first month refunded: ${JSON.stringify(first.answer.body)}, periodEnd ${first.record.periodEnd - NOW}`);
        assert.equal(first.record.periodEnd, N_END2, `${label}, first month refunded`);
        const renewal = await stripeAnswer(makeEnv, [...events, refund("in_vg103n2", N_R + 2 * DAY)], "sub_vg103n");
        assert.equal(renewal.answer.status, 403, `${label}, renewal refunded: ${JSON.stringify(renewal.answer.body)}, periodEnd ${renewal.record.periodEnd - NOW}`);
      }
    }
  });

  test(`VG-103 control, Stripe, ${store}: the same renewal with no failed debit is Pro to the renewed end with the first month's events last`, async () => {
    const { firstPaid, firstActive, renewed, renewalPaid } = NEAR_RENEWAL;
    const { record, answer: a } = await stripeAnswer(makeEnv, [NEAR_RENEWAL.setUp[0], renewed, renewalPaid, firstPaid, firstActive], "sub_vg103n");
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(record.periodEnd, N_END2);
  });
}

/*
 * Found by the red team of round 4: the same failed debit, and the
 * subscription renews while past due, so Stripe rolls its period on and the
 * renewal's invoice is billed too. Stripe keeps it past due while its most
 * recent invoice is open: a payment leaves it "`active`, if the invoice or
 * invoices governing subscription status are settled; otherwise, the
 * existing `past_due` or `unpaid` status". The customer then pays the OLDER
 * first invoice: still past due, on the renewed period, with the grace that
 * gives (200), and no subscription event. Round 4 read that money as the
 * subscription's state: it dropped the renewal held back by the failed
 * debit when the money was newer, said "active" on the first month's ended
 * period, and moved the clock past the renewal's own snapshot: 403 in 70 of
 * the 120 orders, the provider's own order included, and the payer shown
 * active in 20 more. Main answered 403 in 60 and showed "active" in the
 * rest; round 3 was wrong in 20. Money for an older invoice now settles
 * nothing about a later period.
 */
const O_T0 = NOW - 40 * DAY;
const O_PE1 = O_T0 + 30 * DAY;
const O_PE2 = O_PE1 + 30 * DAY;
const O_F = O_T0 + 4 * DAY;
const oSub = (status, end) => ({ id: "sub_vg103o", customer: "cus_vg103o", status, current_period_end: end, items: { data: [{ price: F_PRICE, current_period_end: end }] } });
const oSession = { id: "cs_vg103o", object: "checkout.session", mode: "subscription", subscription: "sub_vg103o", customer: "cus_vg103o", payment_status: "unpaid", status: "complete" };
const oInvoice = (invoiceId, reason, start, end, paid) => ({
  id: invoiceId, subscription: "sub_vg103o", customer: "cus_vg103o", billing_reason: reason, ...(paid ? { payment_intent: `pi_${invoiceId}` } : {}),
  lines: { data: [{ period: { start, end }, price: { id: F_PRICE.id } }] }
});
const oEvent = (id, type, created, object) => ({ id, type, created, data: { object } });
const OLDER_PAID = {
  setUp: [
    oEvent("evt_o1", "customer.subscription.created", O_T0, oSub("active", O_PE1)),
    oEvent("evt_o2", "checkout.session.completed", O_T0 + 1, oSession)
  ],
  asyncFailed: [oEvent("evt_o3", "checkout.session.async_payment_failed", O_F, oSession)],
  firstFailed: [
    oEvent("evt_o4", "invoice.payment_failed", O_F, oInvoice("in_vg103o1", "subscription_create", O_T0, O_PE1, false)),
    oEvent("evt_o5", "customer.subscription.updated", O_F, oSub("past_due", O_PE1))
  ],
  renewal: [oEvent("evt_o6", "customer.subscription.updated", O_PE1, oSub("past_due", O_PE2))],
  renewalFailed: [oEvent("evt_o7", "invoice.payment_failed", O_PE1 + 3 * DAY, oInvoice("in_vg103o2", "subscription_cycle", O_PE1, O_PE2, false))],
  firstPaidLate: [oEvent("evt_o8", "invoice.paid", O_PE1 + 4 * DAY, oInvoice("in_vg103o1", "subscription_create", O_T0, O_PE1, true))],
  // The first invoice paid half an hour into the renewal, before its invoice
  // was attempted: Stripe makes the subscription active on the renewed period.
  firstPaidSoon: [
    oEvent("evt_o9", "invoice.paid", O_PE1 + 1800, oInvoice("in_vg103o1", "subscription_create", O_T0, O_PE1, true)),
    oEvent("evt_o10", "customer.subscription.updated", O_PE1 + 1800, oSub("active", O_PE2))
  ],
  // The renewal's own invoice paid: the most recent one, so active.
  renewalPaid: [
    oEvent("evt_o11", "invoice.paid", O_PE1 + 3 * DAY, oInvoice("in_vg103o2", "subscription_cycle", O_PE1, O_PE2, true)),
    oEvent("evt_o12", "customer.subscription.updated", O_PE1 + 3 * DAY, oSub("active", O_PE2))
  ]
};

async function olderPaidRun(makeEnv, groups, order) {
  return stripeAnswer(makeEnv, [...OLDER_PAID.setUp, ...order.flatMap((k) => groups[k])], "sub_vg103o");
}

for (const [store, makeEnv] of F_ENVS) {
  test(`VG-103, Stripe, ${store}: a SEPA debit that failed, a renewal that failed too, then the older first invoice paid, is past due to the renewed end in all 120 orders`, async () => {
    const { asyncFailed, firstFailed, renewal, renewalFailed, firstPaidLate } = OLDER_PAID;
    const groups = { asyncFailed, firstFailed, renewal, renewalFailed, firstPaidLate };
    for (const order of permutationsOf(Object.keys(groups))) {
      const { record, answer: a } = await olderPaidRun(makeEnv, groups, order);
      const label = `${order.join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}, periodEnd ${record.periodEnd - NOW}`;
      assert.equal(a.status, 200, label);
      assert.equal(record.status, "past_due", label);
      assert.equal(record.periodEnd, O_PE2, label);
    }
  });

  test(`VG-103, Stripe, ${store}: the same debit, the first invoice paid as the subscription renews, is Pro and active to the renewed end in all 120 orders`, async () => {
    // Wrong on main and round 4 in 15 of the 120 orders: 403 on the first
    // month's ended period when the renewal's active and the money share a
    // second and the active is processed first. Round 3 was wrong in 20: 8
    // at 403, 10 past due to the renewed end, 2 at 402.
    const { asyncFailed, firstFailed, renewal, firstPaidSoon } = OLDER_PAID;
    const groups = { asyncFailed, firstFailed, renewal, paid: firstPaidSoon.slice(0, 1), active: firstPaidSoon.slice(1) };
    for (const order of permutationsOf(Object.keys(groups))) {
      const { record, answer: a } = await olderPaidRun(makeEnv, groups, order);
      const label = `${order.join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}, periodEnd ${record.periodEnd - NOW}`;
      assert.equal(a.status, 200, label);
      assert.equal(record.status, "active", label);
      assert.equal(record.periodEnd, O_PE2, label);
    }
  });

  test(`VG-103 control, Stripe, ${store}: the same debit with the renewal's own invoice paid instead is active to the renewed end in all 120 orders`, async () => {
    // Money for the most recent invoice does settle the renewal: an
    // over-reaching fix that kept the renewal's past_due on every lift would
    // show this payer as past due. Right on main and round 4 (round 3 was
    // wrong in 12 orders).
    const { asyncFailed, firstFailed, renewal, renewalPaid } = OLDER_PAID;
    const groups = { asyncFailed, firstFailed, renewal, paid: renewalPaid.slice(0, 1), active: renewalPaid.slice(1) };
    for (const order of permutationsOf(Object.keys(groups))) {
      const { record, answer: a } = await olderPaidRun(makeEnv, groups, order);
      const label = `${order.join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}, periodEnd ${record.periodEnd - NOW}`;
      assert.equal(a.status, 200, label);
      assert.equal(record.status, "active", label);
      assert.equal(record.periodEnd, O_PE2, label);
    }
  });
}

/*
 * Found by the red team of round 5: the same failed debit, the renewal past
 * due, the first invoice paid by card two days into the renewal (Stripe
 * stays past_due: the renewal's invoice is still open), then the renewal's
 * own invoice paid a day later (active). Later the first month's payment is
 * refunded in full or disputed. The renewed month was bought by the
 * renewal's payment and stands. Round 5 let the first invoice's money apply
 * the held renewal period and then recorded that money as the renewal's
 * buyer (the first payment for a period keeps it), so the refund or the
 * dispute of the first month ended a paid month: 403 in 354 of the 5,040
 * orders of the seven events in the red team's probe, the provider's own
 * order included (round 4: 182, main: none). The tests below: round 5 is
 * wrong in 5 of the 120 orders on either store (refunded and disputed
 * alike) and in 48 of the 720 on KV; round 4 in none and 26; main in none. A lift past what the money paid for names no buyer now;
 * the renewal's own payment claims its period. Refunding the renewal's
 * payment instead ends it, in every order.
 */
const firstPaidEarly = [oEvent("evt_o13", "invoice.paid", O_PE1 + 2 * DAY, oInvoice("in_vg103o1", "subscription_create", O_T0, O_PE1, true))];
const oRefund = (invoiceId, chargedAt) => oEvent(`evt_o_refund_${invoiceId}`, "charge.refunded", O_PE1 + 6 * DAY, {
  id: `ch_${invoiceId}`, object: "charge", payment_intent: `pi_${invoiceId}`, customer: "cus_vg103o", created: chargedAt, refunded: true, amount: 1990, amount_refunded: 1990
});
const oDispute = (invoiceId) => oEvent(`evt_o_dispute_${invoiceId}`, "charge.dispute.created", O_PE1 + 6 * DAY, {
  id: `du_${invoiceId}`, object: "dispute", charge: `ch_${invoiceId}`, payment_intent: `pi_${invoiceId}`, amount: 1990, status: "needs_response", created: O_PE1 + 6 * DAY
});
const BOTH_PAID = {
  asyncFailed: OLDER_PAID.asyncFailed,
  firstFailed: OLDER_PAID.firstFailed,
  renewal: OLDER_PAID.renewal,
  firstPaid: firstPaidEarly,
  renewalPaid: OLDER_PAID.renewalPaid
};

for (const [store, makeEnv] of F_ENVS) {
  test(`VG-103, Stripe, ${store}: a renewal paid after the older first invoice keeps its month when the first month's payment is refunded or disputed, in all 120 orders`, async () => {
    const reversals = [["refunded", oRefund("in_vg103o1", O_PE1 + 2 * DAY)], ["disputed", oDispute("in_vg103o1")]];
    for (const order of permutationsOf(Object.keys(BOTH_PAID))) {
      for (const [how, reversal] of reversals) {
        const events = [...OLDER_PAID.setUp, ...order.flatMap((k) => BOTH_PAID[k]), reversal];
        const { record, answer: a } = await stripeAnswer(makeEnv, events, "sub_vg103o");
        const label = `${order.join(" > ")}, first month ${how}: ${JSON.stringify(a.body)}, status ${record.status}, periodEnd ${record.periodEnd - NOW}`;
        assert.equal(a.status, 200, label);
        assert.equal(record.periodEnd, O_PE2, label);
      }
    }
  });

  test(`VG-103 control, Stripe, ${store}: the same history with the renewal's own payment refunded ends the renewed month in all 120 orders`, async () => {
    // A fix that kept the renewal whatever was refunded would pass the test
    // above; the money that bought the month going back must end it.
    for (const order of permutationsOf(Object.keys(BOTH_PAID))) {
      const events = [...OLDER_PAID.setUp, ...order.flatMap((k) => BOTH_PAID[k]), oRefund("in_vg103o2", O_PE1 + 3 * DAY)];
      const { record, answer: a } = await stripeAnswer(makeEnv, events, "sub_vg103o");
      const label = `${order.join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}, periodEnd ${record.periodEnd - NOW}`;
      assert.equal(a.status, 403, label);
      assert.ok(record.periodEnd <= O_PE1 + 6 * DAY, label);
    }
  });
}

test("VG-103, Stripe, KV: the same renewal keeps its month when the first month's payment is refunded, with the renewal's payment and its \"active\" heard apart, in all 720 orders", async () => {
  // Every order of the six events, on KV alone: the 120 orders above keep
  // the renewal's payment and its "active" together, and miss most of the
  // orders round 4 got wrong (26 here; round 5: 48). D1 and KV answered
  // alike in all 5,040 orders of the red team's probe.
  const groups = { ...BOTH_PAID, renewalPaid: OLDER_PAID.renewalPaid.slice(0, 1), active: OLDER_PAID.renewalPaid.slice(1) };
  for (const order of permutationsOf(Object.keys(groups))) {
    const events = [...OLDER_PAID.setUp, ...order.flatMap((k) => groups[k]), oRefund("in_vg103o1", O_PE1 + 2 * DAY)];
    const { record, answer: a } = await stripeAnswer(() => createTestEnv({ STRIPE_PRICE_PRO_MONTHLY: F_PRICE.id }), events, "sub_vg103o");
    const label = `${order.join(" > ")}: ${JSON.stringify(a.body)}, status ${record.status}, periodEnd ${record.periodEnd - NOW}`;
    assert.equal(a.status, 200, label);
    assert.equal(record.periodEnd, O_PE2, label);
  }
});

/*
 * Found by the red team of round 5: FAILED_FIRST's paid debit, answered
 * after every event rather than only at the end. A SEPA checkout leaves a
 * "pending" licence; round 5 moved the clock on a lift only for a licence
 * refused after a failure, so money that settled a pending one left it at
 * the checkout, and an async_payment_failed processed after the money
 * cancelled a paid subscription: 403 (the browser forgets its licence) and
 * shown closed, until the subscription's own "active" arrived, in 20 of the
 * 120 orders (round 4: 5, main: none), and for good in 12 of the 24 orders
 * without that "active" (round 4: 4, main: none). A Stripe subscription's money moves the clock to
 * the payment now; the money is the stronger fact than a failure dated
 * before it.
 */
async function stepAnswers(makeEnv, setUp, order, subscriptionId) {
  const env = makeEnv();
  for (const event of setUp) {
    await deliverStripe(env, event);
  }
  const steps = [];
  for (const event of order) {
    await deliverStripe(env, event);
    const { id, record } = await recordFor(env, "stripe", subscriptionId);
    steps.push({ event, record, answer: await refresh(env, id) });
  }
  return steps;
}

function assertPaidThroughout(steps, paidEvent) {
  const paidAt = steps.findIndex((s) => s.event === paidEvent);
  const order = steps.map((s) => s.event.id).join(" > ");
  const trail = steps.map((s) => `${s.event.id}=>${s.answer.status}:${s.record.status}`).join(" ");
  for (const step of steps.slice(paidAt)) {
    assert.equal(step.answer.status, 200, `${order}, after ${step.event.id}: ${trail}`);
    assert.equal(isOpenSubscription(step.record), true, `${order}, open after ${step.event.id}: ${trail}`);
  }
}

for (const [store, makeEnv] of F_ENVS) {
  test(`VG-103, Stripe, ${store}: a SEPA debit that failed and was then paid is Pro and open after every event from the payment on, in all 120 orders`, async () => {
    const { asyncFailed, invoiceFailed, pastDue, invoicePaid, active } = FAILED_FIRST;
    for (const order of permutationsOf([asyncFailed, invoiceFailed, pastDue, invoicePaid, active])) {
      assertPaidThroughout(await stepAnswers(makeEnv, FAILED_FIRST.setUp, order, "sub_vg103f"), invoicePaid);
    }
  });

  test(`VG-103, Stripe, ${store}: the same debit with the subscription's own "active" never heard is Pro and open after every event from the payment on, in all 24 orders`, async () => {
    // The record may still read "past_due" at the end in the orders where
    // the subscription's past_due came before the money (the invoice is
    // money, not status); what it answers is Pro, and never a refusal.
    const { asyncFailed, invoiceFailed, pastDue, invoicePaid } = FAILED_FIRST;
    for (const order of permutationsOf([asyncFailed, invoiceFailed, pastDue, invoicePaid])) {
      assertPaidThroughout(await stepAnswers(makeEnv, FAILED_FIRST.setUp, order, "sub_vg103f"), invoicePaid);
    }
  });

  test(`VG-103, Stripe, ${store}: the debit's failure notice dated the same second as the card payment, processed after it, leaves the subscriber Pro and open`, async () => {
    // An invoice once paid cannot fail again, so a failure in the money's
    // own second came before it. Wrong on `main`, round 4 and round 5 in both
    // orders: shown closed, and on `main` refused (403) when the money came
    // first. Control, pinning the boundary at the money's second: a notice
    // dated after every payment known is not settled by them, and is
    // applied, as everywhere before this round.
    const { asyncFailed, invoiceFailed, pastDue } = FAILED_FIRST;
    const paidSameSecond = { ...FAILED_FIRST.invoicePaid, id: "evt_f6s", created: F_FAILED };
    for (const order of [[invoiceFailed, pastDue, paidSameSecond, asyncFailed], [paidSameSecond, invoiceFailed, pastDue, asyncFailed]]) {
      assertPaidThroughout(await stepAnswers(makeEnv, FAILED_FIRST.setUp, order, "sub_vg103f"), paidSameSecond);
    }
    const paidSecondBefore = { ...paidSameSecond, id: "evt_f6b", created: F_FAILED - 1 };
    const steps = await stepAnswers(makeEnv, FAILED_FIRST.setUp, [invoiceFailed, pastDue, paidSecondBefore, asyncFailed], "sub_vg103f");
    assert.notEqual(steps.at(-1).answer.status, 200, `a failure after the money is applied: ${JSON.stringify(steps.at(-1).answer.body)}`);
  });

  test(`VG-103, Stripe, ${store}: the same debit paid, every notice of its failure and Stripe's unpaid processed after the money, is Pro and open after every event, in all 24 orders`, async () => {
    // The money settles the pending licence and moves its clock to the
    // payment (`settlesStripeSubscription`), so the failure's past_due and
    // unpaid, both sent before it, are stale. Without that move the failure
    // notice alone is still refused (`failureSettledByMoney`), but Stripe's
    // unpaid then applies: 402 in all 24 orders. Round 5 was wrong in all 24
    // (402 in 12, 403 in 6, shown closed in 6); round 4 and `main`, whose
    // money moved the clock, were right.
    const { asyncFailed, invoiceFailed, pastDue, invoicePaid } = FAILED_FIRST;
    for (const rest of permutationsOf([asyncFailed, invoiceFailed, pastDue, F_UNPAID])) {
      assertPaidThroughout(await stepAnswers(makeEnv, FAILED_FIRST.setUp, [invoicePaid, ...rest], "sub_vg103f"), invoicePaid);
    }
  });
}

/*
 * Found by the red team of round 4: a one-off Checkout (mode "payment") paid
 * by a delayed method, with an invoice created for it. Its invoice.paid,
 * processed before the checkout's own unpaid completion while the money's
 * confirmation (`async_payment_succeeded`) is still on its way, lifted the
 * pending licence. Round 4 moved the clock to the invoice there, so the
 * completion was refused as stale and the licence answered 403 with the
 * invoice's instant line as its period: the browser forgets a licence that
 * is about to be paid for. Main answered the same; round 3 waited (202).
 */
const ONE_T0 = NOW - 6 * DAY;
const ONE_T1 = ONE_T0 + 3 * DAY;
const oneSession = (paymentStatus) => ({
  id: "cs_vg103one", object: "checkout.session", mode: "payment", status: "complete", payment_status: paymentStatus,
  customer: "cus_vg103one", payment_intent: "pi_vg103one", metadata: { plan: "pro_yearly" }, created: ONE_T0
});
const ONE_OFF = {
  invoicePaid: { id: "evt_one1", type: "invoice.paid", created: ONE_T1, data: { object: { id: "in_vg103one", object: "invoice", status: "paid", customer: "cus_vg103one", payment_intent: "pi_vg103one", billing_reason: "manual", lines: { data: [{ period: { start: ONE_T1, end: ONE_T1 }, price: { id: "price_vg103_once" } }] } } } },
  completed: { id: "evt_one2", type: "checkout.session.completed", created: ONE_T0, data: { object: oneSession("unpaid") } },
  succeeded: { id: "evt_one3", type: "checkout.session.async_payment_succeeded", created: ONE_T1, data: { object: oneSession("paid") } }
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-103, Stripe, ${store}: a one-off delayed payment whose invoice is processed before its unpaid checkout waits (202), then is Pro once the money is confirmed`, async () => {
    const env = makeEnv();
    await deliverStripe(env, ONE_OFF.invoicePaid);
    await deliverStripe(env, ONE_OFF.completed);
    const id = await getLicenseIdForClaim(ledgerReader(env), "stripe", "cs_vg103one");
    assert.ok(id, "the checkout has a licence");
    const waiting = await refresh(env, id);
    assert.equal(waiting.status, 202, JSON.stringify(waiting.body));
    await deliverStripe(env, ONE_OFF.succeeded);
    const paid = await refresh(env, id);
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
  });
}

/*
 * Found by the red team of round 2. A one-off Mercado Pago payment is its own
 * lifecycle: its status is the license's. A buyer's dispute turns it
 * `in_mediation` ("The payment is under a mediation or dispute process"),
 * mapped to "pending", which withholds Pro while the licence stays on file so
 * a mediation won gives it back (VG-119). The round-2 rule that a "pending"
 * does not re-pend a record whose money is confirmed was written for a
 * subscription's late `incomplete`; applied to a one-off payment it kept Pro
 * for the whole dispute. Main answered 202.
 */
const MED_PAID = NOW - 5 * DAY;
const oneOff = (id, status, editedAt) => ({
  id, status, status_detail: status === "in_mediation" ? "pending" : "accredited",
  description: "Vocal Studio Pro anual", payer: { id: 55 },
  date_created: iso(MED_PAID), date_approved: iso(MED_PAID), date_last_updated: iso(editedAt)
});

async function claimOneOff(env, paymentId) {
  const res = await handleRequest(post("/v1/claim", JSON.stringify({ provider: "mercadopago", sessionId: String(paymentId) }), { "cf-connecting-ip": "203.0.113.119" }), env, { ledger: NO_WAIT });
  return answer(res);
}

async function disputedOneOff(makeEnv, paymentId, ending) {
  const env = makeEnv();
  await deliverMercadoPago(env, "payment", oneOff(paymentId, "approved", MED_PAID));
  const claim = await claimOneOff(env, paymentId);
  assert.equal(claim.status, 200, `the paid one-off is claimed: ${JSON.stringify(claim.body)}`);
  assert.ok(claim.body.token, "and gets Pro before the dispute");
  await deliverMercadoPago(env, "payment", oneOff(paymentId, "in_mediation", NOW - 2 * DAY));
  if (ending) {
    await deliverMercadoPago(env, "payment", oneOff(paymentId, ending, NOW - DAY));
  }
  return refresh(env, claim.body.licenseId);
}

for (const [store, makeEnv] of ENVS) {
  test(`VG-119, Mercado Pago, ${store}: a one-off payment under dispute withholds Pro (202) and keeps the licence`, async () => {
    const during = await disputedOneOff(makeEnv, 7770101, null);
    // Wrong in round 2: 200 with a token for the whole dispute.
    assert.equal(during.status, 202, JSON.stringify(during.body));
    assert.equal(during.body.token, undefined);
  });

  test(`VG-119 control, Mercado Pago, ${store}: the mediation won gives Pro back, and lost ends it (403)`, async () => {
    const won = await disputedOneOff(makeEnv, 7770102, "approved");
    assert.equal(won.status, 200, JSON.stringify(won.body));
    assert.ok(won.body.token);
    const lost = await disputedOneOff(makeEnv, 7770103, "refunded");
    assert.equal(lost.status, 403, JSON.stringify(lost.body));
  });
}
