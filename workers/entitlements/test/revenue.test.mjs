/**
 * Revenue from the server (src/revenue.js, src/revenue-report.js, docs/68):
 * one immutable row per charge, refund or chargeback, written by the daily
 * reconciliation from the providers' own transaction lists, and the report
 * GET /v1/admin/revenue builds from them.
 *
 * The audit's check is here: 440 forged `pro_paid_first` browser events
 * leave the report unchanged, and one real charge read from the provider
 * changes it (the positive control, without which "unchanged" could mean
 * "the report reads nothing at all"). The statistics are checked against
 * published values, not against the module that computes them.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { runReconciliation } from "../src/reconcile.js";
import { creemMoney, insertRevenueRows, majorToMinor, mercadoPagoMoney, moneyMode, rowsFromObservations } from "../src/revenue.js";
import { MAX_COHORT_ROWS, buildRevenueReport, isoWeek } from "../src/revenue-report.js";
import { DAY, NOW, call, completedCheckout, deliver, fakeServices, freshEnv, iso, req, signIn } from "./rt2-kit.mjs";

const PERIOD_END = NOW + 20 + 30 * DAY;
const BROWSER_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/605.1.15";

/** Creem's transaction search over `transactions`, one page; and an empty subscription search. */
function creemLists(subscriptions, transactions) {
  return async (url) => {
    const u = new URL(String(url));
    const product = u.searchParams.get("product_id");
    const items = u.pathname === "/v1/subscriptions/search" ? subscriptions : transactions.filter((t) => t.forProduct === product);
    return { ok: true, status: 200, json: async () => ({ items, pagination: { next_page: null } }) };
  };
}

function txn(over) {
  return {
    id: "tran_1",
    mode: "prod",
    amount: 799,
    amount_paid: 799,
    tax_amount: 120,
    currency: "USD",
    status: "paid",
    refunded_amount: null,
    subscription: "sub_1",
    period_end: PERIOD_END * 1000,
    created_at: (NOW + 20) * 1000,
    forProduct: "prod_monthly",
    ...(over || {})
  };
}

function sub(over) {
  return {
    id: "sub_1",
    status: "active",
    mode: "prod",
    product: "prod_monthly",
    last_transaction_id: "tran_1",
    last_transaction: { id: "tran_1", status: "paid" },
    current_period_end_date: iso(PERIOD_END),
    updated_at: iso(NOW + 20),
    ...(over || {})
  };
}

/** A worker with Creem configured and one monthly sale delivered. */
async function soldEnv() {
  const env = { ...freshEnv(), MP_ACCESS_TOKEN: "" };
  assert.equal(await deliver(env, "evt_checkout", "checkout.completed", completedCheckout("ch_1", "ref_unbound", NOW + 20), NOW + 20), 200);
  return env;
}

async function rows(env) {
  const r = await env.DB.prepare("SELECT id, kind, provider_ref, license_id, plan, currency, amount_minor, tax_minor, occurred_at, dated_by, mode FROM revenue_events ORDER BY id").all();
  return r.results;
}

// ------------------------------------------------------------------ rows

test("a charge read from Creem is one row, with the licence, the plan and the exact amount; read again, still one", async () => {
  const env = await soldEnv();
  const fetchImpl = creemLists([sub()], [txn()]);
  await runReconciliation(env, { now: NOW + DAY, fetchImpl });
  await runReconciliation(env, { now: NOW + 2 * DAY, fetchImpl });
  const [only, ...rest] = await rows(env);
  assert.deepEqual(rest, []);
  assert.equal(only.id, "creem:charge:tran_1");
  assert.equal(only.kind, "charge");
  assert.equal(only.amount_minor, 799);
  assert.equal(only.tax_minor, 120);
  assert.equal(only.currency, "USD");
  assert.equal(only.plan, "pro_monthly");
  assert.equal(only.occurred_at, NOW + 20);
  assert.equal(only.dated_by, "provider");
  assert.equal(only.mode, "prod");
  assert.ok(only.license_id, "attributed to the licence the checkout made");
});

