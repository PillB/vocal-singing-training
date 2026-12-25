/**
 * Safeguards around the admin routes, brought over from PyArcana's billing
 * worker (workers/billing/src/accounts.mjs `adminDenial`, gate.mjs, audit.mjs,
 * access.mjs) and fitted to this worker's tables.
 *
 * - An admin must hold a session opened by Google less than twelve hours ago.
 *   A 90-day bearer token from an emailed code is enough to practise with, but
 *   not to hand out Pro or switch accounts off: whoever copies one off a shared
 *   laptop would otherwise be an admin for three months.
 * - Admin requests are rate-limited per account, refusals included, so a stolen
 *   session cannot list every grant or mint a thousand codes in a minute.
 * - Every admin request leaves one row in `admin_audit`: who, what, on whom, and
 *   how it ended. Reasons are required to take Pro away or switch an account
 *   off, and they are stored here rather than on the row they explain.
 * - A gift or tester grant handed to someone who has never signed in starts
 *   counting at their first sign-in, not when the admin typed it.
 * - Giving Pro is idempotent on a `requestId` the page sends, so a retry after
 *   a lost answer returns the first grant instead of adding a second one.
 *
 * Only new tables are used (schema.js version 13): this worker's schema runner
 * has no ALTER path, and a new column on `sessions` or `grants` would need one.
 */

"use strict";

import { ADMIN_AUDIT_RETENTION_SECONDS, changedRows, mintId, nowSec } from "./db.js";

export { ADMIN_AUDIT_RETENTION_SECONDS };

/** How long a Google sign-in stays good enough for admin work. */
export const ADMIN_SESSION_SECONDS = 12 * 3600;

/** Admin requests per account per hour, refusals included (PyArcana gate.mjs). */
export const ADMIN_RATE_LIMIT = [120, 3600];

/** Shortest and longest reason an operator may give for a revoke or a switch-off. */
export const REASON_MIN = 3;
export const REASON_MAX = 300;

/** Grant kinds whose clock waits for the person's first sign-in. */
export const DEFERRED_KINDS = ["gift", "comp"];

const EMAIL_LIKE = /[^\s@<>()"']+@[^\s@<>()"']+\.[^\s@<>()"']+/g;

/**
 * Blank out anything shaped like an email address, so a reason typed as
 * "asked by ana@example.com" does not keep her address for a year in a log
 * that is not about her (PyArcana admin-accounts.mjs).
 * @param {unknown} text Free text.
 * @returns {string} Text with addresses replaced.
 */
export function scrubEmails(text) {
  return String(text === null || text === undefined ? "" : text).replace(EMAIL_LIKE, "[email]");
}

/**
 * Read a required reason from a request body.
 * @param {unknown} value Raw reason.
 * @returns {{ok: boolean, reason?: string}} The trimmed, scrubbed reason.
 */
export function readReason(value) {
  // Counted in characters as a person sees them (code points), so an emoji is
  // one character, not two, and a cut never splits one in half.
  const text = typeof value === "string" ? value.trim() : "";
  if (Array.from(text).length < REASON_MIN) {
    return { ok: false };
  }
  return { ok: true, reason: Array.from(scrubEmails(text)).slice(0, REASON_MAX).join("") };
}

/**
 * Read an optional idempotency key: 8 to 80 characters of letters, digits,
 * dash or underscore. A missing key is allowed, so an older page that sends
 * none keeps working. A key that is present but malformed is refused: taking
 * it for absent would make a second grant on the retry it was sent to stop.
 * @param {unknown} value Raw `requestId`.
 * @returns {{ok: boolean, id: string}} The key ("" when absent), or not ok.
 */
export function readRequestId(value) {
  if (value === undefined || value === null || value === "") {
    return { ok: true, id: "" };
  }
  const valid = typeof value === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(value);
  return valid ? { ok: true, id: value } : { ok: false, id: "" };
}

/**
 * Remember how a session was opened. Only Google sessions are recorded: a
 * session with no row here was opened by an emailed code, or before this
 * table existed, and either way cannot do admin work.
 * @param {Object} db D1 binding.
 * @param {string} sessionId Session id.
 * @param {string} method Sign-in method.
 * @param {number} at Unix seconds.
 * @returns {Promise<void>} Resolves when stored.
 */
export async function recordSessionMethod(db, sessionId, method, at) {
  await db
    .prepare("INSERT INTO session_methods (session_id, method, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(session_id) DO NOTHING")
    .bind(sessionId, method, at)
    .run();
}

/**
 * Decide whether this session may do admin work and log the decision, in one
 * statement: the row is written with "allowed" only when the session was
 * opened by Google less than `ADMIN_SESSION_SECONDS` ago, and "reauth_required"
 * otherwise. Nothing is allowed without its audit row, and the whole check
 * costs one D1 query, which the sweep's 50-query budget needs. If the write
 * fails the request fails with it: an admin route refuses rather than run
 * unlogged.
 * @param {Object} db D1 binding.
 * @param {{actor: string, action: string, sessionId: ?string}} entry Who is asking for what.
 * @param {number} at Unix seconds.
 * @returns {Promise<string>} "" when allowed, else "reauth_required".
 */
