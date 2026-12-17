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
 * the answer a read gives.
 *
 * Each test states the wrong behaviour it catches. Mutants WO40, WO65 and
 * WO161 to WO163 in qa/mutate.mjs are judged by this file, WO156 to WO160
 * and WO164 to WO165 by the race in webhook-order.test.mjs.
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

// The read judges a cancelled record again (VG-121), so a debt processed
// after its cancellation reads as ending the period even if its own write
// left the stored record uncut. The write must still cut it: the stored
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
