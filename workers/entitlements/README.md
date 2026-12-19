# Entitlements worker (`vocal-studio-entitlements`)

Current operator entry point: [`../../wrangler.sh`](../../wrangler.sh), starting
with `--plan`. See the [deployment/ownership map](../../docs/53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md)
for verified locations and ignored private records. Existing-worker updates
must use freshly fetched main and a verified target; legacy `setup.sh` is a
first-creation tool, not account discovery or a data migration.

The server half of Pro. GitHub Pages cannot hold a secret key or verify a
`Stripe-Signature`, so everything that decides *whether someone actually paid*
lives here, in a Cloudflare Worker.

It does four things:

1. Receives **Stripe** and **Mercado Pago** webhooks and verifies their
   signatures before reading a single field.
2. Stores one **entitlement record per subscription** in KV
   (`plan`, `status`, `periodEnd`, provider ids).
3. Issues short-lived **ECDSA P-256 (ES256) license tokens** that the browser
   verifies offline against a published public key.
4. Re-issues those tokens on demand, so a cancellation or a failed renewal
   stops Pro at the next re-check instead of "whenever the user clears
   localStorage".

Zero npm dependencies: plain ES modules, WebCrypto, `fetch`.

```
Checkout (Stripe / Mercado Pago)
  → signed webhook  → verify signature → (Mercado Pago: re-read state from the API)
  → KV upsert (idempotent by event id, keyed on subscription id)
  → POST /v1/claim {sessionId}     → { licenseId, token }
  → browser stores licenseId, verifies token against the public JWK
  → POST /v1/license {licenseId}   → fresh token (revocation + renewal propagate)
```

## Token format

Compact JWS-like, three base64url parts joined by `.`:

| Part | Content |
|------|---------|
| header | `{"alg":"ES256","typ":"VSL","kid":"<LICENSE_KEY_ID>"}` |
| payload | `{"iss":"vocal-studio-entitlements","sub":"<licenseId>","aud":"<SITE_ORIGIN>","plan":"pro_monthly"\|"pro_yearly","status":"active"\|"past_due"\|"canceled","provider":"stripe"\|"mercadopago","iat":<unix s>,"exp":<unix s>,"periodEnd":<unix s or null>}` |
| signature | ECDSA P-256 / SHA-256 over ASCII `header.payload`, raw IEEE-P1363 64 bytes, base64url, unpadded |

`sub` (the license id) is 32 random bytes as base64url. It doubles as the bearer
"license key" the client stores. Lifetime is `LICENSE_TTL_SECONDS` (default
`259200` = 72h), **capped at `periodEnd` whenever the record has one** — see
"Access ends at the end of what was paid for" below.

Stored records have a fourth status, `pending`: a checkout completed but the
money has not arrived yet (delayed payment methods — bank debit, boleto, OXXO).
It never issues a token, so `pending` never appears in a payload; the routes
answer **202 `{ok:false,reason:"pending"}`** and the browser keeps polling until
`checkout.session.async_payment_succeeded` (→ `active`) or
`async_payment_failed` (→ not entitled) settles it.

A Stripe record also remembers whether its money arrived (`paid`). An unpaid
checkout sets it to `false`, and only an event that confirms a payment sets it
to `true`: `checkout.session.completed` with `payment_status` `paid` or
`no_payment_required`, `checkout.session.async_payment_succeeded`, or
`invoice.paid`. While it is `false` no token is issued, whatever the
subscription's own events say. Stripe documents that a subscription paid by a
delayed method can turn `active` before the payment settles, and stay `active`
after it fails, so those events alone never open access. Such a record answers
202 while the payment may still arrive. Once it has failed it answers 402
`{reason:"suspended"}` while the subscription is still there (its invoice can
still be paid), and 403 for a one-time payment or once the subscription is
deleted. A failure (`async_payment_failed`) is remembered the same way
(`paymentFailed`): until a payment is confirmed, no later event lifts the
record or sets it waiting again, in whatever order the events arrive. Records
stored before these fields existed have neither and go by their status alone.

A fifth stored status, `suspended`, is a subscription that stopped paying
without being cancelled (Stripe `unpaid` or `paused`, or a Stripe status this
worker does not know). It never issues a token either, and the routes answer
**402 `{ok:false,reason:"suspended"}`**: there is nothing to wait for, but a
payment can still bring it back.

### 402 or 403: whether a payment can still undo it

A refusal is **402 `{reason:"suspended"}`** when a later payment on the same
subscription can entitle the license again, and **403 `{reason:"inactive"}`**
when nothing can. The difference matters to the site's client as it ships
(`js/license.js`, `js/billing.js`): on a 403 it deletes the stored license id,
and stops retrying a checkout's claim on `inactive`; on any other refusal it
keeps both. A browser with no account that has forgotten its license never asks
for it again, so a 403 for something a payment later undoes would lose that
customer's Pro for good.

402, on a subscription that has not been deleted:

- `suspended` (Stripe `unpaid` or `paused`): paying the open invoice, or
  resuming, makes it active again;
- `past_due` once its paid period is over: a renewal in dunning that the
  provider is still retrying. Creem's `subscription.expired` is this ("Payment
  retries can happen at this stage"), and when a retry goes through,
  `subscription.paid` gives Pro back to the same browser (red team rt2,
  truth-1);
