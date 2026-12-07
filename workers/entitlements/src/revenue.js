/**
 * Revenue rows: one immutable row per charge, refund or chargeback, written
 * from what the payment provider's own API says (VG-125).
 *
 * Why the provider and not the webhook. A webhook is a notification that
 * something changed; the provider's transaction list is the record of what
 * money moved. Revenue counted from webhooks inherits every dropped, delayed
 * or duplicated delivery, and revenue counted from the browser (the
 * `pro_paid_first` event) can be typed by anybody with a console. So the
 * daily reconciliation (reconcile.js) reads each provider's list of
 * transactions with the worker's own credentials and writes what it finds
 * here, keyed by the provider's own id for that money: reading the same list
 * twice, or the same charge from two pages, writes it once.
 *
 * Immutable means no statement in this worker updates or deletes a row, and
 * two triggers refuse it in the database too (`ensureRevenueGuards`). A refund
 * is its own row, with a negative amount, never an edit of the charge it took
 * money from. A mistake is corrected by a compensating row, as in any ledger.
 * The triggers are created apart from the main schema, and their failure is
 * reported rather than thrown: Cloudflare's D1 documentation names CREATE
 * TRIGGER only in passing (read 1 December 2026), and a statement D1 refused
 * inside `ensureSchema` would take every account route down with it.
 *
 * What a row holds, and what it does not: the provider's id for the money, the
 * subscription it belongs to, the licence when known, the amount in the
 * currency's minor unit (cents, céntimos) and the tax inside it when the
 * provider says, when the money moved, and the mode (live or test). No email,
 * no name, no card. The licence id is the only link to a person, through the
 * account it is linked to, and the privacy page says so.
 *
 * Refund rows. Creem's transaction list has no refund objects: a refund shows
 * as the transaction's cumulative `refunded_amount` going up (docs.creem.io,
 * API reference, TransactionEntity, read 1 December 2026). Mercado Pago's
 * payment search shows the same as `transaction_amount_refunded`. So a refund
 * row is one observed increase of that total, keyed by the total it reached:
 * one row per refund whenever refunds of one charge are a day or more apart,
 * which is the ordinary case, and one row for their sum when two land between
 * two reads. A total that goes down (a refund the provider reverted) writes
 * nothing; the trade-off is stated in docs/68.
 */

"use strict";

import { epochSeconds } from "./creem.js";
import { isoToUnixSeconds } from "./mercadopago.js";

/** Kinds of revenue row. */
export const REVENUE_KINDS = ["charge", "refund", "chargeback"];

/** Creem transaction statuses in which money arrived at some point (the rest never moved any). */
const CREEM_MONEY_STATUSES = new Set(["paid", "refunded", "partialRefund", "chargedBack"]);

/** Mercado Pago payment statuses in which money arrived at some point. */
const MP_MONEY_STATUSES = new Set(["approved", "refunded", "charged_back"]);

/**
 * ISO 4217 currencies whose minor unit is not the hundredth. Every other code
 * has two decimals. Only Mercado Pago sends major units (24.50); Creem sends
 * minor units already ("amount in cents. 1000 = $10.00").
 */
const MINOR_EXPONENT = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0,
  UGX: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3
};

/** Rows per INSERT statement: one bound JSON array each, so D1's 100-parameter limit never applies. */
export const REVENUE_INSERT_CHUNK = 200;

/**
 * The two statements that make the table append-only in the database itself.
 * Kept out of `SCHEMA_STATEMENTS` on purpose (see the header).
 */
export const REVENUE_GUARD_STATEMENTS = [
  `CREATE TRIGGER IF NOT EXISTS revenue_events_no_update BEFORE UPDATE ON revenue_events
   BEGIN SELECT RAISE(ABORT, 'revenue_events is append-only'); END`,
  `CREATE TRIGGER IF NOT EXISTS revenue_events_no_delete BEFORE DELETE ON revenue_events
   BEGIN SELECT RAISE(ABORT, 'revenue_events is append-only'); END`
];

