// Stripe history kit for the round-8 red team's restore tests (restored-buyer*.test.mjs):
// the real router and store on D1 and KV, modelled on refund-evidence.test.mjs.
import assert from "node:assert/strict";
import { handleRequest } from "../src/index.js";
import { ledgerReader } from "../src/ledger.js";
import { hmacSha256Hex } from "../src/license.js";
import { getEntitlement, getLicenseIdForSubscription } from "../src/store.js";
import { createAccountEnv, createTestEnv } from "./fixtures.mjs";

export const NO_WAIT = { sleep: async () => {}, random: () => 0 };
export const DAY = 86400;
export const H = 3600;
export const NOW = Math.floor(Date.now() / 1000);
export const PRICE_TABLE = { STRIPE_PRICE_PRO_MONTHLY: "price_m", STRIPE_PRICE_PRO_YEARLY: "price_y" };
export const ENVS = [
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
export async function deliver(env, event, handler = handleRequest) {
  const raw = JSON.stringify(event);
  const ts = Math.floor(Date.now() / 1000);
  const sig = await hmacSha256Hex(env.STRIPE_WEBHOOK_SECRET, `${ts}.${raw}`);
  return answer(await handler(post("/v1/webhooks/stripe", raw, { "Stripe-Signature": `t=${ts},v1=${sig}` }), env, { ledger: NO_WAIT }));
}
export async function deliverAll(env, events, handler = handleRequest) {
  const retried = [];
  for (const event of events) {
    const a = await deliver(env, event, handler);
    if (a.status === 500 && a.body.reason === "unknown_license" && event.type.startsWith("charge.")) {
      retried.push(event);
    } else {
      assert.equal(a.status, 200, `${event.type} ${event.id} answered ${a.status} ${JSON.stringify(a.body)}`);
    }
  }
  for (const event of retried) {
    const a = await deliver(env, event, handler);
    assert.equal(a.status, 200, `${event.type} ${event.id}, retried, answered ${a.status} ${JSON.stringify(a.body)}`);
  }
}
export async function licenseAnswer(env, subId = "sub_re") {
  const store = ledgerReader(env);
  const id = await getLicenseIdForSubscription(store, "stripe", subId);
  assert.ok(id, `a license exists for ${subId}`);
  const record = await getEntitlement(store, id);
  const res = await answer(await handleRequest(post("/v1/license", JSON.stringify({ licenseId: id }), {}), env));
  return { status: res.status, reason: res.body.reason, token: res.body.token, record };
}
export async function run(makeEnv, events) {
  const env = makeEnv();
  await deliverAll(env, events);
  return licenseAnswer(env);
}
export function orders(groups) {
  const keys = Object.keys(groups);
  const perms = (list) => (list.length <= 1 ? [list] : list.flatMap((k, i) => perms([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [k, ...rest])));
  return perms(keys).map((order) => ({ label: order.join(" > "), events: order.flatMap((k) => groups[k]) }));
}
export function short(o) {
  const r = o.record;
  const d = (t) => (Number.isFinite(t) ? ((t - NOW) / DAY).toFixed(2) : "-");
  return `${o.status}${o.reason ? "/" + o.reason : ""}${o.token ? "+tok" : ""} st=${r.status} pe=${d(r.periodEnd)} ifPaid=${d(r.periodEndIfPaid)} buyer=${r.periodPaymentId || "-"}@${d(r.periodPaymentEnd)}`;
}
/** Tally answers over orders: {key: count}, and the first label of each. */
export async function sweep(makeEnv, prefix, groups, suffix = []) {
  const tally = {};
  const first = {};
  for (const order of orders(groups)) {
    const o = await run(makeEnv, [...prefix, ...order.events, ...suffix]);
    const key = short(o);
    tally[key] = (tally[key] || 0) + 1;
    first[key] = first[key] || order.label;
    o.label = order.label;
  }
  return { tally, first };
}

export const PM = { id: "price_m", recurring: { interval: "month", interval_count: 1 } };
export const PY = { id: "price_y", recurring: { interval: "year", interval_count: 1 } };
export const subscription = (price, status, start, end, extra) => ({
  id: "sub_re", object: "subscription", customer: "cus_re", status, collection_method: "charge_automatically",
  current_period_start: start, current_period_end: end,
  items: { data: [{ id: "si_re", price, current_period_start: start, current_period_end: end }] }, ...(extra || {})
});
export const ev = (id, type, created, object) => ({ id, type, created, data: { object } });
export const created = (id, at, price, start, end) => ev(id, "customer.subscription.created", at, subscription(price, "incomplete", start, end));
export const updated = (id, at, price, status, start, end, extra) => ev(id, "customer.subscription.updated", at, subscription(price, status, start, end, extra));
export const deleted = (id, at, price, start, end) => ev(id, "customer.subscription.deleted", at, subscription(price, "canceled", start, end, {
  canceled_at: at, ended_at: at, cancellation_details: { reason: "cancellation_requested" }
}));
export const invoice = (invId, pi, start, end, reason, price, extra) => ({
  id: invId, object: "invoice", status: pi ? "paid" : "open", billing_reason: reason, subscription: "sub_re", customer: "cus_re",
  ...(pi && pi !== "none" ? { payment_intent: pi } : {}),
  lines: { data: [{ period: { start, end }, price: { id: price.id } }] }, ...(extra || {})
});
export const paid = (id, at, invId, pi, start, end, reason, price, extra) => ev(id, "invoice.paid", at, invoice(invId, pi, start, end, reason, price, extra));
export const failed = (id, at, invId, start, end, reason, price) => ev(id, "invoice.payment_failed", at, invoice(invId, null, start, end, reason, price));
export const checkout = (at) => ev("evt_re_cs", "checkout.session.completed", at, {
  id: "cs_re", object: "checkout.session", mode: "subscription", status: "complete", customer: "cus_re", subscription: "sub_re", payment_status: "paid"
});
export const refund = (id, at, pi, chargedAt) => ev(id, "charge.refunded", at, {
  id: `ch_${pi}`, object: "charge", payment_intent: pi, customer: "cus_re", created: chargedAt, refunded: true, amount: 1990, amount_refunded: 1990
});
export const dispute = (id, at, pi) => ev(id, "charge.dispute.created", at, {
  id: `dp_${pi}`, object: "dispute", payment_intent: pi, charge: `ch_${pi}`, status: "needs_response", amount: 1990
});
