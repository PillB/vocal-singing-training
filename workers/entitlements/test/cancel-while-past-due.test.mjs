/**
 * VG-100: a Stripe or Creem subscription cancelled while it was not paid up
 * must keep none of the unpaid period, whatever order the cancellation and
 * the dunning are processed in.
 *
 * What the providers document (read 2026-11-30):
 *
 * Stripe, docs.stripe.com/webhooks ("Event ordering"): "Stripe doesn't
 * guarantee the delivery of events in the order that they're generated [...]
 * Make sure that your event destination isn't dependent on receiving events
 * in a specific order."
 * Stripe, docs.stripe.com/billing/subscriptions/overview: "a failed renewal
 * payment makes the subscription `past_due`. Stripe continues to generate
 * invoices"; `past_due`: "Payment on the latest finalized invoice either
 * failed or wasn't attempted"; "By default, canceling a subscription disables
 * creating new invoices and stops automatic collection of all outstanding
 * invoices"; `canceled`: "This is a terminal state that can't be updated."
 * Stripe, docs.stripe.com/api/subscriptions/object, `cancellation_details.reason`:
 * `cancellation_requested` "Canceled explicitly through the API or Dashboard",
 * `payment_failed` "Canceled automatically after payment failure".
 *
 * Creem, docs.creem.io/code/webhooks: `subscription.past_due` "The
 * subscription payment has failed and the subscription is now past due",
 * "If all retries are exhausted, the subscription is canceled";
 * `subscription.expired` "The subscription was expired, given that the
 * `current_period_end_date` has been reached without a new payment. Payment
 * retries can happen at this stage"; `subscription.canceled` "The
 * subscription was canceled by the merchant or by the customer". Its
 * past_due and expired examples do not roll the period forward on a failed
 * renewal: the past_due example is sent at 2024-11-12T12:05:31Z with
 * `current_period_end_date` 2024-11-12T11:58:38Z, the expired one at
 * 2024-12-17T19:31:12Z with 2024-12-16T12:39:47Z. Its `subscription.unpaid`
 * example does ("moved to the `unpaid` status after failed payment
 * collection": period 2026-02-28 to 2026-03-30, edited 2026-02-28T07:56:39Z),
 * so no expiry follows it, and a cancellation after it names a period nobody
 * paid for (found by the red team of this fix; the worker did not handle
 * `subscription.past_due` or `subscription.unpaid` at all before it).
 *
 * What "past due" means here, per rail, after PR #54:
 *   - Stripe: `past_due` is a grace state that ENTITLES (200) until the period
 *     Stripe already rolled forward to, unpaid, ends. A cancellation applied
 *     after it ends access at `ended_at` (`endUnpaidCanceledPeriod`), so the
 *     unpaid month is the thing at stake.
 *   - Creem: `subscription.expired` with an "active" snapshot is `past_due`,
 *     and its period is the one that was reached: no Pro, 402 (`isSuspended`).
 *     `subscription.past_due` and `subscription.unpaid` are handled since the
 *     red team of this fix. With the past_due and expired payloads the
 *     cancellation names that same reached period, so the order changes
 *     nothing (the Creem control below). It matters when the cancellation
 *     names a later period than anything paid, which the unpaid example shows.
 *
 * The defect, before the fix (src/store.js `endUnpaidCanceledPeriod`): the
 * cancellation learned the subscription was unpaid from the record's status
 * before it. Applied after the dunning, access ended at the cancellation
 * (403). Applied first (a delayed or retried dunning event, or a race the
 * cancellation commits first), it kept the unpaid period it names, and the
 * late dunning was then refused (after a deletion, or as stale), so a token
 * was issued until the unpaid period ended: up to a year on a yearly plan.
 *
 * The fix: the mappers state each debt as a fact with its own time (Stripe:
 * a failed invoice, a subscription past_due, unpaid, paused or incomplete;
 * Creem: the end of the period an expiry reached, `subscription.past_due`,
 * `subscription.unpaid`, a pause) and a return to active (a Stripe
 * subscription said active, Creem's `subscription.active`). The store keeps
 * them, with every payment, as a short log (`noteDunning`); a cancellation
 * ends the period when a debt was open at its time, a debt processed after
 * the cancellation it came before ends the period there (`capLateDunning`),
 * and a return to active processed after it gives the period back
 * (`restoreRecoveredPeriod`). The race on D1 is in
 * test/webhook-order.test.mjs.
 *
 * Oracle: POST /v1/license through the real router (D1 ledger and KV), the
 * answer the browser acts on. Every expected value is written by hand from
 * the payloads below: the cancellation's own `ended_at` / `canceled_at`, and
 * the period a payment named.
 *
 * Controls (green before the fix, and after it): the provider order; a paid-up
 * subscription cancelled at once keeps what it paid for; Stripe's own
 * `payment_failed` cancellation; the documented Creem dunning in both orders;
 * the restore rule (a retry paid before the cancellation, delivered in any of
 * the six orders, keeps the month it paid for); a payment made after the
 * deletion buys nothing; and the per-rail meaning of past due (Stripe 200
 * grace, Creem 402).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

import { handleRequest } from "../src/index.js";
import { ledgerEnabled, ledgerReader } from "../src/ledger.js";
import { hmacSha256Hex } from "../src/license.js";
import { getEntitlement, getLicenseIdForSubscription } from "../src/store.js";
import { createAccountEnv, createTestEnv } from "./fixtures.mjs";

const NO_WAIT = { sleep: async () => {}, random: () => 0 };
const DAY = 86400;
const NOW = Math.floor(Date.now() / 1000);
const iso = (s) => new Date(s * 1000).toISOString();
const ENVS = [["D1", () => createAccountEnv()], ["KV", () => createTestEnv()]];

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
  return answer(await handleRequest(post("/v1/webhooks/stripe", raw, { "Stripe-Signature": `t=${ts},v1=${sig}` }), env, { ledger: NO_WAIT }));
}

async function deliverCreem(env, event) {
  const raw = JSON.stringify(event);
  const sig = createHmac("sha256", env.CREEM_WEBHOOK_SECRET).update(raw).digest("hex");
  return answer(await handleRequest(post("/v1/webhooks/creem", raw, { "creem-signature": sig }), env, { ledger: NO_WAIT }));
}

/** A Stripe event has `type`, a Creem one `eventType`. */
function deliver(env, event) {
  return event.type ? deliverStripe(env, event) : deliverCreem(env, event);
}

async function deliverAll(env, events) {
  for (const event of events) {
    const a = await deliver(env, event);
    assert.equal(a.status, 200, `${event.type || event.eventType} ${event.id} answered ${a.status} ${JSON.stringify(a.body)}`);
  }
}

/** The stored record and what POST /v1/license answers for it now. */
async function licenseAnswer(env, provider, subscriptionId) {
  const store = ledgerReader(env);
  const id = await getLicenseIdForSubscription(store, provider, subscriptionId);
  assert.ok(id, `a license exists for ${subscriptionId}`);
  const record = await getEntitlement(store, id);
  const res = await answer(await handleRequest(post("/v1/license", JSON.stringify({ licenseId: id }), {}), env));
  // Since VG-121 a read can judge a cancelled record again, so the answer
  // alone need not show a write that left its cut or its restore undone. On D1
  // every writer saw every fact, so the stored record must hold the period
  // the worker answers: it is what a worker rolled back to code before that
  // read serves, and what an operator reads in D1.
  if (ledgerEnabled(env)) {
    const stored = JSON.parse(await store.get(`lic:${id}`));
    assert.equal(stored.periodEnd, record.periodEnd, `on D1 the stored record holds the period answered (stored ${stored.periodEnd - NOW}s, read ${record.periodEnd - NOW}s from now)`);
  }
  return { status: res.status, reason: res.body.reason, token: res.body.token, record };
}

function describe(outcome) {
  const r = outcome.record;
  return `answered ${outcome.status} ${outcome.reason || ""}; status ${r.status}, periodEnd ${r.periodEnd - NOW}s from now`;
}

/** No access left after a cancellation of an unpaid subscription: 403, and a period no later than the cancellation. */
function assertEndedAt(outcome, endedAt, label) {
  assert.equal(outcome.record.status, "canceled", `${label}: ${describe(outcome)}`);
  assert.equal(outcome.status, 403, `${label}: ${describe(outcome)}`);
  assert.equal(outcome.reason, "inactive", `${label}: ${describe(outcome)}`);
  assert.equal(outcome.token, undefined, `${label}: no token`);
  assert.ok(outcome.record.periodEnd <= endedAt, `${label}: the period runs ${outcome.record.periodEnd - endedAt}s past the cancellation`);
}

/** A cancellation of a subscription that was paid up keeps the period paid for. */
function assertKeeps(outcome, periodEnd, label) {
  assert.equal(outcome.record.status, "canceled", `${label}: ${describe(outcome)}`);
  assert.equal(outcome.status, 200, `${label}: ${describe(outcome)}`);
  assert.equal(typeof outcome.token, "string", `${label}: a token`);
  assert.equal(outcome.record.periodEnd, periodEnd, `${label}: ${describe(outcome)}`);
}

/** Every order of `groups` (arrays of events delivered together). */
function permutations(groups) {
  if (groups.length <= 1) {
    return [groups];
  }
  return groups.flatMap((g, i) => permutations([...groups.slice(0, i), ...groups.slice(i + 1)]).map((rest) => [g, ...rest]));
}

// ------------------------------------------------------- Stripe, hand-written

// Monthly. Paid S_B..S_R; the renewal at S_R fails and Stripe rolls the
// period forward to S_E2 unpaid (past_due); the subscription is cancelled at
// S_C, three days into the dunning, by request.
const S_B = NOW - 40 * DAY;
const S_R = S_B + 30 * DAY;
const S_E2 = S_R + 30 * DAY;
const S_PAID = S_R + 2 * DAY;
const S_C = S_R + 3 * DAY;
const S_LATE = S_C + 2 * DAY;

const sItem = (end) => ({ id: "si_vg", price: { id: "price_m", recurring: { interval: "month", interval_count: 1 } }, current_period_end: end });
const sSub = (status, end, extra) => ({ id: "sub_vg", object: "subscription", customer: "cus_vg", status, collection_method: "charge_automatically", items: { data: [sItem(end)] }, ...(extra || {}) });
const sEvent = (id, type, created, object) => ({ id, type, created, data: { object } });
const sInvoice = (id, pi, start, end, status) => ({
  id, object: "invoice", status, subscription: "sub_vg", customer: "cus_vg", ...(pi ? { payment_intent: pi } : {}),
  lines: { data: [{ period: { start, end }, price: { id: "price_m" } }] }
});
const sCanceled = (reason) => sSub("canceled", S_E2, { canceled_at: S_C, ended_at: S_C, cancellation_details: { reason } });

const STRIPE = {
  provider: "stripe",
  subscriptionId: "sub_vg",
  setUp: [
    sEvent("evt_s_created", "customer.subscription.created", S_B, sSub("active", S_R)),
    sEvent("evt_s_paid1", "invoice.paid", S_B, sInvoice("in_1", "pi_1", S_B, S_R, "paid")),
    sEvent("evt_s_cs", "checkout.session.completed", S_B, { id: "cs_vg", object: "checkout.session", mode: "subscription", status: "complete", customer: "cus_vg", subscription: "sub_vg", payment_status: "paid" })
  ],
  /** The renewal failed: the invoice, and the subscription now past due on the rolled period. */
  dunning: [
    sEvent("evt_s_failed", "invoice.payment_failed", S_R, sInvoice("in_2", null, S_R, S_E2, "open")),
    sEvent("evt_s_pastdue", "customer.subscription.updated", S_R, sSub("past_due", S_E2))
  ],
  invoiceFailedOnly: [sEvent("evt_s_failed", "invoice.payment_failed", S_R, sInvoice("in_2", null, S_R, S_E2, "open"))],
  pastDueOnly: sEvent("evt_s_pastdue", "customer.subscription.updated", S_R, sSub("past_due", S_E2)),
  unpaid: [sEvent("evt_s_unpaid", "customer.subscription.updated", S_R + DAY, sSub("unpaid", S_E2))],
  deleted: sEvent("evt_s_deleted", "customer.subscription.deleted", S_C, sCanceled("cancellation_requested")),
  updatedCanceled: sEvent("evt_s_upd_canceled", "customer.subscription.updated", S_C, sCanceled("cancellation_requested")),
  deletedPaymentFailed: sEvent("evt_s_deleted_pf", "customer.subscription.deleted", S_C, sCanceled("payment_failed")),
  /** A retry of the renewal that went through before the cancellation. */
  retryPaid: [
    sEvent("evt_s_paid2", "invoice.paid", S_PAID, sInvoice("in_2", "pi_2", S_R, S_E2, "paid")),
    sEvent("evt_s_active", "customer.subscription.updated", S_PAID, sSub("active", S_E2))
  ],
  /** The open invoice paid by hand two days after the deletion: buys nothing. */
  paidAfterDeletion: [sEvent("evt_s_paid_late", "invoice.paid", S_LATE, sInvoice("in_2", "pi_2", S_R, S_E2, "paid"))],
  /** A manual attempt on the open invoice two days after the deletion, declined. */
  failedAfterDeletion: [sEvent("evt_s_failed_late", "invoice.payment_failed", S_LATE, sInvoice("in_2", null, S_R, S_E2, "open"))]
};

async function stripeRun(makeEnv, events) {
  const env = makeEnv();
  await deliverAll(env, [...STRIPE.setUp, ...events]);
  return licenseAnswer(env, STRIPE.provider, STRIPE.subscriptionId);
}

