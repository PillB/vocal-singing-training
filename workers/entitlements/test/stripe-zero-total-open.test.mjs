/**
 * VG-136: two Stripe shapes where no money comes for a period the seller
 * gave, which the worker read as unpaid (round 8's red team, zero-total
 * lens). The paused collection is open, pre-existing, pinned as `todo`. The
 * proration-line coupon is fixed (2026-12-14, from Codex's review of #82): it
 * was not pre-existing as first filed, since `main` keeps the period there.
 *
 * Paused collection: month one refunded, then the seller pauses payment
 * collection with `behavior: "void"`. Stripe: "You can pause payment
 * collection to temporarily offer a customer your services for free",
 * "Your customer retains access to the service during this time", and with
 * `void` "Invoices are voided. No record of charges is created for these
 * periods" (docs.stripe.com/billing/subscriptions/pause-payment). The worker
 * never reads `pause_collection`, so the refund's evidence rule waits at 402
 * for a payment that never comes (rounds 7 to 9; `main` 403 with the price
 * table, 200 without; round 6 200). The control: the same refund with no
 * pause and month two's invoice failed waits at 402, as it should.
 *
 * A proration-line coupon: a first invoice made 0 by a 100% coupon whose
 * line is a proration (a billing-cycle anchor set at creation). Stripe's
 * `total_discount_amounts` leaves out proration discounts by default, so the
 * invoice read as a trial's (bought nothing) and a deletion processed first
 * answered 403 (rounds 7 to 10 with the price table; `main` and round 6: 200).
 * Now an invoice of side lines only, every line at 0 and a discount named,
 * is the seller's gift (stripe.js `discountedToNothing`; red on round 10 in 2
 * of the cases below, D1 and KV). The controls: the same coupon on a
 * full-period line keeps the period in both orders; a trial's own line at 0
 * on a subscription with a coupon, and proration lines that net to 0 with the
 * coupon named, still buy nothing (no Pro with the deletion processed first).
 *
 * The controls pass on rounds 8 and 9. The full-line coupon control fails on
 * round 7 (403 with the deletion first, fixed by round 8), and the control
 * with no pause on `main` without the price table (200 with a token, its
 * known answer there).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ENVS, NOW, DAY, H, PM, created, updated, deleted, paid, failed, checkout, refund, run, orders, short } from "./stripe-history-kit.mjs";

/** The orders of `groups` after `prefix` whose answer `ok` refuses. */
async function wrongOrders(makeEnv, prefix, groups, ok) {
  const wrong = [];
  let n = 0;
  for (const order of orders(groups)) {
    const o = await run(makeEnv, [...prefix, ...order.events]);
    n += 1;
    if (!ok(o)) {
      wrong.push(`${order.label}: ${short(o)}`);
    }
  }
  return `${wrong.length} of ${n} orders wrong${wrong.length ? `:\n${wrong.join("\n")}` : ""}`;
}

// ------------------------------------------------ paused collection
const T0 = NOW - 35 * DAY;
const R = T0 + 30 * DAY;
const R2 = R + 30 * DAY;
const MONTHLY = [
  created("evt_re_p_created", T0, PM, T0, R),
  paid("evt_re_p_paid1", T0, "in_p1", "pi_p1", T0, R, "subscription_create", PM, { total: 1990, amount_paid: 1990 }),
  updated("evt_re_p_active", T0, PM, "active", T0, R),
  checkout(T0 + 1)
];
const PAUSE = { pause_collection: { behavior: "void", resumes_at: R2 + 30 * DAY } };
const REFUND_TIMES = [["on day 10", T0 + 10 * DAY], ["six hours into month two", R + 6 * H]];