test("refunds are rows of their own, one per rise of the refunded total, never an edit of the charge", async () => {
  const env = await soldEnv();
  await runReconciliation(env, { now: NOW + DAY, fetchImpl: creemLists([sub()], [txn()]) });
  await runReconciliation(env, { now: NOW + 2 * DAY, fetchImpl: creemLists([sub()], [txn({ status: "partialRefund", refunded_amount: 300 })]) });
  await runReconciliation(env, { now: NOW + 3 * DAY, fetchImpl: creemLists([sub()], [txn({ status: "refunded", refunded_amount: 799 })]) });
  await runReconciliation(env, { now: NOW + 4 * DAY, fetchImpl: creemLists([sub()], [txn({ status: "refunded", refunded_amount: 799 })]) });
  const all = await rows(env);
  assert.deepEqual(all.map((r) => [r.kind, r.amount_minor, r.occurred_at]), [
    ["charge", 799, NOW + 20],
    ["refund", -300, NOW + 2 * DAY],
    ["refund", -499, NOW + 3 * DAY]
  ]);
  assert.equal(all.find((r) => r.kind === "charge").amount_minor, 799, "the charge row is as first written");
});

test("a chargeback is a negative row of what was still in hand", async () => {
  const env = await soldEnv();
  await runReconciliation(env, { now: NOW + DAY, fetchImpl: creemLists([sub()], [txn({ status: "chargedBack", refunded_amount: 100 })]) });
  assert.deepEqual((await rows(env)).map((r) => [r.kind, r.amount_minor]), [
    ["charge", 799],
    ["chargeback", -699],
    ["refund", -100]
  ]);
});

test("the table refuses UPDATE and DELETE in the database itself", async () => {
  const env = await soldEnv();
  await runReconciliation(env, { now: NOW + DAY, fetchImpl: creemLists([sub()], [txn()]) });
  await assert.rejects(env.DB.prepare("UPDATE revenue_events SET amount_minor = 0").run(), /append-only/);
  await assert.rejects(env.DB.prepare("DELETE FROM revenue_events").run(), /append-only/);
  // Control: the rows are still there, and an insert still works.
  assert.equal((await rows(env)).length, 1);
  const extra = rowsFromObservations([{ ...creemMoney(txn({ id: "tran_9" })), licenseId: null, plan: null }], new Map(), NOW);
  assert.equal(await insertRevenueRows(env.DB, extra), 1);
});

test("amounts are kept in the currency's minor unit, without float error, and never added across currencies", () => {
  assert.equal(majorToMinor(19.9, "PEN"), 1990, "19.9 * 100 is 1989.9999999999998 in floating point");
  assert.equal(majorToMinor("0.29", "USD"), 29);
  assert.equal(majorToMinor(1000, "CLP"), 1000, "the peso chileno has no minor unit");
  assert.equal(majorToMinor(1.234, "KWD"), 1234, "the dinar has three decimals");
  assert.equal(majorToMinor(-1, "USD"), null);
  const pen = mercadoPagoMoney({ id: 5, status: "approved", currency_id: "PEN", transaction_amount: 19.9, date_approved: iso(NOW) });
  assert.equal(pen.charge.amount_minor, 1990);
  assert.equal(moneyMode({ live_mode: false }), "test");
  assert.equal(moneyMode({ mode: "sandbox" }), "test");
  assert.equal(moneyMode({ mode: "prod" }), "prod");
  // A payment that never had money arrive writes nothing.
  assert.equal(mercadoPagoMoney({ id: 6, status: "rejected", currency_id: "PEN", transaction_amount: 19.9 }), null);
  assert.equal(creemMoney(txn({ status: "pending" })), null);
});

// ------------------------------------------------------------------ the report

/** An admin's session on `env`. */
// Admin work needs a Google sign-in from the last 12 hours, so the operator
// signs in shortly before `at`, the time of the first admin call that follows.
async function adminToken(env, at = NOW + 60) {
  return signIn(env, fakeServices(), "admin@example.test", at - 30);
}

async function report(env, token, query, now) {
  const res = await call(req("GET", `/v1/admin/revenue${query || ""}`, { token }), env, { now });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.report;
}