// -------------------------------------------------------- Creem, hand-written

// Monthly. Paid K_B..K_E; the renewal at K_E fails; Creem's daily check sends
// subscription.expired a day later (its example payload: status "active",
// the reached period end); the subscription is cancelled at K_C.
const K_B = NOW - 40 * DAY;
const K_E = K_B + 31 * DAY;
const K_E2 = K_E + 31 * DAY;
const K_PAID = K_E + 2 * DAY;
const K_C = K_E + 3 * DAY;

/** A snapshot of the subscription; `edited` is its `updated_at`, when it last changed (Creem dates a state by it). */
const kSub = (status, start, end, edited, extra) => ({
  id: "csub_vg", object: "subscription", status, mode: "prod", collection_method: "charge_automatically",
  product: { id: "prod_monthly", name: "Pro Monthly", billing_period: "every-month" },
  customer: { id: "cust_vg", email: "singer@example.com" },
  items: [{ id: "sitem_vg", product_id: "prod_monthly", units: 1 }],
  current_period_start_date: iso(start), current_period_end_date: iso(end), canceled_at: null,
  created_at: iso(K_B), updated_at: iso(edited), ...(extra || {})
});
const kEvent = (id, eventType, at, object) => ({ id, eventType, created_at: at * 1000, object });
const kCanceled = (periodEnd) => kEvent("cevt_vg_canceled", "subscription.canceled", K_C, kSub("canceled", K_E, periodEnd, K_C, { canceled_at: iso(K_C) }));

const CREEM = {
  provider: "creem",
  subscriptionId: "csub_vg",
  setUp: [
    kEvent("cevt_vg_co", "checkout.completed", K_B, {
      id: "ch_vg", object: "checkout", status: "completed", mode: "prod",
      order: { id: "ord_vg", amount: 1000, currency: "USD", status: "paid", type: "recurring", transaction: "tran_1", created_at: iso(K_B), updated_at: iso(K_B) },
      product: { id: "prod_monthly", name: "Pro Monthly", billing_type: "recurring", billing_period: "every-month" },
      customer: { id: "cust_vg", email: "singer@example.com" },
      subscription: { id: "csub_vg", object: "subscription", status: "active" }, metadata: {}
    }),
    kEvent("cevt_vg_paid1", "subscription.paid", K_B, kSub("active", K_B, K_E, K_B, {
      last_transaction_id: "tran_1", last_transaction: { id: "tran_1", amount: 1000, amount_paid: 1000, status: "paid" },
      last_transaction_date: iso(K_B), next_transaction_date: iso(K_E)
    }))
  ],
  /**
   * Creem's documented expiry: a day after the reached period end, snapshot
   * still "active". After #54: past_due, 402. It "doesn't change the
   * subscription", so its updated_at is the last payment's: dated by it, the
   * dunning would read as cleared by that payment (the cross-check's C3).
   */
  expired: [kEvent("cevt_vg_expired", "subscription.expired", K_E + DAY, kSub("active", K_B, K_E, K_B))],
  /** Cancellation naming the reached period, as Creem's examples do after a failed renewal. */
  canceledDocumented: kCanceled(K_E),
  /** Cancellation naming a later period than anything paid (not shown by Creem's docs, not excluded either). */
  canceledLaterPeriod: kCanceled(K_E2),
  /** A retry that charged the card before the cancellation, naming the month it paid for. */
  retryPaid: [kEvent("cevt_vg_paid2", "subscription.paid", K_PAID, kSub("active", K_E, K_E2, K_PAID, {
    last_transaction_id: "tran_2", last_transaction: { id: "tran_2", amount: 1000, amount_paid: 1000, status: "paid" },
    last_transaction_date: iso(K_PAID), next_transaction_date: iso(K_E2)
  }))]
};

async function creemRun(makeEnv, events) {
  const env = makeEnv();
  await deliverAll(env, [...CREEM.setUp, ...events]);
  return licenseAnswer(env, CREEM.provider, CREEM.subscriptionId);
}

// ============================================================ controls: past due, per rail

for (const [store, makeEnv] of ENVS) {
  test(`VG-100 control, ${store}: Stripe past due is a grace that entitles to the period Stripe rolled forward, unpaid`, async () => {
    const outcome = await stripeRun(makeEnv, STRIPE.dunning);
    assert.equal(outcome.record.status, "past_due", describe(outcome));
    assert.equal(outcome.status, 200, describe(outcome));
    assert.equal(outcome.record.periodEnd, S_E2, "the unpaid period is what a cancellation must not keep");
  });

  test(`VG-100 control, ${store}: Creem's expiry (after #54) is past due with the reached period, 402, no Pro`, async () => {
    const outcome = await creemRun(makeEnv, CREEM.expired);
    assert.equal(outcome.record.status, "past_due", describe(outcome));
    assert.equal(outcome.status, 402, describe(outcome));
    assert.equal(outcome.reason, "suspended", describe(outcome));
    assert.equal(outcome.record.periodEnd, K_E, describe(outcome));
  });
}

// ============================================================ Stripe, both delivery orders

const STRIPE_CANCELLATIONS = [
  ["customer.subscription.deleted (cancellation_requested)", STRIPE.deleted],
  ["customer.subscription.updated to canceled", STRIPE.updatedCanceled]
];

for (const [store, makeEnv] of ENVS) {
  for (const [name, cancellation] of STRIPE_CANCELLATIONS) {
    test(`VG-100 control, Stripe, ${store}, ${name}: processed after the dunning, access ends at the cancellation`, async () => {
      assertEndedAt(await stripeRun(makeEnv, [...STRIPE.dunning, cancellation]), S_C, "provider order");
    });

    test(`VG-100, Stripe, ${store}, ${name}: processed before the dunning, access must still end at the cancellation`, async () => {
      // Wrong before the fix: 200 with a token to S_E2 (20 days from now), the unpaid
      // month kept, and the late past_due refused.
      assertEndedAt(await stripeRun(makeEnv, [cancellation, ...STRIPE.dunning]), S_C, "cancellation first");
    });
  }

  test(`VG-100 control, Stripe, ${store}: the failed invoice alone is enough dunning when it is processed first`, async () => {
    // Pins the interaction with VG-103: if an invoice stops asserting the
    // subscription's status, its failure must still count as dunning here.
    assertEndedAt(await stripeRun(makeEnv, [...STRIPE.invoiceFailedOnly, STRIPE.deleted]), S_C, "invoice.payment_failed, then deleted");
  });

  test(`VG-100, Stripe, ${store}: the failed invoice processed after the deletion must end access too`, async () => {
    assertEndedAt(await stripeRun(makeEnv, [STRIPE.deleted, ...STRIPE.invoiceFailedOnly]), S_C, "deleted, then invoice.payment_failed");
  });

  test(`VG-100 control, Stripe, ${store}: Stripe's own payment_failed cancellation ends access in either order`, async () => {
    assertEndedAt(await stripeRun(makeEnv, [...STRIPE.dunning, STRIPE.deletedPaymentFailed]), S_C, "provider order");
    assertEndedAt(await stripeRun(makeEnv, [STRIPE.deletedPaymentFailed, ...STRIPE.dunning]), S_C, "cancellation first");
  });

  test(`VG-100 control, Stripe, ${store}: a payment made after the deletion buys nothing, in the provider order`, async () => {
    assertEndedAt(await stripeRun(makeEnv, [...STRIPE.dunning, STRIPE.deleted, ...STRIPE.paidAfterDeletion]), S_C, "dunning, deleted, paid by hand after");
  });

  test(`VG-100, Stripe, ${store}: a payment made after the deletion does not clear dunning that came before it`, async () => {
    // Separates a correct fix from a careless one: "a later payment clears
    // the dunning" must mean a payment made before the cancellation. Wrong
    // before the fix (and with "paidAt > pastDueAt"): 200 to S_E2.
    assertEndedAt(await stripeRun(makeEnv, [STRIPE.deleted, ...STRIPE.paidAfterDeletion, ...STRIPE.dunning]), S_C, "deleted, paid by hand after, dunning last");
  });

  test(`VG-100 control, Stripe, ${store}: a declined attempt after the deletion changes nothing, in the provider order`, async () => {
    assertEndedAt(await stripeRun(makeEnv, [...STRIPE.dunning, STRIPE.deleted, ...STRIPE.failedAfterDeletion]), S_C, "dunning, deleted, declined by hand after");
  });

  test(`VG-100, Stripe, ${store}: a declined attempt after the deletion does not hide the dunning before it`, async () => {
    // Stripe leaves the open invoice collectable by hand after a
    // cancellation. A decline then is not dunning the cancellation knew of;
    // "latest dunning wins" with no cancellation bound would read it as
    // later than the cancellation and keep S_E2. Wrong before the fix: 200 to S_E2.
    assertEndedAt(await stripeRun(makeEnv, [STRIPE.deleted, ...STRIPE.failedAfterDeletion, ...STRIPE.dunning]), S_C, "deleted, declined by hand after, dunning last");
  });

  test(`VG-120, Stripe, ${store}: a second cancellation snapshot does not hand back the unpaid month`, async () => {
    // A shape the worker maps but Stripe does not document for one
    // cancellation: an updated event to canceled and the deleted event. A
    // root cause of its own (VG-120): the second snapshot learned "unpaid"
    // from a status that was already canceled, and put S_E2 back. Wrong
    // before the fix in both orders: 200 to S_E2, even when the dunning came
    // first. The dunning fact closes it with VG-100: it does not depend on
    // the status before.
    assertEndedAt(await stripeRun(makeEnv, [...STRIPE.dunning, STRIPE.updatedCanceled, STRIPE.deleted]), S_C, "dunning, updated to canceled, deleted");
    assertEndedAt(await stripeRun(makeEnv, [STRIPE.updatedCanceled, ...STRIPE.dunning, STRIPE.deleted]), S_C, "updated to canceled, dunning, deleted");
  });
}

// The cut a late dunning makes is a one-way fact like the deletion itself, so
// it is written to the deletion's `ended:` key too (store.js `putOneWayFacts`,
// `capped`). Without D1, a worker that read the record before the deletion
// can write it last, and the record then shows neither the deletion nor the
// cut; the read falls back to that key (`applyEndedMarker`). Wrong without
// it: the key still holds the period the deletion kept, so the unpaid month
// comes back. The older writer here is Stripe's renewal snapshot (still
// active, the period rolled forward to S_E2), processed against the record
// as it was before the deletion.
/** A worker whose reads see the KV as it was at `snapshot`; its writes land on the real one. */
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

const RENEWAL_SNAPSHOT = sEvent("evt_s_rolled", "customer.subscription.updated", S_R, sSub("active", S_E2));

async function staleWriteAfter(events) {
  const env = createTestEnv();
  await deliverAll(env, STRIPE.setUp);
  const beforeDeletion = new Map(env.ENTITLEMENTS.store);
  await deliverAll(env, events);
  await deliverAll(staleEnv(env, beforeDeletion), [RENEWAL_SNAPSHOT]);
  const id = await getLicenseIdForSubscription(env.ENTITLEMENTS, "stripe", "sub_vg");
  const written = JSON.parse(await env.ENTITLEMENTS.get(`lic:${id}`));
  assert.equal(Number.isFinite(written.endedAt), false, "precondition: the record itself lost the deletion");
  return licenseAnswer(env, STRIPE.provider, STRIPE.subscriptionId);
}

test("VG-100, Stripe, KV: dunning processed after the deletion ends the period even when an older copy of the record is written last", async () => {
  // Wrong with the cut kept off `ended:`: 200 to S_E2.
  assertEndedAt(await staleWriteAfter([STRIPE.deleted, ...STRIPE.invoiceFailedOnly]), S_C, "deleted, failed invoice, older copy written last");
});

test("VG-100 control, Stripe, KV: with no dunning heard, the same older copy leaves the period the deletion kept", async () => {
  // The test reaches the key: without the failed invoice the key holds S_E2
  // and the read keeps it, so the cut is the only difference.
  assertKeeps(await staleWriteAfter([STRIPE.deleted]), S_E2, "deleted, older copy written last");
});

test("VG-100 control, Stripe, D1: unpaid (Stripe stopped retrying) then cancelled ends access at the cancellation", async () => {
  assertEndedAt(await stripeRun(createAccountEnv, [...STRIPE.unpaid, STRIPE.deleted]), S_C, "unpaid, then deleted");
});

test("VG-100, Stripe, D1: the same root cause with unpaid: a deletion processed before it keeps the unpaid period", async () => {
  // `endUnpaidCanceledPeriod` read suspended the same way it read past_due;
  // Stripe's `unpaid` is a dunning fact too (stripe.js `stampDunning`).
  assertEndedAt(await stripeRun(createAccountEnv, [STRIPE.deleted, ...STRIPE.unpaid]), S_C, "deleted, then unpaid");
});

