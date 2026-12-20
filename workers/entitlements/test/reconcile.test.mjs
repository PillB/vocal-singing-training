/**
 * The daily reconciliation against Creem and Mercado Pago (src/reconcile.js,
 * docs/68), driven through the real webhook route, the real D1 fake and the
 * real ledger, with only the providers' list APIs faked.
 *
 * Every check is shown both ways: the webhook dropped (a finding), and the
 * same webhook delivered (none). A check that flags both is noise and one
 * that flags neither is blind, and either would pass a test of one side.
 * The audit's own check comes first: a dropped cancel webhook is flagged.
 */

import assert from "node:assert/strict";
import test from "node:test";

import worker from "../src/index.js";
import { ledgerReader, runLedgerTransaction } from "../src/ledger.js";
import { licenseIdSecret } from "../src/license.js";
import { mapMercadoPagoResource } from "../src/mercadopago.js";
import {
  MP_OVERLAP_SECONDS,
  RECONCILE_CONFIRM_SECONDS,
  RECONCILE_CRON,
  RECONCILE_STALE_SECONDS,
  nextPaymentCursor,
  runReconciliation
} from "../src/reconcile.js";
import { compareViews, customerView, periodsDiffer, PERIOD_TOLERANCE_SECONDS } from "../src/reconcile-checks.js";
import { RECONCILE_MAX_PAGES, RECONCILE_PAGE_SIZE } from "../src/reconcile-providers.js";
import { upsertEntitlement } from "../src/store.js";
import { DAY, NOW, call, completedCheckout, deliver, fakeServices, freshEnv, iso, req, signIn } from "./rt2-kit.mjs";

const PERIOD_END = NOW + 20 + 30 * DAY;

/** A worker with Creem's API key and product table, and no Mercado Pago. */
function creemEnv() {
  return { ...freshEnv(), MP_ACCESS_TOKEN: "" };
}

/** `sub_1` as Creem's subscription search answers it today. */
function creemSub(over) {
  return {
    id: "sub_1",
    object: "subscription",
    status: "active",
    mode: "prod",
    product: "prod_monthly",
    customer: "cust_1",
    last_transaction_id: "tran_1",
    last_transaction: { id: "tran_1", status: "paid" },
    last_transaction_date: iso(NOW + 20),
    current_period_start_date: iso(NOW + 20),
    current_period_end_date: iso(PERIOD_END),
    canceled_at: null,
    created_at: iso(NOW + 20),
    updated_at: iso(NOW + 20),
    ...(over || {})
  };
}

/** `tran_1` as Creem's transaction search answers it, found under `prod_monthly`. */
function creemTxn(over) {
  return {
    id: "tran_1",
    object: "transaction",
    mode: "prod",
    amount: 799,
    amount_paid: 799,
    tax_amount: 0,
    currency: "USD",
    type: "invoice",
    status: "paid",
    refunded_amount: null,
    subscription: "sub_1",
    customer: "cust_1",
    period_start: (NOW + 20) * 1000,
    period_end: PERIOD_END * 1000,
    created_at: (NOW + 20) * 1000,
    forProduct: "prod_monthly",
    ...(over || {})
  };
}

/**
 * Creem's search endpoints, paged as documented (`items`,
 * `pagination.next_page`), over the lists in `state`. `calls` records each
 * request, so a test can say what the run asked.
 */
function fakeCreem(state) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(String(url));
    calls.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), method: init.method, key: init.headers["x-api-key"] });
    if (state.refuse) {
      return { ok: false, status: state.refuse, json: async () => ({}) };
    }
    const page = Number(u.searchParams.get("page_number"));
    const size = Number(u.searchParams.get("page_size"));
    const product = u.searchParams.get("product_id");
    const list = u.pathname === "/v1/subscriptions/search"
      ? state.subscriptions
      : state.transactions.filter((t) => !product || t.forProduct === product);
    const items = list.slice((page - 1) * size, page * size);
    return {
      ok: true,
      status: 200,
      json: async () => ({ items, pagination: { total_records: list.length, current_page: page, next_page: page * size < list.length ? page + 1 : null } })
    };
  };
  return { fetchImpl, calls };
}

/** A completed monthly Creem checkout for `sub_1`, delivered: Pro until PERIOD_END. */
async function buy(env) {
  assert.equal(await deliver(env, "evt_checkout", "checkout.completed", completedCheckout("ch_1", "ref_unbound", NOW + 20), NOW + 20), 200);
  const licenseId = await ledgerReader(env).get("sub:creem:sub_1");
  assert.ok(licenseId, "precondition: the checkout made a licence");
  return licenseId;
}

