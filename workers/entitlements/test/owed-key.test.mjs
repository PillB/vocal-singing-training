/**
 * The `owed:` key (VG-121): a subscription's debts kept beside its record, so
 * a race on KV alone cannot lose the debt a cancellation must be judged by.
 * The race itself, through the real router on every arm, is in
 * test/webhook-order.test.mjs; these are the key's own rules, at the store:
 *
 *   - only an update that states a debt writes it, and only a debt it does
 *     not hold yet. A payment or a return to active that rewrote it from what
 *     it read before a debt processed at the same moment was written would
 *     erase that debt; and every write counts against KV's free ceiling of
 *     1,000 a day (cost.test.mjs), and its limit of one write a second to a key;
 *   - it keeps the latest twelve debts, as the record's log keeps its latest
 *     facts, so a subscription that fails every month does not grow it for ever;
 *   - a read takes from it only dated debts, so what a later writer persists
 *     from the read is a log the rules can read.
 *
 * And a debt processed after its cancellation cuts the stored copy, not only
 * the answer a read gives; a cancellation is judged again on a read only when
 * the key tells it of a debt its log would still hold, not one the log trimmed
 * with the payment that cleared it, and dated no later than the cancellation;
 * and the deletion's `ended:` key, news by itself, counts the record's own
 * debts by the same rule.
 *
 * Each test states the wrong behaviour it catches. Mutants WO40, WO65, WO159,
 * WO161 to WO163, WO166 to WO168 and WO171 to WO173 in qa/mutate.mjs are
 * judged by this file; WO156 to WO158, WO160, WO164 to WO165 and WO169 to
 * WO170 by the race in webhook-order.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { getEntitlement, owedKey, upsertEntitlement } from "../src/store.js";
import { isTokenIssuable } from "../src/license.js";
import { createFakeKv } from "./fixtures.mjs";

const NOW = 1770000000;
const DAY = 86400;
const BASE = { provider: "stripe", subscriptionId: "sub_owed", customerId: "cus_owed" };

function idSequence(prefix) {
  let n = 0;
  return () => `${prefix}${++n}`;
}

/** A fake KV that counts the writes of `owed:`. */
function countingKv() {
  const kv = createFakeKv();
  const writes = { owed: 0 };
  const put = kv.put.bind(kv);
  kv.put = async (key, value, options) => {
    if (String(key).startsWith("owed:")) {
      writes.owed += 1;
    }
    return put(key, value, options);
  };
  return { kv, writes };
}

/** A paid monthly subscription (period to NOW + 30 days), and the function that applies the next update to it. */
async function paidSubscription(kv) {
  const generateId = idSequence("lic_");
  const opened = await upsertEntitlement(kv, { ...BASE, claimId: "cs_owed", status: "active", plan: "pro_monthly", planSource: "price_id", paid: true, paymentId: "pi_1", periodEnd: NOW + 30 * DAY, periodEndIsFloor: true, occurredAt: NOW }, { now: NOW, generateId });
  const apply = (update) => upsertEntitlement(kv, { ...BASE, ...update }, { now: update.occurredAt, generateId });
  return { id: opened.record.licenseId, apply };
}

const pastDue = (at) => ({ status: "past_due", pastDueAt: at, occurredAt: at });

