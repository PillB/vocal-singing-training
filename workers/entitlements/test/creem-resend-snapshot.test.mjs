/**
 * VG-115: a Creem event resent by hand from the dashboard carries a NEW event
 * id and a NEW (later) `created_at`. This worker used to order Creem state by
 * that envelope time (`stampCreemUpdate`: `occurredAt = epochSeconds(
 * event.created_at)`), so a resent old snapshot was taken for the newest thing
 * Creem had said. It now orders by the object's own `updated_at` (a
 * checkout's, its order's `created_at`), never later than the envelope
 * (creem.js `creemStateTime`).
 *
 * What Creem documents (docs.creem.io/code/webhooks, read 2026-11-30):
 *   - "Automatic retries keep the event `id`, but a manual resend is sent with
 *     a new `id` and `created_at`." Nothing else is said to change, so the
 *     `object` is the snapshot that was sent the first time.
 *   - "Events are not retried after 24 hours, even if attempts remain. [...]
 *     You can also resend webhook events manually from your Merchant dashboard"
 *     (and docs/43 2.1 tells the operator to do exactly that).
 *   - `subscription.expired`: "The event doesn't change the subscription, and
 *     `status` shows its current value".
 *   - `subscription.paid`: "`last_transaction` is the transaction that was
 *     just paid". `subscription.canceled`, `scheduled_cancel` and `expired`
 *     also carry it; "The other `subscription.*` events don't include
 *     `last_transaction`, `last_transaction_id`, `last_transaction_date` or
 *     `next_transaction_date`."
 * The API reference (docs.creem.io/api-reference/endpoint/get-subscription,
 * SubscriptionEntity): `updated_at` "The date and time when the subscription
 * was last updated" (date-time, listed under `required`, with `created_at`);
 * `last_transaction_date` "The date of the last paid transaction";
 * `canceled_at` "The date and time when the subscription was canceled, if
 * applicable" (nullable). TransactionEntity: `created_at` (number, epoch ms,
 * required), `period_start` / `period_end` (number). A checkout's `order`
 * carries `created_at` and `updated_at` (ISO) in the documented
 * `checkout.completed` payload; the checkout itself carries neither.
 *
 * How reliable `updated_at` is for ordering, from Creem's own examples: in
 * all nine state-changing examples it is the moment of the change and lies
 * 0.03 to 2.4 s before the envelope (active 19:40:42.121 vs 42.348; paid
 * 11:58:45.425 vs 47.355; canceled 11:58:57.827, canceled_at 57.813, vs
 * 57.932; past_due 12:05:30.827 vs 31.204; unpaid 07:56:39.871 vs 40.331;
 * update 11:22:16.388 vs 16.421; trialing 11:18:30.674 vs 31.073; paused
 * 09:52:26.822 vs 26.898), and in the `expired` example it is the
 * subscription's last change, a year before the envelope, as the text says.
 * No example shows a renewal's `updated_at`; none contradicts it moving.
 * Creem's own Convex component (@creem_io/convex 0.7.0, documented at
 * docs.creem.io/code/sdks/convex) guards every subscription write with it:
 * `modifiedAt: toIsoString(subscription.updatedAt)` and "Timestamp guard:
 * skip if existing record is newer" (`existingModifiedAt > incomingModifiedAt`
 * -> "stale webhook, skip"); orders by the order's `updated_at`.
 *
 * Every payload below has the documented shape and carries `updated_at` (and
 * an order's `created_at`/`updated_at`), as Creem's do. A resend keeps the
 * object byte for byte and changes only `id` and `created_at`.
 *
 * Oracle: POST /v1/license through the real router (D1 ledger and KV), the
 * answer the browser acts on, plus the stored record's status and period.
 * Every expected value is written by hand from the payloads: the status Creem
 * last reported, and the period the last payment named.
 *
 * Red before the fix (each names the wrong value it got):
 *   A. a pause lost during an outage and resent after the customer resumed
 *      suspends a paying subscriber (402) until the next renewal;
 *   B. a retry paid before a cancellation, lost and resent after it, is dated
 *      after the cancellation, so the restore rule (VG-100) gives back
 *      nothing (403) where an automatic retry gives back the month (200);
 *   C. a resend moves the record's clock to the moment it was pressed, so a
 *      real pause made before that and delivered by Creem's automatic retry
 *      after it is refused as stale, and a paused subscriber keeps Pro;
 *   D. a lost checkout.completed resent after a pause unpauses (200).
 * test/resend-idempotent.test.mjs resends with a later created_at too: the
 * same renewal, and an older one, resent change nothing that is stored.
 * Controls (green before the fix, and after it): the same resends carrying their
 * original created_at; the provider order; a genuinely newer pause still
 * suspends; a snapshot cannot claim a time after the envelope that carried
 * it (a fix that trusts `updated_at` unbounded locks the record); a resent
 * expiry after a cancellation restores nothing.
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
const HOUR = 3600;
const NOW = Math.floor(Date.now() / 1000);
const iso = (s) => new Date(s * 1000).toISOString();
const ENVS = [["D1", () => createAccountEnv()], ["KV", () => createTestEnv()]];
const SUB = "csub_vg115";

// ------------------------------------------------------------------ delivery

function post(pathname, raw, headers) {
  return new Request(`https://entitlements.test${pathname}`, {
    method: "POST",
    body: raw,
    headers: { "content-type": "application/json", ...headers }
  });
}

async function deliver(env, event) {
  const raw = JSON.stringify(event);
  const sig = createHmac("sha256", env.CREEM_WEBHOOK_SECRET).update(raw).digest("hex");
  const res = await handleRequest(post("/v1/webhooks/creem", raw, { "creem-signature": sig }), env, { ledger: NO_WAIT });
  const body = await res.json();
  assert.equal(res.status, 200, `${event.eventType} ${event.id} answered ${res.status} ${JSON.stringify(body)}`);
  assert.notEqual(body.reason, "duplicate", `${event.id} must be a fresh delivery, not a deduped one`);
}

async function deliverAll(env, events) {
  for (const event of events) {
    await deliver(env, event);
  }
}

/** The stored record and what POST /v1/license answers for it now. */
async function licenseAnswer(env) {
  const store = ledgerReader(env);
  const id = await getLicenseIdForSubscription(store, "creem", SUB);
  assert.ok(id, `a license exists for ${SUB}`);
  const record = await getEntitlement(store, id);
  const res = await handleRequest(post("/v1/license", JSON.stringify({ licenseId: id }), {}), env);
  const body = await res.json();
  return { status: res.status, reason: body.reason, token: body.token, record };
}