/** Open findings, as the table holds them. */
async function openFindings(env) {
  const rows = await env.DB.prepare("SELECT * FROM reconcile_findings WHERE resolved_at IS NULL ORDER BY id").all();
  return rows.results.map((r) => ({ ...r, detail: JSON.parse(r.detail) }));
}

/** The health probe's reconciliation state and status. */
// A fresh env object on each call, same bindings: the route reuses one probe per
// env for PROBE_CACHE_SECONDS (src/probe-cache.js), and this helper asks what the
// bindings say now. The cache has its own test in probe-cache.test.mjs.
async function probe(env, now) {
  const res = await call(req("GET", "/v1/health?probe=1"), { ...env }, { now });
  return { status: res.status, reconcile: res.body.probe.reconcile };
}

// ------------------------------------------------------------ the audit's check

test("a cancellation whose webhook was dropped is flagged; the same cancellation delivered is not", async () => {
  const cancelledAt = NOW + 10 * DAY;
  const cancelled = creemSub({ status: "canceled", canceled_at: iso(cancelledAt), updated_at: iso(cancelledAt) });
  for (const delivered of [false, true]) {
    const env = creemEnv();
    const licenseId = await buy(env);
    if (delivered) {
      assert.equal(await deliver(env, "evt_cancel", "subscription.canceled", cancelled, cancelledAt), 200);
    }
    const creem = fakeCreem({ subscriptions: [cancelled], transactions: [creemTxn()] });
    const run = await runReconciliation(env, { now: NOW + 11 * DAY, fetchImpl: creem.fetchImpl });
    assert.equal(run.status, "ok", JSON.stringify(run.errors));
    const open = await openFindings(env);
    if (delivered) {
      assert.deepEqual(open.map((f) => f.id), [], "the cancellation arrived: nothing to report");
      continue;
    }
    assert.deepEqual(open.map((f) => f.id), ["creem:subscription_state:sub_1"]);
    const [f] = open;
    assert.equal(f.license_id, licenseId);
    // Still paid up to the period end either way, so the customer's answer is
    // the same: what differs is that the ledger still calls it open, which is
    // what refuses them a new checkout and shows them a Manage button.
    assert.equal(f.severity, "state");
    assert.deepEqual(f.detail.fields, ["open"]);
    assert.equal(f.detail.ours.open, true);
    assert.equal(f.detail.theirs.open, false);
    assert.equal(f.detail.providerStatus, "canceled");
  }
});

/** Everything the customer's answer is read from: the D1 ledger's rows and the KV store. */
async function entitlementState(env) {
  const rows = await env.DB.prepare("SELECT key, value, version, expires_at FROM ledger_kv ORDER BY key").all();
  return { ledger: rows.results, kv: [...env.ENTITLEMENTS.store.entries()].sort(([a], [b]) => a.localeCompare(b)) };
}

test("the run replays on a copy: it flags, and the ledger and KV are as they were, row for row", async () => {
  const env = creemEnv();
  await buy(env);
  const cancelledAt = NOW + 10 * DAY;
  const cancelled = creemSub({ status: "canceled", canceled_at: iso(cancelledAt), updated_at: iso(cancelledAt) });
  // Two dropped webhooks whose replay writes: a cancellation and a full refund.
  const creem = fakeCreem({ subscriptions: [cancelled], transactions: [creemTxn({ status: "refunded", refunded_amount: 799 })] });
  const before = await entitlementState(env);
  const kvWrites = env.ENTITLEMENTS.writes;
  for (const day of [11, 12]) {
    await runReconciliation(env, { now: NOW + day * DAY, fetchImpl: creem.fetchImpl });
    assert.deepEqual(await entitlementState(env), before, `the run on day ${day} wrote the ledger`);
    assert.equal(env.ENTITLEMENTS.writes, kvWrites, `the run on day ${day} wrote KV`);
  }
  // The replays did run, both times: what they wrote stayed on the copy.
  const open = await openFindings(env);
  assert.deepEqual(open.map((f) => [f.id, f.seen_count]), [["creem:reversal_state:tran_1", 2], ["creem:subscription_state:sub_1", 2]]);
  // CONTROL: the comparison sees a real write. The same cancellation, delivered, changes it.
  assert.equal(await deliver(env, "evt_cancel", "subscription.canceled", cancelled, cancelledAt), 200);
  assert.notDeepEqual(await entitlementState(env), before);
});