// The restore rule, which every fix must keep: a retry paid at S_PAID, before
// the cancellation at S_C, made the subscription paid up when it was
// cancelled, so it keeps the month that retry paid for (to S_E2), in every
// order the three groups can be processed in (one of them is the classic
// restore: the payment delivered after the deletion).
for (const [store, makeEnv] of ENVS) {
  test(`VG-100 control, Stripe, ${store}: a retry paid before the cancellation keeps its month in all six orders`, async () => {
    const groups = { dunning: STRIPE.dunning, retryPaid: STRIPE.retryPaid, deleted: [STRIPE.deleted] };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await stripeRun(makeEnv, order.flatMap((k) => groups[k])), S_E2, order.join(" > "));
    }
  });

  test(`VG-100 control, Stripe, ${store}: a paid-up subscription cancelled at once keeps the period it paid for`, async () => {
    // Its own timeline: paid Q_B..Q_E, never in dunning, cancelled at Q_C.
    const Q_B = NOW - 10 * DAY;
    const Q_E = Q_B + 30 * DAY;
    const Q_C = NOW - 2 * DAY;
    const sub = (status, extra) => sSub(status, Q_E, extra);
    const setUp = [
      sEvent("evt_q_created", "customer.subscription.created", Q_B, sub("active")),
      sEvent("evt_q_paid", "invoice.paid", Q_B, sInvoice("in_q", "pi_q", Q_B, Q_E, "paid"))
    ];
    const deleted = sEvent("evt_q_deleted", "customer.subscription.deleted", Q_C, sub("canceled", { canceled_at: Q_C, ended_at: Q_C, cancellation_details: { reason: "cancellation_requested" } }));
    for (const [label, events] of [["paid, then deleted", [...setUp, deleted]], ["deleted, then its payment", [deleted, ...setUp]]]) {
      const env = makeEnv();
      await deliverAll(env, events);
      assertKeeps(await licenseAnswer(env, "stripe", "sub_vg"), Q_E, label);
    }
  });
}

// ============================================================ Creem, both delivery orders

for (const [store, makeEnv] of ENVS) {
  test(`VG-100 control, Creem, ${store}: the documented dunning (expired, then canceled naming the reached period) ends access in either order`, async () => {
    assertEndedAt(await creemRun(makeEnv, [...CREEM.expired, CREEM.canceledDocumented]), K_C, "provider order");
    assertEndedAt(await creemRun(makeEnv, [CREEM.canceledDocumented, ...CREEM.expired]), K_C, "cancellation first");
  });

  test(`VG-100 control, Creem, ${store}: a cancellation naming a later period, processed after the expiry, ends access at the cancellation`, async () => {
    assertEndedAt(await creemRun(makeEnv, [...CREEM.expired, CREEM.canceledLaterPeriod]), K_C, "provider order");
  });

  test(`VG-100, Creem, ${store}: the same cancellation processed before the expiry must end access at the cancellation too`, async () => {
    // Wrong before the fix: 200 with a token to K_E2 (a period nobody paid for): the
    // snapshot's period is a floor, the record still read "active", and the
    // late expiry is refused after the terminal cancellation.
    assertEndedAt(await creemRun(makeEnv, [CREEM.canceledLaterPeriod, ...CREEM.expired]), K_C, "cancellation first");
  });

  test(`VG-100 control, Creem, ${store}: a retry paid before the cancellation keeps its month in all six orders`, async () => {
    const groups = { expired: CREEM.expired, retryPaid: CREEM.retryPaid, canceled: [CREEM.canceledLaterPeriod] };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await creemRun(makeEnv, order.flatMap((k) => groups[k])), K_E2, order.join(" > "));
    }
  });
}

// A Creem month paid at Q_B, paused two days in, resumed two days later,
// cancelled two days after that.
const Q_B = NOW - 10 * DAY;
const Q_E = Q_B + 31 * DAY;
const Q_C = Q_B + 6 * DAY;
const q = (status, edited, extra) => kSub(status, Q_B, Q_E, edited, { created_at: iso(Q_B), ...(extra || {}) });
const QUIET = {
  paid: kEvent("cevt_q_paid", "subscription.paid", Q_B, q("active", Q_B, {
    last_transaction_id: "tran_q", last_transaction: { id: "tran_q", amount: 1000, amount_paid: 1000, status: "paid" },
    last_transaction_date: iso(Q_B), next_transaction_date: iso(Q_E)
  })),
  paused: kEvent("cevt_q_paused", "subscription.paused", Q_B + 2 * DAY, q("paused", Q_B + 2 * DAY)),
  resumed: kEvent("cevt_q_resumed", "subscription.active", Q_B + 4 * DAY, q("active", Q_B + 4 * DAY)),
  canceled: kEvent("cevt_q_canceled", "subscription.canceled", Q_C, q("canceled", Q_C, { canceled_at: iso(Q_C) }))
};

// ============================================================ what dunning is not, and its ties
//
// A fix that ends the period of every subscription ever in dunning takes back
// periods that were paid for (the cross-check's C6, measured 0 of 4 on its
// first draft). These pin what clears dunning, and what is not dunning at all.

/** Stripe said the subscription is active again at S_PAID, with no invoice.paid processed (lost, or the invoice forgiven). */
const recoveredWithoutPayment = sEvent("evt_s_active_again", "customer.subscription.updated", S_PAID, sSub("active", S_E2));
/** The renewal's retry paid in the very second the renewal failed. */
const paidSameSecond = sEvent("evt_s_paid_tie", "invoice.paid", S_R, sInvoice("in_2", "pi_2", S_R, S_E2, "paid"));

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: past due, then active again with no payment processed, then deleted keeps the period, in all six orders`, async () => {
    // Wrong: dunning cleared only by money takes the month back (the order
    // that processes the deletion between the dunning and the recovery also
    // did before the fix); wrong too: the recovery processed after the
    // deletion is refused, and the period it would have kept stays ended.
    const groups = { dunning: STRIPE.dunning, recovered: [recoveredWithoutPayment], deleted: [STRIPE.deleted] };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await stripeRun(makeEnv, order.flatMap((k) => groups[k])), S_E2, order.join(" > "));
    }
  });

  test(`VG-100, Stripe, ${store}: an "active" from before the dunning does not clear it`, async () => {
    // The renewal's own snapshot, still active, rolled to the unpaid period
    // a second before the attempt failed. Wrong: any active clears dunning.
    const renewed = sEvent("evt_s_renewed", "customer.subscription.updated", S_R - 1, sSub("active", S_E2));
    assertEndedAt(await stripeRun(makeEnv, [STRIPE.deleted, renewed, ...STRIPE.dunning]), S_C, "deleted, renewal snapshot, dunning");
    assertEndedAt(await stripeRun(makeEnv, [renewed, ...STRIPE.dunning, STRIPE.deleted]), S_C, "provider order");
  });

  test(`VG-100, Stripe, ${store}: a payment in the same second as the failure clears it, in all six orders`, async () => {
    // Money taken is the stronger fact; a payment made before the deletion
    // restores its period anyway. Wrong ("paidAt > pastDueAt"): the orders
    // that see the dunning last end the paid month.
    const groups = { dunning: STRIPE.dunning, paid: [paidSameSecond], deleted: [STRIPE.deleted] };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await stripeRun(makeEnv, order.flatMap((k) => groups[k])), S_E2, order.join(" > "));
    }
  });

  test(`VG-100 control, Creem, ${store}: paused, resumed, then cancelled keeps the period paid for, in the provider order`, async () => {
    const env = makeEnv();
    await deliverAll(env, [QUIET.paid, QUIET.paused, QUIET.resumed, QUIET.canceled]);
    assertKeeps(await licenseAnswer(env, "creem", "csub_vg"), Q_E, "provider order");
  });

  test(`VG-124, Creem, ${store}: paused, resumed, then cancelled keeps the period paid for, in all six orders`, async () => {
    // Wrong before the fix (red team of it): the resume processed after the
    // cancellation was refused, and the cut the paused status made stayed:
    // 403 in the order paused > canceled > resumed. A pause leaves a dated
    // fact now, and Creem's `subscription.active` ("when a paused
    // subscription resumes") clears it in any order.
    const groups = { paused: [QUIET.paused], resumed: [QUIET.resumed], canceled: [QUIET.canceled] };
    for (const order of permutations(Object.keys(groups))) {
      const env = makeEnv();
      await deliverAll(env, [QUIET.paid, ...order.flatMap((k) => groups[k])]);
      assertKeeps(await licenseAnswer(env, "creem", "csub_vg"), Q_E, order.join(" > "));
    }
  });

  test(`VG-124, Creem, ${store}: paused and then cancelled ends at the cancellation in either order`, async () => {
    // What a cancellation while paused keeps is the operator's to decide
    // (VG-124). What is not is that the order decides it: in the provider's
    // order it ended at the cancellation, and processed first the
    // cancellation kept the period. Wrong before the fix: 200 to Q_E, cancellation first.
    for (const events of [[QUIET.paused, QUIET.canceled], [QUIET.canceled, QUIET.paused]]) {
      const env = makeEnv();
      await deliverAll(env, [QUIET.paid, ...events]);
      assertEndedAt(await licenseAnswer(env, "creem", "csub_vg"), Q_C, events.map((e) => e.eventType).join(" > "));
    }
  });
}

// What one latest dunning time could not tell (VG-122, a regression of
// VG-103 in this change, found by its red team): a decline on the open
// invoice after the deletion, processed BEFORE the deletion, was the latest
// dunning when the deletion arrived, and later than it, so it hid the failed
// renewal before it. On main the failed invoice set past_due, so this order
// ended access there. The facts are a log now, read up to the deletion.
for (const [store, makeEnv] of ENVS) {
  test(`VG-122, Stripe, ${store}: a decline after the deletion, processed before it, does not hide the failed renewal`, async () => {
    // Wrong before the log: 200 to S_E2.
    assertEndedAt(await stripeRun(makeEnv, [...STRIPE.invoiceFailedOnly, ...STRIPE.failedAfterDeletion, STRIPE.deleted]), S_C, "failed, declined after the deletion, deleted");
  });

  test(`VG-122 control, Stripe, ${store}: with the subscription's own past_due, the same order ends access at the deletion`, async () => {
    assertEndedAt(await stripeRun(makeEnv, [...STRIPE.dunning, ...STRIPE.failedAfterDeletion, STRIPE.deleted]), S_C, "dunning, declined after the deletion, deleted");
  });
}

// ============================================================ round 2: what VG-103 broke, and Creem's own dunning events
//
// Found by the red team of this fix. Since a paid invoice no longer says
// "active" (VG-103), a Stripe subscription whose own "active" was processed
// after its deletion kept the status that came before the payment: an
// incomplete first purchase, or a trial paused with no card and then paid.
// The deletion read it as unpaid and cut the period, and nothing gave it back:
// on main, every order of these kept the month paid for. Now a payment settles
// a pending record, an incomplete or paused subscription is a dated debt like
// dunning, and a payment or an "active" after it clears it in any order.

/** A Stripe run with no set-up of its own: the subscription is created by the events given. */
async function stripeFrom(makeEnv, events) {
  const env = makeEnv();
  await deliverAll(env, events);
  return licenseAnswer(env, STRIPE.provider, STRIPE.subscriptionId);
}

const deletedAt = (at, end) => sEvent("evt_s_deleted_at", "customer.subscription.deleted", at, sSub("canceled", end, { canceled_at: at, ended_at: at, cancellation_details: { reason: "cancellation_requested" } }));

// Incomplete: created at I_B needing the customer's action, paid a minute
// later (I_P), active then, cancelled by request two days in.
const I_B = NOW - 10 * DAY;
const I_P = I_B + 60;
const I_E = I_P + 30 * DAY;
const I_C = I_B + 2 * DAY;
const INCOMPLETE = {
  created: sEvent("evt_i_created", "customer.subscription.created", I_B, sSub("incomplete", I_E)),
  paid: sEvent("evt_i_paid", "invoice.paid", I_P, sInvoice("in_i1", "pi_i1", I_P, I_E, "paid")),
  active: sEvent("evt_i_active", "customer.subscription.updated", I_P, sSub("active", I_E)),
  deleted: deletedAt(I_C, I_E)
};
/** The first invoice paid by hand a day after the deletion: buys nothing. */
const INCOMPLETE_PAID_LATE = sEvent("evt_i_paid_late", "invoice.paid", I_C + DAY, sInvoice("in_i1", "pi_i1", I_P, I_E, "paid"));

