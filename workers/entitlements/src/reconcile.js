/**
 * The daily reconciliation against Creem and Mercado Pago (VG-150), and the
 * revenue rows it writes (VG-151, revenue.js).
 *
 * Webhooks are notifications, and notifications get lost: a secret rotated
 * between two deliveries, an outage longer than the provider's retries
 * (Creem makes five attempts over a day), a bug that answered 200 and wrote
 * nothing. A lost cancellation leaves a customer with a Manage button for a
 * subscription that no longer exists and refuses them a new checkout; a lost
 * renewal locks a paying customer out; a lost refund leaves Pro running on
 * money that went back. Nothing about the webhook path itself can see that it
 * did not hear something. So once a day this reads each provider's own lists
 * with the worker's credentials (reconcile-providers.js) and asks of every
 * subscription and payment: would delivering what the provider says now
 * change what the customer sees? (reconcile-checks.js.) Where it would, a
 * finding is written; where a later run finds it agreeing, it is resolved.
 *
 * Read-only towards the ledger. A finding is not repaired here: the remedy
 * for a lost webhook is to resend it from the provider's dashboard, which
 * goes through the signature, the idempotency marker and the transaction
 * like any delivery, and the next run sees it agree. Writing the ledger from
 * here would be a second writer racing the webhooks, outside their
 * transaction (see docs/68 for the comparison).
 *
 * Alarm. A finding first seen at least `RECONCILE_CONFIRM_SECONDS` before,
 * still open and not acknowledged, turns `/v1/health?probe=1` red
 * (`reconcileHealth`). The delay is the providers' own retry window: a
 * finding seen once may be a delivery still on its way.
 *
 * Bounds, because a cron invocation on the Workers Free plan has 50 external
 * subrequests, 50 D1 queries and 1,000 calls to Cloudflare services: provider
 * requests are budgeted and split between the providers, D1 reads are
 * batched into a handful of statements, KV reads (the legacy store) are
 * budgeted too. Whatever a run could not read is reported as not covered,
 * and its findings are neither written nor resolved.
 */

"use strict";

import { creemKeyMode } from "./checkout.js";
import { creemModeAllowed, mapCreemEvent, planFromProductId, productVerdict } from "./creem.js";
import { ensureSchema, mintId, nowSec } from "./db.js";
import { ledgerEnabled, licenseFamilyKeys } from "./ledger.js";
import { isOpenSubscription, licenseIdSecret } from "./license.js";
import { isoToUnixSeconds, MP_API_BASE } from "./mercadopago.js";
import {
  countedKv,
  createSnapshot,
  creemPeriodOverhang,
  creemReversalEvent,
  creemSubscriptionSubject,
  customerView,
  evaluate,
  finding,
  indexedLicenseId,
  mercadoPagoPaymentSubject,
  mercadoPagoPreapprovalSubject,
  prefetchFor,
  reversalCouldMatter
} from "./reconcile-checks.js";
import {
  creemKey,
  getJson,
  listCreemSubscriptions,
  listCreemTransactions,
  listMercadoPagoPayments,
  listMercadoPagoPreapprovals,
  mercadoPagoToken,
  RECONCILE_MAX_REQUESTS
} from "./reconcile-providers.js";
import {
  creemMoney,
  ensureRevenueGuards,
  insertRevenueRows,
  mercadoPagoMoney,
  recordedRefunds,
  rowsFromObservations
} from "./revenue.js";
import { getEntitlement, subscriptionKey } from "./store.js";

/** The cron (wrangler.toml) that runs this; any other cron runs the sweep. Half an hour after the sweep. */
export const RECONCILE_CRON = "47 9 * * *";

/** A finding open at least this long, and not acknowledged, raises the alarm: Creem retries a delivery for 24 hours. */
export const RECONCILE_CONFIRM_SECONDS = 23 * 3600;

/** No run finished for this long, while one has ever started: the job itself has stopped (two missed days). */
export const RECONCILE_STALE_SECONDS = 50 * 3600;