test("a finding raises the alarm once it outlasts the providers' retries, an admin can acknowledge it, and a resent webhook resolves it", async () => {
  const env = creemEnv();
  await buy(env);
  const services = fakeServices();
  const cancelledAt = NOW + 10 * DAY;
  const cancelled = creemSub({ status: "canceled", canceled_at: iso(cancelledAt), updated_at: iso(cancelledAt) });
  const creem = fakeCreem({ subscriptions: [cancelled], transactions: [creemTxn()] });
  const first = NOW + 11 * DAY;
  await runReconciliation(env, { now: first, fetchImpl: creem.fetchImpl });
  // Seen once: may be a delivery still being retried. Not an alarm yet.
  assert.deepEqual(await probe(env, first + 3600), { status: 200, reconcile: "ok" });
  await runReconciliation(env, { now: first + DAY, fetchImpl: creem.fetchImpl });
  const [still] = await openFindings(env);
  assert.equal(still.seen_count, 2);
  assert.equal(still.first_seen_at, first, "the first sighting is kept while it stays open");
  assert.ok(first + DAY - still.first_seen_at >= RECONCILE_CONFIRM_SECONDS);
  assert.deepEqual(await probe(env, first + DAY + 60), { status: 503, reconcile: "mismatch" });
  // The operator signs in with Google when the alarm goes off; an admin
  // session from the day of the sale would be long past its 12 hours.
  const admin = await signIn(env, services, "admin@example.test", first + DAY);
  const listed = await call(req("GET", "/v1/admin/reconcile", { token: admin }), env, { now: first + DAY + 60 });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.health, "mismatch");
  assert.deepEqual(listed.body.findings.map((f) => [f.id, f.confirmed]), [["creem:subscription_state:sub_1", true]]);
  // Acknowledged: out of the alarm, still listed.
  const ack = await call(req("POST", "/v1/admin/reconcile/ack", { token: admin, body: { id: still.id } }), env, { now: first + DAY + 120 });
  assert.equal(ack.status, 200, JSON.stringify(ack.body));
  assert.deepEqual(await probe(env, first + DAY + 180), { status: 200, reconcile: "ok" });
  assert.equal((await openFindings(env)).length, 1);
  // The operator resends the webhook from Creem's dashboard; the next run sees it agree.
  assert.equal(await deliver(env, "evt_cancel_resent", "subscription.canceled", cancelled, cancelledAt), 200);
  const third = await runReconciliation(env, { now: first + 2 * DAY, fetchImpl: creem.fetchImpl });
  assert.equal(third.resolved, 1);
  assert.deepEqual(await openFindings(env), []);
  const row = await env.DB.prepare("SELECT resolved_at FROM reconcile_findings WHERE id = ?1").bind(still.id).first();
  assert.equal(row.resolved_at, first + 2 * DAY);
});

test("an acknowledged finding that resolves and comes back raises the alarm again", async () => {
  const env = creemEnv();
  await buy(env);
  const services = fakeServices();
  const lapsed = creemSub({ status: "canceled", canceled_at: iso(NOW + 10 * DAY), updated_at: iso(NOW + 10 * DAY) });
  const t = NOW + 11 * DAY;
  await runReconciliation(env, { now: t, fetchImpl: fakeCreem({ subscriptions: [lapsed], transactions: [] }).fetchImpl });
  const [f] = await openFindings(env);
  const admin = await signIn(env, services, "admin@example.test", t);
  assert.equal((await call(req("POST", "/v1/admin/reconcile/ack", { token: admin, body: { id: f.id } }), env, { now: t + 60 })).status, 200);
  // The provider agrees for a day (its list says active again), then not.
  await runReconciliation(env, { now: t + DAY, fetchImpl: fakeCreem({ subscriptions: [creemSub()], transactions: [] }).fetchImpl });
  assert.deepEqual(await openFindings(env), []);
  await runReconciliation(env, { now: t + 2 * DAY, fetchImpl: fakeCreem({ subscriptions: [lapsed], transactions: [] }).fetchImpl });
  await runReconciliation(env, { now: t + 3 * DAY, fetchImpl: fakeCreem({ subscriptions: [lapsed], transactions: [] }).fetchImpl });
  const [back] = await openFindings(env);
  assert.equal(back.acknowledged_at, null, "a new occurrence is not covered by the old acknowledgement");
  assert.equal(back.first_seen_at, t + 2 * DAY);
  assert.deepEqual(await probe(env, t + 3 * DAY + 60), { status: 503, reconcile: "mismatch" });
});

// ------------------------------------------------------------------ the other checks

test("a renewal whose webhook was dropped is flagged as access: a paying customer is locked out", async () => {
  const renewedAt = PERIOD_END;
  const renewed = creemSub({
    last_transaction_id: "tran_2",
    last_transaction: { id: "tran_2", status: "paid" },
    last_transaction_date: iso(renewedAt),
    current_period_start_date: iso(renewedAt),
    current_period_end_date: iso(renewedAt + 30 * DAY),
    updated_at: iso(renewedAt)
  });
  for (const delivered of [false, true]) {
    const env = creemEnv();
    await buy(env);
    if (delivered) {
      assert.equal(await deliver(env, "evt_renewal", "subscription.paid", renewed, renewedAt), 200);
    }
    await runReconciliation(env, { now: renewedAt + 2 * DAY, fetchImpl: fakeCreem({ subscriptions: [renewed], transactions: [] }).fetchImpl });
    const open = await openFindings(env);
    if (delivered) {
      assert.deepEqual(open, []);
      continue;
    }
    assert.deepEqual(open.map((f) => [f.id, f.severity]), [["creem:subscription_state:sub_1", "access"]]);
    assert.equal(open[0].detail.ours.answer, "suspended");
    assert.equal(open[0].detail.theirs.answer, "pro");
  }
});

