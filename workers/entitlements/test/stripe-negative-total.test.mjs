/**
 * VG-133 again, found by round 8's red team (zero-total lens) and fixed in
 * round 9 (stripe.js `boughtNothing`): Stripe invoices whose total is 0 or
 * below were read by the total alone. Pre-existing, and wider since round 6
 * than on `main`.
 *
 * A trial added to a paid yearly plan with Stripe's default prorations
 * invoices the unused time as a credit (a proration line, negative) and the
 * trial's own line at 0 to the trial's end: a negative total. Stripe: "Debit
 * created by starting or ending a trial | false | Starting or ending a trial
 * offer or free trial period creates a non-proration debit"
 * (docs.stripe.com/billing/subscriptions/prorations). Read as money (only a
 * total of exactly 0 was nothing), it kept the trial's 370 days with a token
 * after the annual payment was refunded: 6 of 6 orders and, cancelled, 24 of
 * 24 on rounds 6 to 8 on every store (`main`: 5 of 6 and 10 of 24 with the
 * price table, all without). With prorations off (a total of 0, VG-133's own
 * shape) the refund ends access: the control.
 *
 * A switch to yearly the seller zeroes with a negative invoice item (a
 * separate `invoiceitem` line; the subscription's own line carries the price)
 * was read as a trial's invoice, so after month one's refund it waited at 402
 * for a payment Stripe never takes (rounds 7 and 8, 6 of 6; round 8 stated it
 * as a trade-off the payload forced, wrongly). The same switch paid by card
 * keeps the year: the control.
 *
 * Now the subscription's own line decides: priced above 0, something else
 * made the total 0 or less (a gift); at 0, nothing bought the period.
 *
 * Every case here but the controls fails on round 8 and round 7. On `main`
 * the controls give the wrong answers listed in refund-evidence's header
 * (VG-133's own 0 total refunded answers 403 there with the price table and
 * 200 without it).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ENVS, NOW, DAY, H, PM, PY, ev, created, updated, deleted, paid, checkout, refund, run, orders, short } from "./stripe-history-kit.mjs";
import { mapStripeEvent } from "../src/stripe.js";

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

// ------------------------------------------------ a trial added with prorations on
const Y0 = NOW - 20 * DAY;
const YE = Y0 + 365 * DAY;
const AM = Y0 + 2 * DAY;
const NE = YE + 25 * DAY;
const BACK = Y0 + 10 * DAY;
const CREDIT = Math.round(19900 * (YE - AM) / (YE - Y0));
const YEARLY = [
  created("evt_re_y_created", Y0, PY, Y0, YE),
  paid("evt_re_y_paid", Y0, "in_y", "pi_y", Y0, YE, "subscription_create", PY, { total: 19900, amount_paid: 19900 }),
  updated("evt_re_y_active", Y0, PY, "active", Y0, YE),
  checkout(Y0 + 1)
];
const TRIAL = updated("evt_re_trial", AM, PY, "trialing", AM, NE, { trial_start: AM, trial_end: NE });
/** The trial's invoice with prorations on: the unused time credited, the trial's own line at 0. */
const TRIAL_CREDIT = ev("evt_re_zero", "invoice.paid", AM, {
  id: "in_zero", object: "invoice", status: "paid", billing_reason: "subscription_update", subscription: "sub_re", customer: "cus_re",
  subtotal: -CREDIT, total: -CREDIT, total_excluding_tax: -CREDIT, amount_due: 0, amount_paid: 0, amount_remaining: 0,
  starting_balance: 0, ending_balance: -CREDIT, total_discount_amounts: [], discounts: [],
  lines: { data: [
    { object: "line_item", amount: -CREDIT, period: { start: AM, end: YE }, price: { id: PY.id }, proration: true, type: "subscription" },
    { object: "line_item", amount: 0, period: { start: AM, end: NE }, price: { id: PY.id }, proration: false, type: "subscription" }
  ] }
});
/** VG-133's own shape: prorations off, a total of 0. */
const TRIAL_ZERO = paid("evt_re_zero", AM, "in_zero", "none", AM, NE, "subscription_update", PY, { total: 0, amount_due: 0, amount_paid: 0 });
const Y_REFUND = refund("evt_re_y_back", BACK, "pi_y", Y0);
const Y_DELETED = deleted("evt_re_y_deleted", BACK + 60, PY, AM, NE);
const endedAt = (status) => (o) => o.status === status && !o.token && o.record.periodEnd <= BACK;