function describe(outcome) {
  const r = outcome.record;
  return `answered ${outcome.status} ${outcome.reason || ""}; status ${r.status}, periodEnd ${((r.periodEnd - NOW) / DAY).toFixed(2)} d from now, clock ${((r.occurredAt - NOW) / DAY).toFixed(2)} d`;
}

function assertPro(outcome, status, periodEnd, label) {
  assert.equal(outcome.status, 200, `${label}: ${describe(outcome)}`);
  assert.equal(typeof outcome.token, "string", `${label}: a token`);
  assert.equal(outcome.record.status, status, `${label}: ${describe(outcome)}`);
  assert.equal(outcome.record.periodEnd, periodEnd, `${label}: ${describe(outcome)}`);
}

function assertSuspended(outcome, label) {
  assert.equal(outcome.record.status, "suspended", `${label}: ${describe(outcome)}`);
  assert.equal(outcome.status, 402, `${label}: ${describe(outcome)}`);
  assert.equal(outcome.reason, "suspended", `${label}: ${describe(outcome)}`);
  assert.equal(outcome.token, undefined, `${label}: no token`);
}

// ------------------------------------------------- Creem payloads, as documented

/**
 * Snapshots of the one subscription, created at `born`. `edited` is its
 * `updated_at`: when it last changed.
 */
function subscriptionOf(born) {
  const sub = (status, start, end, edited, extra) => ({
    id: SUB, object: "subscription", mode: "prod",
    product: { id: "prod_monthly", object: "product", name: "Pro Monthly", billing_type: "recurring", billing_period: "every-month" },
    customer: { id: "cust_vg115", object: "customer", email: "singer@example.com" },
    items: [{ object: "subscription_item", id: "sitem_vg115", product_id: "prod_monthly", units: 1 }],
    collection_method: "charge_automatically", status,
    current_period_start_date: iso(start), current_period_end_date: iso(end),
    canceled_at: null, created_at: iso(born), updated_at: iso(edited), ...(extra || {})
  });
  /** subscription.paid: the transaction just paid, at `paidAt`, for start..end. */
  const paid = (tran, start, end, paidAt) => sub("active", start, end, paidAt, {
    last_transaction_id: tran,
    last_transaction: {
      id: tran, object: "transaction", amount: 1000, amount_paid: 1000, currency: "USD", type: "invoice",
      status: "paid", refunded_amount: null, order: `ord_${tran}`, subscription: SUB, customer: null,
      period_start: start * 1000, period_end: end * 1000, created_at: paidAt * 1000, mode: "prod"
    },
    last_transaction_date: iso(paidAt), next_transaction_date: iso(end)
  });
  return { sub, paid };
}