test("a paid subscription the worker never heard of is a missing licence; another product's is not", async () => {
  const env = creemEnv();
  const ours = creemSub({ id: "sub_9", last_transaction_id: "tran_9", last_transaction: { id: "tran_9", status: "paid" } });
  const theirs = creemSub({ id: "sub_x", product: "prod_donation", last_transaction_id: "tran_x", last_transaction: { id: "tran_x", status: "paid" } });
  const over = creemSub({ id: "sub_old", status: "canceled", canceled_at: iso(NOW - 90 * DAY), current_period_end_date: iso(NOW - 60 * DAY), updated_at: iso(NOW - 90 * DAY) });
  await runReconciliation(env, { now: NOW + DAY, fetchImpl: fakeCreem({ subscriptions: [ours, theirs, over], transactions: [] }).fetchImpl });
  const open = await openFindings(env);
  assert.deepEqual(open.map((f) => [f.id, f.severity, f.license_id]), [["creem:missing_licence:sub_9", "access", null]]);
  assert.equal(open[0].detail.theirs.answer, "pro");
});

test("a refund whose webhook was dropped is flagged: Pro still runs on money that went back", async () => {
  const refunded = creemTxn({ status: "refunded", refunded_amount: 799 });
  for (const delivered of [false, true]) {
    const env = creemEnv();
    await buy(env);
    if (delivered) {
      const refund = { id: "ref_1", object: "refund", refund_amount: 799, transaction: refunded, subscription: "sub_1", customer: "cust_1", mode: "prod" };
      assert.equal(await deliver(env, "evt_refund", "refund.created", refund, NOW + 5 * DAY), 200);
    }
    await runReconciliation(env, { now: NOW + 6 * DAY, fetchImpl: fakeCreem({ subscriptions: [creemSub()], transactions: [refunded] }).fetchImpl });
    const open = await openFindings(env);
    if (delivered) {
      assert.deepEqual(open, []);
      continue;
    }
    assert.deepEqual(open.map((f) => [f.id, f.severity]), [["creem:reversal_state:tran_1", "access"]]);
    assert.equal(open[0].detail.ours.answer, "pro");
    assert.notEqual(open[0].detail.theirs.answer, "pro");
  }
});

test("a refund of an earlier month leaves the month in hand alone, and is not flagged", async () => {
  const env = creemEnv();
  await buy(env);
  const renewed = creemSub({
    last_transaction_id: "tran_2",
    last_transaction: { id: "tran_2", status: "paid" },
    last_transaction_date: iso(PERIOD_END),
    current_period_end_date: iso(PERIOD_END + 30 * DAY),
    updated_at: iso(PERIOD_END)
  });
  assert.equal(await deliver(env, "evt_renewal", "subscription.paid", renewed, PERIOD_END), 200);
  const oldRefunded = creemTxn({ status: "refunded", refunded_amount: 799 });
  const current = creemTxn({ id: "tran_2", created_at: PERIOD_END * 1000, period_end: (PERIOD_END + 30 * DAY) * 1000 });
  await runReconciliation(env, { now: PERIOD_END + DAY, fetchImpl: fakeCreem({ subscriptions: [renewed], transactions: [oldRefunded, current] }).fetchImpl });
  assert.deepEqual((await openFindings(env)).map((f) => f.id), []);
});

