/**
 * Two Creem reversal shapes round 8's red team found, open and pinned here as
 * `todo` with their controls (VG-137, VG-138), on D1 and KV. Both are
 * pre-existing. VG-137's first three shapes answer the same on `main` and
 * rounds 7 to 9; the fourth, with month one charged back too, is wrong in 9
 * of 24 orders on rounds 8 and 9, 7 on round 7 and 4 on `main`. VG-138's is
 * wrong in 6 of 24 orders on rounds 8 and 9 and in 16 on round 7 and `main`.
 * The controls pass on round 9. The last VG-137 control is wrong in 4 of 120
 * orders on round 8 (VG-132, fixed by round 9) and 3 on `main`; the VG-138
 * control in 4 of 6 on round 7 and `main`, which round 8 fixed.
 *
 * VG-137: the worker reads a Creem refund or chargeback by the transaction id
 * it names and reverses the latest charge the license counted (creem.js
 * `mapReversal`, `reverseLatestCharge`). The payload also carries the
 * transaction's `created_at` and the period it paid for (`period_start`,
 * `period_end`; docs.creem.io/code/webhooks, `refund.created` and
 * `dispute.created`), which the worker does not read. So month three's money
 * going back, processed before month three's own `subscription.paid` while a
 * snapshot already carries month three's period, reads as an older month's,
 * and the snapshot's period stands: 200 with a token for the month whose
 * money went back. With that `subscription.paid` processed, in any order, the
 * same money answers 403 (the controls).
 *
 * VG-138: month one and month two both refunded within hours of month two's
 * renewal, the renewal's snapshot processed before month two's
 * `subscription.paid`: with that payment processed last, the answer waits at
 * 402 for a payment whose money already went back (6 of 24 orders). Without
 * the snapshot, 403 in every order (the control).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { NOW, DAY, H, ENVS, cev, paidObj, snapObj, backObj, checkoutObj, deliverAll, licenseAnswer, orders, summarize } from "./creem-history-kit.mjs";

const iso = (s) => new Date(s * 1000).toISOString();

/** Every order of `groups` after `prefix`; the orders whose answer `ok` refuses. */
async function wrongOrders(makeEnv, prefix, groups, ok) {
  const wrong = [];
  let n = 0;
  for (const o of orders(groups)) {
    const env = makeEnv();
    await deliverAll(env, [...prefix, ...o.events]);
    const a = await licenseAnswer(env);
    n += 1;
    if (!ok(a)) {
      wrong.push(`${o.label}: ${summarize(a)} status=${a.record.status}`);
    }
  }
  return `${wrong.length} of ${n} orders wrong${wrong.length ? `:\n${wrong.join("\n")}` : ""}`;
}

// ---------------------------------------------------------------- VG-137
const E2 = NOW - 12 * H; // month two ran out 12 h ago; month three was charged then
const E1 = E2 - 31 * DAY;
const B = E1 - 31 * DAY;
const E3 = E2 + 31 * DAY;
const BACK = E2 + 3 * H; // month three's money goes back three hours after it was taken
const M1 = [
  cev("cevt_co", "checkout.completed", B, checkoutObj(B, E1, "tran_1")),
  cev("cevt_p1", "subscription.paid", B, paidObj("tran_1", B, B, E1, B))
];
const P2 = cev("cevt_p2", "subscription.paid", E1, paidObj("tran_2", E1, E1, E2, B));
const P3 = cev("cevt_p3", "subscription.paid", E2, paidObj("tran_3", E2, E2, E3, B));
const U3 = cev("cevt_u3", "subscription.update", E2 + 60, snapObj("active", E2 + 60, E2, E3, B));
const R3 = cev("cevt_r3", "refund.created", BACK, backObj("refund", "ref_3", BACK, "tran_3"));
const R3C = cev("cevt_r3c", "refund.created", BACK, backObj("refund", "ref_3", BACK, "tran_3", { subStatus: "canceled" }));
const C3 = cev("cevt_c3", "subscription.canceled", BACK, snapObj("canceled", BACK, E2, E3, B, { canceled_at: iso(BACK) }));
const D3 = cev("cevt_d3", "dispute.created", BACK, backObj("dispute", "dsp_3", BACK, "tran_3"));
const D1 = cev("cevt_d1", "dispute.created", E2 - 2 * DAY, backObj("dispute", "dsp_1", E2 - 2 * DAY, "tran_1"));
const MONTH_THREE_BACK = [
  ["renewal snapshot, month three refunded, subscription left active", [...M1, P2], { U3: [U3], R3: [R3] }],
  ["month three refunded with the cancellation, subscription.canceled sent", [...M1, P2], { R3C: [R3C], C3: [C3] }],
  ["renewal snapshot, month three charged back", [...M1, P2], { U3: [U3], D3: [D3] }],
  ["renewal snapshot, month one charged back in month two, month three refunded with the cancellation", M1, { P2: [P2], U3: [U3], D1: [D1], R3C: [R3C] }]
];
const ended = (a) => a.status === 403;

