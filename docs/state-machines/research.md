# Patterns and research behind the state machines

Date: 2026-11-26. Part of [64-STATE-MACHINES-BY-SUBSYSTEM.md](../64-STATE-MACHINES-BY-SUBSYSTEM.md).

This file sets the practices the app's state machines should follow against what the code does today. Each section
names the practice and its primary source, shows what the app does now with file and line, states the gap if there
is one, and says what an expert in that field would recommend, why, and at what cost.

It draws on three research reports written on the same day (one on the entitlements worker, one on client state,
one on what learners say about practice apps) and on a fresh reading of the code they bear on:
`workers/entitlements/src/*.js`, `js/sync.js`, `js/account.js`, `js/storage.js`, `js/practice-days.js` and
`js/app.js`, plus the few modules those call (`js/daily-loop.js`, `js/reminders.js`, `js/value-pulse.js`,
`js/license.js`). Line numbers are those of the tree checked on 2026-11-26 (main plus PR #59). The client report's
line numbers for `js/account.js` and `js/sync.js` predate PR #59, and its first two findings (a tab that missed
another tab's sign-in, and a stale tab's 401 deleting a newer session) are fixed by that PR (QA-76 in
[41-FORENSIC-AUDIT-2026-11-02.md](../41-FORENSIC-AUDIT-2026-11-02.md)).

Every claim carries a label:

- **[code]**: checked by reading the code at the file and line given.
- **[run]**: reproduced by running the repository's own code. The probes ran from the session's scratch folder
  against this tree on 2026-11-26. They are not in the repository, so each such finding still needs a repository
  test, red on today's code, before it counts as guarded.
- **[live]**: seen on the deployed worker.
- **[hypothesis]**: follows from reading the code, but nothing has run it. It is unverified, not passed.

One live fact frames everything below. `GET /v1/health` on the deployed worker, read again at 03:13 UTC on
2026-11-26, has no `creemConfigured` field, reports `trialDays: 30` where `wrangler.toml` says `TRIAL_DAYS = "7"`,
and sends no `x-content-type-options` header, while Google sign-in and accounts are on and Stripe and Mercado Pago
are off **[live]**. The deployed worker is behind the repository, so the D1 ledger and the Creem route analysed here
are not running in production yet. Accounts and Google sign-in are on, so the client sync paths below can already be
in use by signed-in learners.

---

## 1. The outbox pattern

### The practice

