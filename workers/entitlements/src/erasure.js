/**
 * Erasing an account: DELETE /v1/me (docs/launch/06-RECORDS-OF-PROCESSING.md).
 *
 * Peru's data-protection law gives a person the right to have their data
 * deleted (Ley 29733 art. 20, "supresión"), and the terms promise it. Before
 * this module the only way was an operator running SQL by hand, table by table,
 * with nothing to say which tables name a person.
 *
 * What is deleted is one list, ERASE_STATEMENTS, run as one D1 batch, so an
 * account is either gone from every table or from none. What is kept is
 * written in data/privacy/ropa.v1.json, table by table, with the law that
 * requires keeping it, and workers/entitlements/test/erasure.test.mjs fills
 * every table for two accounts, erases one, and scans every table in
 * schema.js for anything that still names it.
 *
 * Kept on purpose (the records of processing say why, and none of them holds
 * the account id, the email or a session):
 *  - the payment ledger and revenue rows, keyed by licence id, which tax and
 *    accounting law keep (revenue_events, ledger_kv, reconcile_*);
 *  - complaints in the Libro de Reclamaciones, sealed, kept two years by law.
 *
 * Refused, with a reason the page can show:
 *  - without the account's own email typed back as `confirm`;
 *  - for an operator account (its id is on grants and complaints it handled);
 *  - while a paid subscription is open: the provider would keep charging an
 *    account that no longer exists. Cancel first; the refusal names the rail.
 */

"use strict";

import { isAdmin } from "./accounts.js";
import { normalizeEmail } from "./db.js";
import { CID_RE } from "./events.js";
import { ledgerReader } from "./ledger.js";
import { isOpenSubscription } from "./license.js";
import { payerEmailHmac } from "./payers.js";
import { getEntitlement } from "./store.js";
import { forgetLabel, markChanged } from "./voice-calibration.js";

/**
 * The licences whose billing the account answers for (?1 its id, ?2 the keyed
 * fingerprint of its address, payers.js payerEmailHmac): the ones it pays for,
 * the purchases the provider's evidence files under its address (claimed or
 * not), and the ones it holds that no other account pays for. A licence it
 * holds and someone else pays for (a gift) is the payer's to cancel, so it
 * does not hold the holder's erasure.
 */
const BILLED_LICENCES = `SELECT license_id FROM license_payers WHERE account_id = ?1
  UNION SELECT license_id FROM payer_evidence WHERE email_hmac = ?2
  UNION SELECT l.license_id FROM license_links l WHERE l.account_id = ?1
    AND NOT EXISTS (SELECT 1 FROM license_payers p WHERE p.license_id = l.license_id AND p.account_id <> ?1)`;

/**
 * Every row that names an account, as [table, SQL, which values it binds].
 * `id` binds the account id, `email` its normalized email, `evidence` the
 * keyed fingerprint payer evidence is filed under. Payer evidence goes with
 * the buyer it fingerprints, and with the licences the account pays for; it
 * runs before the payer rows it reads. Another buyer's evidence on a licence
 * the account only holds stays. The account row goes last.
 * @type {Array<[string, string, Array<"id"|"email"|"evidence">]>}
 */
export const ERASE_STATEMENTS = [
  ["payer_evidence", "DELETE FROM payer_evidence WHERE email_hmac = ?2 OR license_id IN (SELECT license_id FROM license_payers WHERE account_id = ?1)", ["id", "evidence"]],
  ["identities", "DELETE FROM identities WHERE account_id = ?1", ["id"]],
  // How each of the account's sessions was opened (admin-safety.js); gone before the sessions it names.
  ["session_methods", "DELETE FROM session_methods WHERE session_id IN (SELECT id FROM sessions WHERE account_id = ?1)", ["id"]],
  ["sessions", "DELETE FROM sessions WHERE account_id = ?1", ["id"]],
  ["login_codes", "DELETE FROM login_codes WHERE email_normalized = ?1", ["email"]],
  ["grants", "DELETE FROM grants WHERE account_id = ?1", ["id"]],
  ["gift_redemptions", "DELETE FROM gift_redemptions WHERE account_id = ?1", ["id"]],
  ["license_links", "DELETE FROM license_links WHERE account_id = ?1", ["id"]],
  ["checkout_refs", "DELETE FROM checkout_refs WHERE account_id = ?1", ["id"]],
  ["checkout_attempts", "DELETE FROM checkout_attempts WHERE account_id = ?1", ["id"]],
  ["checkout_reviews", "DELETE FROM checkout_reviews WHERE account_id = ?1", ["id"]],
  ["license_payers", "DELETE FROM license_payers WHERE account_id = ?1", ["id"]],
  ["license_link_audit", "DELETE FROM license_link_audit WHERE from_account_id = ?1 OR to_account_id = ?1", ["id"]],
  // The admin log's rows about the account: what an admin did to it, and its own refused tries at an admin route.
  ["admin_audit", "DELETE FROM admin_audit WHERE target = ?1 OR actor_id = ?1", ["id"]],
  ["progress", "DELETE FROM progress WHERE account_id = ?1", ["id"]],
  ["reports", "DELETE FROM reports WHERE account_id = ?1 OR lower(trim(contact)) = ?2", ["id", "email"]],
  ["rate_limits", "DELETE FROM rate_limits WHERE bucket = 'login:email:' || ?1", ["email"]],
  ["accounts", "DELETE FROM accounts WHERE id = ?1", ["id"]]
];

