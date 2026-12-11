/**
 * Revenue from the server (VG-151) and the reconciliation's admin routes.
 *
 *   GET  /v1/admin/revenue            the report below
 *   GET  /v1/admin/reconcile          the latest runs and the open findings
 *   POST /v1/admin/reconcile          run the reconciliation now
 *   POST /v1/admin/reconcile/ack      acknowledge one open finding
 *
 * Every number in the report comes from `revenue_events` (written by the
 * reconciliation from the providers' own transaction lists, revenue.js), the
 * trial grants and the license links. Nothing here reads the `events` table,
 * which the browser writes: `pro_paid_first` there is a claim anybody with a
 * console can make, and test/revenue.test.mjs posts 440 of them to prove the
 * report does not move.
 *
 * What the report says, and the statistics behind it:
 *   - money per currency and UTC month, in minor units: gross charges (what
 *     the customer paid, tax included), the tax inside them where the
 *     provider states it (Creem does; Mercado Pago's payment does not),
 *     refunds, chargebacks and net, each on the day the money moved (cash
 *     basis: a refund this month of a charge from last month is this
 *     month's). Currencies are never added together and never converted: a
 *     rate would be a guess dated by whoever chose it.
 *   - the refund rate by count (charges with any money back, of charges),
 *     with a 95% Wilson score interval, and by amount.
 *   - trial-to-paid by weekly cohort (ISO week, UTC, of the trial's start):
 *     a trial converted if a charge on a license linked to its account was
 *     taken within `TRIAL_WINDOW_DAYS` of the start and not all given back.
 *     Only trials whose window has closed count (right-censoring: an open
 *     window can still convert, so counting it would bias the rate down);
 *     the rest are shown as pending. Per trial-length arm as well, with the
 *     difference to the first arm (Newcombe interval, two-proportion z-test).
 *   - monthly churn: of customers paid up at a month's start, those no
 *     longer paid up at its end, with `CHURN_GRACE_DAYS` of grace for a
 *     renewal retried late. A charge covers from when it was taken to its
 *     period end (the provider's, or one plan interval), unless all of its
 *     money went back. Only months whose end plus the grace is past count.
 */

"use strict";

import { ensureSchema, hitRateLimit, nowSec } from "./db.js";
import { TRIAL_ARMS, trialArmFromSource } from "./grants.js";
import { periodEndForPlan } from "./license.js";
import { reconcileHealth, RECONCILE_CONFIRM_SECONDS, runReconciliation } from "./reconcile.js";
import { minorExponent } from "./revenue.js";
import { compareRates, wilson } from "./stats.js";

/** Days after a trial starts within which a charge counts as its conversion. */
export const TRIAL_WINDOW_DAYS = 28;

/** Days after a period ends within which a renewal still counts as on time. */
export const CHURN_GRACE_DAYS = 7;

/** Admin-started runs allowed per hour: each spends provider requests. */
export const RECONCILE_ADMIN_RUNS_PER_HOUR = 6;

/** Months and weeks a report may ask for. */
const MAX_MONTHS = 36;
const MAX_WEEKS = 52;

/** Rows read at most per report; past it the report says it is truncated. */
const MAX_ROWS = 50000;

/**
 * Trial grants read at most for the trial-to-paid cohorts. The money query had
 * its cap and this one, beside it in the same batch, had none: it grows with
 * every trial ever started inside the asked weeks, and a batch whose result
 * passes D1's 50 MB fails whole (Workers/D1 audit of 2026-12-08, P2). Past the
 * cap the report drops the newest ISO week that was cut, so no cohort is shown
 * from part of its trials, and says where coverage ends.
 */
export const MAX_COHORT_ROWS = 50000;

/** Open findings listed at most. */
const MAX_FINDINGS = 200;

/**
 * A whole number from a query parameter, clamped, or the default.
 * @param {string|null} raw Parameter.
 * @param {number} fallback Default.
 * @param {number} max Largest allowed.
 * @returns {number}
 */
function countParam(raw, fallback, max) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : fallback;
}

