// VG-134, found by round 8's red team (Creem lens), fixed in round 9 (license.js
// `heardPayment`): on Creem, money going back on a payment whose own `subscription.paid` the worker never
// processed (lost to an outage that outlasts Creem's five attempts, the premise of round 8's own
// WS5 test) is read as an older month's reversal (VG-134 rule), so the answer is 402 "waiting for
// the renewal" where the same money with that notice processed answers 403 (round 8's own control
// "month two's own payment charged back: 403"). Round 7 and main answer 403 both ways.
import test from "node:test";
import assert from "node:assert/strict";
import { NOW, DAY, H, ENVS, cev, paidObj, backObj, checkoutObj, deliverAll, licenseAnswer, orders, summarize } from "./creem-history-kit.mjs";

function history(E2) {
  const E1 = E2 - 31 * DAY;
  const B = E1 - 31 * DAY;
  return {
    E1, E2, B,
    monthOne: [cev("cevt_co", "checkout.completed", B, checkoutObj(B, E1, "tran_1")), cev("cevt_p1", "subscription.paid", B, paidObj("tran_1", B, B, E1, B))],
    monthTwoPaid: cev("cevt_p2", "subscription.paid", E1, paidObj("tran_2", E1, E1, E2, B))
  };
}

// (a) Month two charged on time; month two charged back two hours after it ran out (WS5 timing).
const A = history(NOW - 12 * H);
const A_BACK = A.E2 + 2 * H;
const A_DISPUTE = cev("cevt_d2", "dispute.created", A_BACK, backObj("dispute", "dsp_2", A_BACK, "tran_2"));
// (b) Month two refunded in full three days in, subscription left active; now ten days into month two.
const Bh = history(NOW + 21 * DAY);
const B_BACK = Bh.E1 + 3 * DAY;
const B_REFUND = cev("cevt_r2", "refund.created", B_BACK, backObj("refund", "ref_2", B_BACK, "tran_2"));

for (const [store, makeEnv] of ENVS) {
  test(`VG-134 control, Creem, ${store}: month two charged back after it ran out, its payment processed, either order: 403`, async () => {
    for (const o of orders({ paid: [A.monthTwoPaid], back: [A_DISPUTE] })) {
      const env = makeEnv();
      await deliverAll(env, [...A.monthOne, ...o.events]);
      const a = await licenseAnswer(env);
      assert.equal(a.status, 403, `${o.label}: ${summarize(a)}`);
    }
  });
  test(`VG-134, Creem, ${store}: month two charged back after it ran out, its subscription.paid lost: 403 as with it processed`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...A.monthOne, A_DISPUTE]);
    const a = await licenseAnswer(env);
    assert.equal(a.status, 403, summarize(a));
  });
  test(`VG-134 control, Creem, ${store}: month two refunded three days in, its payment processed, either order: 403`, async () => {
    for (const o of orders({ paid: [Bh.monthTwoPaid], back: [B_REFUND] })) {
      const env = makeEnv();
      await deliverAll(env, [...Bh.monthOne, ...o.events]);
      const a = await licenseAnswer(env);
      assert.equal(a.status, 403, `${o.label}: ${summarize(a)}`);
    }
  });
  test(`VG-134, Creem, ${store}: month two refunded three days in, its subscription.paid lost: 403 as with it processed`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...Bh.monthOne, B_REFUND]);
    const a = await licenseAnswer(env);
    assert.equal(a.status, 403, summarize(a));
  });
  test(`VG-134 control, Creem, ${store}: before any money went back, month two's notice lost: 402 (renewal due)`, async () => {
    const env = makeEnv();
    await deliverAll(env, [...Bh.monthOne]);
    const a = await licenseAnswer(env);
    assert.equal(a.status, 402, summarize(a));
  });
}