export async function adminGate(db, entry, at) {
  const row = await db
    .prepare(
      `INSERT INTO admin_audit (id, actor_id, action, target, status, detail, created_at)
       SELECT ?1, ?2, ?3, NULL,
         CASE WHEN EXISTS (
           SELECT 1 FROM session_methods
           WHERE session_id = ?4 AND method = 'google' AND created_at > ?5
         ) THEN 'allowed' ELSE 'reauth_required' END,
         NULL, ?6
       RETURNING status`
    )
    .bind(mintId("audit"), entry.actor, String(entry.action).slice(0, 80), entry.sessionId || "", at - ADMIN_SESSION_SECONDS, at)
    .first();
  return row && row.status === "allowed" ? "" : "reauth_required";
}

/**
 * The statement that writes one audit row, for use alone or inside a batch.
 * @param {Object} db D1 binding.
 * @param {{actor: ?string, action: string, target?: ?string, ref?: ?string, requestId?: string, status: string, detail?: ?string}} entry What happened.
 * @param {number} at Unix seconds.
 * @returns {Object} Prepared statement.
 */
export function auditStatement(db, entry, at) {
  return db
    .prepare(
      `INSERT INTO admin_audit (id, actor_id, action, target, ref, request_id, status, detail, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
    )
    .bind(
      mintId("audit"),
      entry.actor || null,
      String(entry.action).slice(0, 80),
      entry.target ? String(entry.target).slice(0, 200) : null,
      entry.ref ? String(entry.ref).slice(0, 80) : null,
      entry.requestId || null,
      String(entry.status).slice(0, 40),
      entry.detail ? scrubEmails(entry.detail).slice(0, REASON_MAX) : null,
      at
    );
}

/**
 * Write one audit row. A failure to audit never hides the answer to the
 * request; it is logged and the request goes on.
 * @param {Object} db D1 binding.
 * @param {Object} entry As for `auditStatement`.
 * @param {number} at Unix seconds.
 * @returns {Promise<void>} Resolves when written or given up.
 */
export async function audit(db, entry, at) {
  try {
    await auditStatement(db, entry, at).run();
  } catch (error) {
    console.error("admin audit write failed", error && error.message);
  }
}

/**
 * The newest audit rows, optionally about one account or by one actor. Rows of the same second keep the order they
 * were written in (rowid): their ids are random, so ordering by id put a revoke under the gift it took back.
 * @param {Object} db D1 binding.
 * @param {{target?: string, limit?: number, before?: number}} [options] Filters.
 * @returns {Promise<Object[]>} Rows, newest first, with the actor's email.
 */
export async function listAudit(db, options) {
  const opts = options || {};
  const limit = Math.min(200, Math.max(1, Math.floor(Number(opts.limit) || 50)));
  const where = [];
  const binds = [];
  if (typeof opts.target === "string" && opts.target) {
    binds.push(opts.target);
    where.push(`l.target = ?${binds.length}`);
  }
  if (Number.isFinite(Number(opts.before)) && Number(opts.before) > 0) {
    binds.push(Math.floor(Number(opts.before)));
    where.push(`l.created_at < ?${binds.length}`);
  }
  binds.push(limit);
  const res = await db
    .prepare(
      `SELECT l.id, l.action, l.target, l.status, l.detail, l.created_at, a.email AS actor_email
       FROM admin_audit l LEFT JOIN accounts a ON a.id = l.actor_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY l.created_at DESC, l.rowid DESC LIMIT ?${binds.length}`
    )
    .bind(...binds)
    .all();
  return ((res && res.results) || []).map((row) => ({
    id: row.id,
    action: row.action,
    target: row.target || null,
    status: row.status,
    detail: row.detail || null,
    actor: row.actor_email || null,
    at: Number(row.created_at)
  }));
}

/**
 * Whether anybody has ever signed in to this account. Identities are written at
 * every sign-in and never swept, unlike sessions, so this stays true after a
 * person's sessions have expired and been deleted.
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @returns {Promise<boolean>} True once someone has signed in.
 */
export async function hasSignedIn(db, accountId) {
  const row = await db.prepare("SELECT 1 AS one FROM identities WHERE account_id = ?1 LIMIT 1").bind(accountId).first();
  return Boolean(row);
}

/**
 * Restart the clock on every gift and tester grant of an account at its first
 * sign-in, keeping each grant's length. Call it before the sign-in records its
 * identity. Revoked grants stay as they are; trial and code grants are never
 * deferred (a trial starts at sign-in anyway, and a code is redeemed by
 * someone already signed in).
 *
 * The guard `starts_at < ?2` makes a second call in the same second a no-op,
 * so two first sign-ins racing each other cannot push the end out twice.
 *
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @param {number} at Unix seconds.
 * @returns {Promise<number>} How many grants were moved.
 */
export async function startDeferredGrants(db, accountId, at) {
  const result = await db
    .prepare(
      `UPDATE grants
       SET ends_at = ?2 + (ends_at - starts_at), starts_at = ?2, updated_at = ?2
       WHERE account_id = ?1 AND revoked_at IS NULL AND source = 'admin'
         AND kind IN ('gift', 'comp') AND starts_at < ?2`
    )
    .bind(accountId, at)
    .run();
  return changedRows(result);
}

/**
 * How many days of Pro a person who has never signed in will get at their first
 * sign-in: the longest of their running gifts and tester grants, since all of
 * them restart then with their own length. Their end dates are no guide before
 * that, because each moves at the first sign-in.
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @returns {Promise<number>} Whole days, 0 when nothing is waiting.
 */
export async function longestPendingDays(db, accountId) {
  const row = await db
    .prepare(
      `SELECT MAX(ends_at - starts_at) AS longest FROM grants
       WHERE account_id = ?1 AND revoked_at IS NULL AND source = 'admin' AND kind IN ('gift', 'comp')`
    )
    .bind(accountId)
    .first();
  return Math.round(Number((row && row.longest) || 0) / 86400);
}

/**
 * Run the first-sign-in step for an account that is signing in now.
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @param {number} at Unix seconds.
 * @returns {Promise<number>} Grants moved (0 when the person had signed in before).
 */
export async function onSignIn(db, accountId, at) {
  if (await hasSignedIn(db, accountId)) {
    return { first: false, moved: 0 };
  }
  return { first: true, moved: await startDeferredGrants(db, accountId, at) };
}

/**
 * Run the rest of a sign-in, and if it fails, forget that this was the first.
 *
 * The first sign-in's identity row is what says "has signed in" (hasSignedIn),
 * and it is written before the session, so the code is still unspent if a
 * write fails. If opening the session then fails, the person is not signed
 * in, yet their next try would find the identity and leave their gift's
 * clock running from the failed try (Codex review of PR 105: a 2-day gift was
 * over by a successful first sign-in five days later). So the identity row
 * written by this failed first sign-in is removed, and the next try moves the
 * gift again, to its own time, keeping its length. If the removal fails as
 * well, the original error still stands and the gift keeps the failed try's
 * start: two failures in a row, accepted.
 * @param {Object} db D1 binding.
 * @param {{first: boolean}} signIn What onSignIn returned.
 * @param {{accountId: string, provider: string, subject: string, at: number}} identity The identity just recorded.
 * @param {function(): Promise<*>} work Opening the session and building the answer.
 * @returns {Promise<*>} What `work` returned.
 */
export async function undoFirstSignInIfItFails(db, signIn, identity, work) {
  try {
    return await work();
  } catch (error) {
    if (signIn.first) {
      await db
        .prepare("DELETE FROM identities WHERE account_id = ?1 AND provider = ?2 AND subject = ?3 AND created_at = ?4")
        .bind(identity.accountId, identity.provider, String(identity.subject).slice(0, 255), identity.at)
        .run()
        .catch(() => null);
    }
    throw error;
  }
}

/**
 * The grant an earlier request with the same key produced, if any.
 * @param {Object} db D1 binding.
 * @param {string} actorId Admin account id.
 * @param {string} requestId Idempotency key.
 * @returns {Promise<Object|null>} The grant row, or null.
 */
export async function grantForRequest(db, actorId, requestId) {
  if (!requestId) {
    return null;
  }
  return db
    .prepare(
      `SELECT g.* FROM admin_audit l JOIN grants g ON g.id = l.ref
       WHERE l.actor_id = ?1 AND l.request_id = ?2`
    )
    .bind(actorId, requestId)
    .first();
}

/**
 * Switch an account off: stamp it disabled and end every session, in one batch.
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @param {number} [now] Injected clock.
 * @returns {Promise<{changed: boolean}>} Whether it was on before.
 */
export async function disableAccount(db, accountId, now) {
  const at = nowSec(now);
  const [stamped] = await db.batch([
    db.prepare("UPDATE accounts SET disabled_at = ?2, updated_at = ?2 WHERE id = ?1 AND disabled_at IS NULL").bind(accountId, at),
    db.prepare("UPDATE sessions SET revoked_at = ?2 WHERE account_id = ?1 AND revoked_at IS NULL").bind(accountId, at)
  ]);
  return { changed: changedRows(stamped) > 0 };
}

/**
 * Switch an account back on. Its old sessions stay ended; the person signs in again.
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @param {number} [now] Injected clock.
 * @returns {Promise<{changed: boolean}>} Whether it was off before.
 */
export async function enableAccount(db, accountId, now) {
  const at = nowSec(now);
  const result = await db
    .prepare("UPDATE accounts SET disabled_at = NULL, updated_at = ?2 WHERE id = ?1 AND disabled_at IS NOT NULL")
    .bind(accountId, at)
    .run();
  return { changed: changedRows(result) > 0 };
}
