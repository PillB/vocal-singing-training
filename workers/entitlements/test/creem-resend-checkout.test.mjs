/**
 * VG-116: a Creem `checkout.completed` resent by hand from the dashboard
 * counts a fresh month from the moment the operator pressed resend.
 *
 * What Creem documents (read 2026-11-30):
 *
 *   - docs.creem.io/code/webhooks: "You can also resend webhook events
 *     manually from your Merchant dashboard [...] Automatic retries keep the
 *     event `id`, but a manual resend is sent with a new `id` and
 *     `created_at`." Nothing else is said to change, so the `object` is the
 *     snapshot sent the first time.
 *   - The same page's `checkout.completed` example: envelope `created_at`
 *     1728734327412 (2024-10-12T11:58:47.412Z); `order.created_at` and
 *     `order.updated_at` "2024-10-12T11:58:33.097Z"; `order.transaction` a bare
 *     id ("tran_5yMaWzAl3jxuGJMCOrYWwk"); the nested subscription's
 *     `current_period_start_date` "2024-10-12T11:58:38.000Z" and
 *     `current_period_end_date` "2024-11-12T11:58:38.000Z". The checkout
 *     itself carries no `created_at` and no `last_transaction_date`. The
 *     `subscription.paid` example names the same charge as
 *     `last_transaction_date` "2024-10-12T11:58:38.000Z".
 *   - API reference (docs.creem.io/api-reference/endpoint/get-checkout),
 *     OrderEntity: `created_at` "Creation date of the order" and `updated_at`
 *     "Last updated date of the order", both date-time and both `required`;
 *     `transaction` "The transaction ID of the order" (string, nullable);
 *     OrderStatus is `pending` or `paid`. CheckoutEntity lists no
 *     `created_at`.
 *
 * So the order's own time is when the money for a checkout was taken (5 s
 * before the period start in Creem's example; the envelope is 9 s after it),
 * and the envelope is when the event was SENT, which a resend moves.
 *
 * The defect, before the fix (src/creem.js `stampCreemUpdate`): a checkout has no
 * `last_transaction_date`, so `periodEndFromCharge` falls back to the
 * envelope's `created_at`. Resent on day 20, store.js counts one plan
 * interval from day 20 (`applyPeriodEnd` -> `extendForCharge`), records the
 * charge at day 20 (`noteCharge`, and the `charged:` key in
 * `putOneWayFacts`), and, because the period moved out, names the checkout's
 * transaction as the payment that bought it (`notePeriodPayment`), which
 * then decides which refund or chargeback ends access.
 *
 * Why it is likely to happen: the buyer's claim by checkout id answers 202
 * until `checkout.completed` lands, and since #54 the webhook also binds the
 * licence to the account, so a lost checkout is exactly what an operator
 * resends (docs/43 2.1).
 *
 * Oracle: POST /v1/license and POST /v1/claim through the real router, on the
 * D1 ledger and on KV, plus the stored record and the `charged:` key. Every
 * expected value is written by hand from the payloads: the period the
 * subscription event named, and the charge time it stated.
 *
 * Red before the fix:
 *   A. checkout lost, subscription.paid applied (period to day 31), checkout
 *      resent on day 20: periodEnd day 51, chargedAt day 20, and on day 40
 *      the claim and the licence answer 200 for a month nobody paid. Also
 *      with subscription.paid lost too, the checkout resent alone: nothing
 *      else names tran_1 then, so a fix that dedupes by payment identity
 *      (the transaction already seen) cannot catch it; only the time the
 *      payload states can.
 *   B. Creem's documented shape (the nested subscription names its first
 *      period), resent on day 40 after the day-31 renewal: periodEnd day 71
 *      before the fix. It is also the trap for a careless fix: dating the charge by
 *      the order alone, with the checkout's named period still applied as a
 *      current answer, puts the period back to day 31 and locks out a
 *      subscriber who paid to day 62.
 *   C. After that resend the checkout's transaction is taken for the payment
 *      that bought month two: a chargeback of the renewal leaves Pro on
 *      (200), and a chargeback of month one ends the month two that was paid
 *      for (403).
 * Controls (green before the fix, and after it):
 *   - the same checkout with its ORIGINAL created_at leaves day 31;
 *   - a checkout whose subscription events never arrive still sells one month
 *     from its charge, not a lifetime (QA-W-05), with the documented order
 *     time and with no order time at all (the envelope stays the last resort);
 *   - an order time later than the envelope that carried it cannot lengthen
 *     the period (a fix that trusts the order time unbounded fails this);
 *   - the renewal and both chargebacks behave as the repo's rules say when
 *     nothing is resent.
 *
 * The fix (creem.js `creemStateTime`) dates a checkout by its order's
 * `created_at`, never later than the envelope, and the envelope stays the last
 * resort for a payload with no order time; the nested subscription's period is
 * a floor (`periodEndIsFloor`). The order's `updated_at` is not read: Creem's
 * example gives both the same value, but the order is "last updated" by later
 * edits too (OrderEntity `recovered`: "attributed asynchronously right after
 * checkout completion"), and an edit is not when the money was taken. This
 * file's payloads give both the same value; test/split-creem.test.mjs sets
 * them apart.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

import { handleRequest } from "../src/index.js";
import { ledgerReader } from "../src/ledger.js";
import { getEntitlement, getLicenseIdForSubscription } from "../src/store.js";
import { createAccountEnv, createTestEnv } from "./fixtures.mjs";

const NO_WAIT = { sleep: async () => {}, random: () => 0 };
const DAY = 86400;
const NOW = Math.floor(Date.now() / 1000);
const iso = (s) => new Date(s * 1000).toISOString();
const ENVS = [["D1", () => createAccountEnv()], ["KV", () => createTestEnv()]];
const SUB = "sub_vg116";
const CHECKOUT_ID = "ch_vg116";

/** One plan interval of a monthly plan in this store: 31 days (license.js PLAN_INTERVAL_SECONDS). */
const MONTH = 31 * DAY;

