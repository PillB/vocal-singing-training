/**
 * The checks of the daily reconciliation (reconcile.js).
 *
 * The oracle is the webhook path itself. What a provider's API says a
 * subscription or a payment is now is turned into the update its webhook
 * would have carried (the same `mapCreemEvent` / `mapMercadoPagoResource`),
 * applied with the same `upsertEntitlement` to a copy of the ledger held in
 * memory (an overlay over a read-only snapshot, so nothing is written), and
 * what that copy would hand the customer is compared with what the ledger
 * hands them now. If every webhook arrived, the replay changes nothing the
 * customer can see; if one was dropped, it does.
 *
 * Why replay and not a table of "their status means our status". A second
 * mapping would be a second opinion about what Creem's `scheduled_cancel` or
 * Mercado Pago's `paused` mean, and the two would drift; a difference between
 * them would then say nothing about whether a webhook was lost. Replaying
 * through the one mapping asks the only question that matters: would the
 * delivery we may have missed change the answer?
 *
 * Why compare what the customer sees and not the record. The record also
 * holds clocks and bookkeeping (`occurredAt`, `updatedAt`, which charge was
 * reversed) that a replay legitimately moves without anything being wrong.
 * The projection compared is the answer `/v1/claim` and `/v1/license` would
 * give (pro, pending, suspended, declined, inactive: index.js
 * `respondWithToken`), whether the subscription is open (the checkout guard
 * and the Manage button), whether it is set to cancel, and the period end
 * (equal within `PERIOD_TOLERANCE_SECONDS`, ignored when both are over).
 */

"use strict";

import { isoSeconds, mapCreemEvent, productVerdict } from "./creem.js";
import { licenseFamilyKeys, readManyEntries } from "./ledger.js";
import {
  deriveLicenseId,
  isAwaitingPayment,
  isDeclined,
  isOpenSubscription,
  isSuspended,
  isTokenIssuable
} from "./license.js";
import { mapMercadoPagoResource } from "./mercadopago.js";
import { claimKey, getEntitlement, licenseKey, paymentKey, subscriptionKey, upsertEntitlement } from "./store.js";

/**
 * Two period ends closer than this are the same period. Four days: a monthly
 * charge counts 31 days (license.js `PLAN_INTERVAL_SECONDS`) and February
 * has 28, so a period bounded by its charge can run three days past the
 * provider's own end without anything being wrong. A dropped renewal moves
 * the end by a whole month, so it is still seen.
 */
export const PERIOD_TOLERANCE_SECONDS = 4 * 86400;

/** Creem statuses of a subscription that is, or still may be, charging. */
const CREEM_LIVE_STATUSES = new Set(["active", "trialing", "past_due", "scheduled_cancel"]);

/** Thrown when a run has used its KV reads; the run reports the provider as not covered. */
export class ReconcileBudgetError extends Error {
  constructor(reason) {
    super(reason);
    this.name = "ReconcileBudgetError";
    this.reason = reason;
  }
}

/**
 * A KV namespace that refuses past a budget of reads, so a run that finds the
 * legacy namespace still in use cannot spend the invocation's 1,000 calls to
 * Cloudflare services on it.
 * @param {Object|null} kv KV namespace.
 * @param {{kvLeft: number}} budget Reads left, decremented.
 * @returns {Object|null} Reader, or null without a namespace.
 */
export function countedKv(kv, budget) {
  if (!kv || typeof kv.get !== "function") {
    return null;
  }
  return {
    async get(key) {
      if (!(budget.kvLeft > 0)) {
        throw new ReconcileBudgetError("kv_budget_exhausted");
      }
      budget.kvLeft -= 1;
      return kv.get(key);
    }
  };
}

/**
 * A read-only view of the ledger as it stood when the run began. Keys are
 * fetched in bulk with `prefetch` (one D1 statement however many), and a key
 * nobody prefetched is read on demand, with its license's family.
 * @param {Object} db D1 binding.
 * @param {Object|null} legacy KV reader for keys D1 has never held, or null.
 * @param {number} at Unix seconds, for expiry.
 * @returns {{prefetch: function(string[], boolean=): Promise<void>, get: function(string): Promise<string|null>}}
 */