// Paused: a trial to P_T that ended with no card (paused), resumed by paying
// at P_P, cancelled by request two days after.
const P_B = NOW - 20 * DAY;
const P_T = P_B + 7 * DAY;
const P_P = P_T + 2 * DAY;
const P_E = P_P + 30 * DAY;
const P_C = P_P + 2 * DAY;
const PAUSED = {
  trial: sEvent("evt_p_created", "customer.subscription.created", P_B, sSub("trialing", P_T)),
  paused: sEvent("evt_p_paused", "customer.subscription.updated", P_T, sSub("paused", P_T)),
  paid: sEvent("evt_p_paid", "invoice.paid", P_P, sInvoice("in_p2", "pi_p2", P_P, P_E, "paid")),
  active: sEvent("evt_p_active", "customer.subscription.updated", P_P, sSub("active", P_E)),
  deleted: deletedAt(P_C, P_E)
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-103, Stripe, ${store}: an incomplete first purchase, paid and then cancelled, keeps its month in all 24 orders`, async () => {
    // Wrong before round 2: 403 with the period ended at the cancellation, for
    // good, in the orders that process the deletion before the "active".
    const groups = { created: [INCOMPLETE.created], paid: [INCOMPLETE.paid], active: [INCOMPLETE.active], deleted: [INCOMPLETE.deleted] };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await stripeFrom(makeEnv, order.flatMap((k) => groups[k])), I_E, order.join(" > "));
    }
  });

  test(`VG-103 control, Stripe, ${store}: an incomplete subscription never paid, or paid only after its deletion, ends at the cancellation`, async () => {
    for (const events of [[INCOMPLETE.created, INCOMPLETE.deleted], [INCOMPLETE.created, INCOMPLETE.deleted, INCOMPLETE_PAID_LATE]]) {
      assertEndedAt(await stripeFrom(makeEnv, events), I_C, events.map((e) => e.id).join(" > "));
    }
  });

  test(`VG-100, Stripe, ${store}: an incomplete subscription never paid before its deletion ends at the cancellation in the other orders too`, async () => {
    // Wrong before round 2, and on main: 200 to I_E, a month never paid for.
    // Deletion first: it knew nothing yet, so it kept the period it named,
    // and the incomplete status was then refused after it. Incomplete is a
    // dated debt now, and one processed after the cancellation ends it there.
    // The first invoice paid a day after the deletion, processed before it:
    // on main it set "active"; now it settles the pending status but is no
    // payment before the cancellation, which reads the debt as open.
    for (const events of [
      [INCOMPLETE.deleted, INCOMPLETE.created],
      [INCOMPLETE.deleted, INCOMPLETE.created, INCOMPLETE_PAID_LATE],
      [INCOMPLETE.created, INCOMPLETE_PAID_LATE, INCOMPLETE.deleted]
    ]) {
      assertEndedAt(await stripeFrom(makeEnv, events), I_C, events.map((e) => e.id).join(" > "));
    }
  });

  test(`VG-103, Stripe, ${store}: a trial paused with no card, resumed by paying, then cancelled, keeps its month in all 24 orders`, async () => {
    // Wrong before round 2: 403 in the orders that process the deletion
    // before the "active" and after the pause.
    const groups = { paused: [PAUSED.paused], paid: [PAUSED.paid], active: [PAUSED.active], deleted: [PAUSED.deleted] };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await stripeFrom(makeEnv, [PAUSED.trial, ...order.flatMap((k) => groups[k])]), P_E, order.join(" > "));
    }
  });
}

// Creem's own dunning events. The worker did not handle them before round 2
// (they answered 200 `unhandled_event_type`), so a renewal that failed left
// no fact unless an expiry followed, and Creem's `subscription.unpaid`
// example has already rolled the period, so none does. A cancellation naming
// that period, whatever its order, kept a month nobody paid for.
const unpaidRolled = kEvent("cevt_vg_unpaid", "subscription.unpaid", K_E + 30, kSub("unpaid", K_E, K_E2, K_E + 30));
const pastDueEvent = kEvent("cevt_vg_past_due", "subscription.past_due", K_E + 420, kSub("past_due", K_B, K_E, K_E + 420));
const resumedAfterRetry = kEvent("cevt_vg_active_again", "subscription.active", K_PAID, kSub("active", K_E, K_E2, K_PAID));
const editedDuringRetry = kEvent("cevt_vg_edited", "subscription.update", K_PAID, kSub("active", K_B, K_E, K_PAID, { metadata: { seat: "2" } }));

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Creem, ${store}: Creem's documented unpaid shape, then cancelled, ends access at the cancellation in either order`, async () => {
    // Wrong before round 2: 200 with a token to K_E2, both orders.
    assertEndedAt(await creemRun(makeEnv, [unpaidRolled, CREEM.canceledLaterPeriod]), K_C, "provider order");
    assertEndedAt(await creemRun(makeEnv, [CREEM.canceledLaterPeriod, unpaidRolled]), K_C, "cancellation first");
  });

  test(`VG-100, Creem, ${store}: subscription.past_due, then a cancellation naming a later period, ends access at the cancellation in either order`, async () => {
    // Wrong before round 2: 200 with a token to K_E2, both orders.
    assertEndedAt(await creemRun(makeEnv, [pastDueEvent, CREEM.canceledLaterPeriod]), K_C, "provider order");
    assertEndedAt(await creemRun(makeEnv, [CREEM.canceledLaterPeriod, pastDueEvent]), K_C, "cancellation first");
  });

  test(`VG-100 control, Creem, ${store}: unpaid, then the retry paid and active again, then cancelled, keeps the month paid for in all 24 orders`, async () => {
    const groups = { unpaid: [unpaidRolled], paid: CREEM.retryPaid, active: [resumedAfterRetry], canceled: [CREEM.canceledLaterPeriod] };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await creemRun(makeEnv, order.flatMap((k) => groups[k])), K_E2, order.join(" > "));
    }
  });

  test(`VG-100, Creem, ${store}: a subscription.update that still reads active during the retry period does not clear the expiry, in all six orders`, async () => {
    // Creem's status "remains 'active' during retry period" and
    // subscription.update fires "without a change of status", so this
    // snapshot, later than the expiry, says nothing about the debt. Read as a
    // recovery it would keep K_E2, a month nobody paid for.
    const groups = { expired: CREEM.expired, edited: [editedDuringRetry], canceled: [CREEM.canceledLaterPeriod] };
    for (const order of permutations(Object.keys(groups))) {
      assertEndedAt(await creemRun(makeEnv, order.flatMap((k) => groups[k])), K_C, order.join(" > "));
    }
  });
}

// What a payment is for (VG-126, open, pre-existing): a payment clears a debt
// it was made after, whatever period it paid for. Stripe keeps a subscription
// past_due while the invoice that governs its status is open ("otherwise, the
// existing `past_due` or `unpaid` status"), so paying an OLDER open invoice
// while the latest stays unpaid reads here as paid up, and a cancellation
// after it keeps the unpaid period. Same on main (where that invoice set
// "active") in the provider's order. Since round 5 the same holds when the
// payment is processed after the deletion, where main ended access: a
// payment made before a deletion that clears every debt known gives back the
// deletion's own period (`periodRestoredBy`), found by the red team of round
// 5 in all 720 orders of a SEPA variant, where main kept it in 360. Closing
// it needs to know which period a payment and a debt are for, which risks the
// other direction (a payer cut off) when an invoice's period and the
// subscription's differ.
const O_R3 = NOW - 12 * DAY;
const O_R2 = O_R3 - 30 * DAY;
const O_B = O_R2 - 30 * DAY;
const O_E4 = O_R3 + 30 * DAY;
const O_PAID = O_R3 + 8 * DAY;
const O_C = O_R3 + 9 * DAY;
const OLDER = [
  sEvent("evt_o_created", "customer.subscription.created", O_B, sSub("active", O_R2)),
  sEvent("evt_o_paid1", "invoice.paid", O_B, sInvoice("in_o1", "pi_o1", O_B, O_R2, "paid")),
  sEvent("evt_o_rolled2", "customer.subscription.updated", O_R2, sSub("active", O_R3)),
  sEvent("evt_o_failed2", "invoice.payment_failed", O_R2 + 3600, sInvoice("in_o2", null, O_R2, O_R3, "open")),
  sEvent("evt_o_pastdue2", "customer.subscription.updated", O_R2 + 3600, sSub("past_due", O_R3)),
  sEvent("evt_o_rolled3", "customer.subscription.updated", O_R3, sSub("past_due", O_E4)),
  sEvent("evt_o_failed3", "invoice.payment_failed", O_R3 + 7 * DAY, sInvoice("in_o3", null, O_R3, O_E4, "open")),
  sEvent("evt_o_paid2", "invoice.paid", O_PAID, sInvoice("in_o2", "pi_o2", O_R2, O_R3, "paid")),
  deletedAt(O_C, O_E4)
];

for (const [store, makeEnv] of ENVS) {
  test(`VG-126, Stripe, ${store}: an older invoice paid while the latest stays open does not clear the debt the cancellation ends`, { todo: "VG-126 a payment clears any debt before it, whatever period it paid for" }, async () => {
    assertEndedAt(await stripeFrom(makeEnv, OLDER), O_C, "provider order");
  });

  test(`VG-126, Stripe, ${store}: the same payment processed after the deletion does not give the unpaid period back either`, { todo: "VG-126 since round 5's restore, in every order (main ended it when the payment came last)" }, async () => {
    const paid = OLDER.find((e) => e.id === "evt_o_paid2");
    assertEndedAt(await stripeFrom(makeEnv, [...OLDER.filter((e) => e !== paid), paid]), O_C, "the payment processed after the deletion");
  });

  test(`VG-126 control, Stripe, ${store}: without that payment the cancellation ends access`, async () => {
    assertEndedAt(await stripeFrom(makeEnv, OLDER.filter((e) => e.id !== "evt_o_paid2")), O_C, "provider order");
  });
}

// A long subscription: fourteen months renewed and paid, each a payment and
// an "active", more facts than the record keeps (the latest 12), then a
// renewal that fails and a deletion. Only the latest facts decide, so
// dropping the oldest must change nothing in either direction.
const L_B = NOW - (14 * 30 + 5) * DAY;
const L_R = L_B + 14 * 30 * DAY;
const L_E = L_R + 30 * DAY;
const L_C = L_R + 2 * DAY;
const L_RETRY = L_R + DAY;
const LONG_HISTORY = Array.from({ length: 14 }, (_, k) => {
  const start = L_B + k * 30 * DAY;
  return [
    sEvent(`evt_l_active_${k}`, k === 0 ? "customer.subscription.created" : "customer.subscription.updated", start, sSub("active", start + 30 * DAY)),
    sEvent(`evt_l_paid_${k}`, "invoice.paid", start + 60, sInvoice(`in_l${k}`, `pi_l${k}`, start, start + 30 * DAY, "paid"))
  ];
}).flat();
const LONG_FAILED = [
  sEvent("evt_l_past_due", "customer.subscription.updated", L_R + 3600, sSub("past_due", L_E)),
  sEvent("evt_l_failed", "invoice.payment_failed", L_R + 3600, sInvoice("in_l14", null, L_R, L_E, "open"))
];
const LONG_RECOVERED = [
  sEvent("evt_l_retry_paid", "invoice.paid", L_RETRY, sInvoice("in_l14", "pi_l14", L_R, L_E, "paid")),
  sEvent("evt_l_active_again", "customer.subscription.updated", L_RETRY, sSub("active", L_E))
];

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: fourteen paid months, then a failed renewal and a deletion, ends at the deletion in either order`, async () => {
    const deleted = deletedAt(L_C, L_E);
    assertEndedAt(await stripeFrom(makeEnv, [...LONG_HISTORY, ...LONG_FAILED, deleted]), L_C, "provider order");
    assertEndedAt(await stripeFrom(makeEnv, [...LONG_HISTORY, deleted, ...LONG_FAILED]), L_C, "deletion first");
  });

  test(`VG-100 control, Stripe, ${store}: the same history with the retry paid before the deletion keeps the month, in either order`, async () => {
    const deleted = deletedAt(L_C, L_E);
    assertKeeps(await stripeFrom(makeEnv, [...LONG_HISTORY, ...LONG_FAILED, ...LONG_RECOVERED, deleted]), L_E, "provider order");
    assertKeeps(await stripeFrom(makeEnv, [...LONG_HISTORY, deleted, ...LONG_RECOVERED, ...LONG_FAILED]), L_E, "deletion first, failure last");
  });
}

// A plan change whose charge failed (found by the red team of round 2). With
// `pending_if_incomplete` "Stripe creates a pending update, which applies
// only if the payment eventually succeeds", and the subscription stays
// active and paid up; with the default `allow_incomplete` it is "past_due".
// Logging every failed invoice as a debt cut the paid month of a subscriber
// who then cancelled by request, in every order. Only a first or renewal
// invoice says the subscription owes; the subscription's own event says what
// a plan change's failure did.
const U_AT = S_R + 2 * DAY;
const U_C = U_AT + 600;
const U_HISTORY = [
  sEvent("evt_u_renew", "customer.subscription.updated", S_R, sSub("active", S_E2)),
  sEvent("evt_u_paid2", "invoice.paid", S_R + 3600, sInvoice("in_u2", "pi_u2", S_R, S_E2, "paid"))
];
const U_FAILED = sEvent("evt_u_failed", "invoice.payment_failed", U_AT, { ...sInvoice("in_u_up", null, U_AT, S_E2, "open"), billing_reason: "subscription_update" });
const U_PENDING = sEvent("evt_u_pending", "customer.subscription.updated", U_AT, sSub("active", S_E2, { pending_update: { expires_at: U_AT + 82800 } }));
const U_PAST_DUE = sEvent("evt_u_past_due", "customer.subscription.updated", U_AT, sSub("past_due", S_E2));
const U_DELETED = sEvent("evt_u_deleted", "customer.subscription.deleted", U_C, sSub("canceled", S_E2, { canceled_at: U_C, ended_at: U_C, cancellation_details: { reason: "cancellation_requested" } }));
const U_RENEWAL_FAILED = sEvent("evt_u_cycle_failed", "invoice.payment_failed", S_R + 3600, { ...sInvoice("in_u2", null, S_R, S_E2, "open"), billing_reason: "subscription_cycle" });

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: a paid-up subscriber whose plan change failed (a pending update) keeps the paid month when cancelling, in all six orders`, async () => {
    const groups = { failed: [U_FAILED], pending: [U_PENDING], deleted: [U_DELETED] };
    for (const order of permutations(Object.keys(groups))) {
      // Wrong in round 2: 403 at the cancellation in every order.
      assertKeeps(await stripeRun(makeEnv, [...U_HISTORY, ...order.flatMap((k) => groups[k])]), S_E2, order.join(" > "));
    }
  });

  test(`VG-100, Stripe, ${store}: the same plan change with the default allow_incomplete (past due) ends at the cancellation, in all six orders`, async () => {
    const groups = { failed: [U_FAILED], pastDue: [U_PAST_DUE], deleted: [U_DELETED] };
    for (const order of permutations(Object.keys(groups))) {
      assertEndedAt(await stripeRun(makeEnv, [...U_HISTORY, ...order.flatMap((k) => groups[k])]), U_C, order.join(" > "));
    }
  });

  test(`VG-100 control, Stripe, ${store}: a renewal's invoice that failed, heard alone, still ends the period at the cancellation`, async () => {
    const paidFirstMonth = U_HISTORY.slice(0, 1);
    // "subscription" is the reason Stripe gave every subscription invoice
    // before May 2018, renewals included; none is the shape of older payloads.
    for (const reason of ["subscription_cycle", "subscription", undefined]) {
      const failed = { ...U_RENEWAL_FAILED, data: { object: { ...U_RENEWAL_FAILED.data.object, billing_reason: reason } } };
      assertEndedAt(await stripeRun(makeEnv, [...paidFirstMonth, failed, U_DELETED]), U_C, `billing_reason ${reason}`);
    }
  });
}