/** How far back the first read of Mercado Pago payments goes: its search allows twelve months. */
export const MP_FIRST_LOOKBACK_SECONDS = 364 * 86400;

/** Each read of Mercado Pago payments starts this far before where the last complete one ended. */
export const MP_OVERLAP_SECONDS = 86400;

/** Legacy KV reads one run may make, of the 1,000 calls to Cloudflare services an invocation is allowed. */
export const RECONCILE_MAX_KV_READS = 600;

/** Open payment findings re-read one by one per run, when their payment fell out of the window. */
export const RECONCILE_MAX_REFETCH = 10;

/** Where the next read of Mercado Pago payments starts (`reconcile_state`). */
const MP_CURSOR_KEY = "mp_payments_since";

/** A provider string id from a string, a number, or an object with an id. */
function idText(value) {
  if (typeof value === "string" && value) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return value && typeof value === "object" ? idText(value.id) : null;
}

/** An empty result for one provider. */
function providerResult(provider) {
  return { provider, findings: [], covered: [], money: [], lists: {}, errors: [], cursor: null, stats: { replayed: 0 } };
}

/** Record how a list read went: its size, whether it was whole, and why not. */
function noteList(out, name, list) {
  out.lists[name] = { items: list.items.length, complete: list.complete };
  if (list.error) {
    out.errors.push({ provider: out.provider, list: name, reason: list.error });
  }
}

/** Add one subject's outcome to a provider's result. */
function absorb(out, result) {
  out.findings.push(...result.findings);
  out.covered.push(...result.covered);
  out.stats.replayed += 1;
}

/** The subscription findings a listed subscription settles when it is out of scope. */
function outOfScope(provider, id) {
  return ["subscription_state", "missing_licence", "period_overhang"].map((check) => `${provider}:${check}:${id}`);
}

/** Whether a Creem test-mode object would have been honoured by the webhook. */
function creemTestModeAllowed(env) {
  return String((env && env.CREEM_ALLOW_TEST_MODE) || "").trim().toLowerCase() === "true";
}

/**
 * Every Creem transaction of our products: one search per configured product
 * id (the search takes `product_id` and nothing narrower), each transaction
 * marked with the product it was found under; with no product table, one
 * search of everything.
 * @param {Object} ctx Provider context.
 * @returns {Promise<{items: Object[], complete: boolean, error: string|null}>}
 */
async function readCreemTransactions(ctx) {
  const products = [
    "CREEM_PRODUCT_PRO_MONTHLY", "CREEM_PRODUCT_PRO_YEARLY", "CREEM_PRODUCT_PRO_MONTHLY_EUR", "CREEM_PRODUCT_PRO_YEARLY_EUR"
  ].map((k) => (typeof ctx.env[k] === "string" ? ctx.env[k].trim() : "")).filter(Boolean);
  const unique = products.length ? [...new Set(products)] : [null];
  const all = { items: [], complete: true, error: null };
  for (const product of unique) {
    const list = await listCreemTransactions(ctx, product);
    all.items.push(...list.items.map((t) => ({ ...t, _product: product })));
    all.complete = all.complete && list.complete;
    all.error = all.error || list.error;
  }
  return all;
}

/** What a Creem transaction is linked to, in the shape `indexedLicenseId` reads. */
function creemTransactionLink(txn) {
  return { provider: "creem", subscriptionId: idText(txn.subscription), claimId: null, paymentId: idText(txn.id) };
}

/**
 * A Creem one-off purchase this year with money in and no license. A
 * subscription's charge is the subscription check's to report.
 * @param {Object} txn Creem TransactionEntity (with `_product`).
 * @param {Object} ctx Provider context.
 * @returns {boolean}
 */
function oneOffWithoutLicence(txn, ctx) {
  const created = Number(txn.created_at) >= 1e11 ? Math.floor(Number(txn.created_at) / 1000) : Number(txn.created_at);
  return !idText(txn.subscription)
    && String(txn.status) === "paid"
    && created >= ctx.now - 365 * 86400
    && creemModeAllowed(txn, ctx.env)
    && productVerdict(txn._product || "", ctx.env) !== "unlisted";
}