// ------------------------------------------------ a coupon on a first period's proration line
const F0 = NOW - 10 * DAY;
const A = F0 + 20 * DAY;
const start = (inv) => [created("evt_re_f_created", F0, PM, F0, A), updated("evt_re_f_active", F0, PM, "active", F0, A), inv, checkout(F0 + 1)];
const couponInvoice = (line, discounted) => {
  const lines = Array.isArray(line) ? line : [line];
  return paid("evt_re_f_paid1", F0, "in_f1", "none", F0, A, "subscription_create", PM, {
    subtotal: lines.reduce((t, l) => t + l.amount, 0), total: 0, amount_due: 0, amount_paid: 0, amount_remaining: 0,
    discounts: ["di_free"], total_discount_amounts: [{ amount: discounted, discount: "di_free" }], lines: { data: lines }
  });
};
const PRORATION_LINE = { object: "line_item", amount: 0, period: { start: F0, end: A }, price: { id: PM.id }, proration: true, type: "subscription", discount_amounts: [{ amount: 0, discount: "di_free" }] };
// A trial keeps the subscription's own line at 0, coupon or not: decided by that line, never a gift.
const TRIAL_LINE = { object: "line_item", amount: 0, period: { start: F0, end: A }, price: { id: PM.id }, proration: false, type: "subscription", description: "Trial period for Pro", discount_amounts: [{ amount: 0, discount: "di_free" }] };
const FULL_LINE = { object: "line_item", amount: 1990, period: { start: F0, end: A }, price: { id: PM.id }, proration: false, type: "subscription", discount_amounts: [{ amount: 1990, discount: "di_free" }] };
// Two proration lines, a credit and a debit, that net to 0: no discount brought them there.
const NETTED_LINES = [-1990, 1990].map((amount) => ({ object: "line_item", amount, period: { start: F0, end: A }, price: { id: PM.id }, proration: true, type: "subscription", discount_amounts: [] }));
const F_DELETED = deleted("evt_re_f_deleted", F0 + DAY, PM, F0, A);
const keepsTo = (end) => (o) => o.status === 200 && typeof o.token === "string" && o.record.periodEnd === end;

for (const [store, makeEnv] of ENVS) {
  test(`VG-136 control, Stripe, ${store}: month one refunded six hours into month two, month two's invoice failed, no pause: 402 in all 6 orders`, async () => {
    const groups = {
      renewal: [updated("evt_re_p_renew", R, PM, "active", R, R2)],
      failed: [failed("evt_re_p_failed2", R + H, "in_p2", R, R2, "subscription_cycle", PM)],
      back: [refund("evt_re_p_back1", R + 6 * H, "pi_p1", T0)]
    };
    const report = await wrongOrders(makeEnv, MONTHLY, groups, (o) => o.status === 402 && !o.token);
    assert.ok(report.startsWith("0 of"), report);
  });
  for (const [when, at] of REFUND_TIMES) {
    test(`VG-136, Stripe, ${store}: month one refunded ${when}, collection paused (void) for month two: Pro to month two's end in all 6 orders`, { todo: "VG-136: `pause_collection` is not read, so the refund waits at 402 for a payment that never comes" }, async () => {
      const groups = {
        paused: [updated("evt_re_p_pause", T0 + 10 * DAY + 60, PM, "active", T0, R, PAUSE)],
        renewal: [updated("evt_re_p_renew", R, PM, "active", R, R2, PAUSE)],
        back: [refund("evt_re_p_back1", at, "pi_p1", T0)]
      };
      const report = await wrongOrders(makeEnv, MONTHLY, groups, keepsTo(R2));
      assert.ok(report.startsWith("0 of"), report);
    });
  }
  test(`VG-136 control, Stripe, ${store}: a first period given by a 100% coupon on its full-period line, cancelled a day in: the period kept in both orders`, async () => {
    const report = await wrongOrders(makeEnv, [], { start: start(couponInvoice(FULL_LINE, 1990)), del: [F_DELETED] }, keepsTo(A));
    assert.ok(report.startsWith("0 of"), report);
  });
  test(`VG-136, Stripe, ${store}: a first period given by a 100% coupon on a proration line, cancelled a day in: the period kept in both orders`, async () => {
    const report = await wrongOrders(makeEnv, [], { start: start(couponInvoice(PRORATION_LINE, 0)), del: [F_DELETED] }, keepsTo(A));
    assert.ok(report.startsWith("0 of"), report);
  });
  // The order that shows what the first invoice bought: the deletion processed first. A gift gives the period back
  // (the coupon case above); an invoice that bought nothing leaves it ended. Without the price table the deletion
  // processed first keeps the period whatever the invoice says, on this branch and before it, so these run with it.
  if (!store.includes("without")) {
    test(`VG-136 control, Stripe, ${store}: a trial's first invoice on a subscription with a coupon, the deletion a day in processed first: no Pro`, async () => {
      const o = await run(makeEnv, [F_DELETED, ...start(couponInvoice(TRIAL_LINE, 0))]);
      assert.ok(o.status !== 200 && !o.token, short(o));
    });
    test(`VG-136 control, Stripe, ${store}: a first invoice of proration lines that net to 0 (a credit and a debit), with the coupon named, the deletion processed first: no Pro`, async () => {
      const o = await run(makeEnv, [F_DELETED, ...start(couponInvoice(NETTED_LINES, 0))]);
      assert.ok(o.status !== 200 && !o.token, short(o));
    });
  }
}