// A first payment by a delayed method (SEPA) that failed, heard only through
// its invoice (`billing_reason` subscription_create): Stripe made the
// subscription active at once, and its own past_due has not been processed.
// Cancelled by request a day later, it was never paid for.
const X_B = NOW - 8 * DAY;
const X_F = X_B + 4 * DAY;
const X_C = X_F + DAY;
const X_E = X_B + 30 * DAY;
const X_CREATED = sEvent("evt_x_created", "customer.subscription.created", X_B, sSub("active", X_E));
const X_FAILED = sEvent("evt_x_failed", "invoice.payment_failed", X_F, { ...sInvoice("in_x1", null, X_B, X_E, "open"), billing_reason: "subscription_create" });

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: a first invoice that failed, heard alone, ends the never-paid period at the cancellation in either order`, async () => {
    const deleted = deletedAt(X_C, X_E);
    assertEndedAt(await stripeFrom(makeEnv, [X_CREATED, X_FAILED, deleted]), X_C, "provider order");
    assertEndedAt(await stripeFrom(makeEnv, [X_CREATED, deleted, X_FAILED]), X_C, "deletion first");
  });
}

// A plan change while past due (found by the red team of round 3). The
// monthly renewal failed; the customer switches to yearly in the portal, and
// the switch's invoice fails too: "the subscription change request succeeds
// and the subscription transitions to `past_due`" (Stripe, change-price),
// with a year's period. The customer then pays only the older renewal
// invoice; the switch's invoice, the most recent, stays open, so the
// subscription stays past due and sends no event when that invoice fails
// again. Cancelled by request, it never paid for the year, nor cleared what
// it owed. Round 3 took a plan change's failure for no debt at all, so the
// payment of the older invoice cleared everything and the cancellation kept
// the unpaid year (357 days) in half the orders. Main ended it at the
// cancellation in the provider order, and kept the year or the month in 16
// of the 24 orders.
const W_T1 = NOW - 8 * DAY;
const W_YE = W_T1 + 365 * DAY;
const W_T2 = NOW - 6 * DAY;
const W_T3 = NOW - 4 * DAY;
const W_C = NOW - DAY;
const wYearly = (status, extra) => sSub(status, W_YE, { items: { data: [{ id: "si_vg", price: { id: "price_y", recurring: { interval: "year", interval_count: 1 } }, current_period_end: W_YE }] }, ...(extra || {}) });
const wInvoice = (id, type, created, pi) => sEvent(id, type, created, {
  ...sInvoice("in_w2", pi, W_T1, W_YE, pi ? "paid" : "open"), billing_reason: "subscription_update",
  lines: { data: [{ period: { start: W_T1, end: W_YE }, price: { id: "price_y" } }] }
});
const W_HISTORY = [
  sEvent("evt_w_renew_pd", "customer.subscription.updated", S_R + 3600, sSub("past_due", S_E2)),
  sEvent("evt_w_i1_failed", "invoice.payment_failed", S_R + 3600, { ...sInvoice("in_w1", null, S_R, S_E2, "open"), billing_reason: "subscription_cycle" })
];
const W_GROUPS = {
  switch: [sEvent("evt_w_switch", "customer.subscription.updated", W_T1, wYearly("past_due")), wInvoice("evt_w_i2_failed", "invoice.payment_failed", W_T1, null)],
  i1Paid: [sEvent("evt_w_i1_paid", "invoice.paid", W_T2, { ...sInvoice("in_w1", "pi_w1", S_R, S_E2, "paid"), billing_reason: "subscription_cycle" })],
  i2Retry: [wInvoice("evt_w_i2_retry", "invoice.payment_failed", W_T3, null)],
  deleted: [sEvent("evt_w_deleted", "customer.subscription.deleted", W_C, wYearly("canceled", { canceled_at: W_C, ended_at: W_C, cancellation_details: { reason: "cancellation_requested" } }))]
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: a plan change that failed while past due, its retry failed after an older invoice was paid, then cancelled, ends at the cancellation in all 24 orders`, async () => {
    for (const order of permutations(Object.keys(W_GROUPS))) {
      // Wrong in round 3: 200 to the unpaid year's end (357 days) or to the
      // older invoice's month, in every order.
      assertEndedAt(await stripeRun(makeEnv, [...W_HISTORY, ...order.flatMap((k) => W_GROUPS[k])]), W_C, order.join(" > "));
    }
  });

  test(`VG-100 control, Stripe, ${store}: the same plan change whose retry is paid keeps the year when cancelled, in all 24 orders`, async () => {
    const groups = { ...W_GROUPS, i2Retry: [wInvoice("evt_w_i2_paid", "invoice.paid", W_T3, "pi_w2")] };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await stripeRun(makeEnv, [...W_HISTORY, ...order.flatMap((k) => groups[k])]), W_YE, order.join(" > "));
    }
  });
}

// The guard on that rule: a failed plan change counts as a debt only while
// the subscription owes. One that recovered from a failed renewal (the retry
// paid and the subscription active again) and whose plan change then failed
// with a pending update is paid up, and keeps its month when cancelled.
const V_AT = S_PAID + 3600;
const V_C = V_AT + 600;
const V_GROUPS = {
  recovered: STRIPE.retryPaid,
  failed: [sEvent("evt_v_failed", "invoice.payment_failed", V_AT, { ...sInvoice("in_v_up", null, V_AT, S_E2, "open"), billing_reason: "subscription_update" })],
  pending: [sEvent("evt_v_pending", "customer.subscription.updated", V_AT, sSub("active", S_E2, { pending_update: { expires_at: V_AT + 82800 } }))],
  deleted: [sEvent("evt_v_deleted", "customer.subscription.deleted", V_C, sSub("canceled", S_E2, { canceled_at: V_C, ended_at: V_C, cancellation_details: { reason: "cancellation_requested" } }))]
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: a renewal recovered, then a plan change that failed with a pending update, keeps the paid month when cancelled, in all 24 orders`, async () => {
    for (const order of permutations(Object.keys(V_GROUPS))) {
      // Wrong on main: 403 at the cancellation in 5 of the 24 orders, where
      // the plan change's failed invoice set past_due and the deletion read
      // it. Round 3 kept the month in every order; this pins that a return
      // to active ends owing (`owingAt`).
      assertKeeps(await stripeRun(makeEnv, [...STRIPE.dunning, ...order.flatMap((k) => V_GROUPS[k])]), S_E2, order.join(" > "));
    }
  });
}

// The same guard with the log full. The recovered subscriber's plan change
// fails again and again with no subscription event (twelve attempts): each
// failure owes only while the subscription owes, and its return to active
// after the failed renewal says it does not. The log keeps its latest twelve
// facts, so it keeps that return to active as well as the debt before it
// (`keptFacts`), or the failures would read as debts and the cancellation
// would take the paid month.
const V_FAILURES = Array.from({ length: 12 }, (_, k) => sEvent(`evt_v_failed_${k}`, "invoice.payment_failed", V_AT + 600 * k, { ...sInvoice("in_v_up", null, V_AT, S_E2, "open"), billing_reason: "subscription_update" }));
const V_LATE_C = V_AT + 600 * 12 + 60;
const V_LATE_DELETED = sEvent("evt_v_deleted_late", "customer.subscription.deleted", V_LATE_C, sSub("canceled", S_E2, { canceled_at: V_LATE_C, ended_at: V_LATE_C, cancellation_details: { reason: "cancellation_requested" } }));

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: a renewal recovered, then a plan change failing twelve times with no event, keeps the paid month when cancelled, in all 6 orders`, async () => {
    const groups = { recovered: V_GROUPS.recovered, failed: V_FAILURES, deleted: [V_LATE_DELETED] };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await stripeRun(makeEnv, [...STRIPE.dunning, ...order.flatMap((k) => groups[k])]), S_E2, order.join(" > "));
    }
  });
}

// The same rule on the KV store's `paid:` key. A retry paid before the
// deletion and processed after it gives the month back; a worker that read
// the record before that payment then writes its older copy last, without the
// payment's fact. The read restores the month from the key, and must count
// the key's payment when it asks whether a debt was still open at the
// deletion, or the copy's own facts (the debt, and no payment) cut it again.
test("VG-100 control, Stripe, KV: a retry paid before the deletion, processed after it, keeps the month when an older copy of the record is written last", async () => {
  const env = createTestEnv();
  await deliverAll(env, [...STRIPE.setUp, ...STRIPE.dunning, STRIPE.deleted]);
  const beforePayment = new Map(env.ENTITLEMENTS.store);
  await deliverAll(env, STRIPE.retryPaid.slice(0, 1));
  await deliverAll(staleEnv(env, beforePayment), [RENEWAL_SNAPSHOT]);
  const id = await getLicenseIdForSubscription(env.ENTITLEMENTS, "stripe", "sub_vg");
  const written = JSON.parse(await env.ENTITLEMENTS.get(`lic:${id}`));
  assert.equal((written.dunningFacts || []).some(([t, kind]) => kind === "paid" && t === S_PAID), false, "precondition: the record written last lost the payment's fact");
  assertKeeps(await licenseAnswer(env, STRIPE.provider, STRIPE.subscriptionId), S_E2, "deleted, retry paid, older copy written last");
});

// ------------------------------------------------------------------ round 5

// A card checkout (found by the red team of round 4). Stripe creates the
// subscription `incomplete`, charges the card and makes it active in the same
// second, and the checkout completes a second later (README "Same-second
// events"; router.test.mjs). That debt is no debt: a payment in its own
// second ends it. The customer then changes plan with
// `pending_if_incomplete`; the change's invoice fails ("Stripe creates a
// pending update, which applies only if the payment eventually succeeds"),
// its `customer.subscription.updated` still says active, and the customer
// cancels at once. Paid up, the subscriber keeps the period paid for at
// every step after the cancellation, in every order, monthly or yearly, and
// when the pending update's own event is never heard. Round 4 read the first
// period as owing until some event said active after it, so the failed plan
// change was a debt: 403 at the cancellation in 2 of the 6 orders until the
// pending update's event arrived, and for good without it. Main cut it for
// good in 2 of the 6 orders, and in one of the two without that event;
// round 3 kept it in every order.
const CC_T0 = NOW - 10 * DAY;
const CC_U = CC_T0 + 5 * DAY;
const CC_C = CC_U + 120;
const ccPlan = (yearly) => (yearly
  ? { price: { id: "price_y", recurring: { interval: "year", interval_count: 1 } }, end: CC_T0 + 365 * DAY }
  : { price: { id: "price_m", recurring: { interval: "month", interval_count: 1 } }, end: CC_T0 + 30 * DAY });
const ccSub = (plan, status, extra) => ({ id: "sub_vg", object: "subscription", customer: "cus_vg", status, collection_method: "charge_automatically", items: { data: [{ id: "si_vg", price: plan.price, current_period_end: plan.end }] }, ...(extra || {}) });
const ccInvoice = (id, pi, start, end, reason, price) => ({ id, object: "invoice", billing_reason: reason, subscription: "sub_vg", customer: "cus_vg", ...(pi ? { payment_intent: pi } : {}), lines: { data: [{ period: { start, end }, price: { id: price } }] } });
function cardCheckout(yearly) {
  const plan = ccPlan(yearly);
  return {
    plan,
    paid: [
      sEvent("evt_cc_created", "customer.subscription.created", CC_T0, ccSub(plan, "incomplete")),
      sEvent("evt_cc_paid", "invoice.paid", CC_T0, ccInvoice("in_cc0", "pi_cc0", CC_T0, plan.end, "subscription_create", plan.price.id)),
      sEvent("evt_cc_active", "customer.subscription.updated", CC_T0, ccSub(plan, "active")),
      sEvent("evt_cc_cs", "checkout.session.completed", CC_T0 + 1, { id: "cs_vg", object: "checkout.session", mode: "subscription", status: "complete", customer: "cus_vg", subscription: "sub_vg", payment_status: "paid" })
    ],
    failed: sEvent("evt_cc_up_failed", "invoice.payment_failed", CC_U, ccInvoice("in_cc_up", null, CC_U, CC_U + 365 * DAY, "subscription_update", "price_y")),
    pending: sEvent("evt_cc_pending", "customer.subscription.updated", CC_U, ccSub(plan, "active", { pending_update: { expires_at: CC_U + 82800 } })),
    deleted: sEvent("evt_cc_deleted", "customer.subscription.deleted", CC_C, ccSub(plan, "canceled", { canceled_at: CC_C, ended_at: CC_C, cancellation_details: { reason: "cancellation_requested" } }))
  };
}

