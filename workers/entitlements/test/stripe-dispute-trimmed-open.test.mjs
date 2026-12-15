// VG-160 (open): a Stripe dispute of a payment whose own fact the log has trimmed counts a whole month from the
// dispute's own moment. Found by round 9's red team (stand-in charge time lens), 2026-12-14, pre-existing.
//
// A dispute names no charge time, so since round 9 the month it can reach counts from the disputed payment's own
// fact (store.js `reversedPaymentReach`, `reversedChargeGuessed`). The log keeps the latest 12 facts and a few
// anchors, so after a month two retried four times month one's fact is gone, and the fallback counts a plan
// interval from the stand-in, though the record marks that time as guessed. A month given by a 100% coupon is then
// lost to a dispute of month one in 3 of 6 orders (403 at the dispute), where the refund of the same charge, and
// the same dispute with three retries, keep it. In the provider's order every tree is right.
//
// Measured per tree (D1 and KV alike): round 10 and round 9 fail only the defect; round 8 and `main` also fail
// the three-retries control (the case round 9 fixed; `main` has no fact log, so its precondition holds without
// testing anything); round 7 passes all, because it read the coupon's 0 total as a payment of nothing. Routes
// (registry VG-160): keep the latest paid payments' own times outside the trimmed log, or leave a period with no
// buyer standing when the disputed payment's fact is missing.
import test from "node:test";
import assert from "node:assert/strict";
import {
  DAY, H, NOW, PRICE_TABLE, PM, created, updated, paid, failed, checkout, refund, dispute, orders, run, short
} from "./stripe-history-kit.mjs";
import { createAccountEnv, createTestEnv } from "./fixtures.mjs";

const STORES = [["D1", () => createAccountEnv(PRICE_TABLE)], ["KV", () => createTestEnv(PRICE_TABLE)]];
const zCoupon = (amount) => ({ subtotal: amount, total: 0, total_excluding_tax: 0, amount_due: 0, amount_paid: 0, amount_remaining: 0, discounts: ["di_free"], total_discount_amounts: [{ amount, discount: "di_free" }] });
const COUPON = { discount: { coupon: { id: "free-period", percent_off: 100, duration: "once" } } };

// Month one by card; month two declined `declines` times by Smart Retries, then
// paid; month three by card; month four free by a 100% once coupon (a retention
// offer). Month one is disputed on day 92 (Stripe: cardholders can dispute
// "within 120 days of the original payment").
const T0 = NOW - 95 * DAY;
const R1 = T0 + 30 * DAY, R2 = R1 + 30 * DAY, R3 = R2 + 30 * DAY, R4 = R3 + 30 * DAY;
function base(declines) {
  const retries = [H, 3 * DAY, 5 * DAY, 6 * DAY].slice(0, declines)
    .map((t, i) => failed(`e_f2${i}`, R1 + t, "in_2", R1, R2, "subscription_cycle", PM));
  return [
    created("e_c", T0, PM, T0, R1),
    paid("e_p1", T0, "in_1", "pi_1", T0, R1, "subscription_create", PM),
    updated("e_a1", T0, PM, "active", T0, R1),
    checkout(T0 + 1),
    updated("e_r2", R1, PM, "past_due", R1, R2),
    ...retries,
    paid("e_p2", R1 + 7 * DAY, "in_2", "pi_2", R1, R2, "subscription_cycle", PM),
    updated("e_a2", R1 + 7 * DAY, PM, "active", R1, R2),
    updated("e_r3", R2, PM, "active", R2, R3),
    paid("e_p3", R2 + H, "in_3", "pi_3", R2, R3, "subscription_cycle", PM)
  ];
}
const groups = (back) => ({
  renewal: [updated("e_r4", R3, PM, "active", R3, R4, COUPON)],
  free: [paid("e_p4", R3 + H, "in_4", "none", R3, R4, "subscription_cycle", PM, zCoupon(1990))],
  ...(back ? { back } : {})
});
const DISPUTE = [dispute("e_back", R3 + 2 * DAY, "pi_1")];
const REFUND = [refund("e_back", R3 + 2 * DAY, "pi_1", T0)];

async function sweepAll(makeEnv, prefix, g) {
  const wrong = [];
  let n = 0;
  for (const order of orders(g)) {
    const o = await run(makeEnv, [...prefix, ...order.events]);
    n += 1;
    if (!(o.status === 200 && typeof o.token === "string" && o.record.periodEnd === R4)) {
      wrong.push(`${order.label}: ${short(o)}`);
    }
  }
  return { n, wrong };
}

for (const [store, makeEnv] of STORES) {
  test(`VG-160 precondition, ${store}: with four declines month one's paid fact is trimmed from the log when the dispute is read`, async () => {
    const o = await run(makeEnv, [...base(4), ...groups(DISPUTE).free, ...groups(DISPUTE).renewal, ...DISPUTE]);
    const facts = o.record.dunningFacts || [];
    assert.equal(facts.some((f) => f[1] === "paid" && f[3] === "pi_1"), false, `pi_1's fact still in ${JSON.stringify(facts)}`);
  });

  test(`VG-160, ${store}: month four free by coupon, month one disputed on day 92 after a month two retried four times: Pro to month four's end in all 6 orders`, { todo: "VG-160: with month one's fact trimmed, the dispute counts a month from its own moment and ends month four in 3 of 6 orders" }, async () => {
    const { n, wrong } = await sweepAll(makeEnv, base(4), groups(DISPUTE));
    assert.deepEqual(wrong, [], `${wrong.length} of ${n} orders wrong:\n${wrong.join("\n")}`);
  });

  test(`VG-160 control, ${store}: the same history with month one refunded (charge.created day 0) keeps month four in all 6 orders`, async () => {
    const { n, wrong } = await sweepAll(makeEnv, base(4), groups(REFUND));
    assert.deepEqual(wrong, [], `${wrong.length} of ${n} orders wrong:\n${wrong.join("\n")}`);
  });

  test(`VG-160 control, ${store}: three declines (month one's fact kept), month one disputed: Pro to month four's end in all 6 orders`, async () => {
    const { n, wrong } = await sweepAll(makeEnv, base(3), groups(DISPUTE));
    assert.deepEqual(wrong, [], `${wrong.length} of ${n} orders wrong:\n${wrong.join("\n")}`);
  });

  test(`VG-160 control, ${store}: four declines, nothing given back: Pro to month four's end in both orders`, async () => {
    const { n, wrong } = await sweepAll(makeEnv, base(4), groups(null));
    assert.deepEqual(wrong, [], `${wrong.length} of ${n} orders wrong:\n${wrong.join("\n")}`);
  });
}
