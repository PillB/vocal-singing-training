/**
 * D1 schema for accounts, sessions, grants and saved progress.
 *
 * The entitlements KV store stays exactly as it was: it holds provider-driven
 * paid state, keyed by license id. D1 adds the things KV cannot do well —
 * "find the account for this email", "list every grant this person holds",
 * "which gift codes are still live" — and the account rows that tie the two
 * together.
 *
 * Every statement here is idempotent, so `ensureSchema` can run on any request
 * without a migration runner. D1 has no `CREATE INDEX CONCURRENTLY` and no
 * transactional DDL worth the trouble at this size; `IF NOT EXISTS` is enough.
 */

"use strict";

/**
 * Bump when a statement is added. Stored in `schema_meta` for people reading
 * the database; `ensureSchema` decides whether to run the batch by a hash of
 * the statements themselves (db.js `schemaFingerprint`), so a forgotten bump
 * or two branches choosing the same number cannot skip a table.
 */
export const SCHEMA_VERSION = 13;

/**
 * Table and index definitions, in dependency order.
 *
 * Design notes that are easy to lose:
 * - An account is identified by `email_normalized`, never by the display form.
 * - `sessions.token_hash` is SHA-256 of the bearer token. The token itself is
 *   shown to the browser once and never stored, so a database leak does not
 *   hand out live sessions.
 * - `grants` is the single mechanism behind the trial, gifted months and any
 *   manual comp. A grant entitles while `revoked_at IS NULL` and now is inside
 *   `[starts_at, ends_at)`. Revoking is one column, and granting again is one
 *   more row — which is exactly what "repeatable and cancelable" needs.
 * - `license_links` is what makes a paid subscription belong to a person: the
 *   KV entitlement keeps being the source of truth for whether the money is
 *   still arriving, and this table says whose it is.
 *
 * @type {string[]}
 */