/**
 * Digits after the decimal point in a currency's minor unit.
 * @param {string} currency ISO 4217 code, upper case.
 * @returns {number} 0, 2 or 3.
 */
export function minorExponent(currency) {
  return Object.prototype.hasOwnProperty.call(MINOR_EXPONENT, currency) ? MINOR_EXPONENT[currency] : 2;
}

/**
 * A currency code as ISO 4217 writes it, or null.
 * @param {unknown} value Provider's currency field.
 * @returns {string|null} Three upper-case letters, or null.
 */
export function currencyCode(value) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

/**
 * A whole, non-negative number of minor units, or null.
 * @param {unknown} value Amount already in minor units.
 * @returns {number|null} Integer, or null when unreadable or negative.
 */
export function minorUnits(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/**
 * Major units (24.50) to minor units (2450) for a currency, without the float
 * error of a bare multiplication (19.9 * 100 is 1989.9999999999998).
 * @param {unknown} value Amount in major units, number or numeric string.
 * @param {string} currency ISO 4217 code.
 * @returns {number|null} Integer minor units, or null.
 */
export function majorToMinor(value, currency) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    return null;
  }
  return Math.round(Number((n * 10 ** minorExponent(currency)).toPrecision(15)));
}

/**
 * Whether an object's `mode` is live. Creem writes prod, test, sandbox (and
 * `local` in webhook examples); Mercado Pago's `live_mode` is a boolean.
 * Anything not named as a test environment counts as live, the same rule as
 * `creemModeAllowed`, for the same reason.
 * @param {Object} object Provider object.
 * @returns {"prod"|"test"} Mode.
 */
export function moneyMode(object) {
  if (object && object.live_mode === false) {
    return "test";
  }
  const mode = typeof (object && object.mode) === "string" ? object.mode.trim().toLowerCase() : "";
  return mode === "test" || mode === "sandbox" || mode === "local" ? "test" : "prod";
}

/** A string id from a field sent as a string, a number, or an object with an id. */
function refOf(value) {
  if (typeof value === "string" && value) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return value && typeof value === "object" ? refOf(value.id) : null;
}

/** The parts of a Creem transaction every row from it shares, or null when it moved no readable money. */
function creemBase(txn) {
  const ref = refOf(txn && txn.id);
  const currency = currencyCode(txn && txn.currency);
  const amountField = txn && txn.amount_paid !== null && txn.amount_paid !== undefined ? txn.amount_paid : txn && txn.amount;
  const paid = minorUnits(amountField);
  const at = epochSeconds(txn && txn.created_at);
  if (!ref || !currency || !(paid > 0) || !at || !CREEM_MONEY_STATUSES.has(String(txn.status))) {
    return null;
  }
  return { ref, currency, paid, at };
}

/**
 * What one Creem transaction says about money: its charge, the total refunded
 * so far, and a chargeback. Pure: the caller decides which of these are new.
 * @param {Object} txn Creem TransactionEntity.
 * @returns {{charge: Object, refundedTotal: number, chargeback: Object|null}|null}
 *   Observations, or null for a transaction that moved no money.
 */
export function creemMoney(txn) {
  const base = creemBase(txn);
  if (!base) {
    return null;
  }
  const status = String(txn.status);
  const subscription = refOf(txn.subscription);
  const shared = { provider: "creem", provider_ref: base.ref, subscription_id: subscription, currency: base.currency, mode: moneyMode(txn) };
  let refunded = minorUnits(txn.refunded_amount) || 0;
  // A transaction Creem calls refunded without saying how much went back:
  // all of it, which is what the status means.
  if (status === "refunded" && refunded === 0) {
    refunded = base.paid;
  }
  refunded = Math.min(refunded, base.paid);
  const charge = {
    ...shared,
    kind: "charge",
    amount_minor: base.paid,
    tax_minor: minorUnits(txn.tax_amount),
    occurred_at: base.at,
    dated_by: "provider",
    period_end: epochSeconds(txn.period_end)
  };
  const chargeback = status === "chargedBack"
    ? { ...shared, kind: "chargeback", amount_minor: -(base.paid - refunded), tax_minor: null, dated_by: "observed", period_end: null }
    : null;
  return { charge, refundedTotal: refunded, chargeback };
}