/** Midnight UTC on the first of the month `back` months before the one holding `at`. */
function monthStart(at, back) {
  const d = new Date(at * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1) / 1000;
}

/** `YYYY-MM` of a moment, UTC. */
function monthKey(at) {
  return new Date(at * 1000).toISOString().slice(0, 7);
}

/**
 * The ISO 8601 week a moment falls in, UTC: its key and its Monday.
 * @param {number} at Unix seconds.
 * @returns {{key: string, start: number}}
 */
export function isoWeek(at) {
  const d = new Date(at * 1000);
  const weekday = (d.getUTCDay() + 6) % 7;
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - weekday) / 1000;
  // The week belongs to the year its Thursday is in.
  const year = new Date((monday + 3 * 86400) * 1000).getUTCFullYear();
  const jan4 = Date.UTC(year, 0, 4) / 1000;
  const firstMonday = jan4 - ((new Date(jan4 * 1000).getUTCDay() + 6) % 7) * 86400;
  const week = Math.round((monday - firstMonday) / (7 * 86400)) + 1;
  return { key: `${year}-W${String(week).padStart(2, "0")}`, start: monday };
}

/** A rate with its 95% Wilson interval, as the report writes it. */
function rate(k, n) {
  const w = wilson(k, n);
  return { k, n, rate: w.rate, low: w.lo, high: w.hi };
}

/** Who a revenue row belongs to: the license, else the subscription, else the charge itself. */
function customerOf(row) {
  if (row.license_id) {
    return `lic:${row.license_id}`;
  }
  return row.subscription_id ? `sub:${row.provider}:${row.subscription_id}` : `ref:${row.provider}:${row.provider_ref}`;
}

/**
 * Net money of each charge (`provider:ref`): its charge less everything that
 * went back on it.
 * @param {Object[]} rows Revenue rows.
 * @returns {Map<string, number>}
 */
function netByCharge(rows) {
  const net = new Map();
  for (const row of rows) {
    const key = `${row.provider}:${row.provider_ref}`;
    net.set(key, (net.get(key) || 0) + Number(row.amount_minor));
  }
  return net;
}

/**
 * Money per currency and month, and the refund rate, for the months asked.
 * @param {Object[]} rows Revenue rows.
 * @param {Map<string, number>} net `netByCharge`.
 * @param {number} from First month's start.
 * @returns {Object} Per currency.
 */
export function moneyByCurrency(rows, net, from) {
  const out = {};
  for (const row of rows) {
    if (row.occurred_at < from) {
      continue;
    }
    const c = (out[row.currency] = out[row.currency] || { exponent: minorExponent(row.currency), months: {}, charges: [], gross: 0, refunds: 0, chargebacks: 0 });
    const m = (c.months[monthKey(row.occurred_at)] = c.months[monthKey(row.occurred_at)] || { gross: 0, tax: 0, refunds: 0, chargebacks: 0, net: 0, charges: 0, payers: new Set() });
    const amount = Number(row.amount_minor);
    m.net += amount;
    if (row.kind === "charge") {
      m.gross += amount;
      m.tax += Number(row.tax_minor) || 0;
      m.charges += 1;
      m.payers.add(customerOf(row));
      c.charges.push(`${row.provider}:${row.provider_ref}`);
    } else {
      m[row.kind === "refund" ? "refunds" : "chargebacks"] += amount;
    }
  }
  return Object.fromEntries(Object.entries(out).map(([currency, c]) => [currency, summarizeCurrency(c, net, rows)]));
}

/** One currency's months as rows, its totals, and its refund rates. */
function summarizeCurrency(c, net, rows) {
  const months = Object.keys(c.months).sort().map((month) => {
    const m = c.months[month];
    return { month, gross: m.gross, tax: m.tax, refunds: m.refunds, chargebacks: m.chargebacks, net: m.net, charges: m.charges, payingCustomers: m.payers.size };
  });
  const totals = months.reduce((t, m) => ({
    gross: t.gross + m.gross, tax: t.tax + m.tax, refunds: t.refunds + m.refunds, chargebacks: t.chargebacks + m.chargebacks, net: t.net + m.net
  }), { gross: 0, tax: 0, refunds: 0, chargebacks: 0, net: 0 });
  const charged = new Map(rows.filter((r) => r.kind === "charge").map((r) => [`${r.provider}:${r.provider_ref}`, Number(r.amount_minor)]));
  const reversed = c.charges.filter((key) => net.get(key) < charged.get(key)).length;
  return {
    exponent: c.exponent,
    months,
    totals,
    refundRate: rate(reversed, c.charges.length),
    refundedShareOfGross: totals.gross > 0 ? -(totals.refunds + totals.chargebacks) / totals.gross : null
  };
}