test("on a licence that never recorded which payment bought its period, only the latest transaction's refund is replayed", async () => {
  // Records written before `periodPaymentId` existed have none, and a refund
  // replayed on one falls back to the record's latest charge as the one
  // refunded (store.js `reversedChargeTime`): month one's refund would end
  // month two, a false alarm on a customer who paid for it. Such a record has
  // no fact log either (the payments follow-up, #82, added it): with month
  // one's payment fact in the log the store counts month one's refund from
  // that payment's own charge and leaves month two alone, so the log is
  // dropped too, as the record was written.
  const env = creemEnv();
  const licenseId = await buy(env);
  const renewed = creemSub({
    last_transaction_id: "tran_2",
    last_transaction: { id: "tran_2", status: "paid" },
    last_transaction_date: iso(PERIOD_END),
    current_period_end_date: iso(PERIOD_END + 30 * DAY),
    updated_at: iso(PERIOD_END)
  });
  assert.equal(await deliver(env, "evt_renewal", "subscription.paid", renewed, PERIOD_END), 200);
  await runLedgerTransaction(env, async (kv) => {
    const record = JSON.parse(await kv.get(`lic:${licenseId}`));
    assert.equal(record.periodPaymentId, "tran_2", "precondition: the renewal bought the period");
    delete record.periodPaymentId;
    delete record.dunningFacts;
    await kv.put(`lic:${licenseId}`, JSON.stringify(record));
  });
  const oldRefunded = creemTxn({ status: "refunded", refunded_amount: 799 });
  const current = creemTxn({ id: "tran_2", created_at: PERIOD_END * 1000 });
  await runReconciliation(env, { now: PERIOD_END + DAY, fetchImpl: fakeCreem({ subscriptions: [renewed], transactions: [oldRefunded, current] }).fetchImpl });
  assert.deepEqual((await openFindings(env)).map((f) => f.id), []);
  // Control: the latest transaction's own refund is replayed, and reaches the licence.
  const env2 = creemEnv();
  const licence2 = await buy(env2);
  await runLedgerTransaction(env2, async (kv) => {
    const record = JSON.parse(await kv.get(`lic:${licence2}`));
    delete record.periodPaymentId;
    delete record.dunningFacts;
    await kv.put(`lic:${licence2}`, JSON.stringify(record));
  });
  await runReconciliation(env2, { now: NOW + 6 * DAY, fetchImpl: fakeCreem({ subscriptions: [creemSub()], transactions: [oldRefunded] }).fetchImpl });
  assert.deepEqual((await openFindings(env2)).map((f) => f.id), ["creem:reversal_state:tran_1"]);
});

test("a subscription the ledger holds open that Creem does not list is flagged, but only from a complete list", async () => {
  // Complete: Creem lists nothing of ours.
  const env = creemEnv();
  const licenseId = await buy(env);
  const complete = await runReconciliation(env, { now: NOW + DAY, fetchImpl: fakeCreem({ subscriptions: [], transactions: [] }).fetchImpl });
  assert.equal(complete.status, "ok");
  assert.deepEqual((await openFindings(env)).map((f) => [f.id, f.severity, f.license_id]), [["creem:unknown_at_provider:sub_1", "access", licenseId]]);

  // Incomplete: more pages than one run reads, sub_1 past them. Not "clean", and not flagged either.
  const env2 = creemEnv();
  await buy(env2);
  const others = Array.from({ length: RECONCILE_MAX_PAGES * RECONCILE_PAGE_SIZE + 1 }, (_, i) => creemSub({ id: `sub_other_${i}`, product: "prod_donation" }));
  const capped = await runReconciliation(env2, { now: NOW + DAY, fetchImpl: fakeCreem({ subscriptions: [...others, creemSub()], transactions: [] }).fetchImpl });
  assert.equal(capped.status, "partial");
  assert.deepEqual(capped.errors.map((e) => e.reason), ["page_cap"]);
  assert.deepEqual(await openFindings(env2), []);
});

test("a run the provider refuses is failed, resolves nothing, and turns the probe red", async () => {
  const env = creemEnv();
  await buy(env);
  const cancelled = creemSub({ status: "canceled", canceled_at: iso(NOW + 10 * DAY), updated_at: iso(NOW + 10 * DAY) });
  await runReconciliation(env, { now: NOW + 11 * DAY, fetchImpl: fakeCreem({ subscriptions: [cancelled], transactions: [] }).fetchImpl });
  assert.equal((await openFindings(env)).length, 1);
  const refused = fakeCreem({ refuse: 401 });
  const run = await runReconciliation(env, { now: NOW + 12 * DAY, fetchImpl: refused.fetchImpl });
  assert.equal(run.status, "failed");
  assert.ok(run.errors.some((e) => e.reason === "provider_refused"), JSON.stringify(run.errors));
  // Control: the finding is still open; a refusal is not "agrees".
  assert.equal((await openFindings(env)).length, 1);
  const red = await probe(env, NOW + 12 * DAY + 60);
  assert.equal(red.status, 503);
  // Confirmed by now as well; either way the probe is red. Acknowledged, the failed run alone keeps it red.
  const [f] = await openFindings(env);
  await env.DB.prepare("UPDATE reconcile_findings SET acknowledged_at = 1 WHERE id = ?1").bind(f.id).run();
  assert.deepEqual(await probe(env, NOW + 12 * DAY + 60), { status: 503, reconcile: "failing" });
});