- a delayed payment that failed, with nothing paid since: Stripe keeps the
  subscription and its invoice can still be paid (`/v1/claim` answers 402 too,
  so the site keeps the checkout and claims it again on each visit for a week,
  and from the pricing panel's re-check button after that);
- a Mercado Pago subscription still `authorized` whose period ended when a
  charge's money went back (a refund or a chargeback): it charges again.
- a Stripe subscription still `active` whose period a refund ended while a
  later period was on record with no payment for it known yet (a switch to
  yearly whose invoice is processed after the refund of month one): that
  period's own payment gives it back (VG-132).
- a Stripe subscription still `active` whose period is over with a renewal
  that failed and has not been paid since, when only the failed invoice has
  been processed (VG-103: the invoice is not the status) and the
  subscription's own `past_due` has not arrived. Stripe retries the card,
  and a retry that goes through gives Pro back. How long Pro should last
  meanwhile is QA-W-07's grace, still the operator's (docs/33). The same
  holds for a Creem subscription set to cancel while a debt is still open.

- a Creem subscription that still reads `active`, not set to cancel, whose
  period is over: its renewal has not been paid yet. A renewal that failed
  reads `active` from its period end until Creem's daily check sends
  `subscription.expired` ("Creem checks once a day for subscriptions whose
  `current_period_end_date` fell on the previous day"), and every other event
  in the retry period carries the same `active` snapshot. It used to answer
  403 there, and a browser without an account that asked in that window
  forgot the licence it gets Pro back with when the retry goes through
  (found reviewing the merge, 2026-11-23). A refund or a chargeback makes it
  403 only when the money that went back is the period's own payment's
  (`periodMoneyBackAt`, from the record's `reversedPayments`): the worker
  reads a Creem reversal by the transaction it names, not by when that
  transaction was charged (the payload carries it; reading it is VG-137), so
  one of an older month takes the record's one-reversal slot with the latest
  charge's time, and read from the slot a chargeback of month one after
  month two ran out answered 403 (VG-134). A reversal that names another
  payment than the period's buyer is an older month's, even when the record
  holds no fact of that payment: every record `main` wrote has none, and
  reading such a payment as the newest charge ended paid months with 403
  after the redeploy (round 9's red team). The cost: the newest month's lost
  notice, then its money back, waits at 402 where 403 is right (VG-137).

403 for everything else that is refused: a deleted Stripe subscription, a
cancelled Creem one or one set to cancel (`scheduled_cancel`, or an `active`
snapshot carrying `canceled_at`: no payment undoes it), a Creem period a
refund or a chargeback of its own payment ended, a paused or cancelled
Mercado Pago one, a one-off payment that failed, was never paid or was
refunded, a setup session, and a Stripe period that ran out while the
subscription still reads `active`.

**What a suspended customer keeps.** No new token is issued, but the site's
client keeps the token it already holds until that token expires: at most
`LICENSE_TTL_SECONDS` (72h by default) after it was issued, and never past the
`periodEnd` it carries. Answering 403 would only shorten that to the first
page load once the token is `revalidateHours` old (24h by default), at the cost
of the license. After the payment, the next `/v1/license` call (any page load
once the old token has expired or is a day old) gets a token again.

## Routes

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/v1/webhooks/stripe` | Signed Stripe events. 400 on a bad signature. |
| POST | `/v1/webhooks/mercadopago` | Signed Mercado Pago notifications; state is then re-read from the MP API. |
| POST | `/v1/claim` | `{provider, sessionId}` → `200 {ok, licenseId, token, entitlement}`, `202 {ok:false,reason:"pending"}` while the webhook is still in flight *or* while an async payment settles, `402 {reason:"suspended"}` and `403 {reason:"inactive"}` as for `/v1/license`, `404` for garbage, `429 {reason:"rate_limited"}` once a Mercado Pago payment number's budget is spent (`MP_CLAIM_IP_LIMIT`, `MP_CLAIM_DEPLOYMENT_LIMIT`, below). |
| POST | `/v1/license` | `{licenseId}` → a fresh token from live KV state. `404` unknown, `202 {reason:"pending"}` while an async payment settles, `402 {reason:"suspended"}` while a later payment can still bring it back, `403 {reason:"inactive"}` once nothing can (see "402 or 403" above). |
| GET | `/v1/jwks` | The public key as a JWK set, with `kid`. |
| GET | `/v1/health` | `{ok, stripeConfigured, mercadopagoConfigured, signingKeyConfigured, siteOrigin, accountsConfigured, authMethods}` — booleans and the public Google client id only. |

Accounts, grants and saved progress (all of these need the `DB` binding; without
it every one of them answers `503 {reason:"accounts_not_configured"}` and the
routes above are untouched):

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/v1/auth/methods` | Which sign-in methods this deploy actually has. |
| POST | `/v1/auth/email/start` | `{email}` → emails a 6-digit code. Always `200` with the same body, known address or not. |
| POST | `/v1/auth/email/verify` | `{email, code}` → `{token, account, entitlement, licenseToken}`. |
| POST | `/v1/auth/google` | `{credential}` — a Google ID token, verified against Google's JWKS. |
| POST | `/v1/auth/logout` | Drops the bearer session. |
| GET | `/v1/me` | The account, its entitlement, and a fresh license token when entitled. `billingRails` names each rail on which the account has an open subscription that is not waiting for its first charge (`isManagedSubscription` in `src/license.js`): a renewal being retried after the paid period is there, so the page can offer "Manage or cancel"; a one-off payment, a preapproval nobody authorized and a cancelled subscription are not. |
| POST | `/v1/me/link` | `{provider, sessionId}` or `{licenseId}` — attaches a checkout the visitor paid for anonymously. Holding either is Pro, first come; it is never billing authority (issue61). The account becomes the licence's payer only on proof (`src/payers.js`): the provider-signed buyer address equals the account's, and the account has proved that address (signed in by emailed code, or with Google on Gmail); the proof is recorded as `checkout` when the account also opened that very checkout, else `payer_email`. A payer's link moves Pro off an account that only held a copy, with a `license_link_audit` row, never off the account whose own checkout the payer paid (a gift). `409 already_linked` when another account holds it and this one is not its payer. |
| POST | `/v1/me/checkout` | `{plan, returnPath}` → `{url}`. Opens a Creem checkout for the signed-in account: a random `request_id` (`vtr_` + 22 base64url characters) is stored in D1 `checkout_refs` for 30 days, and the `checkout.completed` webhook binds the licence to that account (VG-83). `503 checkout_unconfigured` until `CREEM_API_KEY`, the webhook secret and a product id are set. `409 {ok:false, reason:"subscription_open", provider}` while the account already has an open subscription on any rail (`isOpenSubscription` in `src/license.js`, the same test as `billingRails`, plus one whose first charge is on its way), so the worker does not open a second subscription that would charge beside the first. A plan change goes through the provider's own pages. A refunded or charged-back Creem subscription is open until Creem says it is cancelled, in `subscription.canceled` or in the subscription the refund or dispute embeds. One payable checkout per account at a time (issue60, D1 `checkout_attempts`, primary key on the account, taken before any call to Creem): `409 checkout_pending {retryAfter}` while another request of the account is talking to Creem; `200 {resumed: true}` with the same page for the same plan and currency while Creem says it can still be paid; `409 checkout_open {plan, currency, url}` for another plan or currency meanwhile (Creem cannot expire a checkout); `409 checkout_completing {plan}` while Creem says it is paid and the webhook has not bound it (an hour of that raises the `checkout_unbound` health flag). A retry after an unknown outcome sends the same `request_id` and the same body; another purchase or a 4xx gets a new one. Not covered: a static payment link, which never reaches the worker. |
| POST | `/v1/me/billing-portal` | → `{url}`. Creem's customer portal for the account's own Creem customer, where a subscriber manages or cancels (VG-86). Only for a licence the account is the payer of (`license_payers`, or the provider-signed buyer address matching its proven address, recorded on the way), whether or not it holds that licence's Pro; never for one it only holds: `403 {reason: "payer_unverified", providers, recovery}`, with no call to Creem (issue61). `recovery` is `email_code` when Creem named the account's own address as the buyer but the account has not proved it (a Google sign-in off Gmail: one emailed-code sign-in opens it), `creem_own` for the same case where this worker cannot email a code (Creem's own sign-in with that address), else `creem_login` (Creem's own sign-in, by whoever paid). A `checkout.completed` that names no buyer address (Creem changed the event's shape, or no key to fingerprint it) keeps the payment and Pro, gives billing authority to no one, and raises the `payer_evidence_missing` health flag. The body is ignored: the browser never names a customer or an account. `404 no_portal` with nothing to manage, `503 portal_unconfigured` without `CREEM_API_KEY`. |
| POST | `/v1/me/trial` | Starts the one free trial. `409 {reason:"trial_used"}` the second time. |
| POST | `/v1/me/redeem` | `{code}` — redeems a gift code. |
| GET/PUT/DELETE | `/v1/me/progress` | Saved progress for one profile. `PUT` takes `{profileId, doc, baseRev}` and answers `409` with the server's copy when the revision moved. |
| GET | `/v1/admin/funnel?days=N` | The account and trial funnel, one proportion per step with a Wilson interval, conditional on the step before it. Not an A/B comparison — it finds a step nobody gets through, and cannot detect a few points of improvement. |
| POST/GET | `/v1/admin/gift-codes` | Mint or list gift codes. |
| POST | `/v1/admin/gift-codes/revoke` | Stop a code being redeemed again. |
| POST/GET | `/v1/admin/grants` | Gift months straight to an email, or list an account's grants. |
| POST | `/v1/admin/grants/revoke` | Take a gifted month back. |
| GET | `/v1/admin/account` | Look an account up by email. |
| POST | `/v1/admin/sweep` | Delete expired sessions, codes and rate-limit rows, and events, exposures and ingest counters past 180 days. |

Anonymous usage events and A/B results (`src/events.js`; also need `DB`):

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/v1/events` | A batch of up to 25 events from the site's beacon (`text/plain` JSON). `200 {ok, accepted, dropped}`; `202` and nothing stored for GPC (`sec-gpc: 1`), automated user agents, `EVENTS_ENABLED=false`, or the day's `EVENTS_DAILY_CAP`; `403` from any origin but `SITE_ORIGIN`; `429` past a limit (below). |
| POST | `/v1/events/forget` | `{cid}` → deletes every event and exposure for that browser id: `200 {ok, deleted: {events, exposures}}`. Sent by the guide's opt-out switch. Always allowed (GPC and the kill switch do not stop a deletion); origin-checked, 30 per address per hour. |
| GET | `/v1/admin/experiments` | Every registered experiment with exposures per arm and the sample-ratio check, plus `ingest`: the last 7 days of ingest counters and when the last event arrived. |
| GET | `/v1/admin/experiments/results?experiment=KEY` | The preset primary metric and guardrails per arm, the sample-ratio check, the instrumentation check (`eventMix`), where the test stands against its plan (`horizon`), and a one-word `readMe`. `event`/`kind`/`from`/`to` ask for one exploratory metric instead; `control` and `weights` override the registry's. `404` for a key not in the registry. |

The Libro de Reclamaciones (`src/complaints-api.js`, docs/70):

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/v1/complaints` | A Hoja de Reclamación, with no sign-in. `200 {ok, complaint: {id, number, filedAt, filedLocal, dueDate, kind, copyStatus, emailed, fingerprint, provider, text}}`; `400 {reason, fields}` lists every missing legal-minimum field at once; `403` from any origin but `SITE_ORIGIN`; `429 rate_limited` or `too_busy`; `503 complaints_disabled` without `COMPLAINTS_KEY`. What the consumer typed is sealed (`src/complaints-crypto.js`); the copy is emailed at once and `copyStatus` says whether it went. |
| GET | `/v1/admin/complaints?status=open\|answered\|all` | The book, newest first, opened, with `daysLeft`, `overdue`, `integrity` and counts. `before`/`beforeId` page it. |
| POST | `/v1/admin/complaints/answer` | `{id, answer, channel: "email"\|"other", communicatedOn?}`: records the answer once (`409` for a second). With `email` the worker sends it first and records nothing if it did not go; nothing is sent unless it can be sealed. |
| POST | `/v1/admin/complaints/copy` | Sends a Hoja's copy to its consumer again and records how it went. |

Admin routes require a session whose email is in `ADMIN_EMAILS`; that list is
read per request, so removing an address revokes it on the next deploy.

### Reading an A/B result

`EXPERIMENT_PRESETS` in `src/events.js` is the registry: for each experiment
its arms and weights (the same as `js/experiments-config.js`; a test fails if
they differ), what it is judged on, and its **plan** — `nPerArm` people per arm
and at least `minDays` days since the first exposure. An exposure for a key or
an arm not in the registry is kept as a plain event and never counted.

- **Fixed horizon.** The result is read on the people exposed up to the moment
  the last arm reached `nPerArm`, once all of them are past their longest
  metric window and `minDays` have passed (`horizon.readyAt`). Before that the
  answer has each arm's counts and intervals but no differences and no
  p-values (`withheld: true`), and `readyAt` is an estimate from the arrival
  rate (`estimated: true`). After it the answer no longer changes, so looking
  again cannot move it.
- **`readMe`**, most serious first: `srm` (the split does not match the
  weights, chi-square p < 0.001), `instrumentation` (an arm does not send an
  event the result reads, or `app_open` arrives at different rates per arm),
  `too_early`, `small_sample` (an arm under 30), `ok`. The sample-ratio and
  instrumentation checks are always in the answer.
- **Metrics must be sent by every arm.** Each preset lists, per arm, the events
  that come from the screens the arms differ in (`armEvents`); none of them may
  be a metric (`presetProblems`, run by the tests). `tests/ab-events.spec.js`
  runs the real site in every arm of every experiment and checks that each
  metric's event is sent the same number of times in each.
- **Exposures are re-asserted.** Every `app_open` carries `x_<key>: <arm>` for
  each switched-on experiment the browser has been exposed to. The first
  exposure the worker receives is kept (`INSERT OR IGNORE`), so this only fills
  in exposures whose own beacon never arrived.

### Event limits

| Limit | Value | Why |
|-------|-------|-----|
| Requests per browser id | 180 / hour | The site sends about 65 in an hour of practice; this only stops one browser stuck in a loop. |
| Requests per address | 3000 / hour | A backstop. A class of twelve on one wifi sends about 780. |
| New exposures per address | 100 / UTC day | Fabricated exposures are what could move a result. Events over the cap are kept, and the next `app_open` re-asserts. |
| Body | 16 KB, 25 events | A full batch is about 6 KB. |

### What the events tables hold, and for how long

| Table | Holds | Kept |
|-------|-------|------|
| `events` | Event name (from a fixed list), flat id-like props (no free text), the random browser id, the visitor's local day and time-zone offset, and when it arrived. | 180 days |
| `exposures` | Experiment, browser id, arm, when and on which local day the first exposure arrived. | 180 days |
| `ingest_daily` | UTC day, a reason from a fixed list (`accepted`, `unknown_event`, `origin_not_allowed`, `rate_limited`, `exposure_new`, `exposure_recovered`, …), a count. No id, no address. | 180 days |
| `rate_limits` | `ev:` and `exn:` buckets keyed by an HMAC of the address and the UTC day under a secret key (not reversible without it); `evc:` buckets keyed by the browser id. | Deleted by the daily sweep, within two days |

No IP address, user agent, account id or email is stored with any of it. The
daily cron (`17 9 * * *`) runs the sweep, and `/v1/events/forget` deletes one
browser's rows at once. privacy.html and the guide's section 14 say exactly
this; `tests/ab-events.spec.js` fails if the fields sent and the text drift.

Sessions are bearer tokens in the `Authorization` header, not cookies:
`github.io` → `workers.dev` is cross-site, and third-party cookies are gone.

CORS is restricted to `SITE_ORIGIN` (with `OPTIONS` preflight). Bodies over
1 MiB are refused with 413. Non-`POST` on a webhook route is 405.

## Bindings

Public, committed in `wrangler.toml`:

| Var | Meaning |
|-----|---------|
| `SITE_ORIGIN` | Exact site origin, e.g. `https://pillb.github.io`. Token audience and the only allowed CORS origin. |
| `LICENSE_KEY_ID` | `kid` in the token header and the JWKS. Bump on rotation. |
| `LICENSE_TTL_SECONDS` | Token lifetime (clamped to 60…2592000). |
| `STRIPE_PRICE_PRO_MONTHLY` / `STRIPE_PRICE_PRO_YEARLY` | Optional price → plan mapping. Filling either one in also makes it an **allow-list** — see below. |
| `MP_PLAN_PRO_MONTHLY` / `MP_PLAN_PRO_YEARLY` | Optional `preapproval_plan_id` → plan mapping. |
| `CREEM_PRODUCT_PRO_MONTHLY` / `CREEM_PRODUCT_PRO_YEARLY` | Optional Creem product id → plan mapping. Filling either one in makes it an **allow-list** too, as the Stripe prices do. Creem metadata is never read for the plan (a buyer can write it). |
| `CREEM_PRODUCT_PRO_MONTHLY_EUR` / `CREEM_PRODUCT_PRO_YEARLY_EUR` | The same two plans priced in euros, VAT included, for the European Union (VG-85). Mapped to their plans and counted in the allow-list like the dollar ones, so a euro purchase becomes Pro. `POST /v1/me/checkout` with `currency: "EUR"` opens these, and refuses with 409 `currency_unavailable` for a plan with none (never falling back to dollars). `/v1/health` reports `creemEurConfigured` only with both set and everything `creemCheckoutConfigured` needs; the page shows a European € only then. |
| `CREEM_ALLOW_TEST_MODE` | `"true"` lets a Creem event whose `mode` is `test`, `sandbox` or `local` entitle. Defaults off: a test purchase moves no money, so honouring one hands out the paid tier for nothing. Switch it on to prove the rail end to end, and off again before the first real sale. An unrecognised mode entitles either way, so a live value Creem renames cannot silently stop every sale. |
| `TRIAL_DAYS` | Length of the free trial, in days. One per account, ever. Default 7. |
| `TRIAL_LEN_EXPERIMENT` | `"on"` runs the trial-length A/B test (`trial_len_2026_11`): each account's trial is 7 or 14 days, assigned from its account id. **It overrides `TRIAL_DAYS`** — with the test on, that setting is ignored. Off (the default) everybody gets `TRIAL_DAYS`. It also needs `LICENSE_ID_KEY` or `LICENSE_PRIVATE_KEY_PKCS8_B64` to key the assignment with; without one the test stays off, because an arm anyone can predict is an arm anyone can pick. The browser cannot switch this on: the `enabled` flag in `js/experiments-config.js` governs only what the statistics record. |
| `GOOGLE_CLIENT_ID` | Google Sign-In client id. Public by design. Empty disables Google sign-in. |
| `EMAIL_PROVIDER` | `resend`, `brevo` or `mailersend`. Empty disables email sign-in rather than dropping codes silently. |
| `EMAIL_FROM` / `EMAIL_FROM_NAME` | Sender of the code emails. Must be a verified sender at the provider. |
| `EVENTS_ENABLED` | `"false"` stops recording anonymous events at once (nothing is stored, not even counters). Deletions still work. |
| `LIBRO_PROVIDER_NAME` / `LIBRO_PROVIDER_RUC` / `LIBRO_PROVIDER_ADDRESS` | The provider as every Hoja de Reclamación states it: full name (a natural person's own name for a RUC 10), RUC, and the establishment's address. Public business data, so `[vars]`. Must equal the provider block of `libro-de-reclamaciones.html` (`tests/node/libro-config.test.mjs`). Empty prints `[dato pendiente]` on the Hoja, never anything invented; the go-live test fails while they are empty and anything is on sale. |
| `COMPLAINTS_ENABLED` | The Libro de Reclamaciones (`POST /v1/complaints`). On when absent, as long as `COMPLAINTS_KEY` is set; `"false"` closes it, and the page then shows the consumer their whole Hoja to keep and where else to send it. Closing it after the first sale leaves the provider without a working book, which is an infraction. |
| `LIBRO_PROVIDER_SITE` | The virtual establishment every Hoja names: the shop's own address (`https://pillb.github.io/vocal-singing-training/`), as the page states it. Falls back to `SITE_ORIGIN`. |
| `LIBRO_NOTIFY_EMAILS` | Optional. Comma-separated addresses told "Hoja N° … arrived, due on …" (number, kind and date only, nothing the consumer typed). Falls back to `ADMIN_EMAILS`. Needs the email provider. |
| `REPORTS_ENABLED` | Problem reports and ideas from the site. Unlike `EVENTS_ENABLED` this defaults **on** when absent. `"false"` closes the route; the form then shows the reporter their own text to copy, so nothing they typed is lost. |
| `SOURCE_SHA` | Set by the deploy wrapper (`./wrangler.sh`), never by hand: the main commit this worker was built from, reported as `sourceSha` by `/v1/health` (`null` for a worker deployed any other way, or a value that is not a whole commit id). |
| `EVENTS_DAILY_CAP` | Optional. Events stored per deployment per rolling day; `10000` when absent. It exists so analytics cannot spend D1's free 100,000 rows a day and take sign-in, saved progress and the trial down with it: one stored event is three rows now and three more when the 180-day sweep deletes it, so the default leaves about 40,000 rows a day for the account layer. Past it the route answers `202 {accepted: 0, reason: "daily_capped"}` and writes nothing but the counter. On the $5 Workers Paid plan D1 has no daily limit (50 million rows written a month are included, then $1.00 a million), so raise it there. |

Secrets — **never** in this repo, only `wrangler secret put`:

| Secret | Meaning |
|--------|---------|
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` for *this* endpoint (test and live differ). |
| `MP_WEBHOOK_SECRET` | Mercado Pago webhook signing secret. |
| `CREEM_WEBHOOK_SECRET` | Creem webhook signing secret, from Developers → Webhook. Empty refuses every Creem webhook with `secret_not_configured` rather than trusting an unsigned body. |
| `CREEM_API_KEY` | Creem API key, for `/v1/me/checkout` and `/v1/me/billing-portal`. A `creem_test_…` key sends those calls to `test-api.creem.io`, a live key to `api.creem.io`; `/v1/health` reports `creemCheckoutConfigured`, `creemEurConfigured` and `creemPortalConfigured`. |
| `MP_ACCESS_TOKEN` | Mercado Pago access token, used only for server-side reads. |
| `LICENSE_PRIVATE_KEY_PKCS8_B64` | base64 PKCS#8 P-256 private key. |
| `LICENSE_ID_KEY` | Optional. The key a new license id is derived under, so two webhooks for one new customer agree on one license. Without it a key derived from `LICENSE_PRIVATE_KEY_PKCS8_B64` is used; with neither, a new license gets a random id. Set it to keep derivation stable across a signing-key rotation. Any long random string. |
| `ADMIN_EMAILS` | Comma-separated emails allowed to gift and revoke months, read A/B results and read problem reports. Not cryptographic, and the worker reads it from `env` either way — but **this repository is public**, so a value in `wrangler.toml` publishes the address in git history for ever. `secret put` it. |
| `RESEND_API_KEY` / `BREVO_API_KEY` / `MAILERSEND_API_KEY` | Only the one named by `EMAIL_PROVIDER`. |
| `COMPLAINTS_KEY` | 32 random bytes in base64 (`openssl rand -base64 32`). Seals what a consumer types into a Hoja (AES-256-GCM, bound to the row) so a D1 export or a dashboard query shows ciphertext. **Without it the Libro refuses to store anything.** Keep a copy in your password manager: losing it loses every Hoja sealed under it, and keeping them two years is a legal duty. |
| `COMPLAINTS_KEY_PREVIOUS` | Optional. The key before a rotation, so Hojas sealed under it still open. Rotate by moving the current key here and putting a new one in `COMPLAINTS_KEY`. |
| `EVENTS_IP_KEY` | Optional. The key the rate-limit buckets are an HMAC under. Without it a key derived from `LICENSE_PRIVATE_KEY_PKCS8_B64` is used; with neither, `/v1/events` answers `503`. Any long random string. |

KV: one namespace bound as `ENTITLEMENTS`.

```
event:<provider>:<eventId>            "1"                             30d TTL   idempotency
lic:<licenseId>                       record JSON                               the entitlement
claim:<provider>:<sessionOrPaymentId> licenseId                       90d TTL   ?billing=success lookup
pay:<provider>:<paymentId>            licenseId                      400d TTL   lets a refund or a dispute find what it paid for
sub:<provider>:<subscriptionId>       licenseId                                 keeps one license per subscription
paid:<licenseId>                      {paidAt?, periodEnd?}                     the latest payment confirmed (see below)
ended:<licenseId>                     {endedAt, periodEnd, periodEndIfPaid?,    the Stripe subscription was deleted
                                       paidAtWhenEnded?}
reversed:<licenseId>                  {reversedChargeAt, reversedAt,            a charge's money went back (refund, chargeback)
                                       reversedPaymentId?, reversedPayments?}
charged:<licenseId>                   chargedAt                                 when the latest charge that went through was made
owed:<licenseId>                      [[at, "owed"|"owedIfOwing"], ...]         when the subscription was said to owe money, the
                                                                                latest twelve (VG-121)
refused:<provider>:<eventId>          unix seconds                    30d TTL   when that event was first unprocessable (an MP resource
                                                                                its API refuses; a Stripe refund of a payment we do
                                                                                not know). Retried for a day, then acknowledged
```

`pay:` is a lookup rather than a repeated fact: money going back names its
payment and nothing else this worker knows, so a payment is written down the
first time it is seen beside something that does identify the license — a
checkout session, or an invoice on an API version that still names one. It
outlives a yearly plan plus the card networks' dispute windows (400 days).

`paid:`, `owed:`, `ended:`, `reversed:` and `charged:` repeat facts the record also
holds, each in a key nothing else writes, so that two webhooks processed at the
same time cannot lose them: KV has no compare-and-swap, and the later of two
concurrent writes of the record wins. Every read of a record applies them over
it. `owed:` holds the subscription's debts (a failed renewal, a subscription
said past due, unpaid, paused or waiting for its first payment: the `owed` and
`owedIfOwing` facts of the record's log), the latest twelve, written only by an
update that states one and merged with what the key holds when read again just
before the write: a payment or a return to active that rewrote it from an older
read would erase a debt processed at the same moment. A cancelled record is
read with those its log lacks and would still hold (none older than the latest
twelve facts it keeps, which could be one it trimmed with the payment that
cleared it). When one of those, or under the `ended:` key of a deletion it
never saw one of its own debts, is dated no later than the cancellation and
inside the span the log keeps whole, its period ends at the cancellation if a
debt was open then, the rule every write applies (VG-121). `reversed:` holds the latest refunded or charged-back charge, with the
payment it named when the provider named one (read back with that name, so
a refund is judged by which payment went back, not only by when it was
charged: VG-131), and every payment whose money went back, the latest twelve,
which a write merges with what the key holds when read again just before it,
so a refund written from an older copy of the record still keeps one already
in the key; and
`charged:` the latest charge that went through (and so the interval it bought),
as the record does. `paid:` holds when the latest confirmed payment was made
and the period end it named (an invoice's; a checkout names none). A key
written before it held that says `"1"`, which still means a payment was
confirmed. `charged:` and `paid:` are read again just before each write and
only move on to a later charge or payment (`paid:` never to one made after the
subscription's deletion, past one made before it), except in the race
described under "What concurrency can still do" below.

D1: one database bound as `DB`, optional. The schema is created on first use
(`ensureSchema`, every statement `IF NOT EXISTS`), so there is no migration step
to forget — deploying is enough.

| Table | Holds |
|-------|-------|
| `accounts` | One row per person. `email_normalized` is unique; `trial_used_at` is why a revoked trial does not hand out a second. |
| `identities` | `(provider, subject)` → account. `email` and `google` can both point at one account. |
| `sessions` | Only a SHA-256 of the bearer token, never the token. |
| `login_codes` | One-time codes, hashed, with an attempt counter. |
| `grants` | **Trial, gift and comp are the same row.** `revoked_at` is how any of them is taken back. |
| `gift_codes` / `gift_redemptions` | Codes and who used them. A unique index makes double redemption impossible. |
| `license_links` | Which paid licenses belong to which account. |
| `progress` | One document per `(account, profile)` with a `rev` for compare-and-swap. A first write is one guarded `INSERT ... SELECT ... ON CONFLICT DO NOTHING`, so the profile cap and "is this profile already there" are decided by the write itself rather than by a count taken just before it. |
| `rate_limits` | Per-IP and per-email counters for the sign-in routes, and the event route's buckets. |
| `events` / `exposures` / `ingest_daily` | Anonymous usage events and A/B exposures; see "What the events tables hold" above. |

`resolveEntitlement` reads the D1 grants **and** the KV paid records and returns
whichever access runs longest, so nothing is mirrored between the two and
nothing can drift. An open-ended paid subscription outranks any dated grant.

## Deploy

```bash
cd workers/entitlements

# 1. KV namespace — paste the printed ids into wrangler.toml
wrangler kv namespace create ENTITLEMENTS
wrangler kv namespace create ENTITLEMENTS --preview

# 1b. Accounts database — paste the printed id into wrangler.toml.
#     Skip this and the worker keeps working; accounts simply stay off.
wrangler d1 create vocal-studio-accounts

# 2. Signing key (prints the private key and the public JWK)
node scripts/generate-keys.mjs k1

# 3. Secrets (each one reads from stdin; nothing touches the repo)
wrangler secret put STRIPE_WEBHOOK_SECRET
wrangler secret put MP_WEBHOOK_SECRET
wrangler secret put CREEM_WEBHOOK_SECRET
wrangler secret put CREEM_API_KEY         # Creem checkouts bound to the account, and the portal
wrangler secret put MP_ACCESS_TOKEN
wrangler secret put LICENSE_PRIVATE_KEY_PKCS8_B64
wrangler secret put RESEND_API_KEY        # accounts only, matching EMAIL_PROVIDER
wrangler secret put EVENTS_IP_KEY         # optional: its own key for the event route's address buckets

# 4. Ship
wrangler deploy

# 5. Sanity check (booleans only, no key material)
curl https://<your-worker-host>/v1/health
curl https://<your-worker-host>/v1/jwks
```

Then wire the site up in `js/billing-config.js`:

```js
verification: {
  apiBaseUrl: "https://<your-worker-host>",   // no trailing slash
  publicKeyJwk: { /* the public JWK printed by generate-keys.mjs */ },
  audience: "",            // empty = this site's origin, must equal SITE_ORIGIN
  revalidateHours: 24,
  required: true
}
```

`SITE_ORIGIN` in `wrangler.toml` and the site's own origin must match exactly,
or every token fails its audience check and CORS blocks the calls.

### Key rotation

Generate a new pair, bump `LICENSE_KEY_ID` (`k1` → `k2`), `wrangler secret put
LICENSE_PRIVATE_KEY_PKCS8_B64`, deploy, then publish the new JWK in
`billing-config.js`. Tokens signed with the old key stop verifying as soon as the
site has the new JWK, so expect a wave of re-checks (the client just calls
`/v1/license` again). Rotate immediately if the private key ever leaves the
secret store.

Set `LICENSE_ID_KEY` before the first rotation. Without it the licence-id key,
and with it the key of `payer_evidence.email_hmac` (the buyer's address, kept
only as an HMAC, issue61), is derived from the signing key: a rotation then
leaves every recorded buyer address unmatchable, so payers who have not yet
claimed their licence lose the in-app portal (Creem's email sign-in still
works). Payer rows already written are not affected.

## Billing authority: review and recovery (issue61)

Who may open a subscription's portal is `license_payers`; who has its Pro is
`license_links`. Before issue61 one link gave both. No deployment had Creem
products configured, so no link was ever made under the old rule; on a
deployment that had them, run the review below before turning checkout on.

Review the links (read-only):

```sql
-- Creem licences held by an account that is not their payer.
SELECT l.license_id, l.account_id AS holder, p.account_id AS payer, p.proof
FROM license_links l LEFT JOIN license_payers p ON p.license_id = l.license_id
WHERE l.provider = 'creem' AND (p.account_id IS NULL OR p.account_id <> l.account_id);

-- Every move the payer's proof made, newest first.
SELECT license_id, from_account_id, to_account_id, reason, datetime(created_at, 'unixepoch')
FROM license_link_audit ORDER BY created_at DESC LIMIT 50;

-- Paid checkouts to refund: bound while the account paid for another open subscription.
SELECT ref, account_id, license_id, other_license_id, datetime(created_at, 'unixepoch')
FROM checkout_reviews WHERE resolved_at IS NULL;
```

What to tell a buyer who cannot manage their subscription from the app:

1. Sign in here with the email address you paid with. If you used Google with
   an address that is not Gmail, sign in once with the emailed code instead:
   that proves the address, and Manage then opens your portal.
2. Or open [Creem's sign-in by email](https://creem.io/my-orders/login) with
   that address; it shows only purchases made with it.
3. Someone else paid for your Pro (a gift, a company card): only they can
   manage the billing. You keep Pro.

Nothing here moves a licence by hand: the payer's own proof moves it, with an
audit row. An operator never sets `license_payers` from an address a person
writes in; a support request is answered with steps 1 and 2.

## Access ends at the end of what was paid for

A token's `exp` is capped at the record's `periodEnd` for **every** status, not
just cancellations, and `/v1/license` refuses once `periodEnd` has passed. That
is what stops a Mercado Pago Checkout Pro payment or a Stripe checkout for a
one-time price — a one-off charge with no subscription lifecycle behind it —
from becoming lifetime Pro: a payment-derived record is entitled for one plan
interval from when the money arrived (31 days for `pro_monthly`; for
`pro_yearly`, to the same date next year, so 366 days when the year spans
29 February), and each renewal charge extends it. A charge never *shortens* an
existing period. Stripe webhook sessions carry no line items, so a one-time
Stripe Payment Link meant as a yearly pass needs `metadata.plan = pro_yearly`;
without it the pass counts as one month, and once the price table is filled in
it does not count at all (see the allow-list below). A Stripe checkout that bought neither
a subscription nor a one-time payment (a session in `setup` mode, which saves a
card and charges nothing) entitles to nothing.

Consequences worth understanding before you ship:

- **A missed renewal webhook ends access at `periodEnd`, by design.** We prefer
  a paying customer losing Pro over a cancelled customer keeping it forever.
  A Stripe period that ran out answers 403 (Creem and Mercado Pago answer
  402 there, above), and the site's client forgets its license on a 403, so this loss is brief only for a signed-in account (its next check
  after the provider catches up restores it); a browser with no account keeps
  it until the customer signs in or support steps in.
- **The providers' own retries are what keep `periodEnd` moving.** Stripe
  retries a failing endpoint for up to ~3 days and `invoice.paid` /
  `customer.subscription.updated` carry the new period; Mercado Pago retries
  too, and an approved `subscription_authorized_payment` extends by one
  interval. If the worker is down for longer than a billing period, expect
  expiries — watch for repeated non-2xx in the Stripe/MP dashboards, and
  replay events from there.
- **Out-of-order delivery cannot resurrect a dead entitlement.** Every update
  that can change state carries `occurredAt` (Stripe's `event.created`;
  on Creem the object's own `updated_at`, a checkout's order `created_at`,
  never later than the envelope's `created_at`, which stands in when the
  object names no time; Mercado Pago's `date_last_updated`/`last_modified`
  for a preapproval and a one-off payment), stored on the record. Creem's is
  the object's because a resend by hand from the dashboard gets a new
  envelope `created_at` and keeps the object it sent the first time: dated by
  the envelope, a pause resent after the resume suspended a paying
  subscriber, and a resent `checkout.completed` unpaused and counted a fresh
  month (VG-115, VG-116). An update older
  than the stored one may not change plan, status or `periodEnd` — so a late or
  retried `invoice.paid` arriving after `customer.subscription.deleted` is
  filed, not applied. Two kinds of update are dated differently, because the
  obvious date put the wrong event last. Money going back carries no
  `occurredAt` when it is a Stripe or Creem refund or dispute, or a Mercado
  Pago subscription's charge refunded: none of these changes a status, and
  when the first two moved the record's clock a pause or an `unpaid` made
  before the refund and delivered after it was refused, so the subscription
  kept Pro (and a resume was refused the same way). A one-off Mercado Pago
  payment is its own lifecycle, so its refund is dated by its last edit. A Mercado Pago subscription's
  charge that went through is dated by the approval date it states, never
  later than its last edit: Mercado Pago edits a payment long after (a partial
  refund leaves it approved), and dated by that edit a charge made before a
  cancellation turned the cancelled subscription back to active. Only a stated
  approval counts: a debit or creation date is passed days before a retried
  charge is approved, and dating by it let an older preapproval snapshot put
  the unpaid due date back. An invoice and a subscription's charge are money,
  not the subscription's status (VG-103): they are judged by that clock but
  never move it, and say no status, except that a paid one lifts a license
  still waiting for its first payment (`pending`, or refused because a
  delayed first payment failed, whatever its subscription said meanwhile),
  in any order, and a `pending` snapshot never re-pends a license whose
  money is confirmed: a SEPA subscriber whose debit settles days later, with
  no subscription event after it, is Pro (Stripe: "wait for the
  `invoice.paid` event"). A failed payment's hold keeps the latest state
  it held back; the lift applies it when it is newer than the money (a
  renewal's `past_due` processed first) or about a period after the one the
  money paid for, and says active otherwise, unless the record already
  holds a later period's state: money for an older invoice settles nothing
  about a renewal, since Stripe keeps the subscription past due while its
  most recent invoice is open. Money processed after a newer state lifts
  the hold all the same. Money that lifts a hold onto a later period than
  the one it paid for (a renewal's state the failed debit held back) is not
  recorded as that period's buyer: the renewal's own payment is, so a
  refund or dispute of the first month leaves a renewal paid by its own
  invoice. The lift of a failed first debit, or of a Stripe subscription's
  `pending` license, moves the clock, to the payment (no later than the end
  of the period it paid for) or to the held state, whichever is later, so a
  status sent before them and processed after (an `unpaid` from before the
  payment, the first month's snapshot after a held renewal, the failed
  debit's own `past_due`) is stale, as it was when the invoice said
  "active". A Stripe cancellation is a deletion, which applies whatever the
  clock says. The cost, as on `main`: a subscription snapshot sent before
  the money and processed after it is refused as stale, so a switch to
  yearly made while a SEPA debit was settling keeps the month until the
  switch's own invoice brings the year. A
  Mercado Pago `pending` license's money does not move it, so a
  cancellation sent before a first instalment approved after it still ends
  the subscription in either order; nor does a one-off payment's invoice,
  whose own checkout must still apply. Checkout's failure notice for a
  delayed first debit (`async_payment_failed`) dated no later than money
  already confirmed changes nothing, the same second included: an invoice
  once paid cannot fail again.
  Stripe also says to "retrieve the associated subscription and confirm that
  its status is `active` before extending the customer's access", and a
  payment leaves it "`active`, if the invoice or invoices governing
  subscription status are settled; otherwise, the existing `past_due` or
  `unpaid` status"; read as a status, a declined attempt on an `unpaid`
  subscription's open invoice, or an older invoice paid, handed out Pro.
  Mercado Pago calls a cancelled preapproval irreversible, and a charge
  approved after it reopened it for good. The subscription's own events say
  its status. The cost: a payer whose `customer.subscription.updated` to
  active is lost stays at 402 until Stripe's retry of it arrives, and a
  paused Mercado Pago subscription charged before its reactivation notice
  reads cancelled until that notice arrives (its money counts at once). A
  charge that states no approval (the authorized-payment topic, as
  documented) keeps its last edit as its clock and is judged by it, but sets
  no status and never moves the clock, so edited after a cancellation it can
  at most restate the month it paid for. Identity fields, a confirmed or failed payment, money
  given back, and the claim/subscription indexes are order-independent and
  are still written. So is the one interval a charge that went through buys
  (a Mercado Pago charge, a one-time Stripe checkout): a subscription paused
  or cancelled minutes after it was paid for keeps that period even when the
  pause or cancellation is processed first. The record keeps when the latest
  such charge went through, and an update that brings a new plan counts that
  charge again on it: a subscription's charge does not say its plan, so one
  processed before the subscription's own notification is first counted as a
  month, and a yearly subscriber who stops at once still keeps the year. The
  plan is learned even from an update too old to change anything else (a
  subscription's notification last changed when it was authorized, seconds
  before its first charge), as long as the record holds only the default
  plan; a plan the provider already named is never replaced by an older
  update. The recount only ever lengthens the period, never past an
  authorized subscription's own next charge date in the update that sets it,
  its refund still ends it, and after a Stripe deletion it does nothing.
- **Same-second events resolve the same way in either order.** Stripe stamps
  events to the second. When two share a second, one that would make a
  `canceled` or `suspended` record entitling again is refused, and so is one
  that would take a record back to `pending`, where every purchase starts (a
  card checkout's subscription is created `incomplete` in the same second it
  is paid for). Any other pair applies as it arrives (a checkout and its
  subscription's first events often share a second, and must all apply).
- **A deleted Stripe subscription stays deleted.** Stripe never reactivates
  one, so after `customer.subscription.deleted` no event for it changes the
  license, whatever its timestamp, and the deletion is also kept in `ended:`.
  That includes money that arrives late: a subscription paid by a delayed
  method (bank debit, boleto, OXXO) that is cancelled at once while the
  payment is still processing was cancelled unpaid, so access ends at
  `ended_at`, and the payment settling afterwards buys no access. Cancel such
  a subscription at the end of its period instead, or refund the payment
  once it settles. The one thing a later event can still change is what the
  deletion knew of the money: a payment *made before* the deletion but
  processed after it (a card checkout cancelled a minute later, whose
  `invoice.paid` and `checkout.session.completed` land after the
  `customer.subscription.deleted`, or are processed at the same moment as it;
  a dunning invoice paid days before the cancellation and delivered late)
  shows the subscription was paid up when it was cancelled, so it keeps what
  it would have kept in the order the events happened. When the payment,
  with every other fact known, clears the debts before the deletion, that is
  the deletion's own period (`periodEndIfPaid`, also kept in `ended:`),
  whichever payment bought it (a later renewal paid before an older one was
  declined and paid): the first payment in the dunning log to name that
  period is recorded as its buyer, which the log keeps however many facts
  came after it, so a refund of it still ends it. A refund that ends it moves
  `paidAtWhenEnded` to the latest payment known (in `ended:` too), so no
  payment already known gives it back again on a later read. While a debt stays open
  with the payment counted, nothing. With no debt known either way, no
  further than the period that payment paid for. For an invoice that is its own period; a checkout
  names none, so it paid for the period it was made in, and restores the
  deletion's period only when one plan interval from the checkout (plus a
  week, as for a refund) reaches its end. A first month's checkout delivered
  after a cancellation in a later month's dunning restores nothing, and so
  does a payment the deletion already knew of (`paidAtWhenEnded`, also in
  `ended:`): the subscription was in dunning or unpaid with it on record.
  Status and everything else stay as the deletion left them.
- **What concurrency can still do: with D1, no more than delivery order can.**
  With the `DB` binding, which every production deploy has, each webhook runs
  as one optimistic transaction in D1 (`src/ledger.js`): every key it read is
  checked at commit, and if another webhook changed one in between, nothing is
  written and it runs again on fresh reads. Two webhooks for one license then
  end as if processed one after the other, so nothing is lost, and the
  out-of-order rule above decides which status stands.
  `test/webhook-order.test.mjs` forces the race on all three rails (a newer
  cancellation and an older past-due or active event, with either one
  reading first and the older one committing last) and fails if either half
  is taken away. What D1 does not do
  is pick the provider's order: the race ends as if the two had been delivered
  in whichever order they committed, so anything that still depends on
  delivery order depends on the race too. A subscription cancelled while it
  was past due used to (VG-100): it kept none of the unpaid period only when
  the past due was processed first. Dunning is now a log of dated facts on
  the record (`dunningFacts`: the latest 12, and older ones a rule reads,
  however old: the latest debt and return to active, which a plan change's
  later failures hang on; the payment in that debt's own second, which for
  a card checkout declined and paid at once makes it no debt; and the first
  payment for the period the record holds and for the one a payment would
  give back, which a restore names as that period's buyer), kept whatever
  the order. A
  debt: a failed Stripe first or renewal invoice; a Stripe subscription `past_due`, `unpaid`,
  `paused` or `incomplete`; the end of the period a Creem expiry reached; a
  Creem `subscription.past_due` or `subscription.unpaid`, or a snapshot
  saying `unpaid` or `paused`. A payment at or after a debt clears it, and so
  does the subscription saying active strictly after it (Stripe's `active`,
  Creem's `subscription.active`). Kept as a log, a decline after a deletion,
  processed first, does not hide the failure before it; and each question
  is asked at a time and reads only the facts up to it, so a payment made
  after a deletion does not clear the debt the deletion ended. A Stripe
  invoice that failed is a debt only when it is the first or a renewal's
  (`billing_reason`): a plan change's failure leaves a pending update with
  the subscription paid up, or makes it `past_due`, which its own event
  says. A later failed attempt on that invoice comes with no subscription
  event, since the status does not change, so another invoice's failure is
  a debt only while the subscription already owes (its latest debt has no
  return to active after it, and was not paid in its own second, as a card
  checkout's declined and then paid attempt is): one past due through a plan change stays
  owing after paying an older invoice. A cancellation ends the period
  when a debt was open at its time, and a debt processed after the
  cancellation it came before ends the period there. A payment made before a
  deletion and processed after it gives a period back only when, with it
  counted, no debt was open at the deletion (above). One order it does not
  settle is a `todo` test: a payment of an older invoice clears a later debt,
  since the record does not know which period each is for (VG-126). What
  follows is the KV-only fallback, a worker deployed without D1.
  Two webhooks for one license processed at
  the same moment both read the record, and the later write wins. A confirmed
  payment, a deletion, a charge that went through (so a subscriber who pays
  and cancels at once keeps the interval it bought, on Stripe too: `paid:`
  says when the payment was made, so it restores the period the deletion
  ended whichever of the two records wins), a debt (`owed:`, so a
  cancellation processed at the same moment as the past due it came after
  still ends the unpaid period, VG-121) and a Mercado Pago refund survive
  that through their own keys, and KV's eventual consistency only delays them
  (another edge location can take up to about a minute to see a write). Any
  other change can be lost to it, a return to active among them: a
  subscription back to active before its cancellation, processed at the same
  moment as it, loses the period it paid for (VG-162, a `todo` test). Two
  debts processed at the same moment can lose one from the key, as two
  refunds can. A charge's key, and a payment's, is read
  again just before it is written and is written only for a later charge or
  payment than the one it read, so an earlier one processed at the same
  moment as a later one can set it back, but only when the later one's write
  lands in the instant between that read and that write, or at an edge
  location that has not seen it yet. That can also undo a period a later
  payment restored after a cancellation, when an older payment (in practice a
  first month's checkout resent by hand weeks later) is processed at the same
  moment. The refund of a later charge processed
  at the same moment as the refund of an earlier one can still be lost. So
  can a Mercado Pago charge that was turned down, which is kept only in the
  record: a subscription that then stops keeps the period its authorization
  set. A renewal's new period end comes back with the next event that
  carries it.
  What it can no longer do is split a new customer in two. The first events
  for a new license (a checkout and its subscription's first event) processed
  at once each find no license, because neither can see the other's write —
  and each used to mint a random id, so the claim pointed at one record and
  the subscription index, which every later event follows, at the other. The
  claimed copy then never heard of a renewal or a cancellation and did not
  heal. A new license's id is now derived from the subscription it belongs to
  (or, for a one-off payment, from the payment), as an HMAC under
  `LICENSE_ID_KEY` or the signing key, so writers who cannot see each other
  agree with no registry and no extra read. An id is still looked up through
  the indexes first, so nothing stored before this is affected, and without
  either secret a new license still gets a random id.
  Closing the rest of this is what the D1 ledger does, and why production
  needs the `DB` binding for payments and not only for accounts.
- **A period an event names only counts if it was still running when the
  charge was taken.** Every rail answers "what did this money buy?" twice: the
  event names a period, and the charge inside it implies one. The named period
  wins, because any payment taken mid-cycle (an upgrade, a proration, an
  invoice retried after dunning) names the period it belongs to and counting
  an interval from the charge would hand out a free month on each one. But a
  named period that had *already ended* at the moment of the charge cannot be
  what the charge bought, and trusting one of those takes a month away from
  somebody who has just renewed: Creem's `subscription.paid` fires on every
  renewal and its docs never say whether the snapshot carries the new period
  or the one just paid off. So the period end and the charge time are compared,
  and an already-closed period falls back to the interval. At the exact
  boundary the interval is counted, which can give away a month that was
  already paid for, because locking out a payer is the worse failure.
- **A Stripe renewal's period comes from the subscription's own invoice line,
  not the invoice's first.** Stripe sorts an invoice's lines with pending
  invoice items *including prorations* first, so after any plan change the
  renewal invoice's first line is a proration ending at the period that just
  closed. Reading it recorded the wrong month, and on a monthly-to-yearly
  upgrade read the plan off the credit line and stored a year's payment as a
  month. The line picked is the one whose period ends last among the lines that
  are the subscription's own, in both the pre- and post-`2025-03-31` payload
  shapes; a longer add-on invoice item on the same invoice does not count.

## Registering the webhooks

### Stripe

Dashboard → Developers → Webhooks → *Add endpoint*
`https://<your-worker-host>/v1/webhooks/stripe`

Subscribe exactly these events:

| Event | Why |
|-------|-----|
| `checkout.session.completed` | Payment Link / Checkout finished — this is what `/v1/claim` looks up. Only `payment_status` `paid` / `no_payment_required` entitles; anything else is stored `pending` |
| `checkout.session.async_payment_succeeded` | A delayed payment method finally cleared → `active` |
| `checkout.session.async_payment_failed` | It never cleared → not entitled |
| `customer.subscription.created` | First subscription state |
| `customer.subscription.updated` | Plan change, renewal, status change |
| `customer.subscription.deleted` | Cancellation. A subscription paid up to it keeps the period it paid for; one cancelled while unpaid (in dunning, stopped or paused, never paid, or with `cancellation_details.reason` `payment_failed`/`payment_disputed`) ends at `ended_at`, whoever cancelled it, and in any order its dunning is processed in (VG-100) |
| `invoice.paid` | Successful renewal. Money, not the subscription's status (VG-103): it moves `periodEnd` **forward only** (an invoice reports one billing period, so a paid invoice for an earlier period redelivered after a later one cannot shorten access; a `customer.subscription.*` event carries `current_period_end` and does replace it), it clears a debt made before it, and the subscription's own event says it is active. The one status it sets: a license still waiting for its first payment (`pending`, or a delayed first payment that failed) becomes active, as Stripe says to provision on it, or takes the newer state a failed payment held back (a renewal's `past_due`); paying an older invoice leaves a renewal's state as it is |
| `invoice.payment_failed` | Dunning, kept with its own time: a cancellation before or after it ends the unpaid period (VG-100). A first or renewal invoice is a debt; any other (a plan change's) is a debt only while the subscription already owes. Not a status: an `unpaid` subscription's declined attempt leaves it suspended (VG-103) |
| `charge.refunded` | Money given back in full ends the access that charge paid for. A partial refund changes nothing |
| `charge.dispute.created` | A chargeback was opened: access ends when it is opened, not when it is lost — **but only for a formal dispute.** An inquiry (`warning_*`), a `prevented` dispute and a `won` one take no money and change nothing |
| `charge.dispute.updated` | An inquiry that became a formal dispute ends access here |
| `charge.dispute.closed` | Closed as `lost` ends access; `won` and `warning_closed` leave it alone |
| `charge.dispute.funds_withdrawn` | The money has left the balance, whatever the status says. Always ends access |

Copy that endpoint's `whsec_…` into `STRIPE_WEBHOOK_SECRET`. **Test mode and
live mode have different secrets and usually different endpoints.**

Payment Link success URL (Dashboard → Payment Link → After payment → custom):

```
https://pillb.github.io/vocal-singing-training/?billing=success&plan=pro_monthly&provider=stripe&session_id={CHECKOUT_SESSION_ID}
```

Yearly: `plan=pro_yearly`. Status mapping: `active`/`trialing` → `active`;
`past_due` → `past_due` (a grace state that still entitles while Stripe
retries); `unpaid`/`paused`/any status not listed here → `suspended`, which
never entitles: Stripe has stopped retrying or is charging nothing, and an
unpaid subscription's period keeps rolling forward, so a grace state would
never end; `incomplete` → `pending`, because that is a subscription whose *first* payment
never succeeded — the same "money has not arrived" case as an unpaid session, so
it must not get the grace that an existing subscriber gets;
`canceled`/`incomplete_expired` → `canceled`. Plan mapping: price id
(`STRIPE_PRICE_PRO_*`) → `metadata.plan` → the subscription price's interval
(`month` → `pro_monthly`, `year` → `pro_yearly`). A subscription's checkout
session names the plan only through a configured price id or its own
`metadata.plan`; when it has neither it says nothing about the plan, and the
subscription's events decide it, whichever order they arrive in. Only a
one-time checkout with neither counts as `pro_monthly`, and only while the price
table is empty.

**The price table is also an allow-list, wherever it is filled in.** With
`STRIPE_PRICE_PRO_*` empty — how this repository ships — nothing is gated and
the mapping above is all it does. Fill either id in and a Stripe subscription
on a price that is *not* named there is stored `suspended`: it issues no token,
and a paid invoice on that price does not lift it. A checkout cannot vouch for a price
either, because a webhook's session carries no line items: with the table
filled in, a one-time checkout without `metadata.plan` is stored `suspended`
too, and a subscription's checkout without it leaves entitling to the
subscription and invoice events, which carry the price. Before that, a donation
link on the same account bought a month of Pro, and a subscription's checkout
landing seconds after its subscription (Stripe usually sends it last) lifted
the suspension its unlisted price had just been given (red-team WH-3). A
subscription's checkout stripped that way also leaves the license's clock
alone, because Stripe creates it after the subscription's own events: when it
was delivered first, it made them stale, and a paid subscription stayed
`pending` until its renewal (the review of that fix). And a deleted
subscription on an unlisted price, which is "canceled" rather than
"suspended", ends at its deletion instead of keeping its period. That is what stops anything
else ever sold from the same Stripe account — a donation, a one-off lesson, a
subscription at any price — from becoming Pro.

The cost is a price you add in Stripe and forget here, which is then refused
although the customer really paid. Two ways back, both of which have a test:

1. **Name the plan in that subscription's `metadata.plan`** in the Stripe
   dashboard (`pro_monthly` or `pro_yearly`). Metadata outranks the allow-list
   because only the account's owner can set it, and editing it emits
   `customer.subscription.updated`, so access returns within seconds and
   nothing has to be deployed.
2. **Add the price id to `wrangler.toml` and redeploy.** The next subscription
   event — a renewal, or any edit in the dashboard — entitles it.

Until either lands, the stop-gap is the one for every payment problem: give
that account a gift from the admin page.

Stripe's Billing settings decide what happens when every retry of a failed
payment has failed. *Cancel the subscription* or *Mark the subscription as
unpaid* both end access here. *Leave the subscription past-due* keeps it in
the `past_due` grace with a period that rolls forward each cycle, so access
would never end; do not pick it with this worker.

### Creem

This is the international rail. Creem is a **merchant of record**: it sells to
the customer in its own name, charges and remits the tax, and pays us. That is
the point of it — a Peru-registered seller cannot be a Stripe merchant (Peru is
not a supported country on stripe.com/global, checked 2026-11-03), and a
merchant of record needs no company in the customer's country. Mercado Pago
stays the Peruvian and Latin American rail, where it takes the local methods
Creem does not.

Dashboard → Developers → *Webhook* → URL
`https://<your-worker-host>/v1/webhooks/creem`, and copy the signing secret
into `CREEM_WEBHOOK_SECRET` with `wrangler secret put`.

Subscribe exactly these events:

| Event | Why |
|-------|-----|
| `checkout.completed` | The checkout finished. `object.id` is the `ch_…` the browser comes back with, so this is what `/v1/claim` looks up |
| `subscription.paid` | Money arrived for a period. **This is the one that entitles**, as Creem's own documentation says |
| `subscription.active` | A status and a period, and nothing about money. It also says the subscription is paid up again (a pause resumed, a retry that went through), so it clears a debt before it (VG-100); `subscription.update`, which Creem sends "without a change of status" while it retries, does not |
| `subscription.trialing` | A Creem-side trial. Entitles, like Stripe's `trialing` |
| `subscription.update` | The subscription's own answer for its period, so a downgrade shortens it |
| `subscription.paused` | Nothing is being charged: suspended until it is resumed (`subscription.active`) or a payment brings it back. Kept as a debt with its time, so a cancellation while paused ends at the cancellation in any order, and one after the resume keeps what was paid for (VG-124: what a cancelled pause keeps is the operator's to change) |
| `subscription.past_due` | A renewal failed and Creem is retrying it ("If all retries are exhausted, the subscription is canceled"). `past_due`: no Pro after the period end, 402, a debt with its time, so a cancellation after it ends the unpaid period in any order (VG-100). Not handled before 2026-11-30: subscribe it |
| `subscription.unpaid` | Creem: "The subscription moved to the `unpaid` status after failed payment collection. Treat it like `subscription.past_due` in payment-recovery UI, and suspend access according to your policy." Its example has already rolled the period forward. That Creem may still collect it, as it does a past-due one, is this repo's reading. Suspended (402) and a debt with its time, as above, so a retry paid brings Pro back. Not handled before 2026-11-30: subscribe it |
| `subscription.canceled` | Cancelled, and terminal: nothing after it reopens the subscription. The period already paid for is kept, unless it was cancelled with a debt open (an expiry, `subscription.past_due`, `subscription.unpaid` or a pause, not paid or resumed since, in any order, VG-100 and VG-124). Creem: "the subscription status will be terminal only when status is changed to `canceled`" |
| `subscription.expired` | The paid period ended without a payment, and Creem may still retry the card ("Payment retries can happen at this stage", docs.creem.io/code/webhooks). Not terminal: no Pro after the period end, the subscription stays open (named in `billingRails`, no second checkout, `/v1/license` answers 402 so a browser without an account keeps its licence), and a later `subscription.paid` brings Pro back. A snapshot that still says active is read as `past_due`. One that says `scheduled_cancel` is the cancellation the customer asked for taking effect ("after which it transitions to `canceled`"), so it is read as cancelled and terminal |
| `refund.created` | Money going back. A **full** refund ends the access its transaction bought. When the subscription it embeds says `canceled` (as in Creem's own example), the subscription is cancelled here too, terminal, so the customer can subscribe again without waiting for `subscription.canceled`. A refund that is not full is not read at all, so its cancellation comes through `subscription.canceled` |
| `dispute.created` | A chargeback. Ends access the day it is raised. An embedded subscription that says `canceled` cancels it here too; one that says active (Creem's example) stays open, because it may still charge |

Then create **four products**: monthly and yearly, because Creem has no single
link that offers both, each in US dollars (everywhere outside the European
Union) and in euros (the Union, VG-85), all with `tax_mode` `"inclusive"`. Put
their ids in `CREEM_PRODUCT_PRO_MONTHLY`, `CREEM_PRODUCT_PRO_YEARLY`,
`CREEM_PRODUCT_PRO_MONTHLY_EUR` and `CREEM_PRODUCT_PRO_YEARLY_EUR`. The page
asks `/v1/me/checkout` for the currency its card showed (`currency`, `"USD"`
when absent), and the worker charges that currency or refuses: a euro request
for a plan with no euro product is a 409 `currency_unavailable`, never a dollar
checkout. Filling any one in makes it an allow-list as
well as a label, so a donation or a one-off lesson sold from the same Creem
account cannot become Pro. Unlike Stripe, `metadata.plan` is no way past that
list, or a way to name a plan at all: a Creem payment link takes
`?metadata[plan]=…` from whoever opens it and passes it to the webhook, so the
plan comes from the product's id in the list, else from the product's own
`billing_period`, else it is a month. Metadata used to be read ahead of the
billing period while the list was empty, which let `?metadata[plan]=pro_yearly`
on the monthly link count one monthly charge as a year (red-team WH-2,
18 November 2026). A product of ours missing from the list is fixed by adding
its id.
Paste each product's share link into `js/billing-config.js` under
`providers.creem.links`, and the euro products' under `providers.creem.linksEur`.

Five things about this rail are not like Stripe's, and each one is a way to
get it wrong:

- **The signature has no timestamp.** It is the HMAC-SHA256 of the raw body
  with the webhook secret, hex, in `creem-signature`. There is no replay window
  to enforce, so a captured body verifies for ever and the `event:` marker is
  the whole of the replay defence. What makes that enough is that no period is
  ever counted from *now*: every instant in an update is read out of the body,
  so a replay sets the period it set the first time. Creem retries an automatic
  delivery with the same event id and gives a manual resend from the dashboard
  a new one, which is exactly what the marker wants. A manual resend also gets
  a new envelope `created_at` and keeps the object as it was first sent, so
  the time a state is ordered by is the object's own (`updated_at`; a
  checkout's order `created_at`), never later than the envelope (VG-115,
  VG-116).
- **A dispute carries no status and no reason.** Stripe's does, and there an
  inquiry must be told from a chargeback or Pro is taken from somebody whose
  money was never reversed. Creem sends an amount and a transaction whose
  status is `chargeback`, so every `dispute.created` is a chargeback and there
  is nothing to tell apart.
- **Two time formats in one payload.** The envelope's `created_at`, and a
  refund's and a dispute's own, are epoch **milliseconds**. A subscription's
  `current_period_end_date`, `last_transaction_date`, `canceled_at` and
  `updated_at`, and an order's `created_at`, are **ISO 8601 strings**. Reading one as the other is a thousand-fold error in a
  date that decides access.
- **"Was it a full refund" is three questions, not one.** The transaction's own
  `status` is read first: `refunded` against `partialRefund`, Creem's verdict
  and the only signal that sees a refund quoted net of a tax the customer paid
  — the documented example pays 1210 for a 1000 product, so a 1000 refund of
  one is the whole sale and looks like 83% of it. Then the transaction's
  cumulative `refunded_amount`, which is the only signal that sees money
  returned in two halves: comparing each refund's own amount with what was paid
  calls each half a goodwill gesture and leaves a fully refunded month running.
  Then this refund's own amount, which is right for the ordinary case. Any one
  of the three is enough; a genuine part refund trips none of them.
- **Test mode reaches the same endpoint.** Every Creem object carries a `mode`
  — `test`, `prod` or `sandbox` in the API reference, and `local` in the
  webhook examples. A test purchase moves no money, so an event from one of the
  three non-production modes entitles nobody unless `CREEM_ALLOW_TEST_MODE` is
  `"true"`, which is what you set while proving the rail works and put back
  before the first real sale. A mode this worker does not recognise still
  entitles, deliberately: refusing an unknown one would mean a production value
  Creem renames stops every real payment, silently, which is the worse way to
  be wrong.
- **Live mode is a second setup, not a switch.** Products, webhook
  registrations and their signing secrets made in Creem's test mode do not
  exist in live mode. Going live means creating the products again, registering
  `/v1/webhooks/creem` again in the live dashboard, and putting in **that**
  registration's `CREEM_WEBHOOK_SECRET` with the live `CREEM_API_KEY`. The
  worker holds one secret, so a test secret left in refuses every live event:
  the buyer is charged and no licence is written. `creemKeyMode` in
  `/v1/health` reads only the key and cannot see this, so the proof is one
  real purchase that shows Pro arriving, refunded at once (gate step 4).

The payment identity on this rail is the **transaction id** (`tran_…`). Creem
names it on the paying events and names the same one again when the money goes
back, which is what lets a refund say whether it is the payment that bought the
period the licence is in — the thing Stripe's current API versions no longer
make possible for a renewal at all (see "A refunded Stripe subscription
renewal" below).

### Mercado Pago

Your integrations → *Webhooks* (not legacy IPN) → URL
`https://<your-worker-host>/v1/webhooks/mercadopago`, and copy the generated
signing secret into `MP_WEBHOOK_SECRET`.

Subscribe: `payment`, `subscription_preapproval`,
`subscription_authorized_payment`.

The `x-signature` header is verified against the documented manifest
`id:<data.id lowercased>;request-id:<x-request-id>;ts:<ts>;` (segments whose
value is absent are omitted). The `data.id` signed is the query string's, as
the documentation says (`data.id_url`: "los parámetros con el sufijo _url
provienen de query params"); the body's stands in only when the query has
none, and the id verified is the id fetched. An id that is not a string or a
number is no id: an object such as `{"toString":1}` used to throw before the
signature was checked.

**Claim keys.** A subscription is claimed (and linked to an account) by its
preapproval id, the 32-hex id the payer's browser comes back with. A payment's
id is Mercado Pago's operation number, sequential and printed on the payer's
receipt, so a subscription's charges are never filed under it: holding a
receipt, or walking the numbers near one, used to hand out the subscription's
token, and linking by it took the subscription from its payer for good
(red-team WH-1). A one-off Checkout Pro payment comes back with nothing but
that number, so it stays the payment's claim key, and what is limited is the
walk, counted in distinct numbers. Before a number is looked up, one SQL
statement records it for the caller's IPv4 address or IPv6 /56 and takes a
try from each of two budgets, all or none: one of `MP_CLAIM_IP_LIMIT` (20 an
hour) for that block and one of `MP_CLAIM_DEPLOYMENT_LIMIT` (50 an hour) for
the whole deployment. A request refused, or one that loses the last try to
another, writes nothing; one that loses only because another request opened
the next hour between its read and its write reads again and takes its try
in the new hour. A miss keeps both tries; a hit, a number that names a
payment of ours, gives the block's try back and keeps the deployment's.
Asking again for a number the block has recorded this hour is free, and
costs one read: a buyer polling their own number before its webhook lands,
or while a cash voucher is unpaid, spends one try at most, and of the link
and the claim the return page sends together, one pays and the other finds
the record, whatever the latency to D1. A request refused at the budgets
reads the record again before it answers, because its twin wrote the record
in the same statement as the try it took. Both routes read the throttle's
clock after the request body, so a request cannot hold its body back to
pick an hour. So no more numbers are looked up than the budgets allow
however many requests arrive at once, and every row the throttle writes
belongs to one of the deployment's tries: as D1 bills them (a new row is two,
the table and its primary-key index), at most eight a try with the sweep's
deletes a day later, so at most 9,600 rows a day (and three for the
ceiling's own row), a quarter of the roughly 40,000 the events cap leaves
the account layer (`EVENTS_DAILY_CAP`); a test holds the shipped ceiling to
that budget. On the Workers Paid plan, where D1 has no daily limit, raise
the ceiling and that budget together. If D1 refuses the throttle's
writes, a claim or link by a number fails closed (500) and nothing is looked
up.

Six reviews shaped this order: counting requests locked the payer out with
their own polls; checking, looking up and spending only after a miss let a
burst look up every number; recording the number in a statement of its own
let a copy refused by the budgets leave its twin a free lookup, and a request
stopped between the two leave its number free; a fixed 200 ms wait for the
payer's twin was shorter than the twin's own round trips from Lima, since D1
has no South American location; taking the budgets one statement each, and
giving every try back on a hit, let the losers at the ceiling and copies of
one paid number from many blocks write rows no budget capped; and a cap
counted in changed rows, not billed ones, let 200 an hour spend 38,400 rows
a day. A give-back that fails after the payment was found costs the block a
try, not the payer an answer.

Once either budget is spent, every claim and link by a number the block has
not recorded is refused until the hour turns, the payer's own included,
because if a hit still passed a `429` would only mean "miss". That is the
price of the ceiling: whoever spends it holds one-off payments back for the
rest of the hour, and since buyers' own lookups count against it too, more
than fifty buyers an hour would hold each other back. A held-back claim
waits and is claimed on a later load; a held-back account link used to be lost.
Since 2026-11-21 the site keeps a pending link and
retries it on load, after sign-in and at 4, 12, 30 and 90 seconds, and
links by the licence id once the claim lands, which this throttle does not
count (VG-83). Subscriptions, claimed by their
preapproval id, are never held back. The block's bucket and the number's
record are named after keyed daily pseudonyms, never the address or the
number itself, and like every `rate_limits` row they are swept a day after
their window.

**The alarm.** A webhook failure leaves the `webhook_failed` flag that turns
`/v1/health?probe=1` red, but only for work after the signature has verified.
Before 18 November 2026 an unsigned request that made the handler throw, or
whose body stream broke half way, raised it for an hour (red-team INPUT-1). After that the notification body is treated as a
*pointer only* — the worker re-reads state from the API with `MP_ACCESS_TOKEN`:

| Kind | Endpoint |
|------|----------|
| `payment` | `GET /v1/payments/{id}` |
| `subscription_preapproval` | `GET /preapproval/{id}` |
| `subscription_authorized_payment` | `GET /authorized_payments/{id}` |

When that read fails, the webhook answers 500 so Mercado Pago sends the
notification again, or 200 so it stops:

| The API | Answer |
|---------|--------|
| `429`, `5xx`, no answer, a body that is not JSON | `500`, for as long as Mercado Pago keeps retrying |
| `404`/`410` (`not_found`), any other `4xx` (`api_refused`) | `500` for a day from the first such answer, then `200 {ok:true, reason}` |

A resource the API will not show this access token is either one that does
not exist for it (the dashboard's *simulate notification* sends `data.id`
123456; a notification for another application) or a configuration mistake
(an access token from another account or from test mode). The day covers a
read that lags its notification and gives the operator time to fix a token
while Mercado Pago is still retrying; after it the notification is
acknowledged, or Mercado Pago would retry it for good. Every refusal is
logged with its status (`mercadopago notification not applied`), and when
the first one happened is kept in `refused:mercadopago:<notification>` for
30 days.

Only money that arrived entitles. A one-off payment `approved` → `active`;
`pending`/`in_process`/`authorized`/`in_mediation` → `pending` (an unpaid cash
voucher, a card under review, a hold not yet captured: `/v1/claim` answers 202
and the browser keeps polling); anything else (`rejected`, `cancelled`, an
expired voucher) → `canceled` with no period, so it never yields a token. On
either topic, a subscription's charge that is not approved (a payment carrying
a `preapproval_id`, or an authorized payment whose payment is not `approved`,
or that is not `processed` when it has no payment yet) moves neither the
status nor the record's `occurredAt`, so the subscription's own notifications,
even older ones, still set its state and period: Mercado Pago retries the
charge, and the preapproval says what became of the subscription. Two things
about such a charge still count. Its refund or chargeback ends the period it
paid for (below). And when it was `rejected` or `cancelled`, the record
remembers when it was due: a subscription paused or cancelled after that, with
no charge gone through since, keeps none of the period its authorization set
(Mercado Pago may clear the next charge date when it stops, or leave it),
whichever of the decline and the stop is processed first. Access then ends
when it stopped, or where an earlier charge's interval ends if that is later.
A charge reported as turned down before it was even due was called off, as
stopping a subscription does to its next charge, and is not a decline.
A charge that goes through afterwards, a retry included, still buys its
interval. Until it stops, an authorized subscription still runs to its next
charge date even when its charge was turned down.
Preapproval `authorized` → `active`, `pending` →
`pending`, `paused`/`cancelled`/anything else → `canceled`. An approved payment
sets the period to one plan interval from its approval date, in whatever order
it arrives (a paused or cancelled subscription keeps the period its charge
paid for even when the pause or cancellation is processed first, and a charge
processed before the subscription's notification, which is what says the plan,
is counted again on that plan once it arrives, even when that notification is
older than the charge); an authorized
preapproval's `next_payment_date` sets it directly, and only while it is
authorized. A payment's `date_of_expiration` (the voucher's deadline) and
`next_retry_date` (a dunning date) are never used as a paid-through date. A
`refunded` or `charged_back` payment, on either payment topic and whether or
not it belongs to a subscription, ends the period that charge paid for at the
time it was reversed, in whatever order the notifications arrive. The record
remembers the reversal, so a later notification of the still-authorized
subscription does not re-open that period; only a later approved charge, which
pays for a period of its own, brings access back. Meanwhile the routes answer
402 `{reason:"suspended"}` while the subscription is still authorized, so the
browser keeps the license to get that access back with (403 once it is
paused or cancelled, and for a one-off payment). The refund of an earlier
charge, whose period a later charge has already paid past, leaves the current
period alone. A charge's period is counted as one interval of the record's
plan from its approval, with a week of slack: a subscription's period runs to
its next scheduled charge, not from when the charge went through. A reversed
subscription charge changes neither the subscription's status nor its clock; a
reversed one-off payment is `canceled`.
The plan comes from
`MP_PLAN_PRO_MONTHLY`/`MP_PLAN_PRO_YEARLY`, else the preapproval `reason` or
`external_reference`, else `auto_recurring`; when nothing says, it defaults to
`pro_monthly` and records what it saw in the record's `planSource`.

## Local testing

```bash
cd workers/entitlements

# Worker on http://127.0.0.1:8787, with local KV and D1 (the placeholder ids
# in wrangler.toml are fine locally; nothing reaches Cloudflare)
wrangler dev --local
curl http://127.0.0.1:8787/v1/health

# Stripe CLI: forwards real signed events and prints a local whsec_…
stripe listen \
  --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,invoice.paid,invoice.payment_failed,charge.refunded,charge.dispute.created,charge.dispute.updated,charge.dispute.closed,charge.dispute.funds_withdrawn \
  --forward-to http://127.0.0.1:8787/v1/webhooks/stripe

stripe trigger checkout.session.completed
```

That is the same eleven events as the live endpoint (see "Registering the
webhooks"). `stripe listen` prints its own webhook secret — put *that* one in
`workers/entitlements/.dev.vars` as `STRIPE_WEBHOOK_SECRET=whsec_…`, with
`LICENSE_PRIVATE_KEY_PKCS8_B64` (a throwaway key from
`node scripts/generate-keys.mjs`) and the Mercado Pago secrets you test with.
`.dev.vars` and `.wrangler/` are in the repository's `.gitignore`.

Every named export of `src/index.js` must be a function: the Workers runtime
reads them as handlers and refuses to start on anything else (a test checks
it). Constants go in `src/limits.js` or the module that uses them.

Unit tests (Node 22.13 or later, where `node:sqlite`, which the D1 fake runs
on, loads without a flag; no network, no Workers runtime):

```bash
node --test workers/entitlements/test     # or: npm test --prefix workers/entitlements
```

They cover signature accept/reject for both providers (bad digest, stale
timestamp, multiple `v1`s, swapped data id), the token sign → verify round trip,
tampered and expired tokens, the KV upsert/idempotency and out-of-order logic
against an in-memory fake, plan/status mapping, period-end enforcement for
one-off payments, the pending → async-settled checkout flow, and the whole
webhook → claim → token flow through the router with a fake `fetch`.

## Official references

| Topic | URL |
|-------|-----|
| Stripe webhooks overview | https://docs.stripe.com/webhooks |
| Stripe signature verification | https://docs.stripe.com/webhooks/signature |
| Raw body requirement | https://docs.stripe.com/webhooks#verify-official-libraries |
| Payment Links | https://docs.stripe.com/payment-links |
| Post-payment redirect | https://docs.stripe.com/payment-links/post-payment |
| Customer Portal (no-code) | https://docs.stripe.com/customer-management/activate-no-code-customer-portal |
| Mercado Pago webhooks | https://www.mercadopago.com.pe/developers/en/docs/your-integrations/notifications/webhooks |
| Mercado Pago subscriptions | https://www.mercadopago.com.pe/developers/en/docs/subscriptions/landing |
| Cloudflare Workers | https://developers.cloudflare.com/workers/ |
| Workers KV | https://developers.cloudflare.com/kv/ |
| `wrangler secret` | https://developers.cloudflare.com/workers/wrangler/commands/#secret |

## Non-negotiable rules

1. Verify **every** request — there is no "skip in prod" flag, and no route
   trusts a body it has not authenticated.
2. Hash the **raw body bytes**, never re-serialized JSON.
3. Use the endpoint secret for **that exact endpoint** (test ≠ live).
4. Process **idempotently**: `event.id` is stored for 30 days, and a failed
   event drops its marker so the provider's retry still lands.
5. Return 2xx fast; 5xx only when we *want* a retry.
6. Never put a private key, `sk_live_…`, `whsec_…` or an MP access token in this
   repo or in client JavaScript. Nothing here logs a secret, a token or a raw
   webhook body.

## What this protects — and what it does not

**It does stop:**

- **Forged entitlements.** `localStorage.isPro = true` is worthless: the client
  only grants Pro for a token whose ES256 signature verifies against the
  published public key. Minting one requires the private key, which lives in
  Cloudflare's secret store.
- **Shared/copied entitlements going stale.** Tokens expire in 72h and are
  re-issued only from live KV state.
- **Cancellations and failed renewals lingering.** `customer.subscription.deleted`,
  `customer.subscription.updated` to `past_due` or `unpaid`, and a paused
  Mercado Pago preapproval all flip the stored status; the next `/v1/license`
  call refuses or downgrades. Even with no event at all, access stops at
  `periodEnd`. A subscription cancelled while it was not paid up keeps none of
  the unpaid period, in any order its dunning is processed in (VG-100).
- **Unpaid "completed" checkouts.** A delayed payment method that never clears
  never yields a token, even when the subscription turns `active` first or its
  invoices keep coming after the payment failed.
- **One-off payments becoming lifetime access**, and **stale events
  resurrecting a cancelled subscription** (see above).
- **Spoofed webhooks.** No signature, no state change — and Mercado Pago
  notifications are re-confirmed against the API, so a valid-looking body
  claiming `status: "approved"` changes nothing.
- **Replays and provider retries** double-applying.

**It cannot stop:**

- **A determined user unlocking Pro in their own browser.** The site is static
  vanilla JS on GitHub Pages: the feature code ships to the client, so anyone
  can edit it in devtools, patch the verification call, or run a modified copy.
  That is a property of client-side gating, not a bug here. Server-side
  verification makes it a deliberate act of tampering rather than a one-line
  localStorage edit, and it means nobody accidentally or casually holds Pro.
- **Sharing one license id.** A license id copied to a friend still verifies.
  There is no device binding and no account system; the mitigation is that a
  cancellation kills every copy at once.
- **A refunded Stripe subscription renewal.** Refunds and disputes of a
  *one-time* payment do end the access they bought: the checkout session names
  its payment intent, that is kept in a `pay:` index, and the refunded charge
  and the dispute both name the same payment intent. A subscription's renewal
  is the gap. Its charge is paid against an invoice, and Stripe's current API
  version carries no payment intent on an invoice webhook at all — the field
  was removed, and the `payments` that replaced it is only sent when it is
  expanded, which a webhook never does. So a renewal's payment is never seen
  before its refund and cannot be matched to a license.

  An account on an **older** API version does send `invoice.payment_intent`,
  and there the renewal is covered, including a dispute of the latest
  renewal's own charge. That claim used to be in this README and was not true:
  the index was written, but the reversal then worked out which payment had
  bought the period by arithmetic — one plan interval past the reversed charge
  plus a week of slack — and a renewal's period is two intervals past the
  first charge, so it read as somebody else's and access stayed on. The record
  now remembers which payment moved the period end out, so a reversal naming
  that payment ends the period and one naming a different payment leaves it
  alone, with no sum to get wrong. The same change fixed a fully refunded
  yearly pass whose delayed payment had settled eight days after the charge
  was raised — one day past that week of slack — which had also stayed Pro.
  The arithmetic remains for Mercado Pago, which indexes no payment intents,
  and for a Stripe payment that confirmed money without lengthening anything.

  An id is proof only while it names the period actually held, and getting
  that wrong costs a customer access they paid for. Two shapes do it, both
  found by re-attacking the identity rule itself (QA round 7), and both now
  pinned by tests: money that moves the period end out and names **no**
  payment clears the id rather than leaving the previous month's on it — an
  invoice settled from a credit balance or marked paid out of band carries
  none, and an account's API version can change between two months; and a
  paid invoice for the very period the record **already** holds is recorded as
  that period's payment even though it lengthened nothing, because a plan
  change emits the subscription's new period end before the invoice that paid
  for it. Without the first, the refund of month one ended a month two that
  had been paid for. Without the second, the same refund ended a short
  prorated month two, because the sum cannot tell a prorated period from an
  unpaid one.

  The second of those is narrowed, because as first written it was wrong in
  both directions. A proration charged at once mid-cycle is an equal-end paid
  invoice too, and it was taking the period over from the payment that bought
  it: the refund of the proration then ended a month it had not bought, and
  the refund of the real payment left that month running. When two payments
  end the same period, the first one bought it and the later one topped it up,
  so the record keeps the period its id was recorded for and an equal-end
  invoice is taken only when no payment has claimed that period yet. A refund
  of a top-up therefore ends nothing by identity and falls to the arithmetic,
  which errs toward keeping access — the right side to err on for a credit the
  customer did not ask to lose a month for.

  A refund also ends only what its payment bought, and leaves the rest only
  on evidence that somebody paid for it. The record keeps the end the named
  payment bought (`periodPaymentEnd`); when the period held runs more than
  the same week of slack past it, a later event carried it there (a
  renewal's or a plan change's snapshot, a trial that moved the billing
  date, a deletion's). The refund leaves that period standing only when a
  payment for a period ending past the refunded one is on record, made no
  earlier than the refunded payment's own first record in the log, and its
  own money has not gone back (`refundLeavesPeriod`, `laterPaymentKnown`).
  An earlier one paid for something the refunded payment replaced: a yearly
  plan switched to monthly leaves its year's payment in the log, and round 7
  read it as money for every later month, so the month's own refund kept Pro
  to its end.
  Otherwise it ends access at the refund and keeps the period for that later
  payment to give back (`periodEndIfPaid`): while the subscription is open
  the answer is 402, not 403 (`awaitsLaterPayment`), so the browser keeps its
  licence for the payment, which gives the period back when it comes; after
  a deletion, a payment made before it restores it. Round 6 of the VG-99
  follow-up left the period standing whenever no debt was open at the
  refund, and so gave out a period nobody paid for whenever the event that
  carried it brought neither money nor a debt: a yearly plan whose billing
  date a trial had moved kept 370 days after its annual payment was refunded,
  a renewal cancelled in its invoice's draft hour kept month two after month
  one was refunded, and a switch to yearly whose invoice failed an hour after
  the refund kept the unpaid year. The cost of asking for evidence: between
  a refund of month one and the switch's own payment, the customer gets 402
  rather than Pro, the side Stripe's advice to extend access on
  `invoice.paid` puts it on. Before round 6, a refund of month one processed
  before a switch to yearly's own payment ended the year, and once the
  deletion was processed too nothing gave it back. For the same reason money
  that names no payment and lengthens the period by no more than that week
  paid the same period and leaves the claim in place: a subscription's
  checkout, counted one plan interval from when its money arrived, used to
  clear the first invoice's claim, and the arithmetic then counted month
  one's charge as a year after the switch. A refund that finds no payment
  named for the period (money that named none cleared the claim) counts the
  refunded charge on what its own invoice bought, never less than a month,
  rather than on the plan held now (`reversedPaymentReach`): a switch to
  yearly settled from the credit balance in the first week of a card-paid
  month used to lose the year to month one's refund (VG-135). An invoice
  whose total is 0 (a trial's: "The customer receives a 0 USD invoice") is
  no money at all: it neither claims nor clears a period, restores nothing
  after a deletion and writes no `paid:` key (VG-133). One settled from the
  customer's credit balance pays 0 but has a total, and is money. So is a 0
  the seller priced (`boughtNothing`): an invoice a discount brought to 0 (a
  100% coupon, a comp, a retention offer), or whose own line carries the
  price while a negative invoice item zeroes it, is the seller's grant for
  its period, which Stripe settles as paid and never charges for, so a
  refund of an earlier month leaves it, as it leaves a month given as a
  credit. Round 7 read those as nothing and held the customer at 402 for a
  charge that never comes. A total below 0 is a trial's too when the
  subscription's own line is at 0: with Stripe's default prorations, a trial
  added to a paid plan credits the unused time, and read as money it kept
  the trial's 370 days after the annual payment was refunded. A renewal
  (`subscription_cycle`) is never a trial's: a subscriber the seller moved to
  a free price renews with its own line at 0, and that month is a grant too.
  So is a first period a 100% coupon priced as a proration line (a future
  billing anchor): Stripe bills it at the discounted price and leaves the
  discount out of `total_discount_amounts`, so an invoice of proration lines
  only, every line at 0, that names a discount is the seller's grant
  (VG-136).

  The record also remembers every payment whose money went back, the latest
  twelve (`reversedPayments`, in the `reversed:` key too), not only the
  latest charge's reversal: with a month's own payment refunded and then an
  older invoice's late payment refunded too, a late `active`, or a payment
  dated before the deletion, used to give the month back.

  The remedy for a current-API renewal is the one that always worked:
  cancel the subscription in Stripe, which ends renewals, and revoke the grant
  from the admin page if the current period should go too.

  There is a route that would close this without any API call from the webhook
  path, if the international rail ever is Stripe: the `InvoicePayment` object
  that replaced the field carries both `invoice` and
  `payment.payment_intent`, and it has its own `invoice_payment.paid` event.
  Subscribing to it and keeping two indexes — payment intent → invoice from
  that event, invoice → license from `invoice.paid` — lets a refund resolve
  payment → invoice → license with no guessing and no ordering dependency.
  It is not built, because a Peru-registered seller cannot be a Stripe
  merchant (checked against `stripe.com/global` on 2026-11-03: Peru is not a
  supported country) and the international rail is to be a merchant of record,
  so this handler may never see a live event. Matching a refund by `customer`
  instead was considered and rejected: a customer with any second purchase on
  the account would have their Pro ended by the refund of something unrelated,
  and taking paid access away on a guess is the wrong direction to be wrong
  in.
- **A dispute that is won.** Access ended when the dispute was opened and
  nothing puts it back automatically: there is no "un-refund" in this store.
  Give the time back from **Dar Pro** on the admin page.
- **Protecting content that has already been downloaded.** Everything the site
  ships is public by definition. Only genuinely server-side value (data the
  worker holds back) can be withheld.
- **Working while the worker is down.** If Cloudflare or the worker is
  unreachable, no new tokens are issued; the client keeps whatever unexpired
  token it holds and degrades afterwards. Decide deliberately whether that
  degradation is "stay Pro until expiry" or "drop to free", and say so in
  `docs/10-SUBSCRIPTIONS.md`.

In short: it makes entitlements **authentic and revocable**, which is what
billing needs. It does not make a static site's client-side features
un-hackable, and no serverless endpoint can.
# PR #38 integration review — 2026-11-15

Reconciled with main after #40 (`ad5d35c`). The conflict was the default
mutation-set list: both main's `pitch` set and this branch's `ledger` set now
run. Account, webhook and schema changes merged without textual conflicts.

Five review passes covered transaction read-set validation and retries,
idempotency and provider failure responses, atomic account writes, schema and
retention changes, and preservation of main's pitch/default mutation gates.
The D1 batch rollback premise is documented at
https://developers.cloudflare.com/d1/observability/find-expensive-queries/.

Local lint passed. The combined Node/worker run produced 1,096 passes, two
existing TODOs, and one environment failure: a child process with an intentionally
minimal environment cannot resolve its home directory in this sandbox. The full
core command also requires a localhost socket denied here. GitHub CI must pass
on the integrated head before merge. No local browser/visual or physical-device
verification is claimed; the four visual review formats are unverified locally.

Deployment remains a separate step. Payments with a DB binding depend on D1;
without it, the existing KV fallback retains its previous limitations. During
a future worker rollout, old isolates may still write KV, so the PR's quiet-hour
rollout and webhook-log review remain necessary. No bindings, secrets or signing
keys were changed by this integration, and the worker was not deployed.

