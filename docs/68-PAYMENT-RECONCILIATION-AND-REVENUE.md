# Payment reconciliation and server-side revenue

VG-150 and VG-151, from the November 2026 quality audit, asks 4 and 5:

> 4. A daily reconciliation against Creem and Mercado Pago that flags status
> or periodEnd mismatches. Check: a dropped cancel webhook is flagged.
>
> 5. Revenue from the server, not the browser: one immutable row per charge,
> refund or chargeback, and `GET /v1/admin/revenue` with trial-to-paid by
> cohort (Wilson interval), churn and refunds. Check: 440 forged
> `pro_paid_first` browser events leave it unchanged.

Both checks are tests now (`workers/entitlements/test/reconcile.test.mjs`,
first test; `revenue.test.mjs`, "440 forged…"), each with the control that
proves it can fail. Code: `src/reconcile.js` (the run),
`src/reconcile-checks.js` (the oracle), `src/reconcile-providers.js` (the
reads), `src/revenue.js` (the rows), `src/revenue-report.js` (the report and
the admin routes).

## What it does

Once a day at 09:47 UTC (the second cron in `wrangler.toml`), the worker
reads with its own credentials:

| Provider | Lists read | Endpoint |
|---|---|---|
| Creem | every subscription; every transaction of each product in the table | `GET /v1/subscriptions/search`, `GET /v1/transactions/search?product_id=` |
| Mercado Pago | every subscription (preapproval); payments updated since the last read | `GET /preapproval/search`, `GET /v1/payments/search?range=date_last_updated` |

For each subscription and payment it asks one question: would delivering
what the provider says now change what the customer sees? Where it would, a
finding is written; where a later run sees the subject agree, it resolves.
From the same transaction lists it writes one immutable revenue row per
charge, refund and chargeback.

### The checks

| Check | Subject | Severity | Example |
|---|---|---|---|
| `subscription_state` | a provider subscription | access or state | a cancellation whose webhook was dropped (state: still open in the ledger); a renewal whose webhook was dropped (access: a paying customer answered 402) |
| `missing_licence` | a provider subscription | access | Creem says active and paid, the ledger never heard of it |
| `period_overhang` | a Creem subscription | access | the licence runs more than four days past the period Creem bills, or for ever |
| `reversal_state` | a Creem transaction | access | a full refund or a chargeback whose webhook was dropped: Pro still runs on money that went back |
| `charge_without_licence` | a Creem one-off transaction | money | paid this year, no licence |
| `payment_state` | a Mercado Pago payment | access or state | an approved renewal, a refund or a decline whose notice was dropped |
| `payment_missing_licence` | a Mercado Pago payment | access | an approved one-off payment still within its month, no licence |
| `unknown_at_provider` | a subscription the ledger holds open | access or state | the provider's complete list does not name it at all |

"Access" means the customer's answer differs now (pro, pending, suspended,
declined, inactive: the same order as `respondWithToken`). "State" means
the answer is the same but what the ledger says about the subscription is
not: whether it is open (the checkout guard, the Manage button), whether it
is set to cancel, or a period end more than four days apart (ignored when
both are over).

### The alarm

1. A finding is written the first run it is seen, unconfirmed.
2. Still open 23 hours after it was first seen (the next daily run), it is
   confirmed: `/v1/health?probe=1` answers 503 with `probe.reconcile:
   "mismatch"`, which the health-ping workflow turns into an issue. Creem
   retries a delivery for 24 hours, so a finding seen once may be a delivery
   still on its way. The health-ping workflow's issue then says what to
   do, apart from the writes alarm (mutants HP1 and HP2).
3. The remedy is to resend the webhook from the provider's dashboard. It
   goes through the signature, the idempotency marker and the ledger
   transaction like any delivery; the next run sees the subject agree and
   resolves the finding. Resend the subject's **latest** event only: a
   manual Creem resend carries a new `created_at` (VG-115), so an older
   snapshot resent after a newer one would win.
4. An admin can acknowledge an open finding (`POST /v1/admin/reconcile/ack
   {id}`): it stays listed and leaves the alarm. If it resolves and comes
   back, it is a new occurrence and raises the alarm again.
5. The job watches itself: `probe.reconcile` is `"stale"` (503) when no run
   has finished for 50 hours, `"failing"` (503) when the last run could read
   nothing (a refused key), `"pending"` before the first run, `"skipped"`
   without either provider's key.