test("only an update that states a debt writes owed:, and only a debt it does not hold yet", async () => {
  const { kv, writes } = countingKv();
  const { id, apply } = await paidSubscription(kv);
  assert.equal(writes.owed, 0, "control: a payment writes no debt");
  await apply(pastDue(NOW + DAY));
  assert.equal(writes.owed, 1, "a debt is written");
  // Wrong: the same debt delivered again (a resend carries a new event id)
  // spends another write.
  await apply(pastDue(NOW + DAY));
  assert.equal(writes.owed, 1, "the same debt again is not written again");
  // Wrong: a payment or a return to active rewrites the key, from a read that
  // a debt processed at the same moment can have overtaken (webhook-order's
  // "payment made before the debt" race shows the debt erased).
  await apply({ status: "active", paid: true, paymentId: "pi_2", periodEnd: NOW + 30 * DAY, periodEndIsFloor: true, occurredAt: NOW + 2 * DAY });
  await apply({ status: "active", activeAt: NOW + 3 * DAY, occurredAt: NOW + 3 * DAY });
  assert.equal(writes.owed, 1, "a payment and a return to active write no debt");
  await apply({ paymentFailed: true, owedIfOwingAt: NOW + 4 * DAY, occurredAt: NOW + 4 * DAY });
  assert.equal(writes.owed, 2, "a failure that owes only if owing is a debt the key keeps");
  assert.deepEqual(JSON.parse(await kv.get(owedKey(id))), [[NOW + DAY, "owed"], [NOW + 4 * DAY, "owedIfOwing"]],
    "the key holds the two debts, oldest first, and nothing else");
});

test("owed: keeps the latest twelve debts", async () => {
  const kv = createFakeKv();
  const { id, apply } = await paidSubscription(kv);
  for (let month = 1; month <= 13; month += 1) {
    await apply(pastDue(NOW + month * DAY));
  }
  const kept = JSON.parse(await kv.get(owedKey(id)));
  // Wrong: the key grows by one entry for every failed attempt, for as long
  // as the subscription lives.
  assert.equal(kept.length, 12, "twelve debts kept");
  assert.deepEqual(kept[0], [NOW + 2 * DAY, "owed"], "the oldest of thirteen is the one dropped");
  assert.deepEqual(kept[11], [NOW + 13 * DAY, "owed"], "the latest is kept");
});

test("a cancelled record's read takes from owed: only dated debts, and ends the period at the cancellation with them", async () => {
  // The record of a subscription cancelled while paid up, as the cancellation
  // wrote it, and an `owed:` key beside it written by a past due the
  // cancellation never saw (the race), plus entries no writer of this code
  // writes: a payment, an unknown kind, an undated debt, a bare number.
  const kv = createFakeKv();
  const { id, apply } = await paidSubscription(kv);
  const endedAt = NOW + 5 * DAY;
  await apply({ status: "canceled", terminal: true, endedAt, periodEnd: NOW + 30 * DAY, occurredAt: endedAt });
  const before = await getEntitlement(kv, id);
  assert.equal(before.periodEnd, NOW + 30 * DAY, "control: with no debt the cancellation keeps the paid period");
  assert.equal(isTokenIssuable(before, NOW + 6 * DAY), true);

  // A key holding nothing that is a dated debt changes nothing.
  await kv.put(owedKey(id), JSON.stringify([[NOW + 4 * DAY, "paid"], [NOW + 4 * DAY, "unknown"], ["soon", "owed"], 7]));
  const junk = await getEntitlement(kv, id);
  assert.equal(junk.periodEnd, NOW + 30 * DAY, "no debt read from the key, so the paid period stays");
  // Wrong: the read takes those entries into the record's log, which the next
  // writer persists, so the log holds facts no rule wrote.
  assert.ok(!junk.dunningFacts.some((fact) => !Array.isArray(fact) || !Number.isFinite(fact[0]) || fact[1] === "unknown"),
    `the log takes nothing undated or of an unknown kind (${JSON.stringify(junk.dunningFacts)})`);

  // Unreadable: changes nothing either.
  await kv.put(owedKey(id), "not json");
  assert.equal((await getEntitlement(kv, id)).periodEnd, NOW + 30 * DAY, "an unreadable key is no debt");

  // A debt before the cancellation, beside the same entries: the period ends there.
  await kv.put(owedKey(id), JSON.stringify([[NOW + 4 * DAY, "paid"], [NOW + 4 * DAY + 0.5, "owed"], ["soon", "owed"]]));
  const owed = await getEntitlement(kv, id);
  assert.equal(owed.periodEnd, endedAt, "the debt read from the key ends the period at the cancellation");
  assert.equal(isTokenIssuable(owed, NOW + 6 * DAY), false);
  assert.deepEqual(owed.dunningFacts.filter((fact) => fact[1] === "owed"), [[NOW + 4 * DAY, "owed"]], "the debt joins the log, in whole seconds");
});