/** The parts of a Mercado Pago payment every row from it shares, or null when it moved no readable money. */
function mercadoPagoBase(payment) {
  const ref = refOf(payment && payment.id);
  const currency = currencyCode(payment && payment.currency_id);
  const paid = currency ? majorToMinor(payment.transaction_amount, currency) : null;
  const at = isoToUnixSeconds(payment && payment.date_approved);
  if (!ref || !currency || !(paid > 0) || !at || !MP_MONEY_STATUSES.has(String(payment.status))) {
    return null;
  }
  return { ref, currency, paid, at };
}

/**
 * What one Mercado Pago payment says about money (see `creemMoney`). A
 * payment with no approval date never had money arrive.
 * @param {Object} payment Mercado Pago payment resource.
 * @param {{subscriptionId?: string|null}} [link] The preapproval it belongs to, when known.
 * @returns {{charge: Object, refundedTotal: number, chargeback: Object|null, updatedAt: number|null}|null}
 */
export function mercadoPagoMoney(payment, link) {
  const base = mercadoPagoBase(payment);
  if (!base) {
    return null;
  }
  const status = String(payment.status);
  const updatedAt = isoToUnixSeconds(payment.date_last_updated);
  const shared = {
    provider: "mercadopago",
    provider_ref: base.ref,
    subscription_id: (link && link.subscriptionId) || null,
    currency: base.currency,
    mode: moneyMode(payment)
  };
  let refunded = majorToMinor(payment.transaction_amount_refunded, base.currency) || 0;
  if (status === "refunded" && refunded === 0) {
    refunded = base.paid;
  }
  refunded = Math.min(refunded, base.paid);
  const charge = { ...shared, kind: "charge", amount_minor: base.paid, tax_minor: null, occurred_at: base.at, dated_by: "provider", period_end: null };
  const chargeback = status === "charged_back"
    ? { ...shared, kind: "chargeback", amount_minor: -(base.paid - refunded), tax_minor: null, occurred_at: updatedAt, dated_by: updatedAt ? "provider" : "observed", period_end: null }
    : null;
  return { charge, refundedTotal: refunded, chargeback, updatedAt };
}

/**
 * The id a row is kept under. A charge and a chargeback are one per provider
 * transaction; a refund is one per refunded total the transaction reached.
 * @param {Object} row Revenue row (before `id`).
 * @param {number} [refundedTotal] The cumulative total, for a refund.
 * @returns {string} Row id.
 */
export function revenueRowId(row, refundedTotal) {
  const base = `${row.provider}:${row.kind}:${row.provider_ref}`;
  return row.kind === "refund" ? `${base}:${refundedTotal}` : base;
}

/**
 * Turn observations into rows to insert, given the refunds already on record.
 * @param {Array<{charge: Object, refundedTotal: number, chargeback: Object|null, updatedAt?: number|null}>} observed
 *   From `creemMoney` / `mercadoPagoMoney`, each with `license_id` set or null.
 * @param {Map<string, number>} refundedSoFar Recorded refund total per `provider:ref`.
 * @param {number} now Unix seconds, the observation time.
 * @returns {Object[]} Complete rows.
 */
export function rowsFromObservations(observed, refundedSoFar, now) {
  const rows = [];
  for (const o of observed) {
    const licence = { license_id: o.licenseId || null, plan: o.plan || null };
    rows.push({ ...o.charge, ...licence, id: revenueRowId(o.charge), recorded_at: now });
    const refund = refundRow(o, licence, refundedSoFar, now);
    if (refund) {
      rows.push(refund);
    }
    if (o.chargeback && o.chargeback.amount_minor < 0) {
      const at = Number.isFinite(o.chargeback.occurred_at) ? o.chargeback.occurred_at : now;
      rows.push({ ...o.chargeback, ...licence, occurred_at: at, id: revenueRowId(o.chargeback), recorded_at: now });
    }
  }
  return rows;
}