// ------------------------------------------------ a switch zeroed by a negative invoice item
const T0 = NOW - 35 * DAY;
const R = T0 + 30 * DAY;
const S = T0 + 10 * DAY;
const SE = S + 365 * DAY;
const MONTHLY = [
  created("evt_re_n_created", T0, PM, T0, R),
  paid("evt_re_n_paid1", T0, "in_n1", "pi_n1", T0, R, "subscription_create", PM, { total: 1990, amount_paid: 1990 }),
  updated("evt_re_n_active", T0, PM, "active", T0, R),
  checkout(T0 + 1)
];
const SWITCHED = updated("evt_re_n_up", S, PY, "active", S, SE);
const NEGATIVE_ITEM = paid("evt_re_n_paid", S, "in_n", "none", S, SE, "subscription_update", PY, {
  subtotal: 0, total: 0, amount_due: 0, amount_paid: 0, amount_remaining: 0, total_discount_amounts: [], discounts: [],
  lines: { data: [
    { object: "line_item", amount: -19900, period: { start: S, end: S }, type: "invoiceitem", proration: false, description: "Goodwill" },
    { object: "line_item", amount: 19900, period: { start: S, end: SE }, price: { id: PY.id }, type: "subscription", proration: false }
  ] }
});
const BY_CARD = paid("evt_re_n_paid", S, "in_n", "pi_n2", S, SE, "subscription_update", PY, { total: 19900, amount_paid: 19900 });
const N_REFUND = refund("evt_re_n_back1", S + 2 * H, "pi_n1", T0);
const keepsYear = (o) => o.status === 200 && typeof o.token === "string" && o.record.periodEnd === SE;

for (const [store, makeEnv] of ENVS) {
  test(`VG-133 control, negative total, Stripe, ${store}: a trial added with prorations off (VG-133's own 0 total), the annual payment refunded: 402 in all 6 orders`, async () => {
    const report = await wrongOrders(makeEnv, YEARLY, { trial: [TRIAL], inv: [TRIAL_ZERO], back: [Y_REFUND] }, endedAt(402));
    assert.ok(report.startsWith("0 of"), report);
  });
  test(`VG-133 control, negative total, Stripe, ${store}: a trial added with prorations on, nothing refunded: the trial's days kept in both orders`, async () => {
    const report = await wrongOrders(makeEnv, YEARLY, { trial: [TRIAL], inv: [TRIAL_CREDIT] }, (o) => o.status === 200 && o.record.periodEnd === NE);
    assert.ok(report.startsWith("0 of"), report);
  });
  test(`VG-133, negative total, Stripe, ${store}: a trial added with prorations on (a negative total), the annual payment refunded: 402 in all 6 orders`, async () => {
    const report = await wrongOrders(makeEnv, YEARLY, { trial: [TRIAL], inv: [TRIAL_CREDIT], back: [Y_REFUND] }, endedAt(402));
    assert.ok(report.startsWith("0 of"), report);
  });
  test(`VG-133, negative total, Stripe, ${store}: the same, then cancelled: 403 in all 24 orders`, async () => {
    const report = await wrongOrders(makeEnv, YEARLY, { trial: [TRIAL], inv: [TRIAL_CREDIT], back: [Y_REFUND], del: [Y_DELETED] }, endedAt(403));
    assert.ok(report.startsWith("0 of"), report);
  });
  test(`VG-133 control, negative total, Stripe, ${store}: a switch to yearly paid by card, month one refunded: the year kept in all 6 orders`, async () => {
    const report = await wrongOrders(makeEnv, MONTHLY, { switched: [SWITCHED], inv: [BY_CARD], back: [N_REFUND] }, keepsYear);
    assert.ok(report.startsWith("0 of"), report);
  });
  test(`VG-133, negative total, Stripe, ${store}: a switch to yearly zeroed by a negative invoice item, month one refunded: the year kept in all 6 orders`, async () => {
    const report = await wrongOrders(makeEnv, MONTHLY, { switched: [SWITCHED], inv: [NEGATIVE_ITEM], back: [N_REFUND] }, keepsYear);
    assert.ok(report.startsWith("0 of"), report);
  });
}

// ------------------------------------------------ the mapping itself
// The total, not the amount paid: an invoice settled from the customer's
// credit balance has a total and pays 0 ("if there is account credit that can
// be applied to the invoice, the amount_due may be 0", Stripe's invoice
// docs), and that is money. An upgrade's prorations settled that way have no
// line of the subscription's own, so only the total says so.
const PRICES = { STRIPE_PRICE_PRO_MONTHLY: "price_m", STRIPE_PRICE_PRO_YEARLY: "price_y" };
const chargedNothing = (event) => mapStripeEvent(event, PRICES).update.chargedNothing === true;
const UPGRADED = S + 20 * DAY;
const CREDIT_PRORATIONS = paid("evt_re_n_upgrade", UPGRADED, "in_up", "none", UPGRADED, SE, "subscription_update", PY, {
  subtotal: 400, total: 400, amount_due: 0, amount_paid: 0, amount_remaining: 0, starting_balance: -400, ending_balance: 0,
  lines: { data: [
    { object: "line_item", amount: -500, period: { start: UPGRADED, end: SE }, price: { id: PY.id }, proration: true, type: "subscription" },
    { object: "line_item", amount: 900, period: { start: UPGRADED, end: SE }, price: { id: PY.id }, proration: true, type: "subscription" }
  ] }
});

test("VG-133, Stripe: an invoice of prorations only, settled from the credit balance, is money", () => {
  assert.equal(chargedNothing(CREDIT_PRORATIONS), false);
});

test("VG-133 control, Stripe: a trial's invoice at 0 (prorations off) bought nothing", () => {
  assert.equal(chargedNothing(TRIAL_ZERO), true);
});

test("VG-133, Stripe: a trial's invoice below 0 (prorations on) bought nothing", () => {
  assert.equal(chargedNothing(TRIAL_CREDIT), true);
});