/**
 * Coverage intervals per customer: from each charge to its period end (the
 * provider's, else one plan interval), for every charge with money left.
 * @param {Object[]} rows Revenue rows.
 * @param {Map<string, number>} net `netByCharge`.
 * @returns {Map<string, Array<[number, number]>>}
 */
export function coverageByCustomer(rows, net) {
  const out = new Map();
  for (const row of rows) {
    if (row.kind !== "charge" || !(net.get(`${row.provider}:${row.provider_ref}`) > 0)) {
      continue;
    }
    const start = Number(row.occurred_at);
    const own = Number(row.period_end);
    const end = Number.isFinite(own) && own > start ? own : periodEndForPlan(row.plan || "pro_monthly", start);
    const key = customerOf(row);
    out.set(key, [...(out.get(key) || []), [start, end]]);
  }
  return out;
}

/** Whether intervals cover an instant, a period end counting until the grace is over. */
function covers(intervals, at) {
  const grace = CHURN_GRACE_DAYS * 86400;
  return intervals.some(([start, end]) => start <= at && at <= end + grace);
}

/**
 * Monthly churn over complete months.
 * @param {Map<string, Array<[number, number]>>} coverage `coverageByCustomer`.
 * @param {number} months How many months back.
 * @param {number} now Unix seconds.
 * @returns {Object[]} One row per month, oldest first.
 */
export function churnByMonth(coverage, months, now) {
  const out = [];
  for (let back = months - 1; back >= 0; back -= 1) {
    const start = monthStart(now, back);
    const end = monthStart(now, back - 1);
    const complete = end + CHURN_GRACE_DAYS * 86400 <= now;
    let active = 0;
    let lost = 0;
    let gained = 0;
    for (const intervals of coverage.values()) {
      const atStart = covers(intervals, start);
      const atEnd = covers(intervals, end);
      active += atStart ? 1 : 0;
      lost += atStart && !atEnd ? 1 : 0;
      gained += !atStart && intervals.some(([s]) => s >= start && s < end) ? 1 : 0;
    }
    out.push({ month: monthKey(start), complete, activeAtStart: active, newPaying: gained, churned: complete ? rate(lost, active) : null });
  }
  return out;
}

/**
 * Trial-to-paid by weekly cohort and by arm.
 * @param {Object[]} trials `{account_id, starts_at, source}`.
 * @param {Map<string, string[]>} licensesByAccount License ids per account.
 * @param {Map<string, number[]>} chargesByLicense Times of charges with money left, per license.
 * @param {number} now Unix seconds.
 * @returns {Object} Cohorts, overall, arms.
 */