The transactional outbox answers "how to atomically update the database and send messages to a message broker": the
message is first stored in the database in the same transaction as the state change, and a separate relay sends it
afterwards. The relay "might publish a message more than once", so "a message consumer must be idempotent"
([microservices.io, Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)). The
consumer side is the idempotent consumer, which records the ids of processed messages in the same transaction as
its effect ([microservices.io, Idempotent consumer](https://microservices.io/patterns/communication-style/idempotent-consumer.html)).
Cloudflare Queues deliver "at least once" and advise a unique id per message used as an idempotency key
([Queues delivery guarantees](https://developers.cloudflare.com/queues/reference/delivery-guarantees/)); after its
retries a message goes to a dead-letter queue, or is "deleted permanently" without one
([Queues dead letter queues](https://developers.cloudflare.com/queues/configuration/dead-letter-queues/)).

### What the app does now

**The progress sync queue is a state-based outbox.** Nothing is queued as an operation. The durable outbox is the
learner's whole record in localStorage, and the consumer is the worker's compare-and-swap on a revision plus a merge
on the client.

- Every synced write bumps an in-memory version and marks the profile changed (`js/sync.js:1925-1931`); the maps
  that say what is unsent live in memory only (`js/sync.js:96-113`) **[code]**.
- A change is sent after an 8 s quiet period (`js/sync.js:44`, `1341-1350`), at once when the page is hidden, and as
  one keepalive PUT when the page closes (`js/sync.js:1563-1617`) **[code]**.
- Delivery is at least once. A cycle reads the account's copy, merges, and writes on the revision it read
  (`js/sync.js:1367-1392`), and a failure is retried on a schedule (`js/sync.js:1470-1479`) **[code]**.
- The consumer is idempotent only as far as the merge is idempotent: takes are unioned by id (`js/sync.js:985-994`),
  achievements are a union of true flags (`js/sync.js:1161`), and the plan keeps whichever copy is further along
  (`js/sync.js:1054-1074`) **[code]**.

**Webhook side effects.** No webhook path causes anything outside the database after it commits. The only foreign
call inside a webhook is a read of the Mercado Pago API (`workers/entitlements/src/index.js:486-509`), which is safe
to repeat. `runLedgerTransaction` says in so many words that its unit of work may run more than once and that
"sending an email would not be" safe there (`workers/entitlements/src/ledger.js:355-361`) **[code]**. The event
marker is written in the same transaction as its effect, which is the idempotent consumer done properly
(`workers/entitlements/src/ledger.js:31-34`; `workers/entitlements/src/index.js:323-327`, `393-397`, `486-490`)
**[code]**.

**Grants** are written by the learner's own requests, not by webhooks, and each is one guarded batch: the trial grant
and the claim on the account's one trial commit together on `trial_used_at IS NULL`
(`workers/entitlements/src/grants.js:544-585`), and linking a licence inserts first and asks afterwards
(`workers/entitlements/src/grants.js:776-800`) **[code]**.

**Email** is sent only for sign-in, synchronously, after the code is stored (`workers/entitlements/src/api.js:360-366`)
**[code]**.

### The gaps

- **The client's merge is not fully idempotent, so at-least-once delivery can change data.**
  - `mergeLog` identified an entry by `JSON.stringify`, so one review in two key orders became two entries **[run]**.
    Fixed by QA-99 (2026-12-07): the key is `canonical(entry)` and entries of one moment sort by that text
    (`js/sync.js:1089-1112`).
  - The day ledger's merge took the rest bank whole from one side: one side started with 1, the other earned 1 and
    spent 1, and the merge gave a bank of 2 where the truth is 1 **[run]**. Fixed by QA-99: the bank is replayed from
    the union of days practised and days spent (`js/practice-days.js:859-875`), and
    `tests/node/sync-join-laws.test.mjs` checks the join laws, no lost take and no minted rest over 10,000 generated
    triples each. Round 2 records the plan on each counted day, so the replay banks a rest day under the cap of the
    plan it was earned on, not of the device merging; charges a spent day only when no copy shows it practised; and
    adds the law the first round lacked: a device's ledger merged with itself or an earlier copy of itself shows
    what the device shows.
  - Same-day rows merge by `max` (`js/practice-days.js:484-485`): 3 takes on a phone and 2 on a laptop merge to 3,
    not 5 **[run]**.
  - `canonical()` already existed (`js/sync.js:211-220`) and was not used for log identity; since QA-99 it is.
- **"Unsent" does not survive a reload.** The dirty maps are memory only (`js/sync.js:96-113`), so after a reload
  `pending` is false (`js/sync.js:1646-1653`) and the panel can say "saved" before the first cycle has run
  **[code]**. Nothing is lost, because the next cycle merges the whole bag; only the status is wrong.
- **Sign-in email.** `issueLoginCode` retires the previous code in the same batch that stores the new one
  (`workers/entitlements/src/accounts.js:396-409`), before the send is known to have worked, so a failed send also
  kills a code that may already be in the inbox **[code]**.
- **No dead letter.** A webhook that fails past the provider's retry window leaves a one-hour health flag
  (`workers/entitlements/src/db.js:685`, `706-765`) and no record of the event **[code]**.

### What an expert would recommend, and why

- **Keep the sync state-based.** For one person's record on a few devices, merging whole documents with laws that
  make order and repetition harmless is the local-first recommendation
  ([Kleppmann et al., Local-first software, Onward! 2019](https://inkandswitch.com/essay/local-first/local-first.pdf)).
  An operation log would add a queue, compaction and replay order for no gain at this size.
- **Make the merge a true join.** A state-based merge must be commutative, associative and idempotent
  ([Shapiro et al., CRDTs, SSS 2011](https://www.cs.tufts.edu/~nr/cs257/archive/marc-shapiro/CRDTs_SSS-2011.pdf)).
  - Use `canonical(entry)` as the log key.
  - Derive the rest bank by replaying the union of practice days and spent days in date order, so it is a function
    of grow-only sets and cannot be minted.
  - Keep per-device counters for `n` and `sec`, merged by `max` per device and summed for display (a G-Counter).
  - Prove these with property tests (fast-check): idempotence, no lost take, no minted rest, same-day sums. QA-99
    wrote them with a small seeded generator of its own (`tests/node/prop-gen.mjs`), not fast-check, to keep the five
    devDependencies; its header states what that gives up. Same-day sums wait on the per-device counters.
- **Persist what was last pushed.** Keep a hash of the last pushed record per profile (`recordOf`,
  `js/sync.js:223`) in localStorage, so "pending" after a reload is the honest comparison of that hash with the bag.
- **Add a real outbox the first time a webhook must cause something outside D1**, such as a receipt or the renewal
  reminder learners ask for (section 8).
  - Write an `outbox:<uuid>` row inside the same `runLedgerTransaction`, so it commits with the state.
  - Relay it after commit with `ctx.waitUntil`, and back that up with a per-minute cron poller. Today `fetch(request,
    env)` does not receive `ctx` (`workers/entitlements/src/index.js:891`), and the only cron is daily
    (`workers/entitlements/wrangler.toml:129`).
  - Send with the provider's idempotency key, using the outbox id. Resend keeps an `Idempotency-Key` for 24 hours
    ([Resend, idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys)).
- **Do not use an outbox for sign-in email.** The learner is waiting and retries by hand. Instead, store the new code,
  send it, and retire older codes only after the send succeeds.
- **Add a dead-letter record** (`webhook_dead_letters` in D1, or a KV key when D1 refuses) with an admin replay that
  goes through the normal handler, which is safe because the inbox makes replays idempotent.

### Trade-offs

- Per-device counters need a stable device id in the bag and change its shape, which older builds then meet as an
  unknown field (the forward-compatibility gap in the client report: `js/sync.js:731-767`, `1017-1039` drop unknown
  top-level sections **[run]**).
- An outbox costs one more key family, relay writes against D1's 100,000 rows a day on the Free plan, and duplicate
  sends that only the provider's idempotency key stops.
- Retiring sign-in codes after the send leaves two codes live for a few seconds; each keeps its own five-guess
  allowance and the per-email rate limit still applies.
- A dead-letter store holds raw payloads with the customer's email, so it needs a short TTL and a line on the privacy
  page.

---

## 2. Optimistic locking and versioned writes

### The practice

Optimistic Offline Lock "prevents conflicts between concurrent business transactions by detecting a conflict and
rolling back the transaction", and the check and the write must be one system transaction
([Fowler, PoEAA](https://martinfowler.com/eaaCatalog/optimisticOfflineLock.html)). In HTTP the same idea is a
validator: `If-Match` on a `PUT` "can be used to prevent the lost update problem", and a mismatch answers
`412 Precondition Failed` ([MDN, If-Match](https://developer.mozilla.org/docs/Web/HTTP/Headers/If-Match), citing
[RFC 9110](https://httpwg.org/specs/rfc9110.html#field.if-match)). On D1 there are no interactive transactions; a
batch is one transaction that rolls back only on an error, so a condition has to live in the SQL and be checked by
row count ([D1 Worker API](https://developers.cloudflare.com/d1/worker-api/d1-database);
[Dudycz, D1 transactions and trade-offs](https://event-driven.io/en/cloudflare_d1_transactions_and_tradeoffs/)).
Retries after a conflict must be bounded and spread with jitter, because "if all the failed calls back off to the
same time, they cause contention or overload again"
([AWS Builders' Library](https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter);
[Brooker, backoff and jitter](https://www.brooker.co.za/blog/2015/03/21/backoff.html)).

### What the app does now

- **The payment ledger is textbook read-set validation.** Reads are kept with their version, writes are buffered,
  and the commit is one batch whose first statement inserts a commit row only if no key read has changed
  (`workers/entitlements/src/ledger.js:284-334`) **[code]**.
  - Versions are random tokens, not counters, so a key deleted and written again cannot pass for the copy that was
    read (`workers/entitlements/src/ledger.js:36-39`, `97-105`).
  - A conflict reruns the unit of work at most 4 times with full jitter between 25 and 400 ms, then throws, so the
    provider retries (`workers/entitlements/src/ledger.js:50-54`, `344-353`, `372-390`).
- **The progress document is a compare-and-swap on a counter.**
  - The client sends `baseRev` in the body (`js/sync.js:1376-1381`).
  - The update is guarded by `rev = ?5` (`workers/entitlements/src/progress.js:263-297`).
  - The first insert carries the profile cap and `ON CONFLICT DO NOTHING` in one statement
    (`workers/entitlements/src/progress.js:203-261`).
  - A mismatch answers 409 with the server's copy (`workers/entitlements/src/api.js:882-884`) **[code]**.
- **The client bounds its retries.**
  - It tries the read-merge-write cycle at most 3 times (`js/sync.js:42`, `1221-1246`), with no wait between tries.
  - Then it reports `conflict`, which is retried after 30 s, 120 s and 600 s (`js/sync.js:50`, `1324-1333`).
  - The worker also limits PUTs to 600 an hour per account (`workers/entitlements/src/api.js:77`, `830-838`)
    **[code]**.
- **A local compare-before-delete** was added by PR #59. A 401 forgets the session only if storage still holds the
  refused token (`js/account.js:649-655`) **[code]**.

### The gaps

- **The progress `rev` repeats after a delete (an ABA problem).** `deleteProgress` removes the row with no revision
  guard (`workers/entitlements/src/progress.js:304-310`, called from `workers/entitlements/src/api.js:908`). A new
  profile then starts again at `rev 1`.
  - Run against the real `progress.js` on the node:sqlite D1 stand-in (`workers/entitlements/test/d1-fake.mjs`), not
    on real D1: device A wrote at rev 1, B deleted and recreated at rev 1, and A's stale PUT on `baseRev 1` was
    **accepted** and replaced B's document **[run]**.
  - No page calls `DELETE /v1/me/progress` today (no caller in `js/`), so this is latent until a "delete this profile
    from my account" control ships **[code]**.
- **A missing row count reads as success.** `workers/entitlements/src/progress.js:289` reads a missing `meta.changes`
  as 1, where `changedRows()` reads it as 0 and fails closed (`workers/entitlements/src/db.js:228-231`). Real D1
  always returns `meta`, so this is a consistency fix, not an active bug **[code]**.
- **The 409 body is thrown away.** `pushFailed` returns null on 409 (`js/sync.js:1288`), and the loop re-reads with a
  GET (`js/sync.js:1370`), so every conflict costs one extra D1 read and round trip **[code]**.
- **The client's retries have no jitter**, neither between the 3 tries nor on the 30/120/600 s schedule, so tabs and
  devices that failed in one outage retry in step (`js/sync.js:50`, `1221-1246`, `1324-1333`) **[code]**.

### What an expert would recommend, and why

- **Never reuse a revision.** Either keep a tombstone row on delete (`doc NULL, rev n+1`) or add a `generation`
  column that the client echoes, and make `DELETE` take a `baseRev` (`DELETE ... WHERE rev = ?`). Fowler's lock
  assumes versions never repeat for one identity, and the ledger already follows that rule.
- **Use `changedRows()` at `progress.js:289`**, so every guarded write in the worker fails the same way.
- **Keep `baseRev` in the body rather than moving to `ETag` and `If-Match`.** The semantics are the same, and the
  existing contract also covers the keepalive closing write. A switch would change client and worker together and
  need `Access-Control-Expose-Headers: ETag`, for no behaviour the app lacks. What `If-Match` would add is
  interoperability with generic HTTP tooling, which this private API does not need.
- **Merge from the 409 body directly.** It carries the server copy read in the same request, so a retry can merge and
  PUT without the GET. The body must go through `normalizeBag` as the GET's does.
- **Add jitter to both client retry layers.** Wait a random 0 to 250·2ⁿ ms between conflict tries, and draw each
  scheduled retry from 0.5 to 1.5 times its nominal delay. Keep the bound of 3 tries: with union merges, a conflict
  that repeats three times means writers that keep running, which waiting does not cure. Same-browser tabs are the
  likely source, and section 5 covers them.

### Trade-offs

- A tombstone is a row the sweep must remove later, and a generation column is a schema and API change.
- Merging from the 409 body trusts a copy that could be older than a GET a moment later. That is safe, because the
  next PUT is still guarded by `rev`.
- Jitter delays convergence by up to a few hundred milliseconds on a conflict and spreads a retry by up to half its
  delay.

---

## 3. Connection pooling, and why it does not apply to D1

### The practice

Connection pooling exists because opening a TCP and TLS connection to a regional database is expensive. Cloudflare's
own answer for that case is Hyperdrive, and it says "Hyperdrive does not support D1 because D1 provides fast
connectivity from Workers by design"; Hyperdrive is "designed to speed up connectivity to traditional, regional SQL
databases such as PostgreSQL" ([Hyperdrive FAQ](https://developers.cloudflare.com/hyperdrive/reference/faq);
[Hyperdrive](https://developers.cloudflare.com/hyperdrive/)). What does apply to D1 is in its limits:

- each database is "inherently single-threaded, and processes queries one at a time";
- a `db.batch()` "counts as a single query" against the per-invocation limit of 50 (Free) or 1,000 (Paid);
- a statement takes at most 100 bound parameters
  ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)).

Since 2026-09-01, D1 queries on the Free plan fail until 00:00 UTC once a daily limit is exceeded
([changelog](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)).

### What the app does now

- There is no pool and none is needed. The worker uses the `env.DB` binding directly, and every query is a prepared
  statement with `bind`; `exec()` is not used on D1 anywhere in `workers/entitlements/src/` **[code]**.
- Multi-statement work is batched:
  - the ledger commit (`workers/entitlements/src/ledger.js:331`);
  - the trial grant (`workers/entitlements/src/grants.js:572-580`);
  - the sign-in pairs (`workers/entitlements/src/accounts.js:290-305`, `399-409`) **[code]**.
- The ledger validates 40 keys per statement to stay under 100 bound parameters
  (`workers/entitlements/src/ledger.js:56-61`) **[code]**.
- Sweeps are chunked per table so one table cannot roll back the others (`workers/entitlements/src/db.js:588-674`)
  **[code]**.
- In the browser, `fetch` pools HTTP connections itself. IndexedDB is the one place a connection is opened by the
  app: `openDb()` opens a new connection on every call and never closes it, with no `onversionchange` or `onblocked`
  handler (`js/storage.js:634-648`) **[code]**.

### The gaps

- **Round trips, not connections, cost time.** One webhook does about five sequential reads before its one commit
  batch: the event marker, then the `sub:`, `claim:` and `pay:` indexes one after another
  (`workers/entitlements/src/store.js:188-198`, `611-615`), then the licence family **[code]**.
- **N+1 loops on admin routes and one housekeeping helper.**
  - The per-arm and per-event report queries loop (`workers/entitlements/src/events.js:1482-1491`, `1432-1450`).
  - `releaseRateLimits` sends one `UPDATE` at a time (`workers/entitlements/src/db.js:471-478`) **[code]**.
- **IndexedDB connections pile up.** The Page Lifecycle guidance says to "close all open IndexedDB connections" on
  freeze ([Chrome, Page Lifecycle API](https://developer.chrome.com/docs/web-platform/page-lifecycle-api)), and an
  open IndexedDB connection is among the reasons some browsers keep a page out of the back-forward cache
  ([web.dev, bfcache](https://web.dev/articles/bfcache)). A future `DB_VERSION` bump (`js/storage.js:32`) would be
  blocked by any older tab still open **[code]**.

### What an expert would recommend, and why

- **Do not add a pool, a connection cache or Hyperdrive for D1.** There is no connection to pool, and Cloudflare says
  so. Hyperdrive becomes relevant only if an external Postgres or MySQL database is ever added.
- **Cut round trips instead.**
  - A `tx.prefetch(keys)` that loads the marker and the three index keys in one `IN (...)` query.
  - One `db.batch()` for each admin loop, which also counts as a single query against the 50-query limit.
  - A batch in `releaseRateLimits`.
- **Pool the one connection the app does open.** Keep a single cached IndexedDB connection, close it in
  `onversionchange` and on `pagehide`, reopen it lazily, and tell the learner to close other tabs from `onblocked`.

### Trade-offs

- A prefetch reads keys a request may not need, a few extra rows read against a budget of 5 million a day.
- Closing IndexedDB on `pagehide` costs one reopen after a back-forward cache restore.

---

## 4. Idempotent webhooks and event ordering, per rail

### The practice

- **Stripe** says to log processed event ids, and warns: "Don't use `created` to determine event order"; snapshot
  events record seconds, so distinct events share a timestamp, and the API can be used "to retrieve any missing
  objects". It retries automatically for up to three days ([Stripe webhooks](https://docs.stripe.com/webhooks)).
- **Creem** says the same event can arrive more than once. Automatic retries keep the event `id`, but "a manual
  resend is sent with a new `id` and `created_at`". Its signature is an HMAC over the payload with no timestamp, and
  it makes five attempts within 24 hours ([Creem webhooks](https://docs.creem.io/code/webhooks)).
- **Mercado Pago** sends a pointer, and the full resource is read from its API. It waits 22 s for a reply, then
  retries ([Mercado Pago webhooks](https://www.mercadopago.com.ar/developers/en/docs/checkout-pro-orders/resources/notifications/webhooks)).

The shared rule: the dedupe window must be longer than every retry and replay window, and ordering must come from
the object's own clock or a fresh read, never from delivery order.

### What the app does now, and the gaps

All three rails dedupe inside the ledger transaction (`workers/entitlements/src/store.js:188-198`) with a 30-day
marker (`workers/entitlements/src/store.js:71`). Stale updates are refused by `isStaleUpdate`
(`workers/entitlements/src/store.js:1357-1444`) inside a monotone merge: paid stays paid, a reversal sticks, and a
terminal end wins (`workers/entitlements/src/store.js:1578-1644`) **[code]**.

| Rail | Event id and dedupe | Ordering | Replay window | Gap |
| --- | --- | --- | --- | --- |
| Stripe | `event.id` (`index.js:323-327`) | `event.created` (`stripe.js:1038`) | signature tolerance 300 s (`stripe.js:17`, `139`) | Orders by the field Stripe says not to use. The same-second tie rules (`store.js:1005-1031`) cover two known pairs only. Off in production **[live]**. |
| Creem | `event.id` (`index.js:393-397`) | `event.created_at` (`creem.js:688`) | none: no timestamp in the signature, so the 30-day marker is the whole defence | A manual resend gets a new id and a new `created_at`, and cancellation is not terminal (`creem.js:471-473`). So an old `subscription.active` resent after `subscription.canceled` would be applied as the newest state **[code]**, **[hypothesis]** until a test proves it. After 30 days a captured body verifies again. Not deployed **[live]**. |
| Mercado Pago | notification id, falling back to the resource id (`mercadopago.js:200-210`) | the resource's own `date_last_updated`, after a fresh API read (`mercadopago.js:473-481`, `749-756`) | signature tolerance 300 s (`mercadopago.js:21`) | The right model. Two gaps: the fallback key `action:<resourceId>` can drop a second notification about one payment (such as its refund) as a duplicate for 30 days **[hypothesis]**; and the 8 s API read (`mercadopago.js:27`) sits inside a unit of work that may run 4 times, more than the 22 s Mercado Pago waits **[code]**. Off in production **[live]**. |

### What an expert would recommend, and why

- **Creem: order by the object's clock and close the replay window.**
  - Order by the subscription's own `updated_at`, falling back to `event.created_at`, after checking one real payload
    carries it.
  - Refuse an event whose `created_at` is older than 7 days. Automatic retries end at 24 hours and a manual resend
    carries a fresh `created_at`, so nothing legitimate is refused, and the acceptance window becomes shorter than
    the dedupe window.
  - Test: apply `subscription.canceled` at T, then a resent `subscription.active` with event time T+3600 and object
    time T-60, and expect `canceled`.
- **Stripe, before it is switched on:** on `customer.subscription.*` and `invoice.*`, fetch the subscription with a
  restricted read-only key and apply its current state, as the Mercado Pago rail does.
- **Mercado Pago:**
  - Read the resource once, before `runLedgerTransaction`, and pass it in, so a retried transaction never repeats the
    8 s read (Brandur's rule that foreign reads go outside the atomic phase:
    [brandur.org, idempotency keys](https://brandur.org/idempotency-keys)).
  - Dedupe on the notification id plus the resource's `date_last_updated` when there is no notification id, or skip
    dedupe there: on a fetch-latest rail, applying the current resource twice is already harmless.
- **All rails:** add the dead-letter record and admin replay from section 1, because an outage of D1's daily budget
  can outlast Creem's whole 24-hour retry schedule.

### Trade-offs

- Fetching the latest object costs one API call and one more secret per rail, plus a dependency on the provider's
  API being up, which then needs the retry rules the Mercado Pago rail already has
  (`workers/entitlements/src/index.js:416-442`).
- A freshness window refuses a correctly signed event an operator resends by hand after a week. That is the point,
  and the admin replay is the way round it.

---

## 5. State shared by several tabs of one browser

### The practice

- localStorage is shared, and authors "are encouraged to assume that there is no locking mechanism"
  ([HTML Standard, Web storage](https://html.spec.whatwg.org/webstorage.html)).
- The `storage` event "is *not* fired on the window that made the change"
  ([MDN, storage event](https://developer.mozilla.org/en-US/docs/Web/Events/storage)).
- BroadcastChannel carries messages between same-origin tabs; one listed use is to know when a user logs in in
  another tab ([MDN](https://developer.mozilla.org/docs/Web/API/Broadcast_Channel_API);
  [Chrome blog](https://developer.chrome.com/blog/broadcastchannel)).
- Web Locks give mutual exclusion across the origin ("while held, no other script executing in the same origin can
  acquire the same lock"), and leader election falls out of them: a "primary tab" holds a lock and another tab
  takes over if it closes ([MDN, Web Locks](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API);
  [W3C Web Locks explainer](https://raw.githubusercontent.com/w3c/web-locks/main/EXPLAINER.md)).
- The Page Lifecycle says to treat `hidden` as "the last reliable time to save", because on mobile `pagehide` may
  never fire ([Chrome, Page Lifecycle API](https://developer.chrome.com/docs/web-platform/page-lifecycle-api)).
- web.dev says to "always update the page after a `pageshow` event if `event.persisted` is `true`", and to close
  connections on `pagehide` or `freeze`; it lists IndexedDB and Web Locks among the same-origin APIs that can keep a
  page out of the back-forward cache ([web.dev, bfcache](https://web.dev/articles/bfcache)).

### What each mechanism fixes, and where the app stands

| Mechanism | What it fixes | What it does not fix | In the app now |
| --- | --- | --- | --- |
| `storage` event | Tells every other tab that a stored value changed, so it can re-read it | The writing tab itself; a tab frozen or in the back-forward cache; two tabs writing the same key at once | Session: `followStoredSession` (`js/account.js:837-870`). Owner and handover: `js/sync.js:1962-1964`. Redraw of the record: `js/app.js:9704-9710` **[code]** |
| `pageshow` with `persisted` | A page restored from the back-forward cache, which heard no events while away | Anything while the page is live | Session re-read (`js/account.js:867-869`) **[code]** |
| BroadcastChannel | Messages that are not state: "sync finished", "purchase completed, ask /v1/me" | Mutual exclusion; durable state | Not used **[code]** |
| Web Locks | Only one tab at a time runs a step, such as a sync cycle or a read-modify-write | Which account a tab believes is signed in | Not used **[code]** |
| Leader election (a lock held for the tab's life) | One tab syncs for all, so N tabs make one cycle, not N | Same as Web Locks, plus a hand-over delay when the leader closes | Not used **[code]** |
| `visibilitychange` to hidden | The last reliable moment to save on mobile | A page killed while frozen | Records the take and starts a full sync cycle (`js/app.js:8524-8532`; `js/sync.js:1566-1574`) **[code]** |
| `pagehide` | A tab that closes | Mobile kills, where it may never fire | Records the take, then one keepalive PUT on the last confirmed revision, sent only when the practice is the signed-in account's (`js/app.js:8520-8523`; `js/sync.js:1575-1617`) **[code]** |

**PR #59 chose storage and pageshow listeners and rejected a Web Lock for now.** Its ledger row (QA-76 in
[41-FORENSIC-AUDIT-2026-11-02.md](../41-FORENSIC-AUDIT-2026-11-02.md)) records why: a per-origin lock or a leader tab
"serialises syncs but leaves a tab writing under the wrong name". The defect was identity, not concurrency: tab B
went on as Ana after tab A signed Bruno in, and wrote Ana's practice into the record the browser now kept for Bruno.
A lock would have made those writes one at a time and just as wrong. `tests/node/sync-cross-tab.test.mjs` holds the
fix (9 tests, 8 red on the old code) **[code]**.

### The gaps that remain

- **Several tabs still sync independently.** Each has its own single-flight guard (`js/sync.js:1418-1462`) and its
  own catch-up when shown (`js/app.js:9713-9729`), so N tabs make N read-merge-write cycles and can exhaust the 3
  tries against each other (`js/sync.js:42`) **[code]**.
- **Cross-tab read-modify-writes have no lock.** `saveExerciseResult`, `writeRev`, `addAside` and `ensureProfiles`
  read and write whole JSON values in one task each. The window is small, and a lost update in multiprocess browsers
  is **[hypothesis]**, not reproduced.
- **The active profile is shared by every tab.** `writeSynced` reads `activeId` at write time (`js/storage.js:153-155`),
  so a profile switched in tab A retargets a take still running in tab B **[code]**, **[hypothesis]** for the
  mis-save itself.
- **The licence does not cross tabs.** `vt_license_v1` is not in the redraw pattern (`js/app.js:9698`), so a purchase
  in one tab is not seen in another until it reloads ([64-STATE-MACHINES-BY-SUBSYSTEM.md](../64-STATE-MACHINES-BY-SUBSYSTEM.md), decisions)
  **[code]**.
- **The hidden-state save is a full cycle, not a keepalive.** A frozen or killed mobile page can cut the GET+PUT, so
  the account lags until the next visit. Nothing is lost locally **[code]**, **[hypothesis]** for the cut.
- **IndexedDB connections are never closed** (section 3) **[code]**.

### What an expert would recommend, and why

- **Keep PR #59's design.** State that already lives in localStorage needs only the `storage` event as its
  notification channel, plus `pageshow` for the back-forward cache. That is what Firebase Auth's local persistence
  does ([Firebase, auth state persistence](https://firebase.google.com/docs/auth/web/auth-state-persistence)).
- **Add `vt_license_v1` and the plan key to what the account module follows**, so a purchase reaches every tab
  without a reload. Use BroadcastChannel only for messages that are not stored state.
- **On `hidden`, send the same keepalive compare-and-swap PUT the close path sends** when a confirmed base exists,
  gated on `unpushed(profileId)`. Run the full cycle otherwise.
- **Pin the profile when an exercise starts** and pass it to the save, so a switch in another tab cannot retarget a
  take in progress.

**When a Web Lock becomes worth it.** Add `navigator.locks.request("vt-sync:" + profileId, ...)` around the cycle,
with `ifAvailable: true` for opportunistic triggers and a waiting request for "Sincronizar ahora", when any one of
these happens:

1. syncs of two tabs of one browser are seen racing, as 409 retries that run out with `conflict`, in the worker's logs
   or in a client counter;
2. a cross-tab lost update in one of the read-modify-writes above is reproduced;
3. the client gains a step that must happen once and cannot be merged, such as a client-triggered claim or email.

Two things must come first:

- **The request timeout must cover the response body.** Today the timer is cleared before `res.json()`
  (`js/account.js:313`, `317`), and a lock held across a stalled body would block every tab.
- **The lock must be released on `pagehide`**, so it does not keep the page out of the back-forward cache.

### Trade-offs

- Following another tab's sign-in means a take in progress is saved under whoever is signed in now. PR #59 accepted
  that, and the header says so.
- A keepalive on `hidden` costs one extra D1 write per hide, against the Free plan's daily budget.
- A Web Lock held across a network await turns one hung request into a hang for every tab. Leader election adds a
  hand-over delay when the leader closes, and the app's cycle is short enough that this is not worth it yet.

---

## 6. Time

### The practice

- **A wall clock is not a clock for ordering.** The wall clock "sometimes needs to be adjusted, which means the unsafe
  current time can decrease", and this makes it "unreliable for performance measurement or recording the orders of
  events"; the monotonic clock "never decreases" ([W3C High Resolution Time](https://www.w3.org/TR/2026/WD-hr-time-3-20260324/)).
  The spec does not say whether the monotonic clock advances while the system sleeps, and WebKit's `performance.now()`
  does not ([WebKit bug 225610](https://bugs.webkit.org/show_bug.cgi?id=225610), open).
- **Timestamps used to order writes from several devices are "fundamentally unsafe"**
  ([Kingsbury, The trouble with timestamps](https://aphyr.com/posts/299-the-trouble-with-timestamps)). A hybrid
  logical clock stays close to physical time and never goes backwards
  ([Kulkarni et al., Logical Physical Clocks](https://www.cse.buffalo.edu//~demirbas/publications/hlc.pdf)).
- **Midnight does not always exist.** In zones whose daylight-saving change happens at midnight, the start of a day
  "may be different if the midnight doesn't exist due to offset changes"; MDN's example is Brazil
  ([MDN, ZonedDateTime.startOfDay](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal/ZonedDateTime/startOfDay)).
  Temporal ships in Chrome 144 and Firefox 139 but not in Safari
  ([web-features, Temporal](https://web-platform-dx.github.io/web-features-explorer/features/temporal)).
- **Hidden pages run late.** Chrome checks timers in a page hidden for more than 5 minutes, with a chain count of 5
  or more and no sound for 30 s, only once a minute
  ([Chrome, timer throttling in Chrome 88](https://developer.chrome.com/blog/timer-throttling-in-chrome-88)).
- **Time in a Worker stands still between I/O.** On Cloudflare Workers, `performance.now()` and `Date.now()` "only
  advance or increment after I/O occurs" ([Cloudflare, performance and timers](https://developers.cloudflare.com/workers/runtime-apis/performance/)).

### What the app does now

- **Days are local calendar days.** `dayKey` uses the device's local date (`js/practice-days.js:49-53`), which fixed
  the UTC rollover at 19:00 in Lima (`js/practice-days.js:7-9`) **[code]**.
- **Day arithmetic is safe across daylight-saving changes.** Days are parsed at local noon (`js/practice-days.js:55-60`),
  stepped with `setDate` (`js/practice-days.js:62-67`), and differenced with `Math.round` (`js/practice-days.js:69-74`),
  so a 23- or 25-hour day still counts as one **[code]**.
- **A take goes on the day it is recorded** (`js/practice-days.js:328-330`). A rating given after midnight keeps the
  take's own day (`js/practice-days.js:313-319`) **[code]**.
- **A day key is frozen when written.** Travel does not rewrite history, which is the right model: a day is the day
  where the learner was **[code]**.
- **Hidden time is not practice.** The take clock uses `performance.now()` (`js/app.js:2877-2891`), pauses when the
  page is hidden and subtracts the hidden time (`js/app.js:8524-8556`, QA-77) **[code]**.
- **A new day is noticed when the page is shown again.** Home redraws on `visibilitychange` (`js/app.js:9637-9645`),
  and Plan and Historial redraw when the day key changed (`js/app.js:9731-9744`) **[code]**.
- **Calendar reminders use floating local time.** The ICS reminder has no `TZID` or `Z` (`js/reminders.js:279-289`,
  `340-341`), which [RFC 5545 §3.3.5](https://www.rfc-editor.org/rfc/rfc5545#section-3.3.5) defines as the same local
  time wherever the calendar is: the right choice for a habit cue **[code]**.
- **Sync tie-breaks use device wall clocks.** They compare `updatedAt` stamps (`js/sync.js:985-994`, `955`,
  `997-1004`) and believe a stamp up to 400 days in the future (`js/sync.js:576`) **[code]**.
- **The licence check allows 300 s of clock skew** (`js/license.js:35`, `197-202`) **[code]**.

### The gaps

- **A routine sung across midnight is judged only by the new day's row.** `onRoutineComplete` reads today's row
  (`js/daily-loop.js:978-991`). In the probe, all 7 steps of Esencial were sung from 23:48, 5 landed on Monday and 2
  on Tuesday, the learner was told the routine did not count, and neither day got its basics mark **[run]**.
- **A visible page left open across midnight goes on showing yesterday** until it is hidden and shown, or something
  redraws it, because there is no timer for the next local midnight **[code]**.
- **Night singers lose their day.** Practice at 00:30 counts for the next day, and the 3 a.m. day end is deferred
  ([37-DAILY-LOOP.md](../37-DAILY-LOOP.md)) **[code]**.
- **Wall-clock ties are not commutative.** With equal `updatedAt` stamps, `merge(x, y)` and `merge(y, x)` keep
  different scores, and a device whose clock runs a day fast wins every goal change for that day **[run]** (tie),
  **[code]** (skew).
- **Two definitions of a week.** The Historial goal counts its week from local Monday at 00:00
  (`js/value-pulse.js:213-217`), while the day ledger uses noon-anchored `weekStart` (`js/practice-days.js:77-83`).
  JavaScript moves a skipped local midnight forward within the same date, so the key should still be right
  **[hypothesis]**, not run in such a zone.

### What an expert would recommend, and why

- **Credit a guided routine to the day it started.** Record each step with the routine's start day (the existing
  `day` field), or judge completion across the start day's and today's rows. A routine is one act of practice.
- **Arm a timer for the next local midnight** while the page is visible, computed from `parseDay(addDays(today, 1))`,
  and keep the `visibilitychange` check. A hidden page's timer is throttled and may fire late.
- **Offer "Mi día termina a las…"** with 00:00 by default and 03:00 as an option, applied through `dayKey` and every
  caller together, so the heatmap, the week ticks and the ledger cannot disagree.
- **Stamp synced settings with a hybrid logical clock** kept in localStorage, and break remaining ties on
  `canonical(entry)`, so the merge is commutative and a fast clock cannot sit ahead for long.
- **Use one week definition** (`VTDays.weekStart`) in `value-pulse.js`.
- **Keep the noon-anchored helpers rather than adopting Temporal**, until Safari ships it. A polyfill is a large
  dependency for a problem the helpers already solve.
- **Keep `performance.now()` for the take clock.** Whether or not it ticks during sleep, a sleeping device is not
  practising, and the hidden-time pause already covers the common case.
- **On the worker, measure any overall webhook deadline across awaits.** Time does not advance during pure CPU work
  there, so a deadline only means something at I/O boundaries, which is where the retries are.

### Trade-offs

- Crediting a routine to its start day means a take sung at 00:10 can count for yesterday, which the learner may
  read as the wrong day.
- A configurable day end is one more setting to explain, and every surface that shows a day must change at once.
- An HLC is about 30 lines and one stored key, and still trusts the device clock within NTP bounds.
- Leaving the licence's skew allowance means a device with its clock set back keeps a client-side Pro gate open
  offline. The worker remains the authority for anything that costs money.

---

## 7. Explicit state machines in the browser

### The practice

Harel's statecharts add hierarchy, concurrency and communication to state diagrams, because flat diagrams of real
systems grow into an "unmanageable, exponentially growing multitude of states"
([Harel 1987](https://www.inf.ed.ac.uk/teaching/courses/seoc/2006_2007/resources/statecharts.pdf)). XState's
documentation puts the benefit plainly: machines make it "easier to find impossible states and spot undesirable
transitions", and in a deterministic machine "each combination of state and event always points to the same next
state" ([Stately, state machines and statecharts](https://stately.ai/docs/state-machines-and-statecharts)). The
library-free form of the same idea is to "make impossible states impossible" by replacing several flags with one
value ([Kent C. Dodds](https://kentcdodds.com/blog/make-impossible-states-impossible)).

### What the app does now

- **The sync cycle has no single state value.** Its state is nine module variables (`js/sync.js:74-94`) beside four
  maps (`js/sync.js:96-113`), projected by `getStatus()` into ten fields (`js/sync.js:1621-1643`) **[code]**.
  - `lastError` is an implicit enum. `other_owner` is tested at `js/sync.js:1716` and `1715` but never assigned
    (assignments at `1086`, `1127`, `1144`, `1151`, `1156`, `1174`, `1243`, `1257`, `1392`, `1519`, `1553`).
- **Some states are already explicit enums.**
  - The owner: `ownerState()` returns `mine | other | unknown` (`js/sync.js:445-452`), and `ownerFlags()` turns it
    back into two booleans (`js/sync.js:467-477`).
  - A day: `dayState()` is `done | rest | missed | before | today | future`, derived and never stored
    (`js/practice-days.js:232-240`).
  - The plan: `idle | active | review` (`js/storage.js:165-175`) **[code]**.
- **The session in `js/account.js`** is `session` × `snapshot` × `methods` × `lastPlan` (`js/account.js:58-80`). PR #59
  gave it the missing edge, "another tab stored a session" (`js/account.js:837-870`) **[code]**.
- **The take in `js/app.js`** is spread over `state.sessionPractice` (`liveSince`, `hiddenSince`, `accumulatedMs`,
  `saved`, `everStarted`, `entryId`) and `state.practiceLive` (`js/app.js:2877-2891`, `2771-2813`, `7878-7892`).
  QA-77 and QA-78 were both cases of two of those flags disagreeing **[code]**.

### Where an explicit machine would pay off first, and where it would not

**First: the sync cycle.** It has the most variables, async steps with a check after every await, a phantom state,
and the most expensive failures. A single `phase` value (`idle | debouncing | running | backoff`) plus a per-profile
`{refused, reason}`, moved by one pure `transition(state, event)` function, can be tested exhaustively in
`node --test` without a network.

**Second: the take lifecycle.** `idle → live → hidden → live → stopped → rated` is where QA-77 and QA-78 came from, and
a transition table would make "asked for its result twice" unrepresentable.

**Third: the owner question.** Return one value (`mine | other | waiting_unknown`) instead of `ownerFlags()`'s two
booleans.

**Not worth it:**

- **The day state** is derived from stored facts by a pure function, which is already the best form.
- **Logros** are a join-semilattice of monotone flags; a lattice, not a machine, is the right model.
- **The plan** is a three-state enum with one merge rule.
- **Reminders** are a pure `isDue(cfg, now)` (`js/reminders.js:134-145`).
- **The worker's entitlement record** is a monotone merge built so that events in any order converge
  (`workers/entitlements/src/store.js:1578-1644`). A statechart would reintroduce the ordering it was built to remove.

### What an expert would recommend, and why

- **Write the transition tables by hand, not with XState for now.** A plain transition function with JSDoc union types
  gives the testability and the "impossible states" guarantee with no dependency. Test it with fast-check's
  model-based runner ([fast-check](https://fast-check.dev/docs/advanced/model-based-testing/)), whose
  `scheduledModelRun` explores interleavings of async commands.
- **Reconsider XState** if the sync machine grows parallel regions (several profiles syncing while the owner
  question is open), where statechart hierarchy earns its keep.

### Trade-offs

- XState would bring a visualiser and a model-based test generator. It would also be a vendored script on a site with
  no bundler, under CSP pins (`tests/node/csp-pins.test.mjs`) and asset-version stamps (`qa/asset-versions.mjs`),
  plus a second way of writing state for every contributor to learn.
- A hand-written machine has none of the tooling, and its discipline holds only as long as the tests enforce it.
- The sync refactor is about 150 lines of `js/sync.js` with no change in behaviour, so every existing sync test must
  stay green through it.

---

## 8. What learners like and dislike in practice apps

### What the sources say

| Theme | Evidence | Source |
| --- | --- | --- |
| Billing surprises are among the most frequent complaints | Billing is 24% of pooled 1 to 3 star reviews for music-learning apps (after pitch detection at 28%) and 22% for karaoke apps (vendor analysis, directional) | [Unstar, music apps](https://unstar.app/blog/yousician-simply-piano-flowkey-fender-play-music-learning-apps-ranked-2026); [Unstar, karaoke](https://unstar.app/blog/smule-starmaker-yokee-wesing-singa-karaoke-apps-ranked-2026) |
| Lost progress and lost streaks hurt | A Duolingo status incident reported "some learners' streaks to appear reset or display incorrectly"; Duolingo opened a free restore for broken streaks of 30 days or more after "tens of thousands" of requests | [Duolingo status](https://status.duolingo.com/incidents/v7dzdkyl12zd); [PocketGamer.biz, 2026-06-02](https://www.pocketgamer.biz/duolingo-is-restoring-lost-streaks-for-a-limited-time-aiming-to-recover-lapsed-users/) |
| A broken streak lowers later effort, less so when it can be repaired | About 66% repeated a task with the streak intact against about 58% with it broken | [Silverman & Barasch, JCR 2023](https://www.colorado.edu/business/faculty-research/2023/04/19/or-track-how-broken-streaks-affect-consumer-decisions) |
| Streak guilt drives people away | "an emotionally blackmailing shame merchant"; "all i seem to do is use streak freezes or do easy lessons"; paid repair sits in the Deceptive Patterns hall of shame | [The Spectator](https://www.spectator.com/article/im-being-bullied-by-duolingo/); [Mumsnet](https://www.mumsnet.com/talk/am_i_being_unreasonable/5465160-to-finally-let-go-of-my-duolingo-streak?page=2); [deceptive.design](https://www.deceptive.design/articles/when-a-user-uses-duolingo-on-a-series-of-consecutive-days-this-is-called-a-streak-if-users-miss-a-day-they-can-pay-to-repair-it) |
| Rest days help without more days off | Two equipped freezes raised daily actives 0.38% "without encouraging more days off"; separating the streak from the daily goal raised day-14 retention 3.3% | [Duolingo blog, streak habit](https://blog.duolingo.com/how-duolingo-streak-builds-habit); [Duolingo blog, improving the streak](https://blog.duolingo.com/improving-the-streak) |
| Reserves beat easy and hard goals | Goals with emergency reserves the person spends raised goal days (4.00 against 2.83 a week) | [UCLA Anderson Review on Sharif & Shu](https://anderson-review.ucla.edu/emergency-reserves/) |
| Range goals bring people back | A range goal ("2 to 4") is re-engaged with more than a single number | [Scott & Nowlis, JCR 2013](https://doi.org/10.1086/670766) |
| Habits form from repetition across days, and one miss does not undo them | Automaticity took a median of 66 days (18 to 254); missing one occasion did not materially affect it | [Lally et al., EJSP 2010](https://doi.org/10.1002/ejsp.674) |
| Returning deserves the reward | Rewarding the return after a missed workout was among the strongest of 54 interventions in a megastudy of gym-goers | [Milkman et al., Nature 2021](https://doi.org/10.1038/s41586-021-04128-4) |
| Reminders help repetition, not habit | Reminders "supported repetition but hindered habit development"; event-based cues raised automaticity | [Stawarz, Cox & Blandford, CHI 2015](https://discovery.ucl.ac.uk/id/eprint/1468224/) |
| Notification gains are small and fatigue is real | Duolingo's bandit, which models a message as losing effect when repeated and recovering when rested, gained 0.5% daily actives and 2% new-user retention | [Yancey & Settles, KDD 2020](https://paperswithcode.com/paper/a-sleeping-recovering-bandit-algorithm-for) |
| Some resets are fine, totals should not reset | Melodics' daily streak resets, but its play-time trophies "never reset" | [Melodics help](https://support.melodics.com/en/articles/6777043-what-are-streaks) |

Reddit could not be read for this research (every fetch was blocked), so learner voices come from Trustpilot, App
Store pages, forums, press and published studies. Vendor figures are directional.

### What it means for this app's loop

**What already matches the evidence** ([37-DAILY-LOOP.md](../37-DAILY-LOOP.md);
[48-TU-CAMINO.md](../48-TU-CAMINO.md)):

- Lifetime practice days lead and the streak comes second (`js/daily-loop.js:13-15`).
- Rest days are earned, one per six practice days, never sold, and spent only when they cover the whole gap
  (`js/practice-days.js:14-28`, `228-242`).
- A comeback is greeted, not scolded (`js/practice-days.js:483-485`).
- Copy carries no guilt.

**Where the loop breaks its own promise.**

- **A sync can mint rest days and undercount practice** (section 1, **[run]**). A two-device learner's rest bank and
  minutes are wrong, and "devices disagreeing" is the web form of the lost-progress complaint.
- **A routine across midnight reads "no contó"** (section 6, **[run]**), the same "I did it but the app says I didn't"
  shape as Duolingo's midnight-freeze reports.
- **Practice can vanish with the browser's storage.** A signed-out learner's whole record is script-written storage,
  `navigator.storage.persist()` is called nowhere in `js/` **[code]**, and Safari deletes such storage after seven
  days of browser use without interaction on the site
  ([MDN, storage quotas and eviction](https://developer.mozilla.org/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria);
  [WebKit, tracking prevention](https://webkit.org/?p=10218), which notes that Home Screen web apps keep their own
  counter). The learner this hits is the one returning after a break, whom the comeback path exists to greet.
  Whether a granted `persist()` exempts a site from that seven-day rule is not documented **[hypothesis]**.
  Since the "Protect first run and saved progress" branch, the browser is asked after the first save and Safari
  learners with no account are told how to keep their practice, whether or not the storage is kept
  ([shell.md](shell.md), SH15).
- **A gap the rest days could not cover still drops the streak to zero, with no way back.** The evidence (Silverman &
  Barasch; Duolingo's restore) supports an "earn it back" path that costs no money: finish the Mínimo on the comeback
  day and the next, and the previous streak returns, while days sung are never changed. Run it as an experiment
  judged on practice days in the 28 days after a comeback.

### What it means for the two weekly goals

**Today there are two goals.**

- Inicio counts days against a range: 2-3, 3-5 or 5-7, with 3-5 by default (`js/daily-loop.js:34-36`, `959-963`, from
  `weekDays` at `js/practice-days.js:476`).
- Historial's Pro card counts takes since local Monday against 3, 5 or 7 (`js/value-pulse.js:91-95`, `212-222`,
  `250`; `js/app.js:9112-9132`).
- In the probe, one Mínimo of three steps on Monday morning made Historial say "Sesiones esta semana: 3 · meta 3",
  goal met, while Inicio said one day of a 3-5 day goal **[run]**.

**An expert would keep one goal, counted in days, as a range.**

- The habit unit is the day (Lally), and the loop's Mínimo is designed to be a full practice day on its own.
- A range survives a bad week (Scott & Nowlis).
- A goal in takes is met by splitting one evening into short takes, so it rewards fragmenting practice, not
  repeating it.
- Two goals that disagree on the same week teach the learner that the app's praise is arbitrary.

**What changes on Historial.** It keeps the count of takes and minutes as facts, not as a target, and Pro's goal
picker becomes the same range picker.

**Trade-offs.**

- Pro loses a separately tunable number unless the range picker is presented as the Pro goal.
- `goals.weeklySessionsTarget` is synced data (`js/sync.js:711-716`, `997-1009`), so older builds keep merging it. Keep
  the field and stop showing it as a goal, rather than deleting it.
- This is a product decision waiting on the owner ([64-STATE-MACHINES-BY-SUBSYSTEM.md](../64-STATE-MACHINES-BY-SUBSYSTEM.md)). Ship it behind
  an experiment with a stated metric: practice days per week over four weeks.

### What it means for the reminders

**What the reminders do now.**

- They are opt-in, with kind copy (`js/reminders.js:17-27`).
- They appear only while the site is open, with an optional browser notification and an ICS file as the cue that
  works with the tab closed (`js/reminders.js:6-9`, `320-366`).
- They are suppressed once today counts as practised (`js/reminders.js:134-145`) **[code]**.

**The gaps.**

- **A reminder can fire on a day already practised on another device.** `evaluate()` fires the browser notification
  as soon as home first draws (`js/reminders.js:220-235`; `js/app.js:9393-9411`). That is before the first pull of
  the visit, which is scheduled seconds later. In the probe, a laptop notified on a day practised on the phone, and
  `practicedToday` turned true only after the pull **[run]**.
- **The configuration is per browser**, not per account (`js/reminders.js:14`, not in the sync bag at
  `js/sync.js:1143-1165`), so two devices each remind on their own **[code]**.

**What an expert would recommend, and why.**

- **Evaluate the reminder only after the visit's first pull has settled**, or after a short timeout when offline,
  because a reminder after practice is the guilt the copy is written to avoid.
- **Offer an if-then cue written into the ICS** ("Lo haré después de ___") at the first finished Mínimo and on a
  comeback, because event-based cues build automaticity where reminders alone do not (Stawarz 2015).
- **Keep the cap:** never more than the times the learner chose, and none once the day counts.
- **Do not add closed-tab push yet.** On iOS it needs a Home Screen install
  ([WebKit, web push for web apps on iOS](https://webkit.org/?p=13878)), and its gains are small at best
  (Yancey & Settles).

**Trade-offs.**

- Waiting for the pull delays an honest reminder by a few seconds.
- An if-then prompt is one more screen at the moment the learner finishes, so it must be skippable and shown at most
  once per comeback.
- Syncing the reminder configuration would make one device's change follow the learner, but a laptop and a phone
  often deserve different times, so it is better left per device with the pull deciding "practised today".

---

## Recommendations in order

1. Redeploy the entitlements worker from the repository and confirm it with the live checks (a `probe` block on
   `/v1/health?probe=1`, a 400 rather than a 404 from `/v1/webhooks/creem`, `nosniff` on responses, and `trialDays`
   reconciled), because none of the ledger or Creem work in this file is running in production yet.
2. Make the day-ledger merge a true join, by deriving the rest bank from grow-only sets and counting same-day
   practice per device, and prove it with fast-check merge-law tests, because today a sync mints rest days and
   undercounts practice for every learner with two devices **[run]**. Done in part by QA-99 (2026-12-07): the bank is
   derived (under each day's own plan since round 2) and the laws are proved, with an in-house generator; same-day
   practice is still merged by `max`, which needs a new stored shape.
3. Evaluate reminders only after the visit's first pull has settled, because today a laptop notifies on a day already
   practised on the phone **[run]**.
4. Credit a guided routine to the day it started, because a routine sung across midnight is reported as not counted
   and neither day gets its basics mark **[run]**.
5. Replace the two weekly goals with one range goal counted in days, keeping takes as information on Historial,
   because the two disagree on the same week **[run]** and a goal in takes rewards splitting one session into short
   ones.
6. Call `navigator.storage.persist()` after the first finished practice and show one quiet sign-in line to signed-out
   learners on Safari before a long gap, because lost progress is one of the complaints learners voice most often and
   Safari's seven-day rule can erase a returning learner's whole record.
7. Make progress revisions never repeat (a tombstone or a generation column) and guard `DELETE` with a base revision
   before any page calls it, because a stale device's write is accepted over a profile deleted and recreated at the
   same revision **[run]**.
8. Before any payment rail opens, order Creem events by the subscription's own `updated_at` with a 7-day freshness
   window, and read the Mercado Pago resource once outside the ledger transaction, because a manual resend can
   reactivate a cancelled subscription and a retried read can outlast Mercado Pago's 22-second wait.
9. Write an outbox row inside the ledger transaction, relayed with the provider's idempotency key, before the first
   webhook side effect such as a renewal reminder email, because sending from inside a unit of work that may run four
   times would duplicate or lose it.
10. Make the request timeout cover the response body and add jitter to the sync retries now, and add a Web Lock only
    when two tabs' syncs are seen racing, because a lock held across a stalled body would block every tab and PR #59
    already fixed the identity bug a lock could not.
