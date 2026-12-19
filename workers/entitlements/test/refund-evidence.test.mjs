/**
 * VG-132 (round 7): a refund or a dispute of the payment that bought the
 * period ends it, unless the store knows of money for a later period; and
 * VG-100's refunds of two payments, which must both stay refunded.
 *
 * What the providers document (quoted by the round-6 red team's verifiers,
 * 2026-12-07):
 *
 * Stripe, docs.stripe.com/billing/subscriptions/billing-cycle: one of the
 * ways to change the billing date of an existing subscription is to "Add a
 * free trial to automatically set the anchor date to the end of the trial";
 * "The customer receives a 0 USD invoice on July 15. They already paid
 * through July 23 in the previous cycle, so the "free" period only applies to
 * July 24 through July 31." So a trial moves the period end with no money.
 * Stripe, docs.stripe.com/billing/subscriptions/webhooks: "After receiving
 * `invoice.paid`, retrieve the associated subscription and confirm that its
 * status is `active` before extending the customer's access expiry date."
 * Money, not a status, extends access.
 * Stripe, docs.stripe.com/api/invoices/object, `amount_due`: "if there is
 * account credit that can be applied to the invoice, the amount_due may be
 * 0". An invoice paid from credit is money; its `total` is not 0. A trial's
 * invoice has a `total` of 0.
 * Stripe, docs.stripe.com/api/subscriptions/update, `payment_behavior`:
 * "allow_incomplete: This is the default behavior [...] Transition the
 * subscription to status=past_due if payment fails."
 * Stripe, docs.stripe.com/billing/subscriptions/cancel: "When you cancel a
 * subscription, all `open` and `draft` invoices for that subscription have
 * their `auto_advance` property set to `false`", so a renewal cancelled in
 * its invoice's draft hour is never charged.
 * Stripe, docs.stripe.com/webhooks: "Stripe doesn't guarantee the delivery
 * of events in the order that they're generated", retried "for up to three
 * days".
 *
 * The defects, on round 6 (8c9fbd1), each found by its red team (main's and
 * round 5's answers are with the price table set, as the red team ran them;
 * without it main already gave the draft-hour and failed-renewal cases 200):
 *
 *   - #0 and #13. `refundLeavesPeriod` left the period standing whenever it
 *     ran more than a week past the refunded payment and no debt was open at
 *     the refund. A trial that moves the anchor, and a renewal cancelled in
 *     its draft hour, carry the period with no money and no debt: a full
 *     refund or a dispute of the annual payment then left 370 days of Pro
 *     with a token (main and round 5: 403), and a refund of month one after
 *     a draft-hour cancellation left the unpaid month two (main: 403).
 *   - #1. The debt was looked for at the refund's own time, so a switch to
 *     yearly that failed an hour AFTER month one was refunded kept the
 *     unpaid year at 200 past due, while one that failed an hour before gave
 *     402 (main: 402 in both).
 *   - #2 (pre-existing, main too). A trial's 0 USD invoice counted as money
 *     with no id that lengthened the period, so it cleared the annual
 *     payment's claim, and its refund fell to the arithmetic: 370 days kept
 *     in 10 of 12 orders on main.
 *   - #3. The record remembered one reversal, the latest charge's. With the
 *     month's buyer B refunded and then an older invoice's late payment A,
 *     a late `active` or payment dated before the deletion gave B's month
 *     back: 13 of 120 orders (main: 10).
 *   - #4. The KV `reversed:` key held one reversal too, so on KV, with the
 *     deletion's older copy of the record written last, B and a proration U
 *     both refunded left B's month open (main: 403).
 *   - #5. The log's pin kept the first payment for the furthest period ever
 *     named, not for the period the record holds: with a refunded yearly
 *     switch in the history, the deletion's buyer was trimmed and a refund of
 *     the older invoice took B's paid month.
 *   - #14 (pre-existing, main too). Month one refunded while the switch was
 *     past due, the switch then paid and cancelled: processed after its
 *     `active` and the deletion, the switch's payment found nothing to give
 *     back, and the paid year was lost (96 of 720 orders; main 174).
 *
 * The fix (src/store.js, src/stripe.js, src/license.js):
 *   - a refund leaves a period only on evidence: a payment the log holds for
 *     a period ending past the refunded one, whose own money is still there
 *     (`laterPaymentKnown`); no debt is no evidence;
 *   - a period it ends that a later event carried past the payment is kept
 *     for the payment that buys it (`periodEndIfPaid`, `endPeriodAtReversal`),
 *     and while the subscription is open the answer is 402, not 403
 *     (`awaitsLaterPayment`), so the browser keeps its licence for it; the
 *     wait ends when nothing cuts the period any more, or when the deletion
 *     names its own period (`reconcileReversal`, `endUnpaidCanceledPeriod`);
 *   - every payment whose money went back is remembered, the latest twelve
 *     (`reversedPayments`), on the record and in the `reversed:` key, which
 *     a write merges with what it holds (`putOneWayFacts`);
 *   - an invoice whose `total` is 0 bought nothing (`chargedNothing`): it
 *     claims no period and is no evidence;
 *   - the log keeps the first payment for each period the record holds or
 *     waits for (`keptFacts`).
 *
 * The cost, stated: between a refund of month one and the payment for the
 * period a switch carried past it, a customer gets 402, not Pro (round 6 gave
 * 200 there). Stripe says to extend access on money, so that is the right
 * side to err on; the payment, when it comes, gives the period back.
 *
 * Found while fixing, and pinned below (the first two by rerunning the red
 * team's sweeps on the first version of the fix): a period kept for a payment outlived
 * a switch back to monthly, so the deletion restored the year it had left
 * (48 of 720 orders per store); a 0 USD invoice processed after the refund
 * and the deletion gave the deletion's period back; and on KV a refund
 * written from a record older than the `reversed:` key beside it dropped
 * the payment the key already held. The mutation check then found one gap
 * this round did not open: on Creem a chargeback of month one processed after
 * month two's payment reads as the end of month two (VG-134, pre-existing on
 * main; pinned as `todo` in round 7, fixed in round 8).
 *
 * Controls: the renewal paid before the cancellation keeps month two
 * whatever happens to month one; the switch paid after the refund keeps the
 * year; a refund with no later period anywhere is 403, not 402; the trial
 * with no refund keeps its free days; only the older payment refunded leaves
 * the month B bought; a later payment whose money is still there keeps the
 * period; a dispute alone ends Pro at the dispute; and a race on KV with
 * nothing refunded takes nothing away. All are green on round 6 but one: a
 * dispute alone with the renewal rolled and unpaid, 200 there (#0). On main
 * and rounds 4 and 5 some are red, each a wrong answer those trees already
 * gave: month two a paid renewal bought, ended by month one's refund
 * (VG-132); the month B bought, ended by A's refund alone (VG-100, main and
 * round 4) or by U's alone on KV (VG-131); the month a switch back to
 * monthly paid for, lost to month one's refund; and a paid month two with a
 * trial's free days after it, ended by month one's refund. The dispute alone
 * is red there too: with the price table set, 403 where 402 is expected
 * (access ends on those trees as well, but they have no wait for a later
 * payment, `awaitsLaterPayment` being new here); without it, 200 with a
 * token, the same wrong answer as round 6.
 *
 * Round 8, after round 7's red team (each finding checked by a second reader
 * trying to refute it), appended at the end of this file:
 *   - a payment made before the period's own buyer is no evidence for the
 *     rest of the period (`laterPaymentKnown`, `firstPaidBy`): after a yearly
 *     plan switched to monthly, the month's own refund kept Pro to its end
 *     with a token on round 7, in every order (VG-132);
 *   - a 0 total is the seller's own price, not a payment of nothing, when the
 *     invoice is the period's renewal or a discount made the zero (stripe.js
 *     `boughtNothing`): a coupon month, a comp or a retention year after an
 *     earlier refund waited at 402 for a charge Stripe never makes (VG-133);
 *   - on Creem the time the period's own buyer's money went back decides
 *     "ended by money going back" (license.js `periodMoneyBackAt`), not the
 *     one-reversal slot: one chargeback of month one after month two ran out
 *     answered 403 on main and rounds 6 and 7, with no resend (VG-134);
 *   - a refund with no payment named for the period counts the charge on
 *     what its own invoice bought, never less than a month
 *     (`reversedPaymentReach`), not on the plan held now: a switch to yearly
 *     settled from credit in the first week of month one lost the year to
 *     month one's refund, on main in every order (VG-135).
 * Each is red on round 7 (6e12f31); the controls (a monthly-only history,
 * a gift given as a customer balance credit, month two's invoice unpaid,
 * month two's own payment charged back, month two's payment never heard)
 * are green there and here. On older trees some of them are red, each a
 * wrong answer that tree already gave: on round 6 the monthly-only
 * cancellation in the draft hour and month two's payment never heard keep
 * Pro at 200 (its no-debt rule, #0 and #13 above); on main and rounds 4 and
 * 5 the same cases without the price table give 200, and with it month two's
 * payment never heard gives 403, not 402 (no wait on those trees).
 *
 * Oracle: POST /v1/license through the real router, on D1 and KV with the
 * price table set and on D1 without it. Every expected value is written by
 * hand from the payloads below.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { handleRequest } from "../src/index.js";
import { ledgerReader } from "../src/ledger.js";
import { hmacSha256Hex } from "../src/license.js";
import { getEntitlement, getLicenseIdForSubscription } from "../src/store.js";
import { createAccountEnv, createTestEnv } from "./fixtures.mjs";

const NO_WAIT = { sleep: async () => {}, random: () => 0 };
const DAY = 86400;
const H = 3600;
const NOW = Math.floor(Date.now() / 1000);
// The price table is optional (README): set, it names each plan and is an
// allow-list; empty, as the repository ships, a plan is read from the price's
// own interval. Both stores with it set, and D1 once more without it.
const PRICE_TABLE = { STRIPE_PRICE_PRO_MONTHLY: "price_m", STRIPE_PRICE_PRO_YEARLY: "price_y" };
const ENVS = [
  ["D1", () => createAccountEnv(PRICE_TABLE)],
  ["KV", () => createTestEnv(PRICE_TABLE)],
  ["D1 without a price table", () => createAccountEnv()]
];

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

async function deliver(env, event) {
  const raw = JSON.stringify(event);
  const ts = Math.floor(Date.now() / 1000);
  const sig = await hmacSha256Hex(env.STRIPE_WEBHOOK_SECRET, `${ts}.${raw}`);
  return answer(await handleRequest(post("/v1/webhooks/stripe", raw, { "Stripe-Signature": `t=${ts},v1=${sig}` }), env, { ledger: NO_WAIT }));
}

/**
 * Deliver in order. Money given back for a payment not heard of yet is
 * refused (500) and Stripe retries it, so it is delivered again after the rest.
 */
async function deliverAll(env, events) {
  const retried = [];
  for (const event of events) {
    const a = await deliver(env, event);
    if (a.status === 500 && a.body.reason === "unknown_license" && event.type.startsWith("charge.")) {
      retried.push(event);
    } else {
      assert.equal(a.status, 200, `${event.type} ${event.id} answered ${a.status} ${JSON.stringify(a.body)}`);
    }
  }
  for (const event of retried) {
    const a = await deliver(env, event);
    assert.equal(a.status, 200, `${event.type} ${event.id}, retried, answered ${a.status} ${JSON.stringify(a.body)}`);
  }
}

/** The stored record and what POST /v1/license answers for it now. */
async function licenseAnswer(env) {
  const store = ledgerReader(env);
  const id = await getLicenseIdForSubscription(store, "stripe", "sub_re");
  assert.ok(id, "a license exists for sub_re");
  const record = await getEntitlement(store, id);
  const res = await answer(await handleRequest(post("/v1/license", JSON.stringify({ licenseId: id }), {}), env));
  return { status: res.status, reason: res.body.reason, token: res.body.token, record };
}

async function run(makeEnv, events) {
  const env = makeEnv();
  await deliverAll(env, events);
  return licenseAnswer(env);
}

