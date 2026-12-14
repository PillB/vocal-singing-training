# Plans, licences and payments

This part of the app keeps track of what a learner may use (free, a trial, a gift or a paid plan), how a payment made on
Creem, Mercado Pago or Stripe becomes a signed licence in the browser, and how the worker keeps one record per
subscription while the providers' webhooks arrive late, twice or out of order. Each tab holds in memory the verified
licence claims and their state (`js/license.js:48-50`), whether this load has retried a pending claim
(`js/billing.js:1867`), the rail the Pro dialog sells on (`js/app.js:8918`), the answers of the sign-in and rails probes
(`js/account.js:143`, `:168`) and the consent verdict (`js/region-gate.js:277-291`). One tab's sessionStorage holds the
checkout intent `vt_billing_intent` (`js/billing.js:1233-1234`, `:1459-1462`). The browser profile, shared by every tab,
holds the localStorage keys `vt_license_v1` (`js/license.js:24`), `vt_billing_v1` and `vt_billing_trial_started_v1`
(`js/billing.js:24-25`), `vt_account_plan_v1` (`js/account.js:40`) and `vt_eu_consent_v1` (`js/region-gate.js:54`).
Nothing in this part uses IndexedDB. The worker keeps in D1 the payment ledger `ledger_kv` and its commit table
`ledger_tx` (`workers/entitlements/src/schema.js:293`, `:305`), which hold the licence records `lic:`, the indexes
`claim:`, `pay:` and `sub:`, and the webhook markers `event:` and `refused:` (`workers/entitlements/src/store.js:112`,
`:122-142`, `:103`, `:209`). Beside the ledger it keeps the tables `license_links`, `checkout_refs` (the checkouts the
worker opened), `grants`, `gift_codes` and `gift_redemptions`, the column `accounts.trial_used_at`, the throttle buckets
in `rate_limits` and the alarm table `health_flags` (`schema.js:136`, `:149`, `:95`, `:112`, `:126`, `:56`, `:171`,
`:235`). The KV namespace `ENTITLEMENTS` is read only for keys D1 never held, or for everything when no D1 is bound
(`workers/entitlements/src/ledger.js:185-194`, `:373-374`), and it holds the health flag when D1 refuses it
(`workers/entitlements/src/db.js:721-726`, `:763-772`). Checked on 2026-11-26 against branch
`claude/project-thread-0x2uc3`, which is main (PR #56 merged) plus the open PR #59. PR #54 is not on this branch, so the
defects it fixes are still in the code quoted here. Every line number is this branch's. Every citation in this paragraph
is of commit `7e09247` (2026-12-01), checked again on 2026-12-07, and so are the citations QA-98 corrected below.

In the diagrams, blue states are written to storage (localStorage, sessionStorage or a D1 table) and white states
are held in memory only. A note in each diagram says whether its states are kept per tab, per browser, per account
or per licence. "F1" to "F17" are the payment findings in the order of
`/mnt/project-files/state-machines/payments-findings.md`; each one is named in its row of the issue table.

| Machine | Files | Where its state lives | What it decides |
| --- | --- | --- | --- |
| [B1. Licence verifier](#b1-licence-verifier) | `js/license.js`, `js/account.js`, `js/billing.js` | tab memory; the token in `vt_license_v1` | Whether a signed licence unlocks Pro in this tab |
| [B2. Checkout record](#b2-checkout-record) | `js/billing.js`, `js/app.js` | `vt_billing_v1` | Whether a checkout is still owed a claim, and what the dialog says when no licence verifies |
| [B3. Browser trial clock](#b3-browser-trial-clock) | `js/billing.js`, `js/app.js` | `vt_billing_trial_started_v1` | Whether the browser-local trial is running |
| [B4. Checkout round trip](#b4-checkout-round-trip) | `js/billing.js`, `js/app.js`, `js/account.js`, `js/license.js` | `vt_billing_intent` (sessionStorage), the return URL, `vt_billing_v1`, `vt_license_v1`, `vt_pending_links_v2` | How a press on a plan card ends: refused, licensed, or still waiting |
| [B5. Plan view](#b5-plan-view) | `js/app.js`, `js/account.js`, `js/billing.js` | derived from tab memory and `vt_account_plan_v1` | What the header, home tag, Pro dialog and plan cards call the plan held |
| [B6. Pro dialog, rail and price](#b6-pro-dialog-rail-and-price) | `js/app.js`, `js/billing.js`, `js/billing-config.js`, `js/account.js` | DOM and tab memory | Which rail sells, and which price and currency the cards show |
| [B7. Region consent gate](#b7-region-consent-gate) | `js/region-gate.js` | `vt_eu_consent_v1`, page memory | Whether statistics may leave the browser |
| [P1. Webhook inbox](#p1-webhook-inbox) | worker `index.js`, `store.js`, `ledger.js`, `db.js` | D1 `ledger_kv` (`event:`, `refused:`) | Whether a provider event is applied, acknowledged or sent back for a retry |
| [P2. Ledger transaction](#p2-ledger-transaction) | worker `ledger.js`, `schema.js` | D1 `ledger_kv`, `ledger_tx`; request memory | Whether one webhook's writes commit together |
| [P3. Licence record](#p3-licence-record) | worker `store.js`, `license.js`, `index.js`, `stripe.js`, `creem.js`, `mercadopago.js` | D1 `ledger_kv` `lic:<id>` | What `/v1/claim` and `/v1/license` answer: 200, 202, 402, 403 or 404 |
| [P4. Stale-event clock](#p4-stale-event-clock) | worker `store.js` and the three rails | `lic:<id>.occurredAt` | Whether an event is newer than the record it lands on |
| [P5. Claim and link indexes](#p5-claim-and-link-indexes) | worker `store.js`, `index.js`, `api.js`, `grants.js`, `limits.js` | `ledger_kv` `claim:`, `pay:`, `sub:`; D1 `license_links` | Which licence a checkout id names, and which account owns it |
| [P6. Grants](#p6-grants) | worker `grants.js`, `api.js` | D1 `grants`, `accounts.trial_used_at`, `gift_codes`, `gift_redemptions` | Trials, gifts and comps, and one trial per account |
| [P7. Account resolution](#p7-account-resolution) | worker `grants.js`, `api.js`, `license.js` | computed per request | Which access `/v1/me` signs for an account |
| [P8. Health flag](#p8-health-flag) | worker `db.js`, `index.js` | D1 `health_flags`, KV fallback | What `/v1/health?probe=1` reports |
| [P9. Daily sweep](#p9-daily-sweep) | worker `index.js`, `db.js` | expired rows in D1 | When expired rows are deleted |

## Browser machines

### B1. Licence verifier

**What it is for.** Pro is unlocked only by a token whose ECDSA signature and claims verify against the configured
public key; the browser never trusts the JSON around a token (`js/license.js:196-221`, `js/billing.js:290-298`).
The same machine is drawn from the account side as A7 in [accounts-and-sync.md](accounts-and-sync.md#a7-signed-licence);
this section adds what payments do to it: the claim after a checkout (`js/license.js:282-309`) and the refresh by
licence id when no account refresher is installed (`js/license.js:316-355`).

```mermaid
stateDiagram-v2
  direction LR
  state "idle, parse time only" as LIdle
  state "checking" as LChecking
  state "ok, claims in memory" as LOk
  state "invalid" as LInvalid
  state "none" as LNone
  [*] --> LIdle
  LIdle --> LChecking : token stored at load
  LIdle --> LNone : nothing stored
  LChecking --> LOk : signature and claims hold
  LChecking --> LInvalid : bad signature or no key
  LOk --> LChecking : claim after a checkout
  LInvalid --> LChecking : claim after a checkout
  LNone --> LChecking : claim after a checkout
  LChecking --> LOk : claim 200, token adopted
  LChecking --> LNone : claim answer neither 200 nor 202
  LChecking --> LChecking : 5 answers 202 or offline
  LOk --> LOk : refresh 200
  LInvalid --> LOk : refresh 200
  LOk --> LNone : refresh 403 404 410, or account clear
  LInvalid --> LNone : refresh 403 404 410, or account clear
  LOk --> LInvalid : read after exp, no emit
  note right of LOk
    Per tab, in memory.
    The token is per browser in vt_license_v1.
    It follows vt_license_v1 on storage events.
    No pageshow listener of its own.
  end note
```

**Invariants.**
- Pro holds exactly while `verified` is set and `verified.exp + 300 s` has not passed (`js/license.js:365-374`).
  Broken lazily: once the token expires nothing emits until something calls `getClaims()`, so no surface redraws
  (SM-ACC-05, SM-BIL-07).
- `state` is advisory. It reads `checking` while a held trial licence is still Pro during a claim (`js/license.js:321`),
  and stays `checking` after the claim gives up (`:331-333`), or after a claim stopped in a tab that followed a sign-out
  while it held no licence (QA-91); a Salir in the tab itself clears it to `none`. A token another tab writes is
  followed: `state` reads `checking` while the new token is verified and the old claims still stand, then both swap; a
  removal reads `none` at once (`js/license.js:491-503`; QA-85, QA-88). See SM-BIL-06.
- One licence is in use (`vt_license_v1`); the ids of the browser's other paid licences are held beside it
  (`vt_license_held_v1`, newest first, at most four; VG-110, drawn in docs/63's "Licence in use versus licences held
  aside"). A claim of another paid licence keeps the one that lasts longer in use and holds the other's id; a
  refresh that finds the licence in use ended (403, 404, 410) goes on with the first held id the worker answers for,
  and tells the listeners once, so a held licence never reads as free meanwhile. Held ids grant nothing until the
  worker signs a fresh token for one. A tab promoting a held id stores nothing over another tab that stored or
  cleared a licence meanwhile, or signed out (which forgets the held ids, on every page; a session the worker refused
  keeps them, as it keeps an unlinked purchase in use, RT4-XT-1). An id is never both in use and held.
- The signed `source` (trial, gift, comp, paid) and `accountId` claims (`workers/entitlements/src/api.js:205-207`)
  are dropped by `getStatus()` (`js/license.js:384-398`) and by the licence branch of `getEntitlement()`
  (`js/billing.js:319-336`). See SM-BIL-08.

**Talks to, and the copy it can disagree with.** `POST /v1/claim` and `POST /v1/license` directly, `/v1/me` through
the refresher `js/account.js` installs at load or when it follows another tab's sign-in (`js/account.js:818`,
`:851`), and `VTBilling`, which re-emits every change (`js/billing.js:1136-1139`). It disagrees with the token another
tab stored for the length of one signature check (SM-BIL-06), with the account snapshot once the token lapses in an open
tab (SM-ACC-05), and with the worker's record after a refund or a revoked grant until the next refresh, at most the
token's 72 hours (`workers/entitlements/wrangler.toml:38`).

### B2. Checkout record

**What it is for.** `vt_billing_v1` is the browser's bookkeeping for a checkout: a return page writes it as pending
so the claim can be retried on later loads (`js/billing.js:898-929`, `:784-804`), and a successful claim rewrites
it as an active receipt (`js/billing.js:747-760`). With `verification.required` on (the default) it grants nothing
by itself; it only decides whether a claim is still owed and what the Pro dialog says when no licence verifies.

```mermaid
stateDiagram-v2
  state "absent" as RAbsent
  state "pending, a claim is owed" as RPending
  state "unclaimed" as RUnclaimed
  state "superseded" as RSuperseded
  state "active, source license (receipt)" as RReceipt
  state "active, source demo or internal" as ROverride
  state "active, source checkout_return (legacy)" as RSoft
  [*] --> RAbsent
  RAbsent --> RPending : return with a checkout id
  RPending --> RReceipt : claim 200
  RPending --> RPending : 202, 402, 429, 5xx or offline
  RPending --> RUnclaimed : claim 403 or 404
  RPending --> RUnclaimed : load 7 days after the return
  RPending --> RSuperseded : load while any licence verifies
  RUnclaimed --> RReceipt : Comprobar mi pago, claim 200
  RUnclaimed --> RUnclaimed : Comprobar mi pago, refused again
  RPending --> RAbsent : Salir, app or admin page
  RUnclaimed --> RAbsent : Salir, app or admin page
  RReceipt --> RPending : another checkout return
  RSuperseded --> RPending : another checkout return
  RAbsent --> ROverride : QA unlock with demo on
  RAbsent --> RSoft : return with verification off
  ROverride --> RAbsent : clearEntitlement, QA
  note right of RReceipt
    Per browser, shared by every tab.
    Written once. Renewals, refunds and expiry
    never touch it.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class RPending,RUnclaimed,RSuperseded,RReceipt,ROverride,RSoft stored
```

When no licence verifies and no browser trial runs, `getEntitlement()` reads the record this way
(`js/billing.js:338-430`), and the dialog's line follows it (`js/app.js:10118-10127`):

| Record | `getEntitlement().status` | Pro dialog line |
| --- | --- | --- |
| pending | `pending` | "Confirmando tu pago con el proveedor…" |
| unclaimed | `unverified` | "Pago aún sin confirmar" |
| superseded | `free` | "Plan gratis", or "Tu prueba terminó" once a trial was spent |
| receipt, before its `expiresAt` | `unverified` (`pending` while the licence is checking) | "Pago aún sin confirmar" |
| receipt, after its `expiresAt` | `expired` | "Tu prueba terminó · estás en el plan gratis" |
| legacy `checkout_return`, verification on | `unverified`, then `expired` | as for the receipt |

**Invariants.**
- With verification required, the record alone never makes `pro` true (`js/billing.js:342-373`).
- A pending record leaves `pending` only through a claim answer, by age, or on Salir; an unclaimed one through a claim
  answer or on Salir. On Salir both go, on the app and on the admin page (billing's `forgetPendingClaim`,
  `js/billing.js:1303-1320`; `account.js` `forgetWaitingPurchase` where `billing.js` is absent, `js/account.js:543-554`,
  QA-91); a refused session (401) keeps them. Broken: `superseded` takes a pending record whose purchase was never
  claimed whenever any licence verifies (`js/billing.js:1335-1338`). The verifier found this latent today
  (SM-BIL-12).
- The receipt describes a claim that succeeded once. Broken: once its licence is gone it is read as a payment still
  being verified (SM-BIL-07).
- The claim key (`sessionId`) is needed only while a claim is owed. Broken: it is kept after the claim and exported
  (SM-BIL-02).

**Talks to, and the copy it can disagree with.** `VTLicense.claim` and the Pro dialog. The record is per browser
and re-read from storage on every `getEntitlement()` call, while the licence is per tab in memory, so a tab combines
another tab's record with its own stale licence (SM-BIL-06). A sign-out drops it while it still waits for its licence
(`pending` or `unclaimed`, `js/account.js:830-842`): billing's own `forgetPendingClaim` where `billing.js` is loaded,
and `account.js` by key where it is not (`admin.html`, `forgetWaitingPurchase`, QA-91). A purchase claimed or
superseded stays, and a refused session (401) leaves the record, so the claim still reaches the buyer. Another tab of
the app hears a waiting record go and stops its own claim of it (`followDroppedClaim`, `js/billing.js:1330-1336`,
QA-94); it does not stop on a session leaving, so a refusal heard first in another tab stops nothing there. Nothing syncs
it, and it can say "superseded" or "active" while the worker holds a live, unlinked or refunded subscription.

### B3. Browser trial clock

**What it is for.** The trial for a deploy that cannot sign anybody in: one ISO start time per browser
(`js/billing.js:160-232`). With `trialRequiresOptIn` (the default, `js/billing.js:156-158`) it starts only on a
press; with it off, any read would start it (`js/billing.js:174-185`).

```mermaid
stateDiagram-v2
  direction LR
  state "unstarted, no key" as TUnstarted
  state "running" as TRunning
  state "ended" as TEnded
  state "start in the future" as TFuture
  [*] --> TUnstarted
  TUnstarted --> TRunning : trial press, sign-in not offered
  TRunning --> TEnded : freeTrialDays pass, no timer
  TRunning --> TFuture : clock set back over 5 min
  TFuture --> TRunning : clock passes the start
  TRunning --> TUnstarted : site data cleared
  TEnded --> TUnstarted : site data cleared
  note right of TRunning
    Per browser in vt_billing_trial_started_v1.
    Not synced. Kept across sign-in and sign-out.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class TRunning,TEnded,TFuture stored
```

**Invariants.**
- One trial per browser, not per person.
- Where sign-in is offered the account's trial counts and this clock does not (`js/app.js:8682-8685`). Broken: the
  Pro dialog still starts this clock on a deploy with accounts when the sign-in probe has not answered
  (SM-BIL-09).

**Talks to, and the copy it can disagree with.** `headerPlanState()` reads it as `trialLocal`
(`js/app.js:8667`). Nothing links it to the account's `trial_used_at` (`workers/entitlements/src/grants.js:544-584`),
so the two trials can disagree on one screen (SM-BIL-09). Another tab's header keeps what it last drew.

### B4. Checkout round trip

**What it is for.** The path from a plan card to a licence: refuse or redirect (`js/billing.js:638-709`), come back
with `?billing=success` and a provider id (`js/billing.js:815-851`), claim the licence (`:741-775`), and link the
checkout to the signed-in account (`js/app.js:11780-11792`).

```mermaid
stateDiagram-v2
  state "dialog open" as CDialog
  state "refused, toast" as CRefused
  state "redirecting, intent saved" as CRedirect
  state "at the provider" as CAway
  state "cancel return" as CCancel
  state "success with no id" as CNoId
  [*] --> CDialog
  CDialog --> CRefused : press, a refusal applies
  CRefused --> CDialog : toast, dialog stays
  CRefused --> [*] : sign-in asked, dialog closes
  CDialog --> CRedirect : press, link and no refusal
  CRedirect --> CAway : location set
  CAway --> CCancel : cancel return
  CAway --> CNoId : success return, no id
  CAway --> ReturnPage : success return with an id
  state ReturnPage {
    state "claim polling, up to 17.5 s" as CPoll
    state "licensed" as CLicensed
    state "gave up, still pending" as CGaveUp
    state "terminal, unclaimed" as CTerminal
    state "superseded" as CSuper
    state "stopped, no licence kept" as CStopped
    [*] --> CPoll
    CPoll --> CLicensed : claim 200
    CPoll --> CGaveUp : 5 answers 202 or offline
    CPoll --> CTerminal : claim 403 or 404
    CGaveUp --> CPoll : next load resumes
    CGaveUp --> CSuper : next load, a licence verifies
    CTerminal --> CPoll : Comprobar mi pago
    CPoll --> CStopped : Salir here, or another tab's Salir drops the record
    CPoll --> CPoll : a refusal here or followed, record kept, claim goes on
    CStopped --> [*] : record gone with the sign-out, toast says this browser stopped waiting
    --
    state "link pending, kept per browser" as CLinkAsk
    state "linked to the account" as CLinked
    state "link dropped" as CLinkDrop
    [*] --> CLinkAsk
    CLinkAsk --> CLinked : link 200 with the account
    CLinkAsk --> CLinkAsk : 202, 401, 429, 5xx or offline, tried again at 4, 12, 30 and 90 s, on each load and sign-in
    CLinkAsk --> CLinkDrop : 400, 404 or 409, or a week old
  }
  note right of CRedirect
    The intent is per tab (sessionStorage).
    Pending, unclaimed and the pending link are per browser.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class CRedirect,CLicensed,CGaveUp,CTerminal,CSuper,CLinkAsk,CLinked stored
```

**Invariants.**
- The return URL proves nothing; only a signed licence grants Pro (`js/billing.js:898-901`).
- The intent saved at checkout outranks the URL's plan and provider (`js/billing.js:882-896`).
- A purchase made while signed in ends linked to the account. Holds in the browser since VG-83 (2026-11-21): only a 200
  with `ok` is a link, and the reference is kept in `vt_pending_links_v2` (up to four, a week each, the legacy
  `vt_pending_link_v1` merged in) and sent again until the worker links it or refuses it for good
  (`js/account.js:60-93`, `:934-975`, `:1148-1179`). Mercado Pago's binding at the worker is still open (SM-BIL-01).

**Talks to, and the copy it can disagree with.** Creem, Mercado Pago and Stripe, `POST /v1/claim`,
`POST /v1/me/link`, and `GET /v1/health` for the rails. The intent is per tab, so a provider that returns in a new
tab or another browser (Mercado Pago's app on a phone) falls back to the URL's plan or `pro_monthly`, and to the
URL's provider, `checkout_id` (Creem) or the region's rail (`js/billing.js:883-886`). Signed out on return, the
claim still works anonymously and the link fails silently (`js/app.js:11789-11791`). A second tab sees the pending
record, then the receipt as unverified (SM-BIL-06). After the sign-in refusal nothing resumes the checkout
(SM-BIL-11). A claim stopped by a sign-out, here or in a tab this one follows, keeps nothing, and the page says this
browser stopped waiting for the payment and to sign in again with the account that paid (`pricing.toast.verifyStopped`,
`claimToast`, `js/app.js:12701-12725`, QA-91). A refused session, here or in another tab, stops no claim: the claim goes
on and its licence is kept for the buyer (VG-88, QA-94; QA-91 stopped it in a tab that followed the refusal).

### B5. Plan view

**What it is for.** One reading of what the learner holds, shared by the header button, the home card's tag, the
Pro dialog's status line and the plan cards (`js/app.js:8616-8670`, `:9944`, `:9961`). The account's reading wins
while signed in and backed by a verified licence; otherwise the browser reads its own entitlement.

```mermaid
stateDiagram-v2
  state pick <<choice>>
  state "canceled" as VCanceled
  state "trialAccount" as VTrialAccount
  state "gift" as VGift
  state "paid, maybe pastDue" as VPaidAccount
  state "trialLocal" as VTrialLocal
  state "paid, browser reading" as VPaidBrowser
  state "free" as VFree
  state "Confirmando tu pago" as LVerifying
  state "Pago aún sin confirmar" as LUnverified
  state "Tu prueba terminó" as LEnded
  state "Plan gratis" as LFree
  [*] --> pick
  pick --> VCanceled : account says canceled
  pick --> VTrialAccount : account source trial
  pick --> VGift : account source gift or comp
  pick --> VPaidAccount : account says paid
  pick --> VTrialLocal : no account reading, local trial
  pick --> VPaidBrowser : no account reading, licence verifies
  pick --> VFree : nothing held
  VFree --> LVerifying : record pending
  VFree --> LUnverified : unclaimed, or a receipt alone
  VFree --> LEnded : receipt expired, or trial spent
  VFree --> LFree : otherwise
  note right of VPaidBrowser
    Derived per tab on each redraw.
    Trial, gift and canceled licences
    land here and read as renewing.
  end note
```

**Invariants.**
- The header, the home tag, the dialog line and the cards agree, because they call one function
  (`js/app.js:8616-8621`).
- The account panel agrees with them. Broken: its line reads `/v1/me` first (`js/app.js:10479-10480`), so it says
  "Plan gratis" or "Se renueva el…" while the dialog says "Pago aún sin confirmar" or "Prueba · 7 días"
  (SM-BIL-07, SM-BIL-09).
- A plan that ends is redrawn when it ends. Broken: there is no timer; a lapsed licence or an ended browser trial
  keeps its label until the next billing or account emit, or until the dialog opens (`js/app.js:11758-11762`,
  `:11611-11620`).

**Talks to, and the copy it can disagree with.** `VTBilling.getEntitlement()`, `VTAccount.getState()` and the remembered
plan `vt_account_plan_v1`, which is dropped at its own `periodEnd` (`js/account.js:258-272`). It disagrees with the
account panel as above, with the signed claims it ignores (SM-BIL-08), and with another tab's writes until it hears
them: the licence (QA-85) and the remembered plan (QA-95) are followed on the storage event, a browser trial is not
([shell.md](shell.md) SM-SHL-04).

### B6. Pro dialog, rail and price

**What it is for.** The dialog that sells Pro: open and close (`js/app.js:10210-10239`, `:11825-11844`), the rail it
sells on (`js/app.js:10168-10172`, `:10189-10201`), the price each card shows (`js/app.js:10006-10026`,
`js/billing.js:981-992`), and whether checkout is live at all (`js/app.js:8589-8597`).

```mermaid
stateDiagram-v2
  state "closed" as DClosed
  [*] --> DClosed
  DClosed --> Open : Pro button, value card, export
  Open --> DClosed : close, backdrop or Escape
  Open --> DClosed : sign-in required, panel opens
  state Open {
    state "pre-launch, Aún no disponible" as DPre
    state "live" as DLive
    [*] --> DPre : no live link, or no key
    [*] --> DLive : links, worker and key set
    --
    state "region's own rail" as DOwn
    state "rail the buyer chose" as DChosen
    state "first rail that can sell" as DFirst
    [*] --> DOwn
    DOwn --> DChosen : rail button
    DOwn --> DFirst : own rail cannot sell
    DChosen --> DFirst : chosen rail stops selling
    --
    state "rails unknown" as DRailsUnknown
    state "rails known" as DRailsKnown
    state "rails probe failed" as DRailsFailed
    [*] --> DRailsUnknown
    DRailsUnknown --> DRailsKnown : /v1/health answers
    DRailsUnknown --> DRailsFailed : error, or no answer in 6 s
    DRailsFailed --> DRailsUnknown : next open asks again
  }
```

The rail lives in module memory per tab and survives closing the dialog (`js/app.js:8918`); the rails answer is kept for
the page once it lands (`js/account.js:446-466`); the region is guessed again from the time zone and language on every
render (`js/billing.js:80-111`). The cards are priced for the visitor's region on the region's own rail and for "WW" on
any other (`js/app.js:10157-10159`).

**Invariants.**
- Pre-launch exactly when billing health is not ok and the QA unlock is off (`js/app.js:8589-8597`,
  `js/billing.js:538-540`).
- The price on the card is the price the chosen rail charges (VG-85). Broken: on Mercado Pago outside Peru
  (SM-BIL-04), and in the region label of every market whose currency `formatPrice` cannot print (SM-BIL-05).
- A failed rails probe never stops a sale: an unknown rail is not a "no" (`js/billing.js:700-707`).

**Talks to, and the copy it can disagree with.** `VTBilling.startCheckout`, `VTAccount.ensureRails`,
`ensureMethods` and `startTrial`. The worker's own reading of the visitor's country (`/v1/geo`, used by B7) is not
used for prices, so the dialog's region can disagree with the region gate's.

### B7. Region consent gate

**What it is for.** Whether statistics may leave the browser where asking first is required: a verdict from the
clock and language, confirmed by the worker's `/v1/geo`, and the visitor's stored answer (`js/region-gate.js:472-542`,
`:788-803`). It reads the worker URL from the billing config and is otherwise independent of billing.

```mermaid
stateDiagram-v2
  state "non_eu" as GNonEu
  state "pending, asking /v1/geo" as GPending
  state "eu, unanswered" as GAsk
  state "eu, granted" as GYes
  state "eu, denied" as GNo
  [*] --> GNonEu : automated, or not European-looking
  [*] --> GYes : European-looking, yes stored
  [*] --> GNo : European-looking, no stored
  [*] --> GPending : European-looking, no answer
  GPending --> GNonEu : worker says no need to ask
  GPending --> GNonEu : route missing, clock clearly outside
  GPending --> GAsk : worker says ask, or unplaced
  GPending --> GAsk : 2.5 s timeout or error
  GAsk --> GYes : Accept
  GAsk --> GNo : Reject
  GYes --> GPending : answer over 183 days old, next load
  GNo --> GPending : answer over 183 days old, next load
  note right of GAsk
    Verdict and bar are per tab, in memory.
    The answer is per browser in vt_eu_consent_v1.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class GYes,GNo stored
```

**Invariants.**
- Nothing statistical leaves the browser while `blockedReason()` is not empty (`js/region-gate.js:390-400`).
- A refusal lasts as long as a consent, 183 days (`js/region-gate.js:62`, `:368`).

**Talks to, and the copy it can disagree with.** `GET /v1/geo`, `js/analytics.js` and `js/experiments.js`.
`consent()` reads storage on every call (`js/region-gate.js:376-378`), so a second tab's blocking follows an answer
given elsewhere, but its bar has no listener and stays up; a press there overwrites the first answer.

## Worker machines

### P1. Webhook inbox

**What it is for.** Each verified provider event is applied at most once, together with its marker, inside one
ledger transaction (`workers/entitlements/src/index.js:253-273`, `:323-344`, `store.js:188-250`). A 500 asks the
provider to retry; a 200 tells it to stop.

```mermaid
stateDiagram-v2
  state "rejected, 400" as WRejected
  state "verified, unseen" as WUnseen
  state "in transaction, attempt k" as WTx
  state "applied, 200" as WApplied
  state "duplicate, 200" as WDuplicate
  state "acknowledged unapplied, 200" as WAcked
  state "refused, retry asked, 500" as WRefused
  state "rolled back, 500 and alarm" as WRolledBack
  state "marker expired" as WExpired
  [*] --> WRejected : bad or missing signature
  [*] --> WUnseen : signature holds
  WUnseen --> WTx : runLedgerTransaction
  WTx --> WDuplicate : marker already there
  WTx --> WAcked : not handled, or refused for a day
  WTx --> WApplied : effect and marker commit
  WTx --> WRefused : unknown licence, or MP read failed
  WTx --> WTx : read set changed, attempt up to 4
  WTx --> WRolledBack : work threw, or 4 conflicts
  WRefused --> WTx : provider retries
  WRolledBack --> WTx : provider retries
  WApplied --> WExpired : 30 days, swept
  WExpired --> WUnseen : same id delivered again
  note right of WApplied
    Per provider event id, in D1 ledger_kv.
    Stripe retries 3 days, Creem 24 h,
    Mercado Pago without end.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class WApplied,WDuplicate,WAcked,WRefused,WRolledBack stored
```

**Invariants.**
- Under D1 the marker commits with its effect or not at all (`index.js:313-316`, `ledger.js:312-334`).
- Only work after the signature check can raise the `webhook_failed` alarm (`index.js:237-244`); a bad signature
  is a 400 with a log line and no alarm (`index.js:263-266`).
- The only outside call inside a transaction is Mercado Pago's API read, which is idempotent and is repeated on
  each attempt (`index.js:416-442`).
- A 500 comes either from a committed transaction (refused, retry asked) or from a rolled-back one; only the second
  sets the alarm (`index.js:300-308`).

**Talks to, and the copy it can disagree with.** P2, P3 and P8, and the providers' retry schedules. A Creem resend
from the dashboard is a new event id with a new `created_at`, which the marker cannot recognise and the clock
believes (SM-PAY-02, SM-PAY-03). A KV-only build deployed beside the D1 build writes keys the D1 build never reads.

### P2. Ledger transaction

**What it is for.** Optimistic concurrency over D1: a unit of work reads with versions, buffers its writes, and
commits in one batch only if nothing it read has changed; otherwise it runs again on fresh reads
(`workers/entitlements/src/ledger.js:208-334`, `:372-390`).

```mermaid
stateDiagram-v2
  state "reading" as XReading
  state "writes buffered" as XBuffered
  state "validating" as XValidating
  state "committed" as XCommitted
  state "conflicted" as XConflicted
  state "backing off" as XBackoff
  state "exhausted, LedgerConflictError" as XExhausted
  state "threw, nothing written" as XThrew
  [*] --> XReading
  XReading --> XReading : get, whole licence family
  XReading --> XBuffered : put or delete
  XBuffered --> XBuffered : more reads and writes
  XReading --> XCommitted : no writes to send
  XBuffered --> XValidating : work returns
  XValidating --> XCommitted : every read version unchanged
  XValidating --> XConflicted : a read key changed
  XConflicted --> XBackoff : attempt under 4
  XBackoff --> XReading : run the work again
  XConflicted --> XExhausted : fourth conflict
  XReading --> XThrew : work throws
  XBuffered --> XThrew : work throws
  note right of XReading
    Per webhook request, in worker memory.
    Only committed rows reach D1.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class XCommitted stored
```

**Invariants.**
- Each committed write takes the transaction's random id as its version (`ledger.js:219`, `:327`), so a delete and
  rewrite is never mistaken for the copy read.
- An expired row reads and validates as absent.
- Reads come from the D1 primary, so `/v1/claim` and `/v1/license` see a committed webhook at once.
- Two webhooks for one licence behave as if run one after the other, in commit order, not provider order (VG-99,
  VG-100).

**Talks to, and the copy it can disagree with.** P1, P3 and P9. A KV-only deployment skips all of it and keeps the
lost-update windows described at `store.js:19-64`; rolling back to a build from before the ledger hides every D1
write.

### P3. Licence record

**What it is for.** One JSON record per licence, `lic:<id>`, built from the providers' events, and the access answer
read from it: `isAwaitingPayment` (202), `isTokenIssuable` (200), `isSuspended` (402), and 403 for the rest
(`workers/entitlements/src/license.js:361-516`, `index.js:182-199`).

```mermaid
stateDiagram-v2
  state "absent, 404" as EAbsent
  state "pending, 202" as EPending
  state "active, period running, 200" as EActive
  state "active, no period, 200" as ENoPeriod
  state "past_due, period running, 200" as EPastDue
  state "suspended, 402" as ESuspended
  state "payment failed, nothing paid, 402" as EFailed
  state "canceled, period running, 200" as ECanceled
  state "period over, 403" as EOver
  state "reversed, period capped" as EReversed
  state "ended, no later event applies" as EEnded
  [*] --> EAbsent
  EAbsent --> EPending : first event, money not in
  EAbsent --> EActive : first event, paid
  EAbsent --> ENoPeriod : event names no period
  EPending --> EActive : payment arrives
  EActive --> EPastDue : Stripe invoice.payment_failed
  EPastDue --> EActive : paid
  EActive --> ESuspended : unpaid, paused or unlisted price
  ESuspended --> EActive : paid or resumed
  EActive --> EFailed : delayed payment failed
  EFailed --> EActive : any paid update
  EActive --> ECanceled : canceled, paid period kept
  EActive --> EOver : period ends with no payment
  ECanceled --> EOver : period ends
  EActive --> EReversed : full refund or chargeback
  EReversed --> EActive : a later charge pays
  EActive --> EPending : MP one-off in_mediation
  EActive --> EEnded : Stripe deleted, Creem expired
  EPastDue --> EEnded : Stripe deleted, Creem expired
  EOver --> EEnded : Creem expiry, day after
  EEnded --> EEnded : every later event refused
  note right of EEnded
    One record per licence in D1 ledger_kv lic:id.
    An ended record keeps a paid period (200)
    until it runs out, then answers 403.
    Every device reads it on its next request.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class EPending,EActive,ENoPeriod,EPastDue,ESuspended,EFailed,ECanceled,EOver,EReversed,EEnded stored
```

**Invariants.**
- `paid` is one-way: once true it never goes back (`store.js:1228-1248`).
- `endedAt` is one-way: no later event changes an ended record's state (`store.js:1591-1602`).
- A period named by an invoice or a Creem subscription event can only lengthen access (`store.js:2261-2263`).
- Money given back ends the period it paid for, applied last (`store.js:1212-1215`, `:677-706`).
- 402 means a later payment can bring access back; 403 means nothing can, and the browser forgets the licence
  (`license.js:407-443`, `js/license.js:346-350`). Broken on Creem: a renewal in its retry window answers 403
  (SM-PAY-04), and an expiry is treated as the end (SM-PAY-01).

**Talks to, and the copy it can disagree with.** P1, P2, P5 and P7, and the browser's `js/license.js` and
`js/billing.js`. It disagrees with the provider's own state when an event is ignored (Creem `subscription.past_due`
and `scheduled_cancel`, `creem.js:62-75`), mis-mapped (SM-PAY-06), or dated by the delivery rather than the change
(SM-PAY-02). Records written before newer fields existed (`paid`, `periodPaymentEnd`, `reversedPaymentId`) take the
documented fallbacks.

### P4. Stale-event clock

**What it is for.** `record.occurredAt` orders state events, so a delayed or retried delivery cannot undo a newer
one (`store.js:1357-1444`, `:1984-1986`). Stripe dates an event by `event.created` (`stripe.js:1038`), Creem by the
envelope's `created_at` (`creem.js:688`), and Mercado Pago by the resource's `date_last_updated`, or a subscription
charge by its approval date (`mercadopago.js:502-504`, `:584-586`).

```mermaid
stateDiagram-v2
  direction LR
  state "no clock" as KNone
  state "clock at t" as KClock
  [*] --> KNone
  KNone --> KClock : first dated state event
  KNone --> KNone : timeless event
  KClock --> KClock : newer, or wins the tie, status applied
  KClock --> KClock : older, only plan and paid floors
  KClock --> KClock : timeless, applied, clock kept
  note right of KClock
    Per licence, lic:id.occurredAt in D1.
    Refunds, disputes and silent charges
    carry no time and never move it.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class KClock stored
```

**Invariants.**
- In a same-second tie an ending (canceled or suspended) beats active or past_due, and nothing goes back to pending
  (`store.js:1385-1443`).
- Every ordering decision assumes the time says when the provider's state changed. Broken for a Creem dashboard
  resend, which carries the time of the resend (SM-PAY-02, SM-PAY-03).

**Talks to, and the copy it can disagree with.** P3 only. PR #56 (VG-99, merged) took Stripe and Creem refunds and
disputes off the clock (`stripe.js:1050-1056`, `creem.js:691-695`) and dated a Mercado Pago subscription charge by its
approval, never later than its last edit (`mercadopago.js:535-586`). Before that, a refund moved the clock and a
status change made before it but delivered after it was refused.

### P5. Claim and link indexes

**What it is for.** The way back from a checkout: the webhook files the licence id under the checkout or payment id
(`claim:`, 90 days), the payment (`pay:`, 400 days) and the subscription (`sub:`, no expiry)
(`store.js:564-569`), `/v1/claim` reads it (`index.js:515-542`), and `/v1/me/link` binds the licence to one account
(`api.js:715-759`, `grants.js:776-801`).

```mermaid
stateDiagram-v2
  state ClaimIndex {
    state "no index yet, 202" as INone
    state "indexed" as IIndexed
    state "throttled, 429" as IThrottled
    state "index expired, 202 for ever" as IExpired
    [*] --> INone
    INone --> IIndexed : webhook commits with a claim id
    INone --> IThrottled : MP payment number, bucket spent
    IThrottled --> INone : bucket refills
    IIndexed --> IExpired : 90 days pass
  }
  state LicenseLink {
    state "not linked" as KUnlinked
    state "linked to this account" as KHere
    state "linked elsewhere, 409" as KElsewhere
    [*] --> KUnlinked
    KUnlinked --> KHere : /v1/me/link, first account
    KUnlinked --> KElsewhere : another account linked first
  }
  note right of ClaimIndex
    Indexed answers follow the record (P3).
    Indexes in D1 ledger_kv, links in D1
    license_links, one account per licence.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class IIndexed,IExpired,KHere,KElsewhere stored
```

**Invariants.**
- A licence is linked to at most one account (`license_links` primary key, `schema.js:136-141`).
- The worker never removes a link.
- A checkout id is a bearer key: anyone who sends it gets the token and the licence id (`index.js:515-542`). That
  makes the export leak SM-BIL-02 a takeover path.

**Talks to, and the copy it can disagree with.** P3, P7, `js/app.js` `linkReturnedCheckout` and the browser's claim
retry. The comment at `api.js:745` says the browser retries a 202 link "same as /v1/claim"; it does not
(SM-BIL-01). Two tabs returning from one checkout link idempotently (`grants.js:788-800`).

### P6. Grants

**What it is for.** Access that no payment bought: the account trial, a gift and a comp, each a row in `grants`
(`grants.js:274-279`, `:317-348`), with one trial per account (`grants.js:544-584`) and gift codes with a use limit
(`grants.js:677-758`).

```mermaid
stateDiagram-v2
  state Grant {
    state "scheduled, no route makes one" as GScheduled
    state "active" as GActive
    state "expired" as GExpired
    state "revoked" as GRevoked
    [*] --> GActive : created, starts now
    GScheduled --> GActive : starts_at passes
    GActive --> GExpired : ends_at passes
    GActive --> GRevoked : admin revoke, first wins
  }
  state Trial {
    state "trial unused" as TrUnused
    state "trial used" as TrUsed
    [*] --> TrUnused
    TrUnused --> TrUsed : POST /v1/me/trial
  }
  state GiftCode {
    state "live" as CLive
    state "exhausted" as CExhausted
    state "revoked" as CRevoked
    state "expired" as CExpired
    [*] --> CLive
    CLive --> CLive : redeemed, uses left
    CLive --> CExhausted : last use redeemed
    CLive --> CRevoked : admin revoke
    CLive --> CExpired : expires_at passes
  }
  note right of Trial
    Per account, D1 grants, accounts,
    gift_codes, gift_redemptions.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class GActive,GExpired,GRevoked,GScheduled,TrUsed,CExhausted,CRevoked,CExpired stored
```

**Invariants.**
- Revoking a trial grant never gives the trial back: `trial_used_at` is one-way (`grants.js:544-584`).
- Grants overlap rather than add up (docs/33).
- A redemption is one batch, allowed only while the code is unrevoked with uses left, and once per account
  (`grants.js:677-758`).

**Talks to, and the copy it can disagree with.** P7. A revoked grant keeps working in a browser until its current
token expires, up to 72 hours. The browser trial (B3) is a second trial store this machine never hears of
(SM-BIL-09).

### P7. Account resolution

**What it is for.** For an account, the longest-running access that is issuable now, signed into the `/v1/me` token
with its `source` and the rail that charges (`grants.js:833-913`, `api.js:172-210`).

```mermaid
stateDiagram-v2
  direction LR
  state resolve <<choice>>
  state "free, token null" as AFree
  state "paid wins" as APaid
  state "grant wins" as AGrant
  [*] --> resolve
  resolve --> AFree : nothing issuable
  resolve --> APaid : a linked paid record runs longest
  resolve --> AGrant : an active grant runs longest
  note right of APaid
    Computed per request, never stored.
    A paid record with no period end
    outranks every grant.
  end note
```

**Invariants.**
- Only issuable records count; a 402 and a 403 record are both "free" here.
- The token's `provider` claim names who charges, even under a grant (VG-66).

**Talks to, and the copy it can disagree with.** P3, P6, `js/account.js` `adopt()` and the admin page's account
lookup. A sign-out on one device does not touch it; every signed-in device re-resolves on its next `/v1/me`. A
second subscription bought by mistake is invisible here, because the longer one wins (SM-BIL-03).

### P8. Health flag

**What it is for.** The alarm the scheduled health ping reads: `webhook_failed` is set when verified webhook work
throws and counts as failing for an hour (`db.js:685`, `:706-718`, `:780-786`, `index.js:570-582`,
`.github/workflows/health-ping.yml`).

```mermaid
stateDiagram-v2
  state "ok" as HOk
  state "failing, flag under an hour old" as HFailing
  state "unknown, no schema yet" as HUnknown
  state "db error" as HDbError
  state "kv error" as HKvError
  state "sweep_failed written, not read" as HSweep
  [*] --> HUnknown
  HUnknown --> HOk : schema created
  HOk --> HFailing : verified webhook work throws
  HFailing --> HFailing : another failure
  HFailing --> HOk : an hour with no failure
  HOk --> HDbError : SELECT 1 fails
  HDbError --> HOk : D1 answers again
  HOk --> HKvError : KV read fails
  HKvError --> HOk : KV answers again
  HOk --> HSweep : daily sweep fails a table
  note right of HFailing
    Per deployment, D1 health_flags,
    or KV for a day when D1 refuses.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class HFailing,HSweep stored
```

**Invariants.** The probe only reads. Only `webhook_failed` is read (`index.js:578`).

**Talks to, and the copy it can disagree with.** The health-ping workflow. A failing sweep sets `sweep_failed`
(`db.js:671`), which no probe reads, so `/v1/health?probe=1` says ok while the cron run is marked failed.

### P9. Daily sweep

**What it is for.** Deletes expired rows once a day, each table on its own, in at most three chunks of 5,000 rows
(`index.js:872-883`, `db.js:569-578`, `:618-675`).

```mermaid
stateDiagram-v2
  direction LR
  state "idle" as SIdle
  state "sweeping a table" as SSweeping
  state "done" as SDone
  state "unfinished, backlog kept" as SUnfinished
  state "failed after the rest" as SFailed
  [*] --> SIdle
  SIdle --> SSweeping : cron, schema ensured
  SSweeping --> SSweeping : next chunk or next table
  SSweeping --> SDone : no expired rows left
  SSweeping --> SUnfinished : 3 chunks and rows remain
  SSweeping --> SFailed : a table threw
  SDone --> SIdle : next day
  SUnfinished --> SIdle : next day
  SFailed --> SIdle : next day
  note right of SSweeping
    Per deployment. Licence records and
    tombstones never expire.
  end note
```

**Invariants.** Licence records and tombstones never expire. A KV copy of a swept key has already expired, because
it carried the same lifetime and was written earlier.

**Talks to, and the copy it can disagree with.** P2 and P8. Nothing reconciles the ledger with the providers: a
webhook lost for good (Creem stops after 24 hours) is never repaired by this job or any other.

## Issues found

Statuses are read on branch `claude/project-thread-0x2uc3`. "Verified" comes from the independent verifier's
verdicts; where it corrected a scenario or a severity, the correction is used here. The button the code comments
call "Ya pagué" reads "Comprobar mi pago" (`index.html:1443`, `js/i18n.js:264`).

| ID | Severity | What goes wrong | Root cause (file:line) | Status | Verified |
| --- | --- | --- | --- | --- | --- |
| SM-BIL-01 (F1, as corrected) | high | A signed-in buyer whose webhook arrives after the return page's one link call has the licence they held cleared on that page, and ends Free while being charged; the subscription is never tied to the account. | `js/account.js:712-715` (a 202 adopted as a `/v1/me` answer), `:321`, `:336-340`, `js/app.js:11780-11792` (one call), `workers/entitlements/src/api.js:744-747` | Fixed 2026-11-21 (VG-83) for Creem at the worker and on every rail in the browser (a 202 is not a link; the reference is kept in `vt_pending_links_v2` and retried); Mercado Pago's binding at the worker still open | Verified (reproduced), in the F1 verdict |
| SM-BIL-02 (F8) | medium | The exported progress file holds the checkout id; whoever gets the file can claim the paid licence and, if the payer is not linked yet, link it to their own account. | `js/billing.js:1106`, `:334-335`, `:758`; `workers/entitlements/src/index.js:515-542` | Being fixed on PR #54 | Verified (reproduced) |
| SM-BIL-03 (F9) | medium | A monthly subscriber is offered "Suscribirse" on the yearly card (and the reverse), which starts a second subscription that renews beside the first. | `js/app.js:10068-10069`, `js/billing.js:671-709` | Open (follow-up; latent until checkout links are pasted) | Verified (reproduced) |
| SM-BIL-04 (F7) | medium | On the Mercado Pago rail outside Peru the cards show "$7.99" while the Mercado Pago Perú plan charges S/ 19.90; with only Mercado Pago live, every visitor outside Peru is put on it. | `js/app.js:10157-10159`, `:10168-10172`, `js/billing-config.js:250-268` | Fixed in PR #54 (open); the residual is an open follow-up | Verified (reproduced) |
| SM-BIL-05 (F6) | medium | The dialog says "Tu región: México · MXN" over "$7.99" in US dollars, and the same for GB, CA, BR, AR, CL, CO, AU, PH and IN; a "$" next to a peso code reads as pesos. | `js/app.js:9939`, `js/billing.js:981-992` | Open (follow-up, the label residual after PR #54) | Verified (reproduced) |
| SM-BIL-06 (F4) | medium | A tab opened before the purchase never sees it: it moves from "Confirmando tu pago…" to "Pago aún sin confirmar" and keeps offering "Suscribirse". Before QA-95 the same happened for a trial or gift taken in another tab. | `js/license.js:46` (no listener), `js/app.js:9698`, `:9718`, `js/billing.js:316-318` | Licence half partly fixed in the follow-up to PR #59: a licence another tab stores is taken up at once (`js/license.js`, storage listener); the open checkout dialog's own wait is not re-tested. Sign-out half Fixed in PR #59 (QA-76). Plan half fixed in PR #66 (QA-95): another tab's `vt_account_plan_v1` is followed for this tab's session | Verified for the licence (tests/node/license-follow.test.mjs; mutants SY67 to SY69 and SY78 to SY83) and for the plan (tests/plan-follow.spec.js, tests/node/sync-cross-tab.test.mjs; mutants SY110 to SY115) |
| SM-BIL-07 (F3) | medium | Once a licence bought in this browser is gone (an open tab past 72 hours, a refund, a lapsed plan), the dialog says "Pago aún sin confirmar", then "Tu prueba terminó" to someone who never trialled, while the account panel says something else. | `js/billing.js:747-760`, `:388-409`, `js/app.js:10118-10127` | Open (pre-existing, to fix before any payment rail opens) | Verified (reproduced) |
| SM-BIL-08 (F5) | medium | Signed out with a licence still stored, an account trial, a gift or a cancelled plan reads "Pro · activo · se renueva el …", and the monthly card reads "Plan actual". | `js/app.js:8668`, `js/billing.js:319-336` | Open (follow-up) | Verified (reproduced) |
| SM-BIL-09 (F13) | medium | On a deploy with accounts, a trial press before the sign-in probe answers (or with the worker unreachable) starts the browser trial; after signing in the header says "Prueba" and the panel "Plan gratis", and a second trial is granted later. | `js/app.js:11652-11662`, `:8830-8833`, `:8682-8685` | Open (follow-up) | Verified (reproduced); severity raised from low |
| SM-BIL-10 (F14) | low | A refused claim is announced as "Seguimos reintentando" though nothing retries, and an unclaimed record keeps "Pago aún sin confirmar" and "Comprobar mi pago" for ever, a press that can never succeed. | `js/app.js:11800`, `:11630`, `:11635`, `js/billing.js:762-767`, `:796-801` | Being fixed on PR #54 | Verified (reproduced) |
| SM-BIL-11 | low | Asked to sign in before paying, the learner signs in and is not brought back to the plan they pressed; they must reopen Pro and press it again. | `js/app.js:9976-9981`, `js/billing.js:684-687` | Open | Not yet verified |
| SM-BIL-12 (F1, as reported) | low | A pending purchase is marked "superseded" without a claim whenever any licence (a trial, a gift, an older plan) verifies. | `js/billing.js:790-793` | Open (follow-up) | Refuted: not a defect of its own; the outcome is the same without it, and the loss comes from SM-BIL-01 (VG-83) |
| SM-BIL-13 (RT4-MRG-1) | low | A follower tab of the app sends a second link for a purchase another tab's claim stored. Since main's PR #69 a paid licence that lands after the account answered is linked at once, on every billing change; a tab that follows the stored licence (QA-85) hears that change too, and sends its own `/v1/me/link` for that licence while the claiming tab sends one: two requests for one purchase, and the worker answers the second `already_linked_here`. Nothing is lost or linked to another account. | `js/account.js:505-516` (`linkLicenceThatLanded`), `:519-525` (`watchLandedLicences`, every billing change), `:490-494` (`linkHeldLicence`; `linkAsking` dedupes within one tab only), `workers/entitlements/src/grants.js:800` | Open (low; left open at the merge of main into PR #66, QA-95) | Not yet verified |
| SM-PAY-01 (F2) | high | A Creem subscriber whose card is retried after a failed renewal is charged every month and has no Pro on any device: the daily expiry notice ends the licence for good. | `workers/entitlements/src/creem.js:473`, `:485-487`, `store.js:1591-1602`, `:1978-1983` | Fixed in PR #54 (open) | Verified (reproduced) |
| SM-PAY-02 (F11) | medium | An operator who resends a lost Creem event from the dashboard, as docs/43 says to, can suspend a paying, resumed subscriber until the next renewal. | `workers/entitlements/src/creem.js:688`, `store.js:1357-1444` | Open (follow-up) | Verified (reproduced) |
| SM-PAY-03 (F12) | medium | A resent Creem `checkout.completed` dates the charge at the resend: it gives unpaid access, or makes a later refund of month one end month two. | `workers/entitlements/src/creem.js:709-713`, `store.js:2261-2263`, `:2279-2282` | Open (follow-up) | Verified (reproduced) |
| SM-PAY-04 (F10) | medium | During a Creem card retry the licence answers 403, so a browser with no account deletes its licence id and never gets Pro back after the retry pays; Stripe gives the same customer a past-due grace. | `workers/entitlements/src/license.js:501-516`, `creem.js:62-75`, `js/license.js:346-349` | Fixed in PR #54 (open) | Verified (reproduced) |
| SM-PAY-05 (F15) | low | The operator follows VG-51 and cancels a refunded Stripe subscription at once, and the refunded month stays Pro; the admin page has no way to end a paid licence. | `workers/entitlements/src/stripe.js:326-334`, `:609`, `store.js:2292-2310`, `api.js:1302-1336` | Open (follow-up) | Verified (reproduced) |
| SM-PAY-06 (F16) | low | A Mercado Pago one-off pass whose buyer opens a dispute answers 202 "pending", so the page waits as if the money had never arrived. | `workers/entitlements/src/mercadopago.js:315`, `license.js:393-405` | Open (follow-up) | Not yet verified |
| SM-PAY-07 (F17) | low | Registry numbers collide across branches: PR #54 adds VG-98 and VG-99, which main already uses, so a reference to either is ambiguous. | `docs/VALUE-GAP-REGISTRY.md:105-106` | Fixed in PR #54 (open); PR #56's rows were renumbered at its merge (VG-99 to VG-103) | Not yet verified |

Registry rows on these machines that the table does not repeat: VG-99 (Fixed by PR #56, see P4), and VG-100,
VG-101, VG-102 and VG-103, which PR #56's review recorded and which are all Open on this branch
(`docs/VALUE-GAP-REGISTRY.md:107-110`). They are not fixed by PR #56: VG-100 (a subscription cancelled while past due
keeps the unpaid period when the cancellation is processed first), VG-101 (the guide's erasure and backup steps miss
`ledger_kv`), VG-102 (a same-second pause and cancel answers 402) and VG-103 (a charge still asserts the
subscription's status).

**SM-BIL-01. A late webhook on the return page loses the purchase (F1, as corrected).** The verifier's full-stack
run (real worker, real `account.js`) showed the loss does not need the "superseded" write:
1. Ana is signed in on her account trial and buys Creem monthly. The webhook lands after the return page's claim
   window of about 17.5 seconds (`js/license.js:43`, `:290-305`).
2. The return page asks `/v1/me/link` once (`js/app.js:11780-11792`); the worker answers 202 pending
   (`workers/entitlements/src/api.js:744-747`).
3. `request()` reports any 2xx as ok (`js/account.js:321`), so `linkCheckout` adopts the body `{ok:false}` as a
   `/v1/me` answer (`js/account.js:712-715`). `adopt()` finds no token and clears the licence, the trial's included,
   and the remembered plan (`js/account.js:330-343`).
4. On the next load nothing is held, the pending claim is retried and succeeds, and the paid token is stored
   (`js/billing.js:784-804`). The account refresh then asks `/v1/me`, which has nothing linked, and adopts the
   trial's token over the paid one (`js/account.js:636-648`).
5. When the trial ends `/v1/me` answers `token: null` and the licence is cleared. Ana is Free while Creem charges
   her, and no paid record is linked to her account.

Suggested fix (VG-83 and the verifier): bind the purchase to the account at checkout (Creem `request_id`, Stripe
`client_reference_id`, Mercado Pago `external_reference`) and link inside the webhook; the inventory notes PR #54
does this for Creem. In the client, adopt a link answer only on 200 with `ok`, link by `licenseId` after a
successful claim, retry the link on each load while a record is pending, and retire the shortcut at
`js/billing.js:790-793`. Test: link 202, claim 202 then 200 on the next load, `/v1/me` `token: null` after the
trial; the browser must end Pro and linked. Trade-off: binding at checkout needs a checkout made per buyer, or a
link that carries our account id, on every rail, which is more worker code than a fixed product link; the client
retries cost one request per load while a purchase is unlinked.

**SM-BIL-02. The progress export carries the claim key (F8).**
1. A signed-in buyer returns from checkout; the claim succeeds and the receipt keeps `sessionId`, the Creem
   `checkout_id`, Stripe `session_id` or Mercado Pago `preapproval_id` (`js/billing.js:748-760`).
2. They press "Exportar progreso". One click writes `vocal-studio-progress-<day>.json` and a coach summary whose
   last line says to share it with the coach (`js/app.js:11729-11749`). The JSON holds `entitlement.sessionId` and
   `entitlement.raw.sessionId` (`js/billing.js:334-335`, `:1106`).
3. Whoever receives the files posts that id to `/v1/claim`, which needs no authentication, and gets a token and the
   licence id (`workers/entitlements/src/index.js:515-542`). From then on `/v1/license` refreshes it with no
   account. The payer cannot rotate the licence id, which is derived from the subscription id.
4. If the payer's link was dropped (SM-BIL-01), the holder can link the subscription to their own account, and the
   payer's link then answers 409 `already_linked` (`workers/entitlements/src/grants.js:795-798`).

The claim index lives 90 days on Stripe and Creem (`store.js:74`); every Mercado Pago preapproval webhook writes it
again. Fix (being made on PR #54): export a short allow-list (`tier`, `plan`, `source`, `pro`, `status`,
`licenseStatus`, `expiresAt`) instead of the live entitlement object, which also covers records already on users'
devices; optionally drop `sessionId` from the receipt once claimed. Trade-off: the export no longer helps support
find a purchase, so a buyer asking for help has to read the id from the provider's receipt; keeping `sessionId` in
pending and unclaimed records keeps "Comprobar mi pago" working.

**SM-BIL-03. A second subscription is sold to a subscriber (F9).**
1. Once checkout links are pasted (ST-01), a signed-in learner pays `pro_monthly` on Creem or Mercado Pago.
2. In the Pro dialog the monthly card says "Plan actual" and the yearly card "Suscribirse"
   (`js/app.js:10068-10069`).
3. Pressing it passes `checkoutRefusal`, which never looks at a live licence (`js/billing.js:671-709`), and opens
   the yearly product link. Paying creates a second subscription and a second licence.
4. Both renew. `/v1/me` shows the longer one (`grants.js:833-913`) and nothing says the monthly one still charges.
   The same holds for yearly to monthly and for a past-due subscriber. Today the cards read "Aún no disponible"
   (`js/app.js:10056`), so nobody can reach it yet.

Suggested fix: while a paid recurring plan is held, the other card explains how to switch on that rail and is
disabled; under it, `checkoutRefusal` refuses a new checkout over a live paid licence that is not cancelled (a
token with no `source`, or `source` paid), so trial and gift holders still pass. Trade-off: a learner who wants to
switch has to cancel on the rail first, until a rail's own switch route (Creem's upgrade endpoint) is wired; the
gift-over-paid case needs the `paid` list from `/v1/me`, which `js/account.js` drops today.

**SM-BIL-04. Mercado Pago charges soles where the card shows dollars (F7).**
1. Following docs/34, only the Mercado Pago Perú links are pasted.
2. An en-US visitor opens Pro. `choosePricingRail` takes the first rail that can sell, Mercado Pago
   (`js/app.js:10168-10172`), and `priceRegionFor` prices any rail other than the region's own as "WW"
   (`js/app.js:10157-10159`). The line reads "United States · USD" and the card "$7.99".
3. The press opens the Mercado Pago Perú preapproval plan, which charges S/ 19.90.
4. Visitors in Argentina, Chile and Colombia, whose own rail is Mercado Pago (`js/billing-config.js:250-268`), see
   "$7.99" beside "ARS", "CLP" or "COP" in either launch order. Verifier's correction: unlisted Spanish locales
   (es-EC, es-419) are sent to "Perú · PEN" (`js/billing.js:106`) and are shown the S/ 19.90 they are charged; their
   problem is the wrong region label, not the price.

Status: fixed on PR #54 (open), with residuals left as follow-ups. The verifier's suggested shape: price Mercado Pago
in soles whoever pays (a `chargeRegion` in the provider config), move AR, CL and CO to Creem until they have their
own Mercado Pago account, and do not default onto Mercado Pago outside its markets. Trade-off: a visitor outside
Peru then sees a price in a currency they do not use, or no rail until Creem is live.

**SM-BIL-05. The region label names a currency the price is not in (F6).**
1. A visitor whose browser says es-MX or America/Mexico_City opens Pro (also GB, CA, BR, AR, CL, CO, AU, PH, IN).
2. The line reads "Tu región: México · MXN" from the market table (`js/app.js:9939`), while the card prints "$7.99"
   from `formatPrice`, which prints only PEN, EUR and USD (`js/billing.js:981-992`).
3. A Mexican, Chilean, Colombian or Argentine reads "$" as their peso sign, about a twentieth of the charge; a
   Canadian or Australian reads it as their own dollar, about a third below it. Verifier's correction: this shows
   today, before launch, as soon as the dialog opens.

Suggested fix: take the label's currency from what `formatPrice` printed (one `shownCurrency` helper used by both),
and print USD as "US$" outside the US. Test: MX must not say "MXN" unless the card is in MXN, with PE, ES and US as
controls. Trade-off: the label then says "USD" to people who hoped for their own currency, which is honest but may
cost some conversion until local prices exist.

**SM-BIL-06. A tab opened before the purchase never sees it (F4).**
1. Tab B is open, signed in and free; its licence has `verified = null` and state `none`.
2. Tab A returns from checkout, claims and adopts: it writes `vt_license_v1` and the receipt in `vt_billing_v1`
   (`js/license.js:257-274`, `js/billing.js:748-760`).
3. Tab B hears nothing. `js/license.js` has no listener, `RECORD_KEY` skips these keys (`js/app.js:9698`), and the
   catch-up asks `/v1/me` only when no account is known (`js/app.js:9718`).
4. B's dialog reads "Confirmando tu pago…" while A waits, then "Pago aún sin confirmar"; its header says "Probar Pro"
   and its monthly card "Suscribirse", which starts a second subscription once links are live. A page restored from the
   back-forward cache behaves the same. Before QA-95 the same happened for a trial started or a gift redeemed in tab A:
   B kept offering the trial, and its press answered "Ya usaste tu prueba gratis"; with the licence followed (QA-85) and
   the plan not, B's header called the trial "Pro · activo" over a panel that said "Plan gratis".

Status: the sign-out half is fixed: tab B follows a sign-out in A in memory (QA-76, QA-85), and its `license.js` drops
the claims when `vt_license_v1` is removed. Since QA-88 that holds for a sign-out on `admin.html` or `guide.html` too,
whose `forget()` removes the key itself; a refused session leaves a paid licence no account brought (QA-95). The licence
half is fixed (QA-85, QA-88) as the verifier suggested: `storage` re-reads `vt_license_v1`, verifies with no network
call and handles removal; the same token is left alone, an old token is asked about at most once a minute per tab, and a
late refresh answer is dropped. The plan half is fixed (QA-95): `storage` on `vt_account_plan_v1` replaces the tab's
entitlement and remembered plan with what is stored, or nothing held when it is gone, and marks a trial used, in memory
with no request and no sync round of its own (`followStoredPlan`, `js/account.js:1526-1531`; `js/sync.js:2002-2005`); a
tab writes the record only while storage holds its own session. Still open: `pageshow` with `persisted` re-reads the
licence and the plan only when the session moved, and `billingRails` and `grants` stay at the tab's own last answer.
Suggested fix (verifier): in `js/license.js`, re-read `vt_license_v1` on `storage` and on `pageshow` with `persisted`,
verify only, with no network call, and handle removal; in `js/account.js`, drop `lastPlan` on a storage event for
`vt_account_plan_v1`. Do not call a refresh from these events: two tabs would answer each other's writes (389 `/v1/me`
calls in the verifier's run with a skewed clock). Trade-off: every write costs one signature check in each other tab,
and a revocation still reaches the tabs only when one of them asks the worker.

**SM-BIL-07. A licence gone, a receipt misread (F3).**
1. A claim succeeds and `claimLicense` writes the receipt once, with `expiresAt` set to the period end at claim time
   (`js/billing.js:747-760`).
2. The licence then goes: (a) the tab stays open past the 72-hour token and nothing refreshes it (SM-ACC-05); (b) a
   refund or chargeback, after which `/v1/me` or `/v1/license` clears the token (`js/account.js:336-340`,
   `js/license.js:342-350`); or (c) a cancelled plan's period runs out.
3. `getEntitlement` finds no claims and reads the receipt as a payment being verified, or as expired once its first
   period end has passed (`js/billing.js:388-409`). The dialog says "Pago aún sin confirmar", then "Tu prueba
   terminó · estás en el plan gratis" (`js/app.js:10118-10127`, `js/i18n.js:244`), the header "Probar Pro". Signed
   in, the account panel says "Plan gratis" in (b), or still "Pro · se renueva el…" in (a). Because `expiresAt`
   never moves with renewals, anyone who renewed once sees "Tu prueba terminó" the moment the licence ends.

Access is right in (b) and (c); only the words are wrong, and they stay until the record is replaced. Case (a) is
repaired by a reload. Suggested fix (verifier): fix it where the record is read: in `getEntitlement`, a receipt
whose licence is gone reads as "ended" (or "pending" while the licence is still being checked), and the dialog gets
a paid-ended line such as "Tu acceso Pro terminó"; keep "Tu prueba terminó" for a spent trial. For (a), re-check the
licence on `visibilitychange` near `exp`. Trade-off: a new string in two languages; fixing the reader rather than
the writer also corrects the receipts already in buyers' browsers, with no migration.

**SM-BIL-08. The browser's own reading ignores the signed source (F5).**
1. Signed in, a learner holds an account trial, a gift or a cancelled paid plan. `/v1/me` signs `source` and
   `status` into the token (`workers/entitlements/src/api.js:198`, `:205-207`) and the labels are right.
2. They reach "signed out, licence stored": a load after the session's local 90-day expiry (SM-ACC-01), or SM-ACC-08's
   trial-start race. (Before QA-88, a sign-out on `admin.html`, which loads no `license.js`, led here too; before QA-91,
   so did a purchase claim running in a tab that followed a sign-out made in another, and the app's next load after
   Salir on `admin.html` with a purchase still waiting for its licence.)
3. `headerPlanState` falls to `browserPlanState`, which reads only `past_due` (`js/app.js:8664-8670`), and the
   licence branch drops `claims.source` (`js/billing.js:319-336`). Header "Pro · activo", dialog "Pro activo · se
   renueva el <fecha>", monthly card "Plan actual". A trial is described as a renewing subscription, and so is a
   cancelled plan, until its period end, because `/v1/license` keeps re-signing it.

Suggested fix (verifier, run on the repro): copy `claims.source` into the entitlement as a new field and send a
licence-backed browser reading through `accountPlanState`, so one interpreter reads canceled, trial, gift and paid;
correct the comments at `js/app.js:8635-8645` and `js/account.js:24-34`, whose premise (the token cannot say which
kind of access it is) is no longer true. The root state is SM-ACC-01. Trade-off: a token without `source` (from
`/v1/claim`, or an older worker) is read as paid, which is what such a token is.

**SM-BIL-09. A browser trial on a deploy with accounts (F13).**
1. On a deploy with accounts, a visitor presses the trial button in the Pro dialog before `/v1/auth/methods`
   answers within 1.2 seconds, or while the worker is unreachable (`js/app.js:11652-11662`).
2. `accountSignIn().offered` is false in both cases (`js/app.js:10534`), so the browser trial starts; whether the
   visitor is signed in is not checked.
3. After signing in, the header says "Prueba · 7 días" and the dialog "Prueba Pro activa", while the account panel
   says "Plan gratis" and offers "Empezar 7 días gratis" (`js/app.js:10852-10861`).
4. After the browser trial ends, `trialSpent()` ignores it (`js/app.js:8682-8684`) and the account trial is offered
   and granted: two trials. Blocking the worker host and clearing site data repeats the browser trial without
   limit, which is the hole VG-18 records as closed.

Suggested fix (verifier, tried both ways): fall back to the browser trial only when the worker answered and offers
no usable sign-in; while it is still asking or unreachable, send the press to the account path with a "could not
reach the server, try again" toast; use one helper for the button and the press so they cannot disagree. Update
VG-18 to name the remaining case. Trade-off: on a slow or blocked network the press no longer starts a trial at once,
so some visitors who would have trialled locally see "try again" instead.

**SM-PAY-01. A Creem expiry ends a subscription that is still being retried (F2).**
1. A Creem monthly subscriber's period runs from day 0 to day 31.
2. On day 31 the renewal is declined; `subscription.past_due` is not handled (`creem.js:62-75`, `:673-674`).
3. On day 32 Creem's daily check sends `subscription.expired`. `mapSubscription` marks it terminal and maps it to
   canceled (`creem.js:473`, `:485-487`), and `applyCurrentState` writes `endedAt` (`store.js:1978-1983`).
4. On day 34 Creem's retry charges the card. `subscription.paid` is refused because the record has ended
   (`store.js:1591-1602`). The claim on day 40 answers 403, and so does every later renewal. The order does not
   matter: an expiry delivered after the successful retry still ends the record and refuses the next renewal.

Fix (on PR #54, open): only `subscription.canceled` ends a Creem subscription, and an expiry whose snapshot is
active or past due maps to past due and answers 402 in the retry window. Verifier's correction: the test that pins
the wrong rule is `workers/entitlements/test/split-creem.test.mjs:150-164`, not
`workers/entitlements/test/creem.test.mjs:426-434`. No migration is needed while no
live Creem sale exists (VG-97). Trade-off: a subscription Creem will never charge again stays 402 rather than 403
until Creem sends `canceled`, so a browser with no account keeps a licence id that buys nothing for a while.

**SM-PAY-02. A Creem dashboard resend overrides newer state (F11).**
1. Day 0: checkout and `subscription.paid`.
2. Day 10: `subscription.paused` fails all five automatic attempts (a worker outage is enough), and Creem stops
   after 24 hours.
3. Day 12: `subscription.active`, the resume, is applied; the claim answers 200.
4. Day 13: the operator follows docs/43 §2.1 and resends the paused event. Creem sends it with a new id and a new
   `created_at`, day 13. `stampCreemUpdate` dates it by the envelope (`creem.js:688`); `isStaleUpdate` sees day 13
   after day 12 (`store.js:1357-1444`), so the record becomes suspended.
5. The claim answers 402 until the next renewal. Resending the pause and the resume in reverse order leaves a
   paying customer suspended. The repo's resend test resends with the original times
   (`workers/entitlements/test/resend-idempotent.test.mjs:77`, `:90`), so it stays green on this defect.

Suggested fix (verifier, run on a copy with the full suite passing): date Creem status events by the subscription
object's own `updated_at`, which a resend keeps, with `created_at` only as a fallback; leave reversals as they are;
rewrite the resend test with a later `created_at`. Until then docs/43 should say to resend only a subscription's
latest failed event, or oldest first. Trade-off: it trusts a field Creem documents less precisely than the
envelope; reading the subscription from Creem's API on each event would be sturdier but adds a call, a key and a way
to fail.

**SM-PAY-03. A resent Creem checkout counts a period from the resend (F12).**
1. Day 0: `checkout.completed` fails all its attempts while `subscription.paid` (period to day 31) lands. The
   buyer's claim by checkout id answers 202, which is why the operator resends the checkout.
2. With the repo fixture's shape (no period in the nested subscription), a resend on day 20 carries `created_at`
   day 20; `periodEndFromCharge` falls back to it (`creem.js:709-713`) and a plan interval is counted from it
   (`store.js:2279-2282`). Access runs to day 51, twenty days unpaid.
3. With Creem's documented shape (a nested `current_period_end_date`) and a resend on day 40, after the day-31
   renewal landed: a checkout's period is not a floor, so it replaces the newer one (`store.js:2261-2263`).
   `periodEnd` becomes day 71 and the period's payment id flips to month one. A refund of month one then ends
   access on day 41, although month two paid to day 62; a refund of month two leaves access on to day 71.

Suggested fix (verifier, run on a copy with the full suite passing): take a checkout's charge time from its order
(`order.created_at` or `last_transaction_date`), never from the envelope, and mark a checkout's period as a floor;
the first change alone locks a paid customer out in case 3. Add both resend cases to
`workers/entitlements/test/resend-idempotent.test.mjs`. Trade-off: a checkout that carries neither time counts from the object's own
`created_at`, which can be slightly earlier than the charge.

**SM-PAY-04. Creem's retry window answers 403 (F10).**
1. Day 0: a return claimed while signed out stores a Creem licence id; Pro is on.
2. Day 31: the renewal fails; `subscription.past_due` answers 200 `unhandled_event_type`.
3. Day 31.5, a page load: the token expired with the period, `refresh()` posts `/v1/license` and gets 403, because
   `isSuspended` has no case for a Creem subscription its provider is still retrying (`license.js:428-443`). The
   browser deletes the licence id (`js/license.js:346-349`).
4. Day 34: the retry pays and the record would answer 200, but the browser has nothing left to ask with. Stripe gives
   the same customer 200 past due until day 62.

Verifier's correction: Pro being off from day 31 to day 34 is the documented no-grace policy (docs/40 §3.1); the
defects are the lost licence id and the difference between rails, and checkout now needs sign-in, which limits the
anonymous case. Fix (on PR #54, open): answer 402 for a Creem subscription in its retry window, so the browser keeps
the id, and handle `subscription.past_due` and `scheduled_cancel`. Trade-off: until Creem sends `canceled`, a dead
subscription answers 402 and the browser keeps asking.

## Useless or contradictory states

Browser:

- **Licence `idle`** exists only between parsing and the first line of `init()` (`js/license.js:48`, `:459-460`).
  Never seen after load. Harmless.
- **Licence `checking` after a claim gives up** (`js/license.js:306-308`) says a check runs when none does. Nobody
  sees it: the resume was already attempted at load, and `getEntitlement` gives the same answer for a pending
  record. Harmless today, misleading to the next reader of the code.
- **Token on disk, not in memory** (`hasToken` true with state `none`) contradicts the stored copy. Since QA-85 it lasts
  only from another tab's write to the storage event that checks the token (`js/license.js:579-584`). Harmless.
- **Record `superseded`** (`js/billing.js:792`) is terminal, written without an emit, and read only as "not
  pending", so the dialog falls to free (`js/billing.js:422-429`). It says a licence landed while the worker may hold
  an unlinked paid subscription. Latent today (SM-BIL-12); retiring it costs nothing.
- **Record field `claimReason`** (`js/billing.js:765`) is written and never read, so "the payment was refused" and
  "gave up after seven days" read alike. Harmless as data; it is the missing distinction in SM-BIL-10.
- **Record `unclaimed`** never leaves without a press and never expires (`js/billing.js:762-767`, `:796-801`); with a
  terminal reason, the press can never succeed. Not harmless (SM-BIL-10).
- **Receipt `active`** says active after the licence is gone, against the licence and the account. Not harmless
  (SM-BIL-07).
- **Legacy `active` with source `checkout_return`** from older builds, or from a deploy with verification off, reads
  as unverified and then expired for ever under verification (`js/billing.js:388-409`). Harmless for access, wrong
  words.
- **Record field `verified`** is read only when verification is off (`js/billing.js:366`). Harmless.
- **Trial start in the future** is neither running nor startable, and the press answers "used"
  (`js/billing.js:204-207`, `:221`) until the clock passes the start. Rare and harmless.
- **Checkout intent left after a cancel** (`js/billing.js:823-826`) is overwritten by the next checkout
  (`js/billing.js:646`) and read only on a success return. Harmless.
- **`trialLocal` drawn after the trial ended** stays on the header until a redraw, while every Pro gate reads the
  clock on each call (`js/billing.js:214-223`). Harmless for access, wrong label; same root as SM-ACC-05.
- **Consent bar still up in a second tab** after an answer in another tab: that tab's blocking already follows the
  stored answer (`js/region-gate.js:376-378`). Harmless; a press there replaces the answer, which is still the
  visitor's own.
- **Rails probe "failed"** (`js/account.js:452-465`) never stops a sale, by design (`js/billing.js:700-707`).
  Harmless.

Worker:

- **Grant `scheduled`** (`starts_at` later than now): no route passes `startsAt` (`grants.js:331`; callers
  `api.js:1087`, `grants.js:561`, `:708`), so only SQL or a clock set back reaches it. Harmless.
- **Licence `active` with no period** is issuable for ever, one 72-hour token at a time (`license.js:373-380`), until
  another event arrives. With Creem's 24-hour retry limit and no reconciliation job, a lost cancellation keeps Pro
  on. Rare (Creem active with no period, Mercado Pago authorized with no next charge date), not harmless.
- **Licence `pending` after Mercado Pago mediation** means "money not in yet" everywhere else (`workers/entitlements/README.md:856-858`).
  Harmless for access, wrong words (SM-PAY-06).
- **Licence ended by a Creem expiry** says over while Creem keeps charging. Not harmless (SM-PAY-01).
- **Licence `active` while Creem says past due or scheduled to cancel**: the two events are not handled
  (`creem.js:62-75`). Not harmless (SM-PAY-04).
- **"Refused, retry asked"** answers 500 from a committed transaction, the same code a rolled-back one gives; only
  the second sets the alarm (`index.js:300-308`, `:237-244`). Contradictory for whoever reads the provider dashboard,
  harmless for the data.
- **Claim index expired** after 90 days (`store.js:74`, `:568`) answers 202 "pending" for ever for that checkout id,
  so "Comprobar mi pago" on an old unclaimed record says "Seguimos reintentando". Harmless for access.
- **`sweep_failed` health flag** (`db.js:581`, `:671`) is written and never read by the probe (`index.js:578`); only
  the failed cron run shows it. Harmless while somebody watches the cron dashboard.
- **Ledger `exhausted`** is reachable in principle, but 120 concurrent deliveries in the inventory's run exhausted
  nothing and raised no alarm. Harmless in practice.
- **Webhook marker expired** after 30 days lets a captured Creem body, whose signature has no timestamp
  (`creem.js:23-30`), be processed again. It keeps its original `created_at`, so it is stale against every later
  event and buys no time. Harmless while ordering reads the body's own time (see SM-PAY-02's fix).