/**
 * The money one Creem transaction moved and whether its going back reached
 * the license.
 * @param {Object} ctx Provider context.
 * @param {Object} out Provider result.
 * @param {Object} txn Creem TransactionEntity (with `_product`).
 * @param {Map<string, string>} lastBySubscription Latest transaction per subscription.
 * @returns {Promise<void>}
 */
async function checkCreemTransaction(ctx, out, txn, lastBySubscription) {
  const id = String(txn.id);
  const licenseId = await indexedLicenseId(ctx.snapshot, creemTransactionLink(txn));
  const record = licenseId ? await getEntitlement(ctx.snapshot, licenseId) : null;
  const money = creemMoney(txn);
  if (money) {
    out.money.push({ ...money, licenseId, plan: planFromProductId(txn._product, ctx.env) || (record && record.plan) || null });
  }
  out.covered.push(`creem:charge_without_licence:${id}`, `creem:reversal_state:${id}`);
  if (!licenseId) {
    if (oneOffWithoutLicence(txn, ctx)) {
      out.findings.push(finding({ provider: "creem", subject: id }, "charge_without_licence", "money", null, { providerStatus: String(txn.status) }));
    }
    return;
  }
  const event = creemReversalEvent(txn, ctx.now);
  if (!event || !record || !reversalCouldMatter(record, txn, lastBySubscription)) {
    return;
  }
  const mapped = mapCreemEvent(event, ctx.env);
  if (!mapped.handled) {
    return;
  }
  absorb(out, await evaluate(ctx, {
    provider: "creem",
    check: "reversal_state",
    missingCheck: "charge_without_licence",
    subject: id,
    update: mapped.update,
    providerStatus: String(txn.status),
    wantsLicence: () => false
  }));
}

/**
 * Subscriptions the ledger holds open that the provider's complete list does
 * not name at all: a subscription the provider has no record of, or one the
 * ledger filed under the wrong id. Only subscriptions D1 indexes are seen; a
 * record last written before the D1 ledger lives only in KV, which cannot be
 * listed cheaply (docs/68, known gaps).
 * @param {Object} ctx Provider context.
 * @param {Object} out Provider result.
 * @param {string} provider "creem" | "mercadopago".
 * @param {Set<string>} seen Every subscription id the provider listed.
 * @returns {Promise<void>}
 */
async function checkUnknownAtProvider(ctx, out, provider, seen) {
  const prefix = subscriptionKey(provider, "");
  const result = await ctx.env.DB
    .prepare("SELECT key, value FROM ledger_kv WHERE key >= ?1 AND key < ?2 AND value IS NOT NULL AND (expires_at IS NULL OR expires_at > ?3)")
    .bind(prefix, `${prefix.slice(0, -1)};`, ctx.now)
    .all();
  const local = ((result && result.results) || []).map((row) => ({ subscriptionId: row.key.slice(prefix.length), licenseId: String(row.value) }));
  out.stats.localSubscriptions = local.length;
  out.covered.push(...local.map((l) => `${provider}:unknown_at_provider:${l.subscriptionId}`));
  out.covered.push(...[...seen].map((id) => `${provider}:unknown_at_provider:${id}`));
  const unseen = local.filter((l) => !seen.has(l.subscriptionId));
  await ctx.snapshot.prefetch(unseen.flatMap((l) => licenseFamilyKeys(l.licenseId)));
  for (const l of unseen) {
    const record = await getEntitlement(ctx.snapshot, l.licenseId);
    if (!isOpenSubscription(record) || record.subscriptionId !== l.subscriptionId) {
      continue;
    }
    const ours = customerView(record, ctx.now);
    out.findings.push(finding({ provider, subject: l.subscriptionId }, "unknown_at_provider", ours.answer === "pro" ? "access" : "state", l.licenseId, { ours }));
  }
}