/** Every order of `groups` (arrays of events delivered together), each as keys. */
function orders(groups) {
  const keys = Object.keys(groups);
  const perms = (list) => (list.length <= 1 ? [list] : list.flatMap((k, i) => perms([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [k, ...rest])));
  return perms(keys).map((order) => ({ label: order.join(" > "), events: order.flatMap((k) => groups[k]) }));
}

function describe(o) {
  const r = o.record;
  return `answered ${o.status} ${o.reason || ""}${o.token ? " with a token" : ""}; status ${r.status}, periodEnd ${((r.periodEnd - NOW) / DAY).toFixed(2)} d from now`;
}

/** Pro, with a token, to `periodEnd` exactly. */
function assertKeeps(o, periodEnd, label) {
  assert.equal(o.status, 200, `${label}: ${describe(o)}`);
  assert.equal(typeof o.token, "string", `${label}: a token`);
  assert.equal(o.record.periodEnd, periodEnd, `${label}: ${describe(o)}`);
}

/** No access, for good (403, the browser forgets its licence), from `by` at the latest. */
function assertEnded(o, by, label) {
  assert.equal(o.status, 403, `${label}: ${describe(o)}`);
  assert.equal(o.reason, "inactive", `${label}: ${describe(o)}`);
  assert.equal(o.token, undefined, `${label}: no token`);
  assert.ok(o.record.periodEnd <= by, `${label}: the period runs ${o.record.periodEnd - by} s past ${by - NOW} s from now`);
}

/** No access until a payment comes (402, the browser keeps its licence), from `by` at the latest. */
function assertAwaitsPayment(o, by, label) {
  assert.equal(o.status, 402, `${label}: ${describe(o)}`);
  assert.equal(o.reason, "suspended", `${label}: ${describe(o)}`);
  assert.equal(o.token, undefined, `${label}: no token`);
  assert.ok(o.record.periodEnd <= by, `${label}: the period runs ${o.record.periodEnd - by} s past ${by - NOW} s from now`);
}

// ------------------------------------------------------------------ payloads

const PM = { id: "price_m", recurring: { interval: "month", interval_count: 1 } };
const PY = { id: "price_y", recurring: { interval: "year", interval_count: 1 } };

const subscription = (price, status, start, end, extra) => ({
  id: "sub_re", object: "subscription", customer: "cus_re", status, collection_method: "charge_automatically",
  current_period_start: start, current_period_end: end,
  items: { data: [{ id: "si_re", price, current_period_start: start, current_period_end: end }] }, ...(extra || {})
});
const ev = (id, type, created, object) => ({ id, type, created, data: { object } });
const created = (id, at, price, start, end) => ev(id, "customer.subscription.created", at, subscription(price, "incomplete", start, end));
const updated = (id, at, price, status, start, end, extra) => ev(id, "customer.subscription.updated", at, subscription(price, status, start, end, extra));
const deleted = (id, at, price, start, end) => ev(id, "customer.subscription.deleted", at, subscription(price, "canceled", start, end, {
  canceled_at: at, ended_at: at, cancellation_details: { reason: "cancellation_requested" }
}));
/** An invoice for one line `start..end`; `pi` its payment intent (paid), null when open, or "none" for a paid invoice charged nothing. */
const invoice = (invId, pi, start, end, reason, price, extra) => ({
  id: invId, object: "invoice", status: pi ? "paid" : "open", billing_reason: reason, subscription: "sub_re", customer: "cus_re",
  ...(pi && pi !== "none" ? { payment_intent: pi } : {}),
  lines: { data: [{ period: { start, end }, price: { id: price.id } }] }, ...(extra || {})
});
const paid = (id, at, invId, pi, start, end, reason, price, extra) => ev(id, "invoice.paid", at, invoice(invId, pi, start, end, reason, price, extra));
const failed = (id, at, invId, start, end, reason, price) => ev(id, "invoice.payment_failed", at, invoice(invId, null, start, end, reason, price));
const checkout = (at) => ev("evt_re_cs", "checkout.session.completed", at, {
  id: "cs_re", object: "checkout.session", mode: "subscription", status: "complete", customer: "cus_re", subscription: "sub_re", payment_status: "paid"
});
const refund = (id, at, pi, chargedAt) => ev(id, "charge.refunded", at, {
  id: `ch_${pi}`, object: "charge", payment_intent: pi, customer: "cus_re", created: chargedAt, refunded: true, amount: 1990, amount_refunded: 1990
});
const dispute = (id, at, pi) => ev(id, "charge.dispute.created", at, {
  id: `dp_${pi}`, object: "dispute", payment_intent: pi, charge: `ch_${pi}`, status: "needs_response", amount: 1990
});
const REVERSALS = [["refunded", refund], ["disputed", (id, at, pi, chargedAt) => dispute(id, at, pi, chargedAt)]];

// ============================================ monthly: month one given back (#0, #13, #1)

// A monthly card checkout: month one T0..R paid by pi_1; the renewal at R,
// a day ago, rolled the period to R2.
const T0 = NOW - 31 * DAY;
const R = T0 + 30 * DAY;
const R2 = R + 30 * DAY;
const MONTHLY = [
  created("evt_re_created", T0, PM, T0, R),
  paid("evt_re_paid1", T0, "in_1", "pi_1", T0, R, "subscription_create", PM),
  updated("evt_re_active", T0, PM, "active", T0, R),
  checkout(T0 + 1)
];
const RENEWAL = updated("evt_re_renew", R, PM, "active", R, R2);
const RENEWAL_PAID = paid("evt_re_paid2", R + H, "in_2", "pi_2", R, R2, "subscription_cycle", PM);
const MONTH_ONE_BACK = R + 6 * H;

for (const [store, makeEnv] of ENVS) {
  for (const [how, reversal] of REVERSALS) {
    test(`VG-132, Stripe, ${store}: cancelled in the renewal's draft hour, then month one ${how}, ends access in all 6 orders`, async () => {
      // Nothing was ever charged for month two (the draft is never collected
      // after a cancellation), and month one's money went back. Wrong on
      // round 6 in all 6: 200 with a token to R2. Main: 403 with the price
      // table set, 200 to R2 without it.
      const groups = { renewal: [RENEWAL], deleted: [deleted("evt_re_deleted", R + 1800, PM, R, R2)], reversal: [reversal("evt_re_back1", MONTH_ONE_BACK, "pi_1", T0)] };
      for (const order of orders(groups)) {
        const o = await run(makeEnv, [...MONTHLY, ...order.events]);
        assertEnded(o, MONTH_ONE_BACK, order.label);
        assert.equal(o.record.status, "canceled", order.label);
      }
    });
  }

  test(`VG-132 control, Stripe, ${store}: the renewal paid before the cancellation keeps month two when month one is refunded, in all 6 orders`, async () => {
    // Green on round 6. Main and round 5, with the price table set, took the
    // paid month two when the deletion and the refund came before the
    // renewal (403).
    const groups = { renewal: [RENEWAL, RENEWAL_PAID], deleted: [deleted("evt_re_deleted", R + 2 * H, PM, R, R2)], refund: [refund("evt_re_back1", MONTH_ONE_BACK, "pi_1", T0)] };
    for (const order of orders(groups)) {
      assertKeeps(await run(makeEnv, [...MONTHLY, ...order.events]), R2, order.label);
    }
  });

  test(`VG-132, Stripe, ${store}: month one refunded mid-month: 403, then 402 once the renewal rolls the period with nothing paid, then 200 when it is paid, or 403 when cancelled`, async () => {
    // Step by step, in the provider's order. Wrong on round 6: 200 with a
    // token to R2 after the renewal's snapshot alone, and for good after a
    // cancellation in the draft hour. Main gave 403 at the snapshot with the
    // price table set (the browser forgets its licence an hour before the
    // renewal is paid), and 200 without it.
    const refundedAt = T0 + 10 * DAY;
    for (const end of ["paid", "cancelled"]) {
      const env = makeEnv();
      await deliverAll(env, [...MONTHLY, refund("evt_re_back1", refundedAt, "pi_1", T0)]);
      assertEnded(await licenseAnswer(env), refundedAt, "after the refund");
      await deliverAll(env, [RENEWAL]);
      assertAwaitsPayment(await licenseAnswer(env), refundedAt, "after the renewal's snapshot");
      if (end === "paid") {
        await deliverAll(env, [RENEWAL_PAID]);
        assertKeeps(await licenseAnswer(env), R2, "after the renewal's payment");
      } else {
        await deliverAll(env, [deleted("evt_re_deleted", R + 1800, PM, R, R2)]);
        assertEnded(await licenseAnswer(env), refundedAt, "after a cancellation in the draft hour");
      }
    }
  });

  test(`VG-132, Stripe, ${store}: month one refunded mid-month, then the renewal's first attempt fails: 402 in all 6 orders`, async () => {
    // Round 6 looked for a debt at the refund's own time, before this one
    // opened: 200 past due to R2. Main: 402 with the price table set, 200
    // without it.
    const refundedAt = T0 + 10 * DAY;
    const groups = {
      refund: [refund("evt_re_back1", refundedAt, "pi_1", T0)],
      renewal: [RENEWAL],
      failed: [failed("evt_re_failed2", R + H, "in_2", R, R2, "subscription_cycle", PM), updated("evt_re_pd2", R + H, PM, "past_due", R, R2)]
    };
    for (const order of orders(groups)) {
      assertAwaitsPayment(await run(makeEnv, [...MONTHLY, ...order.events]), refundedAt, order.label);
    }
  });
}

// ============================================ the same checkout switched to yearly (#1, the VG-132 wait)

const SWITCH_AT = T0 + 12 * DAY;
const SWITCH_END = SWITCH_AT + 365 * DAY;
const SWITCH_FAILED = [
  failed("evt_re_up_failed", SWITCH_AT, "in_up", SWITCH_AT, SWITCH_END, "subscription_update", PY),
  updated("evt_re_up_pd", SWITCH_AT, PY, "past_due", SWITCH_AT, SWITCH_END)
];
const SWITCH_PAID = [
  paid("evt_re_up_paid", SWITCH_AT + 2 * H, "in_up", "pi_up", SWITCH_AT, SWITCH_END, "subscription_update", PY),
  updated("evt_re_up_active", SWITCH_AT + 2 * H, PY, "active", SWITCH_AT, SWITCH_END)
];

for (const [store, makeEnv] of ENVS) {
  test(`VG-132, Stripe, ${store}: month one refunded and a switch to yearly failing is 402 whichever came first in time, in both orders`, async () => {
    // Before: the switch failed after the refund. Round 6 kept the unpaid
    // year at 200 past due (main: 402 with the price table set, 200 without
    // it). After: round 6's own control. The answer must not depend on which
    // came first.
    for (const refundedAt of [SWITCH_AT - 2 * DAY, SWITCH_AT + H]) {
      const groups = { refund: [refund("evt_re_back1", refundedAt, "pi_1", T0)], switchFailed: SWITCH_FAILED };
      for (const order of orders(groups)) {
        assertAwaitsPayment(await run(makeEnv, [...MONTHLY, ...order.events]), refundedAt, `refunded ${refundedAt < SWITCH_AT ? "before" : "after"} the switch: ${order.label}`);
      }
    }
  });

  test(`VG-132 control, Stripe, ${store}: month one refunded, the switch failing, then its invoice paid keeps the year in all 6 orders`, async () => {
    const groups = { refund: [refund("evt_re_back1", SWITCH_AT - 2 * DAY, "pi_1", T0)], switchFailed: SWITCH_FAILED, switchPaid: SWITCH_PAID };
    for (const order of orders(groups)) {
      assertKeeps(await run(makeEnv, [...MONTHLY, ...order.events]), SWITCH_END, order.label);
    }
  });

  test(`VG-132, Stripe, ${store}: a switch applied at once, month one refunded before its invoice is heard: 402 in either order, then the invoice gives the year`, async () => {
    // Round 6 answered 200 before any money for the year was known; main
    // answered 403, and the browser forgot its licence until the invoice came.
    const refundedAt = SWITCH_AT + H;
    const groups = { switched: [updated("evt_re_up_now", SWITCH_AT, PY, "active", SWITCH_AT, SWITCH_END)], refund: [refund("evt_re_back1", refundedAt, "pi_1", T0)] };
    for (const order of orders(groups)) {
      const env = makeEnv();
      await deliverAll(env, [...MONTHLY, ...order.events]);
      assertAwaitsPayment(await licenseAnswer(env), refundedAt, `${order.label}, before the switch's invoice`);
      await deliverAll(env, [paid("evt_re_up_paid", SWITCH_AT, "in_up", "pi_up", SWITCH_AT, SWITCH_END, "subscription_update", PY)]);
      assertKeeps(await licenseAnswer(env), SWITCH_END, `${order.label}, then the switch's invoice paid`);
    }
  });
}

// ============================================ yearly: the anchor moved by a trial (#0, #2)

// The annual payment pi_y for Y0..YE; two days later the seller moves the
// billing date with a trial to NE, 25 days past the paid year, and Stripe
// sends the trial's 0 USD invoice. The annual payment is then refunded (a
// money-back guarantee) or disputed.
const Y0 = NOW - 20 * DAY;
const YE = Y0 + 365 * DAY;
const ANCHOR_MOVED = Y0 + 2 * DAY;
const NE = YE + 25 * DAY;
const YEAR_BACK = Y0 + 10 * DAY;
const YEARLY = [
  created("evt_re_y_created", Y0, PY, Y0, YE),
  paid("evt_re_y_paid", Y0, "in_y", "pi_y", Y0, YE, "subscription_create", PY),
  updated("evt_re_y_active", Y0, PY, "active", Y0, YE),
  checkout(Y0 + 1)
];
const TRIAL = updated("evt_re_trial", ANCHOR_MOVED, PY, "trialing", ANCHOR_MOVED, NE, { trial_start: ANCHOR_MOVED, trial_end: NE });
const ZERO_INVOICE = paid("evt_re_zero", ANCHOR_MOVED, "in_zero", "none", ANCHOR_MOVED, NE, "subscription_update", PY, { total: 0, amount_due: 0, amount_paid: 0 });

for (const [store, makeEnv] of ENVS) {
  for (const [how, reversal] of REVERSALS) {
    test(`VG-132, Stripe, ${store}: the billing date moved by a trial, then the annual payment ${how}: 402 in all 6 orders`, async () => {
      // pi_y bought Y0..YE and went back; the trial is free. Wrong on round 6
      // in all 6 (200 with a token to NE, 370 days); on main and round 5 in 5
      // of the 6 (200 to NE: #2, the 0 USD invoice cleared pi_y's claim), and
      // 403 in the provider's order. 402, not 403: the subscription is open,
      // and Stripe charges at the trial's end.
      const groups = { trial: [TRIAL], zero: [ZERO_INVOICE], reversal: [reversal("evt_re_y_back", YEAR_BACK, "pi_y", Y0)] };
      for (const order of orders(groups)) {
        assertAwaitsPayment(await run(makeEnv, [...YEARLY, ...order.events]), YEAR_BACK, order.label);
      }
    });
  }

  test(`VG-132, Stripe, ${store}: the same, refunded and then cancelled at once, ends access in all 24 orders`, async () => {
    // Wrong on round 6 in all 24: 200 with a token to NE, cancelled.
    const groups = {
      trial: [TRIAL], zero: [ZERO_INVOICE], refund: [refund("evt_re_y_back", YEAR_BACK, "pi_y", Y0)],
      deleted: [deleted("evt_re_y_deleted", YEAR_BACK + 60, PY, ANCHOR_MOVED, NE)]
    };
    for (const order of orders(groups)) {
      const o = await run(makeEnv, [...YEARLY, ...order.events]);
      assertEnded(o, YEAR_BACK, order.label);
      assert.equal(o.record.status, "canceled", order.label);
    }
  });

  test(`VG-132, Stripe, ${store}: the 0 USD invoice alone, with no trial snapshot heard, does not clear the annual payment's claim: 402 in both orders`, async () => {
    // #2 on its own. Without the snapshot, the invoice is what moves the
    // period to NE. Wrong on main and round 5 in both orders, and on rounds
    // 4 and 6: the money with no id cleared pi_y's claim, and the refund,
    // judged by arithmetic (a year from the charge, plus a week), ended
    // nothing: 200 to NE.
    const groups = { zero: [ZERO_INVOICE], refund: [refund("evt_re_y_back", YEAR_BACK, "pi_y", Y0)] };
    for (const order of orders(groups)) {
      assertAwaitsPayment(await run(makeEnv, [...YEARLY, ...order.events]), YEAR_BACK, order.label);
    }
  });

  test(`VG-132 control, Stripe, ${store}: the annual payment refunded with the billing date never moved is 403, not 402`, async () => {
    // Nothing later is known, so nothing is awaited: the browser may forget.
    assertEnded(await run(makeEnv, [...YEARLY, refund("evt_re_y_back", YEAR_BACK, "pi_y", Y0)]), YEAR_BACK, "refund only");
  });

  test(`VG-132 control, Stripe, ${store}: the trial and its 0 USD invoice with nothing refunded keep the free days to the new billing date, in both orders`, async () => {
    for (const order of orders({ trial: [TRIAL], zero: [ZERO_INVOICE] })) {
      assertKeeps(await run(makeEnv, [...YEARLY, ...order.events]), NE, order.label);
    }
  });
}

// ============================================ two payments refunded (#3)

// Renewal A [R1, R2] failed and was left open; renewal B [R2, R3] was charged
// and paid; A was declined again, then paid by hand at A_PAID; the customer
// cancelled at C, inside B's month. B's money and then A's went back after
// the deletion. Nothing that bought R2..R3 is left, whatever comes late: B's
// renewal snapshot (dated R2), or a routine update (a new card) dated between
// A's payment and the deletion. A alone refunded leaves B's month.
const CR0 = NOW - 65 * DAY;
const CR1 = NOW - 35 * DAY;
const CR2 = NOW - 5 * DAY;
const CR3 = NOW + 25 * DAY;
const A_DECLINED = NOW - 3 * DAY;
const A_PAID = NOW - 2 * DAY;
const CANCELLED = NOW - DAY;
const B_BACK = CANCELLED + 6 * H;
const A_BACK = CANCELLED + 12 * H;
const CYCLE = [
  ev("evt_re_c_created", "customer.subscription.created", CR0, subscription(PM, "active", CR0, CR1)),
  paid("evt_re_c_paid0", CR0, "in_c0", "pi_c0", CR0, CR1, "subscription_create", PM),
  updated("evt_re_c_a_pd", CR1, PM, "past_due", CR1, CR2),
  failed("evt_re_c_a_failed", CR1, "in_ca", CR1, CR2, "subscription_cycle", PM),
  paid("evt_re_c_b_paid", CR2, "in_cb", "pi_cb", CR2, CR3, "subscription_cycle", PM),
  failed("evt_re_c_a_declined", A_DECLINED, "in_ca", CR1, CR2, "subscription_cycle", PM)
];
const C_LATE = {
  bActive: [updated("evt_re_c_b_active", CR2, PM, "active", CR2, CR3)],
  aPaid: [paid("evt_re_c_a_paid", A_PAID, "in_ca", "pi_ca", CR1, CR2, "subscription_cycle", PM)],
  deleted: [deleted("evt_re_c_deleted", CANCELLED, PM, CR2, CR3)]
};
const B_REFUND = refund("evt_re_c_b_back", B_BACK, "pi_cb", CR2);
const A_REFUND = refund("evt_re_c_a_back", A_BACK, "pi_ca", A_PAID);
const ROUTINE = updated("evt_re_c_routine", A_PAID + H, PM, "active", CR2, CR3, { metadata: { card: "new" } });

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: B's month and then A's payment refunded stays ended whatever comes late, in all 120 orders`, async () => {
    // Wrong on round 6 in 13 of the 120 (main 10): the late snapshot gave R3
    // back with a token, A's reversal having replaced B's.
    for (const order of orders({ ...C_LATE, refundB: [B_REFUND], refundA: [A_REFUND] })) {
      assertEnded(await run(makeEnv, [...CYCLE, ...order.events]), B_BACK, order.label);
    }
  });

  test(`VG-100, Stripe, ${store}: the same with a routine update dated before the deletion arriving late, in all 120 orders`, async () => {
    const { bActive, ...late } = C_LATE;
    for (const order of orders({ ...late, routine: [ROUTINE], refundB: [B_REFUND], refundA: [A_REFUND] })) {
      assertEnded(await run(makeEnv, [...CYCLE, ...bActive, ...order.events]), B_BACK, order.label);
    }
  });

  test(`VG-100 control, Stripe, ${store}: A alone refunded leaves the month B bought, and B alone ends it, in all 24 orders`, async () => {
    // Green on round 6. Main never gave the month back once the deletion was
    // processed before A's payment (403 at the cancellation).
    for (const order of orders({ ...C_LATE, refundA: [A_REFUND] })) {
      assertKeeps(await run(makeEnv, [...CYCLE, ...order.events]), CR3, `A refunded: ${order.label}`);
    }
    for (const order of orders({ ...C_LATE, refundB: [B_REFUND] })) {
      assertEnded(await run(makeEnv, [...CYCLE, ...order.events]), B_BACK, `B refunded: ${order.label}`);
    }
  });
}

// ============================================ KV: two refunds, the deletion's older copy written last (#4)

/** A store whose reads come from a snapshot, as a worker that read the record before the writes after it. */
function staleEnv(env, snapshot) {
  const kv = env.ENTITLEMENTS;
  return {
    ...env,
    ENTITLEMENTS: {
      async get(key) {
        const entry = snapshot.get(key);
        return entry === undefined ? null : entry.value;
      },
      put: (key, value, options) => kv.put(key, value, options),
      delete: (key) => kv.delete(key)
    }
  };
}

// B renews (pi_ub, U2..U3); ten days in, a mid-cycle upgrade's proration U
// is paid (pi_uu, naming U3); the customer cancels and the seller refunds B,
// then U. The deletion's worker read the store before both refunds and
// writes last, so the record it writes knows neither: the read applies the
// `reversed:` key.
const U2 = NOW - 15 * DAY;
const U3 = NOW + 15 * DAY;
const UPGRADED = U2 + 10 * DAY;
const U_CANCELLED = NOW - DAY;
const PRORATION_LINES = [
  { period: { start: UPGRADED, end: U3 }, price: { id: PM.id }, proration: true, amount: -500 },
  { period: { start: UPGRADED, end: U3 }, price: { id: PM.id }, proration: true, amount: 900 }
];
const UPGRADE = [
  ev("evt_re_u_created", "customer.subscription.created", U2 - 30 * DAY, subscription(PM, "active", U2 - 30 * DAY, U2)),
  paid("evt_re_u_paid1", U2 - 30 * DAY, "in_u1", "pi_u1", U2 - 30 * DAY, U2, "subscription_create", PM),
  updated("evt_re_u_renew", U2, PM, "active", U2, U3),
  paid("evt_re_u_paid_b", U2, "in_ub", "pi_ub", U2, U3, "subscription_cycle", PM),
  updated("evt_re_u_upgrade", UPGRADED, PM, "active", U2, U3, { metadata: { seats: "2" } }),
  paid("evt_re_u_paid_u", UPGRADED, "in_uu", "pi_uu", UPGRADED, U3, "subscription_update", PM, { lines: { data: PRORATION_LINES } })
];
const U_B_REFUND = refund("evt_re_u_b_back", U_CANCELLED + 2 * H, "pi_ub", U2);
const U_U_REFUND = refund("evt_re_u_u_back", U_CANCELLED + 3 * H, "pi_uu", UPGRADED);

async function deletionWrittenLast(refunds) {
  const env = createTestEnv(PRICE_TABLE);
  await deliverAll(env, UPGRADE);
  const seenByDeletion = new Map(env.ENTITLEMENTS.store);
  await deliverAll(env, refunds);
  await deliverAll(staleEnv(env, seenByDeletion), [deleted("evt_re_u_deleted", U_CANCELLED, PM, U2, U3)]);
  const id = await getLicenseIdForSubscription(env.ENTITLEMENTS, "stripe", "sub_re");
  const written = JSON.parse(await env.ENTITLEMENTS.get(`lic:${id}`));
  assert.equal(written.reversedAt, undefined, "precondition: the record written last knows no refund");
  return licenseAnswer(env);
}

test("VG-100, Stripe, KV: B and the proration U both refunded, the deletion's older copy written last, ends the month", async () => {
  // Wrong on round 6: 200 with a token to U3; the key named only U, which
  // bought nothing of the month (main and round 5: 403 at U's refund, by
  // arithmetic on U's recent charge).
  assertEnded(await deletionWrittenLast([U_B_REFUND, U_U_REFUND]), U_CANCELLED + 3 * H, "B then U refunded");
  assertEnded(await deletionWrittenLast([U_U_REFUND, U_B_REFUND]), U_CANCELLED + 3 * H, "U then B refunded");
});

test("VG-131 control, Stripe, KV: U alone refunded, the same older copy written last, leaves the month B bought", async () => {
  // Main and round 5: 403, U's recent charge seemed to cover the month.
  assertKeeps(await deletionWrittenLast([U_U_REFUND]), U3, "U refunded");
});

test("VG-100, Stripe, KV: U's refund built on a copy of the record from before B's refund still keeps B's in the key, and the deletion's older copy written last ends the month", async () => {
  // KV holds each key on its own, so a worker can read a record older than
  // the key beside it. U's refund then writes a record that never heard of
  // B's, and only the key, read again before it is written and merged
  // (`putOneWayFacts`), still says B's money went back. Written from the
  // record alone (round 6's key held one reversal), it named U only, and the
  // deletion's older copy kept B's month: 200 to U3. Both refunds racing
  // with every read stale is VG-121's, and stays open.
  const env = createTestEnv(PRICE_TABLE);
  await deliverAll(env, UPGRADE);
  const seenByDeletion = new Map(env.ENTITLEMENTS.store);
  await deliverAll(env, [U_B_REFUND]);
  const kv = env.ENTITLEMENTS;
  const recordStale = {
    ...env,
    ENTITLEMENTS: {
      async get(key) {
        if (!key.startsWith("lic:")) {
          return kv.get(key);
        }
        const entry = seenByDeletion.get(key);
        return entry === undefined ? null : entry.value;
      },
      put: (key, value, options) => kv.put(key, value, options),
      delete: (key) => kv.delete(key)
    }
  };
  await deliverAll(recordStale, [U_U_REFUND]);
  const id = await getLicenseIdForSubscription(kv, "stripe", "sub_re");
  assert.equal(JSON.parse(await kv.get(`lic:${id}`)).reversedPaymentId, "pi_uu", "precondition: the record U's refund wrote knows U's only");
  await deliverAll(staleEnv(env, seenByDeletion), [deleted("evt_re_u_deleted", U_CANCELLED, PM, U2, U3)]);
  assertEnded(await licenseAnswer(env), U_CANCELLED + 3 * H, "B refunded, U refunded on an older record, deletion written last");
});

// ============================================ the log keeps the deletion's buyer (#5)

// The SF history of round 5 (B's payment pushed out of the log's latest
// twelve facts by routine updates, A paid late, cancelled, A refunded) with a
// further period in the log: a month before, the subscription was switched
// to yearly and paid (pi_sy, naming SY_E), refunded, and switched back to
// monthly with a charged invoice. Only A refunded: B's month stays. B
// refunded: it ends.
const SY_T0 = CR0 - 32 * DAY;
const SY_AT = CR0 - 4 * DAY;
const SY_E = SY_AT + 365 * DAY;
const SY_HISTORY = [
  ev("evt_re_s_created", "customer.subscription.created", SY_T0, subscription(PM, "active", SY_T0, SY_T0 + 30 * DAY)),
  paid("evt_re_s_paid_t0", SY_T0, "in_st0", "pi_st0", SY_T0, SY_T0 + 30 * DAY, "subscription_create", PM),
  updated("evt_re_s_up_y", SY_AT, PY, "active", SY_AT, SY_E),
  paid("evt_re_s_paid_y", SY_AT, "in_sy", "pi_sy", SY_AT, SY_E, "subscription_update", PY),
  refund("evt_re_s_back_y", SY_AT + DAY, "pi_sy", SY_AT),
  updated("evt_re_s_down_m", CR0, PM, "active", CR0, CR1),
  paid("evt_re_s_paid0", CR0, "in_s0", "pi_s0", CR0, CR1, "subscription_update", PM),
  updated("evt_re_s_a_pd", CR1, PM, "past_due", CR1, CR2),
  failed("evt_re_s_a_failed", CR1, "in_sa", CR1, CR2, "subscription_cycle", PM),
  updated("evt_re_s_b_active", CR2, PM, "active", CR2, CR3),
  paid("evt_re_s_b_paid", CR2, "in_sb", "pi_sb", CR2, CR3, "subscription_cycle", PM),
  ...Array.from({ length: 12 }, (_, k) => updated(`evt_re_s_routine${k}`, CR2 + (k + 1) * H, PM, "active", CR2, CR3, { metadata: { k: String(k) } }))
];
const SY_LATE = {
  aDeclined: [failed("evt_re_s_a_declined", A_DECLINED, "in_sa", CR1, CR2, "subscription_cycle", PM)],
  aPaid: [paid("evt_re_s_a_paid", A_PAID, "in_sa", "pi_sa", CR1, CR2, "subscription_cycle", PM)],
  deleted: [deleted("evt_re_s_deleted", CANCELLED, PM, CR2, CR3)]
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: with a refunded yearly switch in the history, a refund of the older payment leaves the month B bought, and B's own refund ends it, in all 24 orders`, async () => {
    // Wrong on round 6 where the deletion came before A's payment (e.g.
    // a_declined > deleted > a_paid > refund): the pin held the yearly
    // payment, B's was trimmed, the restore named nobody, and A's refund took
    // B's month (403). Main never gave the month back there. Swept over all
    // 720 orders of the whole history while fixing: 720 of 720 keep R3
    // (round 6: 576, main: 610).
    for (const order of orders({ ...SY_LATE, refund: [refund("evt_re_s_a_back", A_BACK, "pi_sa", A_PAID)] })) {
      assertKeeps(await run(makeEnv, [...SY_HISTORY, ...order.events]), CR3, `A refunded: ${order.label}`);
    }
    for (const order of orders({ ...SY_LATE, refund: [refund("evt_re_s_b_back", A_BACK, "pi_sb", CR2)] })) {
      assertEnded(await run(makeEnv, [...SY_HISTORY, ...order.events]), A_BACK, `B refunded: ${order.label}`);
    }
  });
}