for (const [store, makeEnv] of ENVS) {
  for (const yearly of [false, true]) {
    const plan = yearly ? "yearly" : "monthly";
    test(`VG-100, Stripe, ${store}: a ${plan} card checkout, a plan change that failed with a pending update, then cancelled at once, keeps the paid period at every step of all 6 orders`, async () => {
      const cc = cardCheckout(yearly);
      for (const order of permutations([cc.failed, cc.pending, cc.deleted])) {
        const env = makeEnv();
        await deliverAll(env, cc.paid);
        for (const [i, event] of order.entries()) {
          await deliverAll(env, [event]);
          if (order.slice(0, i + 1).includes(cc.deleted)) {
            assertKeeps(await licenseAnswer(env, "stripe", "sub_vg"), cc.plan.end, `${order.map((e) => e.id).join(" > ")}, after ${event.id}`);
          }
        }
      }
    });

    test(`VG-100, Stripe, ${store}: the same ${plan} checkout whose pending update is never heard keeps the paid period in either order`, async () => {
      const cc = cardCheckout(yearly);
      for (const order of permutations([cc.failed, cc.deleted])) {
        const env = makeEnv();
        await deliverAll(env, [...cc.paid, ...order]);
        // Wrong in round 4: 403 at the cancellation in both orders, for good.
        assertKeeps(await licenseAnswer(env, "stripe", "sub_vg"), cc.plan.end, order.map((e) => e.id).join(" > "));
      }
    });

    test(`VG-100, Stripe, ${store}: the same ${plan} checkout, the plan change failing 11 and 12 times with no event, keeps the paid period in either order`, async () => {
      // Found by the red team of round 5: "If payment fails again, the
      // pending_update hash remains on the subscription with the original
      // expiration date and no changes are applied" (Stripe), so each retry
      // is one more fact and no subscription event. Past eleven of them the
      // log's latest twelve no longer held the payment in the checkout's own
      // second, while its debt stayed pinned: the first period read as owing,
      // every failure as a debt, and the cancellation took the paid period
      // (403) in both orders, on round 5; `main` in one order, round 4 in the
      // other.
      const cc = cardCheckout(yearly);
      for (const n of [11, 12]) {
        const failures = Array.from({ length: n }, (_, k) => ({ ...cc.failed, id: `evt_cc_up_failed_${k}`, created: CC_U + 600 * k }));
        const at = CC_U + 600 * n + 60;
        const deleted = { ...cc.deleted, created: at, data: { object: { ...cc.deleted.data.object, canceled_at: at, ended_at: at } } };
        for (const order of [[...failures, deleted], [deleted, ...failures]]) {
          const env = makeEnv();
          await deliverAll(env, [...cc.paid, ...order]);
          assertKeeps(await licenseAnswer(env, "stripe", "sub_vg"), cc.plan.end, order[0] === deleted ? `deleted > ${n} failures` : `${n} failures > deleted`);
        }
      }
    });
  }
}

// The same card checkout, declined and paid at once, a month earlier: it has
// renewed and month two is paid, and then the plan change fails 11 or 12
// times with no event and the customer cancels. Paid up, the subscriber
// keeps month two. Found by round 8's mutation run: with the payment that
// bought the period now kept for its own sake (`firstPaidBy`), the payment in
// the debt's own second was kept only for the checkout's month; once the
// renewal's payment became the period's, it rolled out of the log, the
// checkout's debt stood again until some event said active after it, and
// while the renewal's `customer.subscription.updated` was still on its way
// every failure read as a debt and the cancellation took the paid month two
// (403). Stripe "doesn't guarantee delivery of events in the order in which
// they're generated", so that event can come last.
const RC_T0 = NOW - 40 * DAY;
const RC_R = RC_T0 + 30 * DAY;
const RC_E2 = RC_R + 30 * DAY;
const RC_U = RC_R + 2 * DAY;
function renewedCardCheckout(n) {
  const month = { price: { id: "price_m", recurring: { interval: "month", interval_count: 1 } } };
  const sub = (status, end, extra) => ({ id: "sub_vg", object: "subscription", customer: "cus_vg", status, collection_method: "charge_automatically", items: { data: [{ id: "si_vg", price: month.price, current_period_end: end }] }, ...(extra || {}) });
  const at = RC_U + 600 * n + 60;
  return {
    paid: [
      sEvent("evt_rc_created", "customer.subscription.created", RC_T0, sub("incomplete", RC_R)),
      sEvent("evt_rc_paid", "invoice.paid", RC_T0, ccInvoice("in_rc0", "pi_rc0", RC_T0, RC_R, "subscription_create", "price_m")),
      sEvent("evt_rc_active", "customer.subscription.updated", RC_T0, sub("active", RC_R)),
      sEvent("evt_rc_cs", "checkout.session.completed", RC_T0 + 1, { id: "cs_rc", object: "checkout.session", mode: "subscription", status: "complete", customer: "cus_vg", subscription: "sub_vg", payment_status: "paid" })
    ],
    groups: {
      renewalPaid: [sEvent("evt_rc_renewal_paid", "invoice.paid", RC_R, ccInvoice("in_rc1", "pi_rc1", RC_R, RC_E2, "subscription_cycle", "price_m"))],
      renewalActive: [sEvent("evt_rc_renewal_active", "customer.subscription.updated", RC_R, sub("active", RC_E2))],
      failures: Array.from({ length: n }, (_, k) => sEvent(`evt_rc_up_failed_${k}`, "invoice.payment_failed", RC_U + 600 * k, ccInvoice("in_rc_up", null, RC_U, RC_U + 365 * DAY, "subscription_update", "price_y"))),
      deleted: [sEvent("evt_rc_deleted", "customer.subscription.deleted", at, sub("canceled", RC_E2, { canceled_at: at, ended_at: at, cancellation_details: { reason: "cancellation_requested" } }))]
    }
  };
}

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: the same card checkout renewed and month two paid, then the plan change failing 11 and 12 times with no event, keeps month two at every step of all 24 orders`, async () => {
    for (const n of [11, 12]) {
      const run = renewedCardCheckout(n);
      for (const order of permutations(Object.keys(run.groups))) {
        const env = makeEnv();
        await deliverAll(env, run.paid);
        for (const [i, name] of order.entries()) {
          await deliverAll(env, run.groups[name]);
          const seen = order.slice(0, i + 1);
          if (seen.includes("deleted") && seen.includes("renewalPaid")) {
            // Wrong with the payment in the debt's own second not kept: 403
            // until the renewal's own event is processed.
            assertKeeps(await licenseAnswer(env, "stripe", "sub_vg"), RC_E2, `${n} failures, ${order.join(" > ")}, after ${name}`);
          }
        }
      }
    }
  });
}

// The same monthly card checkout (pi_cc0) switched to yearly, and the
// switch's invoice paid (pi_cc_up), at once or by hand after it failed with
// a pending update or past due; the merchant then refunds month one in full, and the
// customer cancels. The year was bought by the switch's payment and stays,
// as in the provider's order. Found by the red team of round 5: processed
// before the switch's payment, the refund of month one ended the period the
// record held, its year included, and with the deletion processed before
// that payment too, nothing gave the year back: 403 at the refund. Main and
// round 4 kept the year in some of those orders only because they read the
// failed switch as a debt and left the deletion's year for a payment to
// restore. A refund ends only what its payment bought
// (`periodRunsPastPayment`).
const CC_SWITCH_PAID = CC_U + 1800;
const CC_REFUNDED = CC_U + 3600;
const CC_ENDED = CC_U + 7200;
const CC_YEAR = { price: { id: "price_y", recurring: { interval: "year", interval_count: 1 } }, end: CC_U + 365 * DAY };
const ccRefund = (pi, chargedAt) => sEvent(`evt_cc_refund_${pi}`, "charge.refunded", CC_REFUNDED, {
  id: `ch_${pi}`, object: "charge", payment_intent: pi, customer: "cus_vg", created: chargedAt, refunded: true, amount: 1990, amount_refunded: 1990
});
const ccEnded = (plan) => sEvent("evt_cc_ended", "customer.subscription.deleted", CC_ENDED, ccSub(plan, "canceled", { canceled_at: CC_ENDED, ended_at: CC_ENDED, cancellation_details: { reason: "cancellation_requested" } }));
/** The switch failed first: with a pending update, or applied and past due (`allow_incomplete`). */
const ccSwitchFailed = (cc, how) => (how === "pending" ? [cc.failed, cc.pending] : [cc.failed, sEvent("evt_cc_up_pd", "customer.subscription.updated", CC_U, ccSub(CC_YEAR, "past_due"))]);
function cardSwitch(failedFirst, refunded) {
  const cc = cardCheckout(false);
  return {
    paid: cc.paid,
    groups: {
      ...(failedFirst ? { switchFailed: ccSwitchFailed(cc, failedFirst) } : {}),
      switchInvoice: [sEvent("evt_cc_up_paid", "invoice.paid", CC_SWITCH_PAID, ccInvoice("in_cc_up", "pi_cc_up", CC_U, CC_YEAR.end, "subscription_update", "price_y"))],
      switchActive: [sEvent("evt_cc_up_active", "customer.subscription.updated", CC_SWITCH_PAID, ccSub(CC_YEAR, "active"))],
      refund: [refunded === "switch" ? ccRefund("pi_cc_up", CC_SWITCH_PAID) : ccRefund("pi_cc0", CC_T0)],
      deleted: [ccEnded(CC_YEAR)]
    }
  };
}

/** Each order in turn; a refund of a payment not yet heard of is refused and retried after the rest, as Stripe retries it. */
async function cardSwitchRun(makeEnv, run, order) {
  const env = makeEnv();
  await deliverAll(env, run.paid);
  const retried = [];
  for (const event of order.flatMap((k) => run.groups[k])) {
    const a = await deliver(env, event);
    if (a.status === 500 && a.body.reason === "unknown_license" && event.type === "charge.refunded") {
      retried.push(event);
    } else {
      assert.equal(a.status, 200, `${event.type} ${event.id} answered ${a.status} ${JSON.stringify(a.body)}`);
    }
  }
  await deliverAll(env, retried);
  return licenseAnswer(env, "stripe", "sub_vg");
}

for (const [store, makeEnv] of ENVS) {
  for (const failedFirst of [false, "pending", "past due"]) {
    const how = failedFirst ? `after it failed (${failedFirst === "pending" ? "a pending update" : "past due"}) and was paid by hand` : "at once";
    test(`VG-100, Stripe, ${store}: a monthly card checkout switched to yearly and paid ${how}, month one refunded, then cancelled, keeps the year in every order`, async () => {
      const run = cardSwitch(failedFirst, "month one");
      for (const order of permutations(Object.keys(run.groups))) {
        assertKeeps(await cardSwitchRun(makeEnv, run, order), CC_YEAR.end, order.join(" > "));
      }
    });
  }

  test(`VG-100, Stripe, ${store}: control, the same switch paid at once with its own payment refunded instead ends at the refund in all 24 orders`, async () => {
    const run = cardSwitch(false, "switch");
    for (const order of permutations(Object.keys(run.groups))) {
      assertEndedAt(await cardSwitchRun(makeEnv, run, order), CC_REFUNDED, order.join(" > "));
    }
  });

  test(`VG-100, Stripe, ${store}: control, a refund of month one while the switch is past due and unpaid ends access in either order (402, a retry may still be paid)`, async () => {
    // Nobody paid for the year the switch applied: with a debt open at the
    // refund, the refund ends the period as before (`refundLeavesPeriod`).
    const cc = cardCheckout(false);
    for (const order of permutations([ccSwitchFailed(cc, "past due"), [ccRefund("pi_cc0", CC_T0)]])) {
      const env = makeEnv();
      await deliverAll(env, [...cc.paid, ...order.flat()]);
      const o = await licenseAnswer(env, "stripe", "sub_vg");
      const label = `${order.map((g) => g[0].id).join(" > ")}: ${describe(o)}`;
      assert.equal(o.status, 402, label);
      assert.equal(o.reason, "suspended", label);
      assert.ok(o.record.periodEnd <= CC_REFUNDED, label);
    }
  });

  test(`VG-100, Stripe, ${store}: control, the same switch never paid, month one refunded, then cancelled on the month, ends at the refund in all 6 orders`, async () => {
    const cc = cardCheckout(false);
    const groups = { switchFailed: [cc.failed, cc.pending], refund: [ccRefund("pi_cc0", CC_T0)], deleted: [ccEnded(cc.plan)] };
    for (const order of permutations(Object.keys(groups))) {
      assertEndedAt(await cardSwitchRun(makeEnv, { paid: cc.paid, groups }, order), CC_REFUNDED, order.join(" > "));
    }
  });
}

// Two payments made before the deletion (found by the red team of round 4).
// Renewal A [R1, R2] failed and was left open; renewal B [R2, R3] was charged
// and paid, so the subscription is active again ("pay the most recent
// non-voided invoice"); A is tried by hand and declined, then paid by hand;
// the customer then cancels at once, inside B's month. Every invoice was paid
// before the cancellation, so the subscriber keeps B's month (R3), as in the
// provider's order on main. Processed after the deletion, B's payment is
// rightly refused while A's decline is still an open debt; A's payment then
// clears it but names only A's older month. Round 4 never looked at B's
// payment again: 403 at the cancellation in 6 of the 24 orders (main: 2,
// round 3: 4). Without A's payment before the deletion it was not paid up,
// and ends at the cancellation in every order, as in the provider's order on
// main (main kept the month in 4 of the 6 orders with A never paid, and in
// 22 of the 24 with A paid only after the deletion).
const CY_R0 = NOW - 65 * DAY;
const CY_R1 = NOW - 35 * DAY;
const CY_R2 = NOW - 5 * DAY;
const CY_R3 = NOW + 25 * DAY;
const CY_DECLINED = NOW - 3 * DAY;
const CY_A_PAID = NOW - 2 * DAY;
const CY_C = NOW - DAY;
const cyInvoice = (id, pi, start, end) => ({ ...sInvoice(id, pi, start, end, pi ? "paid" : "open"), billing_reason: "subscription_cycle" });
const CY_HISTORY = [
  sEvent("evt_cy_created", "customer.subscription.created", CY_R0, sSub("active", CY_R1)),
  sEvent("evt_cy_paid0", "invoice.paid", CY_R0, { ...sInvoice("in_cy0", "pi_cy0", CY_R0, CY_R1, "paid"), billing_reason: "subscription_create" }),
  sEvent("evt_cy_a_pd", "customer.subscription.updated", CY_R1, sSub("past_due", CY_R2)),
  sEvent("evt_cy_a_failed", "invoice.payment_failed", CY_R1, cyInvoice("in_cy_a", null, CY_R1, CY_R2))
];
const CY_GROUPS = {
  bPaid: [
    sEvent("evt_cy_b_active", "customer.subscription.updated", CY_R2, sSub("active", CY_R3)),
    sEvent("evt_cy_b_paid", "invoice.paid", CY_R2, cyInvoice("in_cy_b", "pi_cy_b", CY_R2, CY_R3))
  ],
  aDeclined: [sEvent("evt_cy_a_declined", "invoice.payment_failed", CY_DECLINED, cyInvoice("in_cy_a", null, CY_R1, CY_R2))],
  aPaid: [sEvent("evt_cy_a_paid", "invoice.paid", CY_A_PAID, cyInvoice("in_cy_a", "pi_cy_a", CY_R1, CY_R2))],
  deleted: [sEvent("evt_cy_deleted", "customer.subscription.deleted", CY_C, sSub("canceled", CY_R3, { canceled_at: CY_C, ended_at: CY_C, cancellation_details: { reason: "cancellation_requested" } }))]
};
/** A full refund of one of the cycle's charges, processed after everything else. */
const cyRefund = (pi, chargedAt) => sEvent(`evt_cy_refund_${pi}`, "charge.refunded", NOW - 3600, {
  id: `ch_${pi}`, object: "charge", payment_intent: pi, customer: "cus_vg", created: chargedAt, refunded: true, amount: 1990, amount_refunded: 1990
});

async function cycleRun(makeEnv, order, groups, after) {
  const env = makeEnv();
  await deliverAll(env, [...CY_HISTORY, ...order.flatMap((k) => groups[k]), ...(after || [])]);
  return licenseAnswer(env, "stripe", "sub_vg");
}

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: a later renewal paid, then an older one declined and paid, then cancelled, keeps the later month in all 24 orders`, async () => {
    for (const order of permutations(Object.keys(CY_GROUPS))) {
      assertKeeps(await cycleRun(makeEnv, order, CY_GROUPS), CY_R3, order.join(" > "));
    }
  });

  test(`VG-100, Stripe, ${store}: the same history with the older renewal never paid ends at the cancellation in all 6 orders`, async () => {
    const { aPaid, ...groups } = CY_GROUPS;
    for (const order of permutations(Object.keys(groups))) {
      assertEndedAt(await cycleRun(makeEnv, order, groups), CY_C, order.join(" > "));
    }
  });

  test(`VG-100, Stripe, ${store}: the same history with the older renewal paid only after the deletion ends at the cancellation in all 24 orders`, async () => {
    const groups = { ...CY_GROUPS, aPaid: [sEvent("evt_cy_a_paid_late", "invoice.paid", CY_C + 3600, cyInvoice("in_cy_a", "pi_cy_a", CY_R1, CY_R2))] };
    for (const order of permutations(Object.keys(groups))) {
      assertEndedAt(await cycleRun(makeEnv, order, groups), CY_C, order.join(" > "));
    }
  });

  test(`VG-100, Stripe, ${store}: the later renewal paid only after the deletion keeps the period the cancellation had, as in the provider's order, in all 24 orders`, async () => {
    // At the deletion no debt was open: the older renewal had been declined
    // and paid, and the later one had failed nothing. The cancellation keeps
    // the period it was sent with, as it does in the provider's order, and B's
    // money after it changes nothing. When the deletion is processed before A's
    // payment, the payment clears the debt it was cut for and gives that
    // period back (`periodRestoredBy`). Round 4, round 3 and main each ended
    // it at the cancellation in 8 of the 24 orders.
    const groups = {
      ...CY_GROUPS,
      bPaid: [
        sEvent("evt_cy_b_active_late", "customer.subscription.updated", CY_C + 3600, sSub("active", CY_R3)),
        sEvent("evt_cy_b_paid_late", "invoice.paid", CY_C + 3600, cyInvoice("in_cy_b", "pi_cy_b", CY_R2, CY_R3))
      ]
    };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await cycleRun(makeEnv, order, groups), CY_R3, order.join(" > "));
    }
  });

  test(`VG-100, Stripe, ${store}: the later month a restore gives back ends when its own payment is refunded, and not when the older one is, in all 24 orders`, async () => {
    // The restore names the payment that bought the month (B), not the one
    // that cleared the debt (A), so a refund is judged against the right
    // money (`endReversedPeriod`), as it is in the provider's order.
    for (const order of permutations(Object.keys(CY_GROUPS))) {
      const refundedB = await cycleRun(makeEnv, order, CY_GROUPS, [cyRefund("pi_cy_b", CY_R2)]);
      assertEndedAt(refundedB, NOW - 3600, `${order.join(" > ")}, B refunded`);
      assertKeeps(await cycleRun(makeEnv, order, CY_GROUPS, [cyRefund("pi_cy_a", CY_A_PAID)]), CY_R3, `${order.join(" > ")}, A refunded`);
    }
  });

  test(`VG-100, Stripe, ${store}: the same month stays ended when both payments are refunded, in either order of the refunds, in all 24 orders`, async () => {
    // Found by the red team of round 5. Every read restores a deleted period
    // from the paid: key (`restorePeriodFromPaidKey`), which holds A, made
    // after B; the refund of B ended the month without moving the gate past
    // A, and the reversed: key keeps one reversal, the latest charge. A's
    // refund after B's overwrote it with a payment that bought nothing, so
    // the read gave the month back: 200 with a token to R3 after every cent
    // went back, written into the record by the next webhook, in 11 of the
    // 24 orders (B's refund then A's), on D1 and KV alike: both stores read
    // through `getEntitlement` (round 4 and main: 403, round 5's provider
    // order too). Refunds processed before the late events are in
    // test/refund-evidence.test.mjs.
    const refundB = cyRefund("pi_cy_b", CY_R2);
    const refundA = cyRefund("pi_cy_a", CY_A_PAID);
    for (const order of permutations(Object.keys(CY_GROUPS))) {
      for (const refunds of [[refundB, refundA], [refundA, refundB]]) {
        assertEndedAt(await cycleRun(makeEnv, order, CY_GROUPS, refunds), NOW - 3600, `${order.join(" > ")}, ${refunds.map((r) => r.id).join(" then ")}`);
      }
    }
  });
}