/**
 * Creem: every subscription replayed, every transaction's money recorded
 * and its reversal checked, and the ledger's open subscriptions looked for.
 * @param {Object} ctx Provider context.
 * @returns {Promise<Object>} Provider result.
 */
async function reconcileCreem(ctx) {
  const out = providerResult("creem");
  const subs = await listCreemSubscriptions(ctx);
  noteList(out, "subscriptions", subs);
  const txns = await readCreemTransactions(ctx);
  noteList(out, "transactions", txns);
  const all = subs.items.map((sub) => ({ sub, subject: creemSubscriptionSubject(sub, ctx.env, ctx.now) }));
  // One out of scope (another product, a test-mode object on a live worker)
  // settles whatever was found about it before: it is not ours to report.
  out.covered.push(...all.filter((p) => !p.subject).flatMap((p) => outOfScope("creem", p.sub.id)));
  const pairs = all.filter((p) => p.subject);
  await prefetchFor(ctx, [...pairs.map((p) => p.subject.update), ...txns.items.map(creemTransactionLink)]);
  for (const { sub, subject } of pairs) {
    const result = await evaluate(ctx, subject);
    absorb(out, result);
    out.covered.push(`creem:period_overhang:${sub.id}`);
    const overhang = creemPeriodOverhang(sub, result.record, result.licenseId, ctx.now);
    if (overhang) {
      out.findings.push(overhang);
    }
  }
  const lastBySubscription = new Map(subs.items
    .map((s) => [idText(s.id), idText(s.last_transaction_id) || idText(s.last_transaction)])
    .filter(([sub, txn]) => sub && txn));
  for (const txn of txns.items) {
    await checkCreemTransaction(ctx, out, txn, lastBySubscription);
  }
  if (subs.complete && (creemKeyMode(ctx.env) === "live" || creemTestModeAllowed(ctx.env))) {
    await checkUnknownAtProvider(ctx, out, "creem", new Set(subs.items.map((s) => String(s.id))));
  }
  return out;
}

/** Where the next read of Mercado Pago payments starts, or null on the first run. */
async function readCursor(db) {
  const row = await db.prepare("SELECT value FROM reconcile_state WHERE key = ?1").bind(MP_CURSOR_KEY).first();
  const n = row ? Number(row.value) : NaN;
  return Number.isFinite(n) ? n : null;
}

/**
 * Where the next read starts: a complete read ends at now, less a day of
 * overlap for payments updated while it ran; a read stopped by its cap ends
 * at the last update it saw, with no overlap, so a busy day cannot pin it.
 * @param {{items: Object[], complete: boolean}} list What was read, oldest update first.
 * @param {number} since Where it started.
 * @param {number} now Unix seconds.
 * @returns {number} Unix seconds.
 */
export function nextPaymentCursor(list, since, now) {
  if (list.complete) {
    return now - MP_OVERLAP_SECONDS;
  }
  const last = list.items.length ? isoToUnixSeconds(list.items[list.items.length - 1].date_last_updated) : null;
  return Number.isFinite(last) && last > since ? last : since;
}

/**
 * Payments with an open finding that this run's window did not read: each
 * read by id, so a finding is settled even after its payment stops changing.
 * @param {Object} ctx Provider context.
 * @param {Set<string>} have Payment ids already read.
 * @returns {Promise<Object[]>} Payments.
 */
async function refetchOpenPayments(ctx, have) {
  const result = await ctx.env.DB
    .prepare(
      `SELECT DISTINCT subject FROM reconcile_findings WHERE provider = 'mercadopago'
       AND check_name IN ('payment_state', 'payment_missing_licence') AND resolved_at IS NULL`
    )
    .all();
  const ids = ((result && result.results) || []).map((r) => String(r.subject))
    .filter((id) => !have.has(id) && /^[0-9]+$/.test(id))
    .slice(0, RECONCILE_MAX_REFETCH);
  const out = [];
  for (const id of ids) {
    const answer = await getJson(ctx, `${MP_API_BASE}/v1/payments/${id}`, { authorization: `Bearer ${mercadoPagoToken(ctx.env)}` });
    if (answer.ok) {
      out.push(answer.body);
    }
  }
  return out;
}

