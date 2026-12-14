// Creem money going back on a payment the record holds no fact of (VG-134, VG-137).
//
// Round 9 read such a payment as possibly the newest charge (license.js `heardPayment`), so its
// refund or chargeback ended the period the record holds. Round 9's red team (unheard-reversal
// lens) showed the payment is far more often an older one: every record `main` wrote has no fact
// log at all, so after the redeploy a chargeback of month one or two ended a paid month three
// with 403 (the browser forgets its licence) where 402 is right, and so did an older month whose
// own notice was lost. Round 8, and now this branch again, read another payment's reversal as an
// older month's: 402, waiting for the renewal, in every order (the tests below; red on round 9).
//
// The cost, pinned as `todo`: when the lost notice is the newest month's (an outage that outlasts
// Creem's retries, then that month's money back), the reversal also reads as an older month's,
// and the answer is 402 where 403 is right. No Pro either way. The transaction's own period in
// Creem's payload (`period_end`) tells the two apart: VG-137.
//
// Measured per tree (each case runs on D1 and KV): round 9 fails 8, the lost-notice and no-log
// histories. `main` fails 12: the lost-notice histories (403); their control with month two's
// notice processed (403, VG-134's own defect); and all three no-log histories, buyer control
// included, which cannot run there: `main` writes no fact log for the test to remove, so their
// precondition fails.
import test from "node:test";
import assert from "node:assert/strict";
import { runLedgerTransaction } from "../src/ledger.js";
import { getLicenseIdForSubscription } from "../src/store.js";
import { NOW, DAY, H, ENVS, cev, paidObj, backObj, checkoutObj, deliverAll, licenseAnswer, ledgerReader, orders, summarize } from "./creem-history-kit.mjs";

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

// (c) Three months paid; month three ran out 12 h ago and month four's charge is in Creem's retries.
// Month two's money goes back two hours after month three ran out.
const C = history(NOW - 12 * H - 31 * DAY);
const C_E3 = C.E2 + 31 * DAY;
const C_P3 = cev("cevt_p3", "subscription.paid", C.E2, paidObj("tran_3", C.E2, C.E2, C_E3, C.B));
const C_BACK = C_E3 + 2 * H;
const C_D2 = cev("cevt_d2", "dispute.created", C_BACK, backObj("dispute", "dsp_2", C_BACK, "tran_2"));
const C_R2 = cev("cevt_r2", "refund.created", C_BACK, backObj("refund", "ref_2", C_BACK, "tran_2"));
const C_D1 = cev("cevt_d1", "dispute.created", C_BACK, backObj("dispute", "dsp_1", C_BACK, "tran_1"));
const C_D3 = cev("cevt_d3", "dispute.created", C_BACK, backObj("dispute", "dsp_3", C_BACK, "tran_3"));

/** The record as `main` stored it: no fact log (`main` never wrote one). */
async function asMainStoredIt(env) {
  const id = await getLicenseIdForSubscription(ledgerReader(env), "creem", "csub_rt9");
  await runLedgerTransaction(env, async (kv) => {
    const record = JSON.parse(await kv.get(`lic:${id}`));
    assert.ok(Array.isArray(record.dunningFacts) && record.dunningFacts.length > 0, "precondition: this branch wrote a fact log");
    delete record.dunningFacts;
    await kv.put(`lic:${id}`, JSON.stringify(record));
  });
}

/** The orders of `groups` after `prefix` whose answer is not `status`, as a report. */
async function wrongOrders(makeEnv, prefix, groups, status) {
  const wrong = [];
  let n = 0;
  for (const o of orders(groups)) {
    const env = makeEnv();
    await deliverAll(env, [...prefix, ...o.events]);
    const a = await licenseAnswer(env);
    n += 1;
    if (a.status !== status) {
      wrong.push(`${o.label}: ${summarize(a)}`);
    }
  }
  return `${wrong.length} of ${n} orders wrong${wrong.length ? `:\n${wrong.join("\n")}` : ""}`;
}

const NEWEST_LOST = "VG-137: the newest month's lost notice reads as an older month's, so its money going back waits at 402 until the reversal's own period is read";

for (const [store, makeEnv] of ENVS) {
  test(`VG-134 control, Creem, ${store}: month two charged back after it ran out, its payment processed, either order: 403`, async () => {
    for (const o of orders({ paid: [A.monthTwoPaid], back: [A_DISPUTE] })) {
      const env = makeEnv();
      await deliverAll(env, [...A.monthOne, ...o.events]);
      const a = await licenseAnswer(env);
      assert.equal(a.status, 403, `${o.label}: ${summarize(a)}`);
    }
  });
  test(`VG-137, Creem, ${store}: month two charged back after it ran out, its subscription.paid lost: 403 as with it processed`, { todo: NEWEST_LOST }, async () => {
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
  test(`VG-137, Creem, ${store}: month two refunded three days in, its subscription.paid lost: 403 as with it processed`, { todo: NEWEST_LOST }, async () => {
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

  // Round 9's red team, UR-1: an older month's notice lost, then its money back.
  test(`VG-134, Creem, ${store}: month two's notice lost, month two charged back after month three ran out: 402 in every order`, async () => {
    const report = await wrongOrders(makeEnv, C.monthOne, { P3: [C_P3], D2: [C_D2] }, 402);
    assert.ok(report.startsWith("0 of"), report);
  });
  test(`VG-134, Creem, ${store}: month two's notice lost, month two refunded after month three ran out: 402 in every order`, async () => {
    const report = await wrongOrders(makeEnv, C.monthOne, { P3: [C_P3], R2: [C_R2] }, 402);
    assert.ok(report.startsWith("0 of"), report);
  });
  test(`VG-134 control, Creem, ${store}: the same with month two's notice processed: 402 in every order`, async () => {
    const report = await wrongOrders(makeEnv, C.monthOne, { P2: [C.monthTwoPaid], P3: [C_P3], D2: [C_D2] }, 402);
    assert.ok(report.startsWith("0 of"), report);
  });

  // Round 9's red team, UR-3: a record `main` stored, then a reversal after the redeploy.
  for (const [what, back, status] of [["month one charged back", C_D1, 402], ["month two charged back", C_D2, 402], ["control: month three, the buyer, charged back", C_D3, 403]]) {
    test(`VG-134, Creem, ${store}: three months recorded with no fact log (as \`main\` stored them), then ${what} after month three ran out: ${status}`, async () => {
      const env = makeEnv();
      await deliverAll(env, [...C.monthOne, C.monthTwoPaid, C_P3]);
      await asMainStoredIt(env);
      await deliverAll(env, [back]);
      const a = await licenseAnswer(env);
      assert.equal(a.status, status, summarize(a));
    });
  }
}