// ============================================ the switch's payment gives the year back (#14)

// A monthly checkout (pi_n0) switched to yearly at NS; the switch's invoice
// fails (past due); month one is refunded two hours later, while that debt
// is open; the switch's invoice is paid by hand a day after (pi_nup, with its
// `active` snapshot), and the subscription is cancelled a day after that.
// pi_nup bought the year, and it was paid before the cancellation: the year
// stays, as in the provider's order on every tree.
const N0 = NOW - 12 * DAY;
const NS = N0 + 5 * DAY;
const NYE = NS + 365 * DAY;
const NP = NS + DAY;
const NC = NP + DAY;
const N_CHECKOUT = [
  created("evt_re_n_created", N0, PM, N0, N0 + 30 * DAY),
  paid("evt_re_n_paid0", N0, "in_n0", "pi_n0", N0, N0 + 30 * DAY, "subscription_create", PM),
  updated("evt_re_n_active0", N0, PM, "active", N0, N0 + 30 * DAY),
  checkout(N0 + 1),
  failed("evt_re_n_up_failed", NS, "in_nup", NS, NYE, "subscription_update", PY)
];
const N_LATE = {
  pastDue: [updated("evt_re_n_up_pd", NS, PY, "past_due", NS, NYE)],
  refund: [refund("evt_re_n_back0", NS + 2 * H, "pi_n0", N0)],
  switchPaid: [paid("evt_re_n_up_paid", NP, "in_nup", "pi_nup", NS, NYE, "subscription_update", PY)],
  switchActive: [updated("evt_re_n_up_active", NP, PY, "active", NS, NYE)],
  deleted: [deleted("evt_re_n_deleted", NC, PY, NS, NYE)]
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-132, Stripe, ${store}: month one refunded while the switch was past due, the switch then paid and cancelled, keeps the year in all 120 orders`, async () => {
    // Wrong on round 6 in 16 of these 120 orders, and on main in 15 (in the
    // red team's 720-order sweep, 96 and 174), when the switch's payment
    // came after its `active` and the deletion: the refund's cut stood, the
    // deletion kept no period for a payment, and the payment found nothing to
    // give back: 403 for good, a paid year taken away.
    for (const order of orders(N_LATE)) {
      const o = await run(makeEnv, [...N_CHECKOUT, ...order.events]);
      assertKeeps(o, NYE, order.label);
      assert.equal(o.record.status, "canceled", order.label);
    }
  });
}

// ============================================ a switch to yearly and back to monthly (found while fixing)

// A monthly checkout (pi_w0), switched to yearly (pi_wy, to WYE), and twenty
// days later switched back to monthly, the new month (to WME) paid from the
// credit the year left (no payment intent; its total is not 0). Month one is
// refunded, and the subscription cancelled an hour later. The subscription
// was sent with its monthly period at the cancellation, and that is what it
// keeps: never the year it left. Found by the regression sweep of this
// round: with the refund cutting the yearly period first, the period kept
// for a payment to give back stayed the year after the switch back, and the
// deletion restored it (48 of 720 orders, 200 to WYE).
const W0 = NOW - 40 * DAY;
const W_E1 = W0 + 30 * DAY;
const WS1 = W0 + 5 * DAY;
const WYE = WS1 + 365 * DAY;
const WS2 = WS1 + 20 * DAY;
const WME = WS2 + 30 * DAY;
const W_REFUNDED = WS2 + 2 * H;
const W_SWITCHED = [
  created("evt_re_w_created", W0, PM, W0, W_E1),
  paid("evt_re_w_paid0", W0, "in_w0", "pi_w0", W0, W_E1, "subscription_create", PM),
  updated("evt_re_w_active0", W0, PM, "active", W0, W_E1),
  checkout(W0 + 1),
  updated("evt_re_w_y_active", WS1, PY, "active", WS1, WYE)
];
const W_LATE = {
  yPaid: [paid("evt_re_w_y_paid", WS1, "in_wy", "pi_wy", WS1, WYE, "subscription_update", PY)],
  mActive: [updated("evt_re_w_m_active", WS2, PM, "active", WS2, WME)],
  mPaidFromCredit: [paid("evt_re_w_m_paid", WS2, "in_wm", "none", WS2, WME, "subscription_update", PM, { total: 1990, amount_due: 0, amount_paid: 0 })],
  refund: [refund("evt_re_w_back0", W_REFUNDED, "pi_w0", W0)],
  deleted: [deleted("evt_re_w_deleted", WS2 + 3 * H, PM, WS2, WME)]
};

for (const [store, makeEnv] of ENVS.slice(0, 2)) {
  test(`VG-132, Stripe, ${store}: switched to yearly and back to monthly, month one refunded, then cancelled, keeps the monthly period in all 120 orders`, async () => {
    for (const order of orders(W_LATE)) {
      const o = await run(makeEnv, [...W_SWITCHED, ...order.events]);
      assertKeeps(o, WME, order.label);
      assert.equal(o.record.status, "canceled", order.label);
    }
  });
}

// ============================================ WO109: a later payment whose own money went back is no evidence

// A monthly checkout: month one pi_wo1 [WO_T0, WO_R]; the renewal at WO_R
// rolls the period to WO_R2, and its invoice is paid an hour later (pi_wo2).
// Six hours into month two the seller moves the billing date with a trial to
// WO_NE, twenty days past the month pi_wo2 paid for (Stripe,
// docs.stripe.com/billing/subscriptions/billing-cycle: "Add a free trial to
// automatically set the anchor date to the end of the trial", with a 0 USD
// invoice). pi_wo2's `invoice.paid` reaches the worker after the trial's
// events (Stripe, docs.stripe.com/webhooks: "Stripe doesn't guarantee the
// delivery of events in the order that they're generated", a failed delivery
// retried "for up to three days"): it lengthens nothing then, so pi_wo1 keeps
// the claim on the period, and pi_wo2's fact in the log, naming WO_R2, is the
// only later payment there is. Then the seller gives both months back.
const WO_T0 = NOW - 45 * DAY;
const WO_R = WO_T0 + 30 * DAY;
const WO_R2 = WO_R + 30 * DAY;
const WO_ANCHOR = WO_R + 6 * H;
const WO_NE = WO_R2 + 20 * DAY;
const WO_BACK2 = WO_R + 5 * DAY;
const WO_BACK1 = WO_BACK2 + H;
const WO_MONTHLY = [
  created("evt_re_wo_created", WO_T0, PM, WO_T0, WO_R),
  paid("evt_re_wo_paid1", WO_T0, "in_wo1", "pi_wo1", WO_T0, WO_R, "subscription_create", PM),
  updated("evt_re_wo_active", WO_T0, PM, "active", WO_T0, WO_R),
  checkout(WO_T0 + 1),
  updated("evt_re_wo_renew", WO_R, PM, "active", WO_R, WO_R2)
];
const WO_TRIAL = {
  trial: [updated("evt_re_wo_trial", WO_ANCHOR, PM, "trialing", WO_ANCHOR, WO_NE, { trial_start: WO_ANCHOR, trial_end: WO_NE })],
  zero: [paid("evt_re_wo_zero", WO_ANCHOR, "in_wo_zero", "none", WO_ANCHOR, WO_NE, "subscription_update", PM, { total: 0, amount_due: 0, amount_paid: 0 })]
};
const WO_RENEWAL_PAID_LATE = paid("evt_re_wo_paid2", WO_R + H, "in_wo2", "pi_wo2", WO_R, WO_R2, "subscription_cycle", PM);

for (const [store, makeEnv] of ENVS) {
  for (const [how, reversal] of REVERSALS) {
    test(`VG-132, Stripe, ${store}: month two's payment heard after a trial moved the billing date, then both months ${how}: 402, not Pro, in all 4 orders`, async () => {
      // Nothing paid is left: pi_wo1 and pi_wo2 both went back, and the trial
      // is free. The subscription is open (trialing, charged at WO_NE), so 402.
      // Counting pi_wo2 as a later payment although its money went back left
      // the period standing: 200 with a token to WO_NE, fifty days of Pro with
      // every cent returned.
      for (const trial of orders(WO_TRIAL)) {
        for (const back of orders({ back2: [reversal("evt_re_wo_back2", WO_BACK2, "pi_wo2", WO_R + H)], back1: [reversal("evt_re_wo_back1", WO_BACK1, "pi_wo1", WO_T0)] })) {
          const label = `${trial.label} > renewalPaid > ${back.label}`;
          assertAwaitsPayment(await run(makeEnv, [...WO_MONTHLY, ...trial.events, WO_RENEWAL_PAID_LATE, ...back.events]), WO_BACK1, label);
        }
      }
    });
  }

  test(`VG-132 control, Stripe, ${store}: the same with only month one refunded keeps month two and the free days to the new billing date, in both orders`, async () => {
    // pi_wo2's money is still there: it paid WO_R..WO_R2, and the trial gives
    // the rest to WO_NE free. A rule that counted no later payment at all
    // would take that away (402).
    for (const trial of orders(WO_TRIAL)) {
      const o = await run(makeEnv, [...WO_MONTHLY, ...trial.events, WO_RENEWAL_PAID_LATE, refund("evt_re_wo_back1", WO_BACK1, "pi_wo1", WO_T0)]);
      assertKeeps(o, WO_NE, `${trial.label} > renewalPaid > back1`);
    }
  });
}