// ------------------------------------------------------------------ delivery

function post(pathname, raw) {
  return new Request(`https://entitlements.test${pathname}`, {
    method: "POST",
    body: raw,
    headers: { "content-type": "application/json" }
  });
}

async function deliver(env, event) {
  const raw = JSON.stringify(event);
  const sig = createHmac("sha256", env.CREEM_WEBHOOK_SECRET).update(raw).digest("hex");
  const res = await handleRequest(new Request("https://entitlements.test/v1/webhooks/creem", {
    method: "POST",
    body: raw,
    headers: { "content-type": "application/json", "creem-signature": sig }
  }), env, { ledger: NO_WAIT });
  const body = await res.json();
  assert.equal(res.status, 200, `${event.eventType} ${event.id} answered ${res.status} ${JSON.stringify(body)}`);
  // Precondition: the event was processed, not dismissed. A resend that were
  // deduped (or not handled) would make every assertion below vacuous.
  assert.notEqual(body.reason, "duplicate", `${event.id} was dismissed as a duplicate`);
  assert.equal(body.reason === undefined || !/unhandled|no_license_identity|malformed|missing/.test(body.reason), true, `${event.id}: ${JSON.stringify(body)}`);
  return body;
}

async function deliverAll(env, events) {
  for (const event of events) {
    await deliver(env, event);
  }
}

/** The stored record, the `charged:` key, and what /v1/license and /v1/claim answer now. */
async function outcome(env) {
  const store = ledgerReader(env);
  const id = await getLicenseIdForSubscription(store, "creem", SUB);
  assert.ok(id, `a license exists for ${SUB}`);
  const record = await getEntitlement(store, id);
  const chargedKey = await store.get(`charged:${id}`);
  const license = await handleRequest(post("/v1/license", JSON.stringify({ licenseId: id })), env);
  const licenseBody = await license.json();
  const claim = await handleRequest(post("/v1/claim", JSON.stringify({ provider: "creem", sessionId: CHECKOUT_ID })), env);
  const claimBody = await claim.json();
  return {
    record,
    chargedKey,
    license: { status: license.status, reason: licenseBody.reason, token: licenseBody.token },
    claim: { status: claim.status, reason: claimBody.reason, token: claimBody.token }
  };
}

const days = (s, from) => (Number.isFinite(s) ? `${((s - from) / DAY).toFixed(4)} d` : String(s));
function describe(o, from) {
  return `periodEnd ${days(o.record.periodEnd, from)}, chargedAt ${days(o.record.chargedAt, from)}, `
    + `charged: ${days(Number(o.chargedKey), from)}, periodPaymentId ${o.record.periodPaymentId}, `
    + `license ${o.license.status} ${o.license.reason || ""}, claim ${o.claim.status} ${o.claim.reason || ""}`;
}

