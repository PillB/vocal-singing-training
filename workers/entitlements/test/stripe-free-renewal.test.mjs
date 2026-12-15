/**
 * VG-133, round 9's red team (own-line lens, OL-1): a renewal on a free price.
 *
 * The seller comps a monthly subscriber by moving them to a price of 0
 * ("price_free") on day 3, after month one was paid. The renewal at R bills
 * the free price: an invoice with `billing_reason` `subscription_cycle`, its
 * own line at 0, no discount, total 0 (or below 0 when the switch prorated
 * and credited the unused Pro time). Stripe settles it as paid: "An invoice
 * can transition to `paid` without an associated PaymentIntent succeeding if:
 * It relates to a trial or free subscription"
 * (docs.stripe.com/invoicing/overview). No charge for month two will ever
 * come, so after month one's refund or dispute month two is the seller's
 * gift, kept like a 100% coupon month: 200 with a token to R2, also once
 * cancelled.
 *
 * Round 9 read the renewal's own line at 0 as a trial's invoice that bought
 * nothing: 402 waiting for a charge that never comes, 403 once cancelled
 * (every order, on D1 and KV without the price table, and in 6 of 6 for the
 * prorated switch; round 8 and `main` 200, round 7 402 except the prorated
 * switch). A renewal is never a trial's invoice now (stripe.js
 * `boughtNothing`). With the price table set, a price not in it is unlisted
 * and suspends on every tree (VG-127), so these run without it. The controls:
 * the same comp with nothing refunded, and month two given by a 100% coupon.
 * On `main` the coupon control fails once cancelled (403 in 5 of 6 orders on
 * each store): `main` lets month one's refund end a month the seller gave,
 * the defect VG-133 fixed.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createAccountEnv, createTestEnv } from "./fixtures.mjs";
import { ENVS, NOW, DAY, H, PM, created, updated, deleted, paid, checkout, refund, dispute, run, orders, short } from "./stripe-history-kit.mjs";

const NO_TABLE = [["D1 without a price table", () => createAccountEnv()], ["KV without a price table", () => createTestEnv()]];
const T0 = NOW - 35 * DAY;
const R = T0 + 30 * DAY;
const R2 = R + 30 * DAY;
const SW_AT = T0 + 3 * DAY;
const PFREE = { id: "price_free", unit_amount: 0, recurring: { interval: "month", interval_count: 1 } };
const MONTHLY = [
  created("evt_fr_created", T0, PM, T0, R),
  paid("evt_fr_paid1", T0, "in_1", "pi_1", T0, R, "subscription_create", PM, { total: 1990, amount_paid: 1990, amount_due: 1990 }),
  updated("evt_fr_active", T0, PM, "active", T0, R),
  checkout(T0 + 1)
];
const SWITCH = updated("evt_fr_switch", SW_AT, PFREE, "active", T0, R);
const ownLine = (price, amount) => ({ object: "line_item", amount, period: { start: R, end: R2 }, price: { id: price.id }, proration: false, type: "subscription", quantity: 1, discount_amounts: [] });
const freeRenewal = [
  updated("evt_fr_renew", R, PFREE, "active", R, R2),
  paid("evt_fr_paid2", R + H, "in_2", "none", R, R2, "subscription_cycle", PFREE, {
    subtotal: 0, total: 0, amount_due: 0, amount_paid: 0, amount_remaining: 0, total_discount_amounts: [], discounts: [],
    lines: { data: [ownLine(PFREE, 0)] }
  })
];
// The switch with Stripe's default prorations: the unused Pro time credited and the free price's debit (0)
// wait as pending items and come on the renewal invoice with the free price's own line, a total below 0.
const CREDIT = Math.round(1990 * (R - SW_AT) / (R - T0));
const proratedFreeRenewal = [
  updated("evt_fr_renew", R, PFREE, "active", R, R2),
  paid("evt_fr_paid2", R + H, "in_2", "none", R, R2, "subscription_cycle", PFREE, {
    subtotal: -CREDIT, total: -CREDIT, amount_due: 0, amount_paid: 0, amount_remaining: 0, ending_balance: -CREDIT, total_discount_amounts: [], discounts: [],
    lines: { data: [
      { object: "line_item", amount: -CREDIT, period: { start: SW_AT, end: R }, price: { id: PM.id }, proration: true, type: "invoiceitem", quantity: 1 },
      { object: "line_item", amount: 0, period: { start: SW_AT, end: R }, price: { id: PFREE.id }, proration: true, type: "invoiceitem", quantity: 1 },
      ownLine(PFREE, 0)
    ] }
  })
];
const couponRenewal = [
  updated("evt_fr_renew", R, PM, "active", R, R2),
  paid("evt_fr_paid2", R + H, "in_2", "none", R, R2, "subscription_cycle", PM, {
    subtotal: 1990, total: 0, amount_due: 0, amount_paid: 0, amount_remaining: 0, discounts: ["di_free"],
    total_discount_amounts: [{ amount: 1990, discount: "di_free" }],
    lines: { data: [{ ...ownLine(PM, 1990), discount_amounts: [{ amount: 1990, discount: "di_free" }] }] }
  })
];
const BACK_D10 = refund("evt_fr_back", T0 + 10 * DAY, "pi_1", T0);
const BACK_R6 = refund("evt_fr_back", R + 6 * H, "pi_1", T0);
const DISPUTE_D10 = dispute("evt_fr_dp", T0 + 10 * DAY, "pi_1");
const keepsMonthTwo = (o) => o.status === 200 && typeof o.token === "string" && o.record.periodEnd >= R2;

/** The orders of `groups` after MONTHLY whose answer does not keep month two, as a report. */
async function wrongOrders(makeEnv, groups) {
  const wrong = [];
  let n = 0;
  for (const order of orders(groups)) {
    const o = await run(makeEnv, [...MONTHLY, ...order.events]);
    n += 1;
    if (!keepsMonthTwo(o)) {
      wrong.push(`${order.label}: ${short(o)}`);
    }
  }
  return `${wrong.length} of ${n} orders wrong${wrong.length ? `:\n${wrong.join("\n")}` : ""}`;
}