test("the run reads only list endpoints, with GET and the worker's key, and stays inside its request budget", async () => {
  const env = creemEnv();
  await buy(env);
  const creem = fakeCreem({ subscriptions: [creemSub()], transactions: [creemTxn()] });
  await runReconciliation(env, { now: NOW + DAY, fetchImpl: creem.fetchImpl });
  assert.deepEqual(creem.calls.map((c) => `${c.method} ${c.path} ${c.query.product_id || ""}`), [
    "GET /v1/subscriptions/search ",
    "GET /v1/transactions/search prod_monthly",
    "GET /v1/transactions/search prod_yearly"
  ]);
  assert.ok(creem.calls.every((c) => c.key === "creem_live_unit_key"));
  // A budget of two requests: the second list is reported uncovered, not clean.
  const tight = await runReconciliation(env, { now: NOW + 2 * DAY, fetchImpl: creem.fetchImpl, maxRequests: 2 });
  assert.equal(tight.status, "partial");
  assert.ok(tight.errors.some((e) => e.reason === "budget_exhausted"), JSON.stringify(tight.errors));
});

test("the health probe says stale when no run has finished for two days, and pending before the first", async () => {
  const env = creemEnv();
  await buy(env);
  assert.deepEqual(await probe(env, NOW + DAY), { status: 200, reconcile: "pending" });
  await runReconciliation(env, { now: NOW + DAY, fetchImpl: fakeCreem({ subscriptions: [creemSub()], transactions: [] }).fetchImpl });
  assert.deepEqual(await probe(env, NOW + DAY + RECONCILE_STALE_SECONDS - 60), { status: 200, reconcile: "ok" });
  assert.deepEqual(await probe(env, NOW + DAY + RECONCILE_STALE_SECONDS), { status: 503, reconcile: "stale" });
  // Without either provider's key there is nothing to reconcile, and the probe says so.
  const none = { ...creemEnv(), CREEM_API_KEY: "" };
  assert.deepEqual(await probe(none, NOW), { status: 200, reconcile: "skipped" });
});

test("an admin's run: 409 with no provider's key and nothing written, 200 with one, 429 past six an hour", async () => {
  // Found on the first deploy (vocal-studio, no payment keys): the probe said
  // "skipped" as tested above, but nothing held the route's own answer.
  const services = fakeServices();
  const none = { ...creemEnv(), CREEM_API_KEY: "" };
  const noneAdmin = await signIn(none, services, "admin@example.test", NOW);
  const refused = await call(req("POST", "/v1/admin/reconcile", { token: noneAdmin }), none, { now: NOW + 10 });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.deepEqual(refused.body, { ok: false, reason: "no_provider_configured" });
  const noRuns = await none.DB.prepare("SELECT COUNT(*) AS n FROM reconcile_runs").first();
  assert.equal(noRuns.n, 0, "a run with nothing to read was recorded");
  // CONTROL: the same admin route with Creem's key runs, records who started it, and answers 200.
  const env = creemEnv();
  await buy(env);
  // Signed in an hour before the run: admin work needs a Google sign-in under
  // 12 hours old (docs/76), so a session from the day before is asked again.
  const admin = await signIn(env, services, "admin@example.test", NOW + DAY - 3600);
  const creem = fakeCreem({ subscriptions: [creemSub()], transactions: [creemTxn()] });
  const ran = await call(req("POST", "/v1/admin/reconcile", { token: admin }), env, { now: NOW + DAY, fetchImpl: creem.fetchImpl });
  assert.equal(ran.status, 200, JSON.stringify(ran.body));
  assert.equal(ran.body.status, "ok");
  const row = await env.DB.prepare("SELECT started_by, status FROM reconcile_runs WHERE id = ?1").bind(ran.body.runId).first();
  assert.deepEqual({ ...row }, { started_by: "admin", status: "ok" });
  // Six an hour: five more go through, the seventh is refused and nothing more reaches Creem.
  for (let i = 1; i < 6; i++) {
    const again = await call(req("POST", "/v1/admin/reconcile", { token: admin }), env, { now: NOW + DAY + i * 60, fetchImpl: creem.fetchImpl });
    assert.equal(again.status, 200, `run ${i + 1}: ${JSON.stringify(again.body)}`);
  }
  const asked = creem.calls.length;
  const seventh = await call(req("POST", "/v1/admin/reconcile", { token: admin }), env, { now: NOW + DAY + 400, fetchImpl: creem.fetchImpl });
  assert.equal(seventh.status, 429, JSON.stringify(seventh.body));
  assert.equal(seventh.body.reason, "rate_limited");
  assert.equal(creem.calls.length, asked, "a refused run still read Creem");
});

