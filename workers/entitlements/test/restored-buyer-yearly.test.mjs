/**
 * VG-132, the yearly form of restored-buyer.test.mjs: found by round 8's red
 * team and fixed in round 9 (store.js `notePaymentAfterCut`). Red on round 8;
 * green on round 7 and main.
 *
 * The same root as restored-buyer.test.mjs: a payment processed after a refund cut
 * the period gives back the whole cut period (restoreCutForLaterPayment) and
 * is then named the buyer of all of it (notePeriodPayment, periodPaymentEnd =
 * the restored end), so the period's real buyer cannot claim it.
 *
 * Provider's order. Monthly card subscription, month one pi_1 (T0..R). The
 * renewal at R fails (in_2, past due). Three days in, the customer switches
 * to yearly; the switch's invoice in_up fails too. Month one is refunded a
 * day later. The customer then pays in_2 (pi_2, R..R2) and, an hour later,
 * in_up (pi_up, S..SE): the subscription is active and the year is paid.
 * Then either the year is refunded (pi_up) -> no year (round 7 and main end
 * access at the refund in the provider order, or keep month two to R2, which
 * pi_2 paid, when pi_2 is processed last: both accepted here); or month two
 * is disputed (pi_2) -> the year pi_up bought stands.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ENVS, NOW, DAY, H, PM, PY, created, updated, paid, failed, checkout, refund, dispute, run, orders, short } from "./stripe-history-kit.mjs";

const T0 = NOW - 45 * DAY;
const R = T0 + 30 * DAY;
const R2 = R + 30 * DAY;
const S = R + 3 * DAY;
const SE = S + 365 * DAY;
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
  switch: [updated("evt_sw", S, PY, "past_due", S, SE), failed("evt_fup", S, "in_up", S, SE, "subscription_update", PY)],
  refund1: [refund("evt_b1", S + DAY, "pi_1", T0)],
  paid2: [paid("evt_p2", S + 2 * DAY, "in_2", "pi_2", R, R2, "subscription_cycle", PM)],
  paidUp: [paid("evt_pup", S + 2 * DAY + H, "in_up", "pi_up", S, SE, "subscription_update", PY), updated("evt_aup", S + 2 * DAY + H, PY, "active", S, SE)]
};
const PROVIDER = ["switch", "refund1", "paid2", "paidUp"];
const BACK_AT = S + 10 * DAY;
const CASES = [
  ["the year refunded: Pro no further than R2, the month pi_2 paid (403 at the refund, or 200 to R2)", refund("evt_bup", BACK_AT, "pi_up", S + 2 * DAY + H), (o) => o.record.periodEnd <= R2 && (o.status !== 200 || o.record.periodEnd === R2)],
  ["month two disputed: the paid year kept", dispute("evt_d2", BACK_AT, "pi_2"), (o) => o.status === 200 && typeof o.token === "string" && o.record.periodEnd === SE],
  ["control, nothing more given back: the year kept", null, (o) => o.status === 200 && typeof o.token === "string" && o.record.periodEnd === SE]
];

for (const [store, makeEnv] of ENVS) {
  for (const [name, final, ok] of CASES) {
    test(`VG-132, restored period's buyer, yearly, Stripe, ${store}: month one refunded while month two and a switch to yearly were unpaid, both then paid; ${name}; provider order`, async () => {
      const o = await run(makeEnv, [...BASE, ...PROVIDER.flatMap((k) => GROUPS[k]), ...(final ? [final] : [])]);
      assert.ok(ok(o), short(o));
    });
    test(`VG-132, restored period's buyer, yearly, Stripe, ${store}: the same; ${name}; every order`, async () => {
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