// The read judges a cancelled record again when `owed:` holds a debt its log
// lacks (VG-121), so a debt processed after its cancellation whose own write
// left the stored record uncut could still read as ending the period. The write must still cut it: the stored
// record and the deletion's `ended:` key are what a worker rolled back to
// code before that read serves, and what an operator reads in KV or D1.
// Wrong: the late debt's cut (`capLateDunning`) is left to the read, so the
// stored copy keeps the unpaid period. Both kinds of debt: a past due, and a
// failure that owes only while the subscription already owes (a plan
// change's retry failing after an older invoice was paid while past due).
for (const [kind, late, before] of [
  ["a past due", pastDue(NOW + 3 * DAY), []],
  ["a failure that owes while owing", { paymentFailed: true, owedIfOwingAt: NOW + 3 * DAY, occurredAt: NOW + 3 * DAY }, [
    pastDue(NOW + DAY),
    { paid: true, paymentId: "pi_older", occurredAt: NOW + DAY + 5 }
  ]]
]) {
  test(`${kind} processed after its cancellation cuts the period in the stored record and the ended: key, not only on a read`, async () => {
    const kv = createFakeKv();
    const { id, apply } = await paidSubscription(kv);
    for (const update of before) {
      await apply(update);
    }
    const endedAt = NOW + 5 * DAY;
    await apply({ status: "canceled", terminal: true, endedAt, periodEnd: NOW + 30 * DAY, occurredAt: endedAt });
    const kept = JSON.parse(await kv.get(`lic:${id}`));
    assert.equal(kept.periodEnd, NOW + 30 * DAY, "control: paid up when cancelled, as far as the cancellation knew, so the period was kept");
    await apply(late);
    assert.equal((await getEntitlement(kv, id)).periodEnd, endedAt, "the answer: the period ends at the cancellation");
    assert.equal(JSON.parse(await kv.get(`lic:${id}`)).periodEnd, endedAt, "the stored record is cut too");
    assert.equal(JSON.parse(await kv.get(`ended:${id}`)).periodEnd, endedAt, "and so is the deletion's key");
  });
}