export const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS schema_meta (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS accounts (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL,
     email_normalized TEXT NOT NULL UNIQUE,
     display_name TEXT,
     locale TEXT,
     role TEXT NOT NULL DEFAULT 'member',
     trial_used_at INTEGER,
     disabled_at INTEGER,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS identities (
     id TEXT PRIMARY KEY,
     account_id TEXT NOT NULL,
     provider TEXT NOT NULL,
     subject TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     UNIQUE (provider, subject)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_identities_account ON identities (account_id)`,

  `CREATE TABLE IF NOT EXISTS sessions (
     id TEXT PRIMARY KEY,
     account_id TEXT NOT NULL,
     token_hash TEXT NOT NULL UNIQUE,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     revoked_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions (account_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at)`,

  `CREATE TABLE IF NOT EXISTS login_codes (
     id TEXT PRIMARY KEY,
     email_normalized TEXT NOT NULL,
     code_hash TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     consumed_at INTEGER,
     attempts INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS idx_login_codes_email ON login_codes (email_normalized, created_at)`,

  `CREATE TABLE IF NOT EXISTS grants (
     id TEXT PRIMARY KEY,
     account_id TEXT NOT NULL,
     kind TEXT NOT NULL,
     plan TEXT NOT NULL,
     starts_at INTEGER NOT NULL,
     ends_at INTEGER NOT NULL,
     source TEXT,
     note TEXT,
     issued_by TEXT,
     revoked_at INTEGER,
     revoked_by TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_grants_account ON grants (account_id, revoked_at, ends_at)`,

  `CREATE TABLE IF NOT EXISTS gift_codes (
     code_normalized TEXT PRIMARY KEY,
     code_display TEXT NOT NULL,
     plan TEXT NOT NULL,
     days INTEGER NOT NULL,
     max_redemptions INTEGER NOT NULL DEFAULT 1,
     redeemed_count INTEGER NOT NULL DEFAULT 0,
     note TEXT,
     created_by TEXT,
     expires_at INTEGER,
     revoked_at INTEGER,
     created_at INTEGER NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS gift_redemptions (
     id TEXT PRIMARY KEY,
     code_normalized TEXT NOT NULL,
     account_id TEXT NOT NULL,
     grant_id TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     UNIQUE (code_normalized, account_id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_gift_redemptions_account ON gift_redemptions (account_id)`,

  `CREATE TABLE IF NOT EXISTS license_links (
     license_id TEXT PRIMARY KEY,
     account_id TEXT NOT NULL,
     provider TEXT,
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_license_links_account ON license_links (account_id)`,

  // A checkout the worker opened itself (checkout.js): the reference sent to
  // the provider as `request_id`, whose account asked for it, and the
  // provider's own id for that checkout, which is the only checkout the
  // reference may bind. `license_id` and `bound_at` are filled by the webhook.
  // Swept 30 days after creation; the link it made lives in license_links.
  `CREATE TABLE IF NOT EXISTS checkout_refs (
     ref TEXT PRIMARY KEY,
     account_id TEXT NOT NULL,
     plan TEXT,
     provider TEXT NOT NULL,
     checkout_id TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     license_id TEXT,
     bound_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS idx_checkout_refs_created ON checkout_refs (created_at)`,
  // Version 8 (issue61): whether the account holding a licence opened its
  // checkout (payers.js `claimAsPayer`).
  `CREATE INDEX IF NOT EXISTS idx_checkout_refs_license ON checkout_refs (license_id)`,

  // Version 8 (issue60): the one checkout an account may have in the making.
  // The primary key is the account, so two requests for one account cannot
  // both hold an attempt: the second INSERT finds the first's row (D1 runs
  // writes one at a time) and is answered from it instead of asking Creem
  // for a second payable checkout. `ref` is the `request_id` every call to
  // Creem for this attempt carries. `state` is calling (a request holds the
  // attempt and is talking to Creem, under `lease` until `lease_until`),
  // open (Creem answered with `checkout_id`), retry (the last call failed or
  // timed out with nothing in flight; `last_status` is the HTTP status, 0 for
  // no answer) or bound (the checkout was paid and linked). `request_body` is
  // the exact body sent under `ref`: a retry reuses the reference only with
  // the very same body. Every change is a compare-and-swap on the lease or
  // the state (checkout.js).
  `CREATE TABLE IF NOT EXISTS checkout_attempts (
     account_id TEXT PRIMARY KEY,
     ref TEXT NOT NULL UNIQUE,
     plan TEXT NOT NULL,
     currency TEXT NOT NULL,
     product_id TEXT NOT NULL,
     request_body TEXT NOT NULL,
     state TEXT NOT NULL,
     lease TEXT,
     lease_until INTEGER,
     last_status INTEGER,
     checkout_id TEXT,
     checkout_url TEXT,
     tries INTEGER NOT NULL DEFAULT 1,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_checkout_attempts_updated ON checkout_attempts (updated_at)`,
  // A paid checkout an operator must look at: one bound while its account
  // already paid for another open subscription (checkout.js
  // `noteSecondSubscription`), so one of the two should be refunded.
  `CREATE TABLE IF NOT EXISTS checkout_reviews (
     ref TEXT PRIMARY KEY,
     account_id TEXT NOT NULL,
     license_id TEXT NOT NULL,
     other_license_id TEXT,
     kind TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     resolved_at INTEGER
   )`,

  // Version 8 (issue61): who may manage a paid licence's subscription, which
  // is not the same as who may use it. `license_links` says whose Pro a
  // licence is, and a licence id is a bearer secret that can be copied, so
  // holding one is never proof of having paid. A row here is written only
  // from proof the payer is this account (payers.js `claimAsPayer`): the
  // provider's signed event names this account's address as the buyer's, and
  // the account has proved it holds that mailbox (payers.js `addressProven`).
  // `proof` is `checkout` when the account also opened that very checkout,
  // else `payer_email`.
  // The billing portal reads this table, never `license_links`.
  `CREATE TABLE IF NOT EXISTS license_payers (
     license_id TEXT PRIMARY KEY,
     account_id TEXT NOT NULL,
     provider TEXT,
     proof TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_license_payers_account ON license_payers (account_id)`,
  // What a provider's signed event said about who paid for a licence, kept as
  // an HMAC of the address (never the address itself) under a key only this
  // worker holds, so it can be compared with a signed-in account's address
  // and read back as nothing else.
  `CREATE TABLE IF NOT EXISTS payer_evidence (
     license_id TEXT PRIMARY KEY,
     provider TEXT NOT NULL,
     email_hmac TEXT NOT NULL,
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_payer_evidence_email ON payer_evidence (email_hmac)`,
  // Every time proof of payment moved a licence off another account, so an
  // operator can see who held it before and why it moved.
  `CREATE TABLE IF NOT EXISTS license_link_audit (
     id TEXT PRIMARY KEY,
     license_id TEXT NOT NULL,
     from_account_id TEXT,
     to_account_id TEXT NOT NULL,
     reason TEXT NOT NULL,
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_license_link_audit_license ON license_link_audit (license_id, created_at)`,

  `CREATE TABLE IF NOT EXISTS progress (
     account_id TEXT NOT NULL,
     profile_id TEXT NOT NULL,
     rev INTEGER NOT NULL,
     doc TEXT NOT NULL,
     size_bytes INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     PRIMARY KEY (account_id, profile_id)
   )`,

  `CREATE TABLE IF NOT EXISTS rate_limits (
     bucket TEXT PRIMARY KEY,
     count INTEGER NOT NULL,
     window_start INTEGER NOT NULL
   )`,

  // Version 2: anonymous usage events and A/B exposures (events.js). `cid` is
  // the random browser id the site keeps for experiments; nothing here joins
  // to an account, an email or an IP address.
  `CREATE TABLE IF NOT EXISTS events (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     received_at INTEGER NOT NULL,
     cid TEXT NOT NULL,
     name TEXT NOT NULL,
     day TEXT,
     tz INTEGER,
     props TEXT NOT NULL DEFAULT '{}'
   )`,
  `CREATE INDEX IF NOT EXISTS idx_events_cid_name ON events (cid, name, received_at)`,
  `CREATE INDEX IF NOT EXISTS idx_events_received ON events (received_at)`,

  // The first exposure a browser reports for an experiment is its arm for
  // good; INSERT OR IGNORE on this key is what makes that true.
  `CREATE TABLE IF NOT EXISTS exposures (
     experiment TEXT NOT NULL,
     cid TEXT NOT NULL,
     variant TEXT NOT NULL,
     first_at INTEGER NOT NULL,
     day TEXT,
     PRIMARY KEY (experiment, cid)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_exposures_arm ON exposures (experiment, variant, first_at)`,
  `CREATE INDEX IF NOT EXISTS idx_exposures_cid ON exposures (cid)`,
  // The daily sweep deletes by age; without this each of its chunks read the
  // whole table to find rows past 180 days.
  `CREATE INDEX IF NOT EXISTS idx_exposures_first ON exposures (first_at)`,

  // Version 3: how the event route is doing, per UTC day — what arrived and
  // why anything was turned away (events.js INGEST_REASONS). A day, a reason
  // and a number; no browser id, no address.
  `CREATE TABLE IF NOT EXISTS ingest_daily (
     day TEXT NOT NULL,
     reason TEXT NOT NULL,
     n INTEGER NOT NULL,
     PRIMARY KEY (day, reason)
   )`,

  // Version 5: the one thing a read-only health probe cannot otherwise see.
  //
  // KV's free plan meters writes and reads separately: past 1,000 writes in a
  // day `kv.put` throws while `kv.get` keeps working. So the probe, which reads
  // and must only read (a probe a minute would be 144% of the daily write
  // allowance), answered a cheerful 200 through exactly the failure this whole
  // page of documentation ranks first: a purchase that cannot be recorded.
  // Found by QA on 2026-11-04 against `docs/43-WHEN-IT-BREAKS.md` §4.1, which
  // had claimed the free alarm catches "KV refusing".
  //
  // A webhook that fails writes one row here instead, into D1, which is a
  // different budget and a different service. The probe reads this row with the
  // same statement it already spends proving D1 answers at all, so the cost of
  // the fix is nothing. `name` is a fixed string from the code, never from a
  // request, and `detail` is a rail name and an error message, so it is read
  // only by the operator and never published — the probe reports that a write
  // failed and when, not what the error said.
  `CREATE TABLE IF NOT EXISTS health_flags (
     name TEXT PRIMARY KEY,
     at INTEGER NOT NULL,
     detail TEXT
   )`,

  // Version 4: what people tell us is broken or missing (reports.js).
  //
  // `id` is the reference the reporter is shown and quotes back at us, so it
  // is readable out loud: ten characters with no 0/O or 1/I/L in the alphabet.
  // It is also the primary key, because a second "display id" column is one
  // more thing that can disagree with the first.
  //
  // Everything in `summary`, `detail` and `steps` is text a person typed, so
  // the route clamps and strips it before it ever gets here, and the admin
  // page puts it in the document through `textContent`. `contact` is there
  // only when the reporter typed an address to be answered at; a report with
  // no contact is still a perfectly good report and most will have none.
  //
  // `account_id` is not a foreign key on purpose: a report from a signed-out
  // visitor has none, and a report must outlive an account being deleted.
  `CREATE TABLE IF NOT EXISTS reports (
     id TEXT PRIMARY KEY,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     kind TEXT NOT NULL,
     area TEXT,
     severity TEXT,
     summary TEXT NOT NULL,
     detail TEXT NOT NULL DEFAULT '',
     steps TEXT NOT NULL DEFAULT '',
     page TEXT,
     build TEXT,
     locale TEXT,
     env TEXT NOT NULL DEFAULT '{}',
     contact TEXT,
     account_id TEXT,
     status TEXT NOT NULL DEFAULT 'new',
     admin_note TEXT,
     handled_by TEXT,
     handled_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_reports_created ON reports (created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_reports_account ON reports (account_id, created_at)`,

  // Version 6: the payment ledger (ledger.js). The keys and values are the
  // ones store.js has always kept in KV (its header lists the key space);
  // what D1 adds is a transaction around each webhook, so two events for one
  // license cannot erase each other's change and an event's marker commits
  // with its effect or not at all.
  //
  // `version` is a random token written with every change, which is what a
  // transaction compares to see whether a key it read was changed by someone
  // else before it committed. `value` NULL is a deleted key (a tombstone), so
  // the copy KV may still hold from before this table existed stays hidden.
  // `expires_at` replaces KV's TTL: a row past it reads as absent and the
  // daily sweep removes it.
  `CREATE TABLE IF NOT EXISTS ledger_kv (
     key TEXT PRIMARY KEY,
     value TEXT,
     version TEXT NOT NULL,
     expires_at INTEGER,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ledger_kv_expires ON ledger_kv (expires_at) WHERE expires_at IS NOT NULL`,
  // One row per commit in flight, inserted and deleted inside the same batch,
  // so it is empty between transactions. It is the switch every write of a
  // commit is conditional on: it exists only if nothing the transaction read
  // has changed.
  `CREATE TABLE IF NOT EXISTS ledger_tx (
     tx_id TEXT PRIMARY KEY,
     created_at INTEGER NOT NULL
   )`,

  // Version 8: revenue from the server, and the daily reconciliation that
  // writes it (revenue.js, reconcile.js, docs/68).
  //
  // `revenue_events` is append-only: one row per charge, refund or
  // chargeback, keyed by the provider's own id for that money, so reading
  // the same transaction twice writes it once. Amounts are integers in the
  // currency's minor unit and signed (a refund is negative); currencies are
  // never added together. Two triggers refuse UPDATE and DELETE; they are
  // created by revenue.js `ensureRevenueGuards`, not here, so a refusal of
  // CREATE TRIGGER cannot fail this batch. Never swept: they are the
  // accounting records, and the privacy page says so; they hold no email,
  // name or card, only the licence id.
  `CREATE TABLE IF NOT EXISTS revenue_events (
     id TEXT PRIMARY KEY,
     provider TEXT NOT NULL,
     kind TEXT NOT NULL,
     provider_ref TEXT NOT NULL,
     license_id TEXT,
     subscription_id TEXT,
     plan TEXT,
     currency TEXT NOT NULL,
     amount_minor INTEGER NOT NULL,
     tax_minor INTEGER,
     occurred_at INTEGER NOT NULL,
     dated_by TEXT NOT NULL,
     period_end INTEGER,
     mode TEXT NOT NULL,
     recorded_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_revenue_occurred ON revenue_events (mode, occurred_at)`,
  `CREATE INDEX IF NOT EXISTS idx_revenue_ref ON revenue_events (provider, provider_ref)`,
  // One row per reconciliation run: when, what started it (cron or admin), what it covered
  // (`stats`, JSON counts only) and what failed (`errors`, JSON reason codes
  // only, never a response body). Swept after 400 days.
  `CREATE TABLE IF NOT EXISTS reconcile_runs (
     id TEXT PRIMARY KEY,
     started_by TEXT NOT NULL,
     started_at INTEGER NOT NULL,
     finished_at INTEGER,
     status TEXT NOT NULL,
     stats TEXT NOT NULL DEFAULT '{}',
     errors TEXT NOT NULL DEFAULT '[]'
   )`,
  `CREATE INDEX IF NOT EXISTS idx_reconcile_runs_started ON reconcile_runs (started_at)`,
  `CREATE INDEX IF NOT EXISTS idx_reconcile_runs_finished ON reconcile_runs (finished_at)`,
  // A difference between what a provider says and what this worker would
  // hand the customer, one row per (provider, check, subject). Open while it
  // is seen; resolved by the first run that covers the subject and finds it
  // agreeing; resolved rows swept after 180 days. `detail` is JSON of the
  // projections compared, never a provider body. An admin can acknowledge an
  // open one (`acknowledged_at`), which takes it out of the health alarm
  // until it resolves and comes back.
  `CREATE TABLE IF NOT EXISTS reconcile_findings (
     id TEXT PRIMARY KEY,
     provider TEXT NOT NULL,
     check_name TEXT NOT NULL,
     subject TEXT NOT NULL,
     license_id TEXT,
     severity TEXT NOT NULL,
     detail TEXT NOT NULL DEFAULT '{}',
     first_seen_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     seen_count INTEGER NOT NULL DEFAULT 1,
     resolved_at INTEGER,
     acknowledged_at INTEGER,
     acknowledged_by TEXT
   )`,
  // The health probe counts open, unacknowledged findings older than a day
  // once a minute: by this index it reads only those, never the table.
  `CREATE INDEX IF NOT EXISTS idx_reconcile_findings_open ON reconcile_findings (resolved_at, acknowledged_at, first_seen_at)`,
  // Where an incremental read got to (Mercado Pago's payments by last update).
  `CREATE TABLE IF NOT EXISTS reconcile_state (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  // Version 10: the Libro de Reclamaciones (complaints.js, complaints-api.js).
  //
  // One counter row per Lima year: a Hoja's number is `seq` padded to nine
  // digits and the year, and the counter is bumped in the same batch as the
  // row is inserted, so numbers are never shared and never skipped.
  //
  // What the consumer typed (name, document, address, phone, email, the
  // parent's details, the detail and the request) is in `sealed`, AES-GCM
  // under the COMPLAINTS_KEY secret and bound to the row's id; the answer is
  // in `answer_sealed`, bound to `<id>:answer`. Everything else is what the
  // admin list and the retention sweep need without opening a row: numbers,
  // dates, the two boxes, and the provider as stated on the Hoja (public
  // business data). No IP address, ever. `content_hash` is the fingerprint
  // printed on the consumer's copy. Kept two years from the later of filing
  // and answer, plus 90 days (db.js sweepTargets).
  `CREATE TABLE IF NOT EXISTS complaint_counters (
     year INTEGER PRIMARY KEY,
     last INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS complaints (
     id TEXT PRIMARY KEY,
     year INTEGER NOT NULL,
     seq INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     filed_local TEXT NOT NULL,
     due_date TEXT NOT NULL,
     kind TEXT,
     item_type TEXT NOT NULL,
     minor INTEGER NOT NULL DEFAULT 0,
     answer_by TEXT NOT NULL,
     locale TEXT,
     provider TEXT NOT NULL DEFAULT '{}',
     sealed TEXT NOT NULL,
     content_hash TEXT NOT NULL,
     copy_status TEXT NOT NULL DEFAULT 'pending',
     copy_sent_at INTEGER,
     status TEXT NOT NULL DEFAULT 'open',
     answer_sealed TEXT,
     answer_channel TEXT,
     communicated_on TEXT,
     answered_at INTEGER,
     answered_by TEXT,
     UNIQUE (year, seq)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints (status, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_complaints_created ON complaints (created_at)`,
  // Version 11: the voice-type finder's live calibration (voice-calibration.js).
  // One row per browser that said its voice type and passed every check, the
  // latest only: the type, the weight it carries, and what the test measured
  // (MIDI notes, rounded to half a semitone). No account, email or address.
  // Kept as long as the events are, and deleted with them by /v1/events/forget.
  `CREATE TABLE IF NOT EXISTS voice_labels (
     cid TEXT PRIMARY KEY,
     at INTEGER NOT NULL,
     type TEXT NOT NULL,
     weight REAL NOT NULL,
     cues TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_voice_labels_at ON voice_labels (at)`,
  // The anchors the labels give, worked out at most every few minutes and
  // served from this one row, so the public route reads one row, not every
  // label. `changed_at` is when a label last arrived or left.
  `CREATE TABLE IF NOT EXISTS voice_calibration (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     computed_at INTEGER NOT NULL,
     changed_at INTEGER NOT NULL,
     body TEXT NOT NULL
   )`,
  // Version 12: the voice-type finder's anonymous counts (voice-counts.js).
  // How many singers' first quiet tests in a month the finder named each type
  // first (or named none), and how many semitones their range spanned. No
  // browser id, address, account, day or time: nothing in a row ties it to a
  // visit, so /v1/events/forget has nothing of one browser's to delete here.
  `CREATE TABLE IF NOT EXISTS voice_counts (
     month TEXT NOT NULL,
     type TEXT NOT NULL,
     span INTEGER NOT NULL,
     n INTEGER NOT NULL,
     PRIMARY KEY (month, type, span)
   )`,
  // Version 13: admin safeguards (admin-safety.js), new tables only, because
  // this runner has no ALTER path.
  //
  // How a session was opened, for Google sessions only: admin work needs a
  // Google sign-in under twelve hours old. Swept with its session.
  `CREATE TABLE IF NOT EXISTS session_methods (
     session_id TEXT PRIMARY KEY,
     method TEXT NOT NULL,
     created_at INTEGER NOT NULL
   )`,
  // One row per admin request: who (account id), what (route or action), on
  // whom (account id or code), how it ended, and the operator's reason with
  // any email address blanked. `ref` names the grant a write made or took
  // back. `request_id` is the idempotency key "give Pro" sends, unique per
  // admin, so a retry after a lost answer finds the first grant here instead
  // of making a second. One table rather than two keeps the sweep inside D1's
  // 50 queries per invocation (housekeeping-edges.test.mjs). Kept 400 days.
  `CREATE TABLE IF NOT EXISTS admin_audit (
     id TEXT PRIMARY KEY,
     actor_id TEXT,
     action TEXT NOT NULL,
     target TEXT,
     ref TEXT,
     request_id TEXT,
     status TEXT NOT NULL,
     detail TEXT,
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit (created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_admin_audit_target ON admin_audit (target, created_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_audit_request
     ON admin_audit (actor_id, request_id) WHERE request_id IS NOT NULL`
];
