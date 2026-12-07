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
 *   written only from proof that this account is the payer: the provider's
 *   signed event for the licence names, as the buyer's address, this
 *   account's address, and the account has proved it receives mail there
 *   (`addressProven`). The proof is recorded as
 *     `checkout`     when the account also opened that very checkout
 *                    (checkout.js `bindCheckoutRef`, or `/v1/me/link` naming
 *                    it by its checkout id);
 *     `payer_email`  otherwise (`/v1/me/link` by licence id, or the portal).
 *   The browser never names a customer id, an address or an account.
 *
 * Before this, possession was taken for payment: a different verified account
 * that linked a copied licence got the payer's portal, and the payer was then
 * refused the licence they paid for (409). Now a copy can still be linked for
 * Pro, but it reaches no portal. The payer reaches their portal by signing in
 * with the address they paid with (no licence id needed, `payerLicencesNow`),
 * and linking the licence moves its Pro back to them with an audit row naming
 * who held it (`license_link_audit`), except from the account whose own
 * checkout they paid, which is a gift (`claimAsPayer`).
 *
 * What is deliberately not proof, and why:
 * - Having opened the checkout, alone: the page can be sent to anyone, and
 *   whoever pays it is the provider's customer, whose card and invoices the
 *   portal shows. The opener gets Pro; billing goes with the buyer's address.
 *   Nor an address the opener has not proved: Creem may keep one customer per
 *   address, so that portal would show the address's other purchases.
 * - A Google sign-in on an address Google is not the authority for: "When
 *   `email` does not contain a `@gmail.com` suffix and `hd` is absent, Google
 *   is not authoritative", since "ownership of the third party email account
 *   may have since changed" ("Authenticate with a backend server",
 *   developers.google.com/identity/sign-in/web/backend-auth, updated 19
 *   November 2026, read 7 December 2026). This app keeps no `hd`, so only
 *   Gmail counts; one sign-in by emailed code proves any other address.
 * - An address that only resembles the buyer's (`a.b@` for `ab@`, a `+tag`):
 *   folding aliases is a rule of some mail providers and not others, and
 *   getting it wrong hands one person's billing to another. Exact match of the
 *   normalized address only (db.js `normalizeEmail`).
 * - A customer id, an address or an account sent by the browser.
 *
 * The cost, stated: a buyer who paid with an address that is not the one they
 * sign in with here, and a Google Workspace or other non-Gmail Google account
 * that has never signed in by emailed code, cannot open the portal from the
 * app. Creem's own sign-in by email (creem.io/my-orders/login) still reaches it:
 * "A customer sees only the purchases made with their own email address"
 * (docs.creem.io, Customer Portal, read 1 December 2026), which is the same
 * proof, held by the provider.
 */

"use strict";

import { changedRows, hmacSha256Hex, mintId, normalizeEmail } from "./db.js";
import { licenseIdSecret } from "./license.js";

/** The proofs that make an account a licence's payer, strongest first. */
export const PAYER_PROOFS = ["checkout", "payer_email"];

/**
 * Health flag for a paid licence whose provider event named no buyer address
 * (the event's shape changed, or no key to fingerprint it with): nobody can
 * prove they paid for it, so its portal stays closed to every account here
 * (fail closed) and the payer's way in is the provider's own sign-in.
 */
export const PAYER_EVIDENCE_FLAG = "payer_evidence_missing";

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
 * The domain Google says it is the authority for (Gmail), so a Google sign-in
 * on it proves the mailbox. Google names `@gmail.com` alone; a Workspace
 * domain would need the token's `hd`, which this app does not keep.
 */
export const GOOGLE_AUTHORITATIVE_DOMAINS = Object.freeze(["gmail.com"]);

/**
 * Whether the account has shown it receives mail at its own address: it
 * signed in with a code emailed there, or with Google on a Gmail address
 * (`GOOGLE_AUTHORITATIVE_DOMAINS`).
 * @param {Object} db D1 binding.
 * @param {Object} account Account row (`id`, `email_normalized`).
 * @returns {Promise<boolean>}
 */
export async function addressProven(db, account) {
  const address = account && typeof account.email_normalized === "string" ? account.email_normalized : "";
  if (!address) {
    return false;
  }
  const res = await db.prepare("SELECT provider, subject FROM identities WHERE account_id = ?1").bind(account.id).all();
  const gmail = GOOGLE_AUTHORITATIVE_DOMAINS.includes(address.slice(address.lastIndexOf("@") + 1));
  return ((res && res.results) || []).some(
    (row) => (row.provider === "email" && row.subject === address) || (row.provider === "google" && gmail)
  );
}