/**
 * The period Creem's subscription named, the charge it stated, and no Pro past
 * it: a renewal due (402), not Pro. `claimStatus`: what /v1/claim by the
 * checkout id answers, 202 while the checkout has never arrived (why an
 * operator resends it), else the same 402.
 */
function assertRenewalDue(o, periodEnd, chargedAt, from, label, claimStatus = 402) {
  const seen = describe(o, from);
  assert.equal(o.record.periodEnd, periodEnd, `${label}: period end (${seen})`);
  assert.equal(o.record.chargedAt, chargedAt, `${label}: when the money was taken (${seen})`);
  assert.equal(o.chargedKey, String(chargedAt), `${label}: the charged: key (${seen})`);
  assert.equal(o.license.status, 402, `${label}: /v1/license (${seen})`);
  assert.equal(o.license.token, undefined, `${label}: no token from /v1/license`);
  assert.equal(o.claim.status, claimStatus, `${label}: /v1/claim (${seen})`);
  assert.equal(o.claim.token, undefined, `${label}: no token from /v1/claim`);
}

/** Pro for the period named, with the charge it stated. */
function assertPro(o, periodEnd, chargedAt, from, label) {
  const seen = describe(o, from);
  assert.equal(o.record.periodEnd, periodEnd, `${label}: period end (${seen})`);
  assert.equal(o.record.chargedAt, chargedAt, `${label}: when the money was taken (${seen})`);
  assert.equal(o.chargedKey, String(chargedAt), `${label}: the charged: key (${seen})`);
  assert.equal(o.license.status, 200, `${label}: /v1/license (${seen})`);
  assert.equal(typeof o.license.token, "string", `${label}: a token`);
}

// ------------------------------------------------------------------ payloads

/** Envelope. A resend reuses `object` and changes `id` and `created_at` only (Creem's docs). */
const ev = (id, eventType, at, object) => ({ id, eventType, created_at: at * 1000, object });
const resend = (event, at) => ({ ...event, id: `${event.id}_resent_by_hand`, created_at: at * 1000 });

const product = { id: "prod_monthly", object: "product", name: "Pro Monthly", billing_type: "recurring", billing_period: "every-month" };

/**
 * checkout.completed as Creem documents it. `orderAt`: the order's
 * created_at/updated_at, or null for a payload with none (the shape every
 * older fixture in this repo uses). `period`: [start, end] for the nested
 * subscription (Creem's example), or null for a nested subscription that
 * names none (test/creem.test.mjs `checkout()`).
 */
function checkout(orderAt, period) {
  const order = {
    object: "order", id: "ord_vg116", customer: "cust_vg116", product: "prod_monthly", amount: 1000,
    currency: "USD", sub_total: 1000, tax_amount: 0, amount_due: 1000, amount_paid: 1000,
    status: "paid", type: "recurring", transaction: "tran_1", mode: "prod",
    ...(orderAt === null ? {} : { created_at: iso(orderAt), updated_at: iso(orderAt) })
  };
  const subscription = {
    id: SUB, object: "subscription", product: "prod_monthly", customer: "cust_vg116",
    collection_method: "charge_automatically", status: "active", canceled_at: null, mode: "prod",
    ...(period ? { current_period_start_date: iso(period[0]), current_period_end_date: iso(period[1]) } : {})
  };
  return {
    id: CHECKOUT_ID, object: "checkout", request_id: null, order, product, units: 1,
    customer: { id: "cust_vg116", object: "customer", email: "singer@example.com" },
    subscription, custom_fields: [], status: "completed", metadata: {}, mode: "prod"
  };
}

/** subscription.paid: the transaction just paid, the moment it was paid, and the period it bought. */
function paid(tran, chargedAt, start, end) {
  return {
    id: SUB, object: "subscription", product, customer: { id: "cust_vg116", object: "customer", email: "singer@example.com" },
    items: [{ id: "sitem_vg116", product_id: "prod_monthly", units: 1 }],
    collection_method: "charge_automatically", status: "active",
    last_transaction_id: tran,
    last_transaction: { id: tran, object: "transaction", amount: 1000, amount_paid: 1000, currency: "USD", status: "paid", type: "invoice", subscription: SUB, period_start: start * 1000, period_end: end * 1000, created_at: chargedAt * 1000 },
    last_transaction_date: iso(chargedAt), next_transaction_date: iso(end),
    current_period_start_date: iso(start), current_period_end_date: iso(end),
    canceled_at: null, mode: "prod"
  };
}