export function createSnapshot(db, legacy, at) {
  const values = new Map();
  const licPrefix = licenseKey("");
  const snapshot = {
    async prefetch(keys, withLegacy) {
      const wanted = [...new Set(keys)].filter((k) => !values.has(k));
      const read = await readManyEntries(db, withLegacy === false ? null : legacy, wanted, at);
      read.forEach((entry, k) => values.set(k, entry.value));
    },
    async get(key) {
      if (!values.has(key)) {
        await snapshot.prefetch(key.startsWith(licPrefix) ? licenseFamilyKeys(key.slice(licPrefix.length)) : [key]);
      }
      return values.get(key);
    }
  };
  return snapshot;
}

/**
 * Writes that go to memory over a snapshot: what `upsertEntitlement` would
 * have written, readable back, and thrown away with the object.
 * @param {{get: function(string): Promise<string|null>}} snapshot Snapshot.
 * @returns {Object} A KV-shaped store.
 */
export function overlayOf(snapshot) {
  const writes = new Map();
  return {
    async get(key) {
      return writes.has(key) ? writes.get(key) : snapshot.get(key);
    },
    async put(key, value) {
      writes.set(key, value === undefined || value === null ? null : String(value));
    },
    async delete(key) {
      writes.set(key, null);
    }
  };
}

/**
 * The answer the claim and license routes give for a record, in the order
 * index.js `respondWithToken` asks.
 * @param {Object} record Entitlement record.
 * @param {number} now Unix seconds.
 * @returns {"pending"|"pro"|"declined"|"suspended"|"inactive"} Answer.
 */
function answerFor(record, now) {
  if (isAwaitingPayment(record)) {
    return "pending";
  }
  if (isTokenIssuable(record, now)) {
    return "pro";
  }
  if (isSuspended(record, now)) {
    return isDeclined(record) ? "declined" : "suspended";
  }
  return "inactive";
}

/**
 * What a customer can see of a record: the projection the checks compare.
 * @param {Object|null} record Entitlement record, or null for none.
 * @param {number} now Unix seconds.
 * @returns {{answer: string, open: boolean, cancelScheduled: boolean, periodEnd: number|null}} View.
 */
export function customerView(record, now) {
  if (!record || typeof record !== "object") {
    return { answer: "none", open: false, cancelScheduled: false, periodEnd: null };
  }
  return {
    answer: answerFor(record, now),
    open: isOpenSubscription(record),
    cancelScheduled: record.cancelScheduled === true,
    periodEnd: Number.isFinite(record.periodEnd) ? record.periodEnd : null
  };
}

/**
 * Whether two period ends name different periods. No end at all is no
 * expiry (license.js `isTokenIssuable`), not an expired one; two ends both
 * over give the same answer whatever they are.
 * @param {number|null} a Period end.
 * @param {number|null} b Period end.
 * @param {number} now Unix seconds.
 * @returns {boolean} Whether they differ in a way that matters.
 */
export function periodsDiffer(a, b, now) {
  const over = (x) => x !== null && x <= now;
  if (over(a) && over(b)) {
    return false;
  }
  if (a === null || b === null) {
    return a !== b;
  }
  return Math.abs(a - b) > PERIOD_TOLERANCE_SECONDS;
}

/**
 * Compare what the ledger hands a customer with what it would after the
 * provider's current state was delivered.
 * @param {Object} ours `customerView` of the ledger now.
 * @param {Object} theirs `customerView` after the replay.
 * @param {number} now Unix seconds.
 * @returns {{severity: "access"|"state", fields: string[]}|null} The difference, or null.
 */
export function compareViews(ours, theirs, now) {
  if (ours.answer !== theirs.answer) {
    return { severity: "access", fields: ["answer"] };
  }
  const fields = ["open", "cancelScheduled"].filter((f) => ours[f] !== theirs[f]);
  if (periodsDiffer(ours.periodEnd, theirs.periodEnd, now)) {
    fields.push("periodEnd");
  }
  return fields.length ? { severity: "state", fields } : null;
}

