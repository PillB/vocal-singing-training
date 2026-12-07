/**
 * VG-132, found by round 8's red team (later-payment lens) and fixed in
 * round 9 (store.js `notePaymentAfterCut`). Red on round 8 (33981b3); green
 * on round 7 and main.
 *
 * restoreCutForLaterPayment (round 8) gives back the whole period a refund
 * cut once a later payment is known, and notePeriodPayment then names the
 * payment being processed as the buyer of that WHOLE restored period
 * (periodPaymentEnd = periodEndIfPaid), whatever period it paid for. The real
 * buyer of the rest (month three's payment) then finds the period claimed and
 * never claims it.
 *
 * History, the provider's own order (Stripe docs: a failed renewal "makes the
 * subscription `past_due`. Stripe continues to generate invoices", and after
 * retries the subscription can "remain `past_due`"):
 *   month one pi_1 (T0..R) paid at checkout; renewal at R, in_2 fails, past due;
 *   renewal at R2 rolls the period to R3, in_3 fails;
 *   R2+2h month one refunded;  R2+3h in_2 paid by hand (pi_2, R..R2);
 *   R2+4h in_3 paid by hand (pi_3, R2..R3), subscription active;
 *   R2+5d month two disputed (pi_2)  -> month three is still paid: Pro to R3;
 *     or month three refunded (pi_3) -> its money is back: no token.
 * Now = R2+6d.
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
  refund1: [refund("evt_b1", R2 + 2 * H, "pi_1", T0)],
  paid2: [paid("evt_p2", R2 + 3 * H, "in_2", "pi_2", R, R2, "subscription_cycle", PM)],
  paid3: [paid("evt_p3", R2 + 4 * H, "in_3", "pi_3", R2, R3, "subscription_cycle", PM), updated("evt_a3", R2 + 4 * H, PM, "active", R2, R3)]
};
const PROVIDER = ["renew3", "refund1", "paid2", "paid3"];
const BACK_AT = R2 + 5 * DAY;
const CASES = [
  ["month two disputed: Pro to R3 (month three is paid)", dispute("evt_d2", BACK_AT, "pi_2"), (o) => o.status === 200 && typeof o.token === "string" && o.record.periodEnd === R3],
  ["month three refunded: no token, ended by the refund", refund("evt_b3", BACK_AT, "pi_3", R2 + 4 * H), (o) => o.status !== 200 && !o.token && o.record.periodEnd <= BACK_AT],
  ["control, nothing more given back: Pro to R3", null, (o) => o.status === 200 && typeof o.token === "string" && o.record.periodEnd === R3]
];

for (const [store, makeEnv] of ENVS) {
  for (const [name, final, ok] of CASES) {
    test(`VG-132, restored period's buyer, Stripe, ${store}: month one refunded while months two and three were unpaid, both then paid; ${name}; provider order`, async () => {
      const o = await run(makeEnv, [...BASE, ...PROVIDER.flatMap((k) => GROUPS[k]), ...(final ? [final] : [])]);
      assert.ok(ok(o), short(o));
    });
    test(`VG-132, restored period's buyer, Stripe, ${store}: the same; ${name}; every order`, async () => {
      const groups = final ? { ...GROUPS, final: [final] } : GROUPS;
      const wrong = [];
      let n = 0;
      for (const order of orders(groups)) {
        n += 1;
        const o = await run(makeEnv, [...BASE, ...order.events]);
        if (!ok(o)) {
          wrong.push(`${order.label}: ${short(o)}`);
        }
      }
      assert.equal(wrong.length, 0, `${wrong.length} of ${n} orders wrong, e.g.\n${wrong.slice(0, 3).join("\n")}`);
    });
  }
}
