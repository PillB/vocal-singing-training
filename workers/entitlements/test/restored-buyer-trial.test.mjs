/**
 * VG-132, found by round 8's red team (rejudge-reach lens) and fixed in
 * round 9 (store.js `notePaymentAfterCut`).
 *
 * A monthly card subscription: month one pi_1 (T0..R), month two pi_2
 * (R..R2, paid an hour into it). Six hours into month two the seller moves
 * the billing date with a trial to NE, 20 days past R2 (Stripe: "Add a free
 * trial to automatically set the anchor date to the end of the trial", with
 * its 0 USD invoice). Eight hours in, the seller refunds month two, and a
 * minute later month one. The subscription stays open (trialing): Stripe
 * charges at NE. Every event is within eight hours of the first, so every
 * delivery order is inside Stripe's three days of retries.
 *
 * No money is left for anything, and the period past what the payments
 * bought (the trial's days to NE) waits for Stripe's charge at NE. Round 8's
 * own rule and own control say 402 (the control "month two's payment never
 * heard: 402 from the refund in all 6 orders"); the provider's order gives
 * 402 on round 7 and round 8.
 *
 * Round 8: 403 inactive (the browser forgets its licence) in 50 of 120 orders
 * per store; round 7: 30 of 120; main: 403 in 10 and 200 with a token in 110
 * (D1 without the price table) or 403 in 25 and 200 in 95 (with it).
 * Root cause: `restoreCutForLaterPayment` gives back the whole cut period
 * (NE) when pi_2 is processed after pi_1's refund, and `notePeriodPayment`
 * then names pi_2 the buyer of NE with `periodPaymentEnd` = NE, not R2. Its
 * own refund then sees no period running past what it bought, ends the
 * period with no `periodEndIfPaid`, and the answer is 403, not 402.
 *
 * The controls hold on rounds 8 and 9. On round 7, month one alone refunded
 * keeps Pro only to month two's end in some orders, 20 days short of the
 * trial's end, on every store. On `main` the provider's order answers 403 on
 * every store, as `main` has no wait for a later payment, and month one alone
 * refunded answers 403 with the price table set (D1 and KV; it holds without).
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
const PRICE_TABLE = { STRIPE_PRICE_PRO_MONTHLY: "price_m", STRIPE_PRICE_PRO_YEARLY: "price_y" };
const ENVS = [
  ["D1", () => createAccountEnv(PRICE_TABLE)],
  ["KV", () => createTestEnv(PRICE_TABLE)],
  ["D1 without a price table", () => createAccountEnv()]
];

function post(pathname, raw, headers) {
  return new Request(`https://entitlements.test${pathname}`, { method: "POST", body: raw, headers: { "content-type": "application/json", ...headers } });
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
/** In order; a refund of a payment not heard of yet is refused (500) and Stripe retries it after the rest. */
async function deliverAll(env, events) {
  const retried = [];
  for (const event of events) {
    const a = await deliver(env, event);
    if (a.status === 500 && a.body.reason === "unknown_license" && event.type.startsWith("charge.")) {
      retried.push(event);
    } else {
      assert.equal(a.status, 200, `${event.type} ${event.id} answered ${a.status}`);
    }
  }
  for (const event of retried) {
    assert.equal((await deliver(env, event)).status, 200, `${event.type} ${event.id}, retried`);
  }
}
async function licenseAnswer(env) {
  const store = ledgerReader(env);
  const id = await getLicenseIdForSubscription(store, "stripe", "sub_re");
  const record = await getEntitlement(store, id);
  const res = await answer(await handleRequest(post("/v1/license", JSON.stringify({ licenseId: id }), {}), env));
  return { status: res.status, reason: res.body.reason, token: res.body.token, record };
}
function orders(groups) {
  const keys = Object.keys(groups);
  const perms = (list) => (list.length <= 1 ? [list] : list.flatMap((k, i) => perms([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [k, ...rest])));
  return perms(keys).map((order) => ({ label: order.join(" > "), events: order.flatMap((k) => groups[k]) }));
}

const PM = { id: "price_m", recurring: { interval: "month", interval_count: 1 } };
const subscription = (price, status, start, end, extra) => ({
  id: "sub_re", object: "subscription", customer: "cus_re", status, collection_method: "charge_automatically",
  current_period_start: start, current_period_end: end,
  items: { data: [{ id: "si_re", price, current_period_start: start, current_period_end: end }] }, ...(extra || {})
});
const ev = (id, type, created, object) => ({ id, type, created, data: { object } });
const updated = (id, at, price, status, start, end, extra) => ev(id, "customer.subscription.updated", at, subscription(price, status, start, end, extra));
const invoice = (invId, pi, start, end, reason, price, extra) => ({
  id: invId, object: "invoice", status: "paid", billing_reason: reason, subscription: "sub_re", customer: "cus_re",
  ...(pi !== "none" ? { payment_intent: pi } : {}),
  lines: { data: [{ period: { start, end }, price: { id: price.id } }] }, ...(extra || {})
});
const paid = (id, at, invId, pi, start, end, reason, price, extra) => ev(id, "invoice.paid", at, invoice(invId, pi, start, end, reason, price, extra));
const refund = (id, at, pi, chargedAt) => ev(id, "charge.refunded", at, {
  id: `ch_${pi}`, object: "charge", payment_intent: pi, customer: "cus_re", created: chargedAt, refunded: true, amount: 1990, amount_refunded: 1990
});

const T0 = NOW - 32 * DAY;
const R = T0 + 30 * DAY;
const R2 = R + 30 * DAY;
const ANCHOR = R + 6 * H;
const NE = R2 + 20 * DAY;
const BACK2 = R + 8 * H;
const BACK1 = BACK2 + 60;
const MONTHLY = [
  ev("evt_p1_created", "customer.subscription.created", T0, subscription(PM, "incomplete", T0, R)),
  paid("evt_p1_paid1", T0, "in_1", "pi_1", T0, R, "subscription_create", PM),
  updated("evt_p1_active", T0, PM, "active", T0, R),
  ev("evt_p1_cs", "checkout.session.completed", T0 + 1, { id: "cs_re", object: "checkout.session", mode: "subscription", status: "complete", customer: "cus_re", subscription: "sub_re", payment_status: "paid" }),
  updated("evt_p1_renew", R, PM, "active", R, R2)
];
const GROUPS = {
  paid2: [paid("evt_p1_paid2", R + H, "in_2", "pi_2", R, R2, "subscription_cycle", PM)],
  trial: [updated("evt_p1_trial", ANCHOR, PM, "trialing", ANCHOR, NE, { trial_start: ANCHOR, trial_end: NE })],
  zero: [paid("evt_p1_zero", ANCHOR, "in_zero", "none", ANCHOR, NE, "subscription_update", PM, { total: 0, amount_due: 0, amount_paid: 0 })],
  back2: [refund("evt_p1_back2", BACK2, "pi_2", R + H)],
  back1: [refund("evt_p1_back1", BACK1, "pi_1", T0)]
};
const PROVIDER_ORDER = "paid2 > trial > zero > back2 > back1";
const describe = (o) => `${o.status} ${o.reason || ""}${o.token ? " token" : ""} periodEnd ${((o.record.periodEnd - NOW) / DAY).toFixed(2)}d ifPaid ${o.record.periodEndIfPaid ? ((o.record.periodEndIfPaid - NOW) / DAY).toFixed(2) + "d" : "-"} buyer ${o.record.periodPaymentId} end ${o.record.periodPaymentEnd ? ((o.record.periodPaymentEnd - NOW) / DAY).toFixed(2) + "d" : "-"}`;

for (const [store, makeEnv] of ENVS) {
  test(`VG-132 control, restored period's buyer, trial, ${store}: the provider's order answers 402, waiting for Stripe's charge at the trial's end`, async () => {
    const order = orders(GROUPS).find((o) => o.label === PROVIDER_ORDER);
    const env = makeEnv();
    await deliverAll(env, [...MONTHLY, ...order.events]);
    const o = await licenseAnswer(env);
    assert.equal(o.status, 402, describe(o));
    assert.equal(o.reason, "suspended", describe(o));
  });

  test(`VG-132 control, restored period's buyer, trial, ${store}: month one alone refunded keeps Pro to the trial's end in all 24 orders (round 8's own rule)`, async () => {
    const { back2, ...rest } = GROUPS;
    for (const order of orders(rest)) {
      const env = makeEnv();
      await deliverAll(env, [...MONTHLY, ...order.events]);
      const o = await licenseAnswer(env);
      assert.equal(o.status, 200, `${order.label}: ${describe(o)}`);
      assert.equal(o.record.periodEnd, NE, `${order.label}: ${describe(o)}`);
    }
  });

  test(`VG-132, restored period's buyer, trial, ${store}: month two and month one both refunded inside the trial: 402 (not 403) in all 120 orders`, async () => {
    const wrong = [];
    for (const order of orders(GROUPS)) {
      const env = makeEnv();
      await deliverAll(env, [...MONTHLY, ...order.events]);
      const o = await licenseAnswer(env);
      if (!(o.status === 402 && o.reason === "suspended" && o.token === undefined && o.record.periodEnd <= BACK1)) {
        wrong.push(`${order.label}: ${describe(o)}`);
      }
    }
    assert.equal(wrong.length, 0, `${wrong.length} of 120 orders wrong, e.g.\n${wrong.slice(0, 4).join("\n")}`);
  });

  test(`VG-132, restored period's buyer, trial, ${store}: trial > back1 > paid2 > zero > back2 (round 7: 402) answers 402`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...MONTHLY, ...GROUPS.trial, ...GROUPS.back1, ...GROUPS.paid2, ...GROUPS.zero, ...GROUPS.back2]);
    const o = await licenseAnswer(env);
    assert.equal(o.status, 402, describe(o));
  });
}