// ============================================ a switch to yearly settled from the credit balance (VG-132, WO113)

// The monthly card checkout above (pi_1, T0..R). Five days in, the seller
// credits the customer's balance (a goodwill credit, from the Dashboard or
// the API; docs.stripe.com/billing/customer/balance: a credit balance is
// applied to the customer's next finalized invoice; granted after month one
// was charged, so month one was paid by card). Ten days in, the customer
// switches to yearly. A change of billing interval resets the billing cycle
// anchor and invoices at once (docs.stripe.com/billing/subscriptions/billing-cycle),
// so the switch's invoice carries the year and a proration credit for the
// unused month; the balance covers it in full, so its `total` is the year less
// that credit while `amount_due` and `amount_paid` are 0
// (docs.stripe.com/api/invoices/object, `amount_due`: "if there is account
// credit that can be applied to the invoice, the amount_due may be 0"), and
// with nothing due no payment intent is made. Two days later month one is
// refunded. The credit paid for the year, so it stays, in every delivery
// order. Read as no money (by `amount_paid`, `amount_due` or a missing payment
// intent instead of `total`), the invoice neither clears month one's claim nor
// is evidence of a later payment, and the refund holds the year back for a
// payment that already happened: 402 in all 6 orders.
const CBV_SWITCH = T0 + 10 * DAY;
const CBV_YEAR_END = CBV_SWITCH + 365 * DAY;
const CBV_REFUNDED = CBV_SWITCH + 2 * DAY;
const CBV_YEAR_PRICE = 19900;
const CBV_UNUSED_MONTH = -Math.round((1990 * (R - CBV_SWITCH)) / (R - T0));
const CBV_TOTAL = CBV_YEAR_PRICE + CBV_UNUSED_MONTH;
const CBV_CREDIT = -20000;
const CBV_SWITCHED = updated("evt_re_cbv_up", CBV_SWITCH, PY, "active", CBV_SWITCH, CBV_YEAR_END);
const CBV_PAID_FROM_CREDIT = paid("evt_re_cbv_up_paid", CBV_SWITCH, "in_cbv_up", "none", CBV_SWITCH, CBV_YEAR_END, "subscription_update", PY, {
  lines: { data: [
    { period: { start: CBV_SWITCH, end: R }, price: { id: PM.id }, proration: true, amount: CBV_UNUSED_MONTH },
    { period: { start: CBV_SWITCH, end: CBV_YEAR_END }, price: { id: PY.id }, amount: CBV_YEAR_PRICE }
  ] },
  subtotal: CBV_TOTAL, total: CBV_TOTAL, amount_due: 0, amount_paid: 0, amount_remaining: 0,
  starting_balance: CBV_CREDIT, ending_balance: CBV_CREDIT + CBV_TOTAL
});
const CBV_REFUND = refund("evt_re_cbv_back1", CBV_REFUNDED, "pi_1", T0);
/** A year from month one's charge (a calendar year is at most 366 days) plus the refund's week of slack. */
const CBV_ARITHMETIC_REACH = T0 + 366 * DAY + 7 * DAY;

for (const [store, makeEnv] of ENVS) {
  test(`VG-132, Stripe, ${store}: a switch to yearly settled from the credit balance, then month one refunded, keeps the year in all 6 orders`, async () => {
    assert.ok(CBV_TOTAL > 0 && CBV_CREDIT + CBV_TOTAL <= 0, "precondition: the invoice has a total and the credit covers all of it");
    assert.ok(CBV_YEAR_END > CBV_ARITHMETIC_REACH, "precondition: a refund judged by arithmetic alone does not end the year");
    for (const order of orders({ switched: [CBV_SWITCHED], paidFromCredit: [CBV_PAID_FROM_CREDIT], refund: [CBV_REFUND] })) {
      assertKeeps(await run(makeEnv, [...MONTHLY, ...order.events]), CBV_YEAR_END, order.label);
    }
  });

  test(`VG-132, Stripe, ${store}: the same switch, month one refunded before its credit-settled invoice is heard: 402 in either order, then the invoice gives the year`, async () => {
    // The first half is the control: the wrong answer above, from a
    // legitimate cause. With no money for the year known, the year waits for
    // it (402, the browser keeps its licence); the credit-settled invoice,
    // heard late, is that money and gives the year.
    for (const order of orders({ switched: [CBV_SWITCHED], refund: [CBV_REFUND] })) {
      const env = makeEnv();
      await deliverAll(env, [...MONTHLY, ...order.events]);
      assertAwaitsPayment(await licenseAnswer(env), CBV_REFUNDED, `${order.label}, before the invoice`);
      await deliverAll(env, [CBV_PAID_FROM_CREDIT]);
      assertKeeps(await licenseAnswer(env), CBV_YEAR_END, `${order.label}, then the credit-settled invoice`);
    }
  });
}

// ============================================ refunded, then disputed: the money went back at the refund (WO119)

// Stripe, support.stripe.com/questions/disputes-on-a-refunded-transaction-faq
// (read 2026-12-07): "Cardholders can still initiate a dispute, also known as
// a chargeback, even if a refund has been processed." "The refund also takes
// time to reach the bank. If the two overlap, the bank may file the dispute
// before it sees the refund".
//
// The MONTHLY checkout: month one (pi_1) is refunded in full ten days in;
// four days later the cardholder's bank, not having seen the refund yet,
// files a chargeback on the same payment. The renewal at R then rolls the
// period to R2, month two's invoice not paid yet. Month one's money left at
// the refund, so in whatever order the three are processed the answer ends
// Pro at WO119_REFUNDED, the earliest time that payment's money went back.
// The dispute names no charge time, so it reverses the latest charge the
// license counted (the checkout's, a second after the invoice's charge): it
// takes the record's one reversal slot with its own, later time, and only
// the per-payment memory (`reversedPayments`, earliest time kept) still says
// when month one's money went back. Wrong (keeping the time of whichever
// reversal was processed last): with the renewal's snapshot processed after
// both, the 402 names WO119_DISPUTED as the end of Pro, four days after the
// money went back.
const WO119_REFUNDED = T0 + 10 * DAY;
const WO119_DISPUTED = WO119_REFUNDED + 4 * DAY;
const WO119_REFUND = refund("evt_re_wo119_back", WO119_REFUNDED, "pi_1", T0);
const WO119_DISPUTE = dispute("evt_re_wo119_dispute", WO119_DISPUTED, "pi_1");

/** What POST /v1/license answers, with the period end its body names (`entitlement.periodEnd`), and the record. */
async function wo119Answer(env) {
  const store = ledgerReader(env);
  const id = await getLicenseIdForSubscription(store, "stripe", "sub_re");
  assert.ok(id, "a license exists for sub_re");
  const res = await answer(await handleRequest(post("/v1/license", JSON.stringify({ licenseId: id }), {}), env));
  const record = await getEntitlement(store, id);
  return { status: res.status, reason: res.body.reason, token: res.body.token, answeredEnd: res.body.entitlement && res.body.entitlement.periodEnd, record };
}

/** The answer's status, then the end of Pro its body names, exactly `end`. */
function wo119AssertAnswer(o, status, end, label) {
  assert.equal(o.status, status, `${label}: ${describe(o)}`);
  assert.equal(o.answeredEnd, end, `${label}: the answer ends Pro ${(o.answeredEnd - end) / DAY} d after ${(end - NOW) / DAY} d from now`);
}

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: month one refunded, then disputed, then the renewal rolls the period: 402 ending at the refund, not at the dispute, in all 6 orders`, async () => {
    for (const order of orders({ refund: [WO119_REFUND], dispute: [WO119_DISPUTE], renewal: [RENEWAL] })) {
      const env = makeEnv();
      await deliverAll(env, [...MONTHLY, ...order.events]);
      const o = await wo119Answer(env);
      // Precondition: the dispute holds the one reversal slot, with its own time.
      assert.equal(o.record.reversedAt, WO119_DISPUTED, `${order.label}: the slot holds the dispute`);
      wo119AssertAnswer(o, 402, WO119_REFUNDED, order.label);
      assertAwaitsPayment(o, WO119_REFUNDED, order.label);
    }
  });

  test(`VG-100, Stripe, ${store}: month one refunded then disputed, step by step in the provider's order: 403 at the refund, still at the refund after the dispute, 402 at the refund after the renewal, then 200 to R2 when month two is paid`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...MONTHLY, WO119_REFUND]);
    let o = await wo119Answer(env);
    wo119AssertAnswer(o, 403, WO119_REFUNDED, "after the refund");
    assertEnded(o, WO119_REFUNDED, "after the refund");
    await deliverAll(env, [WO119_DISPUTE]);
    o = await wo119Answer(env);
    wo119AssertAnswer(o, 403, WO119_REFUNDED, "after the dispute");
    assertEnded(o, WO119_REFUNDED, "after the dispute");
    await deliverAll(env, [RENEWAL]);
    o = await wo119Answer(env);
    wo119AssertAnswer(o, 402, WO119_REFUNDED, "after the renewal's snapshot");
    assertAwaitsPayment(o, WO119_REFUNDED, "after the renewal's snapshot");
    await deliverAll(env, [RENEWAL_PAID]);
    assertKeeps(await wo119Answer(env), R2, "after month two's payment");
  });

  test(`VG-100 control, Stripe, ${store}: month one disputed with no refund, then the renewal rolls the period: 402 ending at the dispute, in both orders`, async () => {
    // The dispute's own time is the answer when it is the first time the
    // money went back: the rule is the earliest reversal, not the refund.
    for (const order of orders({ dispute: [WO119_DISPUTE], renewal: [RENEWAL] })) {
      const env = makeEnv();
      await deliverAll(env, [...MONTHLY, ...order.events]);
      const o = await wo119Answer(env);
      wo119AssertAnswer(o, 402, WO119_DISPUTED, order.label);
      assertAwaitsPayment(o, WO119_DISPUTED, order.label);
    }
  });
}

// ============================================ KV: two refunds processed together (WO121)

// Two webhooks processed at the same moment on KV, which has no
// compare-and-swap (README, "`paid:`, `owed:`, `ended:`, `reversed:` and `charged:`").
// One refund's worker reads the record and the `reversed:` key; the other
// refund is then processed in full; the first worker writes after it. Stripe
// sends each refund as its own event, at once, and does not order them
// (docs.stripe.com/webhooks: "Stripe doesn't guarantee the delivery of events
// in the order that they're generated"), and retries a failed delivery "for up
// to three days", so two refunds made an hour apart can be in flight
// together.

/**
 * A worker that has read the record and its keys up to and including the
 * first read of the `reversed:` key, and is held there while `landsBetween`
 * (another webhook, processed in full on the live store) runs: that read
 * answers what the key held before; every read after it is live.
 */
function wo121HeldAtReversalRead(env, landsBetween) {
  const kv = env.ENTITLEMENTS;
  let landed = false;
  return {
    ...env,
    ENTITLEMENTS: {
      async get(key) {
        const value = await kv.get(key);
        if (!landed && key.startsWith("reversed:")) {
          landed = true;
          await landsBetween();
        }
        return value;
      },
      put: (key, value, options) => kv.put(key, value, options),
      delete: (key) => kv.delete(key)
    }
  };
}

/** Deliver `held` with `between` processed in full while it is held; then the deletion's older copy (read before both) is written last. */
async function wo121Race(held, between) {
  const env = createTestEnv(PRICE_TABLE);
  await deliverAll(env, UPGRADE);
  const seenByDeletion = new Map(env.ENTITLEMENTS.store);
  await deliverAll(wo121HeldAtReversalRead(env, () => deliverAll(env, [between])), [held]);
  const id = await getLicenseIdForSubscription(env.ENTITLEMENTS, "stripe", "sub_re");
  const written = JSON.parse(await env.ENTITLEMENTS.get(`lic:${id}`));
  const beforeDeletion = await licenseAnswer(env);
  await deliverAll(staleEnv(env, seenByDeletion), [deleted("evt_re_u_deleted", U_CANCELLED, PM, U2, U3)]);
  return { written, beforeDeletion, afterDeletion: await licenseAnswer(env) };
}

const WO121_ROUTINE = updated("evt_re_u_wo121_card", U_CANCELLED - H, PM, "active", U2, U3, { metadata: { card: "new" } });