// Codex's review of #134: the read added back from `owed:` a debt that the
// record's log had trimmed together with the payment that cleared it, and
// judged every cancelled record again on every read. The log keeps its latest
// twelve facts and, of the older ones, the latest debt but not the payment
// after it (store.js `keptFacts`), so once later facts trim that payment the
// log alone reads as owing when it was cancelled. Written once, a cancellation
// is judged by the log as it then was; judged again later, by a log that has
// forgotten what cleared the debt, its paid period was cut. Wrong: both
// sequences below cut the paid period to the cancellation, in the answer and
// in the stored copy every later writer persists from that answer.
//   - with no debt after the cancellation, the latest debt is the old one, kept
//     in the log without its payment, and only judging again cuts the period;
//   - with a debt dated after the cancellation, the log keeps that one and
//     drops the old debt, which the key alone still holds and brings back.
for (const [label, afterCancel] of [
  ["", []],
  [", with a debt dated after the cancellation", [{ paymentFailed: true, pastDueAt: NOW + 4 * DAY, occurredAt: NOW + 4 * DAY }]]
]) {
  test(`a cancellation that kept a paid period keeps it once later facts trim the payment that cleared an older debt${label}`, async () => {
    const kv = createFakeKv();
    const { id, apply } = await paidSubscription(kv);
    await apply(pastDue(NOW + DAY));
    await apply({ status: "active", paid: true, paymentId: "pi_2", periodEnd: NOW + 30 * DAY, periodEndIsFloor: true, occurredAt: NOW + 2 * DAY });
    const endedAt = NOW + 3 * DAY;
    await apply({ status: "canceled", terminal: true, endedAt, periodEnd: NOW + 30 * DAY, occurredAt: endedAt });
    for (const update of afterCancel) {
      await apply(update);
    }
    assert.equal(JSON.parse(await kv.get(`lic:${id}`)).periodEnd, NOW + 30 * DAY, "control: the debt was paid before the cancellation, so the period was kept");
    for (let i = 0; i < 13; i += 1) {
      await apply({ paid: true, paymentId: `pi_late${i}`, occurredAt: NOW + 5 * DAY + i * 3600 });
    }
    const stored = JSON.parse(await kv.get(`lic:${id}`));
    // Controls: the case is the one that exposed the defect. The payment that
    // cleared the debt is trimmed from the log, and the key still holds that debt.
    assert.ok(!stored.dunningFacts.some((fact) => fact[1] === "paid" && fact[0] === NOW + 2 * DAY),
      `the clearing payment is trimmed from the log (${JSON.stringify(stored.dunningFacts)})`);
    assert.deepEqual(JSON.parse(await kv.get(owedKey(id)))[0], [NOW + DAY, "owed"], "owed: still holds the old debt");
    const read = await getEntitlement(kv, id);
    assert.equal(read.periodEnd, NOW + 30 * DAY, "the answer keeps the paid period");
    assert.equal(isTokenIssuable(read, NOW + 6 * DAY), true);
    assert.equal(JSON.parse(await kv.get(`lic:${id}`)).periodEnd, NOW + 30 * DAY, "and so does the stored record");
  });
}

// VG-163, found by the red team of the fix above, and on `main` alike: the
// log's own trim. With the clearing payment trimmed and the old debt kept as
// the latest, a failure that owes only while owing (a plan change's retry),
// dated after the cancellation and processed after those later facts, judges
// the cancellation by that log (`capLateDunning`) and cuts the paid period.
// A past due in its place does not: it becomes the latest debt, and the old
// one is trimmed before the judgement.
test("VG-163: a failure that owes while owing, dated after the cancellation, keeps a period the log trimmed the clearing payment of", { todo: "VG-163 the log keeps the latest debt but not the payment that cleared it" }, async () => {
  const kv = createFakeKv();
  const { id, apply } = await paidSubscription(kv);
  await apply(pastDue(NOW + DAY));
  await apply({ status: "active", paid: true, paymentId: "pi_2", periodEnd: NOW + 30 * DAY, periodEndIsFloor: true, occurredAt: NOW + 2 * DAY });
  const endedAt = NOW + 3 * DAY;
  await apply({ status: "canceled", terminal: true, endedAt, periodEnd: NOW + 30 * DAY, occurredAt: endedAt });
  for (let i = 0; i < 13; i += 1) {
    await apply({ paid: true, paymentId: `pi_late${i}`, occurredAt: NOW + 5 * DAY + i * 3600 });
  }
  await apply({ paymentFailed: true, owedIfOwingAt: NOW + 4 * DAY, occurredAt: NOW + 4 * DAY });
  assert.equal(JSON.parse(await kv.get(`lic:${id}`)).periodEnd, NOW + 30 * DAY, "the debt was paid before the cancellation, so the period stays");
});