/** The index keys `resolveExistingLicenseId` reads for an update, in its order. */
function indexKeysOf(update) {
  const keys = [];
  if (update.subscriptionId) {
    keys.push(subscriptionKey(update.provider, update.subscriptionId));
  }
  if (update.claimId) {
    keys.push(claimKey(update.provider, update.claimId));
  }
  if (update.paymentId) {
    keys.push(paymentKey(update.provider, update.paymentId));
  }
  return keys;
}

/**
 * The license an update would land on through an index, read from the
 * snapshot, or null.
 * @param {Object} snapshot Snapshot.
 * @param {Object} update Entitlement update descriptor.
 * @returns {Promise<string|null>} License id.
 */
export async function indexedLicenseId(snapshot, update) {
  for (const key of indexKeysOf(update)) {
    const found = await snapshot.get(key);
    if (found) {
      return found;
    }
  }
  return null;
}

/**
 * Read in two statements everything the replays of `updates` will ask for:
 * their index keys, then the families of the licenses those name, or, for
 * an update no index names, of the license `upsertEntitlement` would derive.
 * A derived family is read from D1 alone: a KV-era record was written with
 * its index, so a missing index in both stores means no record, and reading
 * five absent keys from KV per new subscription is what would spend the budget.
 * @param {Object} ctx Run context (`snapshot`, `idSecret`).
 * @param {Object[]} updates Mapped updates.
 * @returns {Promise<void>} Resolves when read.
 */
export async function prefetchFor(ctx, updates) {
  await ctx.snapshot.prefetch(updates.flatMap(indexKeysOf));
  const found = new Set();
  const derived = new Set();
  for (const update of updates) {
    const id = await indexedLicenseId(ctx.snapshot, update);
    if (id) {
      found.add(id);
      continue;
    }
    const guess = await deriveLicenseId(ctx.idSecret, update.provider, update.subscriptionId || update.claimId || "");
    if (guess) {
      derived.add(guess);
    }
  }
  await ctx.snapshot.prefetch([...found].flatMap(licenseFamilyKeys));
  await ctx.snapshot.prefetch([...derived].filter((id) => !found.has(id)).flatMap(licenseFamilyKeys), false);
}

/**
 * Apply an update to a throwaway copy of the ledger and read back the record.
 * @param {Object} ctx Run context (`snapshot`, `idSecret`, `now`).
 * @param {Object} update Entitlement update descriptor.
 * @returns {Promise<{record: Object|null, created: boolean, missing: boolean}>} Outcome.
 */
export async function replay(ctx, update) {
  const overlay = overlayOf(ctx.snapshot);
  const result = await upsertEntitlement(overlay, update, {
    idSecret: ctx.idSecret,
    now: ctx.now,
    generateId: () => "reconcile-new-license"
  });
  if (result.missing || !result.record) {
    return { record: null, created: false, missing: true };
  }
  return { record: await getEntitlement(overlay, result.record.licenseId), created: result.created, missing: false };
}

/**
 * A finding: one difference between a provider and the ledger.
 * @param {Object} subject `{provider, check, subject}`.
 * @param {string} check Check name.
 * @param {string} severity "access" | "state" | "money".
 * @param {string|null} licenseId License, when there is one.
 * @param {Object} detail Projections and reason codes, never a provider body.
 * @returns {Object} Finding.
 */
export function finding(subject, check, severity, licenseId, detail) {
  return {
    id: `${subject.provider}:${check}:${subject.subject}`,
    provider: subject.provider,
    check,
    subject: subject.subject,
    licenseId: licenseId || null,
    severity,
    detail
  };
}

/**
 * Replay one subject and compare. `subject` names the provider, the check
 * and the provider's id, carries the mapped `update`, the provider's raw
 * `providerStatus` (a reason code for the detail, never a body), and
 * `wantsLicence(theirs)`: whether a missing license is a finding.
 * @param {Object} ctx Run context.
 * @param {Object} subject Subject.
 * @returns {Promise<{findings: Object[], covered: string[], licenseId: string|null, record: Object|null}>}
 *   What was found, the finding ids this subject settles, and the license's record as it stands.
 */