/** The tables ERASE_STATEMENTS empties for an account, plus the browser's own usage events when it names them. */
export const ERASED_TABLES = [...new Set([...ERASE_STATEMENTS.map(([table]) => table), "events", "exposures", "voice_labels"])];

/**
 * Why this account may not be erased now, or null.
 * @param {Object} env Worker env bindings.
 * @param {Object} account The signed-in account row.
 * @param {Object} body The request body: `{confirm, cid?}`.
 * @returns {Promise<{status: number, body: Object}|null>} The refusal.
 */
export async function erasureRefusal(env, account, body) {
  if (normalizeEmail(body && body.confirm) !== account.email_normalized) {
    return { status: 400, body: { reason: "confirm_email" } };
  }
  if (account.role === "admin" || isAdmin(account, env)) {
    return { status: 403, body: { reason: "operator_account" } };
  }
  const open = await openBilledSubscription(env, account);
  if (open) {
    return { status: 409, body: { reason: "subscription_open", provider: open.provider || null } };
  }
  return null;
}

/**
 * The first subscription still renewing on a licence whose billing the
 * account answers for (BILLED_LICENCES), or null. Every such licence is read,
 * not only the latest links: a provider would go on charging a person whose
 * account, and with it the way to cancel, is gone.
 * @param {Object} env Worker env bindings.
 * @param {Object} account The account row.
 * @returns {Promise<Object|null>} The open entitlement.
 */
async function openBilledSubscription(env, account) {
  const evidence = (await payerEmailHmac(env, account.email_normalized)) || "";
  const res = await env.DB.prepare(BILLED_LICENCES).bind(account.id, evidence).all();
  const reader = ledgerReader(env);
  for (const row of (res && res.results) || []) {
    const record = await getEntitlement(reader, row.license_id);
    if (isOpenSubscription(record)) return record;
  }
  return null;
}

/**
 * Delete every row that names the account, in one batch, and the browser's
 * usage events and voice label when its anonymous id is given, as
 * /v1/events/forget does (the calibration is marked to be worked out again).
 * @param {Object} db D1.
 * @param {Object} account The account row.
 * @param {{cid?: unknown, at?: number, evidence?: string|null}} [options] The browser's analytics id, if it
 *   sent one; the time now; the keyed fingerprint of the account's address (payers.js payerEmailHmac).
 * @returns {Promise<Object<string, number>>} Rows deleted, by table.
 */
export async function eraseAccount(db, account, options) {
  const values = { id: account.id, email: account.email_normalized, evidence: (options && options.evidence) || "" };
  const statements = ERASE_STATEMENTS.map(([, sql, binds]) => db.prepare(sql).bind(...binds.map((b) => values[b])));
  const names = ERASE_STATEMENTS.map(([table]) => table);
  const cid = options && typeof options.cid === "string" && CID_RE.test(options.cid) ? options.cid : "";
  if (cid) {
    statements.push(db.prepare("DELETE FROM events WHERE cid = ?1").bind(cid), db.prepare("DELETE FROM exposures WHERE cid = ?1").bind(cid), db.prepare("DELETE FROM rate_limits WHERE bucket = ?1").bind(`evc:${cid}`), forgetLabel(db, cid), markChanged(db, Math.floor(Number(options.at) || Date.now() / 1000)));
    // The last is the calibration's mark, not a row of the person's: it is not counted as deleted
    names.push("events", "exposures", "rate_limits", "voice_labels", null);
  }
  const results = await db.batch(statements);
  const deleted = {};
  results.forEach((r, i) => {
    if (names[i]) deleted[names[i]] = (deleted[names[i]] || 0) + (Number(r && r.meta && r.meta.changes) || 0);
  });
  return deleted;
}