// Codex's second review of #134: a debt dated after the cancellation is no
// news to whether the subscription owed when it was cancelled (the rules read
// only the facts up to then), but the read counted it as news. A failed
// invoice after a paid-up cancellation, processed at the same moment as a
// payment whose record is written last, left the debt in `owed:` alone; the
// read added it, judged the cancellation again by the payment's log, which
// keeps the older debt but has trimmed the payment that cleared it, and cut
// the paid period. Delivered one after the other, the period stays. Wrong:
// the raced read answers with the period cut to the cancellation.
test("a debt dated after a paid-up cancellation, raced with a payment written last, does not judge it again", async () => {
  const kv = createFakeKv();
  const { id, apply } = await paidSubscription(kv);
  await apply(pastDue(NOW + DAY));
  await apply({ status: "active", paid: true, paymentId: "pi_2", periodEnd: NOW + 30 * DAY, periodEndIsFloor: true, occurredAt: NOW + 2 * DAY });
  const endedAt = NOW + 3 * DAY;
  await apply({ status: "canceled", terminal: true, endedAt, periodEnd: NOW + 30 * DAY, occurredAt: endedAt });
  for (let i = 0; i < 13; i += 1) {
    await apply({ paid: true, paymentId: `pi_late${i}`, occurredAt: NOW + 5 * DAY + i * 3600 });
  }
  // The race: the payment reads the record and `owed:` before the failed
  // invoice writes anything, and writes its record after it. A payment never
  // writes `owed:`, so the debt's write of that key stands.
  const readByPayment = { lic: await kv.get(`lic:${id}`), owed: await kv.get(owedKey(id)) };
  const failedAt = NOW + 7 * DAY;
  await apply({ paymentFailed: true, pastDueAt: failedAt, occurredAt: failedAt });
  assert.equal((await getEntitlement(kv, id)).periodEnd, NOW + 30 * DAY, "control: delivered after the payments, the failed invoice keeps the paid period");
  const owedByDebt = await kv.get(owedKey(id));
  await kv.put(`lic:${id}`, readByPayment.lic);
  await kv.put(owedKey(id), readByPayment.owed);
  await apply({ paid: true, paymentId: "pi_race", occurredAt: failedAt + 60 });
  await kv.put(owedKey(id), owedByDebt);
  const stored = JSON.parse(await kv.get(`lic:${id}`));
  // Controls: the race is the one that exposed the defect. The payment's
  // record lacks the debt, which only the key holds, and its log keeps the
  // older debt without the payment that cleared it.
  assert.ok(!stored.dunningFacts.some((fact) => fact[0] === failedAt), "the payment's record, written last, lacks the debt");
  assert.ok(JSON.parse(owedByDebt).some(([at]) => at === failedAt), "owed: holds it");
  assert.ok(stored.dunningFacts.some((fact) => fact[1] === "owed" && fact[0] === NOW + DAY)
    && !stored.dunningFacts.some((fact) => fact[1] === "paid" && fact[0] === NOW + 2 * DAY),
    `the log keeps the older debt and not its clearing payment (${JSON.stringify(stored.dunningFacts)})`);
  const read = await getEntitlement(kv, id);
  assert.equal(read.periodEnd, NOW + 30 * DAY, "the answer keeps the paid period");
  assert.equal(isTokenIssuable(read, NOW + 8 * DAY), true);
  assert.ok(read.dunningFacts.some((fact) => fact[0] === failedAt), "the debt still joins the log, for the next writer to keep");
});