test("440 forged pro_paid_first events leave the revenue report unchanged; one real charge changes it", async () => {
  const env = await soldEnv();
  await runReconciliation(env, { now: NOW + DAY, fetchImpl: creemLists([sub()], [txn()]) });
  const at = NOW + DAY + 100;
  const token = await adminToken(env, at);
  const before = await report(env, token, "", at);
  assert.equal(before.currencies.USD.totals.gross, 799, "precondition: the report reads the real charge");

  let accepted = 0;
  const day = new Date(at * 1000).toISOString().slice(0, 10);
  for (let i = 0; i < 440; i += 25) {
    const events = Array.from({ length: Math.min(25, 440 - i) }, () => ({
      name: "pro_paid_first", cid: `forged${String(i).padStart(16, "0")}`, day, tz: 0, props: {}
    }));
    const res = await call(new Request("https://entitlements.test/v1/events", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://example.test", "user-agent": BROWSER_UA },
      body: JSON.stringify({ events })
    }), env, { now: at + 1 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    accepted += res.body.accepted;
  }
  assert.equal(accepted, 440, "every forged event was taken in: the report has to ignore them, not the intake");
  const stored = await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE name = 'pro_paid_first'").first();
  assert.equal(stored.n, 440);
  assert.deepEqual(await report(env, token, "", at), before);

  // Positive control: a second real charge, read from Creem, moves it.
  const renewal = txn({ id: "tran_2", created_at: PERIOD_END * 1000, period_end: (PERIOD_END + 30 * DAY) * 1000 });
  await runReconciliation(env, { now: NOW + 2 * DAY, fetchImpl: creemLists([sub()], [txn(), renewal]) });
  const after = await report(env, token, "", at);
  assert.equal(after.currencies.USD.totals.gross, 799 * 2);
});

test("only an admin reads revenue: 401 without a session, 403 for anybody else", async () => {
  const env = await soldEnv();
  const nobody = await call(req("GET", "/v1/admin/revenue"), env, { now: NOW + 40 });
  assert.equal(nobody.status, 401);
  const member = await signIn(env, fakeServices(), "member@example.test", NOW + 50);
  for (const [method, path] of [["GET", "/v1/admin/revenue"], ["GET", "/v1/admin/reconcile"], ["POST", "/v1/admin/reconcile"]]) {
    const res = await call(req(method, path, { token: member, body: method === "POST" ? {} : undefined }), env, { now: NOW + 60 });
    assert.equal(res.status, 403, `${method} ${path}`);
  }
  // Control: the admin is let in.
  assert.equal((await call(req("GET", "/v1/admin/revenue", { token: await adminToken(env) }), env, { now: NOW + 70 })).status, 200);
});

/** Insert a revenue row directly (inserts are allowed; only updates and deletes are refused). */
async function plantCharge(env, ref, licenseId, at, over) {
  const row = {
    id: `creem:charge:${ref}`, provider: "creem", kind: "charge", provider_ref: ref, license_id: licenseId,
    subscription_id: null, plan: "pro_monthly", currency: "USD", amount_minor: 799, tax_minor: null,
    occurred_at: at, dated_by: "provider", period_end: null, mode: "prod", recorded_at: at, ...(over || {})
  };
  await insertRevenueRows(env.DB, [row]);
}

async function plantTrial(env, accountId, startsAt, arm) {
  await env.DB.prepare(
    `INSERT INTO grants (id, account_id, kind, plan, starts_at, ends_at, source, created_at, updated_at)
     VALUES (?1, ?2, 'trial', 'pro_monthly', ?3, ?4, ?5, ?3, ?3)`
  ).bind(`gr_${accountId}`, accountId, startsAt, startsAt + 7 * DAY, `trial:arm:${arm}`).run();
  await env.DB.prepare("INSERT INTO license_links (license_id, account_id, provider, created_at) VALUES (?1, ?2, 'creem', ?3)")
    .bind(`L_${accountId}`, accountId, startsAt).run();
}

test("trial-to-paid by weekly cohort counts closed windows only, with the published Wilson interval", async () => {
  const env = await soldEnv();
  const token = await adminToken(env);
  const week = isoWeek(NOW - 60 * DAY);
  const t0 = week.start + 3600;
  // Ten trials in one ISO week, five in each arm.
  const arms = { a0: "seven", a1: "seven", a3: "seven", a4: "seven", a6: "seven", a2: "fourteen", a5: "fourteen", a7: "fourteen", a8: "fourteen", a9: "fourteen" };
  for (const [account, arm] of Object.entries(arms)) {
    await plantTrial(env, account, t0, arm);
  }
  // Three converted inside 28 days.
  for (const account of ["a0", "a1", "a2"]) {
    await plantCharge(env, `tran_${account}`, `L_${account}`, t0 + 5 * DAY);
  }
  // Not conversions: a charge on day 29, and one given all back.
  await plantCharge(env, "tran_a3", "L_a3", t0 + 29 * DAY);
  await plantCharge(env, "tran_a4", "L_a4", t0 + 3 * DAY);
  await insertRevenueRows(env.DB, [{
    id: "creem:refund:tran_a4:799", provider: "creem", kind: "refund", provider_ref: "tran_a4", license_id: "L_a4",
    subscription_id: null, plan: "pro_monthly", currency: "USD", amount_minor: -799, tax_minor: null,
    occurred_at: t0 + 4 * DAY, dated_by: "observed", period_end: null, mode: "prod", recorded_at: t0 + 4 * DAY
  }]);
  // A trial whose window is still open, already converted: pending, not counted.
  await plantTrial(env, "a10", NOW - 5 * DAY, "seven");
  await plantCharge(env, "tran_a10", "L_a10", NOW - 4 * DAY);

  const r = await report(env, token, "?weeks=12", NOW);
  const cohort = r.trialToPaid.cohorts.find((c) => c.week === week.key);
  assert.equal(cohort.trials, 10);
  assert.equal(cohort.evaluable, 10);
  assert.equal(cohort.converted, 3);
  assert.equal(cohort.conversion.rate, 0.3);
  // Wilson score interval, 95%, for 3 of 10: 0.1078 to 0.6032 (the textbook value).
  assert.ok(Math.abs(cohort.conversion.low - 0.1078) < 1e-4, String(cohort.conversion.low));
  assert.ok(Math.abs(cohort.conversion.high - 0.6032) < 1e-4, String(cohort.conversion.high));
  assert.deepEqual([r.trialToPaid.overall.k, r.trialToPaid.overall.n], [3, 10], "the open window is not in the rate");
  const pending = r.trialToPaid.cohorts.find((c) => c.week === isoWeek(NOW - 5 * DAY).key);
  assert.deepEqual([pending.trials, pending.evaluable, pending.pending, pending.convertedSoFar], [1, 0, 1, 1]);
  assert.equal(pending.conversion.rate, null, "no rate from a window that is still open");
  // Arms: 2 of 5 against 1 of 5. Pooled two-proportion z = -0.690, two-sided p = 0.490.
  const fourteen = r.trialToPaid.arms.find((a) => a.arm === "fourteen");
  assert.ok(Math.abs(fourteen.versusControl.diff - -0.2) < 1e-12);
  assert.ok(Math.abs(fourteen.versusControl.z - -0.6901) < 1e-4, String(fourteen.versusControl.z));
  assert.ok(Math.abs(fourteen.versusControl.p - 0.4902) < 1e-4, String(fourteen.versusControl.p));
  assert.equal(r.trialToPaid.arms.find((a) => a.arm === "seven").versusControl, null, "the control is not compared with itself");
});

test("monthly churn counts customers paid up at a month's start and not at its end, with a week's grace for a late renewal", async () => {
  const env = { ...freshEnv(), MP_ACCESS_TOKEN: "" };
  const token = await adminToken(env);
  const at = (s) => Date.parse(s) / 1000;
  // A renews every month: retained.
  await plantCharge(env, "a1", "LA", at("2026-10-20T00:00:00Z"), { period_end: at("2026-11-20T00:00:00Z") });
  await plantCharge(env, "a2", "LA", at("2026-11-20T00:00:00Z"), { period_end: at("2026-12-20T00:00:00Z") });
  await plantCharge(env, "a3", "LA", at("2026-12-20T00:00:00Z"), { period_end: at("2027-01-20T00:00:00Z") });
  // B lapses on 15 November: churned in November.
  await plantCharge(env, "b1", "LB", at("2026-10-15T00:00:00Z"), { period_end: at("2026-11-15T00:00:00Z") });
  // C renews three days late, inside the grace: retained.
  await plantCharge(env, "c1", "LC", at("2026-10-28T00:00:00Z"), { period_end: at("2026-11-28T00:00:00Z") });
  await plantCharge(env, "c2", "LC", at("2026-12-01T12:00:00Z"), { period_end: at("2027-01-01T12:00:00Z") });
  // E is new in November.
  await plantCharge(env, "e1", "LE", at("2026-11-10T00:00:00Z"), { period_end: at("2026-12-10T00:00:00Z") });
  const r = await report(env, token, "?months=3", NOW);
  const [nov, dec, jan] = r.churn;
  assert.deepEqual([nov.month, dec.month, jan.month], ["2026-11", "2026-12", "2027-01"]);
  assert.deepEqual([nov.activeAtStart, nov.newPaying, nov.churned.k, nov.churned.n], [3, 1, 1, 3]);
  // Wilson 95% for 1 of 3: 0.0615 to 0.7923.
  assert.ok(Math.abs(nov.churned.low - 0.0615) < 1e-4 && Math.abs(nov.churned.high - 0.7923) < 1e-4, JSON.stringify(nov.churned));
  assert.equal(jan.complete, false);
  assert.equal(jan.churned, null, "a month that has not ended has no churn yet");
});

test("currencies are reported apart, and test-mode money only when asked for", async () => {
  const env = { ...freshEnv(), MP_ACCESS_TOKEN: "" };
  const token = await adminToken(env);
  await plantCharge(env, "usd1", "L1", NOW - DAY);
  await plantCharge(env, "pen1", "L2", NOW - DAY, { id: "mercadopago:charge:pen1", provider: "mercadopago", currency: "PEN", amount_minor: 1990 });
  await plantCharge(env, "test1", "L3", NOW - DAY, { mode: "test", amount_minor: 5 });
  const live = await report(env, token, "", NOW);
  assert.deepEqual(Object.keys(live.currencies).sort(), ["PEN", "USD"]);
  assert.equal(live.currencies.USD.totals.gross, 799);
  assert.equal(live.currencies.PEN.totals.gross, 1990);
  assert.equal(live.currencies.PEN.exponent, 2);
  const testMode = await report(env, token, "?mode=test", NOW);
  assert.deepEqual(Object.keys(testMode.currencies), ["USD"]);
  assert.equal(testMode.currencies.USD.totals.gross, 5);
});

test("ISO weeks: a Sunday belongs to the week before, and 1 January can be in the last week of the year before", () => {
  assert.equal(isoWeek(Date.parse("2027-01-03T12:00:00Z") / 1000).key, "2026-W53");
  assert.equal(isoWeek(Date.parse("2027-01-04T00:00:00Z") / 1000).key, "2027-W01");
  assert.equal(isoWeek(Date.parse("2026-12-31T23:59:59Z") / 1000).key, "2026-W53");
  assert.equal(isoWeek(Date.parse("2025-12-29T00:00:00Z") / 1000).key, "2026-W01");
  assert.equal(isoWeek(Date.parse("2026-11-08T23:00:00Z") / 1000).start, Date.parse("2026-11-02T00:00:00Z") / 1000);
});

test("the trial cohorts read a capped number of grants, drop the week the cap cut through, and say where coverage ends", async () => {
  // Workers/D1 audit of 2026-12-08, P2: the money query was capped and the
  // trial query beside it in the same batch was not. Here the cap is 3 so the
  // cut can be seen: two trials in an earlier week, three in a later one. A
  // report from the first three grants would show the later week from one
  // trial of its three.
  const env = await soldEnv();
  const early = isoWeek(NOW - 70 * DAY);
  const late = isoWeek(NOW - 60 * DAY);
  for (const id of ["e1", "e2"]) await plantTrial(env, id, early.start + 3600, "seven");
  for (const id of ["l1", "l2", "l3"]) await plantTrial(env, id, late.start + 3600, "seven");
  await plantCharge(env, "tran_e1", "L_e1", early.start + 2 * DAY);
  const seen = [];
  const recording = {
    prepare: (sql) => env.DB.prepare(sql),
    batch: async (list) => {
      const results = await env.DB.batch(list);
      seen.push(...results.map((r) => (r.results || []).length));
      return results;
    }
  };
  const ask = { mode: "prod", months: 3, weeks: 12, now: NOW };
  const capped = (await buildRevenueReport(recording, ask, env, { maxCohortRows: 3 })).trialToPaid;
  assert.equal(seen[1], 4, "the grant query reads the cap and one more, to know there were more");
  assert.equal(capped.truncated, true);
  assert.equal(capped.coveredUntil, late.start);
  assert.deepEqual(capped.cohorts.map((c) => [c.week, c.trials, c.converted]), [[early.key, 2, 1]], "the cut week is not shown from part of its trials");
  // Control: with room for every grant, both weeks are whole and nothing is flagged.
  const whole = (await buildRevenueReport(env.DB, ask, env)).trialToPaid;
  assert.equal(whole.truncated, false);
  assert.equal(whole.coveredUntil, null);
  assert.deepEqual(whole.cohorts.map((c) => [c.week, c.trials]), [[early.key, 2], [late.key, 3]]);
  assert.ok(MAX_COHORT_ROWS >= 10000, "the production cap is a ceiling for a drifting table, not a sample");
});