test("the reconciliation's cron runs the reconciliation, and the sweep's cron the sweep", async () => {
  const env = creemEnv();
  await buy(env);
  const realFetch = globalThis.fetch;
  const creem = fakeCreem({ subscriptions: [creemSub()], transactions: [] });
  globalThis.fetch = creem.fetchImpl;
  try {
    await worker.scheduled({ cron: "17 9 * * *" }, env);
    assert.equal(creem.calls.length, 0, "the sweep reads no provider");
    await worker.scheduled({ cron: RECONCILE_CRON }, env);
    assert.ok(creem.calls.length > 0, "the reconciliation's cron reads Creem");
  } finally {
    globalThis.fetch = realFetch;
  }
  const runs = await env.DB.prepare("SELECT started_by, status FROM reconcile_runs").all();
  assert.deepEqual(runs.results, [{ started_by: "cron", status: "ok" }]);
});

// ------------------------------------------------------------------ Mercado Pago

/** Seed the ledger the way the webhook does: the same mapping, the same store, one transaction. */
async function seedMercadoPago(env, kind, resource) {
  const mapped = mapMercadoPagoResource(kind, resource, env);
  assert.ok(mapped.handled, mapped.reason);
  await runLedgerTransaction(env, (kv) => upsertEntitlement(kv, mapped.update, { idSecret: licenseIdSecret(env) }));
}

function preapproval(over) {
  return {
    id: "pre_1",
    payer_id: 777,
    status: "authorized",
    reason: "Vocal Studio Pro mensual",
    auto_recurring: { frequency: 1, frequency_type: "months", transaction_amount: 19.9, currency_id: "PEN" },
    next_payment_date: iso(NOW + 31 * DAY),
    date_created: iso(NOW),
    last_modified: iso(NOW),
    ...(over || {})
  };
}

function mpPayment(id, approvedAt, over) {
  return {
    id,
    status: "approved",
    operation_type: "recurring_payment",
    preapproval_id: "pre_1",
    payer: { id: 777 },
    transaction_amount: 19.9,
    transaction_amount_refunded: 0,
    currency_id: "PEN",
    live_mode: true,
    date_created: iso(approvedAt),
    date_approved: iso(approvedAt),
    date_last_updated: iso(approvedAt),
    ...(over || {})
  };
}

/** Mercado Pago's search endpoints (`results`, `paging.total`) and a payment read by id. */
function fakeMercadoPago(state) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(String(url));
    calls.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), auth: init.headers.authorization });
    const offset = Number(u.searchParams.get("offset") || 0);
    const limit = Number(u.searchParams.get("limit") || 30);
    const paged = (list) => ({ ok: true, status: 200, json: async () => ({ results: list.slice(offset, offset + limit), paging: { total: list.length, offset, limit } }) });
    if (u.pathname === "/preapproval/search") {
      return paged(state.preapprovals);
    }
    if (u.pathname === "/v1/payments/search") {
      return paged(state.payments);
    }
    const byId = state.payments.concat(state.archived || []).find((p) => `/v1/payments/${p.id}` === u.pathname);
    return byId ? { ok: true, status: 200, json: async () => byId } : { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetchImpl, calls };
}

function mpEnv() {
  return { ...freshEnv(), CREEM_API_KEY: "", MP_ACCESS_TOKEN: "APP_USR-unit" };
}

test("Mercado Pago: a cancelled subscription and a renewal whose notices were dropped are flagged; delivered, they are not", async () => {
  for (const delivered of [false, true]) {
    const env = mpEnv();
    await seedMercadoPago(env, "subscription_preapproval", preapproval());
    await seedMercadoPago(env, "payment", mpPayment(1001, NOW + 3600));
    const renewal = mpPayment(1002, NOW + 31 * DAY);
    const cancelled = preapproval({ status: "cancelled", last_modified: iso(NOW + 40 * DAY) });
    if (delivered) {
      await seedMercadoPago(env, "payment", renewal);
      await seedMercadoPago(env, "subscription_preapproval", cancelled);
    }
    const mp = fakeMercadoPago({ preapprovals: [cancelled], payments: [mpPayment(1001, NOW + 3600), renewal] });
    const run = await runReconciliation(env, { now: NOW + 41 * DAY, fetchImpl: mp.fetchImpl });
    assert.equal(run.status, "ok", JSON.stringify(run.errors));
    const ids = (await openFindings(env)).map((f) => [f.id, f.severity]);
    if (delivered) {
      assert.deepEqual(ids, []);
      continue;
    }
    // Each is replayed alone against the ledger as it stands: without the
    // renewal the subscription is a lapsed one Mercado Pago may still charge
    // (402, suspended), and with its cancellation it is over (403).
    assert.deepEqual(ids, [
      ["mercadopago:payment_state:1002", "access"],
      ["mercadopago:subscription_state:pre_1", "access"]
    ]);
    const [payment, subscription] = await openFindings(env);
    assert.deepEqual([payment.detail.ours.answer, payment.detail.theirs.answer], ["suspended", "pro"]);
    assert.deepEqual([subscription.detail.ours.answer, subscription.detail.theirs.answer], ["suspended", "inactive"]);
    assert.ok(mp.calls.every((c) => c.auth === "Bearer APP_USR-unit"));
  }
});