`GET /v1/admin/reconcile` lists the last runs and every open finding, worst
first; `POST /v1/admin/reconcile` runs it now (six an hour).

### The report

`GET /v1/admin/revenue?mode=prod|test&months=12&weeks=12`, admin only. It
reads `revenue_events`, the trial grants and the licence links. It never
reads `events`, which the browser writes.

- **Money** per currency and UTC month, in minor units: gross (tax included),
  tax where the provider states it, refunds, chargebacks, net, charges and
  paying customers. Cash basis: money counts on the day it moved. Currencies
  are never summed or converted.
- **Refund rate** by count (charges with any money back, of charges) with a
  95% Wilson interval, and by amount.
- **Trial-to-paid** by ISO-week cohort of the trial's start: converted if a
  charge on a licence linked to the account was taken within 28 days and not
  all given back. Only trials whose 28 days are over count (right
  censoring); the rest are `pending`, with `convertedSoFar` beside them.
  Per trial-length arm too, with the difference to the control arm
  (Newcombe hybrid score interval, pooled two-proportion z-test).
- **Churn** per complete month: of customers paid up at the month's start,
  those not paid up at its end, with seven days' grace for a renewal retried
  late, and a Wilson interval. A charge covers from when it was taken to its
  period end (the provider's, else one plan interval) unless all its money
  went back. New paying customers per month beside it.
- **Reconciliation**: the probe's state, open findings by severity, the
  last run with its coverage.

## Routes compared

Reconciliation:

| Route | Why an expert would reject it |
|---|---|
| A. A table mapping each provider status to ours, compared with the ledger | A second opinion about what `scheduled_cancel` or `paused` mean; it drifts from the webhook's mapping, and a difference then says nothing about a lost delivery. |
| B. Compare the provider's delivery log with ours | A dropped delivery is exactly what our log does not have, and neither provider documents a delivery-log API to page through. |
| C. Repair the ledger from the run | A second writer outside the webhook's transaction and idempotency marker, racing the webhooks it is checking; a wrong oracle would then write wrong access. The provider's resend goes through the real path. Kept as a later step once the findings have a track record. |
| **D. Replay the provider's current state through the webhook's own mapping and store, on a copy in memory, and compare what the customer would see (chosen)** | The objection is that it inherits the mapping's bugs. It does, on purpose: it asks whether a delivery was lost, not whether the mapping is right, and the mapping has its own suites. A replay is also only as current as the provider's `updated_at`; a change Creem makes without moving it is missed (a false negative, never a false alarm). |

Revenue:

| Route | Why an expert would reject it |
|---|---|
| A. Browser `pro_paid_first` events | Anybody with a console can send them; the audit's check is 440 forged ones. |
| B. Rows written by the webhooks | Inherits every dropped, delayed or duplicated delivery, the very thing the reconciliation exists to catch. |
| **C. The providers' own transaction lists, read daily (chosen)** | Revenue lags by up to a day, and Creem's transactions carry no refund date (see below). |

## Trade-offs, stated

- **A day's lag.** Revenue and findings are as of the last run. An admin can
  run it on demand.
- **Creem refund dates are when the run saw them.** Creem's transaction has
  a cumulative `refunded_amount` and no refund object or date in its list,
  so a refund row is dated by the run that saw the total rise
  (`dated_by: "observed"`), and two refunds of one charge between two runs
  are one row of their sum. A total that goes down writes nothing.
- **Mercado Pago's payment-to-subscription link is undocumented** on the
  payments API (`preapproval_id`, `metadata`, `point_of_interaction`). A
  recurring charge that names none is attributed to the payer's only
  subscription for the revenue row alone; with several, it stays
  unattributed and is counted in `unattributedCharges`.
- **Coverage is bounded and said so.** 40 provider requests a run, split
  between the providers, eight pages of 50 per list, 600 legacy KV reads,
  about 20 D1 queries (the Free plan allows 50 subrequests and 50 queries an
  invocation). A list past its cap is "partial": its findings are neither
  written nor resolved for what was not read, and the ledger's own open
  subscriptions are only looked for in a complete list.
- **CPU on the Workers Free plan.** A cron there gets 10 ms of CPU. A run
  over more than a few dozen subscriptions will not fit, and is stopped: its
  run row stays "running" and the probe turns "stale" after 50 hours, so it
  is not silent. The Paid plan (30 s) is the plan for this job at any scale.
- **Revenue rows outlive an account deletion.** They hold no email, name
  or card, only the provider's ids, the amounts and the licence id, and the
  triggers refuse a DELETE: they are accounting records. The privacy page
  says so in both languages.
- **Records only in the legacy KV store** (written before the D1 ledger and
  never touched since) are found by the provider's subscription, but cannot
  be listed for `unknown_at_provider`.
- **Not verified against the live APIs.** Every endpoint, parameter and
  response shape was read in the providers' API references on 1 December
  2026, and the tests fake those shapes. The first production run is the
  real check: run `POST /v1/admin/reconcile` right after deploying and read
  its `errors`. A shape that differs shows as `provider_bad_json` or an
  empty list, never as "clean": an empty complete list would instead flag
  every local subscription as `unknown_at_provider`, which is loud.

## Root cause, shared paths, drift (AGENTS.md round record)

- **Root cause of the gap.** Every entitlement fact arrived by push and
  nothing ever pulled, so a lost push was invisible by construction; and
  revenue had no server source at all, only the browser's own event.
- **Shared-path regressions checked.** `ledger.js` gained `readManyEntries`
  beside `readEntries`, sharing its KV fallback (`entriesWithLegacy`); the
  ledger suites pass unchanged. The health probe gained one D1 statement,
  answered wholly from indexes (`cost.test.mjs` reads its plan and finds no
  scan). The sweep gained two tables and stays inside the 50 queries
  (`housekeeping-edges.test.mjs`). The D1 fake now answers reads inside a
  batch with their rows, as D1 does; no existing test depended on it not.
- **Source drift simulated.** A provider refusing the key (failed, nothing
  resolved, probe red), a list longer than the cap (partial, nothing flagged
  from it), a request budget of two (partial), a licence written before
  `periodPaymentId` existed (only the latest transaction's refund replayed),
  a Mercado Pago payment that stops changing while its finding is open (read
  by id).

## Tests and mutants

`test/reconcile.test.mjs` (20) and `test/revenue.test.mjs` (11), imported by
`test/index.mjs`. Every check is run both ways: the webhook dropped (a
finding) and the same webhook delivered (none). Statistics are checked
against published values: Wilson 3 of 10 is 0.1078 to 0.6032, 1 of 3 is
0.0615 to 0.7923; 2 of 5 against 1 of 5 gives z = -0.690, p = 0.490.

Mutants REC1 to REC20 and REV1 to REV8 in the `ledger` set of `qa/mutate.mjs`,
all killed (0.40 s each); HP1 and HP2 in the `lint` set, killed by
`qa/health-ping.test.mjs`, which runs the probe step against a fake `curl`
(0.15 s each).

After the first deploy (8 December 2026, the `vocal-studio` account, no payment
keys) the probe read `"skipped"` as tested, but nothing held the admin route's
own answers. One test now does: 409 `no_provider_configured` with no run
recorded, 200 with a key (a run `started_by: "admin"`), and 429 on the seventh
run in an hour with nothing more sent to Creem. REC18 (the refusal answered
200), REC19 (a run started with no provider) and REC20 (no limit) are killed
by it.

## Red-team and aesthetic passes

Red team, five passes, each an attack and what answers it:

1. **False alarm from a late webhook.** Creem retries for 24 hours, so a
   finding is only an alarm on the second run (23 hours on). Test: a
   finding seen once leaves the probe green.
2. **False alarm from a list cut short.** A capped list resolves nothing it
   did not read, and `unknown_at_provider` runs only on a complete list.
   Test: the same subscription missing from a capped list is not flagged.
3. **A refused key reading as clean.** A provider that throws, or lists
   nothing on every complete read, makes the run `failed` and the probe
   `failing`, never `ok`. Test: a 401 from Creem.
4. **A replay that writes.** The replay runs on an overlay over a read-only
   snapshot. Two runs that flag a dropped cancellation and a dropped refund
   leave the D1 ledger and KV row for row as they were, and no KV write is
   made; the control delivers the same cancellation and sees the change.
   Mutant REC17 (each replay also committed, which is route C) is killed by
   it, and REC16 (the overlay forgets what it wrote) by the checks.
5. **Forged revenue.** The report's batch never names `events`; 440 forged
   events through the real route leave it deep-equal, and the positive
   control (one real charge) moves it.

Aesthetic, four passes: the findings read as sentences an operator can act
on (`detail` names the provider's status and ours); the admin JSON is
grouped as the report section above lists it, money in minor units with
the currency beside it; the alert issue names the remedy in the order it
is done; and this page leads with what runs and what it costs before why.