/** dispute.created for a transaction: no status of its own, the subscription still active (Creem's example). */
function dispute(id, tran, at) {
  return {
    id, object: "dispute", amount: 1000, currency: "USD", mode: "prod",
    transaction: { id: tran, object: "transaction", amount: 1000, amount_paid: 1000, status: "chargeback", subscription: SUB },
    subscription: { id: SUB, object: "subscription", status: "active" },
    checkout: { id: CHECKOUT_ID }, order: { id: "ord_vg116", transaction: tran },
    customer: { id: "cust_vg116" }, created_at: at * 1000
  };
}

// ======================================= A. checkout lost, subscription.paid applied, checkout resent on day 20

// Bought at A_B (40 days ago): the order was created 5 s before the charge,
// as in Creem's example. checkout.completed lost; subscription.paid delivered
// (charge at A_B, period A_B..A_E). On day 20 the operator resends the
// checkout. No renewal is paid, so today (day 40) the renewal is due.
const A_B = NOW - 40 * DAY;
const A_ORDER = A_B - 5;
const A_E = A_B + MONTH;
const A_PRESSED = A_B + 20 * DAY;

const A = {
  checkout: ev("cevt_a_co", "checkout.completed", A_B, checkout(A_ORDER, null)),
  paid: ev("cevt_a_paid", "subscription.paid", A_B, paid("tran_1", A_B, A_B, A_E))
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-116, ${store}: a lost checkout resent on day 20 counts no new month (period stays day 31, charge stays day 0)`, async () => {
    const env = makeEnv();
    await deliver(env, A.paid);
    assertRenewalDue(await outcome(env), A_E, A_B, A_B, "precondition: paid to day 31, renewal due on day 40, the checkout id unknown", 202);
    await deliver(env, resend(A.checkout, A_PRESSED));
    // Wrong before the fix: periodEnd day 51 and chargedAt day 20 (one month counted
    // from the envelope of the resend), so /v1/license and /v1/claim answer
    // 200 on day 40 for a month nobody paid.
    assertRenewalDue(await outcome(env), A_E, A_B, A_B, "after the resend");
  });

  test(`VG-116, ${store}: checkout AND subscription.paid both lost, the checkout resent alone on day 20 counts its month from the order`, async () => {
    // The outage that loses one event usually loses its neighbour too. With
    // nothing else heard, the resend is the first thing the store knows of
    // tran_1, so no identity check can tell it is old: only the time the
    // payload states can. One month from the order (day 0, 5 s before the
    // charge), not from the resend.
    const env = makeEnv();
    await deliver(env, resend({ ...A.checkout, object: { ...A.checkout.object, subscription: SUB } }, A_PRESSED));
    // Wrong before the fix: periodEnd day 51, chargedAt day 20, 200 on day 40.
    assertRenewalDue(await outcome(env), A_ORDER + MONTH, A_ORDER, A_B, "checkout resent alone");
  });

  test(`VG-116 control, ${store}: the same checkout with its ORIGINAL created_at leaves day 31`, async () => {
    const env = makeEnv();
    await deliverAll(env, [A.paid, A.checkout]);
    assertRenewalDue(await outcome(env), A_E, A_B, A_B, "original created_at");
  });
}

// ======================================= QA-W-05 bound: a checkout whose subscription events never arrive

// Q_B: the checkout alone. It must still sell one month from the charge, not
// a lifetime, whichever time source a fix reads. Its envelope and its order
// carry the same instant here so the expectation does not depend on which
// one is read; the cases after it separate them.
const Q_B = NOW - 40 * DAY;
const bare = (orderAt) => ({ ...checkout(orderAt, null), subscription: SUB });

for (const [store, makeEnv] of ENVS) {
  test(`VG-116 control, ${store}: a checkout whose subscription events never arrive sells one month, not a lifetime`, async () => {
    const env = makeEnv();
    await deliver(env, ev("cevt_q_co", "checkout.completed", Q_B, bare(Q_B)));
    assertRenewalDue(await outcome(env), Q_B + MONTH, Q_B, Q_B, "checkout alone");
  });

  test(`VG-116 control, ${store}: a checkout with no order time at all is still bounded, by its envelope as the last resort`, async () => {
    // The repo's older fixtures carry no order time. "Never the envelope",
    // read literally, leaves such a checkout no charge time, so no bound, and
    // a null period entitles for ever (isTokenIssuable).
    const env = makeEnv();
    await deliver(env, ev("cevt_q_co", "checkout.completed", Q_B, bare(null)));
    assertRenewalDue(await outcome(env), Q_B + MONTH, Q_B, Q_B, "no order time");
  });

  test(`VG-116 control, ${store}: an order time later than the envelope that carried it cannot lengthen the period`, async () => {
    // A checkout cannot have been paid after it was reported. An order time a
    // year after the envelope (clock skew, a field gone wrong) must not buy
    // a year: the envelope bounds it, as VG-115's control bounds `updated_at`.
    const env = makeEnv();
    await deliver(env, ev("cevt_q_co", "checkout.completed", Q_B, bare(Q_B + 365 * DAY)));
    assertRenewalDue(await outcome(env), Q_B + MONTH, Q_B, Q_B, "order time in the future");
  });
}

// ======================================= B/C. the documented shape, resent after the renewal

// Bought at R_B (45 days ago). checkout.completed lost; subscription.paid for
// month one (tran_1, R_B..R_E1) and the renewal (tran_2, charged at R_E1,
// R_E1..R_E2) delivered. On day 40 the operator resends the checkout, whose
// nested subscription names month one (Creem's example names the period it
// was created in). Today is day 45: month two is paid for.
const R_B = NOW - 45 * DAY;
const R_ORDER = R_B - 5;
const R_E1 = R_B + MONTH;
const R_E2 = R_E1 + MONTH;
const R_PRESSED = R_B + 40 * DAY;
const R_DISPUTE = R_B + 44 * DAY;

const R = {
  checkoutNamed: ev("cevt_r_co", "checkout.completed", R_B, checkout(R_ORDER, [R_B, R_E1])),
  checkoutBare: ev("cevt_r_co", "checkout.completed", R_B, checkout(R_ORDER, null)),
  paid1: ev("cevt_r_paid1", "subscription.paid", R_B, paid("tran_1", R_B, R_B, R_E1)),
  paid2: ev("cevt_r_paid2", "subscription.paid", R_E1, paid("tran_2", R_E1, R_E1, R_E2)),
  disputeRenewal: ev("cevt_r_dsp2", "dispute.created", R_DISPUTE, dispute("dsp_2", "tran_2", R_DISPUTE)),
  disputeFirst: ev("cevt_r_dsp1", "dispute.created", R_DISPUTE, dispute("dsp_1", "tran_1", R_DISPUTE))
};

/** Money went back for the period held: no Pro, 403 (creem.test.mjs: "403 is for one ... ended by money going back"). */
function assertEndedByChargeback(o, label) {
  const seen = describe(o, R_B);
  assert.equal(o.license.status, 403, `${label}: /v1/license (${seen})`);
  assert.equal(o.license.token, undefined, `${label}: no token`);
  assert.ok(o.record.periodEnd <= R_DISPUTE, `${label}: the period runs ${days(o.record.periodEnd, R_DISPUTE)} past the chargeback (${seen})`);
}

for (const [store, makeEnv] of ENVS) {
  test(`VG-116, ${store}: Creem's documented checkout resent on day 40 neither adds a month nor takes back the renewal's`, async () => {
    const env = makeEnv();
    await deliverAll(env, [R.paid1, R.paid2]);
    assertPro(await outcome(env), R_E2, R_E1, R_B, "precondition: renewed, paid to day 62");
    await deliver(env, resend(R.checkoutNamed, R_PRESSED));
    // Wrong before the fix: periodEnd day 71, chargedAt day 40. Wrong under a careless
    // fix (charge time from the order, named period still applied as current):
    // periodEnd day 31, and /v1/license answers 402 on day 45 to a
    // subscriber who paid through day 62.
    assertPro(await outcome(env), R_E2, R_E1, R_B, "after the resend");
  });

  test(`VG-116, ${store}: after a resend on day 40 the renewal's chargeback still ends access`, async () => {
    const env = makeEnv();
    await deliverAll(env, [R.paid1, R.paid2]);
    await deliver(env, resend(R.checkoutBare, R_PRESSED));
    await deliver(env, R.disputeRenewal);
    // Wrong before the fix: 200 to day 71. The resend's month moved the period, so
    // the checkout's tran_1 became the payment that "bought" it and the
    // chargeback of tran_2, the money for month two, no longer matches.
    assertEndedByChargeback(await outcome(env), "chargeback of the renewal after the resend");
  });

  test(`VG-116, ${store}: after a resend on day 40 a chargeback of month one leaves the paid month two standing`, async () => {
    const env = makeEnv();
    await deliverAll(env, [R.paid1, R.paid2]);
    await deliver(env, resend(R.checkoutBare, R_PRESSED));
    await deliver(env, R.disputeFirst);
    // Wrong before the fix: 403. tran_1 is taken for month two's payment, so the
    // chargeback of month one ends a month that tran_2 paid for.
    const o = await outcome(env);
    assert.equal(o.license.status, 200, `chargeback of month one after the resend: ${describe(o, R_B)}`);
    assert.equal(o.record.periodEnd, R_E2, `chargeback of month one after the resend: ${describe(o, R_B)}`);
  });

  test(`VG-116 control, ${store}: with nothing resent, the renewal's chargeback ends access and month one's does not`, async () => {
    const renewal = makeEnv();
    await deliverAll(renewal, [R.paid1, R.paid2, R.disputeRenewal]);
    assertEndedByChargeback(await outcome(renewal), "chargeback of the renewal, nothing resent");
    const first = makeEnv();
    await deliverAll(first, [R.paid1, R.paid2, R.disputeFirst]);
    const o = await outcome(first);
    assert.equal(o.license.status, 200, `chargeback of month one, nothing resent: ${describe(o, R_B)}`);
    assert.equal(o.record.periodEnd, R_E2, `chargeback of month one, nothing resent: ${describe(o, R_B)}`);
  });

  test(`VG-116 control, ${store}: Creem's documented checkout with its ORIGINAL created_at, delivered after the renewal, changes nothing`, async () => {
    // An automatic retry keeps the id's created_at: the checkout is dated
    // R_B, older than the renewal, and must neither add nor take a month.
    const env = makeEnv();
    await deliverAll(env, [R.paid1, R.paid2, R.checkoutNamed]);
    assertPro(await outcome(env), R_E2, R_E1, R_B, "original created_at after the renewal");
  });
}

