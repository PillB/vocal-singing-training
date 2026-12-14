/**
 * VG-161 (open): a refund or dispute of a month paid in its last week or later ends the next month, which the
 * credit balance paid. Found by round 9's red team (restored-claim lens), 2026-12-14.
 *
 * Monthly card plan. Month one pi_1 (T0..R). The renewal at R fails (in_2, past due). At R2 the subscription
 * rolls to R2..R3 and in_3 fails. At R2+3h the customer pays in_2 by hand (pi_2, line period R..R2). At R2+4h
 * in_3 is settled from the customer's credit balance (paid, total 1990, amount_paid 0, no payment intent) and
 * the subscription is active. At R2+5d month two's money goes back (a refund naming charge.created, or a
 * dispute). Month three was paid (credit is money, stripe.js `boughtNothing`), so Pro to R3.
 *
 * When pi_2 claims R2 and the credit invoice then lengthens the period with no payment id, the claim is cleared,
 * and the reversal is judged by `reversedPaymentReach`: a month from pi_2's charge at R2+3h reaches past R3, so
 * the credit-paid month ends. 14 of 24 orders wrong on round 10, round 9, round 8 and round 7 (`main`: 16), on D1
 * and KV; the provider's order is right on every tree. The refund is pre-existing. The dispute without a price
 * table, the configuration wrangler.toml ships, was widened by round 9: 0 of 24 on rounds 7 and 8, 14 of 24 since
 * round 9's dispute counts its month from the payment's own fact (round 8 was right there only because the
 * checkout's charge stood in for the dispute's). The second reader found it wider than a late payment: month two
 * paid on time two days before R2 is wrong in the same 14 orders, on round 9 and round 8. Stripe is not a selling
 * rail today (a Peru-registered seller cannot be a Stripe merchant; wrangler.toml), so no customer reaches it yet.
 * Routes (registry VG-161): judge the reach by the payment's own period end when its fact names one, or carry the
 * claim forward to id-less money that lengthens the period.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ENVS, NOW, DAY, H, PM, created, updated, paid, failed, checkout, refund, dispute, run, orders, short } from "./stripe-history-kit.mjs";

const T0 = NOW - 66 * DAY;
const R = T0 + 30 * DAY;
const R2 = R + 30 * DAY;
const R3 = R2 + 30 * DAY;
const BASE = [
  created("evt_c", T0, PM, T0, R),
  paid("evt_p1", T0, "in_1", "pi_1", T0, R, "subscription_create", PM),
  updated("evt_a1", T0, PM, "active", T0, R),
  checkout(T0 + 1),
  updated("evt_r2", R, PM, "active", R, R2),
  failed("evt_f2", R + H, "in_2", R, R2, "subscription_cycle", PM),
  updated("evt_pd2", R + H, PM, "past_due", R, R2)
];
const GROUPS = {
  renew3: [updated("evt_r3", R2, PM, "past_due", R2, R3), failed("evt_f3", R2 + H, "in_3", R2, R3, "subscription_cycle", PM)],
  paid2: [paid("evt_p2", R2 + 3 * H, "in_2", "pi_2", R, R2, "subscription_cycle", PM)],
  paid3credit: [paid("evt_p3c", R2 + 4 * H, "in_3", "none", R2, R3, "subscription_cycle", PM, { total: 1990, amount_due: 0, amount_paid: 0 }), updated("evt_a3", R2 + 4 * H, PM, "active", R2, R3)]
};
const PROVIDER = ["renew3", "paid2", "paid3credit"];
const pro = (o) => o.status === 200 && typeof o.token === "string" && o.record.periodEnd === R3;
const ended = (o) => o.status !== 200 && !o.token;
const CASES = [
  ["month two refunded (charge.created named): Pro to R3", refund("evt_b2", R2 + 5 * DAY, "pi_2", R2 + 3 * H), pro],
  ["month two disputed: Pro to R3", dispute("evt_d2", R2 + 5 * DAY, "pi_2"), pro]
];
// Negative control for the predicate: nothing paid or announced past R2 (no renewal to R3, no credit), month two
// refunded: no token, so `pro` can turn red.
const NEG = { paid2: GROUPS.paid2, back: [refund("evt_b2", R2 + 5 * DAY, "pi_2", R2 + 3 * H)] };

for (const [store, makeEnv] of ENVS) {
  for (const [name, back, ok] of CASES) {
    test(`VG-161 control, ${store}: ${name}; provider order`, async () => {
      const o = await run(makeEnv, [...BASE, ...PROVIDER.flatMap((k) => GROUPS[k]), back]);
      assert.ok(ok(o), short(o));
    });
    test(`VG-161, ${store}: ${name}; every order of the three groups and the money going back`, { todo: "VG-161: the late payment's month reaches past the credit-paid month and ends it in 14 of 24 orders" }, async () => {
      const wrong = [];
      let n = 0;
      for (const order of orders({ ...GROUPS, back: [back] })) {
        n += 1;
        const o = await run(makeEnv, [...BASE, ...order.events]);
        if (!ok(o)) wrong.push(`${order.label}: ${short(o)}`);
      }
      assert.equal(wrong.length, 0, `${wrong.length} of ${n} orders wrong, e.g.\n${wrong.slice(0, 3).join("\n")}`);
    });
  }
  test(`VG-161 negative control, ${store}: nothing past R2, month two refunded: no token in every order`, async () => {
    const wrong = [];
    for (const order of orders(NEG)) {
      const o = await run(makeEnv, [...BASE, ...order.events]);
      if (!ended(o)) wrong.push(`${order.label}: ${short(o)}`);
    }
    assert.equal(wrong.length, 0, wrong.join("\n"));
  });
}
