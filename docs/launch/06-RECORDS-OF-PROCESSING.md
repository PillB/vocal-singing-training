# Records of processing, and deleting an account

**Written 8 December 2026, updated 14 December** for the voice-type
finder's two tables (`voice_labels`, `voice_calibration`), which the test
below caught missing as soon as main was merged in, **and 15 December** for
its anonymous counts (`voice_counts`, [66 §22](../66-VOICE-TYPE-FINDER.md)),
caught the same way. What the account worker's database keeps, why,
for how long, who else receives it, and what happens to each table when a
person deletes their account. DS 016-2024-JUS asks a controller to keep this
record; counsel's question 10 ([05](05-COUNSEL-BRIEF.md)) is whether it also
needs registering, and the article behind each legal basis.

The source is `data/privacy/ropa.v1.json`. `tests/node/ropa.test.mjs` fails
when:

- a table in `workers/entitlements/src/schema.js` is missing here, or a table
  listed here no longer exists;
- a table marked "deleted" is not emptied by `DELETE /v1/me`, or one that is
  emptied is marked anything but deleted or anonymous;
- a table kept after deletion names no law that requires it;
- someone who receives data is not named on `privacy.html`, or the page
  names an email provider that receives nothing. The service that sends the
  sign-in code (Resend, Brevo or MailerSend) receives addresses only once
  `EMAIL_PROVIDER` in `workers/entitlements/wrangler.toml` picks it, so the
  page names that one provider, in both languages, from the commit that sets
  it (docs/40-GO-LIVE-GATE.md step 7), and none while it is empty. A first
  version named all three while none was set; `tests/rt2-p2-privacy-recipients.spec.js`
  caught it on 14 December 2026.

## Deleting an account

`DELETE /v1/me` with the account's own email typed back as `confirm` erases
the account in one database batch: every table marked "deleted" below.
`workers/entitlements/test/erasure.test.mjs` gives two people a row in every
table that can hold one and erases one of them. It then reads every table
SQLite holds, including any added after this was written, and finds nothing
that names the erased person: not their id, email, Google subject, browser
id or checkout reference. The other person keeps every row. If the browser
sends its analytics id as `cid`, its anonymous statistics and any voice-type
label it sent go too, as the footer's "borrar" removes them; otherwise they
expire after 180 days.

What an anonymous event may carry is also fixed now: the worker keeps, for
each event, only the keys the site sends with it (`EVENT_PROPS` in
`workers/entitlements/src/events.js`), and the browser drops every other key
before an event leaves (`WIRE_PROPS` in `js/analytics.js`).
`tests/node/event-props.test.mjs` reads every call that sends an event in
`js/` and holds both lists to them exactly. When main was merged in on
14 December it caught the voice finder's new `finder_label` and `via` keys
missing, which would have turned every voice label away at the worker.

It is refused:

- **without the email typed back** (`confirm_email`), so a stolen session or
  a mis-tap cannot delete an account in one request;
- **for an operator** (`operator_account`): their id is on grants they issued
  and complaints they answered, so an operator is removed by hand;
- **while a subscription it answers for still renews** (`subscription_open`,
  with the rail): one it pays for, one the provider's evidence says its
  address bought (claimed or not), or one it holds that nobody else pays
  for. The provider would go on charging a person with no account. Cancel
  first in the provider's portal, then delete. A gift it only holds does not
  block it: the payer keeps the billing and can cancel.

