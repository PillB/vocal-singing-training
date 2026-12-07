/**
 * Who may manage a paid licence's subscription (issue61).
 *
 * Two permissions that used to be one:
 *
 * - **Pro access** follows `license_links`: the account a licence is linked
 *   to is Pro on every device. A licence id is a bearer secret (the browser
 *   that paid keeps it, and it can be copied, shared as a gift or leaked), so
 *   linking one by its id, or by the checkout id that names it, is allowed
 *   first come, first served, exactly as before.
 * - **Billing authority** (the provider's portal: cancel, change the card,
 *   invoices, the customer's own data) follows `license_payers`, which is
 *   written only from proof that this account is the payer:
 *     `checkout`     the worker opened the checkout for this account and the
 *                    provider's signed `checkout.completed` came back for that
 *                    very checkout (checkout.js `bindCheckoutRef`), or this
 *                    account presents the id of a checkout the worker opened
 *                    for it;
 *     `payer_email`  the provider's signed event for the licence names, as
 *                    the buyer's address, the address this account signed in
 *                    with (an emailed code or a verified Google address).
 *   The browser never names a customer id, an address or an account.
 *
 * Before this, possession was taken for payment: a different verified account
 * that linked a copied licence got the payer's portal, and the payer was then
 * refused the licence they paid for (409). Now a copy can still be linked for
 * Pro, but it reaches no portal, and the payer's proof moves the licence back
 * to the payer with an audit row naming who held it (`license_link_audit`).
 *
 * What is deliberately not proof, and why:
 * - An address that only resembles the buyer's (`a.b@` for `ab@`, a `+tag`):
 *   folding aliases is a rule of some mail providers and not others, and
 *   getting it wrong hands one person's billing to another. Exact match of the
 *   normalized address only (db.js `normalizeEmail`).
 * - A customer id, an address or an account sent by the browser.
 *
 * The cost, stated: a buyer who paid without an account, with an address that
 * is not the one they sign in with here, cannot open the portal from the app.
 * Creem's own sign-in by email (creem.io/my-orders/login) still reaches it:
 * "A customer sees only the purchases made with their own email address"
 * (docs.creem.io, Customer Portal, read 1 December 2026), which is the same
 * proof, held by the provider.
 */

"use strict";

import { changedRows, hmacSha256Hex, mintId, normalizeEmail } from "./db.js";
import { licenseIdSecret } from "./license.js";

/** The proofs that make an account a licence's payer, strongest first. */
export const PAYER_PROOFS = ["checkout", "payer_email"];

/** The domain an address is keyed under, so this HMAC cannot be replayed as any other the same secret makes. */
const EVIDENCE_DOMAIN = "payer-email:v1:";

/**
 * The keyed fingerprint of an address, or null when there is no address or no
 * key. Same address, same key, same fingerprint; nothing else can be read
 * back from it.
 * @param {Object} env Worker env bindings.
 * @param {unknown} email Raw address.
 * @returns {Promise<string|null>} Hex HMAC, or null.
 */
export async function payerEmailHmac(env, email) {
  const normalized = normalizeEmail(email);
  const secret = licenseIdSecret(env);
  if (!normalized || !secret) {
    return null;
  }
  return hmacSha256Hex(secret, `${EVIDENCE_DOMAIN}${normalized}`);
}

/**
 * Keep what a provider's verified event said about who paid for a licence:
 * the keyed fingerprint of the buyer's address. The first event that names
 * one wins; a later event cannot change who paid for a licence.
 * @param {Object} env Worker env bindings (DB).
 * @param {{licenseId: string|null, provider: string, email: unknown}} input What the event carried.
 * @param {number} at Unix seconds.
 * @returns {Promise<boolean>} Whether evidence is now on record for the licence.
 */
export async function recordPayerEvidence(env, input, at) {
  if (!env.DB || !input.licenseId) {
    return false;
  }
  const hmac = await payerEmailHmac(env, input.email);
  if (!hmac) {
    return false;
  }
  await env.DB
    .prepare(
      `INSERT INTO payer_evidence (license_id, provider, email_hmac, created_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(license_id) DO NOTHING`
    )
    .bind(input.licenseId, input.provider, hmac, at)
    .run();
  return true;
}

/**
 * Whether the provider's own evidence names this account's address as the
 * licence's buyer.
 * @param {Object} env Worker env bindings (DB).
 * @param {Object} account Account row (`email_normalized`).
 * @param {string} licenseId Licence id.
 * @returns {Promise<boolean>} True only on an exact, keyed match.
 */
export async function isPayerByEmail(env, account, licenseId) {
  const row = await env.DB
    .prepare("SELECT email_hmac FROM payer_evidence WHERE license_id = ?1")
    .bind(licenseId)
    .first();
  if (!row || typeof row.email_hmac !== "string") {
    return false;
  }
  const mine = await payerEmailHmac(env, account && account.email_normalized);
  return Boolean(mine) && mine === row.email_hmac;
}