// Codex's review of group 11 (#136): the deletion's `ended:` key, applied to
// a record that never saw the deletion, judged the cancellation again by
// whatever debt that record held. A Stripe deletion delivered late, after
// eleven payments dated after it, raced with a twelfth: the payment read the
// record before the deletion wrote and wrote its own last. Adding its fact
// trimmed the payment that cleared an older debt and kept that debt, so
// judged again the record read as owing, though the deletion, which saw the
// clearing payment, had kept the paid period. Wrong: the raced read cuts the
// period the deletion's own `ended:` key keeps.
test("a deletion raced with a payment written last keeps the period it kept, when that payment's log trims the one that cleared an older debt", async () => {
  const kv = createFakeKv();
  const { id, apply } = await paidSubscription(kv);
  await apply(pastDue(NOW + DAY));
  await apply({ status: "active", paid: true, paymentId: "pi_2", periodEnd: NOW + 30 * DAY, periodEndIsFloor: true, occurredAt: NOW + 2 * DAY });
  const endedAt = NOW + 3 * DAY;
  const latePayment = (i) => ({ paid: true, paymentId: `pi_late${i}`, occurredAt: NOW + 5 * DAY + i * 3600 });
  for (let i = 0; i < 11; i += 1) {
    await apply(latePayment(i));
  }
  // The race: the twelfth payment reads before the deletion writes anything,
  // and writes its record after it.
  const readByPayment = await kv.get(`lic:${id}`);
  await apply({ status: "canceled", terminal: true, endedAt, periodEnd: NOW + 30 * DAY, occurredAt: endedAt });
  assert.equal((await getEntitlement(kv, id)).periodEnd, NOW + 30 * DAY, "control: the deletion alone keeps the paid period");
  const ended = await kv.get(`ended:${id}`);
  await kv.put(`lic:${id}`, readByPayment);
  await kv.delete(`ended:${id}`);
  await apply(latePayment(11));
  await kv.put(`ended:${id}`, ended);
  const stored = JSON.parse(await kv.get(`lic:${id}`));
  // Controls: the race is the one that exposed the defect.
  assert.ok(!Number.isFinite(stored.endedAt), "the payment's record, written last, lacks the deletion");
  assert.equal(JSON.parse(ended).periodEnd, NOW + 30 * DAY, "the deletion's key keeps the paid period");
  assert.ok(stored.dunningFacts.some((fact) => fact[1] === "owed" && fact[0] === NOW + DAY)
    && !stored.dunningFacts.some((fact) => fact[1] === "paid" && fact[0] === NOW + 2 * DAY),
    `the log keeps the older debt and not its clearing payment (${JSON.stringify(stored.dunningFacts)})`);
  const read = await getEntitlement(kv, id);
  assert.equal(read.endedAt, endedAt, "the read applies the deletion");
  assert.equal(read.periodEnd, NOW + 30 * DAY, "and keeps the paid period it kept");
  assert.equal(isTokenIssuable(read, NOW + 6 * DAY), true);
});

test("a deletion raced with a debt dated after it keeps the period, when the debt before it was paid before it", async () => {
  // The judgement the deletion's key brings back reads only the facts up to
  // the cancellation. A Stripe invoice can be retried by hand after the
  // deletion (VG-122): here the retry's failure, dated after the deletion,
  // reads before it and is written last, holding the older debt and the
  // payment that cleared it. Under the deletion's key that older debt is
  // inside the span the log keeps whole, so the cancellation is judged again.
  // Wrong: judged by every debt the log holds, whenever made, the retry's
  // failure ends the paid period at the cancellation.
  const kv = createFakeKv();
  const { id, apply } = await paidSubscription(kv);
  await apply(pastDue(NOW + DAY));
  await apply({ status: "active", paid: true, paymentId: "pi_2", periodEnd: NOW + 30 * DAY, periodEndIsFloor: true, occurredAt: NOW + 2 * DAY });
  const readByRetry = await kv.get(`lic:${id}`);
  const endedAt = NOW + 3 * DAY;
  await apply({ status: "canceled", terminal: true, endedAt, periodEnd: NOW + 30 * DAY, occurredAt: endedAt });
  const ended = await kv.get(`ended:${id}`);
  assert.equal(JSON.parse(ended).periodEnd, NOW + 30 * DAY, "control: the deletion kept the paid period");
  await kv.put(`lic:${id}`, readByRetry);
  await kv.delete(`ended:${id}`);
  await apply({ paymentFailed: true, pastDueAt: NOW + 4 * DAY, occurredAt: NOW + 4 * DAY });
  await kv.put(`ended:${id}`, ended);
  const stored = JSON.parse(await kv.get(`lic:${id}`));
  assert.ok(!Number.isFinite(stored.endedAt) && stored.dunningFacts.some((fact) => fact[0] === NOW + 4 * DAY),
    "control: the retry's record, written last, lacks the deletion and holds its own debt");
  const read = await getEntitlement(kv, id);
  assert.equal(read.endedAt, endedAt, "the read applies the deletion");
  assert.equal(read.periodEnd, NOW + 30 * DAY, "and keeps the period: paid up when it was cancelled");
});