test("VG-131, Stripe, KV: B refunded while U's refund is between reading and writing the reversed: key ends the month, before and after the deletion's older copy is written last", async () => {
  // U's worker read the store before B's refund, so the record it writes
  // knows U's only (the precondition); B's refund lives on only in the
  // `reversed:` key, which U's write must keep: it reads the key again and
  // merges what it holds (`reversalMarker`). Written from U's record alone,
  // the key named U, which bought nothing of the month, and B's month stayed:
  // 200 with a token to U3, before the deletion and after it.
  const o = await wo121Race(U_U_REFUND, U_B_REFUND);
  assert.equal(o.written.reversedPaymentId, "pi_uu", "precondition: the record U's refund wrote knows U's only");
  assert.equal((o.written.reversedPayments || {}).pi_ub, undefined, "precondition: the record U's refund wrote never heard of B's");
  assertEnded(o.beforeDeletion, U_CANCELLED + 2 * H, "U's refund held while B's lands, before the deletion");
  assertEnded(o.afterDeletion, U_CANCELLED + 2 * H, "U's refund held while B's lands, the deletion's older copy written last");
  // The other way round, B's worker held while U's lands: B's own record
  // names B, so the month ends whatever the key keeps of U.
  const p = await wo121Race(U_B_REFUND, U_U_REFUND);
  assertEnded(p.beforeDeletion, U_CANCELLED + 2 * H, "B's refund held while U's lands, before the deletion");
  assertEnded(p.afterDeletion, U_CANCELLED + 2 * H, "B's refund held while U's lands, the deletion's older copy written last");
});

test("VG-131 control, Stripe, KV: U alone refunded while a routine update lands in between keeps the month B bought, before and after the deletion's older copy", async () => {
  // The same race with no second refund: the merge invents nothing, and U,
  // which bought nothing of the month, leaves it (VG-131).
  const o = await wo121Race(U_U_REFUND, WO121_ROUTINE);
  assertKeeps(o.beforeDeletion, U3, "U's refund held while a routine update lands, before the deletion");
  assertKeeps(o.afterDeletion, U3, "U's refund held while a routine update lands, the deletion's older copy written last");
});

// ============================================ KV: a switch back's older copy written last, within Stripe's retries (WO123)

// The switch to yearly and back, compressed into hours, so that nothing in it
// is later than Stripe's automatic retries ("for up to three days",
// docs.stripe.com/webhooks): a monthly checkout (pi_wv0); ten days in,
// switched to yearly (pi_wvy, to WV_YE); two hours later switched back to
// monthly, the new month (to WV_ME) paid from the credit the year left (no
// payment intent; its total is not 0); month one refunded two hours after
// that, and the subscription cancelled an hour later. In the provider's
// order and in every other single-store order the store keeps WV_ME (the
// control below). On KV, the worker of the switch back read the store just
// after the refund was processed (the switch's payment and the switch back
// were both delivered late, as retries) and wrote last, after the switch's
// payment and the cancellation, because a KV read can return a copy up to 60
// s old ("Changes may take up to 60 seconds or more to be visible in other
// global network locations", developers.cloudflare.com/kv/concepts/how-kv-works/).
// Its record, still open, must not wait for the year the switch back left:
// the read applies the deletion's `ended:` key, which keeps no period for a
// payment (the deletion knew the year was paid), and restores, from the
// `paid:` key, the period that record waits for. Right: WV_ME, as in every
// single-store order. Wrong: WV_YE, a year the switch back credited away.
const WV0 = NOW - 30 * DAY;
const WV_E1 = WV0 + 30 * DAY;
const WV_S1 = WV0 + 10 * DAY;
const WV_YE = WV_S1 + 365 * DAY;
const WV_S2 = WV_S1 + 2 * H;
const WV_ME = WV_S2 + 30 * DAY;
const WV_REFUNDED = WV_S2 + 2 * H;
const WV_SWITCHED = [
  created("evt_re_wv_created", WV0, PM, WV0, WV_E1),
  paid("evt_re_wv_paid0", WV0, "in_wv0", "pi_wv0", WV0, WV_E1, "subscription_create", PM),
  updated("evt_re_wv_active0", WV0, PM, "active", WV0, WV_E1),
  checkout(WV0 + 1),
  updated("evt_re_wv_y_active", WV_S1, PY, "active", WV_S1, WV_YE)
];
const WV_LATE = {
  yPaid: [paid("evt_re_wv_y_paid", WV_S1, "in_wvy", "pi_wvy", WV_S1, WV_YE, "subscription_update", PY)],
  mActive: [updated("evt_re_wv_m_active", WV_S2, PM, "active", WV_S2, WV_ME)],
  mPaidFromCredit: [paid("evt_re_wv_m_paid", WV_S2, "in_wvm", "none", WV_S2, WV_ME, "subscription_update", PM, { total: 1990, amount_due: 0, amount_paid: 0 })],
  refund: [refund("evt_re_wv_back0", WV_REFUNDED, "pi_wv0", WV0)],
  deleted: [deleted("evt_re_wv_deleted", WV_S2 + 3 * H, PM, WV_S2, WV_ME)]
};

for (const [store, makeEnv] of ENVS.slice(0, 2)) {
  test(`VG-132 control, Stripe, ${store}: switched to yearly and back within hours, month one refunded, then cancelled, keeps the monthly period in all 120 orders`, async () => {
    for (const order of orders(WV_LATE)) {
      const o = await run(makeEnv, [...WV_SWITCHED, ...order.events]);
      assertKeeps(o, WV_ME, order.label);
      assert.equal(o.record.status, "canceled", order.label);
    }
  });
}

async function wvSwitchBackWrittenLast(beforeStaleWrite, afterStaleWrite) {
  const env = createTestEnv(PRICE_TABLE);
  await deliverAll(env, [...WV_SWITCHED, ...WV_LATE.refund]);
  const seenBySwitchBack = new Map(env.ENTITLEMENTS.store);
  await deliverAll(env, beforeStaleWrite);
  await deliverAll(staleEnv(env, seenBySwitchBack), WV_LATE.mActive);
  const id = await getLicenseIdForSubscription(env.ENTITLEMENTS, "stripe", "sub_re");
  // The race itself, not how a round stores it: the record written last
  // was built without the deletion.
  assert.equal(JSON.parse(await env.ENTITLEMENTS.get(`lic:${id}`)).endedAt, undefined, "precondition: the record written last does not know the deletion");
  await deliverAll(env, afterStaleWrite);
  return licenseAnswer(env);
}

test("VG-132, Stripe, KV: switched to yearly and back within hours, month one refunded, the switch back's older copy written last after the cancellation keeps the monthly period, not the year", async () => {
  // Main: 403 (the refund ends access). Round 6: 200 to WV_ME.
  const { yPaid, mPaidFromCredit, deleted: wvDeleted } = WV_LATE;
  for (const [label, before, after] of [
    ["month from credit processed before the stale write", [...yPaid, ...mPaidFromCredit, ...wvDeleted], []],
    ["month from credit processed after the stale write", [...yPaid, ...wvDeleted], mPaidFromCredit]
  ]) {
    const o = await wvSwitchBackWrittenLast(before, after);
    assertKeeps(o, WV_ME, label);
    assert.equal(o.record.status, "canceled", label);
  }
});

// ============================================ a renewal's payment ends the wait, and its own reversal awaits nothing (WO124, Stripe's own order)

// A monthly card checkout (pi_wn1, WN0..WN_R). Month one is refunded ten
// days in; the renewal at WN_R rolls the period to WN_R2 and is charged an
// hour later (pi_wn2). Between the two, the answers are those the
// step-by-step test above pins (403, then 402 while the renewal's payment is
// awaited); here the history goes on. Three days after the renewal's charge
// its money goes back too: refunded, or disputed by the customer's bank,
// which does not cancel the subscription. Every event comes in the order
// Stripe creates them, so no delayed delivery is needed.
// Right: the renewal's payment ends the wait month one's refund opened, so
// once pi_wn2's own money is back nothing is left to wait for: 403, as for
// the annual payment refunded with nothing later (the control above).
// Wrong: the wait outlives the payment that ended it (`periodEndIfPaid` =
// WN_R2 kept after pi_wn2 claimed WN_R2), and pi_wn2's reversal answers 402,
// waiting for a month whose money came and went back.
const WN0 = NOW - 40 * DAY;
const WN_R = WN0 + 30 * DAY;
const WN_R2 = WN_R + 30 * DAY;
const WN_MONTH_ONE_BACK = WN0 + 10 * DAY;
const WN_RENEWAL_BACK = WN_R + 3 * DAY;
const WN_HISTORY = [
  created("evt_re_wn_created", WN0, PM, WN0, WN_R),
  paid("evt_re_wn_paid1", WN0, "in_wn1", "pi_wn1", WN0, WN_R, "subscription_create", PM),
  updated("evt_re_wn_active", WN0, PM, "active", WN0, WN_R),
  checkout(WN0 + 1),
  refund("evt_re_wn_back1", WN_MONTH_ONE_BACK, "pi_wn1", WN0),
  updated("evt_re_wn_renew", WN_R, PM, "active", WN_R, WN_R2),
  paid("evt_re_wn_paid2", WN_R + H, "in_wn2", "pi_wn2", WN_R, WN_R2, "subscription_cycle", PM)
];

for (const [store, makeEnv] of ENVS) {
  for (const [how, reversal] of REVERSALS) {
    test(`VG-132, Stripe, ${store}: month one refunded, the renewal paid, then the renewal's payment ${how} too is 403, not 402`, async () => {
      const env = makeEnv();
      await deliverAll(env, WN_HISTORY);
      assertKeeps(await licenseAnswer(env), WN_R2, "the renewal paid after month one's refund");
      await deliverAll(env, [reversal("evt_re_wn_back2", WN_RENEWAL_BACK, "pi_wn2", WN_R + H)]);
      assertEnded(await licenseAnswer(env), WN_RENEWAL_BACK, `then the renewal's payment ${how}`);
    });
  }
}

// ============================================ KV: the trial's 0 USD invoice retried into the deletion's minute (WO115, within Stripe's retry window)

// The yearly history above, with the refund (or dispute) of pi_y six hours
// after the trial moved the billing date to NE, and the cancellation a minute
// after it. The trial's 0 USD invoice.paid failed its first deliveries and is
// retried six hours late, inside Stripe's automatic retries ("for up to three
// days", docs.stripe.com/webhooks), into the same minute as the deletion. KV
// is eventually consistent (a write "may take up to 60 seconds or more to be
// visible in other global network locations",
// developers.cloudflare.com/kv/concepts/how-kv-works/), so both workers read
// the store as the refund left it and each writes its own copy back. pi_y was
// the only money and went back; the 0 USD invoice is none. Whichever copy is
// written last, access ends at the refund: 403, no token. With the 0 USD
// invoice in the `paid:` key, a read of the deleted record took it for a
// payment the deletion never knew of, gave NE back with no payment named,
// and the refund, judged by arithmetic, cut nothing: 200 with a token to NE.
const WO115V_BACK = ANCHOR_MOVED + 6 * H;
const WO115V_DELETED = deleted("evt_re_y_deleted", WO115V_BACK + 60, PY, ANCHOR_MOVED, NE);

/** The retried 0 USD invoice and the deletion, both read from the store as `before` left it, `last` written last. */
async function wo115vRace(before, last) {
  const env = createTestEnv(PRICE_TABLE);
  await deliverAll(env, [...YEARLY, TRIAL, ...before]);
  const seenByBoth = new Map(env.ENTITLEMENTS.store);
  const zero = () => deliverAll(staleEnv(env, seenByBoth), [ZERO_INVOICE]);
  const deletion = () => deliverAll(staleEnv(env, seenByBoth), [WO115V_DELETED]);
  for (const write of last === "deletion" ? [zero, deletion] : [deletion, zero]) {
    await write();
  }
  const id = await getLicenseIdForSubscription(env.ENTITLEMENTS, "stripe", "sub_re");
  const written = JSON.parse(await env.ENTITLEMENTS.get(`lic:${id}`));
  const raced = last === "deletion" ? written.paidAt === Y0 : written.endedAt === undefined;
  assert.ok(raced, `precondition: the copy the ${last} wrote never heard of the other event`);
  return licenseAnswer(env);
}

for (const [how, reversal] of REVERSALS) {
  test(`VG-133, Stripe, KV: the annual payment ${how} and cancelled, the trial's 0 USD invoice retried into the deletion's minute, ends access whichever copy is written last`, async () => {
    for (const last of ["deletion", "0 USD invoice"]) {
      const o = await wo115vRace([reversal("evt_re_y_back", WO115V_BACK, "pi_y", Y0)], last);
      assertEnded(o, WO115V_BACK, `the ${last} written last`);
      assert.equal(o.record.status, "canceled", `the ${last} written last`);
    }
  });
}

test("VG-133 control, Stripe, KV: the same retried 0 USD invoice racing the deletion, with no money given back, keeps the paid-up period to NE whichever copy is written last", async () => {
  // As D1 and KV answer this history in all 6 orders with no race: the race
  // alone takes nothing away; the refund is what ends access above.
  for (const last of ["deletion", "0 USD invoice"]) {
    const o = await wo115vRace([], last);
    assertKeeps(o, NE, `the ${last} written last`);
    assert.equal(o.record.status, "canceled", `the ${last} written last`);
  }
});

// ============================================ KV: the renewal's own payment given back after the cancellation, the renewal snapshot's older copy written last (WO99)

// The monthly checkout above (pi_1, T0..R). At R the renewal rolls the
// period to R2 (its customer.subscription.updated), and its invoice is
// charged an hour later (pi_2, R..R2). An hour after that the customer
// cancels at once (customer.subscription.deleted), and ten minutes later the
// renewal's charge is refunded, or disputed by the customer's bank. Processed
// in the provider's order on one store, pi_2 bought R..R2 and its money went
// back: 403 at that moment (the provider-order check below).
// The race: the renewal snapshot's first deliveries failed, and Stripe's
// retry ("for up to three days", docs.stripe.com/webhooks) lands in the same
// minute as the renewal's invoice, the deletion and the refund (an endpoint
// outage from R until just after the refund, its retries landing together,
// or the seller cancelling and refunding the last payment together from the
// Dashboard); KV is
// eventually consistent ("Changes may take up to 60 seconds or more to be
// visible in other global network locations",
// developers.cloudflare.com/kv/concepts/how-kv-works/), so the snapshot's
// worker reads the record as the checkout left it and writes its copy last.
// That copy knows neither the deletion nor pi_2: it names pi_1, never
// refunded, as the payment behind its period, so the `reversed:` key (pi_2)
// cuts nothing on it, and only the `ended:` key, rewritten by the refund
// processed on the deleted record (`putOneWayFacts`), still says where the
// period ended. Right: 403 at the refund, no token, as in the provider's
// order. Wrong: 200 with a token to R2, the deletion's own period, a month
// whose money went back. The control: the same race with nothing given back
// keeps R2.
const WO99_CANCELLED = R + 2 * H;
const WO99_BACK = WO99_CANCELLED + 600;
const WO99_DELETED = deleted("evt_re_wo99_deleted", WO99_CANCELLED, PM, R, R2);

/** MONTHLY, then `live` on the store, then the renewal snapshot written last from a copy read before all of `live`. */
async function wo99SnapshotWrittenLast(live) {
  const env = createTestEnv(PRICE_TABLE);
  await deliverAll(env, MONTHLY);
  const seenBySnapshot = new Map(env.ENTITLEMENTS.store);
  await deliverAll(env, live);
  await deliverAll(staleEnv(env, seenBySnapshot), [RENEWAL]);
  const id = await getLicenseIdForSubscription(env.ENTITLEMENTS, "stripe", "sub_re");
  const written = JSON.parse(await env.ENTITLEMENTS.get(`lic:${id}`));
  // The race itself: the record written last was built without the deletion
  // and without the renewal's payment.
  assert.equal(written.endedAt, undefined, "precondition: the record written last does not know the deletion");
  assert.equal(written.paidAt, T0, "precondition: the record written last knows only month one's payment");
  return licenseAnswer(env);
}

for (const [how, reversal] of REVERSALS) {
  test(`VG-100, Stripe, KV: the renewal's payment ${how} after a cancellation stays ended when the renewal snapshot's older copy is written last`, async () => {
    const back = reversal("evt_re_wo99_back2", WO99_BACK, "pi_2", R + H);
    for (const [store, makeEnv] of ENVS.slice(0, 2)) {
      const inOrder = await run(makeEnv, [...MONTHLY, RENEWAL, RENEWAL_PAID, WO99_DELETED, back]);
      assertEnded(inOrder, WO99_BACK, `${store}, the provider's order`);
    }
    const o = await wo99SnapshotWrittenLast([RENEWAL_PAID, WO99_DELETED, back]);
    assertEnded(o, WO99_BACK, "the renewal snapshot's older copy written last");
    assert.equal(o.record.status, "canceled", "the renewal snapshot's older copy written last");
  });
}