/**
 * The proof, if any, that the signed-in account sending `/v1/me/link` paid
 * for the licence it names: `checkout` when it names, by its checkout id, a
 * checkout the worker opened for this very account; `payer_email` when the
 * provider's evidence for the licence is this account's address; else null,
 * and the link is a bearer link (Pro, no billing authority).
 * @param {Object} env Worker env bindings (DB).
 * @param {Object} account Account row.
 * @param {string} licenseId The licence the request resolved to.
 * @param {{provider?: unknown, sessionId?: unknown}} presented What the request named.
 * @returns {Promise<string|null>} A PAYER_PROOFS value, or null.
 */
export async function payerProofFor(env, account, licenseId, presented) {
  const sessionId = typeof presented.sessionId === "string" ? presented.sessionId.trim() : "";
  if (presented.provider === "creem" && sessionId) {
    const own = await env.DB
      .prepare("SELECT 1 AS ok FROM checkout_refs WHERE account_id = ?1 AND checkout_id = ?2")
      .bind(account.id, sessionId)
      .first();
    if (own) {
      return "checkout";
    }
  }
  return (await isPayerByEmail(env, account, licenseId)) ? "payer_email" : null;
}

/**
 * Make `accountId` the payer of a licence, on `proof`, and move the licence's
 * Pro link to it, in one D1 batch (one transaction, nothing in between):
 *
 * 1. the payer row: written when the licence has none; an existing payer is
 *    never replaced by another account (the first proof wins, whatever its
 *    kind), and the same account's `payer_email` is raised to `checkout`;
 * 2. an audit row, when the Pro link is held by another account and this
 *    account is now the payer;
 * 3. the Pro link, moved to the payer (or written, when there was none), only
 *    while the payer row names this account.
 *
 * So a bearer link never outlasts the payer's proof, a payer is never moved by
 * a bearer or by a later proof from another account, and every move is
 * recorded. Two claims at once end the same way in either order, because each
 * batch runs whole before the next.
 * @param {Object} db D1 binding.
 * @param {{accountId: string, licenseId: string, provider: string|null, proof: string, at: number}} input Claim.
 * @returns {Promise<{ok: boolean, payer: boolean, moved?: boolean, reason?: string}>} Outcome.
 */
export async function claimAsPayer(db, input) {
  const { accountId, licenseId, provider, proof, at } = input;
  if (!PAYER_PROOFS.includes(proof)) {
    throw new Error(`unknown payer proof: ${proof}`);
  }
  const [, audit] = await db.batch([
    db
      .prepare(
        `INSERT INTO license_payers (license_id, account_id, provider, proof, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(license_id) DO UPDATE SET proof = excluded.proof, updated_at = excluded.updated_at
         WHERE license_payers.account_id = excluded.account_id
           AND excluded.proof = 'checkout' AND license_payers.proof <> 'checkout'`
      )
      .bind(licenseId, accountId, provider || null, proof, at),
    db
      .prepare(
        `INSERT INTO license_link_audit (id, license_id, from_account_id, to_account_id, reason, created_at)
         SELECT ?1, license_id, account_id, ?3, ?4, ?5 FROM license_links
         WHERE license_id = ?2 AND account_id <> ?3
           AND EXISTS (SELECT 1 FROM license_payers WHERE license_id = ?2 AND account_id = ?3)`
      )
      .bind(mintId("lmove"), licenseId, accountId, `payer_${proof}`, at),
    db
      .prepare(
        `INSERT INTO license_links (license_id, account_id, provider, created_at)
         SELECT ?1, ?2, ?3, ?4
         WHERE EXISTS (SELECT 1 FROM license_payers WHERE license_id = ?1 AND account_id = ?2)
         ON CONFLICT(license_id) DO UPDATE SET account_id = excluded.account_id, created_at = excluded.created_at
         WHERE license_links.account_id <> excluded.account_id`
      )
      .bind(licenseId, accountId, provider || null, at)
  ]);
  const payer = await db.prepare("SELECT account_id FROM license_payers WHERE license_id = ?1").bind(licenseId).first();
  if (payer && payer.account_id === accountId) {
    return { ok: true, payer: true, moved: changedRows(audit) > 0 };
  }
  // Somebody else proved they paid for it first: refused, as a second claim
  // on any licence another account holds always has been.
  return { ok: false, payer: false, reason: "already_linked" };
}

/**
 * The licences an account has billing authority over: its payer rows, and
 * (for rows bound by code from before this table, during a rollout) the
 * licences its own worker-opened checkouts were bound to while it still holds
 * their Pro link. Never a licence it merely holds.
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @returns {Promise<Set<string>>} Licence ids.
 */
export async function payerLicences(db, accountId) {
  const res = await db
    .prepare(
      `SELECT license_id FROM license_payers WHERE account_id = ?1
       UNION
       SELECT r.license_id FROM checkout_refs r
         JOIN license_links l ON l.license_id = r.license_id AND l.account_id = r.account_id
       WHERE r.account_id = ?1 AND r.license_id IS NOT NULL AND r.bound_at IS NOT NULL`
    )
    .bind(accountId)
    .all();
  return new Set(((res && res.results) || []).map((r) => r.license_id));
}