// The same history with twelve routine updates of B's month (a new card,
// metadata), dated after B's payment and before A's decline (found by the
// red team of round 5). The log keeps its latest twelve facts, so B's
// payment, dated before them, was trimmed as soon as it was heard after
// them; a restore then named no buyer, and the refund of A ended the month B
// bought (403). The first payment for the furthest period is kept however
// old (`keptFacts`).
const CY_ROUTINE = Array.from({ length: 12 }, (_, k) => sEvent(`evt_cy_routine${k}`, "customer.subscription.updated", CY_R2 + 3600 * (k + 1), sSub("active", CY_R3, { metadata: { k: String(k) } })));

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: with twelve routine updates of the later month too, a refund of the older payment leaves it and a refund of its own ends it, in all 120 orders`, async () => {
    const groups = { ...CY_GROUPS, routine: CY_ROUTINE };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await cycleRun(makeEnv, order, groups, [cyRefund("pi_cy_a", CY_A_PAID)]), CY_R3, `${order.join(" > ")}, A refunded`);
      assertEndedAt(await cycleRun(makeEnv, order, groups, [cyRefund("pi_cy_b", CY_R2)]), NOW - 3600, `${order.join(" > ")}, B refunded`);
    }
  });
}

// The same two refunds on KV, with an older copy of the record written last:
// a worker that read the record before the deletion writes it back without
// the deletion, after everything else. The read falls back to the `ended:`
// key (`applyEndedMarker`), so the key must hold what the refund of the
// month's own payment made of the period, or the month the restore gave
// back returns: A's refund, the reversal the read path sees, names a
// payment that bought nothing.
async function cycleOlderCopyLast(after) {
  const env = createTestEnv();
  const { bPaid, aDeclined, deleted, aPaid } = CY_GROUPS;
  await deliverAll(env, [...CY_HISTORY, ...bPaid, ...aDeclined]);
  const beforeDeletion = new Map(env.ENTITLEMENTS.store);
  await deliverAll(env, [...deleted, ...aPaid, ...after]);
  await deliverAll(staleEnv(env, beforeDeletion), [sEvent("evt_cy_snapshot", "customer.subscription.updated", CY_R2 + 60, sSub("active", CY_R3))]);
  const id = await getLicenseIdForSubscription(env.ENTITLEMENTS, "stripe", "sub_vg");
  const written = JSON.parse(await env.ENTITLEMENTS.get(`lic:${id}`));
  assert.equal(Number.isFinite(written.endedAt), false, "precondition: the record itself lost the deletion");
  return licenseAnswer(env, "stripe", "sub_vg");
}

test("VG-100, Stripe, KV: both refunds after a restore end the month even when an older copy of the record is written last", async () => {
  // Wrong with the refund kept off `ended:`: 200 to R3.
  assertEndedAt(await cycleOlderCopyLast([cyRefund("pi_cy_b", CY_R2), cyRefund("pi_cy_a", CY_A_PAID)]), NOW - 3600, "deleted, A paid, B then A refunded, older copy written last");
});

test("VG-100, Stripe, KV: with nothing refunded, the same older copy leaves the month the restore gave back", async () => {
  // What the refunds above take away. Red on round 4 and `main`, which gave
  // back only A's older month in this order (round 5's restore).
  assertKeeps(await cycleOlderCopyLast([]), CY_R3, "deleted, A paid, older copy written last");
});

test("VG-131, Stripe, KV: a refund of the older payment alone leaves the month B bought when an older copy of the record is written last", async () => {
  // The read applies the `reversed:` key to the older copy. Wrong on round 5
  // for VG-131's reason: the key's payment was dropped on the way, and A's
  // charge, two days old on a monthly plan, seemed to cover the month: 403 at
  // the refund. Main and round 4 are red here only because no restore gives
  // the month back after the deletion at all (403 at the cancellation, with
  // nothing refunded too); the case with no deletion, below, shows VG-131 on
  // main.
  assertKeeps(await cycleOlderCopyLast([cyRefund("pi_cy_a", CY_A_PAID)]), CY_R3, "deleted, A paid, A refunded, older copy written last");
});

test("VG-131 control, Stripe, KV: a refund of B, the month's own payment, ends it when an older copy of the record is written last", async () => {
  assertEndedAt(await cycleOlderCopyLast([cyRefund("pi_cy_b", CY_R2)]), NOW - 3600, "deleted, A paid, B refunded, older copy written last");
});

/**
 * The same history with no deletion: A paid late and then refunded, and a
 * subscription snapshot written last by a worker that read the record before
 * A's payment. The read applies the `paid:` and `reversed:` keys to that copy.
 */
async function openOlderCopyLast(refunds) {
  const env = createTestEnv();
  const { bPaid, aDeclined, aPaid } = CY_GROUPS;
  await deliverAll(env, [...CY_HISTORY, ...bPaid, ...aDeclined]);
  const beforePayment = new Map(env.ENTITLEMENTS.store);
  await deliverAll(env, [...aPaid, ...refunds]);
  await deliverAll(staleEnv(env, beforePayment), [sEvent("evt_cy_snapshot_open", "customer.subscription.updated", CY_R2 + 60, sSub("active", CY_R3))]);
  return licenseAnswer(env, "stripe", "sub_vg");
}

test("VG-131, Stripe, KV: with no deletion, a refund of the older payment leaves the month B bought when an older copy of the record is written last", async () => {
  // Found by the red team of round 6 (#10). Wrong on main, round 4 and round
  // 5: 402 suspended at the refund, A's recent charge read by arithmetic as
  // paying for B's month.
  const o = await openOlderCopyLast([cyRefund("pi_cy_a", CY_A_PAID)]);
  assert.equal(o.status, 200, describe(o));
  assert.equal(typeof o.token, "string", "a token");
  assert.equal(o.record.periodEnd, CY_R3, describe(o));
});

test("VG-131 control, Stripe, KV: with no deletion and nothing refunded the same older copy keeps the month, and a refund of B ends it", async () => {
  const kept = await openOlderCopyLast([]);
  assert.equal(kept.status, 200, describe(kept));
  assert.equal(kept.record.periodEnd, CY_R3, describe(kept));
  // Ended at B's refund. 402, not 403: the older copy still holds A's debt
  // open (VG-121, the KV race), so it reads as a payment due.
  const ended = await openOlderCopyLast([cyRefund("pi_cy_b", CY_R2)]);
  assert.equal(ended.token, undefined, `B refunded: ${describe(ended)}`);
  assert.equal(ended.status, 402, `B refunded: ${describe(ended)}`);
  assert.ok(ended.record.periodEnd <= NOW - 3600, `B refunded: ${describe(ended)}`);
});

// A yearly plan with routine updates (found by the red team of round 5):
// the annual payment (pi_y), then Y_N subscription.updated "active" events
// over the year (a new card, metadata, cancel_at_period_end toggled); a plan
// change (allow_incomplete) fails and leaves it past due; its proration
// invoice, a line to the year's end, is paid by hand (pi_u); the customer
// cancels at once. Paid up: the year stays. A refund of the annual payment
// takes the year's money back and ends it; a refund of the small proration
// does not. When the deletion is processed before the proration's payment,
// the payment gives the year back (`periodRestoredBy`) and names its buyer
// from the fact log, which keeps the latest twelve facts: past twelve
// routine updates the annual payment's fact is gone, and round 5 (like round
// 4 and main, there at any count) named the proration: Pro after the year's
// money went back, and a paid year taken away by a refund of the proration.
// The log now also keeps the first payment for the period the record holds
// however old (`keptFacts`), so the restore still names the annual payment.
const Y_0 = NOW - 200 * DAY;
const Y_E = Y_0 + 365 * DAY;
const Y_U = NOW - 20 * DAY;
const Y_P = Y_U + 2 * 3600;
const Y_C = Y_P + 3600;
const yPrice = { id: "price_y", recurring: { interval: "year", interval_count: 1 } };
const ySub = (status, extra) => sSub(status, Y_E, { items: { data: [{ id: "si_vg", price: yPrice, current_period_end: Y_E }] }, ...(extra || {}) });
const yInvoice = (id, pi, start, reason) => ({
  id, object: "invoice", status: pi ? "paid" : "open", billing_reason: reason, subscription: "sub_vg", customer: "cus_vg", ...(pi ? { payment_intent: pi } : {}),
  lines: { data: [{ period: { start, end: Y_E }, price: { id: yPrice.id }, ...(reason === "subscription_update" ? { proration: true } : {}) }] }
});
const yHistory = (routine) => [
  sEvent("evt_y_created", "customer.subscription.created", Y_0, ySub("active")),
  sEvent("evt_y_paid", "invoice.paid", Y_0, yInvoice("in_y", "pi_y", Y_0, "subscription_create")),
  ...Array.from({ length: routine }, (_, k) => sEvent(`evt_y_routine${k}`, "customer.subscription.updated", Y_0 + (k + 1) * 5 * DAY, ySub("active"))),
  sEvent("evt_y_up_failed", "invoice.payment_failed", Y_U, yInvoice("in_up", null, Y_U, "subscription_update")),
  sEvent("evt_y_up_pd", "customer.subscription.updated", Y_U, ySub("past_due"))
];
const Y_GROUPS = {
  upPaid: [
    sEvent("evt_y_up_paid", "invoice.paid", Y_P, yInvoice("in_up", "pi_u", Y_U, "subscription_update")),
    sEvent("evt_y_up_active", "customer.subscription.updated", Y_P, ySub("active"))
  ],
  deleted: [sEvent("evt_y_deleted", "customer.subscription.deleted", Y_C, ySub("canceled", { canceled_at: Y_C, ended_at: Y_C, cancellation_details: { reason: "cancellation_requested" } }))]
};
const yRefund = (pi, chargedAt) => sEvent(`evt_y_refund_${pi}`, "charge.refunded", NOW - 3600, {
  id: `ch_${pi}`, object: "charge", payment_intent: pi, customer: "cus_vg", created: chargedAt, refunded: true, amount: 1990, amount_refunded: 1990
});

for (const [store, makeEnv] of ENVS) {
  for (const routine of [3, 12, 30]) {
    test(`VG-100, Stripe, ${store}: a yearly plan with ${routine} routine updates, a plan change paid by hand while past due, then cancelled, keeps the year, ends it when the annual payment is refunded, and not when the proration is, in both orders`, async () => {
      for (const order of permutations(Object.keys(Y_GROUPS))) {
        const run = async (after) => {
          const env = makeEnv();
          await deliverAll(env, [...yHistory(routine), ...order.flatMap((k) => Y_GROUPS[k]), ...after]);
          return licenseAnswer(env, "stripe", "sub_vg");
        };
        const label = order.join(" > ");
        assertKeeps(await run([]), Y_E, label);
        assertEndedAt(await run([yRefund("pi_y", Y_0)]), NOW - 3600, `${label}, the annual payment refunded`);
        assertKeeps(await run([yRefund("pi_u", Y_P)]), Y_E, `${label}, the proration refunded`);
      }
    });
  }
}

// The same with a plan change (round 4's own W case, the payments the other
// way round): the switch to yearly while past due is paid first, which makes
// the subscription active; the older monthly invoice is then declined and
// paid, and the customer cancels. Paid up: the year stays. Round 4 kept only
// the older invoice's month in 30 of the 120 orders (main: 10, round 3: 22).
const SW_T2 = NOW - 6 * DAY;
const SW_T3 = NOW - 4 * DAY;
const SW_T3B = NOW - 3 * DAY;
const SW_GROUPS = {
  switch: W_GROUPS.switch,
  i2Paid: [wInvoice("evt_sw_i2_paid", "invoice.paid", SW_T2, "pi_w2"), sEvent("evt_sw_active", "customer.subscription.updated", SW_T2, wYearly("active"))],
  i1Declined: [sEvent("evt_sw_i1_declined", "invoice.payment_failed", SW_T3, { ...sInvoice("in_w1", null, S_R, S_E2, "open"), billing_reason: "subscription_cycle" })],
  i1Paid: [sEvent("evt_sw_i1_paid", "invoice.paid", SW_T3B, { ...sInvoice("in_w1", "pi_w1", S_R, S_E2, "paid"), billing_reason: "subscription_cycle" })],
  deleted: W_GROUPS.deleted
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-100, Stripe, ${store}: a plan change paid while past due, then the older invoice declined and paid, then cancelled, keeps the year in all 120 orders`, async () => {
    for (const order of permutations(Object.keys(SW_GROUPS))) {
      assertKeeps(await stripeRun(makeEnv, [...W_HISTORY, ...order.flatMap((k) => SW_GROUPS[k])]), W_YE, order.join(" > "));
    }
  });
}