Payer evidence (the keyed fingerprint of the buyer's address that a
provider's webhook files) goes with the buyer it fingerprints, and with the
licences the account pays for. Another buyer's evidence on a licence the
account only holds stays with that buyer.

What stays, and why: the payment ledger and the revenue rows under the
licence id alone (tax records, Código Tributario art. 87 inc. 7), open
reconciliation findings, and the sealed Hojas de Reclamación (DS 011-2011-PCM
art. 12: two years). None of them holds the person's email or account id.
What the payment providers hold (Mercado Pago, Creem) is theirs to delete
under their own notices.

Not built yet: a button for it in the account panel. The route answers today;
the page needs a confirmation screen in both languages that asks for the email
and explains the three refusals. That is a separate change, because it adds a
script to the page bundles.

## The record

<!-- ropa:start (node qa/launch/ropa.mjs --write) -->
| Table | Purpose | Personal data | Basis | Kept for | On account deletion |
|---|---|---|---|---|---|
| `schema_meta` | which schema version the database holds | none | operation of the service | forever | holds no data about a member |
| `accounts` | the account: who signs in, their language and trial use | email, display name, locale, role, dates | the account the person asked for (contract) | until the person deletes the account | deleted by DELETE /v1/me |
| `identities` | link a Google sign-in to the account | Google subject id | the account the person asked for (contract) | until the person deletes the account | deleted by DELETE /v1/me |
| `sessions` | keep a device signed in | hash of the session token, dates | the account the person asked for (contract) | expiry plus 1 day (db.js sweep), or account deletion | deleted by DELETE /v1/me |
| `session_methods` | how each session was opened (emailed code or Google), so admin work can ask for a recent Google sign-in | session id, method, date | security of the admin routes | the session's life plus 1 day (db.js sweep), or account deletion | deleted by DELETE /v1/me |
| `login_codes` | email sign-in codes | normalized email, hash of the code | the account the person asked for (contract) | 1 hour after expiry or use (db.js sweep), or account deletion | deleted by DELETE /v1/me |
| `grants` | trials, gifted months and manual comps | account id, plan, dates, operator note | the account the person asked for (contract) | until the person deletes the account | deleted by DELETE /v1/me |
| `gift_codes` | gift codes an operator issues | code, plan, operator id | operation of the service | until revoked | holds no data about a member (names no member: created_by is an operator) |
| `gift_redemptions` | which account redeemed which code | account id, code | the account the person asked for (contract) | until the person deletes the account | deleted by DELETE /v1/me |
| `license_links` | whose paid licence this is | account id, licence id | the account the person asked for (contract) | until the person deletes the account | deleted by DELETE /v1/me |
| `checkout_refs` | a checkout the worker opened, until it binds | account id, provider checkout id | the account the person asked for (contract) | 30 days (db.js sweep), or account deletion | deleted by DELETE /v1/me |
| `checkout_attempts` | one open checkout per account (no double charge) | account id, the request sent to Creem | the account the person asked for (contract) | 30 days after it closes (db.js sweep), or account deletion | deleted by DELETE /v1/me |
| `checkout_reviews` | a second subscription paid by mistake, to refund | account id, licence ids | the account the person asked for (contract) | until the person deletes the account | deleted by DELETE /v1/me |
| `license_payers` | who may manage a paid licence's subscription | account id, licence id, proof kind | the account the person asked for (contract) | until the person deletes the account | deleted by DELETE /v1/me |
| `payer_evidence` | proof that an account holds the payer's mailbox | HMAC of the payer's email (never the address) | the account the person asked for (contract) | until the person deletes the account | deleted by DELETE /v1/me |
| `license_link_audit` | moves of a paid licence between accounts | account ids, licence id, reason | security of payments | until the person deletes the account | deleted by DELETE /v1/me |
| `admin_audit` | log of what admins did (gifts, take-backs, account switch-off) and of refused tries at admin routes | admin's account id, the account or gift code acted on, the admin's reason with addresses blanked, dates | security of the accounts and accountability for admin access | 400 days (db.js sweep), or deletion of the account it names | deleted by DELETE /v1/me |
| `progress` | saved practice progress, synced between devices | practice history per profile | the account the person asked for (contract) | until the person deletes it or the account | deleted by DELETE /v1/me |
| `rate_limits` | abuse limits on sign-in and analytics | normalized email (sign-in), daily-rotating IP code, browser id | security of the service | 1 day after the window (db.js sweep), or account deletion for the email bucket | deleted by DELETE /v1/me |
| `events` | anonymous usage statistics | browser's random id, event names, the properties listed for each event (EVENT_PROPS); finder_label also carries a voice type and five notes the voice test measured | consent: the person can switch it off and erase it (privacy page) | 180 days (db.js sweep) | keyed by a random browser id the server cannot tie to an account; erased when the browser sends that id (not linked to the account; erased with it when the browser sends its id, or any time from the footer) |
| `exposures` | which experiment arm a browser saw | browser's random id, arm | consent, as events | 180 days (db.js sweep) | keyed by a random browser id the server cannot tie to an account; erased when the browser sends that id (as events) |
| `ingest_daily` | daily counts of accepted and refused events | none | operation of the service | 180 days (db.js sweep) | holds no data about a member |
| `health_flags` | operational alarms | none | operation of the service | until cleared | holds no data about a member |
| `reports` | problem reports from the site | what the person wrote, page, optional contact, account id when signed in | the person's request for help | 180 days after closing (db.js sweep), or account deletion | deleted by DELETE /v1/me |
| `ledger_kv` | the payment ledger: each licence's paid state | licence id, provider ids, dates (no email, no account id) | tax and accounting records of each charge | licence records kept; indexes expire (db.js sweep) | kept after the account is deleted, because a law requires it; holds no email and no account id: Código Tributario art. 87 inc. 7 and art. 43: books and records kept while the tax can be assessed (four years from the year after it falls due) |
| `ledger_tx` | the ledger's transaction markers | none | operation of the service | removed when each transaction ends | holds no data about a member |
| `revenue_events` | one row per charge, refund or chargeback | licence id, provider reference, amount (no email, no account id) | tax and accounting records | kept; append-only by trigger | kept after the account is deleted, because a law requires it; holds no email and no account id: Código Tributario art. 87 inc. 7 and art. 43, as ledger_kv |
| `reconcile_runs` | the operator's reconciliation runs | operator id, counts | accuracy of the payment records | 400 days (db.js sweep) | holds no data about a member (names an operator, never a member) |
| `reconcile_findings` | mismatches between providers and the ledger | licence id, provider detail (no email, no account id) | accuracy of the payment records | 180 days after resolved (db.js sweep) | kept after the account is deleted, because a law requires it; holds no email and no account id: accuracy of tax records while a finding is open (Código Tributario art. 87 inc. 7) |
| `reconcile_state` | the reconciliation's cursors | none | operation of the service | forever | holds no data about a member |
| `complaint_counters` | the next number in the Libro de Reclamaciones | none | legal obligation | forever: a number is never issued twice | holds no data about a member |
| `complaints` | Hojas de Reclamación, sealed | what the consumer filed: name, document, address, contact, minor's guardian; sealed with a key outside the database | legal obligation (Libro de Reclamaciones) | two years from the later of filing and answer, plus 90 days (db.js sweep) | kept after the account is deleted, because a law requires it; holds no email and no account id: DS 011-2011-PCM art. 12 (Reglamento del Libro de Reclamaciones): kept at least two years |
| `voice_labels` | calibrate the voice-type finder from the types teachers gave | browser's random id, the voice type the person chose, who gave it and when, five notes the test measured (half-semitone), the weight it carries | consent: sent only when the person presses Send under a result, with the statistics switched on | 180 days (db.js sweep), the latest label per browser | keyed by a random browser id the server cannot tie to an account; erased when the browser sends that id (not linked to the account; erased with it when the browser sends its id, and by the footer's forget) |
| `voice_calibration` | the anchors the labels give, served to every visitor of the voice test | none: medians over at least three labels' weight, no browser id | operation of the service | one row, replaced when it is worked out again | holds no data about a member |
| `voice_counts` | how often the voice-type finder named each type first, and how many semitones the range spanned, in singers' first tests; the shares are shown to every visitor once there are 1,000 | none: a month, a voice type (or none), a whole number of semitones and how many tests had them; no browser id, address, account, day or time | consent: sent only with the statistics switched on, once per profile | kept as monthly counts; nothing in a row is about one person | holds no data about a member (one test's count cannot be told apart from the others, so it cannot be deleted on its own; the privacy page says so) |

| Who receives data | Role | Where |
|---|---|---|
| Cloudflare | processor: runs the worker, D1 and KV | United States |
| GitHub Pages | processor: serves the site (sees the IP address) | United States |
| Resend | processor: sends the sign-in code email when EMAIL_PROVIDER is resend | United States |
| Brevo | processor: sends the sign-in code email when EMAIL_PROVIDER is brevo | to confirm before it is configured |
| MailerSend | processor: sends the sign-in code email when EMAIL_PROVIDER is mailersend | to confirm before it is configured |
| Google | identity provider when the person chooses Google sign-in | United States |
| Mercado Pago | payment provider, on its own pages | Peru |
| Creem (Armitage Labs OÜ) | merchant of record: sells the subscription in its own name | Estonia |
<!-- ropa:end -->

The legal bases are written in words on purpose. The article for each, and
whether "security of the service" stands as a basis under DS 016-2024-JUS,
is counsel's to confirm.
