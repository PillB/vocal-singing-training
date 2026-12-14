// VG-132 on Creem, found by round 8's red team (Creem lens), fixed in round 9 (store.js
// `notePaymentAfterCut`): round 8's restoreCutForLaterPayment gives back a cut period on a payment that paid less of it,
// and notePeriodPayment then names that payment as the buyer of the whole period, so the real
// buyer's own payment (processed later) never claims it and its refund ends nothing.
// Round 8: the first three cases wrong in 4, 10 and 10 of 120 orders per store (Pro with a token).
// Round 7: all right. `main`: wrong in 3, 45 and 45 of 120, also Pro with a token; the control holds on every tree.
import test from "node:test";
import assert from "node:assert/strict";
import { NOW, DAY, H, ENVS, cev, paidObj, snapObj, backObj, checkoutObj, deliverAll, licenseAnswer, orders, summarize } from "./creem-history-kit.mjs";

const E2 = NOW - 12 * H;
const E1 = E2 - 31 * DAY;
const B = E1 - 31 * DAY;
const E3 = E2 + 31 * DAY;
const BACK = E2 + 3 * H;
const MONTH_ONE = [cev("cevt_co", "checkout.completed", B, checkoutObj(B, E1, "tran_1")), cev("cevt_p1", "subscription.paid", B, paidObj("tran_1", B, B, E1, B))];
const P2 = cev("cevt_p2", "subscription.paid", E1, paidObj("tran_2", E1, E1, E2, B));
const P3 = cev("cevt_p3", "subscription.paid", E2, paidObj("tran_3", E2, E2, E3, B));
const U3 = cev("cevt_u3", "subscription.update", E2 + 60, snapObj("active", E2 + 60, E2, E3, B));
const D1 = cev("cevt_d1", "dispute.created", E2 - 2 * DAY, backObj("dispute", "dsp_1", E2 - 2 * DAY, "tran_1"));
const R1 = cev("cevt_r1", "refund.created", E2 - 2 * DAY, backObj("refund", "ref_1", E2 - 2 * DAY, "tran_1"));
const R3 = cev("cevt_r3", "refund.created", BACK, backObj("refund", "ref_3", BACK, "tran_3"));
const R3C = cev("cevt_r3c", "refund.created", BACK, backObj("refund", "ref_3", BACK, "tran_3", { subStatus: "canceled" }));
const D3 = cev("cevt_d3", "dispute.created", BACK, backObj("dispute", "dsp_3", BACK, "tran_3"));

const CASES = [
  ["month one charged back, month three refunded with the cancellation", { P2: [P2], U3: [U3], D1: [D1], P3: [P3], R3: [R3C] }],
  ["month one charged back, month three refunded, subscription left active", { P2: [P2], U3: [U3], D1: [D1], P3: [P3], R3: [R3] }],
  ["month one refunded, month three charged back", { P2: [P2], U3: [U3], R1: [R1], P3: [P3], D3: [D3] }],
  ["control: month one charged back, nothing of month three given back (expect 200 to E3)", { P2: [P2], U3: [U3], D1: [D1], P3: [P3] }]
];
for (const [store, makeEnv] of ENVS) {
  for (const [name, groups] of CASES) {
    test(`VG-132, restored period's buyer, Creem, ${store}: ${name}`, async () => {
      const control = name.startsWith("control");
      const wrong = [];
      let n = 0;
      for (const o of orders(groups)) {
        const env = makeEnv();
        await deliverAll(env, [...MONTH_ONE, ...o.events]);
        const a = await licenseAnswer(env);
        n += 1;
        // Left active, a few orders still wait at 402 for a payment whose
        // money already went back (VG-138, the same on round 7 and main);
        // what round 8 broke, and this pins, is Pro with a token.
        const ended = name.includes("with the cancellation") ? a.status === 403 : a.status !== 200 && a.token === false;
        const ok = control ? a.status === 200 && a.record.periodEnd === E3 : ended && a.record.periodEnd <= BACK;
        if (!ok) wrong.push(`${o.label}: ${summarize(a)} status=${a.record.status} buyer=${a.record.periodPaymentId}`);
      }
      assert.equal(wrong.length, 0, `${wrong.length} of ${n} orders wrong:\n${wrong.join("\n")}`);
    });
  }
}
