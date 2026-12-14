# PR54: simultaneous checkout can create two paid subscriptions

Priority: high; payment-release blocker. Status: reproduced on `b791748`
and on `main` `1421c88`; fixed on branch `claude/project-thread-omb5up`
(one D1 checkout attempt per account, `checkout_attempts`), pending review and
merge. Checkout stays off until exact-head CI and sandbox-provider validation
pass, as below. PR:
https://github.com/PillB/vocal-singing-training/pull/54

## Reproduction and oracle

Using the existing local Worker/SQLite test harness and a provider stub, sign
in one account without an open subscription. Start two `/v1/me/checkout`
requests concurrently before delivering either payment webhook. Capture
provider request IDs. Deliver two valid signed `checkout.completed` events
for the returned checkouts and read linked subscriptions. No real purchase
or production account is involved.

Observed independent QA output:

```text
simultaneous checkout statuses [200, 200]
distinct provider request IDs 2
signed checkout webhook status 1 200
signed checkout webhook status 2 200
distinct linked subscriptions 2
nearby valid guard after webhook 409
```

Expected: concurrent/retried attempts cannot create separate recurring charges
for the same active purchase intention. The current post-webhook 409 is a
positive control, not protection for the earlier race.

## Diagnosis and alternatives

`handleCreateCheckout` reads linked subscriptions, then mints a new `vtr`
reference per request and calls the provider before persisting its checkout
reference. Two calls both pass the read. Frontend button disabling or an
isolate-local mutex cannot protect different tabs/devices/Worker isolates.

Use an atomic durable per-account pending purchase reservation and stable
provider `request_id` for the same attempt. Bind plan/currency/product to it;
retries must not mutate the purchase behind the same key. Do not expire an
uncertain provider request into a fresh charge without reconciliation. Define
abandonment/cancellation and late paid-event handling explicitly; local TTL
alone does not cancel an externally payable checkout. A provider failure or
lost response must expose an actionable pending/recovery state.

Trade-off: pending purchases require reconciliation and recovery UX; blindly
allowing another checkout is simpler but risks duplicate recurring billing.
The provider's [own reference](https://docs.creem.io/skills/creem-api/REFERENCE)
documents `request_id` for retry idempotency; this does not establish an atomic
per-account policy across different request IDs.

## Acceptance

- Concurrent requests across separate Worker handler instances create at most
  one payable purchase intent; provider calls share the durable attempt ID or
  one request is refused/pending.
- A lost response retries the same attempt; changed product/currency cannot
  reuse it silently. Independent accounts remain independent.
- Signed duplicate, inverted and late payment events cannot bind two recurring
  subscriptions through this race. Existing subscriber receives Manage/409.
- Expiry, crash after provider success, cancellation, abandonment and storage
  failure have explicit diagnostics and reconciliation tests.
- Regression is red on the current race and green on the fix; a mutation that
  removes atomic reservation must turn it red. Keep payment activation off
  until exact-head CI and sandbox-provider validation pass.

## Fix (2026-12-07)

`workers/entitlements/src/checkout.js` takes the account's one attempt
(`INSERT ... ON CONFLICT(account_id) DO NOTHING`) before any call to Creem;
the second of two overlapping requests reads the first's row and is told to
wait (409 `checkout_pending`). Red on `1421c88`, green on the fix:

```text
CA1 creates at Creem: expected 1, actual 2 (main)    -> 1 (fix)
CA2 linked subscriptions: expected 1, actual 2 (main) -> 1 (fix)
CA3 two accounts at once: 2 checkouts on both (positive control)
```

Each acceptance line and its test: concurrency CA1, CA2, CA7, CA12; lost
response retried as the same attempt CA5, CA7, CA11; changed product or
currency CA6, CA8; independent accounts CA3; duplicate, inverted and late
events CA12, CA13, CK4; existing subscriber CA9, CA10, CA14 and the 409
`subscription_open` suite; expiry CA8; crash after provider success CA7,
CA11; cancellation CA10; abandonment CA8; storage failure CA11. Mutants CA1
(the reservation becomes an upsert) and CA1b (the lease lapses at once) turn
CA1 red; CA5 to CA9, CA11, CA13, the variants CA6b, CA8b, CA9b, CK12d (the
sweep), CK26 (no open-subscription check before the hold: a subscriber is
handed its still-payable checkout again, CA14) and CK33 each turn the test of
their name red (`qa/mutate.mjs`,
ledger set).

Trade-off stated: while a checkout can still be paid, another plan or
currency is refused (409 `checkout_open`) instead of opening a second
payable checkout, because Creem's API cannot expire one. The buyer finishes
that one, or chooses again once Creem reports it expired.
