/**
 * KV helpers for entitlement storage.
 *
 * Every function takes the KV namespace as its first argument (never a global),
 * so the whole module is testable against a small in-memory fake.
 *
 * Key space:
 *   event:<provider>:<eventId>            -> "1"        (idempotency, 30d TTL)
 *   lic:<licenseId>                       -> record JSON
 *   claim:<provider>:<sessionOrPaymentId> -> licenseId   (90d TTL)
 *   pay:<provider>:<paymentId>            -> licenseId   (400d TTL)
 *   sub:<provider>:<subscriptionId>       -> licenseId
 *   paid:<licenseId>                      -> {paidAt?, periodEnd?} (a payment was confirmed: the latest one)
 *   ended:<licenseId>                     -> {endedAt, periodEnd, periodEndIfPaid?, paidAtWhenEnded?} (subscription deleted)
 *   reversed:<licenseId>                  -> {reversedChargeAt, reversedAt, reversedChargeGuessed?, reversedPaymentId?, reversedPayments?} (money given back)
 *   charged:<licenseId>                   -> chargedAt  (latest charge that went through)
 *   refused:<provider>:<eventId>          -> unix secs  (API first refused its resource, 30d TTL)
 *
 * With a D1 binding, which every production deploy has, this store is handed
 * a ledger transaction instead of the KV namespace (src/ledger.js): each
 * webhook is one optimistic transaction that commits only if nothing it read
 * has changed, and runs again on fresh reads when something has. Two webhooks
 * for one license then behave as if processed one after the other, in the
 * order they committed, and `isStaleUpdate` decides which status stands
 * (test/webhook-order.test.mjs forces the race on all three rails). Whatever
 * still depends on delivery order depends on that order too: see the README,
 * "What concurrency can still do". What follows is the KV-only fallback.
 *
 * KV has no compare-and-swap, so two webhooks for one license processed at the
 * same time can each read the record, and the later write wins with the other's
 * change lost. A fact that never changes back once true (a confirmed payment, a
 * deletion, a charge that went through or money given back, the last two
 * meant only to move on to a later charge) is therefore also kept in a key of
 * its own that only that fact ever writes, and is read back over the record, so
 * a concurrent write of an older copy cannot lose it. KV is also eventually
 * consistent, so another edge location may not see such a key for up to about
 * a minute: the fact is then late, not lost. Changes that are not one-way (an
 * ordinary status or period update, a charge that was turned down) can still
 * be lost that way. The charge's key is read again just before it is written
 * and is written only for a later charge than the one read, so an earlier
 * charge processed alongside a later one can set it back, but only when the
 * later one's write lands in the instant between that read and that write, or
 * at an edge location that has not seen the later one yet. The payment's key
 * works the same way, and says when the latest payment was made and the period
 * it named, so a payment made before a Stripe deletion still restores the
 * period the deletion ended when the two are processed at once, whichever
 * record wins (the deletion's key says which payment it already knew of).
 * The refund's key is written from the record as it was read, so the refund
 * of a later charge processed at the same moment as the refund of an earlier
 * one can still be lost.
 *
 * What it can no longer do is split one customer into two licenses. The first
 * events for a new license (a checkout and its subscription's first event)
 * processed at once each find no license, neither being able to see the
 * other's write, and each used to mint a random id — leaving the claim index
 * pointing at one record and the subscription index, which every later event
 * follows, at the other, so the claimed copy never heard of a renewal or a
 * cancellation. A new license's id is now derived from the subscription (or
 * the one-off payment) it belongs to, so writers who cannot see each other
 * still agree: see `deriveLicenseId`.
 *
 * Closing the rest of that is what the D1 ledger above does; without D1 the
 * worker has no conditional write to do it with.
 */

"use strict";

import { deriveLicenseId, dunningStateAt, generateLicenseId, periodEndForPlan } from "./license.js";

/** Idempotency markers live 30 days — well past any provider retry window. */
export const EVENT_TTL_SECONDS = 2592000;

/** Checkout-session -> license lookups live 90 days. */
export const CLAIM_TTL_SECONDS = 7776000;

/**
 * Payment -> license lookups live 400 days.
 *
 * This index exists so that money going back can find the access it bought:
 * a refunded or disputed charge names its payment and nothing else we know.
 * It therefore has to outlive the longest thing a single payment can buy — a
 * year — plus the card networks' dispute windows, which run to 120 days from
 * the transaction and can be opened near the end of the term. 400 days covers
 * both with room, and is still a bound, so the store does not grow for ever.
 */
export const PAYMENT_TTL_SECONDS = 34560000;

/**
 * A refunded charge is still what paid for the current period when that period
 * ends up to a week past the charge's own plan interval. A subscription's
 * period runs to its next scheduled charge, which is not counted from the
 * moment the charge went through; the next charge's period ends weeks later.
 */
export const REVERSAL_SLACK_SECONDS = 604800;

/**
 * Key for an event idempotency marker.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} eventId Provider event id.
 * @returns {string} KV key.
 */
export function eventKey(provider, eventId) {
  return `event:${provider}:${eventId}`;
}

/**
 * Key for an entitlement record.
 * @param {string} licenseId Opaque license id.
 * @returns {string} KV key.
 */
export function licenseKey(licenseId) {
  return `lic:${licenseId}`;
}

/**
 * Key for a checkout-session / payment claim lookup.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} claimId Checkout session id or payment id.
 * @returns {string} KV key.
 */
export function claimKey(provider, claimId) {
  return `claim:${provider}:${claimId}`;
}

/**
 * Key for the subscription -> license index.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} subscriptionId Subscription / preapproval id.
 * @returns {string} KV key.
 */
export function subscriptionKey(provider, subscriptionId) {
  return `sub:${provider}:${subscriptionId}`;
}

/**
 * Key for the payment -> license index.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} paymentId Payment intent / payment id.
 * @returns {string} KV key.
 */
export function paymentKey(provider, paymentId) {
  return `pay:${provider}:${paymentId}`;
}

/**
 * Key for the marker that a payment was confirmed for a license.
 * @param {string} licenseId Opaque license id.
 * @returns {string} KV key.
 */
export function paidKey(licenseId) {
  return `paid:${licenseId}`;
}

/**
 * Key for the marker a deleted subscription leaves on its license.
 * @param {string} licenseId Opaque license id.
 * @returns {string} KV key.
 */
export function endedKey(licenseId) {
  return `ended:${licenseId}`;
}

/**
 * Key for the latest charge whose money went back on a license.
 * @param {string} licenseId Opaque license id.
 * @returns {string} KV key.
 */
export function reversedKey(licenseId) {
  return `reversed:${licenseId}`;
}

/**
 * Key for when the latest charge that went through on a license was made.
 * @param {string} licenseId Opaque license id.
 * @returns {string} KV key.
 */
export function chargedKey(licenseId) {
  return `charged:${licenseId}`;
}

/**
 * Key for when a subscription was said to owe money: its debts, as the
 * record's log holds them (VG-121).
 * @param {string} licenseId Opaque license id.
 * @returns {string} KV key.
 */
export function owedKey(licenseId) {
  return `owed:${licenseId}`;
}

/**
 * Check-then-set the idempotency marker for a webhook event.
 * @param {Object} kv KV namespace.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} eventId Provider event id.
 * @returns {Promise<boolean>} True when this is the first time we saw the event.
 */
export async function markEventSeen(kv, provider, eventId) {
  if (!eventId) {
    return true;
  }
  const key = eventKey(provider, eventId);
  const existing = await kv.get(key);
  if (existing) {
    return false;
  }
  await kv.put(key, "1", { expirationTtl: EVENT_TTL_SECONDS });
  return true;
}

/**
 * Key for when a notification's resource was first refused by the provider's
 * API (not found, forbidden).
 * @param {string} provider "mercadopago".
 * @param {string} eventId Notification id.
 * @returns {string} KV key.
 */
export function refusedKey(provider, eventId) {
  return `refused:${provider}:${eventId}`;
}

/**
 * Remember when a notification's resource was first refused, and say how
 * long ago that was. The first refusal is now.
 * @param {Object} kv KV namespace.
 * @param {string} provider "mercadopago".
 * @param {string} eventId Notification id.
 * @param {number} now Unix seconds.
 * @returns {Promise<number>} Seconds since the first refusal.
 */
export async function noteRefusal(kv, provider, eventId, now) {
  if (!eventId) {
    return 0;
  }
  const key = refusedKey(provider, eventId);
  const first = Number(await kv.get(key));
  if (Number.isFinite(first) && first > 0) {
    return now - first;
  }
  await kv.put(key, String(now), { expirationTtl: EVENT_TTL_SECONDS });
  return 0;
}

/**
 * Drop an event idempotency marker.
 *
 * Called when processing failed after the marker was set, so the provider's
 * retry is processed instead of being dismissed as a replay.
 *
 * @param {Object} kv KV namespace.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} eventId Provider event id.
 * @returns {Promise<void>} Resolves when cleared.
 */
export async function clearEventSeen(kv, provider, eventId) {
  if (!eventId) {
    return;
  }
  await kv.delete(eventKey(provider, eventId));
}

/**
 * Read an entitlement record, with the facts kept in their own keys applied.
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @returns {Promise<Object|null>} Record or null.
 */
export async function getEntitlement(kv, licenseId) {
  if (!licenseId) {
    return null;
  }
  const record = parseRecord(await kv.get(licenseKey(licenseId)));
  // Nothing stored or readable (null), or a stored falsy value, comes back as
  // it is, with none of the keys below read.
  if (!record) {
    return record;
  }
  // A record still saying "unpaid" may have lost a confirmation to a
  // concurrent write; the confirmation's own key settles it.
  let payment;
  const readPayment = async () => {
    if (payment === undefined) {
      payment = await readPaid(kv, licenseId);
    }
    return payment;
  };
  if (record.paid === false && (await readPayment())) {
    record.paid = true;
  }
  // Likewise a subscription's record that does not show its deletion, and
  // the debts a cancelled one may have lost (VG-121).
  await applyCancellationKeys(kv, licenseId, record);
  // A payment made before a Stripe deletion that ended a period it did not
  // know to be paid restores that period (see upsertEntitlement), also when
  // the payment was processed at the same moment as the deletion and one of
  // the two records lost the other's write: the payment's own key says when
  // it was made and what it paid for. Only a payment later than any the
  // deletion knew of: one it knew of did not make it paid up.
  if (Number.isFinite(record.endedAt) && Number.isFinite(record.periodEndIfPaid)) {
    restorePeriodFromPaidKey(record, await readPayment());
  }
  // And the latest charge that went through, which still buys its interval
  // unless the subscription was deleted. Before the refund below, so money
  // given back still ends the period it paid for.
  if (!Number.isFinite(record.endedAt)) {
    applyChargedKey(record, await readCharged(kv, licenseId));
    // A Mercado Pago subscription runs to exactly what that charge bought, on
    // every read too: on KV a notice processed alongside the charge can have
    // written the record without it, with its next charge date as the period.
    if (record.provider === "mercadopago") {
      holdToPaidPeriod(record);
    }
  }
  // And money given back. Both providers report it: Mercado Pago on the
  // payment itself, Stripe as a refunded charge or a dispute. The key is read
  // over the record because a refund processed alongside another event can
  // lose its write, and money that went back must not come back with it.
  applyReversalKey(record, await readReversal(kv, licenseId));
  return record;
}

/**
 * Parse a stored record: null when nothing is stored or it is not JSON.
 * @param {string|null} raw Stored value.
 * @returns {*} Parsed value, or null.
 */
