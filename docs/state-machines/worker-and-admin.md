# Worker accounts, events and the admin page

This part of the app keeps track of who may sign in and how (login codes, sessions, accounts and their identities), the
practice each account has stored, the anonymous statistics and experiment exposures, the problem reports and how the
owner triages them, the Pro the owner hands out (grants and gift codes), and whether the worker and its operations are
healthy. Almost all of it lives in the worker's D1 database (`workers/entitlements/src/schema.js:44-279`), in the tables
`accounts`, `identities`, `sessions`, `login_codes`, `progress`, `rate_limits`, `events`, `exposures`, `ingest_daily`,
`reports`, `grants`, `gift_codes`, `gift_redemptions`, `license_links`, `checkout_refs`, `health_flags` and
`schema_meta`; the voice-type finder's `voice_labels`, `voice_calibration` and `voice_counts` are drawn with the finder, in
[routines-and-path.md](routines-and-path.md#r10-voice-type-finder-and-its-kept-results). The KV namespace `ENTITLEMENTS` holds a health flag under `health:flag:<name>` when D1 refuses it
(`workers/entitlements/src/db.js:721-772`). The paid records the admin lookup reads come from the payment ledger, D1
`ledger_kv` first and KV after it (`workers/entitlements/src/ledger.js:183-194`,
`workers/entitlements/src/grants.js:831-842`); the payment machines themselves are documented with the payment findings,
not here. The worker isolate's memory holds only caches, among them the schema memo `schemaReady`
(`workers/entitlements/src/db.js:15`) and the Google key cache (`workers/entitlements/src/google.js:34`). In the
browser, `admin.html` keeps its gate, its lists and their request numbers in page memory, one copy per tab
(`js/admin.js:890-891`, `:1808-1814`, `:2000-2006`, `js/admin-layouts.js:161`, `:529`). It reads the session from the
localStorage key `vt_account_session_v1` through `js/account.js` (`js/account.js:23`) and the language from `vt_lang`
(`js/admin.js:668`), both shared by every tab of the browser. The learner's sign-in code step lives only in the DOM
(`js/app.js:12209-12234`). Nothing in this part uses sessionStorage or IndexedDB; recordings never reach the worker
(`workers/entitlements/src/progress.js:14-15`). GitHub holds the health alarm's state as repository variables and an
open issue (`.github/workflows/health-ping.yml:9-13`, `:128-178`). Checked on 2026-11-26 against branch
`claude/project-thread-0x2uc3`, which is main plus the open PR #59; every line number below is that branch's. Every
citation in this paragraph is of commit `7e09247` (2026-12-01), checked again on 2026-12-07, and so are the citations
QA-98 corrected below. The client side of the session and the admin gate is also drawn in
[accounts-and-sync.md](accounts-and-sync.md), and issues found there are cited by their SM-ACC and SM-SYN numbers.

In the diagrams, blue states are written to storage (D1, KV or localStorage) and white states are held in memory
only. A note in each diagram says whether its states are kept per request, per tab, per browser, per account or per
deployment.

| Machine | Files | Where its state lives | What it decides |
| --- | --- | --- | --- |
| [WA1. Login code](#wa1-login-code) | worker `accounts.js`, `api.js`, `email.js`, `js/app.js` | D1 `login_codes`, tab DOM | Which emailed code signs a person in |
| [WA2. Session](#wa2-session) | worker `accounts.js`, `api.js`, `js/account.js` | D1 `sessions`, `vt_account_session_v1` | Whether a bearer token authorises a request |
| [WA3. Account and identities](#wa3-account-and-identities) | worker `accounts.js`, `api.js` | D1 `accounts`, `identities` | Which account a sign-in lands on |
| [WA4. Stored progress row](#wa4-stored-progress-row) | worker `progress.js`, `js/sync.js`, `js/storage.js` | D1 `progress` | Which write wins for one profile, and how many profiles an account may keep |
| [WA5. Rate-limit bucket](#wa5-rate-limit-bucket) | worker `db.js`, `api.js`, `events.js`, `reports.js` | D1 `rate_limits` | Whether a public request may spend a write |
| [WA6. Event ingest and forget](#wa6-event-ingest-and-forget) | worker `events.js`, `js/analytics.js`, `js/privacy-switch.js` | per request, D1 `events`, `ingest_daily` | Whether a beacon is stored, and what forget deletes |
| [WA7. Exposure and readout horizon](#wa7-exposure-and-readout-horizon) | worker `events.js`, `db.js` | D1 `exposures`, recomputed per read | Which arm a browser is in, and when a result may be read |
| [WA8. Problem report and triage](#wa8-problem-report-and-triage) | worker `reports.js`, `js/admin.js` | D1 `reports`, admin tab memory | Where a report stands and what the owner noted |
| [WA9. Schema bootstrap](#wa9-schema-bootstrap) | worker `db.js`, `schema.js` | isolate memory, D1 `schema_meta` | Whether the tables must be created |
| [WA10. Health flags](#wa10-health-flags) | worker `db.js`, `index.js` | D1 `health_flags`, KV `health:flag:<name>` | Whether the probe reports writes failing |
| [WA11. Daily sweep](#wa11-daily-sweep) | worker `index.js`, `db.js`, `wrangler.toml` | worker memory per run | What ages out, and whether a run failed |
| [AD1. Admin page gate](#ad1-admin-page-gate) | `js/admin.js`, `admin.html`, `js/account.js` | tab memory, `body[data-gate]` | Whether the owner's tools are shown |
| [AD2. Lookup, give Pro and revoke](#ad2-lookup-give-pro-and-revoke) | `js/admin.js`, worker `api.js`, `grants.js` | tab memory and DOM | What the page says one account holds |
| [AD3. Grant](#ad3-grant) | worker `grants.js`, `api.js` | D1 `grants`, `accounts.trial_used_at` | Whether a handed-out month entitles now |
| [AD4. Gift code](#ad4-gift-code) | worker `grants.js`, `api.js`, `js/admin.js` | D1 `gift_codes`, `gift_redemptions` | Whether a code can still be redeemed |
| [AD5. Holders and reports lists](#ad5-holders-and-reports-lists) | `js/admin.js` | tab memory | Which rows are on screen under which filter |
| [AD6. Statistics, designs and glance](#ad6-statistics-designs-and-glance) | `js/admin.js`, `js/admin-layouts.js` | tab memory | What the read-only panels show |
| [AD7. Admin page language](#ad7-admin-page-language) | `js/admin.js`, `js/admin-layouts.js` | tab memory, `vt_lang` | Which language each part of the page draws in |
| [AD8. Operations](#ad8-operations) | worker `index.js`, `redeploy.sh`, `.github/workflows/*.yml` | env, D1, KV, GitHub | Whether the owner is told the worker is healthy, and which CI runs finish |

## Worker accounts and events

### WA1. Login code

**What it is for.** An emailed six-digit code proves the person holds the address. Asking for a code retires every live
code for the address and stores a new one in one batch (`workers/entitlements/src/accounts.js:388-411`), then sends it
(`workers/entitlements/src/api.js:361-367`). A right code is spent in the same batch that opens the session
(`workers/entitlements/src/accounts.js:290-305`); each code allows five wrong guesses
(`workers/entitlements/src/accounts.js:27`, `:493-525`). Email sign-in is off in the shipped configuration
(`EMAIL_PROVIDER = ""`, `workers/entitlements/wrangler.toml:96`), so every defect here is latent until go-live gate step
7 turns it on.

```mermaid
stateDiagram-v2
  direction LR
  state "Live, no wrong guess" as Live
  state "Guessed, 1 to 4 wrong" as Guessed
  state "Exhausted, 5 wrong, burn pending" as Exhausted
  state "Live but never delivered" as Undelivered
  state "Past expiry, not yet marked" as Lapsed
  state "Consumed, consumed_at set" as Consumed {
    state "Spent, a session opened" as Spent
    state "Burned after 5 wrong" as Burned
    state "Superseded by a newer code" as Superseded
    state "Expired, marked on a read" as Marked
  }
  [*] --> Live : email start, send ok
  [*] --> Undelivered : email start, send failed or 10 s
  Live --> Superseded : newer code issued
  Guessed --> Superseded : newer code issued
  Undelivered --> Superseded : newer code issued
  Live --> Guessed : wrong digits
  Undelivered --> Guessed : the older, delivered code typed
  Guessed --> Guessed : wrong digits
  Guessed --> Exhausted : fifth wrong digits
  Exhausted --> Burned : guarded burn
  Live --> Spent : right digits, same batch as session
  Guessed --> Spent : right digits
  Live --> Lapsed : 15 minutes pass
  Guessed --> Lapsed : 15 minutes pass
  Undelivered --> Lapsed : 15 minutes pass
  Lapsed --> Marked : verify reads it
  Consumed --> [*] : daily sweep
  Lapsed --> [*] : sweep, an hour after expiry
  note right of Undelivered
    Same D1 columns as Live. Nothing records that the mail failed.
    Rows are per address in D1 login_codes, at most one live.
    The code step on screen is per tab, DOM only, lost on reload.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Live,Guessed,Exhausted,Undelivered,Lapsed,Spent,Burned,Superseded,Marked stored
```

**Invariants.**
- At most one live code per address. Holds: the retire and the insert are one batch
  (`workers/entitlements/src/accounts.js:399-409`).
- A code opens at most one session. Holds: the session insert is guarded on the code being unspent, in the same
  batch that spends it (`workers/entitlements/src/accounts.js:292-300`).
- At most five judged guesses per code, under concurrency too. Holds: the attempt is reserved by a guarded update
  before the hash is compared (`workers/entitlements/src/accounts.js:493-500`).
- The live code is one the person received. Broken: the new code is committed before the send, so a failed send
  leaves an undelivered code live and the delivered one retired (`workers/entitlements/src/api.js:361-367`). See
  SM-WKA-03.
- An answer of `sent: true` means a mail went out. Broken: a full per-address bucket answers it with nothing sent
  (`workers/entitlements/src/api.js:354-359`). See SM-WKA-04.
- `consumed_at` carries four meanings (spent, burned, superseded, expired), so the verify answer cannot tell a person
  that a newer code replaced theirs; their digits are judged against the newest live row and read as `bad_code`
  (`workers/entitlements/src/accounts.js:460-467`).

**Talks to, and the copy it can disagree with.** The email provider (`workers/entitlements/src/email.js:177-203`), the
session (WA2), the rate-limit buckets `login:ip`, `login:email` and `verify:ip` (WA5), and the code step in the
learner's panel (`showCodeStep`, `showEmailStep`, `js/app.js:12209-12234`). It disagrees with the person's inbox: two
tabs or two devices asking for a code leave only the last issued one working, the mails can arrive in any order, and a
reload drops the code step from the DOM, so the person asks again and retires the code they hold.

### WA2. Session

**What it is for.** A session is the server's record of a bearer token: only its hash is stored, it lasts a fixed
90 days from sign-in (`workers/entitlements/src/accounts.js:21`), and every authenticated route resolves it first
(`workers/entitlements/src/accounts.js:319-347`).

```mermaid
stateDiagram-v2
  direction LR
  state "Active, last_seen fresh" as Active
  state "Active, last_seen over an hour old" as Due
  state "Revoked" as Revoked
  state "Expired, 90 days after sign-in" as Expired
  state "Row fine, account disabled" as Disabled
  state "Row fine, account gone" as NoAccount
  [*] --> Active : email verify or Google sign-in
  Active --> Due : an hour without a request
  Due --> Active : next request writes last_seen_at
  Active --> Revoked : logout, or logout everywhere
  Due --> Revoked : logout, or logout everywhere
  Active --> Expired : expires_at passes, never extended
  Due --> Expired : expires_at passes
  Active --> Disabled : operator sets disabled_at
  Disabled --> Active : operator clears disabled_at
  Active --> NoAccount : operator deletes the account
  Revoked --> [*] : sweep, a day after expires_at
  Expired --> [*] : sweep, a day after expires_at
  note right of Revoked
    Rows are per account and sign-in in D1 sessions, hash only.
    The token is per browser in vt_account_session_v1
    and per tab in memory. A tab can hold a Revoked token
    and still say signed in.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Active,Due,Revoked,Expired,Disabled,NoAccount stored
```

**Invariants.**
- Only the token's hash is stored (holds: `workers/entitlements/src/accounts.js:325-326`).
- A revoked, expired or disabled session authorises nothing from its next request on (holds:
  `workers/entitlements/src/accounts.js:330-342`). A request that already passed the check still completes.
- A read needs no write. Broken: the hourly `last_seen_at` update runs inline on the read path, unguarded
  (`workers/entitlements/src/accounts.js:343-345`), and the fetch handler takes no `ctx` to defer it
  (`workers/entitlements/src/index.js:891`). See SM-WKA-09.
- A licence token minted before a revoke stays valid for its 72 hours on the device that holds it
  (`LICENSE_TTL_SECONDS`, `workers/entitlements/wrangler.toml:38`). By design of an offline-verifiable token.

**Talks to, and the copy it can disagree with.** The account (WA3), every authenticated route, and `js/account.js`,
which turns a `/v1/me` 401 into a sign-out (`js/account.js:649-655`). The D1 row can say revoked while a tab still
says signed in: that is the Dead state of A1 and issues SM-ACC-03 and SM-SYN-08 in
[accounts-and-sync.md](accounts-and-sync.md). A daily user is signed out on day 90 whatever their activity, because
`expires_at` never slides.

### WA3. Account and identities

**What it is for.** One account per normalised address (`workers/entitlements/src/schema.js:52`), and one row per way
the person proved themselves (`workers/entitlements/src/schema.js:62-70`). A Google sign-in finds its account by the
Google `sub` first, and only a `sub` seen for the first time is matched by address; it may not join an account that
already has another Google identity (`workers/entitlements/src/api.js:446-465`).

```mermaid
stateDiagram-v2
  direction LR
  state "Absent" as Absent
  state "Created, no identity" as NoIdentity
  state "Email identity" as EmailOnly
  state "One Google identity" as GoogleOnly
  state "Email and one Google identity" as Both
  state "Two Google identities" as TwoGoogle
  [*] --> Absent
  Absent --> NoIdentity : admin gift to the address
  Absent --> EmailOnly : email code verified
  Absent --> GoogleOnly : Google sign-in
  NoIdentity --> EmailOnly : email code verified
  NoIdentity --> GoogleOnly : Google sign-in by address
  EmailOnly --> Both : Google sign-in by address
  GoogleOnly --> Both : email code verified
  GoogleOnly --> GoogleOnly : other Google sub, 409
  Both --> Both : other Google sub, 409
  NoIdentity --> TwoGoogle : two subs sign in at once
  EmailOnly --> TwoGoogle : two subs sign in at once
  note right of TwoGoogle
    Should be impossible. identities is unique on provider
    and subject only, and the check is a read before the write.
    Per account in D1 accounts and identities.
    disabled_at is a flag on any of these states.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class NoIdentity,EmailOnly,GoogleOnly,Both,TwoGoogle stored
```

**Invariants.**
- One account per normalised address. Holds: `UNIQUE` on `email_normalized`, and the insert is
  `ON CONFLICT DO NOTHING` followed by a re-read (`workers/entitlements/src/accounts.js:182-203`).
- At most one Google identity per account. Not enforced by the schema: `identitySubjects` is read
  (`workers/entitlements/src/api.js:455`) and `recordIdentity` written (`:463`) as separate statements. See SM-WKA-11.
- `accounts.role` decides nothing. `isAdmin` reads `ADMIN_EMAILS` only (`workers/entitlements/src/accounts.js:554-563`)
  and `publicAccountFor` overwrites the column in every answer (`workers/entitlements/src/api.js:153-155`).
- `accounts.locale` is written at creation and never updated (`workers/entitlements/src/accounts.js:194`).

**Talks to, and the copy it can disagree with.** Sessions (WA2), grants and the trial latch (AD3), the admin lookup
(AD2). `role` can disagree with `ADMIN_EMAILS` for an admin added or removed after their first sign-in, and the
personal-data export in `docs/ADMIN-GUIDE.md:1287` prints the stale column. A Google account whose address changes
keeps its account by `sub`, while an email code to the new address makes a second account with no merge path (the
documented AUTHN-1 trade-off, `workers/entitlements/src/api.js:426-439`).

### WA4. Stored progress row

**What it is for.** One row per account and profile holds the browser's practice bag, written with a
compare-and-swap on `rev` (`workers/entitlements/src/progress.js:263-295`). A first write is refused once the account
holds three rows (`workers/entitlements/src/progress.js:31`, `:237-259`). The browser's side of this row is S9 in
[accounts-and-sync.md](accounts-and-sync.md#s9-server-progress-row).

```mermaid
stateDiagram-v2
  direction LR
  state "Absent, rev 0" as Absent
  state "Stored at rev n" as Stored
  [*] --> Absent
  Absent --> Stored : PUT baseRev 0, under 3 rows
  Absent --> Absent : PUT baseRev 0, account full, profile_limit
  Absent --> Absent : PUT baseRev above 0, 409 empty copy
  Stored --> Stored : PUT baseRev n, rev becomes n plus 1
  Stored --> Stored : PUT older baseRev, 409 with server copy
  Stored --> Stored : too large or bad document, refused
  Stored --> Absent : DELETE, no client calls it
  note right of Stored
    Per account and profile in D1 progress.
    Profile ids are made per browser and the profile list
    vt_profiles_v1 is never synced, so each browser fills
    the account's 3 rows with ids no other browser knows.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Stored stored
```

**Invariants.**
- No lost update between two writers of one row. Holds on D1: `UPDATE ... WHERE rev = ?5`
  (`workers/entitlements/src/progress.js:282-288`). The success test counts a missing `meta` as one changed row
  (`:289`), the opposite of `changedRows` (`workers/entitlements/src/db.js:228-231`), which only matters on a test shim.
- At most three rows per account. Holds atomically (`workers/entitlements/src/progress.js:237-245`).
- "Stored verbatim, so adding an exercise or a metric needs no migration" (`workers/entitlements/src/progress.js:4-6`).
  Broken in practice: every client write is `mergeBag`'s closed list of keys (`js/sync.js:1143-1165`). See SM-WKA-07.
- The three-row cap "matches the client's Pro profile cap" (`workers/entitlements/src/progress.js:30`). Broken: the
  client cap is per browser (`js/storage.js:28`) and ids are minted per browser (`js/storage.js:327-332`). See SM-WKA-01.

**Talks to, and the copy it can disagree with.** `js/sync.js`, the session, and the bucket `progress:acct`. The
account's rows disagree with each browser's `vt_profiles_v1`: only the profile id `default` is shared between two
devices, and nothing reads the account's list of profiles (`workers/entitlements/src/progress.js:72`) or deletes a row
(`:304-310`).

### WA5. Rate-limit bucket

**What it is for.** A fixed-window counter per key that every public write route asks before it spends anything
(`workers/entitlements/src/db.js:316-361`). A refusal writes nothing (`:318-321`).

```mermaid
stateDiagram-v2
  direction LR
  state "Open, count under the limit" as Open
  state "Full, count at the limit" as Full
  state "Stale, window has turned" as Stale
  [*] --> Open : first hit, count is the cost
  Open --> Open : hit with room, or reserve and release
  Open --> Full : hit reaches the limit
  Full --> Full : hit refused, nothing written
  Open --> Stale : window turns
  Full --> Stale : window turns
  Stale --> Open : next hit restarts the count
  Stale --> [*] : sweep, window over a day old
  note right of Full
    One row per bucket key in D1 rate_limits. Keys are per raw IP,
    per address block, per email, per account, per browser id
    or per deployment. A slot spent before a later failure
    is not given back.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Open,Full,Stale stored
```

**Invariants.**
- No lost update on the count. Holds: the window start and the increment are both guarded writes
  (`workers/entitlements/src/db.js:337-361`).
- Windows are epoch-aligned, so a burst can spend two windows' worth across a boundary. Accepted.
- A slot is spent only for work done. Broken in two places: email start spends `login:email` before the send that
  may fail (`workers/entitlements/src/api.js:354-367`), and the report route spends per-address slots before a later
  gate refuses (`workers/entitlements/src/reports.js:828-865`).

**Talks to, and the copy it can disagree with.** Every public write route. The sign-in buckets are keyed on the raw
address (`workers/entitlements/src/api.js:350`, `:390`), so a classroom or a carrier NAT shares ten email starts an
hour (SM-WKA-10) while an IPv6 /64 gets a fresh allowance per address (SM-WKA-05). The per-email bucket is shared by
the owner of the address and every stranger, which is what makes SM-WKA-04 possible.

### WA6. Event ingest and forget

**What it is for.** `POST /v1/events` takes a batch of anonymous events from one browser id, refuses what is not
ours to keep, sheds what is past the day's cap, and stores the rest with any first exposures in one batch
(`workers/entitlements/src/events.js:974-1020`). `POST /v1/events/forget` deletes what one browser id sent
(`workers/entitlements/src/events.js:1208-1243`).

```mermaid
stateDiagram-v2
  direction TB
  state "One POST /v1/events" as Request {
    state "Refused before the body" as Early
    state "Refused body" as BadBody
    state "Sanitized" as Clean
    state "Shed, daily cap" as Shed
    state "Rate limited" as Limited
    state "Admitted" as Admitted
    state "Stored, one batch" as StoredBatch
    state "Counted in ingest_daily" as Counted
    [*] --> Early : off, GPC, bot, foreign origin
    [*] --> BadBody : too large, bad JSON, no consent
    [*] --> Clean : body read and sanitized
    Clean --> Shed : evday peek has no room
    Clean --> Limited : per-IP or per-browser bucket full
    Clean --> Shed : evday hit refused
    Clean --> Admitted : every gate passed
    Admitted --> StoredBatch : events and new exposures
    StoredBatch --> Counted : countIngest, a separate write
  }
  state "Rows of one browser id" as Rows {
    state "No rows" as NoRows
    state "Has rows" as HasRows
    [*] --> NoRows
    NoRows --> HasRows : a batch stored
    HasRows --> NoRows : forget
    NoRows --> HasRows : a batch in flight lands after forget
    HasRows --> NoRows : sweep at 180 days
  }
  note right of Rows
    A request is per request, worker memory.
    Rows are per browser id in D1 events and exposures.
    The browser resets its id right after forget.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class StoredBatch,Counted,HasRows stored
```

**Invariants.**
- A batch is stored whole or not at all. Holds: one `db.batch` (`workers/entitlements/src/events.js:1170-1192`).
- The cap writes nothing when it refuses. Holds: the day's cap is peeked before any gate writes
  (`workers/entitlements/src/events.js:1104-1114`).
- Forget deletes everything stored under the browser id. Broken: it is a plain delete with no tombstone
  (`workers/entitlements/src/events.js:1235-1239`), so a batch that commits after it is kept. See SM-WKA-06.
- `ingest_daily.exposure_new` equals the exposure rows inserted. Broken by racing batches: it is the length of a
  pre-read, not of the insert (`workers/entitlements/src/events.js:1016`). See SM-WKA-12.

**Talks to, and the copy it can disagree with.** `js/analytics.js`, which flushes every 4 s and on `pagehide`
(`js/analytics.js:41`, `:358`, `:432`), and the privacy switch, which sends forget and then resets the browser id
(`js/privacy-switch.js:146-151`). A stored batch's `finder_label` also goes to `recordVoiceLabels`, which keeps at
most one label per browser id in `voice_labels`, and forget deletes that label in the same batch as the events
(R10 in [routines-and-path.md](routines-and-path.md#r10-voice-type-finder-and-its-kept-results)). The rows a late batch leaves disagree with the browser's belief that it was
forgotten, and nobody holds the old id any more.

### WA7. Exposure and readout horizon

**What it is for.** The first exposure of a browser id to an experiment fixes its arm
(`workers/entitlements/src/events.js:662-687`, `:1170-1186`). The readout is recomputed on every admin read from the
exposures currently stored: the planned sample ends at the `nPerArm`-th earliest exposure of the slowest arm
(`cohortEnd`), and the result opens once that cohort is past its longest window and `minDays`
(`workers/entitlements/src/events.js:1474-1521`).

```mermaid
stateDiagram-v2
  direction TB
  state "Exposure row, per experiment and browser id" as Exposure {
    state "Absent" as ExAbsent
    state "Assigned, first arm wins" as Assigned
    state "Swept at 180 days" as Swept
    [*] --> ExAbsent
    ExAbsent --> Assigned : experiment_expose or app_open
    Assigned --> ExAbsent : forget
    Assigned --> Swept : sweep at first_at plus 180 days
    Swept --> Assigned : app_open re-asserts, first_at now
  }
  state "Readout, recomputed on each admin read" as Readout {
    state "no_exposures" as NoExp
    state "too_early, readyAt estimated" as TooEarly
    state "Cohort complete, waiting" as Complete
    state "Reached" as Reached
    [*] --> NoExp
    NoExp --> TooEarly : every arm has someone
    TooEarly --> Complete : every arm reaches nPerArm
    Complete --> Reached : cohortEnd plus maxTo, and minDays
    Reached --> Complete : sweep moves cohortEnd later
    Complete --> Complete : sweep moves cohortEnd later
  }
  note right of Readout
    Nothing about the readout is stored. Exposures are per
    browser id, not per account, so one person on two
    browsers can be in two arms.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Assigned stored
```

**Invariants.**
- The first exposure is the arm for good. Holds while the row lives (`INSERT OR IGNORE`,
  `workers/entitlements/src/events.js:1183-1186`).
- An arm is judged only on people exposed at least the metric's window ago. Holds
  (`workers/entitlements/src/events.js:1339`, `:1504`).
- Once the cohort is complete "it no longer changes, so looking again cannot move it"
  (`workers/entitlements/src/events.js:1459-1463`). Broken once the sweep reaches the cohort's first exposures
  (`workers/entitlements/src/db.js:596`). See SM-WKA-02.

**Talks to, and the copy it can disagree with.** Event ingest (WA6), the daily sweep (WA11) and the admin
experiments panel (AD6). The readout disagrees with the experiment's own plan once rows age out, and an old
participant's re-assertion counts as a fresh exposure (`workers/entitlements/src/events.js:675-686`). Forget also
shrinks a cohort that was meant to be fixed.

### WA8. Problem report and triage

**What it is for.** A report is stored as `new` (`workers/entitlements/src/reports.js:481`) after the deployment
ceiling, per-address, per-day and per-account limits (`:807-868`). The owner moves it along and writes a private note
from the admin page (`workers/entitlements/src/reports.js:660-683`, `js/admin.js:2231-2262`); the reporter sees the
status but never the note (`workers/entitlements/src/reports.js:524-537`).

```mermaid
stateDiagram-v2
  direction LR
  state "Open" as Open {
    state "new" as New
    state "new with a note, handled_by set" as Noted
    state "triaged" as Triaged
    [*] --> New : POST /v1/reports passes the limits
    New --> Noted : note-only save
    New --> Triaged : save as triaged
    Noted --> Triaged : save as triaged
    Triaged --> New : save as new, handled_at kept
  }
  state "Closed" as Closed {
    state "fixed" as Fixed
    state "wontfix" as Wontfix
    state "duplicate" as Duplicate
  }
  Open --> Closed : save with a closing status
  Closed --> Open : save from a stale card, or by choice
  Closed --> [*] : sweep, 180 days after the last save
  note right of Closed
    Per report in D1 reports. Each admin tab holds its own
    copy of the card, with the status and note as drawn.
    Every save writes both, with no version check.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class New,Noted,Triaged,Fixed,Wontfix,Duplicate stored
```

**Invariants.**
- A save changes only what this admin changed. Broken: the card always sends the status select and the note field as
  drawn (`js/admin.js:2128-2137`, `:2234-2238`), the update writes every triage column back with `WHERE id = ?1` only
  (`workers/entitlements/src/reports.js:666-672`), and an empty note clears the stored one (`:679-680`). See SM-ADM-01.
- `handled_at` is the first time the report left `new`, and is never cleared. Holds (`:681`).
- `handled_by` names who handled it. Contradicted by a note-only save on a `new` report, which sets `handled_by` and
  leaves `handled_at` empty (`workers/entitlements/src/reports.js:681-682`).

**Talks to, and the copy it can disagree with.** The report form (`js/reports.js`), the admin page, the reporter's
own list (`GET /v1/reports/mine`) and the sweep (`workers/entitlements/src/db.js:601`). Two admin tabs, two admins,
or a phone and a laptop each hold their own card, and the list is never refreshed after another tab's save, so the
later save from a stale card wins.

### WA9. Schema bootstrap

**What it is for.** Every database route first makes sure the tables exist. A warm isolate skips it; a cold one
reads one fingerprint row and runs the `CREATE ... IF NOT EXISTS` batch only when this exact schema text was never
recorded (`workers/entitlements/src/db.js:117-142`, `:176-185`).

```mermaid
stateDiagram-v2
  direction LR
  state "Isolate cold" as Cold
  state "Checked current, memo set" as Current
  state "Creating, one batch" as Creating
  state "Ready, memo set" as Ready
  [*] --> Cold
  Cold --> Current : fingerprint row in schema_meta
  Cold --> Creating : no fingerprint row
  Creating --> Ready : batch ran, fingerprint stored
  Creating --> Cold : batch fails, next request retries
  note right of Creating
    The memo is per isolate, in memory. The fingerprint row
    is per database in D1 schema_meta. Editing an existing
    CREATE TABLE records a new fingerprint and adds no column.
  end note
```

**Invariants.**
- Each deployed schema text runs its batch at least once. Holds: the key is a hash of the statements
  (`workers/entitlements/src/db.js:158-167`).
- The recorded version only rises during a rollout. Holds (`workers/entitlements/src/db.js:131-139`).
- Latent: a column added by editing an existing `CREATE TABLE` is recorded as created and never added, because
  `IF NOT EXISTS` skips the table. No such edit exists yet; a migration needs an `ALTER TABLE` statement of its own.

**Talks to, and the copy it can disagree with.** Every database route and the cron. During a rollout the old and the
new isolates each find their own fingerprint row, so they do not disagree.

### WA10. Health flags

**What it is for.** When something that must not fail does (a webhook that cannot finish, a sweep table that cannot
be swept), the worker writes a flag row; the probe reports a flag younger than an hour as `writes: failing`
(`workers/entitlements/src/db.js:685`, `:706-720`, `:780-786`, `workers/entitlements/src/index.js:568-604`).

```mermaid
stateDiagram-v2
  direction LR
  state "Never raised" as Never
  state "Current, under an hour old" as Current
  state "Stale, row kept" as Stale
  [*] --> Never
  Never --> Current : webhook or sweep failure
  Current --> Current : raised again
  Current --> Stale : an hour passes
  Stale --> Current : raised again
  note right of Stale
    Per flag name, per deployment, in D1 health_flags,
    or in KV health flag keys for a day when D1 refuses.
    The probe reads webhook_failed only.
    No sweep ever deletes a row.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Current,Stale stored
```

**Invariants.**
- The probe reports what the flags say. Holds only for `webhook_failed` (`workers/entitlements/src/index.js:578`,
  `:596`). `sweep_failed` is written (`workers/entitlements/src/db.js:671`) and read nowhere. See SM-WKA-08.
- "The 180-day sweep clears it" (`workers/entitlements/src/db.js:682-683`). Not true: `sweepTargets` has no
  `health_flags` entry (`workers/entitlements/src/db.js:588-609`).

**Talks to, and the copy it can disagree with.** `/v1/health?probe=1` and the GitHub pinger (AD8). The KV copy is
eventually consistent, up to about a minute behind, which is harmless for an alarm. The probe's answer disagrees with
what happened as soon as an hour has passed (SM-ADM-03).

### WA11. Daily sweep

**What it is for.** Once a day at 09:17 UTC (`workers/entitlements/wrangler.toml:137`), or when the owner presses
"Limpiar ahora" (`workers/entitlements/src/api.js:1271-1282`), the worker deletes what has aged out in chunks of
5,000 rows, at most three a table, and stops once the run has written 50,000 rows as D1 bills them, index entries
included (`SWEEP_WRITE_BUDGET`, `workers/entitlements/src/db.js:650-815`). It runs in two passes: every table's
first chunk, then one batch for each table whose first chunk came back full, sized by the budget left. A batch is
one query against D1's 50 an invocation.

```mermaid
stateDiagram-v2
  direction LR
  state "Idle" as Idle
  state "Sweeping, first chunks, then batches" as Sweeping {
    state "Deleting chunks of 5000" as Table
    state "Table done" as Done
    state "Table unfinished, chunk cap or budget" as Unfinished
    state "Table skipped, budget spent" as Skipped
    state "Table failed" as Failed
    [*] --> Table
    [*] --> Skipped : 50000 rows written
    Table --> Done : a chunk under 5000 rows
    Table --> Unfinished : three full chunks, or the budget cut it
    Table --> Failed : D1 error
    Done --> Table : next table
    Unfinished --> Table : next table
    Skipped --> Table : next run
    Failed --> Table : next table
  }
  state "Run ok" as RunOk
  state "Run failed, flag raised, throws" as RunFailed
  [*] --> Idle
  Idle --> Sweeping : cron 09.17 UTC, or Limpiar ahora
  Sweeping --> RunOk : no table failed
  Sweeping --> RunFailed : a table failed
  RunOk --> Idle
  RunFailed --> Idle
  note right of RunOk
    Per run, worker memory. The report lists
    skipped and cut tables, rows written and why
    the run stopped; only sweep_failed is kept.
  end note
```

**Invariants.**
- Each table is swept on its own, so one failure no longer rolls back the others. Holds
  (`workers/entitlements/src/db.js:708-727`). A batch is one transaction, so a failed chunk in it undoes the other
  chunk of that batch, never another table's.
- A table costs at most two of D1's 50 queries an invocation (`SWEEP_QUERIES_PER_TABLE`). Fourteen backlogged tables
  cost 29 from the cron and 31 from the admin's route; one query a chunk cost 43 and 45. Holds
  (`workers/entitlements/test/housekeeping-edges.test.mjs`, mutant HK29).
- Retention is 180 days for events, exposures, ingest counters, closed reports and the voice-type finder's labels
  (`workers/entitlements/src/db.js:607-655`; R10). The same rule deletes the front of a running experiment's cohort
  (SM-WKA-02).
- A run writes at most 50,000 rows as D1 bills them, half the free plan's 100,000 a day, plus at most one
  statement or batch past it; a backlog on one table does not starve the tables after it, and a table the budget
  skipped keeps its rows for the next run. Holds (`workers/entitlements/test/housekeeping-edges.test.mjs`, mutants
  HK31-HK34). Before the budget, fourteen backlogged tables could delete 210,000 rows in one run (audit of
  2026-12-08, P1).
- A table left unfinished is finished by a later run. Holds, but nobody is told: the cron path drops the report
  (`workers/entitlements/src/index.js:877-882`) and the admin page says only "done" (`js/admin.js:1544-1551`).

**Talks to, and the copy it can disagree with.** Every swept table and the health flags (WA10). What it has deleted
can disagree with the privacy page's 180-day promise whenever a table fails or falls behind (SM-WKA-08).

## Admin page and operations

### AD1. Admin page gate

**What it is for.** `admin.html` shows the owner's tools only after `/v1/me` answers and an admin route, the
gift-codes list, returns 200; the role in `/v1/me` is never trusted (`js/admin.js:962-1018`). The same gate is drawn
more briefly as A9 in [accounts-and-sync.md](accounts-and-sync.md#a9-admin-page-gate).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> checking : page load, worker configured
  [*] --> unconfigured : no VTAccount or no worker URL
  checking --> unreachable : signed out, methods failed
  checking --> signedOut : signed out, methods answered
  checking --> signedOut : /v1/me 401
  checking --> unreachable : no /v1/me answer in 10 s
  checking --> notAdmin : gift-codes probe 403
  checking --> signedOut : gift-codes probe 401
  checking --> unreachable : probe 0, 5xx or 503
  checking --> admin : gift-codes probe 200
  signedOut --> unreachable : Google button reports unreachable
  signedOut --> checking : Google sign-in accepted
  unreachable --> checking : Reintentar
  admin --> signedOut : Salir, or a 401 for the session held now
  notAdmin --> signedOut : Salir
  admin --> checking : designs read 401
  admin --> admin : a 401 for an earlier session, says so
  admin --> checking : a sign-in or sign-out in another tab followed
  note right of admin
    Page memory, per tab. The session it rests on is
    per browser in vt_account_session_v1. account.js
    follows it, and admin.js draws the gate again when
    it does.
  end note
```

**Invariants.**
- Exactly one gate block is visible, and the tools are visible only in `admin` (holds: `js/admin.js:867-896`).
- Leaving `admin` through `showGate` always clears what was drawn (holds: `js/admin.js:919`, `:936-966`). Since QA-85 a
  session that changes outside this tab is followed: `account.js` reads storage again on the `storage` event and on a
  return from the back-forward cache, and `admin.js` runs `boot()` again on a followed change (`js/admin.js:2475-2477`),
  which draws the gate for the session held now; only the newest boot draws, so one still waiting on its `/v1/me`, its
  probe or the sign-in methods when the page follows draws nothing (QA-95, `bootSeq`, `js/admin.js:1020-1056`).
  `admin-layouts.js` has no listener, and `sync.js` is not loaded here (`admin.html:314-317`, P48-24). See SM-ADM-07.
- A 401 ends only the session it was answered for. Holds: `api()` notes the token each request was sent with
  (`js/admin.js:817-823`), and `refusedText` passes it to `VTAccount.refused` (`:845-858`). When the page holds another
  session by then, the page says "No se hizo: se envió con la sesión anterior, que ya se cerró. Vuelve a intentarlo."
  and draws nothing again, because the follow already drew the new session's gate (QA-85, QA-88).
- The `/v1/me` race allows 10 s while `account.js` allows 15 s (`js/admin.js:982-985`, `js/account.js:41`), so an
  answer in between is ignored (SM-ACC-10) and "Reintentar" joins the request still out (SM-ADM-12).

**Talks to, and the copy it can disagree with.** `js/account.js`, `/v1/auth/methods`, `/v1/me`,
`/v1/admin/gift-codes`, `/v1/auth/google`, `/v1/auth/logout` and the Google script. The gate disagrees with
`ADMIN_EMAILS` until the next admin request answers 403. Salir here signs the studio out in every tab too: the token is
shared and revoked on the server (`js/account.js:619-630`).

### AD2. Lookup, give Pro and revoke

**What it is for.** The owner looks an account up by address and sees its entitlement, sign-ins, grants and paid
records (`js/admin.js:1029-1056`, `workers/entitlements/src/api.js:1220-1252`), gives days of Pro
(`js/admin.js:1313-1339`) and takes a grant back (`js/admin.js:1230-1255`).

```mermaid
stateDiagram-v2
  direction TB
  state "Lookup" as Lookup {
    state "Empty" as LEmpty
    state "Invalid address" as LInvalid
    state "Loading" as LLoading
    state "Not found, offers Dar Pro" as LNotFound
    state "Error" as LError
    state "Shown" as LShown
    state "Revoking" as LRevoking
    state "Shown with a notice" as LNotice
    [*] --> LEmpty
    LEmpty --> LInvalid : Buscar, not an address
    LEmpty --> LLoading : Buscar
    LShown --> LLoading : Buscar again, older answer dropped
    LLoading --> LNotFound : 404
    LLoading --> LError : other failure
    LLoading --> LShown : 200, seq current
    LShown --> LRevoking : Quitar acceso, confirmed
    LRevoking --> LNotice : 200, says removed either way
    LRevoking --> LShown : failure, error line
    LShown --> LNotice : Pro given
  }
  state "Give Pro" as Give {
    state "Idle" as GIdle
    state "Busy" as GBusy
    state "Maybe saved, answer lost" as GMaybe
    state "Refused" as GRefused
    state "Given" as GGiven
    [*] --> GIdle
    GIdle --> GBusy : Dar Pro, valid address and days
    GBusy --> GMaybe : status 0 after 8 s
    GBusy --> GRefused : 4xx or 5xx
    GBusy --> GGiven : 200
    GRefused --> GBusy : Dar Pro again
    GMaybe --> GIdle : lookup drawn
    GGiven --> GIdle : lookup drawn, holders reloaded
  }
  note right of Give
    Page memory and DOM, per tab. The stored copy is
    D1 grants and accounts, and the paid records in KV.
  end note
```

**Invariants.**
- A newer lookup always wins over an older answer (holds: `lookupSeq`, `js/admin.js:1023-1041`).
- The lookup's entitlement is the same `resolveEntitlement` the learner's `/v1/me` uses, so the two pages agree on Pro
  or not Pro (holds: `workers/entitlements/src/api.js:1231`).
- The lookup shows what the person holds. Broken for paid records: `paid` is the list already filtered to records that
  can issue a token (`workers/entitlements/src/grants.js:831-842`), so pending and suspended subscriptions are missing.
  See SM-ADM-04.
- A gift is made once per press (holds since docs/76): each press carries a `requestId`, a lost answer is asked again
  once with the same key, and the worker answers a repeated key with the gift it saved, under a unique index on
  `admin_audit (actor_id, request_id)` (`newRequestId` and `give` in `js/admin.js`, `grantForRequest` in
  `workers/entitlements/src/admin-safety.js`). SM-ADM-11 is closed by this.
- Every admin request is decided and logged in one statement: allowed only for a Google session under 12 hours old,
  `reauth_required` otherwise, and refused if the log row cannot be written (`adminGate`). The page answers
  `reauth_required` with the sign-in gate and keeps the session, which the studio still uses.
- Taking a grant back and switching an account off or on need a reason of 3 to 300 characters, kept in the log with
  addresses replaced by `[email]`; the account view lists the last 20 entries (`auditSection`).
- The lookup is a `POST`, so an address never sits in a URL or a request log; the page falls back to the old `GET`
  only when the worker answers 405 (`askAccountOf`).

**Talks to, and the copy it can disagree with.** `POST /v1/admin/account`, `POST /v1/admin/grants`,
`POST /v1/admin/grants/revoke`, `POST /v1/admin/accounts/disable` and `/enable`, `GET /v1/admin/audit` and the
holders list (AD5). A second admin tab can revoke a grant this tab still shows
as active; the worker refuses the second revoke correctly (`workers/entitlements/src/grants.js:386-397`) but the route
drops the reason (`workers/entitlements/src/api.js:1172`), so this tab says it removed the access (SM-ADM-10).

### AD3. Grant

**What it is for.** A grant is one row that says an account has a plan from `starts_at` to `ends_at`, made by the
owner, by a gift code or by the account trial (`workers/entitlements/src/grants.js:317-348`, `:544-590`, `:677-757`).
Its status is derived from the clock on every read (`workers/entitlements/src/grants.js:274-303`).

```mermaid
stateDiagram-v2
  direction LR
  state "scheduled, no writer makes it" as Scheduled
  state "active" as Active
  state "expired, derived at read" as Expired
  state "revoked" as Revoked
  [*] --> Active : admin gift, gift code or trial, starts now
  Scheduled --> Active : starts_at passes
  Active --> Expired : ends_at passes
  Active --> Revoked : Quitar acceso
  Expired --> Revoked : Quitar acceso
  Revoked --> Revoked : revoke again, reason dropped
  note right of Active
    Per account in D1 grants. A trial also latches
    accounts.trial_used_at, which a revoke never clears.
    The learner's licence token keeps Pro up to 72 h.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Scheduled,Active,Expired,Revoked stored
```

**Invariants.**
- Status has the same boundaries in its three readers: `toPublicGrant`, the list filter and the counts
  (`workers/entitlements/src/grants.js:287-303`, `:441-487`, `:496-524`). Holds.
- Revoking a trial never gives a second trial: `trial_used_at` stays (`workers/entitlements/src/grants.js:573-578`).
  Holds.
- Entitlement is the longest of the issuable paid records and the active grants
  (`workers/entitlements/src/grants.js:833-913`). Holds.
- Revoked is set once, by the first of two revokes (holds: `workers/entitlements/src/grants.js:391-397`).

**Talks to, and the copy it can disagree with.** The admin lookup and holders list, the learner's `/v1/me` and the
licence token. A revoke reaches the learner on their next online `/v1/me`; a held token keeps Pro for up to 72 hours
offline, which the revoke confirmation says.

### AD4. Gift code

**What it is for.** The owner makes a code that gives a number of days to up to a number of accounts, each once
(`workers/entitlements/src/grants.js:595-626`, `:677-757`), and can retire it (`:640-661`). Grants already made from
it stay.

```mermaid
stateDiagram-v2
  direction LR
  state "active" as Active
  state "usedup" as UsedUp
  state "revoked" as Revoked
  state "expired, only by API" as Expired
  [*] --> Active : Crear código
  Active --> UsedUp : last use redeemed
  Active --> Expired : expiresAt passes
  Active --> Revoked : Anular
  UsedUp --> Revoked : Anular
  Expired --> Revoked : Anular
  note right of Active
    Per code in D1 gift_codes and gift_redemptions.
    The page lists the newest 100 only, so an older
    code cannot be found or revoked there.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Active,UsedUp,Revoked,Expired stored
```

**Invariants.**
- `redeemed_count` never exceeds `max_redemptions`, and one account redeems a code once. Holds: both are checked in
  the redemption batch (`workers/entitlements/src/grants.js:713-757`).
- Every code the owner made can be revoked from the page. Broken past the newest 100
  (`workers/entitlements/src/api.js:1031-1034`). See SM-ADM-08.

**Talks to, and the copy it can disagree with.** `POST` and `GET /v1/admin/gift-codes`,
`POST /v1/admin/gift-codes/revoke` and `POST /v1/me/redeem`. Two tabs making codes race only on the redraw
(`reloadCodes` has no sequence number, `js/admin.js:1405-1415`); the store stays consistent.

### AD5. Holders and reports lists

**What it is for.** "Quién tiene Pro" and "Lo que nos cuenta la gente" are paged lists with filter chips. Each load
takes a sequence number so a slow answer never paints over a newer filter (`js/admin.js:1910-1935`,
`:2197-2219`), and "Ver más antiguos" appends the next page with a keyset cursor taken from the last row held
(`js/admin.js:1916-1920`, `:2203-2207`).

```mermaid
stateDiagram-v2
  direction LR
  state "Unloaded" as Unloaded
  state "Loading, replace page 1" as Replace
  state "Loading, append older page" as Append
  state "Shown, filter and pages" as Shown
  state "Stale, error line, old rows kept" as Stale
  state "Old worker, 405" as OldWorker
  [*] --> Unloaded
  Unloaded --> Replace : tools shown
  Shown --> Replace : chip, Actualizar, give or revoke
  Shown --> Append : Ver más antiguos
  Replace --> Append : Ver más antiguos, replace dropped
  Replace --> Shown : answer, seq current
  Append --> Shown : answer, rows appended
  Replace --> Stale : failure
  Append --> Stale : failure
  Replace --> OldWorker : 405, holders only
  Shown --> Unloaded : tools hidden, clearWork
  note right of Append
    Page memory, per tab. The append takes its cursor
    and kept rows from whatever page is held, even
    one drawn for the filter before.
  end note
```

**Invariants.**
- Every row shown matches the pressed chips. Broken by the append race: the "more" button stays visible and enabled
  while a replace loads (`js/admin.js:1873`, `:2158-2161`), and the append drops the replace and borrows the old
  filter's rows and cursor. See SM-ADM-09.
- There is no chip for `scheduled`, which no writer can make anyway (AD3).
- The counts line is recomputed on every page read, so after a few minutes it is fresher than the rows above it.

**Talks to, and the copy it can disagree with.** `GET /v1/admin/grants`, `GET /v1/admin/reports` and the lookup. The
rows held disagree with D1 after another tab's save, because nothing refreshes the list (WA8).

### AD6. Statistics, designs and glance

**What it is for.** Read-only panels: the funnel, experiments and ingest counters on demand
(`js/admin.js:1570-1606`), the designs card on demand (`js/admin-layouts.js:244-269`), and a glance strip that reads
the health and a designs probe whenever the tools appear (`js/admin-layouts.js:555-564`, `:642-649`).

```mermaid
stateDiagram-v2
  direction LR
  state "Never asked, or cleared" as Never
  state "Loading" as Loading
  state "Shown" as Shown
  state "Shown, switched-off banner" as Off
  state "Error, 404 means redeploy" as Error
  [*] --> Never
  Never --> Loading : Leer estadísticas or Leer diseños
  Shown --> Loading : window chip
  Off --> Loading : window chip
  Loading --> Shown : answers, seq current
  Loading --> Off : health says eventsEnabled false
  Loading --> Error : 404 or failure
  Shown --> Never : tools hidden
  Off --> Never : tools hidden
  Error --> Never : tools hidden
  note right of Loading
    Page memory, per tab, in admin.js statsSeq and
    admin-layouts.js state.seq. The glance strip loads
    on every show of the tools with no sequence guard.
  end note
```

**Invariants.**
- The admin page sends no events, so reading the statistics does not change them (holds: `admin.html:314-317` loads
  neither `analytics.js` nor `region-gate.js`, `js/admin.js:1565-1569`).
- A 404 means an older worker, not "no data" (holds: `js/admin.js:1591-1595`).
- The glance strip says whether the server is up. It reads `/v1/health` without the probe
  (`js/admin-layouts.js:558`), so it says "activo" while writes fail (SM-ADM-02).

**Talks to, and the copy it can disagree with.** `/v1/admin/funnel`, `/v1/admin/experiments`, `/v1/admin/layouts`
and `/v1/health`. The cost of the reads is recorded in VG-60 and VG-89 (Open). The readout drawn here can disagree
with itself from one day to the next once the sweep reaches a cohort (SM-WKA-02).

### AD7. Admin page language

**What it is for.** One toggle switches the admin page between Spanish and English (`js/admin.js:2267-2290`).

```mermaid
stateDiagram-v2
  direction LR
  state "Spanish" as Es
  state "English" as En
  state "Split, admin.js and designs card differ" as Split
  [*] --> Es : vt_lang absent or es
  [*] --> En : vt_lang en
  Es --> En : English toggle
  En --> Es : Spanish toggle
  Es --> Split : another tab writes vt_lang en, designs redraw
  En --> Split : another tab writes vt_lang es, designs redraw
  Es --> Split : toggle while storage throws
  Split --> Es : reload with readable storage
  note right of Split
    admin.js keeps the language in page memory, read once.
    admin-layouts.js reads vt_lang, per browser, on every call.
  end note
```

**Invariants.**
- One language on the page. Broken: one setting has two owners, a memory copy in `admin.js` (`js/admin.js:666-672`)
  and the storage key read on every call in `admin-layouts.js` (`js/admin-layouts.js:163-169`). See SM-ADM-13.

**Talks to, and the copy it can disagree with.** `vt_lang` is shared with the studio and the guide, so the admin
toggle changes the studio's language in every tab, and another tab's toggle reaches only the designs card here.

### AD8. Operations

**What it is for.** How the owner learns whether the worker is healthy and how changes reach it: the health answer
(`workers/entitlements/src/index.js:619-702`), the GitHub pinger that opens an issue on failure
(`.github/workflows/health-ping.yml:29-179`), the two-stage redeploy script
(`workers/entitlements/scripts/redeploy.sh:216-365`) and the CI workflow (`.github/workflows/quality.yml:9-28`). The
worker never deploys from CI; GitHub Pages deploys the site from main on every push.

```mermaid
stateDiagram-v2
  direction TB
  state "Health answer, per request" as Health {
    state "Configuration only, no probe" as ConfigOnly
    state "Probe ok" as ProbeOk
    state "Probe 503" as Probe503
    [*] --> ConfigOnly : GET /v1/health
    [*] --> ProbeOk : GET with the probe
    ProbeOk --> Probe503 : db or kv error, or flag under an hour
    Probe503 --> ProbeOk : flag an hour old
  }
  state "Alarm, per repository on GitHub" as Alarm {
    state "Disarmed, HEALTH_PING unset" as Disarmed
    state "Armed, no ENTITLEMENTS_BASE" as NoBase
    state "Healthy, no issue" as Healthy
    state "Failing, issue open" as Failing
    state "Recovered, issue closed" as Recovered
    [*] --> Disarmed
    Disarmed --> NoBase : HEALTH_PING on
    NoBase --> Healthy : base set
    Healthy --> Failing : a ping sees a failure
    Failing --> Recovered : a ping sees ok
    Recovered --> Failing : a ping sees a failure
  }
  state "redeploy.sh, per run" as Redeploy {
    state "Preflight" as Preflight
    state "Stage 1, statistics off" as Stage1
    state "Stage 1 verified" as Stage1Ok
    state "Operator checked the admin page" as Checked
    state "Stage 2 deployed" as Stage2
    state "Done" as Done
    state "Died, rollback hint" as Died
    [*] --> Preflight
    Preflight --> Stage1 : wrangler deploy, EVENTS_ENABLED false
    Stage1 --> Stage1Ok : health checks, no probe
    Stage1Ok --> Checked : operator says yes
    Checked --> Stage2 : wrangler deploy
    Stage2 --> Done : events true
    Preflight --> Died : placeholder ids or wrong branch
    Stage1 --> Died : a check fails
    Stage1Ok --> Died : operator says no
    Stage2 --> Died : events never true
  }
  state "CI run on main" as CI {
    state "Queued" as Queued
    state "In progress" as Running
    state "Cancelled" as Cancelled
    state "Success" as Success
    state "Failure" as Failure
    [*] --> Queued
    Queued --> Running
    Running --> Success
    Running --> Failure
    Running --> Cancelled : another main run in the group
  }
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Disarmed,NoBase,Healthy,Failing,Recovered stored
```

**Invariants.**
- Deploying never touches secrets, D1 or KV (holds: `workers/entitlements/scripts/redeploy.sh:21-25`).
- Every admin route re-checks `ADMIN_EMAILS` per request (holds: `workers/entitlements/src/api.js:944-953`).
- "Configured" and "working" are different questions (`workers/entitlements/src/index.js:650-655`). Only the probe asks
  the second, and none of the human readouts calls it (SM-ADM-02).
- A failure is visible to the pinger for an hour (`workers/entitlements/src/db.js:675-685`). The pinger does not run
  that often in practice (SM-ADM-03), and every run so far was skipped because `HEALTH_PING` is unset
  (`.github/workflows/health-ping.yml:42`).
- A run on main finishes. Broken: one concurrency group for every event on main, with cancel-in-progress
  (`.github/workflows/quality.yml:26-28`). See SM-ADM-06.

**Talks to, and the copy it can disagree with.** Cloudflare through wrangler, GitHub Actions and Issues,
`/v1/health`, and the admin page's Mantenimiento section. Three readouts of one health answer can disagree with the
worker and with each other: the admin page and `redeploy.sh` both read configuration only, and neither shows the
Creem rail (SM-ADM-05). The site and the worker can also be at different builds: the live worker is a pre-September
build (VG-97, Open, `docs/VALUE-GAP-REGISTRY.md:104`).

## Issues found

Statuses are read on branch `claude/project-thread-0x2uc3` (main plus the open PR #59). None of the issues below is
touched by PR #59 (QA-75 to QA-80, `docs/41-FORENSIC-AUDIT-2026-11-02.md:327-332`), by PR #56 (VG-100 to VG-103,
`docs/VALUE-GAP-REGISTRY.md:107-110`) or by the payment findings F1 to F17 of PR #54, except where the Status column
says so. "Verified" comes from the independent verifier's verdicts. None of them was filed under worker accounts or
the admin page yet; where a verdict filed under another subsystem covers the same defect, it is named, and its
corrected severity is used. "Not yet verified" means no independent verdict exists yet; the inventory's own evidence
(a reproduction against the real router, a measurement or a reading) is named in each paragraph.
The report-triage lost update was found by both inventories and is listed once, as SM-ADM-01.

| ID | Severity | What goes wrong | Root cause (file:line) | Status | Verified |
| --- | --- | --- | --- | --- | --- |
| SM-WKA-01 | medium (high in the inventory) | A Pro learner who makes profiles on two devices, or recreates one after site data was cleared, is told "tu cuenta ya tiene sus 3 perfiles" while seeing fewer, and never sees the other device's profiles. | `workers/entitlements/src/progress.js:30-31`, `:241`, `js/storage.js:327-332` | Open (same defect as SM-SYN-07) | Verified (reproduced), in the verdict filed under sync for SM-SYN-07 |
| SM-WKA-02 | medium | A slow experiment never reaches its result, and a reached one is recomputed on a different sample every day after day 180, while the admin readout presents it as fixed. | `workers/entitlements/src/events.js:1479-1492`, `:1459-1463`, `workers/entitlements/src/db.js:596` | Open | Not yet verified |
| SM-WKA-03 | medium | With email sign-in on, a failed send makes the code already in the inbox answer "Código incorrecto o vencido"; failed sends also spend the hourly allowance, so a later request says "sent" and sends nothing. | `workers/entitlements/src/api.js:354`, `:361-367`, `workers/entitlements/src/accounts.js:399-409`, `:460-467` | Open (latent: email sign-in is off, `workers/entitlements/wrangler.toml:91`) | Not yet verified (the silent sixth request is confirmed in the verdict for SM-ACC-12) |
| SM-WKA-04 | medium | With email sign-in on, five requests an hour from strangers lock one address out of email sign-in, and its owner is told a code was sent. | `workers/entitlements/src/api.js:354-359` | Open (latent) | Not yet verified (the silent answer is confirmed in the verdict for SM-ACC-12) |
| SM-WKA-05 | medium | With email sign-in on, a burst from one IPv6 /64 or ten IPv4 addresses spends the email provider's daily quota, and every real email sign-in then fails for the rest of the day. | `workers/entitlements/src/api.js:71-78`, `:350` | Open (latent) | Not yet verified |
| SM-WKA-06 | low | A beacon on the wire when the learner switches statistics off is stored after "forget" answered, under an id the browser has thrown away, so nobody can delete it for 180 days. | `workers/entitlements/src/events.js:1235-1239`, `js/privacy-switch.js:146-151` | Open | Not yet verified |
| SM-WKA-07 | low (medium in the inventory) | A tab left open across a deploy erases a newer build's new progress section from the account copy on its next sync. | `js/sync.js:1143-1165`, `workers/entitlements/src/progress.js:4-6` | Open (same defect as SM-SYN-14) | Verified (reproduced), in the verdict filed under sync for SM-SYN-14 |
| SM-WKA-08 | low | A retention sweep that fails every night, or cannot keep up, raises a flag nothing reads, so the probe stays green while events pass the promised 180 days. | `workers/entitlements/src/db.js:670-672`, `workers/entitlements/src/index.js:578`, `:596` | Open | Not yet verified |
| SM-WKA-09 | low | Once D1's daily writes are spent, each signed-in browser's first request each hour answers 500, although it needed only reads. | `workers/entitlements/src/accounts.js:343-345`, `workers/entitlements/src/index.js:891` | Open | Not yet verified |
| SM-WKA-10 | low | With email sign-in on, the eleventh to fifteenth pupil asking for a code on one school Wi-Fi or carrier NAT is told to wait for up to an hour. | `workers/entitlements/src/api.js:72`, `:350` | Open (latent) | Not yet verified |
| SM-WKA-11 | low | Two Google accounts sharing one address that sign in at the same moment both join the same account, which keeps two Google identities for good. | `workers/entitlements/src/api.js:455-463`, `workers/entitlements/src/schema.js:62-70` | Open | Not yet verified |
| SM-WKA-12 | low | The admin's ingest panel counts a new exposure twice when two tabs of one browser send it at once. | `workers/entitlements/src/events.js:937-957`, `:1016` | Open | Not yet verified |
| SM-WKA-13 | low | If a profile row is ever deleted, its revision restarts at 1, and a page that confirmed rev 1 before can overwrite the new copy without seeing it. | `workers/entitlements/src/progress.js:304-310`, `js/sync.js:1580-1583` | Open (latent: no client calls DELETE) | Not yet verified |
| SM-ADM-01 | medium | A second admin tab, saving from a card drawn earlier, erases the first tab's triage note and reopens a fixed report, with no error. | `workers/entitlements/src/reports.js:666-672`, `:679-680`, `js/admin.js:2128-2137`, `:2234-2238` | Open | Not yet verified |
| SM-ADM-02 | medium | During an outage of purchase writes, the admin page, the glance strip, ADMIN-GUIDE 8.1 and `redeploy.sh` all tell the owner the server is fine. | `js/admin.js:1509`, `js/admin-layouts.js:558`, `workers/entitlements/scripts/redeploy.sh:116-120`, `docs/ADMIN-GUIDE.md:607-640` | Open | Not yet verified |
| SM-ADM-03 | medium | Once armed, the health alarm will usually miss a burst of failed purchase writes: the flag stays red for an hour and GitHub runs the ping about every seven hours. | `workers/entitlements/src/db.js:675-685`, `.github/workflows/health-ping.yml:29`, `docs/43-WHEN-IT-BREAKS.md:408` | Open | Not yet verified |
| SM-ADM-04 | medium | A buyer whose payment is pending or suspended looks, on the admin lookup, like someone who never paid, so the owner's natural move (gifting days) hides the payment problem. | `workers/entitlements/src/grants.js:831-842`, `workers/entitlements/src/api.js:1245` | Open | Not yet verified |
| SM-ADM-05 | medium | With only the Creem rail configured, the admin page says payments are off, and `redeploy.sh` never mentions Creem. | `js/admin.js:1521`, `workers/entitlements/scripts/redeploy.sh:140-141` | Open | Not yet verified |
| SM-ADM-06 | medium | A push to main cancels the running nightly (sweeps and the wide mutation run), and a late nightly can cancel the CI of a just-merged commit that Pages has already deployed. | `.github/workflows/quality.yml:26-28` | Open | Not yet verified |
| SM-ADM-07 | low | After a sign-out in another tab, or Back from the studio after Salir there, the admin page keeps the tools and the last lookups and reports on screen until a click fails. If someone else signed in there meanwhile, the clicks go out with their session under the old admin's address. | `js/admin.js:867-896` (no listener), `:893`, `admin.html:315-317` | Fixed in the follow-up to PR #59: the admin page draws its gate again when a session is followed, and a 401 forgets only the session it was sent with (`js/admin.js`) | Verified (tests/admin-follow.spec.js, red on the old code; mutants SY72, SY73, SY84) |
| SM-ADM-08 | low | Gift codes past the newest 100 vanish from the page, so an older leaked code cannot be found or revoked there. | `workers/entitlements/src/api.js:1031-1034` | Open | Not yet verified |
| SM-ADM-09 | low | Pressing "Ver más antiguos" while a filter change is loading shows the old filter's rows, with revoke buttons, under the new chip, and misses some matching rows. | `js/admin.js:1916-1920`, `:2203-2207` | Open | Not yet verified |
| SM-ADM-10 | low | Revoking a grant another tab already revoked says "Listo: se quitó el acceso". | `workers/entitlements/src/api.js:1172`, `js/admin.js:1952-1961` | Open | Not yet verified |
| SM-ADM-11 | low | A gift whose answer is lost after 8 s can be given twice, because the lookup that follows can run before the write commits. | `js/admin.js:1324-1332`, `workers/entitlements/src/grants.js:317-321` | Open | Not yet verified |
| SM-ADM-12 | low | "Reintentar" pressed while the first `/v1/me` is still out waits on that request instead of asking again, so a retry within 15 s of a stall fails although the server is back. | `js/admin.js:2301-2309`, `:982-985`, `js/account.js:41`, `:641` | Open (same root cause as SM-ACC-10) | Verified (read), in the verdict filed under account for SM-ACC-10 |
| SM-ADM-13 | low | The designs card and the rest of the admin page can be in different languages, and the admin's toggle changes the studio's language in every tab. | `js/admin.js:666-672`, `js/admin-layouts.js:163-169` | Open | Not yet verified |
| SM-ADM-14 | low | The registry still lists the admin reply-link fault as open although the code fixed it, and `isAdmin`'s comment describes a role check the code does not make. | `docs/VALUE-GAP-REGISTRY.md:97`, `workers/entitlements/src/accounts.js:546-549` | Open (the reply-link fault itself was fixed earlier, `js/admin.js:2067-2074`) | Not yet verified |

**SM-WKA-01. The account's profile cap counts profiles no browser can see.** (1) A Pro learner creates Luis and
Marta on the laptop and syncs; the account now holds `default` and two profile rows, which is the cap
(`workers/entitlements/src/progress.js:31`, `:241`). (2) She signs in on the phone. Only the main profile appears,
because `vt_profiles_v1` is never synced and profile ids are minted in each browser (`js/storage.js:327-332`). (3) She
creates Sofía there and practises. The PUT answers 400 `profile_limit`, the panel says "No se guardó: tu cuenta ya
tiene sus 3 perfiles." (`js/app.js:10499`) while the phone shows two, and every later take there is refused. (4) If
the laptop's site data is cleared, a recreated Luis gets a new id and is refused for good, while the old Luis and
Marta copies stay on the account, unreadable and holding the slots. No client lists the account's profiles
(`workers/entitlements/src/progress.js:72`) or deletes one (`:304-310`). The verifier corrected the inventory's
"never": a new profile is refused once the account holds three rows from any browser, and lowered the severity to
medium. Suggested fix (verifier): a nullable `name` column on `progress`, filled with `COALESCE` so an older client
cannot erase it; after the first pull that follows a sign-in, take up the account's profiles missing here under their
own ids; and on `profile_limit`, list the account's profiles by name with "Traer aquí" and "Borrar de la cuenta".
Trade-off: a D1 migration and a new path in `js/storage.js`, and "Borrar de la cuenta" deletes practice for good, so
it needs a confirmation that names the profile and its last practice date.

**SM-WKA-02. The 180-day sweep moves a cohort the readout calls fixed.** Take `path_2026_12`, planned at 566 per arm
with a longest metric window of 84 days (`workers/entitlements/src/events.js:327-339`). (1) At 5 exposures per arm a day, the cohort fills on day 113 and the result
would open on day 197. (2) From day 180 the daily sweep deletes the earliest exposures (`first_at` older than 180
days, `workers/entitlements/src/db.js:596`). (3) `computeHorizon` takes the 566th earliest exposure of the rows still
stored (`workers/entitlements/src/events.js:1483-1490`), so `cohortEnd` moves later every day, `readyAt` recedes a
day a day, and the result is never reached (the inventory's run: day 329, `cohortEnd` day 263, `readyAt` day 347).
(4) At 7 per arm a day the result is reached on day 164; from day 180 `cohortEnd` slides daily, so the "fixed" result
is recomputed on a different sample each day, which is the repeated peeking the plan exists to prevent and which
the docstring says cannot happen (`workers/entitlements/src/events.js:1459-1463`). (5) A browser whose exposure was
swept comes back as a fresh exposure, dated now, through its `app_open` re-assertion
(`workers/entitlements/src/events.js:675-686`). Suggested fix: freeze the readout when it is first reached (store the
verdict, `cohortEnd` and the per-arm counts, aggregates only), stop a re-assertion from adding an exposure to an
experiment whose readout is frozen, and refuse to plan, or warn in the experiments panel about, an experiment whose
expected fill time plus `maxTo` passes 180 days. An expert statistician would reject reading a fixed-horizon test on
a moving sample; a privacy reviewer would reject keeping the cohort's browser ids past the 180 days the privacy page
promises (`workers/entitlements/src/db.js:17-20`), which is why the frozen copy holds aggregates and not ids.
Trade-off: a frozen result cannot be re-read later with a metric added after the freeze.

**SM-WKA-03. A failed send retires the code the person holds.** (1) Ana asks for a code and receives it. (2) Two
minutes later she presses "Pedir un código nuevo", or asks from a second tab. `issueLoginCode` retires her code and
stores a new one in one batch (`workers/entitlements/src/accounts.js:399-409`), then the provider answers 503 and the
route answers 502 `email_send_failed` (`workers/entitlements/src/api.js:361-367`). (3) She types the code from her
inbox. `checkLoginCode` compares it with the newest live row, the one never delivered
(`workers/entitlements/src/accounts.js:460-467`), takes one of that row's five attempts and answers `bad_code`, shown as
"Código incorrecto o vencido". (4) Separately, Bea's provider is down for a few minutes and she retries five times,
each a 502; each try spent her per-address allowance before the send (`workers/entitlements/src/api.js:354`). When the
provider recovers, her sixth request answers 200 `sent: true` and nothing is sent for the rest of the hour
(`:356-359`). The inventory reproduced both cases against the real router. Suggested fix: retire the older code
only after a successful send. Store the new code as pending, send,
and on a 2xx run the batch that retires the older code and activates the new one; on a definite failure delete the
pending row and give the `login:email` slot back (`releaseRateLimits`, `workers/entitlements/src/db.js:471`). This is
the transactional outbox pattern applied to one row. Trade-off: the provider call can time out after 10 s and still
deliver (`workers/entitlements/src/email.js:190-195`); treating that as a failure would leave a delivered code that
never works, so an unknown outcome should activate the new code without retiring the older one. For up to 15
minutes two codes are then live, and each guess has two chances in a million instead of one.

**SM-WKA-04. Strangers can lock an address out of email sign-in.** (1) In the first seconds of a clock hour someone
sends five `POST /v1/auth/email/start` for Carla's address from five addresses, so `login:ip` does not stop them
(`workers/entitlements/src/api.js:350`). (2) Carla receives five mails; the newest code expires 15 minutes later
(`workers/entitlements/src/accounts.js:24`). (3) From minute 15 to minute 60, every request she makes answers 200
`sent: true` and sends nothing (`workers/entitlements/src/api.js:354-359`), and the code in her inbox answers
`expired`. (4) Repeated hourly, five requests an hour keep her out; Google sign-in still works if her address is a
Google account. The inventory reproduced it against the real router. Suggested fix: when the per-address bucket is full, send the still-live code again instead of nothing
(no new row, so nothing is retired), under a small resend cap of its own and the same 200 body; or add a second,
larger per-address bucket keyed per address block (`addressBlockKey`, `workers/entitlements/src/events.js:863`), so
one block cannot spend the owner's allowance. Trade-off: a resend lets a stranger send Carla more mail, bounded by
the new cap and by the deployment ceiling of SM-WKA-05; keying by block still lets someone with many blocks lock her
out, only at a higher cost.

**SM-WKA-05. Email start has no deployment ceiling.** (1) Resend's free tier sends 100 mails a day
(`docs/34-PERU-OPERATOR-RUNBOOK.md:170`). (2) Someone sends 100 email starts for 100 random addresses, each from a
different address in one IPv6 /64. `login:ip` is keyed on the raw address with 10 an hour each
(`workers/entitlements/src/api.js:72`, `:350`), and each target address is new, so `login:email` never fills. (3) All
100 answer 200 and spend the quota. (4) A real person who asks an hour later gets 502 `email_send_failed`, and so does
everyone until the provider's day resets. Ten IPv4 addresses do the same in an hour, and mail to addresses that
bounce is what gets a sending domain suspended. Reports and Mercado Pago claims already have deployment ceilings
(`workers/entitlements/src/reports.js:815-826`); the one route that spends a third-party quota does not
(`workers/entitlements/src/api.js:71-78`). The inventory reproduced the burst against the real router. Suggested fix:
a `login:all` daily ceiling at or below the provider's quota,
peeked before any write and spent before the send, as `rep:all` does, and `login:ip` keyed on the address block.
Trade-off: once the ceiling is spent, email sign-in is refused for everyone for the rest of the day, now with an
honest "too busy" instead of a 502; the ceiling turns quota exhaustion into a cheaper refusal, not into availability.
What stops the burst itself is a bot challenge before the send (for example Cloudflare Turnstile), at the price of a
third-party script on the sign-in panel and a change to the privacy page.

**SM-ADM-01. Report triage is last writer wins.** (1) The owner has the reports list open in two tabs, both drawn
while report R was `new` with no note. (2) In tab A she sets Arreglado with the note "Fixed in build 20261125a, told
the reporter" and presses Guardar. (3) Ten minutes later, in tab B, she changes R's untouched card to En curso and
presses Guardar. The card sends the status and the note field as drawn, which is empty
(`js/admin.js:2128-2137`, `:2234-2238`). (4) `updateReport` reads the row and writes every triage column back with
`WHERE id = ?1` only (`workers/entitlements/src/reports.js:660-674`), and the empty note clears the stored one
(`:679-680`). R ends `triaged` with no note: A's note is gone without an error, R is back among the open reports, and
the reporter's own list shows it moving back. A stale card can equally close an open report, which the sweep then
deletes 180 days later (`workers/entitlements/src/db.js:601`). Both inventories reproduced it against the real router.
Suggested fix: optimistic locking. Add an integer `revision` to `reports`; the card sends the revision it was drawn
from; the update adds `AND revision = ?7` and sets `revision = revision + 1`; zero changed rows answers 409 with the
current row, and the card redraws with "cambiado en otra pestaña"; and the card sends `note` only when its field was
edited. Trade-off: a schema migration, and the second admin redoes their change after the redraw. Using `updated_at`
instead avoids the migration, but it counts seconds, so two saves within one second would both pass.

**SM-ADM-02. Every human readout asks "configured", not "working".** (1) KV passes its free 1,000 writes for the
day. A webhook throws, `noteHealthFlag` writes the D1 row (`workers/entitlements/src/db.js:706-720`), and
`/v1/health?probe=1` answers 503 with `writes: failing` (`workers/entitlements/src/index.js:689-701`). (2) The owner
opens Mantenimiento. `loadHealth` calls `/v1/health` without the probe (`js/admin.js:1509`), so every row is green;
the glance strip does the same and says "Servidor: activo" (`js/admin-layouts.js:558`). (3) ADMIN-GUIDE 8.1 tells
her that this is what healthy looks like (`docs/ADMIN-GUIDE.md:607-640`), and `redeploy.sh`'s `health()` reads the
same answer (`workers/entitlements/scripts/redeploy.sh:116-120`). Only the GitHub pinger reads the probe, and it is
disarmed. This is a reading of the code, not a reproduction. The worker split the two questions on purpose (`workers/entitlements/src/index.js:650-655`); the readouts
were not moved over. Suggested fix: `loadHealth` and `loadGlance` ask with `?probe=1`, draw `db`, `kv` and `writes`
as rows of their own, and treat a 503 as an answer to draw rather than as "unreachable"; `redeploy.sh` requires
`probe.db` and `probe.kv` to be `ok` after each stage; ADMIN-GUIDE 8.1 says so. Trade-off: two D1 row reads and one
KV read per page open, and an hour of red on the page after a single transient failure, which is the flag's window
(`workers/entitlements/src/db.js:685`).

**SM-ADM-03. The alarm's window is shorter than GitHub's real ping interval.** (1) The pinger is scheduled at
minutes 7, 27 and 47 of every hour (`.github/workflows/health-ping.yml:29`), and the flag stays current for 3,600 s,
chosen so "a pinger on a few-minute schedule sees it" (`workers/entitlements/src/db.js:675-685`). (2) GitHub's own run
list for this workflow from 2026-11-13 to 2026-11-25 shows 42 runs, 3.44 a day, with gaps of 3.5 to 12.1 hours and a
median of 7.3 hours. (3) A burst of failed webhook writes that stops within the hour is seen by a ping with a
probability of about one in seven, and on the Creem rail those sales are lost, not delayed. (4) All 42 runs were
skipped anyway, because `HEALTH_PING` is unset (`.github/workflows/health-ping.yml:42`), while
`docs/43-WHEN-IT-BREAKS.md:408` still says the check runs three times an hour. Suggested fix: keep the failure until
it is acknowledged, or report `last_failed_at` and let the pinger alarm on any failure since its last run; or move
the check into the worker's own cron trigger, which Cloudflare runs on time, and mail the owner through the
configured provider; and correct docs/43 section 4.1 with the measured cadence. Trade-off: a sticky flag needs an
admin control to clear it, and a check inside the worker cannot report a worker that is down, so the external pinger
stays for that case.

**SM-ADM-04. The admin lookup hides the paid records that need support.** (1) A buyer's licence is linked to their
account, and its record is `pending` (payment settling, the VG-83 situation) or `suspended` (Stripe unpaid or paused).
(2) The owner looks the buyer up. `resolveEntitlement` keeps only records for which `isTokenIssuable` is true
(`workers/entitlements/src/grants.js:831-842`), and the lookup returns that filtered list as `paid`
(`workers/entitlements/src/api.js:1245`). (3) The page says "Sin Pro ahora mismo" with no paid block; the page's labels
for `pending` and `paused` can never show (`js/admin.js:795-798`). The inventory reproduced active and past-due records
listed and pending and suspended ones missing. One function answers two questions, "what entitles now", which needs the
filter, and "what does this person hold", which must not have it. Suggested fix: return every linked record in the
lookup as `linked`, with status, paid, payment failed, period end and whether it entitles, drawn as its own block; keep
`paid` for the entitlement; add a `suspended` label and the provider name `creem` (`js/admin.js:795-802`). Trade-off:
none in cost, because the records are already read; the page shows more payment detail, which the owner can already read
through the export in ADMIN-GUIDE 8.14.

**SM-ADM-05. Neither readout shows the Creem rail.** (1) A deployment has `CREEM_WEBHOOK_SECRET` and no Stripe or
Mercado Pago secrets, the configuration the go-live gate aims at for international sales. (2) `/v1/health` answers
`creemConfigured: true` (`workers/entitlements/src/index.js:626`). (3) Mantenimiento draws "Pagos (Mercado Pago o
Stripe): apagado", because it reads only `mercadopagoConfigured` or `stripeConfigured` (`js/admin.js:1521`).
(4) `redeploy.sh` prints Stripe and Mercado Pago lines only (`workers/entitlements/scripts/redeploy.sh:140-141`), and
its "look at the admin page" step asks the operator to compare two readouts that both omit the rail (`:301-307`).
The admin list also has no reports line, though the script prints one (`:143`). The inventory reproduced the
"apagado" row with a Creem-only health body. Suggested fix: one row per rail
(Creem, Mercado Pago, Stripe) and a reports row, each on, off or not reported, in both readouts, with a Creem-only
health body added to `qa/check-redeploy.mjs` and `tests/admin.spec.js`. Trade-off: a longer list on the page.

**SM-ADM-06. One concurrency group cancels runs on main.** (1) `quality.yml` groups runs by workflow and ref with
`cancel-in-progress: true` (`.github/workflows/quality.yml:26-28`). A scheduled run's ref is the default branch, the
same as a push to main. (2) On 2026-11-13 the nightly run 43443833087, with its sweeps and wide mutation run in
progress, was cancelled at 14:50:08Z, 33 seconds after the push run 43446440601 started. (3) GitHub starts this
nightly 7 to 11 hours late (13:00 to 17:42 UTC), inside the owner's working day, so merges keep landing on it. (4) The
reverse also happens: a nightly start cancels the CI of a commit just merged, which GitHub Pages has already deployed,
so a merged commit can go live with no CI verdict. Suggested fix: add `github.event_name` to the group key, and set
`cancel-in-progress` only for pull requests. Trade-off: two runs on main can then run side by side and spend more
Actions minutes, and a push run that a newer push supersedes runs to the end.

## Useless or contradictory states

- **Login code live but never delivered** (WA1 Undelivered). Same columns as a live code, so nothing can tell it from
  one, and it contradicts the inbox. Not harmless: SM-WKA-03, latent while email sign-in is off.
- **A superseded code read as wrong** (WA1 Superseded). `consumed_at` means spent, burned, superseded and expired
  alike, and `checkLoginCode` judges an older code's digits against the newest row
  (`workers/entitlements/src/accounts.js:460-467`). Not harmless: "Código incorrecto" for the code the person was sent.
- **Exhausted, burn pending** (WA1). Exists only between the fifth reserved attempt and its burn, two statements
  apart (`workers/entitlements/src/accounts.js:493-525`), and nothing can act on it in between. Harmless.
- **"Sent" with nothing sent** (WA1 and WA5). The full per-address bucket answers like success on purpose
  (`workers/entitlements/src/api.js:356-359`). Not harmless: SM-WKA-04.
- **`consumeLoginCode`** (WA1). Exported, and no route uses it; the sign-in route spends the code with the session
  instead (`workers/entitlements/src/accounts.js:425-440`). Harmless dead code kept alive by its tests.
- **`accounts.role`** (WA3). Written once at creation (`workers/entitlements/src/accounts.js:179-180`) and never read
  for a decision (`workers/entitlements/src/accounts.js:554-563`, `workers/entitlements/src/api.js:153-155`), while
  `isAdmin`'s comment says it is (`workers/entitlements/src/accounts.js:546-549`). The personal-data export prints it
  (`docs/ADMIN-GUIDE.md:1287`), so an admin added later is exported as `member` and a removed one as `admin`.
  Misleading, low harm (SM-ADM-14).
- **`accounts.locale`** (WA3). Written at creation and never updated (`workers/entitlements/src/accounts.js:194`).
  Harmless.
- **Two Google identities on one account** (WA3 TwoGoogle). Should be impossible, and never leaves once reached.
  Low harm (SM-WKA-11).
- **Server progress row deleted** (WA4 Stored to Absent). The `DELETE` route has no client caller
  (`workers/entitlements/src/progress.js:304-310`), so a row never leaves; that is why the profile cap never frees
  (SM-WKA-01), and the day it gets a caller its revision restarts at 1 (SM-WKA-13).
- **Compare-and-swap with no `meta`** (WA4). Counted as a success (`workers/entitlements/src/progress.js:289`), the
  opposite of `changedRows` (`workers/entitlements/src/db.js:228-231`). Harmless on production D1, which always
  reports changes; the verifier showed it hides a lost write on a test shim (SM-SYN-15).
- **Rows of a forgotten browser id** (WA6 HasRows after forget). Contradicts the privacy switch, and no one can
  delete them, because the browser has a new id. Not harmless: SM-WKA-06.
- **`exposure_new` above the exposures inserted** (WA6 Counted). Contradicts the `exposures` table. Low harm: the arm
  counts read the table (SM-WKA-12).
- **Exposure re-asserted after the sweep** (WA7 Swept to Assigned). An old participant counted as a new exposure
  with a new `first_at`. Not harmless: SM-WKA-02.
- **Reached, then not reached** (WA7). A readout the docstring calls final goes back to waiting when the sweep moves
  `cohortEnd` (`workers/entitlements/src/events.js:1459-1463`). Not harmless: SM-WKA-02.
- **Report `new` with a note** (WA8 Noted). `handled_by` is set and `handled_at` is empty
  (`workers/entitlements/src/reports.js:681-682`), so the row says someone handled it and never left `new`. Harmless
  but misleading in the operator's data; setting `handled_by` only with `handled_at` would remove it.
- **Fingerprint row for a schema whose column was never added** (WA9). Latent; no such edit exists yet.
- **`sweep_failed` flag** (WA10). Written and read nowhere (`workers/entitlements/src/db.js:671`). Not harmless:
  SM-WKA-08.
- **Stale health flag rows** (WA10 Stale). Kept for ever, although the comment says the sweep clears them
  (`workers/entitlements/src/db.js:682-683`, `:588-609`). Harmless: one row per flag name; the comment is wrong.
- **Table unfinished** (WA11). Reported to nobody on either path (`workers/entitlements/src/index.js:877-882`,
  `js/admin.js:1544-1551`). Harmless while a later run finishes it; not harmless if a table stays behind every night.
- **Admin tools after a sign-out elsewhere** (AD1 `admin`). Gone since QA-85: the gate is drawn again when `account.js`
  follows the sign-out, which clears the last lookups (SM-ADM-07), and since QA-95 a boot still waiting when the page
  follows draws nothing over the newer boot's gate (`bootSeq`).
- **Grant `scheduled`** (AD3). Every writer starts a grant now (`workers/entitlements/src/grants.js:331`, `:561-571`,
  `:708-718`), yet a label, a revoke rule, a count bucket and a list filter exist for it
  (`js/admin.js:807`, `:1219`, `workers/entitlements/src/grants.js:456-458`, `:502`). Unreachable; harmless dead code.
- **Gift code `expired`** (AD4). Reachable only by posting `expiresAt` by hand: the page has no field for it
  (`js/admin.js:1448-1472`). Harmless, but an untested path on the page.
- **Paid statuses `pending`, `paused` and `cancelled`** (AD2). Labelled in `paidStatusLabel` (`js/admin.js:795-798`),
  but `pending` is filtered out before the page (SM-ADM-04), and `paused` and `cancelled` are not status ids at all
  (`workers/entitlements/src/license.js:42`), while `suspended`, which is one, has no label. Not harmless together:
  the page cannot show the states support needs.
- **"Ese acceso ya estaba quitado"** (AD2). The page checks for `already_revoked`
  (`js/admin.js:1247`), and the route never sends it (`workers/entitlements/src/api.js:1172`). Unreachable; not
  harmless, because the page says something false instead (SM-ADM-10).
- **Language split** (AD7 Split). Contradicts itself on one page. Cosmetic (SM-ADM-13).
- **Probe ok after a failure an hour ago** (AD8 Probe503 to ProbeOk). The probe forgets a failure that happened, so
  it contradicts the worker's own history. Not harmless: SM-ADM-03.
- **Alarm disarmed** (AD8 Disarmed). On this repository the alarm has never left it: every run from 2026-11-13 to
  2026-11-25 was skipped (`.github/workflows/health-ping.yml:42`), while docs/43 section 4.1 describes it as running
  (`docs/43-WHEN-IT-BREAKS.md:408`). An operator choice, but the documentation says the opposite.