test("VG-100 control, Stripe, KV: the same renewal snapshot's older copy written last after the cancellation, with nothing given back, keeps the paid month to R2", async () => {
  // The race alone takes nothing away: the refund is what ends access above.
  const o = await wo99SnapshotWrittenLast([RENEWAL_PAID, WO99_DELETED]);
  assertKeeps(o, R2, "the renewal snapshot's older copy written last, nothing given back");
  assert.equal(o.record.status, "canceled", "the renewal snapshot's older copy written last, nothing given back");
});

// ============================================ Creem: month one refunded, then charged back once month two ran out (WS5)

// The record keeps one reversal (`reversedChargeAt`, `reversedAt`,
// `reversedPaymentId`) and the list of every payment whose money went back
// (`reversedPayments`); on Creem, license.js `chargedAgainByItself` reads the
// time the period's own payment's money went back (`periodMoneyBackAt`; the
// slot's time until round 8): a subscription that still reads "active" whose
// period ended no later than that was "ended by money going back" (403, the
// browser forgets its licence), any other whose period is over is waiting for
// its renewal (402). Creem's refund and dispute name their transaction and also
// carry when it was charged and the period it paid for (`created_at`,
// `period_end`), but the worker reads only the id: both reverse the latest
// charge the license counted (creem.js `mapReversal`, `reverseLatestCharge`;
// reading the payload's own times is VG-137) and carry the same charge
// time: of two reversals of one payment the slot keeps the earlier one
// (store.js `namesPeriodPayment`'s last clause, `noteReversal`).
//
// What Creem documents (docs.creem.io/code/webhooks, as quoted in
// src/creem.js and src/license.js): a delivery is attempted five times over
// 24 hours, and "a manual resend is sent with a new `id` and `created_at`"
// while the object stays the snapshot first sent; a refund's subscription may
// stay active (the controls in test/rt2-creem-reversal.test.mjs), and
// `dispute.created` embeds it active; "Creem checks once a day for
// subscriptions whose `current_period_end_date` fell on the previous day".
// Cardholders "can still initiate a dispute [...] even if a refund has been
// processed" (Stripe's FAQ, quoted above for WO119).
//
// The history: month one (tran_ws5_1, WS5_B..WS5_E1) is paid at checkout.
// Month two (tran_ws5_2, WS5_E1..WS5_E2) is charged on time, but its
// `subscription.paid` is either delivered at once or lost to an outage that
// outlasts the five attempts. Three days into month two the seller refunds
// month one in full, the subscription left active. Month two runs out 12
// hours ago; two hours after that the cardholder's bank, not having matched
// the refund, files a chargeback on month one; two hours later the seller
// resends the lost `subscription.paid` from the dashboard. Creem's daily check
// has not sent month three's expiry yet. (A resend a month late is rare: Creem
// retries for 24 hours only. The point is that the answer follows the money,
// not the moment a notice was processed.) Month two was paid and its money is
// still there, so the answer is the one a renewal falling due gets: 402, with
// Pro ending at WS5_E2, whether month two's payment came on time or by hand.
//
// Wrong on round 7 with mutant WS5 (the slot keeping whichever reversal of
// the period's buyer was processed last, as without that clause), when
// license.js read the slot: the chargeback, processed while
// month one was still the payment the record knew for its period, takes the
// slot with its own time, after WS5_E2, and the resend that gives month two
// back reads as a month ended by the chargeback: 403 on D1 and KV, and the
// browser forgets the licence the retried renewal would give Pro back to.
// Control: with month two's payment never heard, the only payment the
// license knows went back, and 403 stays the answer.
const WS5_E2 = NOW - 12 * H;
const WS5_E1 = WS5_E2 - 31 * DAY;
const WS5_B = WS5_E1 - 31 * DAY;
const WS5_REFUNDED = WS5_E1 + 3 * DAY;
const WS5_CHARGED_BACK = WS5_E2 + 2 * H;
const WS5_RESENT = WS5_E2 + 4 * H;
const WS5_SUB = "csub_ws5";
const WS5_PRODUCT = { id: "prod_ws5_monthly", object: "product", name: "Pro Monthly", billing_type: "recurring", billing_period: "every-month" };
const WS5_CUSTOMER = { id: "cust_ws5", object: "customer", email: "singer@example.com" };
const ws5Iso = (s) => new Date(s * 1000).toISOString();
const ws5Event = (id, eventType, at, object) => ({ id, eventType, created_at: at * 1000, object });
/** `subscription.paid` as Creem documents it: the transaction just paid, when, and the period it bought. */
const ws5Paid = (tran, chargedAt, start, end) => ({
  id: WS5_SUB, object: "subscription", product: WS5_PRODUCT, customer: WS5_CUSTOMER, mode: "prod",
  items: [{ id: "sitem_ws5", product_id: WS5_PRODUCT.id, units: 1 }], collection_method: "charge_automatically", status: "active",
  last_transaction_id: tran,
  last_transaction: { id: tran, object: "transaction", amount: 1000, amount_paid: 1000, currency: "USD", status: "paid", type: "invoice", subscription: WS5_SUB, period_start: start * 1000, period_end: end * 1000, created_at: chargedAt * 1000 },
  last_transaction_date: ws5Iso(chargedAt), next_transaction_date: ws5Iso(end),
  current_period_start_date: ws5Iso(start), current_period_end_date: ws5Iso(end), canceled_at: null,
  created_at: ws5Iso(WS5_B), updated_at: ws5Iso(chargedAt)
});
/** Money going back on a transaction (month one's unless named), the subscription still active. */
const ws5MoneyBack = (object, id, status, at, tran = "tran_ws5_1") => ({
  id, object, mode: "prod", ...(object === "refund"
    ? { status: "succeeded", refund_amount: 1000, refund_currency: "USD", reason: "requested_by_customer" }
    : { amount: 1000, currency: "USD" }),
  transaction: { id: tran, object: "transaction", amount: 1000, amount_paid: 1000, status, subscription: WS5_SUB },
  subscription: { id: WS5_SUB, object: "subscription", status: "active" }, checkout: { id: "ch_ws5" },
  order: { id: "ord_ws5", transaction: tran }, customer: { id: WS5_CUSTOMER.id }, created_at: at * 1000
});
const WS5_MONTH_ONE = [
  ws5Event("cevt_ws5_co", "checkout.completed", WS5_B, {
    id: "ch_ws5", object: "checkout", status: "completed", mode: "prod", product: WS5_PRODUCT, units: 1, customer: WS5_CUSTOMER, custom_fields: [], metadata: {},
    order: { object: "order", id: "ord_ws5", amount: 1000, currency: "USD", amount_paid: 1000, status: "paid", type: "recurring", transaction: "tran_ws5_1", mode: "prod", created_at: ws5Iso(WS5_B - 5), updated_at: ws5Iso(WS5_B - 5) },
    subscription: { id: WS5_SUB, object: "subscription", product: WS5_PRODUCT.id, status: "active", canceled_at: null, mode: "prod", current_period_start_date: ws5Iso(WS5_B), current_period_end_date: ws5Iso(WS5_E1) }
  }),
  ws5Event("cevt_ws5_paid1", "subscription.paid", WS5_B, ws5Paid("tran_ws5_1", WS5_B, WS5_B, WS5_E1))
];
const WS5_MONTH_TWO_PAID = ws5Event("cevt_ws5_paid2", "subscription.paid", WS5_E1, ws5Paid("tran_ws5_2", WS5_E1, WS5_E1, WS5_E2));
const WS5_MONTH_TWO_RESENT = { ...WS5_MONTH_TWO_PAID, id: "cevt_ws5_paid2_resent_by_hand", created_at: WS5_RESENT * 1000 };
const WS5_REFUND = ws5Event("cevt_ws5_refund1", "refund.created", WS5_REFUNDED, ws5MoneyBack("refund", "ref_ws5_1", "refunded", WS5_REFUNDED));
const WS5_CHARGEBACK = ws5Event("cevt_ws5_dispute1", "dispute.created", WS5_CHARGED_BACK, ws5MoneyBack("dispute", "dsp_ws5_1", "chargeback", WS5_CHARGED_BACK));

/** Deliver Creem events in order through the real router, each accepted. */
async function ws5DeliverAll(env, events) {
  for (const event of events) {
    const raw = JSON.stringify(event);
    const sig = await hmacSha256Hex(env.CREEM_WEBHOOK_SECRET, raw);
    const a = await answer(await handleRequest(post("/v1/webhooks/creem", raw, { "creem-signature": sig }), env, { ledger: NO_WAIT }));
    assert.equal(a.status, 200, `${event.eventType} ${event.id} answered ${a.status} ${JSON.stringify(a.body)}`);
  }
}

/** What POST /v1/license answers for the Creem subscription, with the end of Pro its body names, and the record. */
async function ws5Answer(env) {
  const store = ledgerReader(env);
  const id = await getLicenseIdForSubscription(store, "creem", WS5_SUB);
  assert.ok(id, `a license exists for ${WS5_SUB}`);
  const res = await answer(await handleRequest(post("/v1/license", JSON.stringify({ licenseId: id }), {}), env));
  const record = await getEntitlement(store, id);
  return { status: res.status, reason: res.body.reason, token: res.body.token, answeredEnd: res.body.entitlement && res.body.entitlement.periodEnd, record };
}

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Creem, ${store}: month one refunded, then charged back once month two ran out, month two's payment heard on time or resent by hand after the chargeback: 402 ending at month two's end, not 403`, async () => {
    for (const [label, events] of [
      ["month two's payment heard on time", [...WS5_MONTH_ONE, WS5_MONTH_TWO_PAID, WS5_REFUND, WS5_CHARGEBACK]],
      ["month two's payment resent by hand after the chargeback", [...WS5_MONTH_ONE, WS5_REFUND, WS5_CHARGEBACK, WS5_MONTH_TWO_RESENT]]
    ]) {
      const env = makeEnv();
      await ws5DeliverAll(env, events);
      const o = await ws5Answer(env);
      assertAwaitsPayment(o, WS5_E2, label);
      assert.equal(o.answeredEnd, WS5_E2, `${label}: the answer ends Pro ${(o.answeredEnd - WS5_E2) / H} h after month two's end`);
      assert.equal(o.record.periodEnd, WS5_E2, `${label}: month two ran to its end`);
    }
  });

  test(`VG-100 control, Creem, ${store}: the same refund and chargeback of month one with month two's payment never heard: 403, the only payment's money went back`, async () => {
    const env = makeEnv();
    await ws5DeliverAll(env, [...WS5_MONTH_ONE, WS5_REFUND, WS5_CHARGEBACK]);
    const o = await ws5Answer(env);
    assertEnded(o, WS5_REFUNDED, "month two never heard");
    assert.equal(o.answeredEnd, WS5_E1, "month one ran to its end before its money went back");
  });
}

// The third delivery order of the same facts: month two's payment resent by
// hand after the refund but before the chargeback. Same money, same answer
// (402 ending at WS5_E2). Main, round 6 and round 7 answered 403 (VG-134):
// the chargeback, processed once month two's charge is counted, reverses "the
// latest charge" (creem.js `reverseLatestCharge`), so it takes the slot with
// month two's charge time though it names month one, and license.js
// `chargedAgainByItself` read the slot's time without asking which payment
// it names. It now reads the time the period's own buyer's money went back
// (`periodMoneyBackAt`: the record's `reversedPayments`, or the slot when it
// names the buyer), and none here: month two's money is still there.
const WS5_MONTH_TWO_RESENT_BETWEEN = { ...WS5_MONTH_TWO_PAID, id: "cevt_ws5_paid2_resent_between", created_at: (WS5_E2 + H) * 1000 };
for (const [store, makeEnv] of ENVS) {
  test(`VG-134, Creem, ${store}: month two's payment resent between the refund and the chargeback of month one: 402 ending at month two's end, as in the other orders`, async () => {
    const env = makeEnv();
    await ws5DeliverAll(env, [...WS5_MONTH_ONE, WS5_REFUND, WS5_MONTH_TWO_RESENT_BETWEEN, WS5_CHARGEBACK]);
    const o = await ws5Answer(env);
    assertAwaitsPayment(o, WS5_E2, "month two's payment resent between the refund and the chargeback");
    assert.equal(o.answeredEnd, WS5_E2, "the answer ends Pro at month two's end");
  });
}

// The round-7 red team showed VG-134 needs no resend and no refund: with
// month two's payment heard on time, one chargeback of month one filed two
// hours after month two ran out answered 403 on main, round 6 and round 7.
// Creem retries a renewal ("Creem will automatically retry the payment",
// `subscription.past_due`; "Payment retries can happen at this stage",
// `subscription.expired`), so between the period's end and that notice the
// subscription reads active and the answer is the renewal's: 402. Control:
// month two's own payment charged back at the same moment is money for that
// period going back, and 403 is right. Both stores, with no price table and
// with one (Creem reads its plan from the product either way).
const WS5_ONLY_MONTH_ONE_BACK = ws5Event("cevt_ws5_dispute1_alone", "dispute.created", WS5_CHARGED_BACK, ws5MoneyBack("dispute", "dsp_ws5_1", "chargeback", WS5_CHARGED_BACK));
const WS5_MONTH_TWO_BACK = ws5Event("cevt_ws5_dispute2", "dispute.created", WS5_CHARGED_BACK, ws5MoneyBack("dispute", "dsp_ws5_2", "chargeback", WS5_CHARGED_BACK, "tran_ws5_2"));
for (const [store, makeEnv] of ENVS) {
  test(`VG-134, Creem, ${store}: month two paid on time ran out 12 h ago, then month one alone charged back: 402 ending at month two's end, not 403`, async () => {
    const env = makeEnv();
    await ws5DeliverAll(env, [...WS5_MONTH_ONE, WS5_MONTH_TWO_PAID]);
    assertAwaitsPayment(await ws5Answer(env), WS5_E2, "before the chargeback, the renewal falling due");
    await ws5DeliverAll(env, [WS5_ONLY_MONTH_ONE_BACK]);
    const o = await ws5Answer(env);
    assertAwaitsPayment(o, WS5_E2, "month one charged back");
    assert.equal(o.record.periodEnd, WS5_E2, "month two ran to its end");
  });

  test(`VG-134 control, Creem, ${store}: month two paid on time ran out 12 h ago, then month two's own payment charged back: 403`, async () => {
    const env = makeEnv();
    await ws5DeliverAll(env, [...WS5_MONTH_ONE, WS5_MONTH_TWO_PAID, WS5_MONTH_TWO_BACK]);
    assertEnded(await ws5Answer(env), WS5_CHARGED_BACK, "month two charged back");
  });
}

// A record that names no payment for its period (its payments carried no
// transaction id, as a record written before the worker kept them reads)
// has only the reversal it holds: month one refunded three days in ends the
// period at the refund, and with nothing else heard the answer is 403, as
// with the ids (the VG-100 control above). Read as no reversal at all, it
// would wait at 402 for a renewal of a month whose money went back.
const NT_E1 = NOW + 10 * DAY;
const NT_B = NT_E1 - 31 * DAY;
const NT_REFUNDED = NT_B + 3 * DAY;
/** The same notices with no transaction named anywhere. */
const ntNoTransaction = (object) => {
  const { last_transaction_id: _id, last_transaction: _tran, ...rest } = object;
  return rest;
};
const NT_HISTORY = [
  ws5Event("cevt_nt_co", "checkout.completed", NT_B, {
    ...WS5_MONTH_ONE[0].object,
    order: { object: "order", id: "ord_ws5", amount: 1000, currency: "USD", amount_paid: 1000, status: "paid", type: "recurring", mode: "prod", created_at: ws5Iso(NT_B - 5), updated_at: ws5Iso(NT_B - 5) },
    subscription: { ...WS5_MONTH_ONE[0].object.subscription, current_period_start_date: ws5Iso(NT_B), current_period_end_date: ws5Iso(NT_E1) }
  }),
  ws5Event("cevt_nt_paid1", "subscription.paid", NT_B, ntNoTransaction(ws5Paid("tran_ws5_1", NT_B, NT_B, NT_E1)))
];
for (const [store, makeEnv] of ENVS) {
  test(`VG-134 control, Creem, ${store}: payments that name no transaction, month one refunded three days in: 403, ended at the refund`, async () => {
    const env = makeEnv();
    await ws5DeliverAll(env, [...NT_HISTORY, ws5Event("cevt_nt_refund1", "refund.created", NT_REFUNDED, ws5MoneyBack("refund", "ref_nt_1", "refunded", NT_REFUNDED))]);
    const o = await ws5Answer(env);
    assert.equal(o.record.periodPaymentId, undefined, "precondition: no payment named for the period");
    assertEnded(o, NT_REFUNDED, "month one refunded");
  });
}