function parseRecord(raw) {
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Apply the deletion a subscription's `ended:` key holds, when it holds one.
 * @param {Object} record Record being read.
 * @param {Object|null} ended Marker from `readEnded`.
 * @returns {void}
 */
function applyEndedMarker(record, ended) {
  if (!ended) {
    return;
  }
  record.status = "canceled";
  record.endedAt = ended.endedAt;
  capPeriodEnd(record, ended.periodEnd);
  if (Number.isFinite(ended.periodEndIfPaid)) {
    record.periodEndIfPaid = ended.periodEndIfPaid;
  }
  if (Number.isFinite(ended.paidAtWhenEnded)) {
    record.paidAtWhenEnded = ended.paidAtWhenEnded;
  }
}

/**
 * Apply the keys a cancellation can lose a race to on KV alone (VG-121), and
 * judge the cancellation again when they told the record of a debt its
 * writer did not weigh. Each writer of a race read the record before the
 * other wrote, so whichever record won was judged without the other's fact:
 * the cancellation's record kept the period of a subscription that owed,
 * with the debt lost with the past due's record; or the past due's record,
 * read with the deletion's `ended:` key applied over it, held the period the
 * deletion kept. So a cancelled record is read with the debts in `owed:` its
 * log lacks added to it, and its period ends at the cancellation if a debt
 * was open then, as `capLateDunning` ends it for a debt processed after the
 * cancellation, when the news is a debt the judgement can weigh:
 *   - dated at or before the cancellation, the only facts the judgement reads
 *     (`dunningStateAt`). A later failed invoice counted, and a payment's
 *     record written over it was judged again and cut (Codex, second review
 *     of #134);
 *   - no older than the latest `DUNNING_FACTS_KEPT` facts the log keeps
 *     (`debtsWithinLog`), so the log still holds every fact after it, the
 *     payment that cleared it among them. For a debt from `owed:`, an older
 *     one may be one the log trimmed with that payment (Codex, first review);
 *     for the `ended:` key, which says only that the deletion is news, the
 *     debts the record itself holds count by the same rule: a payment raced
 *     with a delayed deletion trims the clearing payment as it adds its own,
 *     and judged by the old debt it kept, a paid period was cut (Codex,
 *     review of group 11).
 * A record written with every fact it needs (every record on D1, and on KV
 * every one no race touched) reads as written.
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @param {Object} record Record being read.
 * @returns {Promise<void>} Resolves when applied.
 */
async function applyCancellationKeys(kv, licenseId, record) {
  let heard = false;
  if (record.subscriptionId && !Number.isFinite(record.endedAt)) {
    const ended = await readEnded(kv, licenseId);
    applyEndedMarker(record, ended);
    heard = Boolean(ended);
  }
  const cancelAt = cancellationTime(record);
  if (cancelAt === null) {
    return;
  }
  const held = heard ? debtsWithinLog(record, debtsIn(record)) : [];
  const added = mergeDebts(record, debtsWithinLog(record, await readOwed(kv, licenseId)));
  if ([...held, ...added].some(([at]) => at <= cancelAt)) {
    endOwingPeriodAtCancellation(record);
  }
}

/**
 * The debts the record's log holds (`DEBT_KINDS`), in time order.
 * @param {Object} record Record being read.
 * @returns {Array} Debt facts.
 */
function debtsIn(record) {
  return Array.isArray(record.dunningFacts)
    ? record.dunningFacts.filter((fact) => Array.isArray(fact) && DEBT_KINDS.includes(fact[1]))
    : [];
}

/**
 * The debts no older than the oldest of the latest `DUNNING_FACTS_KEPT`
 * facts of the record's log: the span `keptFacts` never trims. A debt in it
 * that the log lacks is one its writer never saw. An older one may be a debt
 * the log trimmed together with the payment that cleared it, and added back
 * alone it reads as open: a cancellation that kept a paid period lost it
 * when a debt dated after the cancellation was the one the log anchored.
 * @param {Object} record Record being read.
 * @param {Array} debts Facts from `readOwed`.
 * @returns {Array} The debts the log would still hold had it seen them.
 */
function debtsWithinLog(record, debts) {
  const facts = Array.isArray(record.dunningFacts) ? record.dunningFacts.filter(Array.isArray) : [];
  if (facts.length < DUNNING_FACTS_KEPT) {
    return debts;
  }
  const horizon = facts[facts.length - DUNNING_FACTS_KEPT][0];
  return debts.filter(([at]) => at >= horizon);
}

/**
 * Add the debts from `owed:` that the record's log lacks, in time order.
 * @param {Object} record Record being read.
 * @param {Array} debts Facts from `readOwed`.
 * @returns {Array} The debts added.
 */
function mergeDebts(record, debts) {
  const facts = Array.isArray(record.dunningFacts) ? record.dunningFacts.filter(Array.isArray) : [];
  const unseen = debts.filter(([at, kind]) => !facts.some(([seen, seenKind]) => seen === at && seenKind === kind));
  if (unseen.length) {
    record.dunningFacts = [...facts, ...unseen].sort((a, b) => a[0] - b[0]);
  }
  return unseen;
}

/** The kinds of fact `owed:` keeps: the debts (`noteDunning`). */
const DEBT_KINDS = ["owed", "owedIfOwing"];

/**
 * Read the debts kept in `owed:`, oldest first; none when the key is absent
 * or unreadable, and no entry that is not a dated debt.
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @returns {Promise<Array<[number, string]>>} Debts.
 */
async function readOwed(kv, licenseId) {
  const stored = parseRecord(await kv.get(owedKey(licenseId)));
  return Array.isArray(stored)
    ? stored.filter((fact) => Array.isArray(fact) && Number.isFinite(fact[0]) && DEBT_KINDS.includes(fact[1])).map(([at, kind]) => [Math.floor(at), kind])
    : [];
}

/**
 * Keep the debts an update states in `owed:`, beside the record (VG-121).
 * Only an update that states one writes it: a payment or a return to active
 * that rewrote the key from what it read before a debt processed at the same
 * moment was written would erase that debt from both copies. Read again just
 * before the write and merged with it, as `reversed:` is, and the latest
 * `DUNNING_FACTS_KEPT` kept; nothing is written when the key already holds
 * them all, so a resent event costs no write.
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @param {Object} update Entitlement update descriptor.
 * @returns {Promise<void>} Resolves when written, or at once.
 */
async function putOwed(kv, licenseId, update) {
  const debts = [[update.pastDueAt, "owed"], [update.owedIfOwingAt, "owedIfOwing"]]
    .filter(([at]) => Number.isFinite(at))
    .map(([at, kind]) => [Math.floor(at), kind]);
  if (!debts.length) {
    return;
  }
  const holder = { dunningFacts: await readOwed(kv, licenseId) };
  if (mergeDebts(holder, debts).length) {
    await kv.put(owedKey(licenseId), JSON.stringify(holder.dunningFacts.slice(-DUNNING_FACTS_KEPT)));
  }
}

/**
 * Give a deleted subscription back the period a payment from its `paid:` key restores.
 * @param {Object} record Deleted subscription's record being read.
 * @param {Object|null} paid Payment from `readPaid`.
 * @returns {void}
 */
function restorePeriodFromPaidKey(record, paid) {
  if (paid && Number.isFinite(paid.paidAt) && !(record.paidAtWhenEnded >= paid.paidAt)) {
    const restored = periodRestoredBy(record, { occurredAt: paid.paidAt, periodEnd: paid.periodEnd });
    if (restored !== null && !(record.periodEnd >= restored.end)) {
      record.periodEnd = restored.end;
      record.paid = true;
      // The key names no payment; one looked up in the log does.
      if (restored.named) {
        notePeriodBoughtBy(record, restored.paymentId);
      }
    }
  }
}

/**
 * Count the charge in the `charged:` key when it is later than the record's own.
 * @param {Object} record Record being read.
 * @param {number|null} chargedAt Unix seconds from `readCharged`.
 * @returns {void}
 */
function applyChargedKey(record, chargedAt) {
  if (chargedAt !== null && !(record.chargedAt >= chargedAt)) {
    record.chargedAt = chargedAt;
    extendForCharge(record, chargedAt);
  }
}

/**
 * Apply the money given back that the `reversed:` key holds, when it holds
 * any, with the payment it names: the key stores it as `reversedPaymentId`
 * and `noteReversal` reads an update's `paymentId`. Passed as it is, the name
 * was dropped, and a record written over by an older copy judged the refund
 * by the arithmetic alone: a refund of an older payment made late, whose
 * charge seemed to cover the period, ended a month another payment bought
 * (VG-131).
 * @param {Object} record Record being read.
 * @param {Object|null} reversal Reversal from `readReversal`.
 * @returns {void}
 */
function applyReversalKey(record, reversal) {
  if (reversal) {
    mergeReversedPayments(record, reversal.reversedPayments);
    noteReversal(record, { ...reversal, paymentId: reversal.reversedPaymentId }, reversal.reversedAt);
    endReversedPeriod(record);
  }
}

/**
 * Read the marker a deleted subscription left on its license: when it ended,
 * the period it left, the period a payment made before it would restore, and
 * when the latest payment it knew of was made.
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @returns {Promise<{endedAt: number, periodEnd: number, periodEndIfPaid?: number, paidAtWhenEnded?: number}|null>} Marker or null.
 */
async function readEnded(kv, licenseId) {
  const raw = await kv.get(endedKey(licenseId));
  if (!raw) {
    return null;
  }
  try {
    const ended = JSON.parse(raw);
    return ended && Number.isFinite(ended.endedAt) && Number.isFinite(ended.periodEnd) ? ended : null;
  } catch {
    return null;
  }
}

/**
 * Read the payment confirmed on a license: when the latest one was made and
 * the period end it named. A key that holds "1" (written before the key held
 * more) or an undated payment says only that one was confirmed.
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @returns {Promise<{paidAt?: number, periodEnd?: number}|null>} Payment, or null when none was confirmed.
 */
async function readPaid(kv, licenseId) {
  const raw = await kv.get(paidKey(licenseId));
  if (!raw) {
    return null;
  }
  let paid = null;
  try {
    paid = JSON.parse(raw);
  } catch {
    paid = null;
  }
  return paid && typeof paid === "object" ? paid : {};
}

/**
 * Keep a confirmed payment in its own key: when it was made, and the period
 * end it named (an invoice's; a checkout names none). Read again first, as
 * for a charge: only a later payment moves the key on, and never one made
 * after the subscription's deletion past one made before it, which is the
 * one that can restore the period the deletion ended.
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @param {Object} record Record being written.
 * @param {Object} update The paid update.
 * @returns {Promise<void>} Resolves when written, or at once when the key
 *   already holds as late a payment.
 */
async function putPaid(kv, licenseId, record, update) {
  const paidAt = Number.isFinite(update.occurredAt) ? Math.floor(update.occurredAt) : undefined;
  const stored = await readPaid(kv, licenseId);
  if (stored) {
    const later = paidAt !== undefined && !(stored.paidAt >= paidAt);
    const pastDeletion = Number.isFinite(record.endedAt) && paidAt > record.endedAt && stored.paidAt <= record.endedAt;
    if (!later || pastDeletion) {
      return;
    }
  }
  await kv.put(paidKey(licenseId), JSON.stringify({
    paidAt,
    periodEnd: Number.isFinite(update.periodEnd) ? Math.floor(update.periodEnd) : undefined
  }));
}

/**
 * Read the money given back on a license: the latest charge's reversal, the
 * payment it names, and every payment whose money went back (`reversedPayments`).
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @returns {Promise<{reversedChargeAt: number, reversedAt: number, reversedPaymentId?: string, reversedPayments?: Object}|null>} Reversal or null.
 */
async function readReversal(kv, licenseId) {
  const raw = await kv.get(reversedKey(licenseId));
  if (!raw) {
    return null;
  }
  try {
    const reversal = JSON.parse(raw);
    // `reversedPaymentId` is newer than this key and absent from reversals
    // stored before it, which is why `endReversedPeriod` still has its
    // arithmetic fallback.
    return reversal && Number.isFinite(reversal.reversedChargeAt) && Number.isFinite(reversal.reversedAt)
      ? reversal
      : null;
  } catch {
    return null;
  }
}

/**
 * Read when the latest charge that went through on a license was made.
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @returns {Promise<number|null>} Unix seconds or null.
 */
async function readCharged(kv, licenseId) {
  const raw = await kv.get(chargedKey(licenseId));
  const chargedAt = raw ? Number(raw) : NaN;
  return Number.isFinite(chargedAt) ? chargedAt : null;
}

/**
 * Write an entitlement record verbatim.
 * @param {Object} kv KV namespace.
 * @param {Object} record Entitlement record.
 * @returns {Promise<Object>} The same record.
 */
export async function putEntitlement(kv, record) {
  await kv.put(licenseKey(record.licenseId), JSON.stringify(record));
  return record;
}

/**
 * Delete an entitlement record (does not clear the indices that point at it;
 * a dangling index resolves to null and is treated as not_found).
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @returns {Promise<void>} Resolves when deleted.
 */
export async function deleteEntitlement(kv, licenseId) {
  await kv.delete(licenseKey(licenseId));
}

/**
 * Resolve the license id recorded for a checkout session / payment id.
 * @param {Object} kv KV namespace.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} claimId Checkout session id or payment id.
 * @returns {Promise<string|null>} License id or null.
 */
export async function getLicenseIdForClaim(kv, provider, claimId) {
  if (!claimId) {
    return null;
  }
  return (await kv.get(claimKey(provider, claimId))) || null;
}

/**
 * Resolve the license id recorded for a subscription / preapproval id.
 * @param {Object} kv KV namespace.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} subscriptionId Subscription / preapproval id.
 * @returns {Promise<string|null>} License id or null.
 */
export async function getLicenseIdForSubscription(kv, provider, subscriptionId) {
  if (!subscriptionId) {
    return null;
  }
  return (await kv.get(subscriptionKey(provider, subscriptionId))) || null;
}

/**
 * Point a claim id at a license (idempotent; never repoints an existing claim).
 * @param {Object} kv KV namespace.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} claimId Checkout session id or payment id.
 * @param {string} licenseId Opaque license id.
 * @returns {Promise<void>} Resolves when written.
 */
export async function putClaimIndex(kv, provider, claimId, licenseId) {
  if (!claimId || !licenseId) {
    return;
  }
  await kv.put(claimKey(provider, claimId), licenseId, { expirationTtl: CLAIM_TTL_SECONDS });
}

/**
 * Resolve the license id recorded for a payment id.
 * @param {Object} kv KV namespace.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} paymentId Payment intent / payment id.
 * @returns {Promise<string|null>} License id or null.
 */
export async function getLicenseIdForPayment(kv, provider, paymentId) {
  if (!paymentId) {
    return null;
  }
  return (await kv.get(paymentKey(provider, paymentId))) || null;
}

/**
 * Point a payment id at a license, so a refund or a dispute of that payment
 * can find what it paid for. Written whenever a payment is first heard of
 * alongside something that identifies the license; the money going back names
 * only the payment.
 * @param {Object} kv KV namespace.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} paymentId Payment intent / payment id.
 * @param {string} licenseId Opaque license id.
 * @returns {Promise<void>} Resolves when written.
 */
export async function putPaymentIndex(kv, provider, paymentId, licenseId) {
  if (!paymentId || !licenseId) {
    return;
  }
  await kv.put(paymentKey(provider, paymentId), licenseId, { expirationTtl: PAYMENT_TTL_SECONDS });
}

/**
 * Point a subscription id at a license.
 * @param {Object} kv KV namespace.
 * @param {string} provider "stripe" | "mercadopago".
 * @param {string} subscriptionId Subscription / preapproval id.
 * @param {string} licenseId Opaque license id.
 * @returns {Promise<void>} Resolves when written.
 */
export async function putSubscriptionIndex(kv, provider, subscriptionId, licenseId) {
  if (!subscriptionId || !licenseId) {
    return;
  }
  await kv.put(subscriptionKey(provider, subscriptionId), licenseId);
}

/**
 * Find the license an update belongs to, preferring the subscription index so
 * later subscription events keep updating the same license.
 * @param {Object} kv KV namespace.
 * @param {Object} update Entitlement update descriptor.
 * @returns {Promise<string|null>} Existing license id or null.
 */
export async function resolveExistingLicenseId(kv, update) {
  const bySubscription = await getLicenseIdForSubscription(kv, update.provider, update.subscriptionId);
  if (bySubscription) {
    return bySubscription;
  }
  const byClaim = await getLicenseIdForClaim(kv, update.provider, update.claimId);
  if (byClaim) {
    return byClaim;
  }
  // Last, because only money going back arrives with nothing else to go by.
  return getLicenseIdForPayment(kv, update.provider, update.paymentId);
}

/**
 * Apply a defined value only (never overwrite known state with undefined/null).
 * @param {Object} target Record being built.
 * @param {string} field Field name.
 * @param {unknown} value Incoming value.
 * @returns {void}
 */
function applyIfPresent(target, field, value) {
  if (value !== undefined && value !== null && value !== "") {
    target[field] = value;
  }
}

/**
 * End a record's period no later than `at`. Only ever shortens it.
 * @param {Object} record Record being built.
 * @param {unknown} at Unix seconds, or anything else to leave the period alone.
 * @returns {void}
 */
function capPeriodEnd(record, at) {
  if (!Number.isFinite(at)) {
    return;
  }
  const end = Math.floor(at);
  if (!Number.isFinite(record.periodEnd) || end < record.periodEnd) {
    record.periodEnd = end;
  }
}

/**
 * Remember a charge whose money went back (a refund, a chargeback): when the
 * money left, and when the charge had gone through. Of several, the latest
 * charge is kept, since it paid for the latest period. Applied whatever order
 * the notifications arrive in.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {number} now Unix seconds, for a reversal that does not say when.
 * @returns {void}
 */
function noteReversal(record, update, now) {
  const at = Number.isFinite(update.reversedAt) ? Math.floor(update.reversedAt) : now;
  const named = reversedChargeTime(record, update, at);
  if (named === null) {
    return;
  }
  const chargedAt = named;
  const paymentId = typeof update.paymentId === "string" && update.paymentId ? update.paymentId : null;
  if (paymentId) {
    mergeReversedPayments(record, { [paymentId]: at });
  }
  const namesPeriod = namesPeriodPayment(record, paymentId);
  if (!Number.isFinite(record.reversedChargeAt) || chargedAt > record.reversedChargeAt
    || (chargedAt === record.reversedChargeAt && at < record.reversedAt)
    || namesPeriod) {
    record.reversedChargeAt = chargedAt;
    record.reversedAt = at;
    noteChargeTimeGuessed(record, update);
    // WHICH payment went back, when the provider names one. A refunded charge
    // and a dispute both name their payment intent, and that is a far better
    // answer than any arithmetic about when the charge was taken: see
    // `endReversedPeriod`. Overwritten together with the instant above, so the
    // pair always describes the same reversal.
    if (paymentId) {
      record.reversedPaymentId = paymentId;
    } else {
      delete record.reversedPaymentId;
    }
  }
}

/**
 * Whether the charge time the record's reversal holds was a stand-in: the
 * reversal named no charge time, so the latest charge counted or its own
 * moment took its place (`reversedChargeTime`); a Stripe dispute never names
 * one, and a Creem reversal is read that way. Carried by the `reversed:` key
 * so a read of an older copy judges it the same (`reversalMarker`). Read by
 * `reversedPaymentReach`, which then counts from the payment's own fact.
 * @param {Object} record Record being built.
 * @param {Object} update The reversal that took the slot.
 * @returns {void}
 */
function noteChargeTimeGuessed(record, update) {
  if (update.reversedChargeGuessed === true || (update.reverseLatestCharge === true && !Number.isFinite(update.reversedChargeAt))) {
    record.reversedChargeGuessed = true;
  } else {
    delete record.reversedChargeGuessed;
  }
}

/**
 * Remember every payment whose money went back, by id, with the earliest time
 * it went back, keeping the latest `REVERSED_PAYMENTS_KEPT`. The slot above
 * holds one reversal, the latest charge's, so of two refunds the older
 * payment's was forgotten once the newer one was processed: a restore or a
 * later "active" processed after both gave back the month the forgotten one
 * had bought, on D1 and KV (round 7 of the VG-99 follow-up).
 * @param {Object} record Record being built or read.
 * @param {unknown} reversed `{paymentId: reversedAt}` to add.
 * @returns {void}
 */
function mergeReversedPayments(record, reversed) {
  if (!reversed || typeof reversed !== "object") {
    return;
  }
  const known = record.reversedPayments && typeof record.reversedPayments === "object" ? { ...record.reversedPayments } : {};
  for (const [paymentId, at] of Object.entries(reversed)) {
    if (paymentId && Number.isFinite(at) && !(known[paymentId] <= at)) {
      known[paymentId] = Math.floor(at);
    }
  }
  const kept = Object.entries(known).sort((a, b) => a[1] - b[1]).slice(-REVERSED_PAYMENTS_KEPT);
  if (kept.length) {
    record.reversedPayments = Object.fromEntries(kept);
  }
}

/** How many reversed payments a record remembers (`mergeReversedPayments`). */
const REVERSED_PAYMENTS_KEPT = 12;

/**
 * When the money of a payment went back, or null when it did not, as far as
 * the record knows: its list of reversed payments, or the reversal it holds.
 * @param {Object} record Record being built or read.
 * @param {string} paymentId The payment.
 * @returns {number|null} Unix seconds, or null.
 */
function paymentReversedAt(record, paymentId) {
  const at = record.reversedPayments && typeof record.reversedPayments === "object" ? record.reversedPayments[paymentId] : undefined;
  if (Number.isFinite(at)) {
    return at;
  }
  return record.reversedPaymentId === paymentId ? record.reversedAt : null;
}

/**
 * When the charge a reversal gives back was made, or null when it names none.
 *
 * A dispute names the payment it is about but not when that payment was taken,
 * so it asks for the latest charge this license counted (`reverseLatestCharge`)
 * instead of naming an instant. Failing even that — a license that heard of a
 * period but never of a charge — the reversal's own moment stands in, which
 * ends access when the money went back rather than leaving it open. That is
 * the direction a chargeback calls for.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {number} at Unix seconds the money went back.
 * @returns {number|null} Unix seconds, or null.
 */
function reversedChargeTime(record, update, at) {
  return Number.isFinite(update.reversedChargeAt)
    ? Math.floor(update.reversedChargeAt)
    : (update.reverseLatestCharge === true ? (Number.isFinite(record.chargedAt) ? record.chargedAt : at) : null);
}

/**
 * Whether a reversal names the payment that bought the period now held, not yet given back.
 *
 * A reversal that names the payment the period was bought with outranks one
 * that does not, whatever the two charge dates say.
 *
 * The dates cannot separate them where a reversal is read by the transaction
 * it names and not by when that transaction was taken, as this worker reads
 * Creem's (the payload has the time; `creem.js` `mapReversal` does not read
 * it yet, VG-137): every such reversal falls back to the record's own latest
 * charge, so they all carry the same instant and the first one seen would
 * keep the slot for ever. The refund of
 * month one, then the refund of month two, left month two running — the
 * second refund could not displace the first.
 * @param {Object} record Record being built.
 * @param {string|null} paymentId The payment the reversal names, if any.
 * @returns {boolean} Whether it outranks the reversal the record holds.
 */
function namesPeriodPayment(record, paymentId) {
  return paymentId !== null
    && typeof record.periodPaymentId === "string"
    && paymentId === record.periodPaymentId
    && record.reversedPaymentId !== record.periodPaymentId;
}

/**
 * Remember when the latest charge that went through was made, so its interval
 * can be counted again once the record learns its plan: a subscription's
 * charge does not say the plan, and is often processed before the
 * subscription's own notification. Applied whatever order the notifications
 * arrive in.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @returns {void}
 */
function noteCharge(record, update) {
  if (!Number.isFinite(update.periodEndFromCharge)) {
    return;
  }
  const chargedAt = Math.floor(update.periodEndFromCharge);
  if (!Number.isFinite(record.chargedAt) || chargedAt > record.chargedAt) {
    record.chargedAt = chargedAt;
  }
}

/**
 * Remember when the latest charge that was turned down was due. Applied
 * whatever order the notifications arrive in. It moves no period: it is what
 * lets a refusal say the card was declined (`isDeclined` in license.js).
 * Records stored before this existed have none.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @returns {void}
 */
function noteDecline(record, update) {
  if (!Number.isFinite(update.declinedAt)) {
    return;
  }
  const declinedAt = Math.floor(update.declinedAt);
  if (!Number.isFinite(record.declinedAt) || declinedAt > record.declinedAt) {
    record.declinedAt = declinedAt;
  }
}

/**
 * Hold a Mercado Pago subscription's period to what its latest approved charge
 * bought: one plan interval from it, as this store counts a charge everywhere
 * (31 days for a month, to the same date next year for a year). No longer,
 * and no shorter, whatever the subscription's own notices say.
 *
 * Not longer: the next charge date a preapproval carries is when Mercado Pago
 * will try again, and it moves with no money behind it. A subscription paused
 * and reactivated, or cancelled while its next charge date had already moved
 * on and the charge was called off, held Pro to that date on one paid month
 * (VG-84 review). Nor does a turned-down instalment have to be heard of, or
 * dated right, for Pro to stop when the money does: Mercado Pago moves a
 * declined instalment to its next retry date, and a decline lost to a
 * concurrent write on KV used to leave the next charge date standing.
 *
 * Not shorter: a preapproval notice processed after the charge used to put
 * the period back to the next charge date, so every renewal ran out at the
 * instant Mercado Pago was due to charge, before its approval could be
 * processed, and a paying subscriber was refused at every renewal. A charge's
 * interval is at least the next charge date in a 28 to 31-day month.
 *
 * A subscription with no charge known keeps what its notices say, which
 * entitles nothing (`paid: false`), and no later than a charge turned down:
 * the period it reports to the page is then not a year nobody paid for. A
 * refund of the charge still ends the period afterwards (`endReversedPeriod`).
 * Only a subscription: a one-off payment's licence already runs one interval
 * from its charge, and an end set on it (`endsAt`) must stay where it is. No
 * Mercado Pago subscription update carries an `endsAt`.
 * @param {Object} record Mercado Pago record being built, not deleted.
 * @returns {void}
 */
function holdToPaidPeriod(record) {
  if (!record.subscriptionId) {
    return;
  }
  const paidThrough = periodEndForPlan(record.plan, record.chargedAt);
  if (paidThrough !== null) {
    record.periodEnd = paidThrough;
  } else {
    capPeriodEnd(record, record.declinedAt);
  }
}

/**
 * Entitle a charge that went through for one plan interval of the plan the
 * record holds, from when it went through. Never shortens the period.
 * @param {Object} record Record being built.
 * @param {unknown} chargedAt Unix seconds the charge went through, or
 *   anything else to leave the period alone.
 * @returns {void}
 */
function extendForCharge(record, chargedAt) {
  const charged = periodEndForPlan(record.plan, chargedAt);
  if (charged !== null && (!Number.isFinite(record.periodEnd) || charged > record.periodEnd)) {
    record.periodEnd = charged;
  }
}

/**
 * True when a plan was read from something the provider said (a price or
 * plan id, metadata, the recurrence), not assumed. Assumed plans are recorded
 * as "default" or "default(...)", and records heard of only through a charge
 * have none.
 * @param {unknown} planSource How an update or a record got its plan.
 * @returns {boolean} Whether the plan is known.
 */
function isKnownPlanSource(planSource) {
  return typeof planSource === "string" && planSource !== "" && !planSource.startsWith("default");
}

/**
 * End the period when the money went back, if the reversed payment is what
 * paid for it.
 *
 * **Identity first.** When the provider named the payment that went back and
 * the record knows which payment bought the period it is in, the two ids
 * answer the question outright and nothing has to be computed. That is the
 * whole of it for a refund or a dispute on either rail that names a payment
 * intent: the same id means the money for *this* period went back, and a
 * different id means an earlier month's did and this period stands. The same
 * id ends only what that payment bought: a period that a later event carried
 * more than a week past it, with nothing owed, stands (`refundLeavesPeriod`).
 *
 * The arithmetic below is the fallback, for a reversal or a record that names
 * no payment — a Mercado Pago charge, a dispute on a license that only ever
 * heard of a period, a record written before `periodPaymentId` existed. It
 * asks whether the period runs further than one plan interval past the
 * reversed charge, plus a week, and leaves it alone if it does, on the
 * reasoning that a later charge must have paid for it.
 *
 * Three findings came out of trusting that arithmetic when an id was available
 * (QA round 5 re-attack):
 *
 *   - a dispute of the LATEST renewal's charge left access on, because
 *     `reverseLatestCharge` reads `chargedAt`, which a paid invoice does not
 *     set — so the sum was done against the first charge's interval and the
 *     renewal's period looked like somebody else's;
 *   - a yearly pass whose delayed payment settled eight days after the charge
 *     was created survived a full refund, because the period is counted from
 *     the money arriving and eight days is one day past the week of slack;
 *   - and the refund of a subscription RENEWAL was documented as not covered
 *     at all, which identity closes wherever the invoice carries a payment
 *     intent.
 *
 * None of those is a slack value that wanted tuning. They are all the same
 * mistake: inferring which payment bought the period when the provider had
 * already said.
 *
 * @param {Object} record Record being built.
 * @returns {boolean} Whether money that went back ends the period now.
 */
function endReversedPeriod(record) {
  const at = reversalEndingPeriod(record);
  if (at === null) {
    return false;
  }
  endPeriodAtReversal(record, at);
  return true;
}

/**
 * End the period whose money went back (`endReversedPeriod`) as a record is
 * built. On a subscription still open, the period a payment would give back
 * (`periodEndIfPaid`) is the one a refund cuts now, or none: kept after a
 * payment gave it back, or after the subscription moved to another period
 * (switched back to monthly), it would wait for a period nobody is buying any
 * more (402, license.js `awaitsLaterPayment`), and a later deletion would keep
 * it for a payment to restore.
 * @param {Object} record Record being built.
 * @returns {void}
 */
function reconcileReversal(record) {
  if (!endReversedPeriod(record) && !Number.isFinite(record.endedAt)) {
    delete record.periodEndIfPaid;
  }
}

/**
 * When the money that went back ends the period (`endReversedPeriod`), or
 * null when it ends nothing.
 * @param {Object} record Record being built or read.
 * @returns {number|null} Unix seconds the period ends at, or null.
 */
function reversalEndingPeriod(record) {
  if (!Number.isFinite(record.reversedChargeAt) || !Number.isFinite(record.reversedAt)) {
    return null;
  }
  const reversedId = typeof record.reversedPaymentId === "string" ? record.reversedPaymentId : "";
  const periodId = typeof record.periodPaymentId === "string" ? record.periodPaymentId : "";
  const buyerReversedAt = periodId ? paymentReversedAt(record, periodId) : null;
  if (buyerReversedAt !== null) {
    return refundLeavesPeriod(record) ? null : buyerReversedAt;
  }
  if (reversedId && periodId) {
    return null;
  }
  const paidThrough = reversedPaymentReach(record, reversedId);
  return paidThrough === null || !Number.isFinite(record.periodEnd)
    || record.periodEnd <= paidThrough + REVERSAL_SLACK_SECONDS ? record.reversedAt : null;
}

/**
 * Where the money a reversal names reached, for a period that names no
 * payment of its own: the period end the payment's own fact in the log names
 * (`firstPaidBy`), never less than a month from its charge, so a proration
 * line naming a few days is still judged by the interval and its week of
 * slack; with no fact of its own (a log trimmed past it, a provider whose
 * payments name no period), a charge on the plan held now. Round 7 and main
 * counted every such charge on the plan held now: a switch to yearly settled
 * from the credit balance in the first week of a card-paid month cleared
 * month one's claim, and month one's refund, counted as a year from its
 * charge, ended the year the credit had paid for (VG-135). The month counts
 * from the charge time the reversal names (a refund's `charge.created`), or,
 * when it names none (`reversedChargeGuessed`), from the payment's own fact:
 * a dispute names no charge time, so its own moment stood in, and a month
 * from a dispute of month one made on month two's first day reached past
 * month two, so month one's dispute took a month two given by coupon or paid
 * from credit in 5 of 6 orders, where its refund took it in none (round 8's
 * red team).
 * @param {Object} record Record being built or read.
 * @param {string} reversedId The reversed payment's id, or "" for none.
 * @returns {number|null}
 */
function reversedPaymentReach(record, reversedId) {
  const facts = Array.isArray(record.dunningFacts) ? record.dunningFacts.filter(Array.isArray) : [];
  const own = firstPaidBy(facts, reversedId);
  if (!own || !Number.isFinite(own[2])) {
    return periodEndForPlan(record.plan, record.reversedChargeAt);
  }
  const chargedAt = record.reversedChargeGuessed === true || !Number.isFinite(record.reversedChargeAt) ? own[0] : record.reversedChargeAt;
  const month = periodEndForPlan("pro_monthly", chargedAt);
  return month === null ? own[2] : Math.max(own[2], month);
}

/**
 * Whether the period held runs more than the refund's week of slack past the
 * end the named payment bought (`periodPaymentEnd`).
 * @param {Object} record Record being built or read.
 * @returns {boolean}
 */
function periodRunsPastPayment(record) {
  return Number.isFinite(record.periodPaymentEnd) && record.periodEnd > record.periodPaymentEnd + REVERSAL_SLACK_SECONDS;
}

/**
 * Whether a refund of the payment the record names for its period leaves
 * that period standing: it runs past what the payment bought
 * (`periodRunsPastPayment`), and a later payment is known for a period past
 * that (`laterPaymentKnown`), so the rest was paid for by money that is still
 * there. Anything less ends the period at the refund, and keeps what it held
 * for that later payment to give back (`endPeriodAtReversal`): round 6 left
 * the period standing whenever no debt was open at the refund, and so handed
 * out a month or a year nobody paid for when the event that carried the
 * period brought no money (a renewal in its draft hour, then cancelled; a
 * trial that moved a yearly plan's billing date), and when the switch's
 * invoice failed an hour after the refund rather than before it.
 * @param {Object} record Record being built or read.
 * @returns {boolean}
 */
function refundLeavesPeriod(record) {
  return periodRunsPastPayment(record) && laterPaymentKnown(record);
}

/**
 * Whether the log holds a later payment for a period ending more than the
 * refund's week of slack past what the named payment bought, whose own money
 * has not gone back. Later: made no earlier than the named payment's own
 * first fact (`firstPaidBy`, which the log keeps). An earlier one paid for
 * something the named payment replaced: a yearly plan switched to monthly
 * left its year's payment in the log, and that read as money for every
 * later month, so a month refunded after the switch kept Pro to its end
 * (round 7's red team). A payment of nothing (a trial's 0 USD invoice) names
 * no period in the log (`paidFactDetail`), so it is none.
 * @param {Object} record Record being built or read.
 * @returns {boolean}
 */
function laterPaymentKnown(record) {
  const facts = Array.isArray(record.dunningFacts) ? record.dunningFacts.filter(Array.isArray) : [];
  const own = firstPaidBy(facts, record.periodPaymentId);
  return facts.some((fact) => fact[1] === "paid" && isLaterPayment(record, own, fact[0], fact[2], fact[3]));
}

/**
 * Whether a payment made at `at` for a period ending at `end` is a later
 * payment for the rest of the period the record holds (`laterPaymentKnown`):
 * its period ends more than the refund's week of slack past what the named
 * payment bought, it was made no earlier than that payment's own first fact
 * (`own`), and its own money has not gone back.
 * @param {Object} record Record being built or read.
 * @param {Array|undefined} own The named payment's first fact (`firstPaidBy`).
 * @param {unknown} at Unix seconds the payment was made.
 * @param {unknown} end Period end it paid for.
 * @param {unknown} paymentId Its id, if any.
 * @returns {boolean}
 */
function isLaterPayment(record, own, at, end, paymentId) {
  return Number.isFinite(end) && end > record.periodPaymentEnd + REVERSAL_SLACK_SECONDS
    && !(own && at < own[0])
    && !(typeof paymentId === "string" && paymentReversedAt(record, paymentId) !== null);
}

/**
 * End the period when the money that bought it went back, at `at`. A period
 * that ran past what that payment bought is kept as the period a payment for
 * it gives back (`periodEndIfPaid`): on a deleted subscription a payment made
 * before the deletion restores it (`periodRestoredBy`); on one still open,
 * the refusal waits for that payment (402, license.js `isSuspended`), rather
 * than 403, on which a browser with no account forgets its licence. On a
 * deleted subscription, no payment already known may give that period back
 * again: the deletion counts as knowing every payment made so far
 * (`paidAtWhenEnded`), as a late cut does (`endPeriodAtCancellation`).
 * Without it, every read restored the refunded month from the `paid:` key
 * of an older payment that cleared the debt, once a second refund had
 * replaced the reversal the read path sees (`applyReversalKey`).
 * @param {Object} record Record being built or read.
 * @param {number} at Unix seconds the money went back.
 * @returns {void}
 */
function endPeriodAtReversal(record, at) {
  if (record.periodEnd > at && periodRunsPastPayment(record)
    && (!Number.isFinite(record.endedAt) || !(record.periodEndIfPaid >= record.periodEnd))) {
    record.periodEndIfPaid = record.periodEnd;
  }
  capPeriodEnd(record, at);
  if (Number.isFinite(record.endedAt) && Number.isFinite(record.paidAt) && !(record.paidAtWhenEnded >= record.paidAt)) {
    record.paidAtWhenEnded = record.paidAt;
  }
}

/**
 * Give back the period a refund cut, on a subscription still open, once the
 * refund would leave it (`refundLeavesPeriod`, read with the period it cut):
 * a payment processed after the refund is the evidence `laterPaymentKnown`
 * reads, and processed before it, it left the period whole. Before this, a
 * payment processed after the refund gave back only the period it named
 * itself, so with a trial's free days after a paid month two, month one
 * refunded and month two's payment processed last, the free days were lost:
 * 403 inside them in 6 of 24 orders, where round 6 kept them in all 24
 * (round 7's red team). Judged before the payment claims the period
 * (`notePeriodPayment`), against the payment whose money went back.
 * @param {Object} record Record being built.
 * @returns {boolean} Whether the period was given back.
 */
function restoreCutForLaterPayment(record) {
  if (Number.isFinite(record.endedAt) || !(record.periodEndIfPaid > record.periodEnd)) {
    return false;
  }
  const cut = record.periodEnd;
  record.periodEnd = record.periodEndIfPaid;
  if (!refundLeavesPeriod(record)) {
    record.periodEnd = cut;
    return false;
  }
  return true;
}

/**
 * Name the payment that bought the period (`notePeriodPayment`), after giving
 * back a period a refund cut (`restoreCutForLaterPayment`). A payment whose
 * processing gave the period back claims only the period it paid for, not the
 * whole period given back: it is the evidence, not the buyer of the rest.
 * Named buyer of all of it, it kept the rest from the payment that really
 * bought it (`claimsPeriod` holds a period for its first claimant), so with
 * month one refunded and month two's payment processed after the refund, the
 * refund of month three, or of the year a switch bought, ended nothing (200
 * with a token, on Stripe and on Creem), a dispute of month two ended the
 * paid year (403), and month two's own refund left nothing for the trial's
 * charge to give back (403 where 402 is right) (round 8's red team). Held to
 * its own period, the payment that bought the rest claims it by the
 * equal-end rule (`namesUnclaimedHeldPeriod`), and a refund of month two
 * leaves the rest waiting for that payment. Only after a restore: elsewhere
 * the period a payment is named for is the one it names itself (its invoice
 * line, its subscription period), so no tested history reaches the guard;
 * it keeps the rule to the case it was written for.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {number|null} before The period end before this update was applied.
 * @returns {void}
 */
function notePaymentAfterCut(record, update, before) {
  const given = restoreCutForLaterPayment(record);
  notePeriodPayment(record, update, before);
  const own = Number.isFinite(update.periodEnd) ? Math.floor(update.periodEnd) : null;
  if (given && update.paid === true && typeof update.paymentId === "string" && update.paymentId
    && record.periodPaymentId === update.paymentId && own !== null && own < record.periodEnd) {
    record.periodPaymentEnd = own;
  }
}

/**
 * Remember which payment bought the period the license is in.
 *
 * Recorded when an update both confirms money arrived and moved the period end
 * out: that is what "this payment bought the period" means, and it is the one
 * fact a refund later needs. A payment that confirms money without lengthening
 * anything (a renewal of a period already known, a retry) leaves it alone, so
 * the id always names the payment behind the period actually held.
 *
 * Two things that are not an id arriving with a longer period matter as much,
 * because the id is read as proof and a wrong one takes paid access away.
 * (A payment of nothing, a trial's 0 USD invoice, is neither: it bought no
 * period, and clearing the claim with it let a full refund of a yearly plan
 * whose billing date a trial had moved leave the whole year, on `main` too.)
 *
 *   - money that lengthens the period and names NO payment clears the id.
 *     Stripe omits the payment intent on an invoice settled from the
 *     customer's credit balance or marked paid out of band, and on an account
 *     whose API version stopped carrying the field. Keeping month one's id on
 *     a period month two bought made the refund of month one end a month two
 *     that had been paid for (QA round 7), in the one direction that costs a
 *     customer access they own. Cleared, the arithmetic below answers, and it
 *     answers that case right. Money that lengthens it by no more than the
 *     refund's week of slack paid the same period (a subscription's checkout,
 *     the first invoice's own money, counted one plan interval from when it
 *     arrived): the claim stands, with the end that payment bought. Cleared
 *     there, a refund of month one after a switch to yearly fell to the
 *     arithmetic, which counted the charge as a year and ended the year the
 *     switch's own payment bought (round 6 of the VG-99 follow-up).
 *   - a paid invoice for the very period the record ALREADY holds names that
 *     period's money even though it lengthens nothing, because a subscription
 *     event can announce the new period end before the invoice behind it
 *     arrives. Without this the id would stay on the previous month, and a
 *     refund of the previous month would end a prorated month two whose own
 *     length the arithmetic cannot guess. Only when no payment has claimed
 *     THIS period yet, which is what `periodPaymentEnd` is for: a second
 *     invoice ending with the period — a proration charged at once mid-cycle —
 *     would otherwise take the period over from the payment that bought it,
 *     and then the refund of the proration would end a month it did not buy
 *     while the refund of the real payment would leave it running (QA round 7
 *     again, falsifying the rule as first written). When two payments end the
 *     same period, the first one is the one that bought it and the later one
 *     only topped it up. A record stored before `periodPaymentEnd` existed
 *     holds an id and no end: that id is left alone, which is how this behaved
 *     before the clause was added at all.
 *
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {number|null} before The period end before this update was applied.
 * @returns {void}
 */
function notePeriodPayment(record, update, before) {
  if (update.paid !== true || update.chargedNothing === true || !Number.isFinite(record.periodEnd)) {
    return;
  }
  const paymentId = typeof update.paymentId === "string" && update.paymentId ? update.paymentId : null;
  if (Number.isFinite(before) && record.periodEnd <= before) {
    if (namesUnclaimedHeldPeriod(record, update, paymentId)) {
      record.periodPaymentId = paymentId;
      record.periodPaymentEnd = record.periodEnd;
    }
    return;
  }
  if (paymentId) {
    record.periodPaymentId = paymentId;
    record.periodPaymentEnd = record.periodEnd;
    return;
  }
  if (Number.isFinite(record.periodPaymentEnd) && !periodRunsPastPayment(record)) {
    return;
  }
  delete record.periodPaymentId;
  delete record.periodPaymentEnd;
}

/**
 * Whether a payment that did not move the period names, by its own floor, the
 * period the record already holds, and no payment has claimed that period yet.
 * @param {Object} record Record being built.
 * @param {Object} update Payment event being applied.
 * @param {string|null} paymentId The payment's id, if it has one.
 * @returns {boolean} Whether this payment takes the held period's claim.
 */
function namesUnclaimedHeldPeriod(record, update, paymentId) {
  return Boolean(paymentId) && update.periodEndIsFloor === true && Number.isFinite(update.periodEnd)
    && Math.floor(update.periodEnd) === record.periodEnd && !claimsPeriod(record);
}

/**
 * Whether the id the record holds already names the period it is in.
 *
 * An id with no period beside it is one stored before this was recorded, and
 * counts as claiming the period: leaving it is what the store did before the
 * equal-end rule existed, and overwriting it on a guess is the direction that
 * costs a customer access.
 *
 * There used to be a third rule here: a claim made from an INFERRED period
 * (a checkout bounded to one plan interval from when the money arrived) yielded
 * to a payment that named the same period. It was wrong, and it was only ever
 * needed because a test fixture gave one payment two ids. A checkout's order
 * and the first invoice of its subscription are one transaction with one id, so
 * nothing legitimate needs to transfer a claim between two payments — while a
 * mid-cycle upgrade or a proration DOES name the period the month's own payment
 * bought, and under that rule it took the claim, so refunding the real payment
 * ended nothing. First payment for a period keeps it, with no exceptions.
 * @param {Object} record Record being built.
 * @returns {boolean} Whether a payment has claimed the period now held.
 */
function claimsPeriod(record) {
  if (typeof record.periodPaymentId !== "string" || !record.periodPaymentId) {
    return false;
  }
  if (!Number.isFinite(record.periodPaymentEnd)) {
    return true;
  }
  return record.periodPaymentEnd === record.periodEnd;
}

/**
 * The period a payment restores to a Stripe subscription deleted while it was
 * not known to be paid, and the payment that bought it, or null when it
 * restores nothing. Only a payment made before the deletion restores
 * anything, and then what the deletion would have kept had it been processed
 * after the payment (`unpaidWhenCanceled`):
 *   - nothing while a debt was still open at the deletion with this payment
 *     known (`dunningWithPayment` "open"), such as a plan change's invoice
 *     failing again after an older one was paid;
 *   - the deletion's own period end (`periodEndIfPaid`) when the payment, with
 *     every other fact known, clears the debts before the deletion ("cleared"):
 *     the subscription was paid up when it was deleted. The payment that bought
 *     that period may be another one, made before it, whose own restore was
 *     refused while a later debt was open (a later renewal paid, then an older
 *     one declined and paid): it is named (`paymentNaming`), so a refund of it
 *     still ends the period (`endReversedPeriod`);
 *   - with no debt known either way (a deletion that ended a period no payment
 *     was known for), no further than the period this payment paid for
 *     (`ownPeriodRestored`).
 * @param {Object} record Deleted subscription's record.
 * @param {{occurredAt?: number, periodEnd?: number, paymentId?: string}} payment
 *   When the payment was made, the period end it names, if any, and its id.
 * @returns {{end: number, paymentId: string|null|undefined, named: boolean}|null}
 *   The restored period end and the payment that bought it (`named` when it
 *   was looked up rather than this payment), or null.
 */
function periodRestoredBy(record, payment) {
  if (!Number.isFinite(record.periodEndIfPaid) || !Number.isFinite(record.endedAt)
    || !Number.isFinite(payment.occurredAt) || payment.occurredAt > record.endedAt) {
    return null;
  }
  const dunning = dunningWithPayment(record, payment.occurredAt);
  if (dunning === "cleared") {
    return { end: record.periodEndIfPaid, paymentId: paymentNaming(record, payment, record.periodEndIfPaid), named: true };
  }
  const own = dunning === "open" ? null : ownPeriodRestored(record, payment);
  return own === null ? null : { end: own, paymentId: payment.paymentId, named: false };
}

/**
 * The period end a payment made before a deletion paid for, up to the
 * deletion's own period end, or null. A payment that names no period of its
 * own (a checkout) paid for the period it was made in, so it restores the
 * deletion's period only when one plan interval from then, with the same
 * week's slack as a refund, reaches it: a first month's checkout delivered
 * after a later month's deletion paid for the first month, not the one the
 * deletion ended.
 * @param {Object} record Deleted subscription's record.
 * @param {{occurredAt: number, periodEnd?: number}} payment The payment.
 * @returns {number|null}
 */
function ownPeriodRestored(record, payment) {
  if (Number.isFinite(payment.periodEnd)) {
    return Math.min(Math.floor(payment.periodEnd), record.periodEndIfPaid);
  }
  const paidThrough = periodEndForPlan(record.plan, payment.occurredAt);
  return paidThrough !== null && paidThrough + REVERSAL_SLACK_SECONDS >= record.periodEndIfPaid
    ? record.periodEndIfPaid
    : null;
}

/**
 * The id of the payment that bought a period ending at `end`: of this payment
 * and those in the record's log (`noteDunning`), the first that named that
 * period end, as the first payment for a period keeps it (`claimsPeriod`);
 * null when none did or it had no id. The log keeps only its latest facts,
 * but also the first payment for the period the record holds and for the
 * one a payment would give back (`keptFacts`), however many came after it.
 * @param {Object} record Record.
 * @param {{occurredAt: number, periodEnd?: number, paymentId?: string}} payment The payment being processed.
 * @param {number} end Unix seconds.
 * @returns {string|null}
 */
function paymentNaming(record, payment, end) {
  const facts = [...(Array.isArray(record.dunningFacts) ? record.dunningFacts : []), [payment.occurredAt, "paid", payment.periodEnd, payment.paymentId]];
  const first = facts.filter((fact) => Array.isArray(fact) && fact[1] === "paid" && Math.floor(fact[2]) === end)
    .sort((a, b) => a[0] - b[0])[0];
  return first && typeof first[3] === "string" && first[3] ? first[3] : null;
}

/**
 * Name the payment that bought the period a restore gave back, or none, so a
 * later refund is judged against the right payment (`endReversedPeriod`);
 * with none, the arithmetic there decides, as for any money that names none.
 * @param {Object} record Record being built.
 * @param {string|null|undefined} paymentId The payment.
 * @returns {void}
 */
function notePeriodBoughtBy(record, paymentId) {
  if (typeof paymentId === "string" && paymentId) {
    record.periodPaymentId = paymentId;
    record.periodPaymentEnd = record.periodEnd;
  } else {
    delete record.periodPaymentId;
    delete record.periodPaymentEnd;
  }
}

/**
 * What a deleted subscription's debts were when it was deleted, with a payment
 * made at `paidAt` counted (VG-100, license.js `dunningStateAt`): "open" when
 * a debt dated after that payment, such as a plan change's invoice failing
 * again while the subscription was past due, is not cleared by it; "cleared"
 * when the debts before the deletion are; null when none is known. The
 * payment is added to the facts because the record read from the `paid:` key
 * may be a copy written before its own fact was.
 * @param {Object} record Deleted subscription's record.
 * @param {number} paidAt Unix seconds.
 * @returns {"open"|"cleared"|null}
 */
function dunningWithPayment(record, paidAt) {
  const facts = Array.isArray(record.dunningFacts) ? record.dunningFacts : [];
  return dunningStateAt({ dunningFacts: [...facts, [Math.floor(paidAt), "paid"]] }, record.endedAt);
}

/**
 * True when an update describes an older world than the record already holds.
 *
 * Stripe stamps events to the second, so two events from the same second
 * cannot be ordered by time. They then resolve the same way in either order:
 *   - the one that ends access wins: Stripe sends the last failed invoice and
 *     the cancellation after it in the same second, and the invoice must not
 *     bring Pro back;
 *   - nothing goes back to "pending", where every purchase starts: a card
 *     checkout's subscription is created incomplete in the same second it is
 *     paid for, and must not leave the paid license waiting.
 * Other same-second events still apply as they arrive, since a checkout and
 * its subscription's first events often share a second.
 *
 * @param {Object} record Stored entitlement record.
 * @param {Object} update Entitlement update descriptor.
 * @returns {boolean} Whether the update must not change state.
 */
export function isStaleUpdate(record, update) {
  if (!Number.isFinite(update.occurredAt) || !Number.isFinite(record.occurredAt)) {
    return false;
  }
  if (update.occurredAt !== record.occurredAt) {
    return update.occurredAt < record.occurredAt;
  }
  if (update.status === "pending") {
    return record.status !== "pending";
  }
  return (record.status === "canceled" || record.status === "suspended")
    && (update.status === "active" || update.status === "past_due");
}

/**
 * Idempotently create or update the entitlement an update descriptor refers to.
 *
 * Reuses the license id already indexed for the subscription (or for the
 * checkout session) instead of minting a new one, so a subscription keeps one
 * stable license across its whole lifetime.
 *
 * Providers deliver out of order and retry, so an update whose `occurredAt` is
 * older than the stored one may not touch plan/status/periodEnd — otherwise a
 * late `invoice.paid` resurrects a subscription that was already deleted.
 * Identity fields, whether a payment was confirmed or failed, the interval a
 * charge that went through paid for (unless the subscription was deleted),
 * money given back, and the claim/subscription indexes are order-independent
 * and are still applied. The latest such charge is kept on the record
 * (`chargedAt`, and in `charged:` against a concurrent write) and counted
 * again on the plan an update brings, since a subscription's charge does not
 * say its plan. A Mercado Pago subscription's period is that interval and
 * nothing its own notices say (`holdToPaidPeriod`). The latest Mercado Pago
 * charge that was turned down is kept too (`declinedAt`, in the record only),
 * so a refusal can say the card was declined. A Stripe deletion that ended a period it did not know to
 * be paid keeps that period's end (`periodEndIfPaid`, also in `ended:`), and a
 * payment made before the deletion but processed after it restores it. So
 * does one processed at the same moment as the deletion: `paid:` keeps when
 * the latest payment was made (`paidAt` on the record), and the deletion when
 * the latest one it knew of was (`paidAtWhenEnded`, also in `ended:`), which
 * restores nothing.
 *
 * @param {Object} kv KV namespace.
 * @param {Object} update Descriptor: provider, plan, status, customerId,
 *   subscriptionId, periodEnd, periodEndFromCharge, endsAt, endedAt, paid,
 *   paymentFailed, reversedAt, reversedChargeAt, reverseLatestCharge,
 *   declinedAt, terminal, claimId, paymentId, requireExisting, planSource,
 *   cancelScheduled, occurredAt.
 * @param {{now?: number, generateId?: function(): string, idSecret?: string}} [options]
 *   `now` and `generateId` are injectables for tests. `idSecret` is the key
 *   license ids are derived under (see `licenseIdSecret`); without it a new
 *   license gets a random id, as it always did.
 * @returns {Promise<{record: Object, created: boolean, stale: boolean}>} Stored
 *   record, whether it was new, and whether state was refused (out of order,
 *   after a deletion, or a failed payment that nothing has paid since).
 */
export async function upsertEntitlement(kv, update, options) {
  const opts = options || {};
  const now = Number.isFinite(opts.now) ? Math.floor(opts.now) : Math.floor(Date.now() / 1000);
  const mintId = typeof opts.generateId === "function" ? opts.generateId : generateLicenseId;

  const existingId = await resolveExistingLicenseId(kv, update);
  // Money going back, and nothing else, says "only if you already know this
  // one". A refund or a dispute carries no plan, no period and no status, so a
  // license minted from one would be an empty record that entitles nothing and
  // that the real checkout, arriving afterwards, would never find. The caller
  // decides what to do about not knowing it yet: Stripe's are retried for a
  // day, as a resource Mercado Pago's API has not caught up on is.
  if (!existingId && update.requireExisting === true) {
    return { record: null, created: false, stale: true, missing: true };
  }
  // Found through an index when there is one. Otherwise derived from the thing
  // the provider will keep naming — the subscription, or the one-off payment —
  // so two webhooks for a brand-new customer that cannot see each other's
  // writes still agree on one license instead of minting two. Random only when
  // nothing can be derived: no secret, or an update that names neither.
  const derived = opts.idSecret
    ? await deriveLicenseId(opts.idSecret, update.provider, update.subscriptionId || update.claimId || "")
    : null;
  // A missing index is not proof that the license is missing: the index is
  // written after the record, and may not be visible yet. So the record kept
  // under the derived id is read too, and merged into rather than replaced by
  // a fresh one, which used to reset a yearly plan to monthly or an active
  // subscription to pending when its first events were processed together.
  const existing = await getEntitlement(kv, existingId || derived);
  const licenseId = pickLicenseId(existing, existingId, derived, mintId);

  // A license first heard of through an update that carries no status (a
  // subscription's charge that has not gone through) starts as "pending": we
  // know nothing that entitles it yet.
  const record = existing
    ? { ...existing, licenseId }
    : {
      licenseId,
      plan: "pro_monthly",
      status: "pending",
      provider: update.provider,
      customerId: null,
      subscriptionId: null,
      periodEnd: null,
      occurredAt: null,
      createdAt: now,
      updatedAt: now
    };

  const outcome = applyUpdate(record, update, existing, now);
  await putOneWayFacts(kv, licenseId, record, update, outcome);
  await putEntitlement(kv, record);
  await putClaimIndex(kv, update.provider, update.claimId, licenseId);
  await putPaymentIndex(kv, update.provider, update.paymentId, licenseId);
  await putSubscriptionIndex(kv, update.provider, record.subscriptionId, licenseId);

  return { record, created: !existing, stale: outcome.stale };
}

/**
 * The id a license is kept under: its own, else the one an index named, else a derived one, else a new one.
 * @param {Object|null} existing Record found through an index, if any.
 * @param {string|null} existingId Id an index named, if any.
 * @param {string|null} derived Id derived from the subscription or the payment, if any.
 * @param {function(): string} mintId Mints a random id, called only when nothing else gives one.
 * @returns {string} License id.
 */
function pickLicenseId(existing, existingId, derived, mintId) {
  return (existing && existing.licenseId) || existingId || derived || mintId();
}

/**
 * Apply an update to a record in memory, before anything is written.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {Object|null} existing The record as read, or null for a new license.
 * @param {number} now Unix seconds.
 * @returns {{stale: boolean, ended: boolean, restored: boolean, capped: boolean}}
 *   Whether state was refused, whether a deletion was already on record,
 *   whether a payment (or a return to paid up) made before that deletion gave
 *   its period back, and whether dunning processed after a cancellation ended
 *   its period.
 */
function applyUpdate(record, update, existing, now) {
  // What the period was before this update touched anything, so
  // `notePeriodPayment` below can tell a payment that bought the period from
  // one that merely confirmed money for a period already held.
  const periodEndBefore = Number.isFinite(record.periodEnd) ? record.periodEnd : null;

  // Identity is order-independent: a late event may still teach us which
  // customer or subscription a license belongs to.
  applyIfPresent(record, "provider", update.provider);
  applyIfPresent(record, "customerId", update.customerId);
  applyIfPresent(record, "subscriptionId", update.subscriptionId);

  // Read before the payment below clears a failed one: whether this license
  // is still waiting for its first money, so the money can settle it.
  const waiting = waitsForFirstMoney(record);
  // So is money: once a payment is confirmed it stays confirmed, whatever order
  // the events arrive in. "Not paid" only holds while no confirmation has been
  // seen. Records stored before this field existed have none.
  notePayment(record, update);
  noteReversal(record, update, now);
  noteDecline(record, update);
  noteDunning(record, update);

  const held = heldByFailedPayment(record, update);
  noteHeld(record, update, held);
  // A deleted Stripe subscription never comes back, so once its deletion is on
  // record no later event changes its state, whatever its timestamp. The
  // deletion itself applies even when it arrives after a newer event.
  const ended = Number.isFinite(record.endedAt);
  if (!ended) {
    noteCharge(record, update);
  }
  const stale = ended || (!update.terminal && (held || failureSettledByMoney(record, update) || isStaleUpdate(record, update)));
  // Whether money lifted a hold onto a later period than it paid for (a
  // renewal's state the failed payment held back): it did not buy that period.
  let liftedPastPaid = false;
  if (!stale) {
    liftedPastPaid = applyCurrentState(record, update, existing, now, waiting);
  } else if (!ended) {
    applyStaleUpdate(record, update, now);
    liftedPastPaid = liftHoldByOlderMoney(record, update, waiting);
  }
  const capped = capLateDunning(record, update);
  // A Stripe subscription deleted while no payment had been seen (or while in
  // dunning) kept none of its period. A payment confirmed afterwards but made
  // before the deletion shows it was paid up when it was cancelled, so it
  // keeps the period it paid for after all, as it would have in the order the
  // events happened: the deletion's own period when the payment clears every
  // debt before the deletion; with none known, no further than the period the
  // payment paid for (an invoice's own period; a checkout's plan interval
  // from when it was paid); nothing while a debt stays open. A payment made
  // after the deletion buys nothing.
  const restored = ended && restoreAfterDeletion(record, update, now);
  // A Mercado Pago subscription, authorized, paused or cancelled, runs to
  // what its latest approved charge bought, whichever order its notices are
  // processed in: Pro stops when that runs out, while Mercado Pago retries a
  // turned-down instalment, and comes back when a charge goes through (VG-84;
  // no grace, as the terms say).
  if (!ended && record.provider === "mercadopago") {
    holdToPaidPeriod(record);
  }
  // Which payment bought the period now held, judged against what the period
  // was before this update. Before the reversal below, which reads it. A
  // restore has already named it (`restoreDeletedPeriod`). Money that lifted
  // a hold onto a later period names no payment for it: its refund must not
  // end a renewal it did not pay for, and the renewal's own payment, when it
  // comes, claims it (`notePeriodPayment`'s equal-end rule).
  if (liftedPastPaid) {
    notePeriodBoughtBy(record, null);
  } else if (!restored) {
    notePaymentAfterCut(record, update, periodEndBefore);
  }
  // After everything else, so neither a late refund nor a later update (a
  // subscription's next charge date) leaves open a period whose money went
  // back.
  reconcileReversal(record);
  if (!Number.isFinite(record.createdAt)) {
    record.createdAt = now;
  }
  return { stale, ended, restored, capped };
}

/**
 * Record a payment confirmed or failed, in any order: a confirmation is never taken back.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @returns {void}
 */
function notePayment(record, update) {
  if (update.paid === true) {
    record.paid = true;
    // When the latest payment it heard of was made, so a deletion can say
    // which payments it knew of. One made after a known cancellation is not
    // kept: it cannot hide the payment that cleared dunning before it.
    noteLatestBefore(record, "paidAt", update.occurredAt);
  } else if (update.paid === false && record.paid !== true) {
    record.paid = false;
  }
  // A payment that failed stays failed until money arrives, so the license
  // answers 403 rather than waiting for it, whatever comes in between.
  if (record.paid === true) {
    if (record.paymentFailed) {
      record.paymentFailed = false;
    }
  } else if (update.paymentFailed === true) {
    record.paymentFailed = true;
  }
}

/** How many of the latest dated payment facts a record keeps (`dunningFacts`, `keptFacts`): about a year of a monthly plan's renewals and retries. */
const DUNNING_FACTS_KEPT = 12;

/**
 * Remember, whatever order they arrive in, when the subscription was said to
 * owe money, was paid, and was said to be active again (VG-100).
 *
 * A cancellation ends the period of a subscription that was not paid up when
 * it was cancelled. It used to learn that from the record's status just
 * before it, which is the status of whichever event was processed last: a
 * dunning event delayed, retried or racing past the cancellation left the
 * unpaid period open, up to a year on a yearly plan. The mappers now state
 * each of these as a fact with its own time: owing (`pastDueAt`: a failed
 * Stripe invoice; a subscription said past due, unpaid, paused or still
 * waiting for its first payment, on Stripe and Creem; a Creem period that
 * ended without a payment), active again (`activeAt`: a Stripe subscription
 * said active, Creem's `subscription.active`), and every payment, with the
 * period it paid for and its id.
 *
 * They are kept as a short log, not as the latest of each kind: one latest
 * time let a decline made after a cancellation, processed before it, hide
 * the failed renewal before it (VG-122), and a resume processed after the
 * cancellation it came before had nothing to clear (`dunningStateAt` reads
 * only the facts up to the time it is asked about).
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @returns {void}
 */
function noteDunning(record, update) {
  noteDunningFact(record, update.pastDueAt, "owed");
  noteDunningFact(record, update.owedIfOwingAt, "owedIfOwing");
  noteDunningFact(record, update.activeAt, "active");
  if (update.paid === true) {
    noteDunningFact(record, update.occurredAt, "paid", paidFactDetail(update));
  }
}

/**
 * What a payment's fact keeps beyond its time: the period end it names and
 * its id, so a restore can name the payment that bought the period it gives
 * back (`paymentNaming`). Nothing when it names neither. A payment of nothing
 * (`chargedNothing`, a trial's 0 USD invoice) bought no period, so it names
 * none: it still clears a debt in its second, as before.
 * @param {Object} update The paid update.
 * @returns {Array|null} `[periodEnd|null, paymentId|null]`, or null.
 */
function paidFactDetail(update) {
  const periodEnd = Number.isFinite(update.periodEnd) && update.chargedNothing !== true ? Math.floor(update.periodEnd) : null;
  const paymentId = typeof update.paymentId === "string" && update.paymentId ? update.paymentId : null;
  return periodEnd === null && paymentId === null ? null : [periodEnd, paymentId];
}

/**
 * Add one dated fact to the record's log, once, in time order, keeping the
 * latest few (`keptFacts`). Two payments in the same second are one fact,
 * the one that paid furthest.
 * @param {Object} record Record being built.
 * @param {unknown} at Unix seconds, or anything else for none.
 * @param {"owed"|"owedIfOwing"|"paid"|"active"} kind What it says.
 * @param {Array|null} [detail] A payment's period end and id (`paidFactDetail`).
 * @returns {void}
 */
function noteDunningFact(record, at, kind, detail) {
  if (!Number.isFinite(at)) {
    return;
  }
  const fact = [Math.floor(at), kind, ...(detail || [])];
  const facts = Array.isArray(record.dunningFacts) ? record.dunningFacts.filter(Array.isArray) : [];
  const same = facts.findIndex(([seen, seenKind]) => seen === fact[0] && seenKind === kind);
  if (same === -1) {
    facts.push(fact);
    facts.sort((a, b) => a[0] - b[0]);
  } else if (Number.isFinite(fact[2]) && !(facts[same][2] >= fact[2])) {
    facts[same] = fact;
  }
  record.dunningFacts = keptFacts(facts, [record.periodEnd, record.periodEndIfPaid], record.periodPaymentId);
}

/**
 * The latest `DUNNING_FACTS_KEPT` facts, and every older fact a rule reads,
 * however old:
 *   - the latest debt (`owed`) and return to active: every later failure of
 *     a plan change's invoice counts only while that debt stands with no
 *     return to active after it (license.js `owingAt`), so ten retries
 *     trimming it away gave back the unpaid period;
 *   - the payment in that debt's own second, which makes it no debt
 *     (`owingAt`): a card checkout is declined and paid at once, and with
 *     that payment trimmed, eleven silent failures of a plan change turned a
 *     paid first period into an open debt, and the cancellation took it;
 *   - the first payment for each period the record holds (`ends`: the
 *     period, and the one a payment would give back, `periodEndIfPaid`),
 *     which a restore names as that period's buyer (`paymentNaming`): a
 *     renewal's payment dated before ten routine updates was trimmed as soon
 *     as it was heard, so the restore named no one and a refund of an older
 *     month ended the renewal's paid month. Round 6 kept the first payment
 *     for the furthest period ever named instead, which is another payment
 *     once an earlier one named a further end (a yearly switch refunded and
 *     switched back);
 *   - the first fact of the payment the record names for its period
 *     (`buyerId`), which a later payment must follow to count as money for
 *     the rest of that period when the buyer's money goes back
 *     (`laterPaymentKnown`).
 * @param {Array} facts Time-ordered facts.
 * @param {Array<unknown>} ends Period ends the record holds.
 * @param {unknown} [buyerId] The payment the record names for its period.
 * @returns {Array}
 */
function keptFacts(facts, ends, buyerId) {
  const kept = facts.slice(-DUNNING_FACTS_KEPT);
  const owed = facts.filter((fact) => fact[1] === "owed").pop();
  const anchors = [
    owed,
    facts.filter((fact) => fact[1] === "active").pop(),
    owed && facts.find((fact) => fact[1] === "paid" && fact[0] === owed[0]),
    ...ends.map((end) => firstPaidNaming(facts, end)),
    firstPaidBy(facts, buyerId)
  ].filter((fact, i, all) => fact && !kept.includes(fact) && all.indexOf(fact) === i);
  return anchors.length ? [...anchors, ...kept].sort((a, b) => a[0] - b[0]) : kept;
}

/**
 * The first payment fact in time order made by `paymentId`, or undefined.
 * @param {Array} facts Time-ordered facts.
 * @param {unknown} paymentId A payment id, or anything else for none.
 * @returns {Array|undefined}
 */
function firstPaidBy(facts, paymentId) {
  return typeof paymentId === "string" && paymentId ? facts.find((fact) => fact[1] === "paid" && fact[3] === paymentId) : undefined;
}

/**
 * The first payment fact in time order that named `end` as its period end,
 * as the first payment for a period keeps it (`claimsPeriod`), or undefined.
 * @param {Array} facts Time-ordered facts.
 * @param {unknown} end Unix seconds, or anything else for none.
 * @returns {Array|undefined}
 */
function firstPaidNaming(facts, end) {
  return Number.isFinite(end) ? facts.find((fact) => fact[1] === "paid" && Number.isFinite(fact[2]) && Math.floor(fact[2]) === end) : undefined;
}

/**
 * Keep the latest of a time, up to a known cancellation. One after it is not
 * about the subscription the cancellation ended (Stripe lets an open invoice
 * be retried by hand after a deletion), and kept as the latest it would hide
 * the one before from the restore rules that read it (`paidAtWhenEnded`).
 * @param {Object} record Record being built.
 * @param {string} field The record's field.
 * @param {unknown} at Unix seconds, or anything else for none.
 * @returns {void}
 */
function noteLatestBefore(record, field, at) {
  if (!Number.isFinite(at)) {
    return;
  }
  const t = Math.floor(at);
  const cancelAt = cancellationTime(record);
  if ((cancelAt === null || t <= cancelAt) && !(record[field] >= t)) {
    record[field] = t;
  }
}

/**
 * When the subscription was cancelled: its deletion, or a cancellation it reported without one.
 * @param {Object} record Record being built.
 * @returns {number|null} Unix seconds, or null while it is not cancelled.
 */
function cancellationTime(record) {
  if (Number.isFinite(record.endedAt)) {
    return record.endedAt;
  }
  return record.status === "canceled" && Number.isFinite(record.canceledAt) ? record.canceledAt : null;
}

/** Whether the subscription was in dunning when it was cancelled at `cancelAt` (`dunningStateAt`). */
function dunningOpenAt(record, cancelAt) {
  return dunningStateAt(record, cancelAt) === "open";
}

/**
 * Dunning processed after the cancellation it came before: end the period at
 * the cancellation, as the provider's order would have (VG-100).
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @returns {boolean} Whether the period was ended.
 */
function capLateDunning(record, update) {
  return (Number.isFinite(update.pastDueAt) || Number.isFinite(update.owedIfOwingAt))
    && endOwingPeriodAtCancellation(record);
}

/**
 * End the period at the cancellation when a debt was open then and the
 * period runs past it: what a cancellation does to a subscription that was
 * not paid up, asked again once a debt it did not know of is known
 * (`capLateDunning`, and on a read `applyCancellationKeys`).
 * @param {Object} record Record being built or read.
 * @returns {boolean} Whether the period was ended.
 */
function endOwingPeriodAtCancellation(record) {
  const cancelAt = cancellationTime(record);
  if (!(record.periodEnd > cancelAt) || !dunningOpenAt(record, cancelAt)) {
    return false;
  }
  endPeriodAtCancellation(record, cancelAt, Number.isFinite(record.endedAt));
  return true;
}

/**
 * What an update processed after a deletion gives back: a payment made before
 * it, the period that payment paid for; a Stripe subscription said paid up
 * again between its dunning and the deletion, the period the deletion ended.
 * @param {Object} record Deleted subscription's record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {number} now Unix seconds.
 * @returns {boolean} Whether a period was given back.
 */
function restoreAfterDeletion(record, update, now) {
  return update.paid === true && update.chargedNothing !== true
    ? restoreDeletedPeriod(record, update, now)
    : restoreRecoveredPeriod(record, update, now);
}

/**
 * Give a deleted subscription back the period it ended for a debt, when a
 * return to active between that debt and the deletion is processed after
 * both (VG-100): a renewal retried and paid, a pause resumed, a first payment
 * that went through. Processed before the deletion it would have kept the
 * period; only the order differs. Only on a subscription money was confirmed
 * for: a status alone never restores what was not paid. (A subscription with
 * no money confirmed is ended by `record.paid === false` in any order, so no
 * test reaches that guard on its own; it says what the rule is.)
 * @param {Object} record Deleted subscription's record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {number} now Unix seconds.
 * @returns {boolean} Whether the period was given back.
 */
function restoreRecoveredPeriod(record, update, now) {
  if (!Number.isFinite(update.activeAt) || record.paid !== true
    || !(record.periodEndIfPaid > record.periodEnd) || dunningStateAt(record, record.endedAt) !== "cleared") {
    return false;
  }
  record.periodEnd = record.periodEndIfPaid;
  record.updatedAt = now;
  return true;
}

/**
 * End a cancelled subscription's period at its cancellation. A deletion keeps
 * the period it ended (`periodEndIfPaid`) and the latest payment it knew of
 * (`paidAtWhenEnded`), for a payment made before it to restore. Ending it
 * again (dunning processed after a payment gave part of it back) never
 * shortens the period kept: that is the deletion's own, and a later payment
 * may restore all of it. (Since a payment that clears every debt restores
 * the whole period, one gives back part of it only when the deletion ended
 * a subscription with no debt known, `record.paid === false`: a SEPA
 * checkout whose debit is still on its way, its first invoice paid after
 * the deletion, and a switch whose invoice failed and was then paid.)
 * @param {Object} record Record being built.
 * @param {number} cancelAt Unix seconds.
 * @param {boolean} deletion Whether the cancellation is a deletion.
 * @returns {void}
 */
function endPeriodAtCancellation(record, cancelAt, deletion) {
  if (deletion && Number.isFinite(cancelAt) && record.periodEnd > cancelAt) {
    if (!(record.periodEndIfPaid >= record.periodEnd)) {
      record.periodEndIfPaid = record.periodEnd;
    }
    if (Number.isFinite(record.paidAt)) {
      record.paidAtWhenEnded = record.paidAt;
    }
  }
  capPeriodEnd(record, cancelAt);
}

/**
 * Whether a payment that failed holds back the state this update brings.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @returns {boolean} Whether the update's state must not apply.
 */
function heldByFailedPayment(record, update) {
  // A license whose payment failed stays down until money actually arrives:
  // Stripe keeps a subscription active after its delayed payment fails, and
  // those later events must not lift it back, nor set it waiting again. Only
  // their time is kept (`noteHeld`), for the money that lifts the hold.
  return record.paymentFailed === true
    && update.status !== undefined
    && update.status !== "canceled";
}

/**
 * Apply the state of an update that is not out of date: plan, status, period, and an ending.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {Object|null} existing The record as read, or null for a new license.
 * @param {number} now Unix seconds.
 * @param {"failed"|"pending"|null} waiting Whether, and why, the license was still waiting for its first money (`waitsForFirstMoney`).
 * @returns {boolean} Whether money lifted the license onto a later period than it paid for (`applyImpliedStatus`).
 */
function applyCurrentState(record, update, existing, now, waiting) {
  const before = existing ? record.status : null;
  const planBefore = record.plan;
  applyIfPresent(record, "plan", update.plan);
  // A subscription money was confirmed for is not waiting for it: a "pending"
  // processed after its payment (an incomplete subscription's own notice, an
  // unpaid checkout) leaves the status the payment settled. Only a
  // subscription: a one-off payment's status is the license's, and its
  // "pending" after the money is a dispute (Mercado Pago's `in_mediation`),
  // which withholds Pro (VG-119).
  applyIfPresent(record, "status", update.status === "pending" && record.paid === true && record.subscriptionId ? undefined : update.status);
  const liftedPastPaid = applyImpliedStatus(record, update, waiting);
  applyIfPresent(record, "cancelScheduled", update.cancelScheduled);
  applyIfPresent(record, "planSource", update.planSource);
  applyPeriodEnd(record, update, planBefore);
  // The provider says access ended at a given time: it ended a subscription
  // because its money never came. Applied after the charge above so nothing
  // re-extends it. (Money given back is handled below, in any order.)
  capPeriodEnd(record, update.endsAt);
  endUnpaidCanceledPeriod(record, update, before);
  if (record.status === "canceled" && Number.isFinite(update.endedAt)) {
    record.canceledAt = Math.floor(update.endedAt);
  }
  if (update.terminal) {
    record.endedAt = Number.isFinite(update.endedAt)
      ? Math.floor(update.endedAt)
      : (Number.isFinite(update.occurredAt) ? Math.floor(update.occurredAt) : now);
  }
  // Money is judged by the clock but never moves it (VG-103): a charge says
  // nothing newer about the subscription's state than the subscription's own
  // last event did, and moved, it refused that state's redelivery as stale.
  // The one exception is money that settles a license waiting for its first
  // payment, up to the end of the period it paid for (`applyImpliedStatus`).
  if (Number.isFinite(update.occurredAt) && update.moneyOnly !== true) {
    record.occurredAt = Math.floor(update.occurredAt);
  }
  record.updatedAt = now;
  return liftedPastPaid;
}

/**
 * Whether a license is still waiting for its first money, and why: "failed"
 * when its first payment, made by a delayed method, failed and nothing has
 * been paid since (Stripe's `async_payment_failed`: "Email the customer and
 * request that they attempt the payment again"), whatever the subscription
 * said meanwhile (`past_due`, `unpaid`), and it is not deleted; "pending"
 * when it is simply "pending"; null when it is not waiting.
 * @param {Object} record Record being built.
 * @returns {"failed"|"pending"|null}
 */
function waitsForFirstMoney(record) {
  if (record.paymentFailed === true && record.paid !== true && !Number.isFinite(record.endedAt)) {
    return "failed";
  }
  return record.status === "pending" ? "pending" : null;
}

/**
 * Let money settle a license waiting for its first payment
 * (`waitsForFirstMoney`): whether "pending" is the store's default for a
 * charge processed before any of the subscription's own events, a status a
 * provider stated (Stripe's `incomplete`, an unpaid checkout), or a delayed
 * first payment that failed and was then paid. Stripe turns an incomplete or
 * past-due subscription active when its open invoice is paid, and one bought
 * with a delayed method can be active before that and sends nothing more
 * when the money clears ("wait for the `invoice.paid` event"). Never any
 * other status a subscription stated once money was confirmed for it: paying
 * an `unpaid` one's older invoice does not make it active (VG-103). A failed
 * first debit is lifted whatever its subscription said meanwhile about the
 * period the money paid for: its `past_due` or `unpaid` was about the very
 * invoice now paid.
 *
 * Not what it said about a later period. Stripe rolls a past-due
 * subscription's period on and keeps it past due while its most recent
 * invoice is open: a payment leaves it "`active`, if the invoice or invoices
 * governing subscription status are settled; otherwise, the existing
 * `past_due` or `unpaid` status". So money for an older invoice
 * (`paidThrough`, the period it names) neither replaces a renewal's state
 * the record already holds (`knowsLaterPeriod`) nor discards one the failed
 * payment held back (`heldStateToApply`).
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {"failed"|"pending"|null} waiting Whether, and why, the license was waiting for its first money before this update.
 * @returns {boolean} Whether the money lifted the license onto a period ending after the one it paid for.
 */
function applyImpliedStatus(record, update, waiting) {
  if (update.status !== undefined || !update.impliedStatus || update.paid !== true || !waiting) {
    return false;
  }
  const paidThrough = Number.isFinite(update.periodEnd) ? Math.floor(update.periodEnd) : null;
  const held = heldStateToApply(record, update.occurredAt, paidThrough);
  if (held) {
    // The subscription's own latest state, held back by the failed payment,
    // is what it is now: newer than this money (a renewal's `past_due`
    // processed first), or about a period after the one it paid for.
    record.status = held.status;
    if (Number.isFinite(held.periodEnd)) {
      record.periodEnd = held.periodEnd;
    }
  } else if (!knowsLaterPeriod(record, paidThrough)) {
    record.status = update.impliedStatus;
  }
  delete record.heldState;
  if (waiting === "failed" || settlesStripeSubscription(record, update)) {
    // Settled by its first money, the license is as new as that money, up
    // to the end of the period it paid for, and as every state a failed
    // payment held back (`noteHeld`): a status sent before them and
    // processed after (an `unpaid` from before the payment, a snapshot older
    // than a held renewal, the failed debit's own `past_due`) is stale, as
    // it was when the invoice said "active" and moved the clock. A state
    // from after the period the money paid for is about a later invoice, and
    // still applies.
    record.occurredAt = latestTime(record.occurredAt, earliestTime(update.occurredAt, paidThrough), record.heldAt);
  }
  return Boolean(held) && Number.isFinite(held.periodEnd) && !(held.periodEnd <= paidThrough);
}

/**
 * Whether money settling a "pending" license moves its clock: a Stripe
 * subscription's invoice does, as a failed debit's money does, so the first
 * debit's own `past_due` or failure notice, sent before the payment and
 * processed after it, does not undo it. A Stripe cancellation is a deletion,
 * which applies whatever the clock says, so none is lost by it. Not a
 * Mercado Pago charge: a cancellation there is an ordinary status, and one
 * sent before a first instalment approved after it, processed after that
 * charge, must still end the subscription (VG-103). Not a one-off payment's
 * invoice either: its checkout is its own, older state, and refused as stale
 * it would leave the license answering 403 while its money is on its way.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor (paid money).
 * @returns {boolean}
 */
function settlesStripeSubscription(record, update) {
  return record.provider === "stripe" && typeof update.subscriptionId === "string" && update.subscriptionId !== "";
}

/**
 * Whether an update is a first payment's failure dated no later than money
 * already confirmed: the money settled it, so it says nothing new. Only
 * Stripe's `checkout.session.async_payment_failed` carries `paymentFailed`.
 * A SEPA first debit that failed and was then paid by card, with that
 * notice (status "canceled") processed after the payment, would otherwise
 * cancel a paying subscriber. In the same second, money is the stronger
 * fact: an invoice once paid cannot fail again, so its failure came first.
 * `paidAt` is set by money only (`notePayment`).
 * @param {Object} record Record being built (after `notePayment`).
 * @param {Object} update Entitlement update descriptor.
 * @returns {boolean}
 */
function failureSettledByMoney(record, update) {
  return update.paymentFailed === true && Number.isFinite(update.occurredAt) && record.paidAt >= Math.floor(update.occurredAt);
}

/**
 * The state a failed payment held back that money paid at `paidAt`, for the
 * period ending `paidThrough`, does not settle, or null: the latest one held
 * (`noteHeld`), when nothing newer has been applied since, and it is either
 * newer than the money (strictly: money is the stronger fact in the same
 * second) or about a period that ends after the one the money paid for.
 * Only the subscription's own snapshots are that new: a checkout's "pending"
 * is from before any money that can settle it.
 * @param {Object} record Record being built.
 * @param {number|undefined} paidAt Unix seconds.
 * @param {number|null} paidThrough Period end the money names, if any.
 * @returns {{status: string, periodEnd: number|null}|null}
 */
function heldStateToApply(record, paidAt, paidThrough) {
  const held = record.heldState;
  if (!held || record.occurredAt > record.heldAt) {
    return null;
  }
  return record.heldAt > paidAt || (paidThrough !== null && held.periodEnd > paidThrough) ? held : null;
}

/**
 * Whether the record already holds a state about a period after the one
 * money for `paidThrough` paid for: a renewal applied before the failed
 * payment was heard of. Not "canceled" (the failed debit's own) nor
 * "pending": those are the first period's.
 * @param {Object} record Record being built.
 * @param {number|null} paidThrough Period end the money names, if any.
 * @returns {boolean}
 */
function knowsLaterPeriod(record, paidThrough) {
  return paidThrough !== null && record.periodEnd > paidThrough
    && record.status !== "canceled" && record.status !== "pending";
}

/**
 * Remember the latest state a failed payment held back
 * (`heldByFailedPayment`), and when it was true. The hold drops the state;
 * without its time, a snapshot older than it, processed after money lifts
 * the hold, would be taken for the newest (a renewal's period replaced by the
 * month before), and without the state itself the lift would say "active"
 * where the subscription had since said `past_due` on a renewed period.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {boolean} held Whether this update's state was held back.
 * @returns {void}
 */
function noteHeld(record, update, held) {
  if (held && Number.isFinite(update.occurredAt) && !(record.heldAt >= update.occurredAt)) {
    record.heldAt = Math.floor(update.occurredAt);
    record.heldState = { status: update.status, periodEnd: Number.isFinite(update.periodEnd) ? Math.floor(update.periodEnd) : null };
  }
}

/**
 * Money older than the record's state that settles a failed first debit
 * (`waitsForFirstMoney`) lifts the hold all the same: the latest state the
 * failed payment held back (`noteHeld`), when it is newer than every state
 * applied, is applied as it would have been with no hold (a renewal's
 * `past_due` processed after a newer `active`, ahead of the money that is
 * older than both). The money itself says nothing newer, so nothing else
 * changes.
 * @param {Object} record Record being built, not deleted.
 * @param {Object} update Entitlement update descriptor, refused as out of date.
 * @param {"failed"|"pending"|null} waiting Whether, and why, the license was waiting for its first money before this update.
 * @returns {boolean} Whether the held state applied is about a period ending after the one the money paid for.
 */
function liftHoldByOlderMoney(record, update, waiting) {
  if (waiting !== "failed" || update.paid !== true || !record.heldState) {
    return false;
  }
  const held = record.heldState;
  delete record.heldState;
  if (!(record.heldAt > record.occurredAt)) {
    return false;
  }
  record.status = held.status;
  if (Number.isFinite(held.periodEnd)) {
    record.periodEnd = held.periodEnd;
  }
  record.occurredAt = record.heldAt;
  return Number.isFinite(held.periodEnd) && !(Math.floor(update.periodEnd) >= held.periodEnd);
}

/** The earliest of some Unix times, whole seconds, ignoring any that is not a number; undefined when none is. */
function earliestTime(...times) {
  const known = times.filter(Number.isFinite);
  return known.length ? Math.floor(Math.min(...known)) : undefined;
}

/** The latest of some Unix times, whole seconds, ignoring any that is not a number; undefined when none is. */
function latestTime(...times) {
  const known = times.filter(Number.isFinite);
  return known.length ? Math.floor(Math.max(...known)) : undefined;
}

/**
 * Set the period end an update names, or count one plan interval from its charge.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {string} planBefore The record's plan before this update.
 * @returns {void}
 */
function applyPeriodEnd(record, update, planBefore) {
  const ownPeriodEnd = update.periodEnd !== undefined && Number.isFinite(update.periodEnd);
  // A named period only stands in for the charge when it can be the period
  // that charge bought: one that had already ended at the moment of the
  // charge cannot be. A subscription snapshot serialised before the period
  // rolled over, or an invoice line for the period that just closed, both
  // name a period that is already over, and counting an interval from the
  // charge is then the only account there is of what the money bought. A
  // period still running when it was charged (an upgrade, a proration, an
  // invoice retried after dunning) is named precisely because the charge is
  // NOT a new month.
  //
  // Both ways of getting this wrong have been live in this file, and they
  // are not equally bad. Counting an interval from every charge gave a free
  // month on every payment taken mid-cycle (CR12, fixed in ee862ce).
  // Trusting every named period took a month away from somebody who had
  // just renewed (QA round 8c, OPC2; VG-53). So the boundary goes the
  // generous way: a period ending at the very moment of the charge counts as
  // over, and may hand out a month that was already paid for, because
  // locking out a payer is the worse failure. `<` in place of `<=` there is
  // caught by OPC2.
  //
  // `Number.isFinite` on the charge time is a guard for the reader, not a
  // decision: `Math.floor(undefined)` is NaN and every comparison with NaN
  // is false, so dropping it changes no outcome and no mutant of it dies.
  // What is load-bearing is reading the period the EVENT named rather than
  // the one the record already held (OPC3 is the case that separates them: a
  // renewal collected after access had lapsed).
  const namedPeriodIsCurrent = ownPeriodEnd
    && !(Number.isFinite(update.periodEndFromCharge) && Math.floor(update.periodEnd) <= Math.floor(update.periodEndFromCharge));
  if (ownPeriodEnd) {
    const end = Math.floor(update.periodEnd);
    // `periodEndIsFloor` is set by an event that reports one billing period
    // rather than the subscription's current state: a paid invoice is
    // evidence that a period WAS paid for, so it may lengthen access and
    // must never shorten it. Everything else (a subscription event carrying
    // `current_period_end`, a preapproval's next charge date) is the
    // provider's current answer and replaces what we hold.
    if (!update.periodEndIsFloor || !Number.isFinite(record.periodEnd) || end > record.periodEnd) {
      record.periodEnd = end;
    }
  }
  // A single charge with no subscription lifecycle behind it: entitle for one
  // plan interval from the charge. Never shortens an existing period. An
  // update that changes the plan counts the latest charge again on it: a
  // charge processed before its subscription's notification was counted on
  // the default plan. Not past a period end the update sets itself (an
  // authorized subscription's next charge date).
  // ...and only when the update did NOT name one. A period the provider
  // stated is at least as good as one plan interval counted from the charge,
  // and on any payment taken mid-cycle it is far better: an upgrade, a
  // proration or a renewal retried after dunning all name the period they
  // belong to and are charged inside it, so counting an interval from the
  // charge handed out up to a whole extra month every time (QA round 8,
  // found while narrowing CR12). This is what the sentence above always
  // said and the code did not do.
  if (!namedPeriodIsCurrent) {
    const recount = record.plan !== planBefore;
    extendForCharge(record, recount ? record.chargedAt : update.periodEndFromCharge);
  }
}

/**
 * End the period of a subscription canceled while it was not paid up.
 * @param {Object} record Record being built.
 * @param {Object} update Entitlement update descriptor.
 * @param {string|null} before The record's status before this update, or null for a new license.
 * @returns {void}
 */
function endUnpaidCanceledPeriod(record, update, before) {
  // A subscription that ended while it was not paid up (in dunning, stopped
  // or paused, or never paid at all) keeps none of the period it was in:
  // access ends when it ended. A paid one cancelled early keeps the period it
  // paid for.
  //
  // A deletion is final, but what it knew of the money may not be: a
  // payment made before it can be processed after it. It keeps the period it
  // would have left a paid-up subscription, for such a payment to restore.
  //
  // Before its first deletion a record keeps a period for a payment to give
  // back only while a refund cuts it (`endPeriodAtReversal`), and that was the
  // period of the subscription's last event: the deletion's own period
  // replaces it.
  if (update.terminal === true && !Number.isFinite(record.endedAt)) {
    delete record.periodEndIfPaid;
  }
  if (record.status === "canceled" && unpaidWhenCanceled(record, before, update.endedAt)) {
    endPeriodAtCancellation(record, update.endedAt, update.terminal === true);
  }
}

/**
 * Whether a subscription was not paid up when it was cancelled at `endedAt`.
 *
 * The status just before it is only whichever event happened to be processed
 * last (VG-100), so the dated facts decide first: a debt open at that time is
 * unpaid in any order, and one a payment (or a return to active) cleared by
 * then is not, though a past_due, paused or incomplete status processed
 * after that payment, in the same second or ahead of the subscription's own
 * "active", still reads as one. The status decides what the facts do not
 * cover: a first payment that never came (`paid` false), a status no fact
 * comes with (a price this store does not sell, a Mercado Pago pause), and a
 * record kept before the facts were. One gap is left that way: such a
 * status set after an earlier debt was cleared reads as cleared.
 * @param {Object} record Record being built.
 * @param {string|null} before The record's status before this update, or null for a new license.
 * @param {number|undefined} endedAt When the cancellation took effect.
 * @returns {boolean}
 */
function unpaidWhenCanceled(record, before, endedAt) {
  const dunning = dunningStateAt(record, endedAt);
  return dunning === "open" || record.paid === false
    || (NOT_PAID_UP.includes(before) && dunning !== "cleared");
}

/** Statuses that say a subscription is not paid up: in dunning, stopped or paused, or waiting for its first payment. */
const NOT_PAID_UP = ["past_due", "suspended", "pending"];

/**
 * Apply what an update refused as out of date may still change: a plan only assumed, and periods paid for.
 * @param {Object} record Record being built, of a subscription not deleted.
 * @param {Object} update Entitlement update descriptor.
 * @param {number} now Unix seconds.
 * @returns {void}
 */
function applyStaleUpdate(record, update, now) {
  // Which plan a subscription is on does not go out of date the way its
  // state does: a subscription's charge does not say it, and is often
  // processed before the subscription's own notification, which is then
  // older than the charge. A record that holds only the default plan learns
  // it from such an update all the same, and counts its latest charge again
  // on it, or a yearly subscriber would get a month. A plan the record
  // already learned from the provider is left alone: an older update may
  // name the plan it was on before a change.
  if (update.plan && isKnownPlanSource(update.planSource) && !isKnownPlanSource(record.planSource)) {
    const planBefore = record.plan;
    record.plan = update.plan;
    record.planSource = update.planSource;
    if (record.plan !== planBefore) {
      extendForCharge(record, record.chargedAt);
    }
  }
  // Money that arrived is order-independent too: a charge still buys its
  // interval when a newer event (a pause or cancellation processed first)
  // was heard of before it. A paid subscription stopped early keeps the
  // period it paid for. Not after a deletion, which stays as it left the
  // license; a refund of the charge still ends it, below.
  extendForCharge(record, update.periodEndFromCharge);
  // And so is a paid invoice's own period. `periodEndIsFloor` means the
  // event reports a period that WAS paid for rather than the subscription's
  // current state, so it can only ever lengthen access — which is exactly
  // what makes it safe to apply out of order.
  //
  // Dropping it as stale lost a month somebody had paid for (QA round 5
  // re-attack). A refund of month one, delivered while month two's renewal
  // invoice was still in flight, ended access; the renewal that should have
  // carried it past the refund then arrived stamped a day earlier than the
  // refund, was judged an older world, and was discarded. The customer was
  // left at 403 on a month they had paid for, which is the opposite of the
  // fault the floor rule was introduced to fix.
  //
  // Never on an ended record: a deleted subscription must not be resurrected
  // by a late invoice, and the restore path below is what decides whether a
  // payment made before a deletion gives its period back.
  if (update.periodEndIsFloor === true && update.paid === true && Number.isFinite(update.periodEnd)) {
    const end = Math.floor(update.periodEnd);
    if (!Number.isFinite(record.periodEnd) || end > record.periodEnd) {
      record.periodEnd = end;
      record.updatedAt = now;
    }
  }
}

/**
 * Give a deleted subscription back the period a payment made before the deletion paid for.
 * @param {Object} record Deleted subscription's record being built.
 * @param {Object} update The paid update.
 * @param {number} now Unix seconds.
 * @returns {boolean} Whether the period was given back.
 */
function restoreDeletedPeriod(record, update, now) {
  const restored = periodRestoredBy(record, update);
  if (restored !== null && (!Number.isFinite(record.periodEnd) || restored.end > record.periodEnd)) {
    record.periodEnd = restored.end;
    notePeriodBoughtBy(record, restored.paymentId);
    record.updatedAt = now;
    return true;
  }
  return false;
}

/**
 * Write the one-way facts an update established to their own keys, ahead of the record.
 * @param {Object} kv KV namespace.
 * @param {string} licenseId Opaque license id.
 * @param {Object} record Record being written.
 * @param {Object} update Entitlement update descriptor.
 * @param {{stale: boolean, ended: boolean, restored: boolean, capped: boolean}} outcome What `applyUpdate` said.
 * @returns {Promise<void>} Resolves when written.
 */
async function putOneWayFacts(kv, licenseId, record, update, { stale, ended, restored, capped }) {
  // A 0 USD invoice is no money (`chargedNothing`): the key is what a later
  // read restores a deleted period from, and the latest payment it holds.
  if (update.paid === true && update.chargedNothing !== true) {
    await putPaid(kv, licenseId, record, update);
  }
  await putOwed(kv, licenseId, update);
  if (!ended && Number.isFinite(update.periodEndFromCharge)) {
    // Read again first: a later charge processed alongside this one may have
    // written its own since this record was read, and the key only moves on.
    const storedChargedAt = await readCharged(kv, licenseId);
    if (storedChargedAt === null || record.chargedAt > storedChargedAt) {
      await kv.put(chargedKey(licenseId), String(record.chargedAt));
    }
  }
  if (isReversal(update)) {
    // Read again first, as for `charged:`: a refund of another payment
    // processed alongside this one may have written its own since this
    // record was read, and every payment whose money went back is kept.
    const stored = await readReversal(kv, licenseId);
    await kv.put(reversedKey(licenseId), JSON.stringify(reversalMarker(record, stored)));
  }
  // Every change to a deletion's period: the deletion itself, a period given
  // back, dunning that ended it late (VG-100), and money going back, which
  // may end a period a payment gave back (`endPeriodAtReversal`).
  if ((update.terminal && !stale) || restored || capped || (ended && isReversal(update))) {
    await kv.put(endedKey(licenseId), JSON.stringify(endedMarker(record)));
  }
}

/** Whether an update gives money back: a refund or dispute naming its charge, or one of the latest charge. */
function isReversal(update) {
  return Number.isFinite(update.reversedChargeAt) || update.reverseLatestCharge === true;
}

/**
 * The `reversed:` key's value for a record: the reversal it holds, the
 * payment, when named, and every payment whose money went back, with those
 * the key already held (`mergeReversedPayments`).
 * @param {Object} record Record being written.
 * @param {Object|null} stored The key as read just before, from `readReversal`.
 * @returns {{reversedChargeAt: number, reversedAt: number, reversedPaymentId?: string, reversedPayments?: Object}} Marker.
 */
function reversalMarker(record, stored) {
  const merged = { reversedPayments: record.reversedPayments };
  mergeReversedPayments(merged, stored && stored.reversedPayments);
  return {
    reversedChargeAt: record.reversedChargeAt,
    reversedAt: record.reversedAt,
    ...(record.reversedChargeGuessed === true ? { reversedChargeGuessed: true } : {}),
    ...(typeof record.reversedPaymentId === "string" && record.reversedPaymentId
      ? { reversedPaymentId: record.reversedPaymentId }
      : {}),
    ...(merged.reversedPayments ? { reversedPayments: merged.reversedPayments } : {})
  };
}

/**
 * The `ended:` key's value for a record: its deletion, and what a payment made before it restores.
 * @param {Object} record Record being written.
 * @returns {{endedAt: number, periodEnd: number, periodEndIfPaid?: number, paidAtWhenEnded?: number}} Marker.
 */
function endedMarker(record) {
  return {
    endedAt: record.endedAt,
    periodEnd: Number.isFinite(record.periodEnd) ? record.periodEnd : record.endedAt,
    ...(Number.isFinite(record.periodEndIfPaid) ? { periodEndIfPaid: record.periodEndIfPaid } : {}),
    ...(Number.isFinite(record.paidAtWhenEnded) ? { paidAtWhenEnded: record.paidAtWhenEnded } : {})
  };
}

/**
 * Strip provider-internal ids before handing an entitlement to the browser.
 * @param {Object} record Stored entitlement record.
 * @returns {Object} Client-safe view.
 */
export function toPublicEntitlement(record) {
  return {
    licenseId: record.licenseId,
    plan: record.plan,
    status: record.status,
    provider: record.provider,
    periodEnd: Number.isFinite(record.periodEnd) ? record.periodEnd : null,
    updatedAt: record.updatedAt
  };
}