export async function evaluate(ctx, subject) {
  const covered = [`${subject.provider}:${subject.check}:${subject.subject}`, `${subject.provider}:${subject.missingCheck}:${subject.subject}`];
  const r = await replay(ctx, subject.update);
  if (r.missing) {
    return { findings: [], covered, licenseId: null, record: null };
  }
  const theirs = customerView(r.record, ctx.now);
  if (r.created) {
    const missing = subject.wantsLicence(theirs)
      ? [finding(subject, subject.missingCheck, "access", null, { theirs, providerStatus: subject.providerStatus })]
      : [];
    return { findings: missing, covered, licenseId: null, record: null };
  }
  const record = await getEntitlement(ctx.snapshot, r.record.licenseId);
  const ours = customerView(record, ctx.now);
  const diff = compareViews(ours, theirs, ctx.now);
  const found = diff
    ? [finding(subject, subject.check, diff.severity, r.record.licenseId, { ours, theirs, fields: diff.fields, providerStatus: subject.providerStatus })]
    : [];
  return { findings: found, covered, licenseId: r.record.licenseId, record };
}

/**
 * The webhook a Creem subscription's current state would have arrived as:
 * `subscription.canceled` for a cancelled one, `subscription.paid` when its
 * latest transaction is paid (so a renewal whose event was lost is seen),
 * and `subscription.update` otherwise. Dated by the subscription's own last
 * update, so a delivery the ledger already holds is as stale to the replay
 * as its redelivery would be to the webhook; without one, by the read.
 * @param {Object} sub Creem SubscriptionEntity.
 * @param {number} now Unix seconds.
 * @returns {Object} A Creem event.
 */
export function creemSubscriptionEvent(sub, now) {
  const status = String(sub.status || "");
  const last = sub.last_transaction && typeof sub.last_transaction === "object" ? sub.last_transaction : null;
  let eventType = "subscription.update";
  if (status === "canceled") {
    eventType = "subscription.canceled";
  } else if (last && String(last.status) === "paid") {
    eventType = "subscription.paid";
  }
  const updated = Date.parse(sub.updated_at);
  return { id: `reconcile:${sub.id}`, eventType, created_at: Number.isFinite(updated) ? updated : now * 1000, object: sub };
}

/** The product a Creem subscription names, as an id. */
function creemProductId(sub) {
  const product = sub.product;
  if (typeof product === "string") {
    return product;
  }
  if (product && typeof product.id === "string") {
    return product.id;
  }
  const item = Array.isArray(sub.items) ? sub.items[0] : null;
  return item && typeof item.product_id === "string" ? item.product_id : "";
}

/**
 * The subject for one Creem subscription, or null when its webhook would not
 * have been applied (another product, a test-mode object on a live worker).
 * @param {Object} sub Creem SubscriptionEntity.
 * @param {Object} env Worker env bindings.
 * @param {number} now Unix seconds.
 * @returns {Object|null} Subject.
 */
export function creemSubscriptionSubject(sub, env, now) {
  if (productVerdict(creemProductId(sub), env) === "unlisted") {
    return null;
  }
  const mapped = mapCreemEvent(creemSubscriptionEvent(sub, now), env);
  if (!mapped.handled) {
    return null;
  }
  const status = String(sub.status || "");
  return {
    provider: "creem",
    check: "subscription_state",
    missingCheck: "missing_licence",
    subject: String(sub.id),
    update: mapped.update,
    providerStatus: status,
    wantsLicence: (theirs) => theirs.answer === "pro" || CREEM_LIVE_STATUSES.has(status)
  };
}

/**
 * The finding for a Creem subscription whose license runs later than the
 * period Creem bills, or for ever. A replay cannot see this one: every Creem
 * period is a floor (creem.js `periodEndIsFloor`), so delivering the
 * provider's state again can only lengthen it.
 * @param {Object} sub Creem SubscriptionEntity.
 * @param {Object|null} record The license's record.
 * @param {string|null} licenseId License id.
 * @param {number} now Unix seconds.
 * @returns {Object|null} Finding.
 */
