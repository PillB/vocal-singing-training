// Creem history kit for the round-8 red team's reversal tests (creem-*-reversal and creem-restored-buyer).
// The real router and store on D1 and KV, with payloads shaped as docs.creem.io/code/webhooks shows.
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
export const ENVS = [
  ["D1", () => createAccountEnv()],
  ["KV", () => createTestEnv()]
];
export { createAccountEnv, createTestEnv, getEntitlement, ledgerReader };

const SUB = "csub_rt9";
const PRODUCT = { id: "prod_rt9_monthly", object: "product", name: "Pro Monthly", billing_type: "recurring", billing_period: "every-month" };
const CUSTOMER = { id: "cust_rt9", object: "customer", email: "singer@example.com" };
export const iso = (s) => new Date(s * 1000).toISOString();
export const cev = (id, eventType, at, object) => ({ id, eventType, created_at: at * 1000, object });

function post(pathname, raw, headers) {
  return new Request(`https://entitlements.test${pathname}`, { method: "POST", body: raw, headers: { "content-type": "application/json", ...headers } });
}
async function answer(res) {
  return { status: res.status, body: await res.json() };
}

/** subscription.paid as Creem documents it. */
export const paidObj = (tran, chargedAt, start, end, B, extra) => ({
  id: SUB, object: "subscription", product: PRODUCT, customer: CUSTOMER, mode: "prod",
  items: [{ id: "sitem_rt9", product_id: PRODUCT.id, units: 1 }], collection_method: "charge_automatically", status: "active",
  last_transaction_id: tran,
  last_transaction: { id: tran, object: "transaction", amount: 1000, amount_paid: 1000, currency: "USD", status: "paid", type: "invoice", subscription: SUB, period_start: start * 1000, period_end: end * 1000, created_at: chargedAt * 1000 },
  last_transaction_date: iso(chargedAt), next_transaction_date: iso(end),
  current_period_start_date: iso(start), current_period_end_date: iso(end), canceled_at: null,
  created_at: iso(B), updated_at: iso(chargedAt), ...(extra || {})
});
/** A subscription.* snapshot with no money (no last_transaction fields, as the docs say). */
export const snapObj = (status, at, start, end, B, extra) => ({
  id: SUB, object: "subscription", product: PRODUCT, customer: CUSTOMER, mode: "prod",
  items: [{ id: "sitem_rt9", product_id: PRODUCT.id, units: 1 }], collection_method: "charge_automatically", status,
  current_period_start_date: iso(start), current_period_end_date: iso(end), canceled_at: null,
  created_at: iso(B), updated_at: iso(at), ...(extra || {})
});
/** Money going back on a transaction. opts: {subStatus, noTran, partial, cumulative, tranStatus, chargedAt, start, end} */
export const backObj = (kind, id, at, tran, opts = {}) => {
  const o = opts;
  const tranObj = { id: tran, object: "transaction", amount: 1000, amount_paid: 1000, currency: "USD", status: o.tranStatus || (kind === "refund" ? (o.partial ? "partialRefund" : "refunded") : "chargeback"), subscription: SUB,
    ...(o.cumulative !== undefined ? { refunded_amount: o.cumulative } : {}),
    ...(o.chargedAt ? { created_at: o.chargedAt * 1000, period_start: o.start * 1000, period_end: o.end * 1000 } : {}) };
  const body = {
    id, object: kind, mode: "prod",
    ...(kind === "refund"
      ? { status: "succeeded", refund_amount: o.partial ? 400 : 1000, refund_currency: "USD", reason: "requested_by_customer" }
      : { amount: 1000, currency: "USD" }),
    subscription: { id: SUB, object: "subscription", status: o.subStatus || "active", ...(o.subStatus === "canceled" ? { canceled_at: iso(at) } : {}) },
    checkout: { id: "ch_rt9" }, customer: { id: CUSTOMER.id }, created_at: at * 1000
  };
  if (!o.noTran) {
    body.transaction = tranObj;
    body.order = { id: "ord_rt9", transaction: tran };
  } else {
    body.order = { id: "ord_rt9" };
  }
  return body;
};
export const checkoutObj = (B, E1, tran) => ({
  id: "ch_rt9", object: "checkout", status: "completed", mode: "prod", product: PRODUCT, units: 1, customer: CUSTOMER, custom_fields: [], metadata: {},
  order: { object: "order", id: "ord_rt9", amount: 1000, currency: "USD", amount_paid: 1000, status: "paid", type: "recurring", ...(tran ? { transaction: tran } : {}), mode: "prod", created_at: iso(B - 5), updated_at: iso(B - 5) },
  subscription: { id: SUB, object: "subscription", product: PRODUCT.id, status: "active", canceled_at: null, mode: "prod", current_period_start_date: iso(B), current_period_end_date: iso(E1) }
});

/** Deliver Creem events in order through the given router, each accepted. */
export async function deliverAll(env, events, handler = handleRequest) {
  for (const event of events) {
    const raw = JSON.stringify(event);
    const sig = await hmacSha256Hex(env.CREEM_WEBHOOK_SECRET, raw);
    const a = await answer(await handler(post("/v1/webhooks/creem", raw, { "creem-signature": sig }), env, { ledger: NO_WAIT }));
    assert.equal(a.status, 200, `${event.eventType} ${event.id} answered ${a.status} ${JSON.stringify(a.body)}`);
  }
}

/** What POST /v1/license answers, and the record. */
export async function licenseAnswer(env, handler = handleRequest) {
  const store = ledgerReader(env);
  const id = await getLicenseIdForSubscription(store, "creem", SUB);
  assert.ok(id, `a license exists for ${SUB}`);
  const res = await answer(await handler(post("/v1/license", JSON.stringify({ licenseId: id }), {}), env));
  const record = await getEntitlement(store, id);
  return { status: res.status, reason: res.body.reason, token: Boolean(res.body.token), record };
}

export function orders(groups) {
  const keys = Object.keys(groups);
  const perms = (list) => (list.length <= 1 ? [list] : list.flatMap((k, i) => perms([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [k, ...rest])));
  return perms(keys).map((order) => ({ label: order.join(">"), events: order.flatMap((k) => groups[k]) }));
}

export function rel(t) {
  return Number.isFinite(t) ? `${((t - NOW) / H).toFixed(1)}h` : String(t);
}

export function summarize(o) {
  return `${o.status}${o.reason ? " " + o.reason : ""}${o.token ? " tok" : ""} end=${rel(o.record.periodEnd)}`;
}