/** Payer id to preapproval id, for payers with exactly one subscription: the revenue row's link for a charge that names none. */
function soleSubscriptionByPayer(preapprovals) {
  const seen = new Map();
  for (const p of preapprovals) {
    const payer = idText(p.payer_id);
    if (payer) {
      seen.set(payer, seen.has(payer) ? null : String(p.id));
    }
  }
  return seen;
}

/**
 * The revenue observation of one Mercado Pago payment.
 * @param {Object} out Provider result.
 * @param {Object} payment Payment.
 * @param {Object|null} subject Its subject, when its webhook would have been applied.
 * @param {{licenseId: string|null, record: Object|null}} found What the replay found.
 * @param {Map<string, string|null>} byPayer `soleSubscriptionByPayer`.
 * @param {Object} ctx Provider context.
 * @returns {Promise<void>}
 */
async function recordMercadoPagoMoney(out, payment, subject, found, byPayer, ctx) {
  let subscriptionId = subject ? subject.update.subscriptionId : null;
  let licenseId = found.licenseId;
  if (!subscriptionId && String(payment.operation_type) === "recurring_payment") {
    subscriptionId = byPayer.get(idText(payment.payer && payment.payer.id) || "") || null;
    licenseId = licenseId || (subscriptionId ? await ctx.snapshot.get(subscriptionKey("mercadopago", subscriptionId)) : null);
  }
  const money = mercadoPagoMoney(payment, { subscriptionId });
  if (money) {
    out.money.push({ ...money, licenseId: licenseId || null, plan: (found.record && found.record.plan) || null });
  }
}

/**
 * Mercado Pago: every subscription replayed, the payments updated since the
 * last read replayed and their money recorded, open payment findings
 * re-read, and the ledger's open subscriptions looked for.
 * @param {Object} ctx Provider context.
 * @returns {Promise<Object>} Provider result.
 */
async function reconcileMercadoPago(ctx) {
  const out = providerResult("mercadopago");
  const preapprovals = await listMercadoPagoPreapprovals(ctx);
  noteList(out, "subscriptions", preapprovals);
  const stored = await readCursor(ctx.env.DB);
  const floor = ctx.now - MP_FIRST_LOOKBACK_SECONDS;
  const since = Math.max(stored === null ? floor : stored, floor);
  const window = await listMercadoPagoPayments(ctx, since);
  noteList(out, "payments", window);
  const payments = [...window.items, ...(await refetchOpenPayments(ctx, new Set(window.items.map((p) => String(p.id)))))];
  const preAll = preapprovals.items.map((p) => ({ p, subject: mercadoPagoPreapprovalSubject(p, ctx.env) }));
  out.covered.push(...preAll.filter((x) => !x.subject).flatMap((x) => outOfScope("mercadopago", x.p.id)));
  const preSubjects = preAll.map((x) => x.subject).filter(Boolean);
  const paySubjects = payments.map((payment) => ({ payment, subject: mercadoPagoPaymentSubject(payment, ctx.env) }));
  await prefetchFor(ctx, [...preSubjects, ...paySubjects.map((p) => p.subject).filter(Boolean)].map((s) => s.update));
  for (const subject of preSubjects) {
    absorb(out, await evaluate(ctx, subject));
  }
  const byPayer = soleSubscriptionByPayer(preapprovals.items);
  for (const { payment, subject } of paySubjects) {
    const found = subject ? await evaluate(ctx, subject) : { findings: [], covered: [], licenseId: null, record: null };
    if (subject) {
      absorb(out, found);
    }
    await recordMercadoPagoMoney(out, payment, subject, found, byPayer, ctx);
  }
  if (preapprovals.complete) {
    await checkUnknownAtProvider(ctx, out, "mercadopago", new Set(preapprovals.items.map((p) => String(p.id))));
  }
  out.cursor = { key: MP_CURSOR_KEY, value: nextPaymentCursor(window, since, ctx.now) };
  return out;
}