for (const [store, makeEnv] of ENVS) {
  for (const [name, prefix, groups] of MONTH_THREE_BACK) {
    test(`VG-137 control, Creem, ${store}: ${name}, month three's subscription.paid processed, every order: 403`, async () => {
      const report = await wrongOrders(makeEnv, prefix, { ...groups, P3: [P3] }, ended);
      assert.ok(report.startsWith("0 of"), report);
    });
    test(`VG-137, Creem, ${store}: ${name}, month three's subscription.paid not yet processed, every order: 403, not Pro`, { todo: "VG-137: the reversal is read by its id, not by the period its transaction paid for (`period_end`)" }, async () => {
      const report = await wrongOrders(makeEnv, prefix, groups, ended);
      assert.ok(report.startsWith("0 of"), report);
    });
  }
}

// ---------------------------------------------------------------- VG-138
const F1 = NOW - 2 * DAY;
const FB = F1 - 31 * DAY;
const F2 = F1 + 31 * DAY;
const F_M1 = [
  cev("cevt_co", "checkout.completed", FB, checkoutObj(FB, F1, "tran_1")),
  cev("cevt_p1", "subscription.paid", FB, paidObj("tran_1", FB, FB, F1, FB))
];
const F_P2 = cev("cevt_p2", "subscription.paid", F1, paidObj("tran_2", F1, F1, F2, FB));
const F_U2 = cev("cevt_u2", "subscription.update", F1 + 60, snapObj("active", F1 + 60, F1, F2, FB));
const F_R1 = cev("cevt_r1", "refund.created", F1 + 2 * H, backObj("refund", "ref_1", F1 + 2 * H, "tran_1"));
const F_R2 = cev("cevt_r2", "refund.created", F1 + 3 * H, backObj("refund", "ref_2", F1 + 3 * H, "tran_2"));
const endedAtMonthTwoRefund = (a) => a.status === 403 && a.record.periodEnd <= F1 + 3 * H;

for (const [store, makeEnv] of ENVS) {
  test(`VG-138 control, Creem, ${store}: both months refunded, no renewal snapshot, every order: 403 ending at month two's refund`, async () => {
    const report = await wrongOrders(makeEnv, F_M1, { P2: [F_P2], R1: [F_R1], R2: [F_R2] }, endedAtMonthTwoRefund);
    assert.ok(report.startsWith("0 of"), report);
  });
  test(`VG-138, Creem, ${store}: both months refunded, the renewal snapshot first, every order: 403 ending at month two's refund`, { todo: "VG-138: with month two's payment processed last it waits at 402 for a payment whose money already went back" }, async () => {
    const report = await wrongOrders(makeEnv, F_M1, { U2: [F_U2], P2: [F_P2], R1: [F_R1], R2: [F_R2] }, endedAtMonthTwoRefund);
    assert.ok(report.startsWith("0 of"), report);
  });
}