/**
 * Whether the provider's own evidence names this account's address as the
 * licence's buyer (exact, keyed match). Not proof on its own: the account
 * must also have proved the address (`addressProven`).
 * @param {Object} env Worker env bindings (DB).
 * @param {Object} account Account row (`email_normalized`).
 * @param {string} licenseId Licence id.
 * @returns {Promise<boolean>}
 */
export async function evidenceNames(env, account, licenseId) {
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
 * for the licence it names: the provider's evidence for the licence is this
 * account's address, and the account has proved that address; else null, and
 * the link is a bearer link (Pro, no billing authority). Recorded as
 * `checkout` when the request names, by its checkout id, a checkout the
 * worker opened for this very account and bound to this very licence, else
 * `payer_email`.
 * @param {Object} env Worker env bindings (DB).
 * @param {Object} account Account row.
 * @param {string} licenseId The licence the request resolved to.
 * @param {{provider?: unknown, sessionId?: unknown}} presented What the request named.
 * @returns {Promise<string|null>} A PAYER_PROOFS value, or null.
 */
export async function payerProofFor(env, account, licenseId, presented) {
  if (!(await evidenceNames(env, account, licenseId)) || !(await addressProven(env.DB, account))) {
    return null;
  }
  const sessionId = typeof presented.sessionId === "string" ? presented.sessionId.trim() : "";
  if (presented.provider === "creem" && sessionId) {
    const own = await env.DB
      .prepare("SELECT 1 AS ok FROM checkout_refs WHERE account_id = ?1 AND checkout_id = ?2 AND license_id = ?3")
      .bind(account.id, sessionId, licenseId)
      .first();
    if (own) {
      return "checkout";
    }
  }
  return "payer_email";
}

/**
 * The licences whose provider evidence names this account's address, when
 * the account has proved that address (`evidenceNames` and `addressProven`,
 * for every licence at once). One indexed read; nothing when the address is
 * not proven.
 * @param {Object} env Worker env bindings (DB).
 * @param {Object} account Account row.
 * @returns {Promise<Array<{license_id: string, provider: string}>>} Evidence rows.
 */
async function evidenceFor(env, account) {
  const mine = await payerEmailHmac(env, account && account.email_normalized);
  if (!mine || !(await addressProven(env.DB, account))) {
    return [];
  }
  const res = await env.DB
    .prepare("SELECT license_id, provider FROM payer_evidence WHERE email_hmac = ?1")
    .bind(mine)
    .all();
  return (res && res.results) || [];
}

/**
 * The licences an account may manage the billing of now: its payer rows,
 * and every licence the provider's evidence says its proven address paid
 * for, which become payer rows on the way. A buyer who paid without an
 * account, or whose webhook landed after the page linked, signs in with the
 * address they paid with and has it, with no licence id and without taking
 * Pro back from anyone they gave it to (`keepLink`).
 * @param {Object} env Worker env bindings (DB).
 * @param {Object} account Account row.
 * @param {number} at Unix seconds.
 * @returns {Promise<Set<string>>} Licence ids.
 */
export async function payerLicencesNow(env, account, at) {
  const mine = await payerLicences(env.DB, account.id);
  for (const row of await evidenceFor(env, account)) {
    if (mine.has(row.license_id)) {
      continue;
    }
    const claimed = await claimAsPayer(env.DB, {
      accountId: account.id, licenseId: row.license_id, provider: row.provider, proof: "payer_email", at, keepLink: true
    });
    if (claimed.ok) {
      mine.add(row.license_id);
    }
  }
  return mine;
}

/**
 * Make `accountId` the payer of a licence, on `proof`, and move the licence's
 * Pro link to it, in one D1 batch (one transaction, nothing in between):
 *
 * 1. the payer row: written when the licence has none; an existing payer is
 *    never replaced by another account (the first proof wins, whatever its
 *    kind), and the same account's `payer_email` is raised to `checkout`;
 * 2. an audit row, when the Pro link moves (step 3) off another account;
 * 3. the Pro link, moved to the payer (or written, when there was none), only
 *    while the payer row names this account, and never off the account that
 *    opened this licence's checkout (`checkout_refs`): the payer paid that
 *    account's own page, which is a gift (a parent paying a child's checkout),
 *    not a copy. The payer keeps billing authority over it all the same, and
 *    the portal reads that from the payer row, not from the link.
 *
 * So a bearer copy never outlasts the payer's proof, a payer is never moved
 * by a bearer or by a later proof from another account, and every move is
 * recorded. Two claims at once end the same way in either order, because each
 * batch runs whole before the next.
 *
 * `keepLink: true` writes step 1 alone: billing authority found without the
 * payer asking for the licence (the portal, `payerLicencesNow`), which must
 * not take Pro from whoever the payer gave it to.
 * @param {Object} db D1 binding.
 * @param {{accountId: string, licenseId: string, provider: string|null, proof: string, at: number,
 *   keepLink?: boolean}} input Claim.
 * @returns {Promise<{ok: boolean, payer: boolean, moved?: boolean, reason?: string}>} Outcome.
 */
export async function claimAsPayer(db, input) {
  const { accountId, licenseId, provider, proof, at } = input;
  if (!PAYER_PROOFS.includes(proof)) {
    throw new Error(`unknown payer proof: ${proof}`);
  }
  const statements = [
    db
      .prepare(
        `INSERT INTO license_payers (license_id, account_id, provider, proof, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(license_id) DO UPDATE SET proof = excluded.proof, updated_at = excluded.updated_at
         WHERE license_payers.account_id = excluded.account_id
           AND excluded.proof = 'checkout' AND license_payers.proof <> 'checkout'`
      )
      .bind(licenseId, accountId, provider || null, proof, at)
  ];
  if (!input.keepLink) {
    statements.push(moveAudit(db, input), moveLink(db, input));
  }
  const [, audit] = await db.batch(statements);
  const payer = await db.prepare("SELECT account_id FROM license_payers WHERE license_id = ?1").bind(licenseId).first();
  if (payer && payer.account_id === accountId) {
    return { ok: true, payer: true, moved: Boolean(audit) && changedRows(audit) > 0 };
  }
  // Somebody else proved they paid for it first: refused, as a second claim
  // on any licence another account holds always has been.
  return { ok: false, payer: false, reason: "already_linked" };
}

/**
 * `claimAsPayer` step 2: the audit row for a move off another account.
 * @param {Object} db D1 binding.
 * @param {{accountId: string, licenseId: string, proof: string, at: number}} input Claim.
 * @returns {Object} Bound statement.
 */
function moveAudit(db, { accountId, licenseId, proof, at }) {
  return db
    .prepare(
      `INSERT INTO license_link_audit (id, license_id, from_account_id, to_account_id, reason, created_at)
       SELECT ?1, l.license_id, l.account_id, ?3, ?4, ?5 FROM license_links l
       WHERE l.license_id = ?2 AND l.account_id <> ?3
         AND EXISTS (SELECT 1 FROM license_payers WHERE license_id = ?2 AND account_id = ?3)
         AND NOT EXISTS (SELECT 1 FROM checkout_refs WHERE license_id = ?2 AND account_id = l.account_id)`
    )
    .bind(mintId("lmove"), licenseId, accountId, `payer_${proof}`, at);
}

/**
 * `claimAsPayer` step 3: the Pro link, to the payer.
 * @param {Object} db D1 binding.
 * @param {{accountId: string, licenseId: string, provider: string|null, at: number}} input Claim.
 * @returns {Object} Bound statement.
 */
function moveLink(db, { accountId, licenseId, provider, at }) {
  return db
    .prepare(
      `INSERT INTO license_links (license_id, account_id, provider, created_at)
       SELECT ?1, ?2, ?3, ?4
       WHERE EXISTS (SELECT 1 FROM license_payers WHERE license_id = ?1 AND account_id = ?2)
       ON CONFLICT(license_id) DO UPDATE SET account_id = excluded.account_id, created_at = excluded.created_at
       WHERE license_links.account_id <> excluded.account_id
         AND NOT EXISTS (SELECT 1 FROM checkout_refs
                         WHERE license_id = excluded.license_id AND account_id = license_links.account_id)`
    )
    .bind(licenseId, accountId, provider || null, at);
}

/**
 * The licences an account has billing authority over: its payer rows, never
 * a licence it merely holds. No checkout was bound before this table (no
 * deployment has Creem products configured yet, wrangler.toml), so there is
 * nothing older to carry over.
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @returns {Promise<Set<string>>} Licence ids.
 */
export async function payerLicences(db, accountId) {
  const res = await db
    .prepare("SELECT license_id FROM license_payers WHERE account_id = ?1")
    .bind(accountId)
    .all();
  return new Set(((res && res.results) || []).map((r) => r.license_id));
}