/** The providers with credentials, each with its routine. */
function configuredProviders(env) {
  const out = [];
  if (creemKey(env)) {
    out.push({ name: "creem", run: reconcileCreem });
  }
  if (mercadoPagoToken(env)) {
    out.push({ name: "mercadopago", run: reconcileMercadoPago });
  }
  return out;
}

/**
 * Run one provider's routine with its share of the budget. A routine that
 * throws (D1 refusing, the KV budget spent) is reported as failed and
 * contributes nothing: half a provider's findings, with the coverage that
 * would resolve the rest, is worse than none.
 * @returns {Promise<Object>} Provider result, with `failed`.
 */
async function runProvider(base, provider, share) {
  const ctx = { ...base, budget: { left: share, used: 0 } };
  try {
    const out = await provider.run(ctx);
    out.stats.requests = ctx.budget.used;
    return out;
  } catch (error) {
    const out = providerResult(provider.name);
    out.failed = true;
    out.stats.requests = ctx.budget.used;
    out.errors.push({ provider: provider.name, list: "run", reason: (error && error.reason) || "run_failed" });
    console.error("reconcile provider failed", provider.name, error && error.message);
    return out;
  }
}

/**
 * Write the revenue rows the run observed. Never throws: the findings are
 * written either way, and a failure here is an error of the run.
 * @returns {Promise<{inserted: number, error: string|null}>}
 */
async function writeRevenue(db, results, now) {
  try {
    let inserted = 0;
    for (const r of results) {
      if (!r.money.length) {
        continue;
      }
      const recorded = await recordedRefunds(db, r.provider, r.money.map((o) => o.charge.provider_ref));
      inserted += await insertRevenueRows(db, rowsFromObservations(r.money, recorded, now));
    }
    return { inserted, error: null };
  } catch (error) {
    console.error("revenue rows not written", error && error.message);
    return { inserted: 0, error: "revenue_write_failed" };
  }
}

/** Findings of every provider, one per id. */
function uniqueFindings(results) {
  const byId = new Map();
  for (const r of results) {
    for (const f of r.findings) {
      byId.set(f.id, f);
    }
  }
  return [...byId.values()];
}

/** Whether a provider's run read nothing at all: it threw, or every list it asked for failed before its first page. */
function readNothing(r) {
  const lists = Object.values(r.lists);
  return Boolean(r.failed) || (lists.length > 0 && lists.every((l) => !l.complete && l.items === 0));
}

/** The status a run ends with: failed when no provider could be read, partial when anything was left unread. */
function runStatus(results, errors) {
  if (results.length && results.every(readNothing)) {
    return "failed";
  }
  const whole = results.every((r) => Object.values(r.lists).every((l) => l.complete));
  return whole && !errors.length ? "ok" : "partial";
}

/** The statement that records new findings and refreshes the ones still open. */
function upsertFindings(db, findings, now) {
  return db.prepare(
    `INSERT INTO reconcile_findings
       (id, provider, check_name, subject, license_id, severity, detail, first_seen_at, last_seen_at, seen_count, resolved_at)
     SELECT json_extract(value, '$.id'), json_extract(value, '$.provider'), json_extract(value, '$.check'),
            json_extract(value, '$.subject'), json_extract(value, '$.licenseId'), json_extract(value, '$.severity'),
            json_extract(value, '$.detail'), ?2, ?2, 1, NULL
     FROM json_each(?1) WHERE true
     ON CONFLICT(id) DO UPDATE SET
       license_id = excluded.license_id,
       severity = excluded.severity,
       detail = excluded.detail,
       first_seen_at = CASE WHEN reconcile_findings.resolved_at IS NULL THEN reconcile_findings.first_seen_at ELSE excluded.first_seen_at END,
       seen_count = CASE WHEN reconcile_findings.resolved_at IS NULL THEN reconcile_findings.seen_count + 1 ELSE 1 END,
       acknowledged_at = CASE WHEN reconcile_findings.resolved_at IS NULL THEN reconcile_findings.acknowledged_at ELSE NULL END,
       acknowledged_by = CASE WHEN reconcile_findings.resolved_at IS NULL THEN reconcile_findings.acknowledged_by ELSE NULL END,
       last_seen_at = excluded.last_seen_at,
       resolved_at = NULL`
  ).bind(JSON.stringify(findings), now);
}