// Two chargebacks the same day, month one's at CB_T1 and month two's six
// hours later, both inside month two, delivered within Creem's retries in
// either order. Month two's money went back at CB_T2, so Pro ends there and
// the subscription is over by money: 403 whichever is processed first. Main,
// round 6 and round 7 answered 403 in one order and 402 in the other (month
// one's dispute, processed second, took the slot with an earlier time).
const CB_E2 = NOW + 10 * DAY;
const CB_E1 = CB_E2 - 31 * DAY;
const CB_B = CB_E1 - 31 * DAY;
const CB_T1 = CB_E1 + 18 * DAY;
const CB_T2 = CB_T1 + 6 * H;
const CB_HISTORY = [
  ws5Event("cevt_cb_co", "checkout.completed", CB_B, {
    ...WS5_MONTH_ONE[0].object,
    order: { ...WS5_MONTH_ONE[0].object.order, created_at: ws5Iso(CB_B - 5), updated_at: ws5Iso(CB_B - 5) },
    subscription: { ...WS5_MONTH_ONE[0].object.subscription, current_period_start_date: ws5Iso(CB_B), current_period_end_date: ws5Iso(CB_E1) }
  }),
  ws5Event("cevt_cb_paid1", "subscription.paid", CB_B, ws5Paid("tran_ws5_1", CB_B, CB_B, CB_E1)),
  ws5Event("cevt_cb_paid2", "subscription.paid", CB_E1, ws5Paid("tran_ws5_2", CB_E1, CB_E1, CB_E2))
];
const CB_BACK = {
  one: ws5Event("cevt_cb_dispute1", "dispute.created", CB_T1, ws5MoneyBack("dispute", "dsp_cb_1", "chargeback", CB_T1)),
  two: ws5Event("cevt_cb_dispute2", "dispute.created", CB_T2, ws5MoneyBack("dispute", "dsp_cb_2", "chargeback", CB_T2, "tran_ws5_2"))
};
for (const [store, makeEnv] of ENVS) {
  test(`VG-134, Creem, ${store}: month one and month two charged back the same day: 403, Pro ending at month two's chargeback, whichever is processed first`, async () => {
    for (const order of [["one", "two"], ["two", "one"]]) {
      const env = makeEnv();
      await ws5DeliverAll(env, [...CB_HISTORY, ...order.map((k) => CB_BACK[k])]);
      const o = await ws5Answer(env);
      assertEnded(o, CB_T2, order.join(" > "));
      assert.equal(o.record.periodEnd, CB_T2, `${order.join(" > ")}: month two ended at its own chargeback`);
    }
  });
}

// ============================================ round 8: a payment made before the period's own buyer is no evidence (VG-132)

// The round-7 red team's history: a yearly plan (pi_sf_y, SF_Y0..SF_YE)
// switched to monthly at SF_S2, prorations off, month one charged by card
// (pi_sf_m1, SF_S2..SF_M1). The renewal at SF_M1 rolls the period to SF_M2;
// its invoice fails and the subscription goes past due, or the subscription
// is cancelled in the renewal's draft hour. Month one's payment is then
// refunded. The year's payment is still in the log, naming SF_YE, eleven
// months past the refunded month. It is no money for month two: the switch
// replaced the year it bought, and Stripe's period is the month. Stripe
// documents both sides: "Changing a subscription's billing interval [...]
// resets the billing cycle anchor", and with `proration_behavior=none` "the
// customer is billed the full amount for the new price" and nothing is given
// back for the old one (docs.stripe.com/billing/subscriptions/
// change-price, prorations). So the month's own refund ends the period, as
// it does with no yearly history (the controls): 402 while the renewal is
// failing, 403 once cancelled.
//
// Wrong on round 7 (6e12f31) after the yearly plan, in every order on every
// store: 200 with a token to SF_M2 (`laterPaymentKnown` counted the year's
// fact). The controls are green there.
const SF_Y0 = NOW - 90 * DAY;
const SF_YE = SF_Y0 + 365 * DAY;
const SF_S2 = SF_Y0 + 40 * DAY;
const SF_M1 = SF_S2 + 30 * DAY;
const SF_M2 = SF_M1 + 30 * DAY;
const SF_REFUNDED = SF_M1 + 2 * H;
const SF_HISTORIES = [
  ["after a yearly plan switched to monthly", [
    created("evt_re_sf_created", SF_Y0, PY, SF_Y0, SF_YE),
    paid("evt_re_sf_paid_y", SF_Y0, "in_sf_y", "pi_sf_y", SF_Y0, SF_YE, "subscription_create", PY),
    updated("evt_re_sf_active_y", SF_Y0, PY, "active", SF_Y0, SF_YE),
    checkout(SF_Y0 + 1),
    updated("evt_re_sf_monthly", SF_S2, PM, "active", SF_S2, SF_M1),
    paid("evt_re_sf_paid_m1", SF_S2, "in_sf_m1", "pi_sf_m1", SF_S2, SF_M1, "subscription_update", PM)
  ]],
  ["control, monthly only", [
    created("evt_re_sf_created", SF_S2, PM, SF_S2, SF_M1),
    paid("evt_re_sf_paid_m1", SF_S2, "in_sf_m1", "pi_sf_m1", SF_S2, SF_M1, "subscription_create", PM),
    updated("evt_re_sf_active_m", SF_S2, PM, "active", SF_S2, SF_M1),
    checkout(SF_S2 + 1)
  ]]
];
const SF_RENEWAL = updated("evt_re_sf_renew", SF_M1, PM, "active", SF_M1, SF_M2);
const SF_FAILING = {
  renewal: [SF_RENEWAL],
  failed: [failed("evt_re_sf_failed2", SF_M1 + H, "in_sf_m2", SF_M1, SF_M2, "subscription_cycle", PM)],
  pastDue: [updated("evt_re_sf_past_due", SF_M1 + H, PM, "past_due", SF_M1, SF_M2)]
};

for (const [store, makeEnv] of ENVS) {
  for (const [history, prefix] of SF_HISTORIES) {
    const control = history.startsWith("control") ? " control" : "";
    test(`VG-132${control}, Stripe, ${store}, ${history}: the month's own payment refunded while its renewal fails: 402, no token, in all 24 orders`, async () => {
      for (const order of orders({ ...SF_FAILING, refund: [refund("evt_re_sf_back_m1", SF_REFUNDED, "pi_sf_m1", SF_S2)] })) {
        assertAwaitsPayment(await run(makeEnv, [...prefix, ...order.events]), SF_REFUNDED, order.label);
      }
    });
    for (const [how, reversal] of REVERSALS) {
      test(`VG-132${control}, Stripe, ${store}, ${history}: cancelled in the renewal's draft hour, the month's own payment ${how}: 403 in all 6 orders`, async () => {
        const groups = {
          renewal: [SF_RENEWAL],
          deleted: [deleted("evt_re_sf_deleted", SF_M1 + 1800, PM, SF_M1, SF_M2)],
          reversal: [reversal("evt_re_sf_back_m1", SF_REFUNDED, "pi_sf_m1", SF_S2)]
        };
        for (const order of orders(groups)) {
          const o = await run(makeEnv, [...prefix, ...order.events]);
          assertEnded(o, SF_REFUNDED, order.label);
          assert.equal(o.record.status, "canceled", order.label);
        }
      });
    }
  }
}

// The same yearly history, its first charge declined and paid in the same
// second (a card checkout retried at once), and twelve routine updates of
// month one (a new card, metadata). The log keeps its latest twelve facts and
// a few anchors; one anchor is the payment in the latest debt's own second
// (`owingAt`), here the year's. Without the month's own first fact pinned as
// well (`keptFacts`'s `buyerId`), the routine updates trim it, nothing then
// says which payment came first, and the year's fact reads as money for
// month two: 200 to SF_M2 after the month's money went back. Control: the
// same with the monthly-only history.
const SF_DECLINED_AT_ONCE = failed("evt_re_sf_declined_y", SF_Y0, "in_sf_y", SF_Y0, SF_YE, "subscription_create", PY);
const SF_ROUTINE = Array.from({ length: 12 }, (_, k) => updated(`evt_re_sf_routine${k}`, SF_S2 + (k + 1) * DAY, PM, "active", SF_S2, SF_M1, { metadata: { k: String(k) } }));
for (const [store, makeEnv] of ENVS) {
  for (const [history, prefix] of [
    ["after a yearly plan whose first charge was declined and paid at once", [SF_DECLINED_AT_ONCE, ...SF_HISTORIES[0][1]]],
    ["control, monthly only", SF_HISTORIES[1][1]]
  ]) {
    const control = history.startsWith("control") ? " control" : "";
    test(`VG-132${control}, Stripe, ${store}, ${history}, with twelve routine updates of month one: cancelled in the renewal's draft hour, the month's own payment refunded: 403 in all 6 orders`, async () => {
      const groups = {
        renewal: [SF_RENEWAL],
        deleted: [deleted("evt_re_sf_deleted", SF_M1 + 1800, PM, SF_M1, SF_M2)],
        refund: [refund("evt_re_sf_back_m1", SF_REFUNDED, "pi_sf_m1", SF_S2)]
      };
      for (const order of orders(groups)) {
        const o = await run(makeEnv, [...prefix, ...SF_ROUTINE, ...order.events]);
        assertEnded(o, SF_REFUNDED, order.label);
        assert.equal(o.record.status, "canceled", order.label);
      }
    });
  }
}

// ============================================ round 8: a later payment processed after the refund gives the whole cut period back (VG-132)

// The WO109 history above, seventeen days earlier, so now is two days past
// month two's end and eighteen days into the trial's free days; only month
// one is refunded. Month two's payment (pi_wo2) is money for a period past
// what month one bought, made after it, and still there, so the refund leaves
// the period whole, free days included, as in the provider's order. Processed
// after the refund, pi_wo2 gave back only the month it named itself, and the
// free days were lost: 403 inside them in the 6 orders where it came last
// (round 7; round 6 kept them in all 24, main in 21). Stripe sends a failed
// delivery again "for up to three days", so that order needs a resend by
// hand, more than five days late. The payment now gives back the period the
// refund cut (`restoreCutForLaterPayment`). Control: with pi_wo2 never heard,
// nothing paid for anything after month one, and the refund waits at 402.
const WS_SHIFT = 17 * DAY;
const WS_T0 = WO_T0 - WS_SHIFT;
const WS_R = WO_R - WS_SHIFT;
const WS_R2 = WO_R2 - WS_SHIFT;
const WS_ANCHOR = WO_ANCHOR - WS_SHIFT;
const WS_NE = WO_NE - WS_SHIFT;
const WS_BACK1 = WO_BACK1 - WS_SHIFT;
const WS_MONTHLY = [
  created("evt_re_wo_created", WS_T0, PM, WS_T0, WS_R),
  paid("evt_re_wo_paid1", WS_T0, "in_wo1", "pi_wo1", WS_T0, WS_R, "subscription_create", PM),
  updated("evt_re_wo_active", WS_T0, PM, "active", WS_T0, WS_R),
  checkout(WS_T0 + 1),
  updated("evt_re_wo_renew", WS_R, PM, "active", WS_R, WS_R2)
];
const WS_GROUPS = {
  trial: [updated("evt_re_wo_trial", WS_ANCHOR, PM, "trialing", WS_ANCHOR, WS_NE, { trial_start: WS_ANCHOR, trial_end: WS_NE })],
  zero: [paid("evt_re_wo_zero", WS_ANCHOR, "in_wo_zero", "none", WS_ANCHOR, WS_NE, "subscription_update", PM, { total: 0, amount_due: 0, amount_paid: 0 })],
  back1: [refund("evt_re_wo_back1", WS_BACK1, "pi_wo1", WS_T0)]
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-132, Stripe, ${store}: inside a trial's free days after a paid month two, month one alone refunded: Pro to the trial's end in all 24 orders`, async () => {
    assert.ok(WS_R2 < NOW && NOW < WS_NE, "precondition: now is past month two and inside the free days");
    const groups = { ...WS_GROUPS, renewalPaid: [paid("evt_re_wo_paid2", WS_R + H, "in_wo2", "pi_wo2", WS_R, WS_R2, "subscription_cycle", PM)] };
    for (const order of orders(groups)) {
      assertKeeps(await run(makeEnv, [...WS_MONTHLY, ...order.events]), WS_NE, order.label);
    }
  });

  test(`VG-132 control, Stripe, ${store}: the same with month two's payment never heard: 402 from the refund in all 6 orders`, async () => {
    for (const order of orders(WS_GROUPS)) {
      assertAwaitsPayment(await run(makeEnv, [...WS_MONTHLY, ...order.events]), WS_BACK1, order.label);
    }
  });

  test(`VG-132, Stripe, ${store}: the same with month two's payment never heard and a proration of month one paid on day 5, heard in any order: 402 from the refund in all 24 orders`, async () => {
    // The proration paid for the rest of month one, not for anything past
    // it: heard before the refund it claims nothing (the period's first
    // payment keeps it), and heard after, it gives back nothing the refund
    // cut. Taken as the payment for the period whatever it bought, it would
    // give back the trial's days with month two unpaid.
    const prorated = paid("evt_re_ws_prorated", WS_T0 + 5 * DAY, "in_ws_pr", "pi_ws_pr", WS_T0 + 5 * DAY, WS_R, "subscription_update", PM, { total: 500 });
    for (const order of orders({ ...WS_GROUPS, prorated: [prorated] })) {
      assertAwaitsPayment(await run(makeEnv, [...WS_MONTHLY, ...order.events]), WS_BACK1, order.label);
    }
  });
}

// ============================================ round 8: a period the seller priced at 0 is the seller's grant (VG-133)

// Round 7 read every paid invoice whose `total` is 0 as a payment of nothing
// (`chargedNothing`), as a trial's is. A renewal the seller prices at 0 is
// another thing: Stripe's own example coupon is `id=free-period,
// percent_off=100`, applied "once, for a set number of months, or
// indefinitely" (docs.stripe.com/billing/subscriptions/coupons); "you can
// attempt to deflect the cancellation by offering a retention coupon"
// (docs.stripe.com/billing/subscriptions/cancel); a negative invoice item is
// listed next to a negative customer balance under "Alternative discount
// methods". Stripe settles such an invoice: "An invoice can transition to
// `paid` without an associated PaymentIntent succeeding if: It relates to a
// trial or free subscription" (docs.stripe.com/invoicing/overview). No
// charge for that period can ever come, so a 402 waiting for one waits for
// good (round 7 answered 402 for the whole discounted run, and forever with a
// forever coupon). The rule since round 8 (stripe.js `boughtNothing`): a 0
// total bought nothing only when no discount made the zero and nothing priced
// the period; round 8 also excepted a renewal's own invoice, and since round
// 9 the subscription's own line decides (priced above 0, the zero is a gift,
// which covers a renewal zeroed by a negative item; at 0, a trial's, still no
// money: VG-133, above, and test/stripe-negative-total.test.mjs). The
// trade-off, stated: a refund of month one no longer takes a month the
// seller gave by coupon, exactly as it did not take one given as a customer
// balance credit (the parity cases).
//
// Wrong on round 7 (6e12f31) in every order on every store: 402 suspended,
// the period cut at the refund and the free period held for a payment.
// Round 6 answered 200 in all of them; main in most orders, and 403 in the
// provider's order of the once coupon with the price table set.
const Z_T0 = NOW - 35 * DAY;
const Z_R = Z_T0 + 30 * DAY;
const Z_R2 = Z_R + 30 * DAY;
const Z_MONTHLY = [
  created("evt_re_z_created", Z_T0, PM, Z_T0, Z_R),
  paid("evt_re_z_paid1", Z_T0, "in_z1", "pi_z1", Z_T0, Z_R, "subscription_create", PM),
  updated("evt_re_z_active", Z_T0, PM, "active", Z_T0, Z_R),
  checkout(Z_T0 + 1)
];
/** A renewal invoice a 100%-off coupon brought to 0: paid, no payment intent, the discount on it. */
const zCoupon = (amount) => ({ subtotal: amount, total: 0, total_excluding_tax: 0, amount_due: 0, amount_paid: 0, amount_remaining: 0, discounts: ["di_free"], total_discount_amounts: [{ amount, discount: "di_free" }] });
/** The same gift as a customer balance credit: the invoice has a total, nothing is charged. */
const zCredit = (amount) => ({ subtotal: amount, total: amount, total_excluding_tax: amount, amount_due: 0, amount_paid: 0, amount_remaining: 0, starting_balance: -amount, ending_balance: 0 });
/** A renewal a negative invoice item zeroed: total 0, no discount. */
const Z_NEGATIVE_ITEM = {
  subtotal: 0, total: 0, amount_due: 0, amount_paid: 0, amount_remaining: 0,
  lines: { data: [
    { period: { start: Z_R, end: Z_R2 }, price: { id: PM.id }, amount: 1990 },
    { period: { start: Z_R - 5 * DAY, end: Z_R - 5 * DAY }, amount: -1990, type: "invoiceitem" }
  ] }
};
const Z_FREE_RENEWAL = updated("evt_re_z_renew", Z_R, PM, "active", Z_R, Z_R2, { discount: { coupon: { id: "free-period", percent_off: 100, duration: "once" } } });
const Z_GIFTS = [
  ["a 100% coupon", zCoupon(1990)],
  ["a negative invoice item", Z_NEGATIVE_ITEM],
  ["a customer balance credit (parity)", zCredit(1990)]
];