export function trialToPaid(trials, licensesByAccount, chargesByLicense, now) {
  const window = TRIAL_WINDOW_DAYS * 86400;
  const cohorts = new Map();
  const arms = new Map();
  const tally = (map, key, extra) => {
    const t = map.get(key) || { ...extra, trials: 0, evaluable: 0, converted: 0, convertedSoFar: 0 };
    map.set(key, t);
    return t;
  };
  for (const trial of trials) {
    const start = Number(trial.starts_at);
    const charges = (licensesByAccount.get(trial.account_id) || []).flatMap((id) => chargesByLicense.get(id) || []);
    const converted = charges.some((at) => at >= start && at <= start + window);
    const closed = start + window <= now;
    const week = isoWeek(start);
    const arm = trialArmFromSource(trial.source) || "none";
    for (const t of [tally(cohorts, week.key, { week: week.key, weekStart: week.start }), tally(arms, arm, { arm })]) {
      t.trials += 1;
      t.evaluable += closed ? 1 : 0;
      t.converted += closed && converted ? 1 : 0;
      t.convertedSoFar += converted ? 1 : 0;
    }
  }
  const shape = (t) => ({ ...t, pending: t.trials - t.evaluable, conversion: rate(t.converted, t.evaluable) });
  const byArm = [...arms.values()].map(shape);
  const control = byArm.find((a) => a.arm === TRIAL_ARMS[0].id);
  return {
    windowDays: TRIAL_WINDOW_DAYS,
    cohorts: [...cohorts.values()].sort((a, b) => a.weekStart - b.weekStart).map(shape),
    overall: rate(byArm.reduce((n, a) => n + a.converted, 0), byArm.reduce((n, a) => n + a.evaluable, 0)),
    arms: byArm.map((a) => ({
      ...a,
      versusControl: control && a !== control && a.arm !== "none"
        ? compareRates(control.converted, control.evaluable, a.converted, a.evaluable)
        : null
    }))
  };
}

/**
 * Trial-to-paid from at most `cap` trial grants, read oldest first. When more
 * were there, the ISO week the cap cut through is dropped whole, with every
 * week after it: a cohort counted from part of its trials would show a rate
 * that is nobody's. `coveredUntil` is that week's start.
 * @param {Array<Object>} rows Up to cap + 1 grants, by starts_at.
 * @returns {Object} trialToPaid, with `truncated` and `coveredUntil`.
 */
function cappedTrialToPaid(rows, cap, licensesByAccount, chargesByLicense, now) {
  if (rows.length <= cap) {
    return { ...trialToPaid(rows, licensesByAccount, chargesByLicense, now), truncated: false, coveredUntil: null };
  }
  const coveredUntil = isoWeek(Number(rows[cap].starts_at)).start;
  const kept = rows.slice(0, cap).filter((r) => Number(r.starts_at) < coveredUntil);
  return { ...trialToPaid(kept, licensesByAccount, chargesByLicense, now), truncated: true, coveredUntil };
}

/** Each trial account's licenses, from the license_links rows. */
function licensesByAccountOf(links) {
  const byAccount = new Map();
  for (const l of links) {
    byAccount.set(l.account_id, [...(byAccount.get(l.account_id) || []), l.license_id]);
  }
  return byAccount;
}

/** Each license's charges that were not refunded away, as their times. */
function paidChargesByLicense(rows, net) {
  const byLicense = new Map();
  for (const row of rows) {
    if (row.kind === "charge" && row.license_id && net.get(`${row.provider}:${row.provider_ref}`) > 0) {
      byLicense.set(row.license_id, [...(byLicense.get(row.license_id) || []), Number(row.occurred_at)]);
    }
  }
  return byLicense;
}

/**
 * Build the report.
 * @param {Object} db D1 binding.
 * @param {{mode: string, months: number, weeks: number, now: number}} ask What was asked.
 * @param {Object} env Worker env bindings.
 * @returns {Promise<Object>} Report.
 */