/** checkout.completed for a purchase made at `at`, its subscription running at..end. */
const checkout = (at, end) => ({
  id: "ch_vg115", object: "checkout", status: "completed", mode: "prod", metadata: {},
  order: {
    object: "order", id: "ord_tran_1", customer: "cust_vg115", product: "prod_monthly", amount: 1000,
    currency: "USD", amount_due: 1000, amount_paid: 1000, status: "paid", type: "recurring",
    transaction: "tran_1", created_at: iso(at), updated_at: iso(at), mode: "prod"
  },
  product: { id: "prod_monthly", object: "product", name: "Pro Monthly", billing_type: "recurring", billing_period: "every-month" },
  customer: { id: "cust_vg115", object: "customer", email: "singer@example.com" },
  subscription: {
    id: SUB, object: "subscription", product: "prod_monthly", customer: "cust_vg115",
    collection_method: "charge_automatically", status: "active",
    current_period_start_date: iso(at), current_period_end_date: iso(end), canceled_at: null,
    created_at: iso(at), updated_at: iso(at), mode: "prod"
  }
});

/** The envelope. A resend reuses `object` and changes `id` and `created_at` only. */
const ev = (id, eventType, at, object) => ({ id, eventType, created_at: at * 1000, object });
const resend = (event, at) => ({ ...event, id: `${event.id}_resent_by_hand`, created_at: at * 1000 });

// =================================================== A. a lost pause, resent after the resume

// Monthly, bought at A_B. Paused at A_PAUSE: every automatic attempt failed
// and Creem stopped after 24 h. Resumed at A_RESUME (delivered). The operator
// follows docs/43 2.1 an hour ago and resends the failed pause.
const A_B = NOW - 13 * DAY;
const A_E = A_B + 31 * DAY;
const A_PAUSE = A_B + 10 * DAY;
const A_RESUME = A_B + 12 * DAY;
const A_PRESSED = NOW - HOUR;
const { sub: aSub, paid: aPaid } = subscriptionOf(A_B);

const A = {
  bought: [ev("cevt_a_co", "checkout.completed", A_B, checkout(A_B, A_E)), ev("cevt_a_paid", "subscription.paid", A_B, aPaid("tran_1", A_B, A_E, A_B))],
  paused: ev("cevt_a_paused", "subscription.paused", A_PAUSE, aSub("paused", A_B, A_E, A_PAUSE)),
  resumed: ev("cevt_a_active", "subscription.active", A_RESUME, aSub("active", A_B, A_E, A_RESUME))
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-115, ${store}: a lost pause resent (new id, later created_at) after the resume leaves the paying subscriber on Pro`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...A.bought, A.resumed]);
    assertPro(await licenseAnswer(env), "active", A_E, "precondition: resumed and paid to A_E");
    await deliver(env, resend(A.paused, A_PRESSED));
    // Wrong before the fix: 402 suspended, until the next renewal, for a subscriber
    // Creem says is active. The pause's own snapshot says it changed at
    // A_PAUSE, before the resume at A_RESUME.
    assertPro(await licenseAnswer(env), "active", A_E, "after the resend");
  });

  test(`VG-115 control, ${store}: the same pause redelivered with its ORIGINAL created_at (an automatic retry) changes nothing`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...A.bought, A.resumed, { ...A.paused, id: "cevt_a_paused_retry" }]);
    assertPro(await licenseAnswer(env), "active", A_E, "original created_at");
  });

  test(`VG-115 control, ${store}: in the provider's order the pause suspends and the resume brings Pro back`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...A.bought, A.paused]);
    assertSuspended(await licenseAnswer(env), "after the pause");
    await deliver(env, A.resumed);
    assertPro(await licenseAnswer(env), "active", A_E, "after the resume");
  });

  test(`VG-115 control, ${store}: a genuinely NEW pause after the resume still suspends`, async () => {
    // Separates a fix from a careless one: ignoring a pause that follows a
    // resume, or freezing state once resumed, would pass the first case above.
    const env = makeEnv();
    await deliverAll(env, [...A.bought, A.resumed, ev("cevt_a_paused_again", "subscription.paused", A_PRESSED, aSub("paused", A_B, A_E, A_PRESSED))]);
    assertSuspended(await licenseAnswer(env), "paused again, after the resume");
  });

  test(`VG-115 control, ${store}: a snapshot cannot claim a time after the envelope that carried it`, async () => {
    // A subscription.paid sent at A_B whose updated_at reads a year later
    // (clock skew, or a field gone wrong). The snapshot cannot describe a
    // state later than the moment it was sent, in an original delivery or a
    // resend, so the envelope bounds it. Trusting `updated_at` unbounded
    // would put the record's clock a year ahead and refuse the real pause
    // at A_PAUSE (wrong: 200), as WO10 did on Mercado Pago with an approval
    // date.
    const env = makeEnv();
    const skewed = aPaid("tran_1", A_B, A_E, A_B);
    skewed.updated_at = iso(A_B + 365 * DAY);
    await deliverAll(env, [A.bought[0], ev("cevt_a_paid", "subscription.paid", A_B, skewed), A.paused]);
    assertSuspended(await licenseAnswer(env), "a real pause after a future-dated snapshot");
  });
}