/** The refund row an observation adds, or null when the total has not gone up. */
function refundRow(o, licence, refundedSoFar, now) {
  const key = `${o.charge.provider}:${o.charge.provider_ref}`;
  const before = refundedSoFar.get(key) || 0;
  if (!(o.refundedTotal > before)) {
    return null;
  }
  refundedSoFar.set(key, o.refundedTotal);
  const at = Number.isFinite(o.updatedAt) ? o.updatedAt : now;
  const row = {
    ...o.charge,
    ...licence,
    kind: "refund",
    amount_minor: -(o.refundedTotal - before),
    tax_minor: null,
    occurred_at: at,
    dated_by: Number.isFinite(o.updatedAt) ? "provider" : "observed",
    period_end: null,
    recorded_at: now
  };
  row.id = revenueRowId(row, o.refundedTotal);
  return row;
}

/**
 * Create the append-only triggers. Never throws.
 * @param {Object} db D1 binding.
 * @returns {Promise<boolean>} Whether both exist now.
 */
export async function ensureRevenueGuards(db) {
  try {
    await db.batch(REVENUE_GUARD_STATEMENTS.map((sql) => db.prepare(sql)));
    return true;
  } catch (error) {
    console.error("revenue guards not created", error && error.message);
    return false;
  }
}

/**
 * The refund total already recorded for each transaction named.
 * @param {Object} db D1 binding.
 * @param {string} provider "creem" | "mercadopago".
 * @param {string[]} refs Provider transaction ids.
 * @returns {Promise<Map<string, number>>} Positive totals keyed `provider:ref`.
 */
export async function recordedRefunds(db, provider, refs) {
  const out = new Map();
  const unique = [...new Set(refs)];
  if (!unique.length) {
    return out;
  }
  // One statement, the refs bound as one JSON array: a run reads hundreds of
  // transactions, and D1 allows 100 bound values a statement and 50
  // statements an invocation on the Free plan.
  const result = await db
    .prepare(
      `SELECT provider_ref, -SUM(amount_minor) AS refunded FROM revenue_events
       WHERE provider = ?1 AND kind = 'refund' AND provider_ref IN (SELECT value FROM json_each(?2)) GROUP BY provider_ref`
    )
    .bind(provider, JSON.stringify(unique))
    .all();
  for (const row of (result && result.results) || []) {
    out.set(`${provider}:${row.provider_ref}`, Number(row.refunded) || 0);
  }
  return out;
}

/** Columns of a revenue row, in insert order. */
const COLUMNS = [
  "id", "provider", "kind", "provider_ref", "license_id", "subscription_id", "plan", "currency",
  "amount_minor", "tax_minor", "occurred_at", "dated_by", "period_end", "mode", "recorded_at"
];

/**
 * Insert rows, ignoring any whose id is already there. One statement per
 * `REVENUE_INSERT_CHUNK` rows, all in one batch (one D1 query).
 * @param {Object} db D1 binding.
 * @param {Object[]} rows Complete rows.
 * @returns {Promise<number>} Rows actually inserted.
 */
export async function insertRevenueRows(db, rows) {
  if (!rows.length) {
    return 0;
  }
  const select = COLUMNS.map((c) => `json_extract(value, '$.${c}')`).join(", ");
  const sql = `INSERT OR IGNORE INTO revenue_events (${COLUMNS.join(", ")}) SELECT ${select} FROM json_each(?1)`;
  const statements = [];
  for (let i = 0; i < rows.length; i += REVENUE_INSERT_CHUNK) {
    const chunk = rows.slice(i, i + REVENUE_INSERT_CHUNK).map((row) => Object.fromEntries(COLUMNS.map((c) => [c, row[c] ?? null])));
    statements.push(db.prepare(sql).bind(JSON.stringify(chunk)));
  }
  const results = await db.batch(statements);
  return results.reduce((n, r) => n + (Number(r && r.meta && r.meta.changes) || 0), 0);
}