export async function buildRevenueReport(db, ask, env, { maxCohortRows = MAX_COHORT_ROWS } = {}) {
  const { mode, months, weeks, now } = ask;
  const from = monthStart(now, months - 1);
  const cohortFrom = isoWeek(now).start - (weeks - 1) * 7 * 86400;
  // A year before the first month, so a yearly charge still covering it is seen.
  const readFrom = Math.min(from, cohortFrom) - 366 * 86400;
  const [money, trials, links, lastRun, open] = await db.batch([
    db.prepare(
      `SELECT provider, kind, provider_ref, license_id, subscription_id, plan, currency, amount_minor, occurred_at, period_end
       FROM revenue_events WHERE mode = ?1 AND occurred_at >= ?2 ORDER BY occurred_at LIMIT ?3`
    ).bind(mode, readFrom, MAX_ROWS + 1),
    db.prepare(
      "SELECT account_id, starts_at, source FROM grants WHERE kind = 'trial' AND starts_at >= ?1 ORDER BY starts_at, account_id LIMIT ?2"
    ).bind(cohortFrom, maxCohortRows + 1),
    db.prepare(
      `SELECT license_id, account_id FROM license_links
       WHERE account_id IN (SELECT account_id FROM grants WHERE kind = 'trial' AND starts_at >= ?1 ORDER BY starts_at, account_id LIMIT ?2)`
    ).bind(cohortFrom, maxCohortRows),
    db.prepare("SELECT id, started_by, started_at, finished_at, status, stats, errors FROM reconcile_runs ORDER BY started_at DESC LIMIT 1"),
    db.prepare("SELECT severity, COUNT(*) AS n FROM reconcile_findings WHERE resolved_at IS NULL GROUP BY severity")
  ]);
  const rows = (money.results || []).slice(0, MAX_ROWS);
  const net = netByCharge(rows);
  const licensesByAccount = licensesByAccountOf(links.results || []);
  const chargesByLicense = paidChargesByLicense(rows, net);
  const health = await reconcileHealth(env, now);
  return {
    mode,
    asOf: now,
    from,
    source: "revenue_events: the providers' own transaction lists, read by the daily reconciliation. Browser events are never read.",
    truncated: (money.results || []).length > MAX_ROWS,
    unattributedCharges: rows.filter((r) => r.kind === "charge" && r.occurred_at >= from && !r.license_id).length,
    currencies: moneyByCurrency(rows, net, from),
    churn: churnByMonth(coverageByCustomer(rows, net), months, now),
    trialToPaid: cappedTrialToPaid(trials.results || [], maxCohortRows, licensesByAccount, chargesByLicense, now),
    reconciliation: {
      health: health.state,
      confirmedFindings: health.confirmed,
      openFindings: Object.fromEntries((open.results || []).map((r) => [r.severity, Number(r.n)])),
      lastRun: lastRun.results && lastRun.results[0] ? runView(lastRun.results[0]) : null
    }
  };
}

/** A run row as the routes show it. */
function runView(row) {
  const parse = (text, fallback) => {
    try {
      return JSON.parse(text);
    } catch {
      return fallback;
    }
  };
  return {
    id: row.id,
    startedBy: row.started_by,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    status: row.status,
    stats: parse(row.stats, {}),
    errors: parse(row.errors, [])
  };
}

/** A finding row as the routes show it. */
function findingView(row, now) {
  let detail = {};
  try {
    detail = JSON.parse(row.detail);
  } catch {
    detail = {};
  }
  return {
    id: row.id,
    provider: row.provider,
    check: row.check_name,
    subject: row.subject,
    licenseId: row.license_id,
    severity: row.severity,
    detail,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    seenCount: row.seen_count,
    confirmed: now - row.first_seen_at >= RECONCILE_CONFIRM_SECONDS,
    acknowledgedAt: row.acknowledged_at
  };
}

/** GET /v1/admin/revenue. */
async function handleRevenue(env, url, deps, at) {
  const mode = url.searchParams.get("mode") === "test" ? "test" : "prod";
  const report = await buildRevenueReport(env.DB, {
    mode,
    months: countParam(url.searchParams.get("months"), 12, MAX_MONTHS),
    weeks: countParam(url.searchParams.get("weeks"), 12, MAX_WEEKS),
    now: at
  }, env);
  return deps.json({ ok: true, report }, 200, deps.cors);
}

/** GET /v1/admin/reconcile: the latest runs and every open finding. */
async function handleReconcileList(env, url, deps, at) {
  const limit = countParam(url.searchParams.get("limit"), 10, 50);
  const [runs, findings] = await env.DB.batch([
    env.DB.prepare("SELECT id, started_by, started_at, finished_at, status, stats, errors FROM reconcile_runs ORDER BY started_at DESC LIMIT ?1").bind(limit),
    env.DB.prepare(
      `SELECT * FROM reconcile_findings WHERE resolved_at IS NULL
       ORDER BY CASE severity WHEN 'access' THEN 0 WHEN 'money' THEN 1 ELSE 2 END, first_seen_at LIMIT ?1`
    ).bind(MAX_FINDINGS)
  ]);
  const health = await reconcileHealth(env, at);
  return deps.json({
    ok: true,
    health: health.state,
    confirmed: health.confirmed,
    runs: (runs.results || []).map(runView),
    findings: (findings.results || []).map((row) => findingView(row, at))
  }, 200, deps.cors);
}