// ============================ B. a retry paid before a cancellation, lost and resent after it

// Monthly, paid K_B..K_E. The renewal at K_E fails; Creem's daily check sends
// subscription.expired a day later (documented: it does not change the
// subscription, so `updated_at` is still the last payment's). The retry
// charges the card at K_PAID, paying K_E..K_E2: that subscription.paid is
// lost. The customer cancels at K_C (delivered; the snapshot already names
// the period the retry paid for). The operator resends the lost payment at
// K_PRESSED. Creem's order: paid at K_PAID, cancelled at K_C, so the
// subscription was paid up when it was cancelled and keeps K_E2 (the restore
// rule VG-100 must keep).
const K_B = NOW - 40 * DAY;
const K_E = K_B + 31 * DAY;
const K_E2 = K_E + 31 * DAY;
const K_PAID = K_E + 2 * DAY;
const K_C = K_E + 3 * DAY;
const K_PRESSED = K_C + DAY;
const { sub: kSub, paid: kPaid } = subscriptionOf(K_B);

const K = {
  bought: [ev("cevt_k_co", "checkout.completed", K_B, checkout(K_B, K_E)), ev("cevt_k_paid1", "subscription.paid", K_B, kPaid("tran_1", K_B, K_E, K_B))],
  expired: ev("cevt_k_expired", "subscription.expired", K_E + DAY, kSub("active", K_B, K_E, K_B)),
  retryPaid: ev("cevt_k_paid2", "subscription.paid", K_PAID, kPaid("tran_2", K_E, K_E2, K_PAID)),
  canceled: ev("cevt_k_canceled", "subscription.canceled", K_C, kSub("canceled", K_E, K_E2, K_C, { canceled_at: iso(K_C) }))
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-115, ${store}: a retry paid before the cancellation, resent after it, keeps the month it paid for`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...K.bought, K.expired, K.canceled]);
    const before = await licenseAnswer(env);
    assert.equal(before.status, 403, `precondition: cancelled in dunning ends access: ${describe(before)}`);
    await deliver(env, resend(K.retryPaid, K_PRESSED));
    // Wrong before the fix: 403 inactive. The resend is dated K_PRESSED, after the
    // cancellation at K_C, so the restore rule reads a payment made after
    // the deletion; the payment says it was made at K_PAID.
    assertPro(await licenseAnswer(env), "canceled", K_E2, "resent after the cancellation");
  });

  test(`VG-115 control, ${store}: the same payment delivered by an automatic retry (original created_at) keeps its month`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...K.bought, K.expired, K.canceled, { ...K.retryPaid, id: "cevt_k_paid2_retry" }]);
    assertPro(await licenseAnswer(env), "canceled", K_E2, "original created_at");
  });

  test(`VG-115 control, ${store}: in the provider's order the paid-up subscription keeps the month after its cancellation`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...K.bought, K.expired, K.retryPaid, K.canceled]);
    assertPro(await licenseAnswer(env), "canceled", K_E2, "provider order");
  });

  test(`VG-115 control, ${store}: a resent expiry after the cancellation gives nothing back`, async () => {
    // A resend that carries no payment must not restore anything, however
    // late it is dated: access ended at the cancellation.
    const env = makeEnv();
    await deliverAll(env, [...K.bought, K.expired, K.canceled, resend(K.expired, K_PRESSED)]);
    const outcome = await licenseAnswer(env);
    assert.equal(outcome.status, 403, describe(outcome));
    assert.equal(outcome.reason, "inactive", describe(outcome));
    assert.equal(outcome.record.status, "canceled", describe(outcome));
    assert.ok(outcome.record.periodEnd <= K_C, `the period runs ${outcome.record.periodEnd - K_C}s past the cancellation`);
  });
}