for (const [store, makeEnv] of NO_TABLE) {
  test(`VG-133 control, Stripe, ${store}: a subscriber moved to a free price, nothing refunded: month two kept in every order`, async () => {
    const report = await wrongOrders(makeEnv, { sw: [SWITCH], renew: freeRenewal });
    assert.ok(report.startsWith("0 of"), report);
  });
  for (const [what, back] of [["month one refunded on day 10", BACK_D10], ["month one refunded six hours into month two", BACK_R6], ["month one disputed on day 10", DISPUTE_D10]]) {
    test(`VG-133, Stripe, ${store}: a subscriber moved to a free price, ${what}: the free renewal keeps month two in every order`, async () => {
      const report = await wrongOrders(makeEnv, { sw: [SWITCH], back: [back], renew: freeRenewal });
      assert.ok(report.startsWith("0 of"), report);
    });
  }
  test(`VG-133, Stripe, ${store}: the same switch prorated (the renewal's total below 0), month one refunded on day 10: month two kept in every order`, async () => {
    const report = await wrongOrders(makeEnv, { sw: [SWITCH], back: [BACK_D10], renew: proratedFreeRenewal });
    assert.ok(report.startsWith("0 of"), report);
  });
  test(`VG-133, Stripe, ${store}: a subscriber moved to a free price, month one refunded on day 10, then cancelled: month two kept in every order`, async () => {
    const report = await wrongOrders(makeEnv, { sw: [SWITCH], back: [BACK_D10], renew: freeRenewal, del: [deleted("evt_fr_del", R + 7 * H, PFREE, R, R2)] });
    assert.ok(report.startsWith("0 of"), report);
  });
}
for (const [store, makeEnv] of ENVS) {
  test(`VG-133 control, Stripe, ${store}: month two given by a 100% coupon, month one refunded on day 10, then cancelled: month two kept in every order`, async () => {
    const report = await wrongOrders(makeEnv, { back: [BACK_D10], renew: couponRenewal, del: [deleted("evt_fr_del", R + 7 * H, PM, R, R2)] });
    assert.ok(report.startsWith("0 of"), report);
  });
}