/** POST /v1/admin/reconcile: run it now, a few times an hour at most. */
async function handleReconcileRun(env, deps, at) {
  const limited = await hitRateLimit(env.DB, "reconcile:admin", RECONCILE_ADMIN_RUNS_PER_HOUR, 3600, at);
  if (!limited.ok) {
    return deps.json({ ok: false, reason: "rate_limited", retryAfter: limited.retryAfter }, 429, { ...deps.cors, "retry-after": String(limited.retryAfter) });
  }
  const outcome = await runReconciliation(env, { now: at, trigger: "admin", fetchImpl: deps.fetchImpl, timeoutMs: deps.timeoutMs });
  if (!outcome.ok) {
    return deps.json({ ok: false, reason: outcome.reason }, 409, deps.cors);
  }
  return deps.json(outcome, 200, deps.cors);
}

/** POST /v1/admin/reconcile/ack `{id}`: take one open finding out of the alarm until it resolves. */
async function handleReconcileAck(request, env, deps, at, admin) {
  const parsed = await deps.readJsonBody(request);
  if (!parsed.ok) {
    return deps.json({ ok: false, reason: parsed.reason }, 400, deps.cors);
  }
  const id = parsed.body && typeof parsed.body.id === "string" ? parsed.body.id.slice(0, 300) : "";
  if (!id) {
    return deps.json({ ok: false, reason: "missing_id" }, 400, deps.cors);
  }
  const result = await env.DB.prepare(
    "UPDATE reconcile_findings SET acknowledged_at = ?2, acknowledged_by = ?3 WHERE id = ?1 AND resolved_at IS NULL"
  ).bind(id, at, admin.account.id).run();
  const changed = Number(result && result.meta && result.meta.changes) || 0;
  return changed
    ? deps.json({ ok: true }, 200, deps.cors)
    : deps.json({ ok: false, reason: "not_found" }, 404, deps.cors);
}

/** The method each path answers. */
const MONEY_ROUTES = new Map([
  ["/v1/admin/revenue", "GET"],
  ["/v1/admin/reconcile/ack", "POST"]
]);

/**
 * Route the revenue and reconciliation admin paths; null for any other.
 * Placed before the account router, which claims every /v1/admin/ path.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {URL} url Parsed URL.
 * @param {string} path Normalised path.
 * @param {Object} deps `{json, cors, now, requireAdmin, readJsonBody, fetchImpl, timeoutMs}`.
 * @returns {Promise<Response|null>}
 */
export async function routeMoneyApi(request, env, url, path, deps) {
  const fixed = MONEY_ROUTES.get(path);
  const isReconcile = path === "/v1/admin/reconcile";
  if (!fixed && !isReconcile) {
    return null;
  }
  const allowed = isReconcile ? ["GET", "POST"] : [fixed];
  if (!allowed.includes(request.method)) {
    return deps.json({ ok: false, reason: "method_not_allowed" }, 405, { ...deps.cors, allow: allowed.join(", ") });
  }
  if (!env.DB) {
    return deps.json({ ok: false, reason: "accounts_not_configured" }, 503, deps.cors);
  }
  await ensureSchema(env.DB);
  const at = nowSec(deps.now);
  const admin = await deps.requireAdmin(env, request, at);
  if (!admin.ok) {
    return deps.json({ ok: false, reason: admin.reason }, admin.status, deps.cors);
  }
  if (path === "/v1/admin/revenue") {
    return handleRevenue(env, url, deps, at);
  }
  if (path === "/v1/admin/reconcile/ack") {
    return handleReconcileAck(request, env, deps, at, admin);
  }
  return request.method === "GET" ? handleReconcileList(env, url, deps, at) : handleReconcileRun(env, deps, at);
}