test("the deletion's key over a full log still ends the period for a debt the deletion never saw", async () => {
  // The other side of the test above: a full log is no reason to ignore a
  // debt dated inside the span it keeps whole. The VG-121 race with twelve
  // facts before the debt: the deletion reads before the past due writes,
  // and the past due's record is written last. Wrong: the read keeps the
  // unpaid period because the log is full.
  const kv = createFakeKv();
  const { id, apply } = await paidSubscription(kv);
  for (let i = 1; i <= 12; i += 1) {
    await apply({ paid: true, paymentId: `pi_seat${i}`, occurredAt: NOW + i * 3600 });
  }
  const before = { lic: await kv.get(`lic:${id}`), owed: await kv.get(owedKey(id)) };
  await apply(pastDue(NOW + 4 * DAY));
  const byDebt = { lic: await kv.get(`lic:${id}`), owed: await kv.get(owedKey(id)) };
  await kv.put(`lic:${id}`, before.lic);
  await kv.delete(owedKey(id));
  const endedAt = NOW + 5 * DAY;
  await apply({ status: "canceled", terminal: true, endedAt, periodEnd: NOW + 30 * DAY, occurredAt: endedAt });
  assert.equal(JSON.parse(await kv.get(`ended:${id}`)).periodEnd, NOW + 30 * DAY, "control: the deletion, blind to the debt, kept the period");
  await kv.put(`lic:${id}`, byDebt.lic);
  await kv.put(owedKey(id), byDebt.owed);
  const stored = JSON.parse(await kv.get(`lic:${id}`));
  assert.ok(stored.dunningFacts.length >= 12 && !Number.isFinite(stored.endedAt), "control: the past due's record, written last, has a full log and lacks the deletion");
  const read = await getEntitlement(kv, id);
  assert.equal(read.periodEnd, endedAt, "the debt ends the period at the cancellation");
  assert.equal(isTokenIssuable(read, NOW + 6 * DAY), false);
});

test("a debt the record never saw still ends the period when the log is full, if it is newer than the facts the log keeps", async () => {
  // The other side of the test above: only a debt older than every fact the
  // log keeps whole can be one it trimmed. A full log is no reason to ignore
  // a debt dated inside it, which the race on KV loses as before (VG-121).
  // Wrong: the key's debts are ignored once the log holds twelve facts.
  const kv = createFakeKv();
  const { id, apply } = await paidSubscription(kv);
  for (let i = 1; i <= 12; i += 1) {
    await apply({ paid: true, paymentId: `pi_seat${i}`, occurredAt: NOW + i * 3600 });
  }
  const endedAt = NOW + 5 * DAY;
  await apply({ status: "canceled", terminal: true, endedAt, periodEnd: NOW + 30 * DAY, occurredAt: endedAt });
  const before = await getEntitlement(kv, id);
  assert.ok(before.dunningFacts.length >= 12, `control: the log is full (${before.dunningFacts.length} facts)`);
  assert.equal(before.periodEnd, NOW + 30 * DAY, "control: with no debt the cancellation keeps the paid period");
  // The past due the cancellation raced with: its record lost, its key stayed.
  await kv.put(owedKey(id), JSON.stringify([[NOW + 4 * DAY, "owed"]]));
  const read = await getEntitlement(kv, id);
  assert.equal(read.periodEnd, endedAt, "the debt, dated after every fact the log keeps, ends the period at the cancellation");
  assert.equal(isTokenIssuable(read, NOW + 6 * DAY), false);
});