// ====================== C. a resend moves the clock; a real pause's automatic retry is refused

// Monthly, paid C_B..C_R. An outage starts before the renewal: the renewal
// paid at C_R (C_R..C_E2) and a pause at C_P are both still failing. The
// operator resends the renewal at C_P + 2 h; Creem's own automatic retry of
// the pause (same id, its original created_at) succeeds at C_P + 6 h. Creem
// says: paused since C_P.
const C_B = NOW - 41 * DAY;
const C_R = C_B + 31 * DAY;
const C_E2 = C_R + 31 * DAY;
const C_P = NOW - DAY;
const { sub: cSub, paid: cPaid } = subscriptionOf(C_B);

const C = {
  bought: [ev("cevt_c_co", "checkout.completed", C_B, checkout(C_B, C_R)), ev("cevt_c_paid1", "subscription.paid", C_B, cPaid("tran_1", C_B, C_R, C_B))],
  renewal: ev("cevt_c_paid2", "subscription.paid", C_R, cPaid("tran_2", C_R, C_E2, C_R)),
  paused: ev("cevt_c_paused", "subscription.paused", C_P, cSub("paused", C_R, C_E2, C_P))
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-115, ${store}: a resent renewal does not make a real pause, delivered after it, stale`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...C.bought, resend(C.renewal, C_P + 2 * HOUR), C.paused]);
    // Wrong before the fix: 200 with Pro to C_E2 on a paused subscription. The resend
    // set the record's clock to C_P + 2 h, so the pause, made at C_P, was
    // refused as older than "the latest" thing Creem said.
    assertSuspended(await licenseAnswer(env), "renewal resent, then the pause's automatic retry");
  });

  test(`VG-115 control, ${store}: the renewal delivered by an automatic retry (original created_at), then the pause, suspends`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...C.bought, { ...C.renewal, id: "cevt_c_paid2_retry" }, C.paused]);
    assertSuspended(await licenseAnswer(env), "original created_at");
  });
}

// =============================== D. a lost checkout.completed, resent after a pause

// Bought at D_B: checkout.completed lost, subscription.paid delivered. Paused
// at D_PAUSE (delivered). The buyer's claim by checkout id keeps answering
// 202, so the operator resends the checkout (findings F12). The checkout
// reports a purchase at D_B (its order's created_at/updated_at), before the
// pause. Overlaps VG-116 (the same resend also counts a month from the
// envelope); only the status is asserted here.
const D_B = NOW - 13 * DAY;
const D_E = D_B + 31 * DAY;
const D_PAUSE = D_B + 10 * DAY;
const { sub: dSub, paid: dPaid } = subscriptionOf(D_B);

const D = {
  checkout: ev("cevt_d_co", "checkout.completed", D_B, checkout(D_B, D_E)),
  paid: ev("cevt_d_paid", "subscription.paid", D_B, dPaid("tran_1", D_B, D_E, D_B)),
  paused: ev("cevt_d_paused", "subscription.paused", D_PAUSE, dSub("paused", D_B, D_E, D_PAUSE))
};

for (const [store, makeEnv] of ENVS) {
  test(`VG-115, ${store}: a lost checkout.completed resent after a pause does not unpause`, async () => {
    const env = makeEnv();
    await deliverAll(env, [D.paid, D.paused]);
    assertSuspended(await licenseAnswer(env), "precondition: paused");
    await deliver(env, resend(D.checkout, NOW - HOUR));
    // Wrong before the fix: 200, status active: the checkout's "active" is dated by
    // the moment the operator pressed resend.
    assertSuspended(await licenseAnswer(env), "checkout resent after the pause");
  });

  test(`VG-115 control, ${store}: the checkout redelivered with its original created_at leaves the pause in place`, async () => {
    const env = makeEnv();
    await deliverAll(env, [D.paid, D.paused, { ...D.checkout, id: "cevt_d_co_retry" }]);
    assertSuspended(await licenseAnswer(env), "original created_at");
  });
}