// ======================================= VG-125. the same resend, from a payload whose order names no time

// Creem's OrderEntity marks `created_at` required, so only a malformed or
// legacy payload (the shape of this repo's older fixtures) has none. Such a
// checkout is dated by its envelope, the last resort the QA-W-05 control
// above needs, and a manual resend replaces the envelope: VG-116 again, for
// that shape only. Left open on purpose (docs/VALUE-GAP-REGISTRY.md VG-125):
// any time read from the payload is a guess once the order's is missing, and
// asking Creem for the order (VG-123) is the remedy that covers both.
const R_NO_TIME = ev("cevt_r_co", "checkout.completed", R_B, checkout(null, [R_B, R_E1]));

for (const [store, makeEnv] of ENVS) {
  test(`VG-125, ${store}: a checkout with no order time, resent on day 40, neither adds a month nor takes back the renewal's`, { todo: "VG-125: dated by the resend's envelope, it counts day 40 + 31 d" }, async () => {
    const env = makeEnv();
    await deliverAll(env, [R.paid1, R.paid2]);
    await deliver(env, resend(R_NO_TIME, R_PRESSED));
    // Observed today: periodEnd day 71, chargedAt day 40, 200 until day 71.
    assertPro(await outcome(env), R_E2, R_E1, R_B, "no order time, resent");
  });

  test(`VG-125 control, ${store}: the same checkout with its ORIGINAL created_at, after the renewal, changes nothing`, async () => {
    const env = makeEnv();
    await deliverAll(env, [R.paid1, R.paid2, R_NO_TIME]);
    assertPro(await outcome(env), R_E2, R_E1, R_B, "no order time, original created_at");
  });
}