export function creemPeriodOverhang(sub, record, licenseId, now) {
  if (!record || String(sub.status) === "canceled") {
    return null;
  }
  const billed = isoSeconds(sub.current_period_end_date);
  const ours = Number.isFinite(record.periodEnd) ? record.periodEnd : null;
  if (!billed || (ours !== null && ours <= now)) {
    return null;
  }
  if (ours !== null && ours <= billed + PERIOD_TOLERANCE_SECONDS) {
    return null;
  }
  return finding({ provider: "creem", subject: String(sub.id) }, "period_overhang", "access", licenseId, {
    ours: customerView(record, now),
    billedPeriodEnd: billed,
    providerStatus: String(sub.status || "")
  });
}

/**
 * Whether money going back on a Creem transaction could change what the
 * license hands out: it bought the period the license is in (its id is the
 * period's payment), or the license names none and this is the
 * subscription's latest transaction, or a one-off purchase's. A refund of an
 * earlier month leaves the month in hand alone, so replaying it could only
 * disturb the store's bookkeeping, and with no payment id on record its
 * fallback reads the latest charge as the one refunded.
 * @param {Object} record The license's record.
 * @param {Object} txn Creem TransactionEntity.
 * @param {Map<string, string>} lastBySubscription Latest transaction id per subscription id.
 * @returns {boolean}
 */
export function reversalCouldMatter(record, txn, lastBySubscription) {
  const id = String(txn.id);
  if (typeof record.periodPaymentId === "string" && record.periodPaymentId) {
    return record.periodPaymentId === id;
  }
  const subscription = typeof txn.subscription === "string" ? txn.subscription : "";
  return !subscription || lastBySubscription.get(subscription) === id;
}

/**
 * The webhook that money going back on a Creem transaction would have
 * arrived as, or null when the transaction gave nothing back.
 * @param {Object} txn Creem TransactionEntity.
 * @param {number} now Unix seconds.
 * @returns {Object|null} A Creem event.
 */
export function creemReversalEvent(txn, now) {
  const status = String(txn.status);
  const object = {
    id: `reconcile:${txn.id}`,
    transaction: txn,
    subscription: txn.subscription,
    customer: txn.customer,
    refund_amount: txn.refunded_amount,
    mode: txn.mode
  };
  if (status === "chargedBack") {
    return { id: object.id, eventType: "dispute.created", created_at: now * 1000, object };
  }
  return status === "refunded" || status === "partialRefund"
    ? { id: object.id, eventType: "refund.created", created_at: now * 1000, object }
    : null;
}

/**
 * The subject for one Mercado Pago subscription (preapproval).
 * @param {Object} preapproval Preapproval from the search.
 * @param {Object} env Worker env bindings.
 * @returns {Object|null} Subject.
 */
export function mercadoPagoPreapprovalSubject(preapproval, env) {
  const mapped = mapMercadoPagoResource("subscription_preapproval", preapproval, env);
  if (!mapped.handled) {
    return null;
  }
  const status = String(preapproval.status || "");
  return {
    provider: "mercadopago",
    check: "subscription_state",
    missingCheck: "missing_licence",
    subject: String(preapproval.id),
    update: mapped.update,
    providerStatus: status,
    // A preapproval nobody authorized is an abandoned checkout, not a sale.
    wantsLicence: (theirs) => theirs.answer === "pro" || status === "authorized" || status === "paused"
  };
}

/**
 * The subject for one Mercado Pago payment.
 * @param {Object} payment Payment from the search.
 * @param {Object} env Worker env bindings.
 * @returns {Object|null} Subject.
 */
export function mercadoPagoPaymentSubject(payment, env) {
  const mapped = mapMercadoPagoResource("payment", payment, env);
  if (!mapped.handled) {
    return null;
  }
  return {
    provider: "mercadopago",
    check: "payment_state",
    missingCheck: "payment_missing_licence",
    subject: String(payment.id),
    update: mapped.update,
    providerStatus: String(payment.status || ""),
    // A payment whose access is over is revenue, not a customer locked out.
    wantsLicence: (theirs) => theirs.answer === "pro"
  };
}