for (const [store, makeEnv] of ENVS) {
  for (const [gift, extra] of Z_GIFTS) {
    for (const [when, refundedAt] of [["on day 10", Z_T0 + 10 * DAY], ["six hours into month two", Z_R + 6 * H]]) {
      for (const [how, reverse] of REVERSALS) {
        // The dispute: found by round 8's red team. A dispute names no charge
        // time, so its own moment stood in, and a month counted from a
        // dispute made six hours into month two reached past month two: the
        // gift was lost in 5 of 6 orders (3 at 403, 2 at 402) where the
        // refund lost it in none. Since round 9 a stand-in charge time counts
        // from the payment's own fact (store.js `reversedPaymentReach`).
        test(`VG-133, Stripe, ${store}: month two given by ${gift}, month one ${how} ${when}: Pro to month two's end in all 6 orders`, async () => {
          const groups = {
            renewal: [Z_FREE_RENEWAL],
            free: [paid("evt_re_z_paid2", Z_R + H, "in_z2", "none", Z_R, Z_R2, "subscription_cycle", PM, extra)],
            refund: [reverse("evt_re_z_back1", refundedAt, "pi_z1", Z_T0)]
          };
          for (const order of orders(groups)) {
            assertKeeps(await run(makeEnv, [...Z_MONTHLY, ...order.events]), Z_R2, order.label);
          }
        });
      }
    }
  }

  test(`VG-133 control, Stripe, ${store}: month two's invoice never paid, month one refunded six hours into it: 402 in all 6 orders`, async () => {
    // The same history with nothing given for month two: the wait for its
    // payment is the right answer, and the gift above is what lifts it.
    const groups = {
      renewal: [updated("evt_re_z_renew", Z_R, PM, "active", Z_R, Z_R2)],
      failed: [failed("evt_re_z_failed2", Z_R + H, "in_z2", Z_R, Z_R2, "subscription_cycle", PM)],
      refund: [refund("evt_re_z_back1", Z_R + 6 * H, "pi_z1", Z_T0)]
    };
    for (const order of orders(groups)) {
      assertAwaitsPayment(await run(makeEnv, [...Z_MONTHLY, ...order.events]), Z_R + 6 * H, order.label);
    }
  });
}

test("VG-133, Stripe, KV: month two given by a 100% coupon, month one disputed six hours into it, then a copy of the record from before the dispute written last: Pro to month two's end", async () => {
  // A dispute names no charge time, so the record marks its charge time as a
  // stand-in, and the month counts from the payment's own fact (round 9).
  // On KV the record can be written over by a worker that read it before
  // the dispute; the read then applies the dispute from the `reversed:` key,
  // which must carry that mark, or the month counts from the dispute's own
  // moment again and the coupon month is lost (mutant WO147). The free
  // invoice comes before the renewal: in the provider's own order the stand-in
  // is month one's charge and the mark makes no difference.
  const env = createTestEnv(PRICE_TABLE);
  await deliverAll(env, [...Z_MONTHLY, paid("evt_re_z_paid2", Z_R + H, "in_z2", "none", Z_R, Z_R2, "subscription_cycle", PM, zCoupon(1990)), Z_FREE_RENEWAL]);
  const seenBefore = new Map(env.ENTITLEMENTS.store);
  await deliverAll(env, [dispute("evt_re_z_back1", Z_R + 6 * H, "pi_z1", Z_T0)]);
  await deliverAll(staleEnv(env, seenBefore), [updated("evt_re_z_routine", Z_R + 7 * H, PM, "active", Z_R, Z_R2, { metadata: { seats: "1" } })]);
  const id = await getLicenseIdForSubscription(env.ENTITLEMENTS, "stripe", "sub_re");
  const written = JSON.parse(await env.ENTITLEMENTS.get(`lic:${id}`));
  assert.equal(written.reversedAt, undefined, "precondition: the record written last knows no dispute");
  assertKeeps(await licenseAnswer(env), Z_R2, "the older copy written last");
});

// Comped: month one refunded on day 3, then the seller attaches a forever
// 100% coupon; three renewals are invoiced and paid at 0. Round 7 held the
// customer at 402 for good, the held period moving to each new month's end.
// Control: the coupon ends and month four is paid by card.
const ZC_T0 = NOW - 91 * DAY;
const ZC_ENDS = [1, 2, 3, 4].map((n) => ZC_T0 + n * 30 * DAY);
const ZC_COMP = { discount: { coupon: { id: "comp", percent_off: 100, duration: "forever" } } };
const ZC_START = [
  created("evt_re_zc_created", ZC_T0, PM, ZC_T0, ZC_ENDS[0]),
  paid("evt_re_zc_paid1", ZC_T0, "in_zc1", "pi_zc1", ZC_T0, ZC_ENDS[0], "subscription_create", PM),
  updated("evt_re_zc_active", ZC_T0, PM, "active", ZC_T0, ZC_ENDS[0]),
  checkout(ZC_T0 + 1),
  refund("evt_re_zc_back1", ZC_T0 + 3 * DAY, "pi_zc1", ZC_T0),
  updated("evt_re_zc_comp", ZC_T0 + 3 * DAY + 60, PM, "active", ZC_T0, ZC_ENDS[0], ZC_COMP)
];
const zcMonth = (n, paidBy) => [
  updated(`evt_re_zc_renew${n}`, ZC_ENDS[n - 2], PM, "active", ZC_ENDS[n - 2], ZC_ENDS[n - 1], paidBy === "none" ? ZC_COMP : {}),
  paid(`evt_re_zc_paid${n}`, ZC_ENDS[n - 2] + H, `in_zc${n}`, paidBy, ZC_ENDS[n - 2], ZC_ENDS[n - 1], "subscription_cycle", PM, paidBy === "none" ? zCoupon(1990) : {})
];
for (const [store, makeEnv] of ENVS) {
  for (const [label, month4] of [["month four free too", "none"], ["control, month four paid by card", "pi_zc4"]]) {
    test(`VG-133, Stripe, ${store}: refunded, then comped by a forever 100% coupon, ${label}: Pro in month four, in the provider's order`, async () => {
      const o = await run(makeEnv, [...ZC_START, ...zcMonth(2, "none"), ...zcMonth(3, "none"), ...zcMonth(4, month4)]);
      assertKeeps(o, ZC_ENDS[3], label);
    });
  }
}

// Yearly: year one paid by pi_zy1; year two free by a once-only retention
// coupon; year one refunded 25 days into year two. Pro to year two's end.
const ZY_T0 = NOW - 395 * DAY;
const ZY_E1 = ZY_T0 + 365 * DAY;
const ZY_E2 = ZY_E1 + 365 * DAY;
const ZY_YEARLY = [
  created("evt_re_zy_created", ZY_T0, PY, ZY_T0, ZY_E1),
  paid("evt_re_zy_paid1", ZY_T0, "in_zy1", "pi_zy1", ZY_T0, ZY_E1, "subscription_create", PY),
  updated("evt_re_zy_active", ZY_T0, PY, "active", ZY_T0, ZY_E1),
  checkout(ZY_T0 + 1)
];
for (const [store, makeEnv] of ENVS) {
  test(`VG-133, Stripe, ${store}: year two free by a retention coupon, year one refunded 25 days into it: Pro to year two's end in all 6 orders`, async () => {
    const groups = {
      renewal: [updated("evt_re_zy_renew", ZY_E1, PY, "active", ZY_E1, ZY_E2, { discount: { coupon: { id: "retain", percent_off: 100, duration: "once" } } })],
      free: [paid("evt_re_zy_paid2", ZY_E1 + H, "in_zy2", "none", ZY_E1, ZY_E2, "subscription_cycle", PY, zCoupon(19900))],
      refund: [refund("evt_re_zy_back1", ZY_E1 + 25 * DAY, "pi_zy1", ZY_T0)]
    };
    for (const order of orders(groups)) {
      assertKeeps(await run(makeEnv, [...ZY_YEARLY, ...order.events]), ZY_E2, order.label);
    }
  });
}

// Not a renewal: a switch to yearly the seller gives free with a 100% coupon
// (prorations off, so the invoice's one line is the year), then month one
// refunded. The coupon made the zero, so the year is the seller's grant, as
// the same switch settled from a customer balance credit is (parity, and
// the WO113 tests above). A trial's 0 USD invoice for the same kind of
// change has no discount and stays no money (VG-133 above).
const ZS_SWITCH = Z_T0 + 10 * DAY;
const ZS_YEAR_END = ZS_SWITCH + 365 * DAY;
const ZS_REFUNDED = ZS_SWITCH + 2 * H;
for (const [store, makeEnv] of ENVS) {
  for (const [gift, extra] of [["a 100% coupon", zCoupon(19900)], ["a customer balance credit (parity)", zCredit(19900)]]) {
    test(`VG-133, Stripe, ${store}: a switch to yearly given by ${gift}, month one refunded two hours later: Pro to the year's end in all 6 orders`, async () => {
      const groups = {
        switched: [updated("evt_re_zs_up", ZS_SWITCH, PY, "active", ZS_SWITCH, ZS_YEAR_END)],
        free: [paid("evt_re_zs_paid", ZS_SWITCH, "in_zs", "none", ZS_SWITCH, ZS_YEAR_END, "subscription_update", PY, extra)],
        refund: [refund("evt_re_zs_back1", ZS_REFUNDED, "pi_z1", Z_T0)]
      };
      for (const order of orders(groups)) {
        assertKeeps(await run(makeEnv, [...Z_MONTHLY, ...order.events]), ZS_YEAR_END, order.label);
      }
    });
  }
}

// ============================================ round 8: a refund with no payment named counts the charge on its own invoice (VG-135)

// The credit-settled switch above (WO113), made five days into month one
// instead of ten. The switch's invoice is money that names no payment, so it
// lengthens the period by a year and clears month one's claim
// (`notePeriodPayment`); month one's refund then has no payment named for
// the period to compare with, and falls to the arithmetic in
// `reversalEndingPeriod`. Round 7 (and main) counted month one's charge on
// the plan held now, a year: a year from T0 plus the week of slack reaches
// the year the switch began on day 5 (it does not on day 10), so the refund
// of month one ended the year the credit paid for. It is counted now on
// what the payment's own invoice bought (its fact in the log, `firstPaidBy`):
// month one, and never less than a month, so a proration line shorter than
// that is still judged by the interval and its week of slack (refunds.test.mjs
// "with no payment to compare"). With no fact of its own (a log trimmed past
// it, or a provider whose payments name no period) the plan held now decides,
// as before.
//
// Wrong on round 7 (6e12f31) with the round-7 red team's counts: 403 or 402
// in five of the six orders, and 18 of the 24 with the cancellation; main:
// 403 in every order of both; round 6: 403 in three of six and 8 of 24.
const CB5_SWITCH = T0 + 5 * DAY;
const CB5_YEAR_END = CB5_SWITCH + 365 * DAY;
const CB5_REFUNDED = CB5_SWITCH + 2 * H;
const CB5_UNUSED_MONTH = -Math.round((1990 * (R - CB5_SWITCH)) / (R - T0));
const CB5_TOTAL = CBV_YEAR_PRICE + CB5_UNUSED_MONTH;
const CB5_SWITCHED = updated("evt_re_cb5_up", CB5_SWITCH, PY, "active", CB5_SWITCH, CB5_YEAR_END);
const CB5_PAID_FROM_CREDIT = paid("evt_re_cb5_up_paid", CB5_SWITCH, "in_cb5_up", "none", CB5_SWITCH, CB5_YEAR_END, "subscription_update", PY, {
  lines: { data: [
    { period: { start: CB5_SWITCH, end: R }, price: { id: PM.id }, proration: true, amount: CB5_UNUSED_MONTH },
    { period: { start: CB5_SWITCH, end: CB5_YEAR_END }, price: { id: PY.id }, amount: CBV_YEAR_PRICE }
  ] },
  subtotal: CB5_TOTAL, total: CB5_TOTAL, amount_due: 0, amount_paid: 0, amount_remaining: 0,
  starting_balance: CBV_CREDIT, ending_balance: CBV_CREDIT + CB5_TOTAL
});
const CB5_REFUND = refund("evt_re_cb5_back1", CB5_REFUNDED, "pi_1", T0);

for (const [store, makeEnv] of ENVS) {
  test(`VG-135, Stripe, ${store}: a switch to yearly on day 5 settled from the credit balance, then month one refunded, keeps the year in all 6 orders`, async () => {
    assert.ok(CB5_TOTAL > 0 && CBV_CREDIT + CB5_TOTAL <= 0, "precondition: the invoice has a total and the credit covers all of it");
    assert.ok(CB5_YEAR_END <= CBV_ARITHMETIC_REACH, "precondition: a year counted from month one's charge reaches the switch's year");
    for (const order of orders({ switched: [CB5_SWITCHED], paidFromCredit: [CB5_PAID_FROM_CREDIT], refund: [CB5_REFUND] })) {
      assertKeeps(await run(makeEnv, [...MONTHLY, ...order.events]), CB5_YEAR_END, order.label);
    }
  });

  test(`VG-135, Stripe, ${store}: the same switch on day 5, month one refunded before its credit-settled invoice is heard: 402 in either order, then the invoice gives the year`, async () => {
    for (const order of orders({ switched: [CB5_SWITCHED], refund: [CB5_REFUND] })) {
      const env = makeEnv();
      await deliverAll(env, [...MONTHLY, ...order.events]);
      assertAwaitsPayment(await licenseAnswer(env), CB5_REFUNDED, `${order.label}, before the invoice`);
      await deliverAll(env, [CB5_PAID_FROM_CREDIT]);
      assertKeeps(await licenseAnswer(env), CB5_YEAR_END, `${order.label}, then the credit-settled invoice`);
    }
  });

  test(`VG-135, Stripe, ${store}: the same switch on day 5, month one refunded, then cancelled an hour later: the paid year kept in all 24 orders`, async () => {
    const groups = { switched: [CB5_SWITCHED], paidFromCredit: [CB5_PAID_FROM_CREDIT], refund: [CB5_REFUND], deleted: [deleted("evt_re_cb5_deleted", CB5_SWITCH + 3 * H, PY, CB5_SWITCH, CB5_YEAR_END)] };
    for (const order of orders(groups)) {
      const o = await run(makeEnv, [...MONTHLY, ...order.events]);
      assertKeeps(o, CB5_YEAR_END, order.label);
      assert.equal(o.record.status, "canceled", order.label);
    }
  });
}