// The dunning log keeps its latest 12 facts. Round 4's W case with the
// switch's invoice failing ten times after the older invoice was paid (eight
// Smart Retries and two by hand) trimmed away the debt those failures hang on
// (`owingAt`), so a payment processed after the deletion gave back the
// unpaid month in 8 of the 24 orders (main: 16, four of them the whole
// unpaid year; round 3, which counted no such failure: 24, twelve of them
// the year). The log now keeps the latest debt and return to active however
// old.
const wRetries = (n, paidLast) => Array.from({ length: n }, (_, k) => wInvoice(`evt_w_i2_retry${k}`, "invoice.payment_failed", W_T3 + 3600 * k, null))
  .concat(paidLast ? [wInvoice("evt_w_i2_paid_last", "invoice.paid", W_T3 + 3600 * n, "pi_w2")] : []);

for (const [store, makeEnv] of ENVS) {
  for (const n of [10, 12]) {
    test(`VG-100, Stripe, ${store}: the plan change while past due with ${n} failed retries after the older invoice was paid ends at the cancellation in all 24 orders`, async () => {
      const groups = { ...W_GROUPS, i2Retry: wRetries(n, false) };
      for (const order of permutations(Object.keys(groups))) {
        assertEndedAt(await stripeRun(makeEnv, [...W_HISTORY, ...order.flatMap((k) => groups[k])]), W_C, order.join(" > "));
      }
    });
  }

  for (const n of [1, 10]) {
    test(`VG-100, Stripe, ${store}: the same plan change with ${n} failed ${n === 1 ? "retry" : "retries"} and then its invoice paid, all before the cancellation, keeps the year in all 24 orders`, async () => {
      // Wrong in round 4 (4 of the 24 orders with one failed retry, 14 with
      // ten; main and round 3 kept the year). With one retry, and in 6 of
      // the 14 with ten: the older invoice's payment gave its month back
      // after the deletion, a failed retry ended it again, and that second
      // ending kept only the month as the period a payment could restore,
      // so paying the switch's invoice gave back the month and not the year
      // (`endPeriodAtCancellation`). In the other 8 with ten, nothing was
      // given back (403).
      const groups = { ...W_GROUPS, i2Retry: wRetries(n, true) };
      for (const order of permutations(Object.keys(groups))) {
        assertKeeps(await stripeRun(makeEnv, [...W_HISTORY, ...order.flatMap((k) => groups[k])]), W_YE, order.join(" > "));
      }
    });
  }

  test(`VG-100, Stripe, ${store}: the same plan change with its past-due renewal heard in any order too, one failed retry and then its invoice paid, keeps the year in all 120 orders`, async () => {
    // The renewal's own debt may now be heard after anything else too. Round
    // 4 kept only the older invoice's month in 14 of the 120 orders (main and
    // round 3: none); a payment that clears every debt before the deletion
    // now gives back the deletion's own period (`periodRestoredBy`).
    const groups = { pastDue: W_HISTORY, ...W_GROUPS, i2Retry: wRetries(1, true) };
    for (const order of permutations(Object.keys(groups))) {
      assertKeeps(await stripeRun(makeEnv, order.flatMap((k) => groups[k])), W_YE, order.join(" > "));
    }
  });
}

// A SEPA checkout (its debit still on its way), its first invoice paid, a
// switch to yearly whose invoice failed and was then paid, and a deletion by
// request: paid up at the deletion, so the year is kept. Processed first, the
// deletion ends a subscription with no debt known (`paid` false), so the
// first invoice's money gives back only its own month, and the switch's
// failure ends that again. Round 4 and round 3 shrank the deletion's period
// to the month then, so paying the switch gave back the month and not the
// year (1 of the 24 orders, and 2 of the 120 with Stripe's
// `async_payment_succeeded` heard on its own; `main` and round 5: none). A
// later cut never shortens the deletion's period (`endPeriodAtCancellation`).
const G_T0 = NOW - 6 * DAY;
const G_R1 = G_T0 + 30 * DAY;
const G_P1 = G_T0 + 3 * DAY;
const G_S = G_P1 + 3600;
const G_YE = G_S + 365 * DAY;
const G_P2 = G_S + 3600;
const G_C = G_P2 + 3600;
const gYearly = (status, extra) => sSub(status, G_YE, { items: { data: [{ id: "si_vg", price: { id: "price_y", recurring: { interval: "year", interval_count: 1 } }, current_period_end: G_YE }] }, ...(extra || {}) });
const gSwitchInvoice = (id, type, pi) => sEvent(id, type, pi ? G_P2 : G_S, {
  ...sInvoice("in_g2", pi, G_S, G_YE, pi ? "paid" : "open"), billing_reason: "subscription_update",
  lines: { data: [{ period: { start: G_S, end: G_YE }, price: { id: "price_y" } }] }
});
const gCheckout = (type, at, paymentStatus) => sEvent(`evt_g_${type.split(".").pop()}`, type, at, { id: "cs_g", object: "checkout.session", mode: "subscription", status: "complete", customer: "cus_vg", subscription: "sub_vg", payment_status: paymentStatus });
const G_SET_UP = [
  sEvent("evt_g_created", "customer.subscription.created", G_T0, sSub("active", G_R1)),
  gCheckout("checkout.session.completed", G_T0 + 1, "unpaid")
];
const G_GROUPS = {
  firstPaid: [sEvent("evt_g_first_paid", "invoice.paid", G_P1, { ...sInvoice("in_g1", "pi_g1", G_T0, G_R1, "paid"), billing_reason: "subscription_create" })],
  switched: [sEvent("evt_g_switch", "customer.subscription.updated", G_S, gYearly("past_due")), gSwitchInvoice("evt_g_switch_failed", "invoice.payment_failed", null)],
  switchPaid: [gSwitchInvoice("evt_g_switch_paid", "invoice.paid", "pi_g2"), sEvent("evt_g_active", "customer.subscription.updated", G_P2, gYearly("active"))],
  deleted: [sEvent("evt_g_deleted", "customer.subscription.deleted", G_C, gYearly("canceled", { canceled_at: G_C, ended_at: G_C, cancellation_details: { reason: "cancellation_requested" } }))]
};
const G_SUCCEEDED = { succeeded: [gCheckout("checkout.session.async_payment_succeeded", G_P1, "paid")] };

async function sepaRun(makeEnv, events) {
  const env = makeEnv();
  await deliverAll(env, [...G_SET_UP, ...events]);
  return licenseAnswer(env, "stripe", "sub_vg");
}

for (const [store, makeEnv] of ENVS) {
  for (const [heard, groups] of [["without", G_GROUPS], ["with", { ...G_GROUPS, ...G_SUCCEEDED }]]) {
    test(`VG-100, Stripe, ${store}: a SEPA checkout switched to yearly, the switch failed then paid, then cancelled, keeps the year in every order ${heard} the debit's own success`, async () => {
      for (const order of permutations(Object.keys(groups))) {
        assertKeeps(await sepaRun(makeEnv, order.flatMap((k) => groups[k])), G_YE, order.join(" > "));
      }
    });
  }

  test(`VG-100, Stripe, ${store}: the same SEPA switch never paid ends at the cancellation in all 6 orders`, async () => {
    // What the year above is kept for. Wrong on main in 4 of the 6 orders:
    // the unpaid year in one (the deletion before the switch, VG-100), the
    // first month kept past a cancellation with the switch's debt open in
    // three; round 3 in 2.
    const { switchPaid, ...groups } = G_GROUPS;
    assert.equal(switchPaid.length, 2, "control: the switch's payment is what is left out");
    for (const order of permutations(Object.keys(groups))) {
      assertEndedAt(await sepaRun(makeEnv, order.flatMap((k) => groups[k])), G_C, order.join(" > "));
    }
  });
}