/** The statement that resolves open findings this run covered and did not find. */
function resolveFindings(db, ids, now) {
  return db.prepare(
    "UPDATE reconcile_findings SET resolved_at = ?2 WHERE resolved_at IS NULL AND id IN (SELECT value FROM json_each(?1))"
  ).bind(JSON.stringify(ids), now);
}

/**
 * Record what a run found and how far it got, in one batch (one D1 query,
 * one transaction): the findings, their resolution, the run's row and the
 * payments cursor stand or fall together.
 * @returns {Promise<{findings: number, resolved: number}>}
 */
async function persist(db, run, results, extra, now) {
  const counted = results.filter((r) => !r.failed);
  const findings = uniqueFindings(counted);
  const found = new Set(findings.map((f) => f.id));
  const settle = [...new Set(counted.flatMap((r) => r.covered))].filter((id) => !found.has(id));
  const errors = [...results.flatMap((r) => r.errors), ...extra.errors];
  const status = runStatus(results, errors);
  const stats = {
    providers: Object.fromEntries(results.map((r) => [r.provider, { lists: r.lists, ...r.stats, findings: r.findings.length }])),
    revenueRowsInserted: extra.inserted,
    findings: findings.length
  };
  const statements = [
    upsertFindings(db, findings, now),
    resolveFindings(db, settle, now),
    db.prepare("UPDATE reconcile_runs SET finished_at = ?2, status = ?3, stats = ?4, errors = ?5 WHERE id = ?1")
      .bind(run.id, now, status, JSON.stringify(stats), JSON.stringify(errors))
  ];
  for (const r of counted) {
    if (r.cursor) {
      statements.push(db.prepare(
        `INSERT INTO reconcile_state (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).bind(r.cursor.key, String(r.cursor.value), now));
    }
  }
  const outcome = await db.batch(statements);
  const resolved = Number(outcome[1] && outcome[1].meta && outcome[1].meta.changes) || 0;
  return { status, stats, errors, findings, resolved };
}

/**
 * Whether the legacy KV namespace still holds any license: when it holds
 * none, nothing is read from it. One list operation; when it cannot be
 * asked, it is assumed to hold some.
 * @param {Object} env Worker env bindings.
 * @returns {Promise<Object|null>} The namespace, or null.
 */
async function legacyNamespace(env) {
  const kv = env.ENTITLEMENTS;
  if (!kv || typeof kv.get !== "function") {
    return null;
  }
  if (typeof kv.list !== "function") {
    return kv;
  }
  try {
    const page = await kv.list({ prefix: "lic:", limit: 1 });
    return page && Array.isArray(page.keys) && page.keys.length === 0 ? null : kv;
  } catch {
    return kv;
  }
}

/**
 * Run the reconciliation once.
 * @param {Object} env Worker env bindings.
 * @param {{now?: number, trigger?: string, fetchImpl?: function, timeoutMs?: number, maxRequests?: number, maxKvReads?: number}} [options]
 *   Injectables: the clock, what started it ("cron" or "admin"), fetch and its deadline, and the budgets.
 * @returns {Promise<Object>} `{ok, runId, status, stats, errors, findings, resolved}` or `{ok: false, reason}`.
 */
export async function runReconciliation(env, options) {
  const opts = options || {};
  const now = nowSec(opts.now);
  if (!ledgerEnabled(env)) {
    return { ok: false, reason: "accounts_not_configured" };
  }
  const providers = configuredProviders(env);
  if (!providers.length) {
    return { ok: false, reason: "no_provider_configured" };
  }
  await ensureSchema(env.DB);
  const guarded = await ensureRevenueGuards(env.DB);
  const run = { id: mintId("rec"), trigger: opts.trigger === "admin" ? "admin" : "cron" };
  await env.DB.prepare("INSERT INTO reconcile_runs (id, started_by, started_at, status) VALUES (?1, ?2, ?3, 'running')")
    .bind(run.id, run.trigger, now).run();
  const kvBudget = { kvLeft: Number.isFinite(opts.maxKvReads) ? opts.maxKvReads : RECONCILE_MAX_KV_READS };
  const base = {
    env,
    now,
    options: { fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs },
    idSecret: licenseIdSecret(env),
    snapshot: createSnapshot(env.DB, countedKv(await legacyNamespace(env), kvBudget), now)
  };
  const total = Number.isFinite(opts.maxRequests) ? opts.maxRequests : RECONCILE_MAX_REQUESTS;
  const results = [];
  for (const provider of providers) {
    results.push(await runProvider(base, provider, Math.floor(total / providers.length)));
  }
  const revenue = await writeRevenue(env.DB, results.filter((r) => !r.failed), now);
  const errors = revenue.error ? [{ provider: null, list: "revenue", reason: revenue.error }] : [];
  if (!guarded) {
    errors.push({ provider: null, list: "revenue", reason: "append_only_guard_missing" });
  }
  const outcome = await persist(env.DB, run, results, { inserted: revenue.inserted, errors }, now);
  console.log("reconcile finished", outcome.status, outcome.findings.length, "findings", outcome.resolved, "resolved");
  return { ok: true, runId: run.id, ...outcome, findings: outcome.findings.length };
}

/**
 * What `/v1/health?probe=1` reports about the reconciliation, in one D1
 * statement: "skipped" with no provider credentials, "pending" before the
 * first run, "failing" when the last finished run failed, "stale" when none
 * has finished in `RECONCILE_STALE_SECONDS`, "mismatch" when a confirmed
 * finding is open and not acknowledged, and "ok". Throws as the D1 read it
 * is; the probe reports a missing table as "unknown". Every part of it is
 * answered from an index (test/reconcile.test.mjs reads its query plan): the
 * probe runs once a minute, and D1 bills the rows a query reads.
 * @param {Object} env Worker env bindings.
 * @param {number} now Unix seconds.
 * @returns {Promise<{state: string, confirmed: number}>}
 */
export async function reconcileHealth(env, now) {
  if (!configuredProviders(env).length) {
    return { state: "skipped", confirmed: 0 };
  }
  const row = await env.DB.prepare(
    `SELECT (SELECT MAX(started_at) FROM reconcile_runs) AS started,
            (SELECT MAX(finished_at) FROM reconcile_runs) AS finished,
            (SELECT status FROM reconcile_runs WHERE finished_at = (SELECT MAX(finished_at) FROM reconcile_runs) LIMIT 1) AS status,
            (SELECT COUNT(*) FROM reconcile_findings
              WHERE resolved_at IS NULL AND acknowledged_at IS NULL AND first_seen_at <= ?1) AS confirmed`
  ).bind(now - RECONCILE_CONFIRM_SECONDS).first();
  const confirmed = Number(row && row.confirmed) || 0;
  return { state: healthState(row, confirmed, now), confirmed };
}

/** The state `reconcileHealth` reports, from its row. */
function healthState(row, confirmed, now) {
  if (!row || row.started === null || row.started === undefined) {
    return "pending";
  }
  if (confirmed > 0) {
    return "mismatch";
  }
  const unfinished = row.finished === null || row.finished === undefined;
  const last = Number(unfinished ? row.started : row.finished);
  if (now - last >= RECONCILE_STALE_SECONDS) {
    return "stale";
  }
  if (unfinished) {
    return "pending";
  }
  return row.status === "failed" ? "failing" : "ok";
}