test("Mercado Pago: payments are read from where the last complete read ended, less a day", async () => {
  const env = mpEnv();
  await seedMercadoPago(env, "subscription_preapproval", preapproval());
  const mp = fakeMercadoPago({ preapprovals: [preapproval()], payments: [mpPayment(1001, NOW + 3600)] });
  await runReconciliation(env, { now: NOW + DAY, fetchImpl: mp.fetchImpl });
  const first = mp.calls.find((c) => c.path === "/v1/payments/search");
  assert.equal(first.query.range, "date_last_updated");
  assert.equal(first.query.begin_date, new Date((NOW + DAY - 364 * DAY) * 1000).toISOString().replace("Z", "-00:00"));
  const cursor = await env.DB.prepare("SELECT value FROM reconcile_state WHERE key = 'mp_payments_since'").first();
  assert.equal(Number(cursor.value), NOW + DAY - MP_OVERLAP_SECONDS);
  mp.calls.length = 0;
  await runReconciliation(env, { now: NOW + 2 * DAY, fetchImpl: mp.fetchImpl });
  const second = mp.calls.find((c) => c.path === "/v1/payments/search");
  assert.equal(second.query.begin_date, new Date((NOW + DAY - MP_OVERLAP_SECONDS) * 1000).toISOString().replace("Z", "-00:00"));
});

test("Mercado Pago: a capped read carries on from its last payment, with no overlap that could pin it", () => {
  const items = [{ date_last_updated: iso(NOW + 100) }, { date_last_updated: iso(NOW + 500) }];
  assert.equal(nextPaymentCursor({ items, complete: false }, NOW, NOW + DAY), NOW + 500);
  assert.equal(nextPaymentCursor({ items, complete: true }, NOW, NOW + DAY), NOW + DAY - MP_OVERLAP_SECONDS);
  assert.equal(nextPaymentCursor({ items: [], complete: false }, NOW, NOW + DAY), NOW, "nothing read: start again where it started");
});

test("Mercado Pago: an open payment finding outside the window is read by id, and resolves when it agrees", async () => {
  const env = mpEnv();
  await seedMercadoPago(env, "subscription_preapproval", preapproval());
  await seedMercadoPago(env, "payment", mpPayment(1001, NOW + 3600));
  const renewal = mpPayment(1002, NOW + 31 * DAY);
  await runReconciliation(env, { now: NOW + 33 * DAY, fetchImpl: fakeMercadoPago({ preapprovals: [preapproval()], payments: [renewal] }).fetchImpl });
  assert.deepEqual((await openFindings(env)).map((f) => f.id), ["mercadopago:payment_state:1002"]);
  // The notice is resent; the payment no longer changes, so the window will not see it again.
  await seedMercadoPago(env, "payment", renewal);
  const mp = fakeMercadoPago({ preapprovals: [preapproval()], payments: [], archived: [renewal] });
  await runReconciliation(env, { now: NOW + 34 * DAY, fetchImpl: mp.fetchImpl });
  assert.ok(mp.calls.some((c) => c.path === "/v1/payments/1002"), "the open finding's payment is read by id");
  assert.deepEqual(await openFindings(env), []);
});

// ------------------------------------------------------------------ the comparison itself

test("what is compared is what the customer sees: the answer, open, set to cancel, and the period beyond a few days", () => {
  const base = { answer: "pro", open: true, cancelScheduled: false, periodEnd: NOW + 30 * DAY };
  assert.equal(compareViews(base, { ...base }, NOW), null);
  assert.deepEqual(compareViews(base, { ...base, answer: "inactive" }, NOW), { severity: "access", fields: ["answer"] });
  assert.deepEqual(compareViews(base, { ...base, cancelScheduled: true }, NOW), { severity: "state", fields: ["cancelScheduled"] });
  // A month's charge counts 31 days and February has 28: within tolerance.
  assert.equal(periodsDiffer(NOW + 28 * DAY, NOW + 31 * DAY, NOW), false);
  assert.equal(periodsDiffer(NOW + 28 * DAY, NOW + 28 * DAY + PERIOD_TOLERANCE_SECONDS + 1, NOW), true);
  // Both over: the same answer, whatever they are.
  assert.equal(periodsDiffer(NOW - 90 * DAY, NOW - DAY, NOW), false);
  // No period is no expiry, not an expired one.
  assert.equal(periodsDiffer(null, NOW - DAY, NOW), true);
  assert.equal(periodsDiffer(null, null, NOW), false);
  assert.deepEqual(customerView(null, NOW), { answer: "none", open: false, cancelScheduled: false, periodEnd: null });
});
