# Accounts, sessions and progress sync

This part of the app keeps track of who is signed in, what that account may use, and which practice belongs to which
account on which device. It keeps that in four layers, and most defects below are two layers disagreeing. Each tab holds
in memory the session token and the last `/v1/me` answer (`js/account.js:104`, `:128`), the verified licence
(`js/license.js:48-50`) and the sync scheduler with its list of unsent profiles (`js/sync.js:76-115`). The staff login
lives in sessionStorage as `vt_auth_session_v1` (`js/auth.js:9`), so it is per tab. The browser profile, shared by every
tab, holds the localStorage keys `vt_account_session_v1`, `vt_account_plan_v1` and `vt_pro_paid_first_v1`
(`js/account.js:23`, `:40`, `:59`), `vt_license_v1` (`js/license.js:24`), `vt_profiles_v1` and the per-profile practice
keys (`js/storage.js:8-25`; a profile other than the main one keeps each as `vt_prof_<id>_<key>`, `js/storage.js:145`),
`vt_sync_rev_v1`, `vt_sync_owner_v1`, `vt_sync_aside_v1` and `vt_sync_handover_v1` (`js/sync.js:18-40`), and the
recordings in IndexedDB `vt_recordings_db` with their `asideFor` mark (`js/storage.js:30`, `:773`). The worker keeps,
per account, the D1 tables `sessions`, `login_codes`, `progress` and `rate_limits`
(`workers/entitlements/src/schema.js:72`, `:84`, `:161`, `:171`), and reads a paid licence by its id from the KV
namespace `ENTITLEMENTS` or the D1 ledger (`workers/entitlements/src/index.js:591-605`,
`workers/entitlements/src/ledger.js:183-186`). Checked on 2026-11-26 against branch `claude/project-thread-0x2uc3`,
which is main plus the open PR #59; every line number below is that branch's. Every citation in this paragraph is of
commit `7e09247` (2026-12-01), checked again on 2026-12-07, and so are the citations QA-98 corrected below.

In the diagrams, blue states are written to storage (localStorage, IndexedDB, D1 or KV) and white states are held
in memory only. A note in each diagram says whether its states are kept per tab, per browser, per account or per
device.

| Machine | Files | Where its state lives | What it decides |
| --- | --- | --- | --- |
| [A1. Account session](#a1-account-session) | `js/account.js`, `js/app.js`, `js/admin.js`, worker `accounts.js` | tab memory, `vt_account_session_v1`, D1 `sessions` | Whether this tab is signed in, and as whom |
| [A2. Snapshot and the `/v1/me` refresh](#a2-snapshot-and-the-v1me-refresh) | `js/account.js` | tab memory | What the tab believes the account holds |
| [A3. Remembered plan label](#a3-remembered-plan-label) | `js/account.js`, `js/app.js` | `vt_account_plan_v1`, tab memory | How the header words Pro before `/v1/me` answers, and what the account panel reads after another tab's answer |
| [A4. Sign-in methods and Google script](#a4-sign-in-methods-and-google-script) | `js/account.js`, `js/app.js` | page memory | Which sign-in the signed-out panel offers |
| [A5. Email code sign-in](#a5-email-code-sign-in) | `js/app.js`, `js/account.js`, worker `api.js`, `accounts.js` | tab DOM, D1 `login_codes` | Which step of the code sign-in is on screen, and which code works |
| [A6. Google sign-in button](#a6-google-sign-in-button) | `js/account.js`, `js/app.js`, `js/admin.js` | page memory, Google's iframe | Whether a Google sign-in can start and how it ended |
| [A7. Signed licence](#a7-signed-licence) | `js/license.js`, `js/account.js`, `js/billing.js`, worker `index.js` | tab memory, `vt_license_v1`, KV | Whether Pro is unlocked in this tab |
| [A8. Staff session](#a8-staff-session) | `js/auth.js`, `js/app.js` | `vt_auth_session_v1` in sessionStorage | Whether the internal QA login is on |
| [A9. Admin page gate](#a9-admin-page-gate) | `js/admin.js`, `admin.html`, `js/account.js` | page memory, `body[data-gate]` | Whether the owner's tools are shown |
| [A10. First-payment latch](#a10-first-payment-latch) | `js/account.js` | `vt_pro_paid_first_v1` | Whether `pro_paid_first` has been counted for this browser |
| [S1. Sync scheduler](#s1-sync-scheduler) | `js/sync.js`, `js/app.js` | tab memory | When a read-merge-write cycle runs, and whether it retries |
| [S2. Unsent profiles](#s2-unsent-profiles) | `js/sync.js`, `js/storage.js` | tab memory | Which profiles hold changes the account has not had |
| [S3. Closing-write base](#s3-closing-write-base) | `js/sync.js`, `js/app.js` | tab memory | What the one write a closing page gets is built on |
| [S4. Browser ownership](#s4-browser-ownership) | `js/sync.js` | `vt_sync_owner_v1` | Whose practice this browser holds, and whether to ask |
| [S5. Handover record](#s5-handover-record) | `js/sync.js` | `vt_sync_handover_v1` | From when the practice here is the newcomer's |
| [S6. Put-aside store](#s6-put-aside-store) | `js/sync.js`, `js/storage.js` | `vt_sync_aside_v1`, IndexedDB `asideFor` | What is kept here for an account that is not signed in |
| [S7. Sync's view of the session](#s7-syncs-view-of-the-session) | `js/sync.js`, `js/account.js` | tab memory (`seenToken`, `fetchingFor`) | When sync treats a change as a sign-in or a sign-out |
| [S8. Panel sync line](#s8-panel-sync-line) | `js/app.js`, `js/sync.js` | derived | What the account panel says about saving |
| [S9. Server progress row](#s9-server-progress-row) | worker `progress.js`, `api.js` | D1 `progress` | Which write wins for one profile of one account |
| [S10. Profile list and active profile](#s10-profile-list-and-active-profile) | `js/storage.js`, `js/app.js` | `vt_profiles_v1` | Which profile a write goes to |
| [S11. Storage with a memory fallback](#s11-storage-with-a-memory-fallback) | `js/storage.js` | page memory (`unsaved`) | What a read returns when storage refused a write |
| [S12. Day ledger merge](#s12-day-ledger-merge) | `js/practice-days.js`, `js/sync.js`, `js/storage.js` | `vt_days_v1` per profile (its key is defined in `js/storage.js`), inside the bag | How two devices' minutes for one day combine |

## Account machines

### A1. Account session

**What it is for.** The session token is the proof the worker gives for an email code or a Google ID token. It
decides whether the tab is signed in, and every account request carries it (`js/account.js:276-322`). The worker
keeps the session for a fixed 90 days from sign-in (`workers/entitlements/src/accounts.js:21`, `:250`) and can
revoke it at any time (`workers/entitlements/src/accounts.js:356-375`).

```mermaid
stateDiagram-v2
  direction LR
  state "Unconfigured, no worker URL" as Unconfigured
  state "SignedOut, key absent" as SignedOut
  state "SignedIn, account unknown" as Unverified
  state "SignedIn, account known" as Known
  state "SignedIn, dead on the server" as Dead
  [*] --> Unconfigured : no https apiBaseUrl
  [*] --> SignedOut : nothing stored, or past expiresAt
  [*] --> Unverified : token stored, GET /v1/me
  Unverified --> Known : /v1/me 200
  Unverified --> Unverified : offline, 5xx or 15 s timeout
  Unverified --> SignedOut : /v1/me 401, token still stored
  SignedOut --> Known : code or Google sign-in
  Known --> Known : signed in again, old session left live
  Known --> Dead : revoked or expired on the server
  Dead --> Dead : trial, redeem or sync gets 401
  Dead --> SignedOut : a refresh gets 401, or reload
  Known --> SignedOut : Salir, or another tab removed the key
  Dead --> SignedOut : Salir
  Known --> Unverified : another tab stored a new token
  SignedOut --> Unverified : another tab stored a token
  note right of Dead
    The token is per browser in localStorage and per tab in memory.
    Dead lives per account in D1 sessions.
    The tab still reports signedIn true.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class SignedOut,Unverified,Known,Dead stored
```

**Invariants.**
- The token in memory equals `vt_account_session_v1`. Since PR #59 this holds after every `storage` event and every
  return from the back-forward cache, because `followStoredSession` re-reads storage
  (`js/account.js:837-870`). Before it, a tab read the key once, in `init()` (`js/account.js:794`).
- `signedIn: true` means the server session is live. Broken: a session revoked or expired on the server stays
  signed in here, because only `refresh()` forgets on a 401 (`js/account.js:649-655`) and nothing calls it while the
  account is known (`js/app.js:9718`, `:10968-10974`).
- Forgetting removes only what this session wrote. PR #59 makes the 401 path compare first: `refused()` forgets when
  storage holds the refused token, or holds none while this tab holds it in memory alone (storage full, QA-88), and
  follows storage when another session is stored (`js/account.js:1544-1554`); `forget()` itself still removes whatever
  is stored, except that on a refusal it leaves a paid licence no account brought (`js/account.js:554-561`, QA-95).
- Every way out of a session removes the licence it brought, and a sign-out stops what would bring one back. On
  `admin.html` and `guide.html`, which load `account.js` without `license.js` (`admin.html:315`, `guide.html:1558`),
  `forget()` removes `vt_license_v1` itself (`forgetLicence`, `js/account.js:571-578`, QA-88), and every tab that
  follows the sign-out drops the licence on the storage event. The tab that signs out drops the purchase still waiting
  for its licence, by key (`vt_billing_v1`) on a page without `billing.js` (`forgetWaitingPurchase`,
  `js/account.js:615-635`, QA-91), and stops its own purchase claims; every other tab stops its own when it hears that
  record go (`followDroppedClaim`, `js/billing.js:1330-1336`, QA-94; QA-91 stopped them on any followed move away from
  the session, a refusal's too). A refused session (401) drops no record, so no tab stops its claim, by design, and the
  purchase still reaches its buyer (VG-88). Nor does it drop a paid licence no account brought (no `accountId`, a paid
  rail), which once its claim has landed is the purchase's only copy in the browser: `forget()` reads it from the stored
  token's payload, alike on the pages with and without `license.js` (`storedUnlinkedPurchase`, `js/account.js:596-604`,
  QA-95), and the buyer's next sign-in links it by id (`linkHeldLicence`, VG-83). A licence the account brought goes on
  a refusal as on a sign-out. Broken on the local 90-day expiry, whose branch in `readSession()` bypasses `forget()`
  (`js/account.js:221-224`). See SM-ACC-01.

**Talks to, and the copy it can disagree with.** It hands its licence token to VTLicense, tells sync through
`onChange` (`js/sync.js:1935-1952`), and serves the account panel, the admin gate and the report dialog. It can
disagree with the D1 `sessions` row (the Dead state, SM-ACC-03 and SM-SYN-08) and, for the instant between a write
and its storage event, with another tab's memory.

### A2. Snapshot and the `/v1/me` refresh

**What it is for.** The snapshot is the last `/v1/me` answer: the account id, the entitlement, the grants and the
trial arm (`js/account.js:61`, `:725-758`). The refresh asks for it once per token at a time
(`js/account.js:636-668`).

```mermaid
stateDiagram-v2
  direction LR
  state "InFlight, one token" as InFlight
  state "Adopting, licence check" as Adopting
  [*] --> Empty
  Empty --> InFlight : refresh
  Known --> InFlight : refresh, rare once known
  InFlight --> InFlight : same token joins, new token replaces
  InFlight --> Adopting : 200
  InFlight --> Empty : 401, forget
  Adopting --> Known : signature check ends, emit
  Adopting --> Empty : forget during the check
  Known --> Empty : forget, or another session followed
  note right of Adopting
    Memory only, per tab.
    A forget during the check is undone when it ends,
    and the licence is written back after sign-out.
  end note
```

**Invariants.**
- An answer about a token that has since left is dropped (holds: `js/account.js:644`).
- The snapshot and the licence belong to the current session. Broken: `adopt()` checks nothing after its await
  (`js/account.js:330-343`), and `VTLicense.adopt` writes after its own await (`js/license.js:257-273`). See SM-ACC-08.

**Talks to, and the copy it can disagree with.** VTLicense, the header and the panel. The snapshot is per tab and
is not re-read once known (`js/app.js:9718`), so it disagrees with the account on the server after a trial started
on another device (SM-ACC-09) and with the licence after the licence lapses (SM-ACC-05).

### A3. Remembered plan label

**What it is for.** A signed licence says `pro_monthly` for a trial, a gift and a payment alike. The label remembers
which kind the last `/v1/me` reported, so the header does not call a trial a subscription before the answer lands
(`js/account.js:24-35`, `:176-211`). It grants nothing.

```mermaid
stateDiagram-v2
  direction LR
  state "Held, kind of access" as Held
  state "Held with no session" as Orphaned
  [*] --> Unread
  Unread --> None : first getState, nothing valid
  Unread --> Held : first getState, record found
  None --> Held : adopt with Pro
  Held --> None : adopt without Pro, or forget
  Held --> Held : another tab stored a plan for this session
  Held --> None : another tab removed it, or it ended
  None --> Held : another tab stored a plan for this session
  Held --> Unread : another session followed
  Held --> Orphaned : session expired at load
  Orphaned --> None : period ends, or next adopt
  note right of Held
    vt_account_plan_v1 per browser.
    The tab reads it into memory at first use, and again
    on each storage event for the key while storage holds
    this tab's session.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Held,Orphaned stored
```

**Invariants.** It is used only while the licence verifies (holds: `heldAccountPlan`, `js/app.js:9041-9046`). A record
whose period ended is dropped on read (`js/account.js:264-267`). The record is the stored session's. A tab writes or
removes it only while storage holds its own session, and follows it only then (`storageHoldsMine`,
`js/account.js:248-250`; `writeLastPlan`, `:274-298`; `followStoredPlan`, `:1526-1531`, QA-95). A followed record
replaces the tab's `/v1/me` entitlement and, for a trial, marks the trial used, in memory, with no request to the worker
and no sync round of its own: the change is told as `followedPlan`, which `sync.js` leaves to the tab that stored it
(`exceptFollowedPlan`, `js/sync.js:2002-2005`, RV4-XT-1).

**Talks to, and the copy it can disagree with.** The header plan chip, and the account panel's plan line and trial
button through the entitlement it replaces. The Orphaned state disagrees with the session (none) after the local 90-day
expiry (`js/account.js:221-224`), which is harmless because the header gates it on the licence; the licence left with it
is the real fault (SM-ACC-01).

### A4. Sign-in methods and Google script

**What it is for.** The worker says which sign-ins it offers (`GET /v1/auth/methods`), and the browser says whether
it can run Google's script. The signed-out panel needs both to offer a way in (`js/account.js:366-435`, `:520-541`).

```mermaid
stateDiagram-v2
  state Methods {
    [*] --> Unasked
    Unasked --> Asking : page idle, or panel opens
    Asking --> Answered : 200 within 6 s
    Asking --> Unreachable : no answer
    Unreachable --> Asking : panel opens again
    Answered --> Asking : Intentar de nuevo
  }
  state Script {
    [*] --> ScriptUnknown
    ScriptUnknown --> Loading : Google button needed
    Loading --> Ready : script ran
    Loading --> Blocked : script refused
    Blocked --> Loading : next open
    Ready --> ScriptUnknown : Intentar de nuevo
  }
  note right of Script
    Memory only, per page.
    The panel shows one of not_configured, checking,
    unreachable, blocked, offered, no_method, signed_in.
  end note
```

**Invariants.** A superseded probe never writes over a newer answer (holds: `methodsGen`, `js/account.js:369`,
`:386`). An unreachable answer is never cached as an answer (holds: `js/account.js:427-431`, `:558`).

**Talks to, and the copy it can disagree with.** The account panel (`js/app.js:10538-10546`) and the admin gate.
Nothing is stored, so there is no second copy.

### A5. Email code sign-in

**What it is for.** Two forms in the panel ask for an address, then for the six-digit code the worker emails. The
worker keeps one live code per address, retires older ones, and burns a code after five wrong tries
(`workers/entitlements/src/accounts.js:388-470`). Production is Google-only today (`docs/40-GO-LIVE-GATE.md`, step
7), so this machine is latent.

```mermaid
stateDiagram-v2
  state EmailPanel {
    [*] --> EmailStep
    EmailStep --> Sending : Enviar código, every press
    Sending --> CodeStep : 200, even when nothing was sent
    Sending --> EmailStep : refused or offline
    CodeStep --> Verifying : Entrar, every press
    Verifying --> SignedIn : 200
    Verifying --> CodeWrong : bad_code or expired
    Verifying --> CodeBurned : too_many_attempts or no_code
    CodeWrong --> Verifying : Entrar again
    CodeBurned --> Resending : Pedir un código nuevo
    Resending --> CodeStep : 200
    CodeStep --> EmailStep : Usar otro correo
    CodeStep --> BothSteps : panel redrawn
    BothSteps --> Sending : Enviar código again
  }
  state LoginCodeRow {
    [*] --> Live
    Live --> Live : wrong code, attempts plus 1
    Live --> Consumed : right code, or a newer start
    Live --> Burned : fifth wrong try
    Live --> Expired : 15 minutes pass
  }
  note right of LoginCodeRow
    EmailPanel is per tab, in the DOM hidden flags.
    LoginCodeRow is per address in D1 login_codes.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Live,Consumed,Burned,Expired stored
```

**Invariants.**
- One live code per address (holds: one batch retires and inserts, `workers/entitlements/src/accounts.js:396-410`).
- The code the person reads is the one the worker expects. Broken by a double press, because neither submit
  handler disables anything (`js/app.js:11184-11219`). See SM-ACC-12.
- Exactly one step on screen. Broken: `paintSignInControls` un-hides the email form on every redraw
  (`js/app.js:10731`) while the code form stays shown. See SM-ACC-13.

**Talks to, and the copy it can disagree with.** `VTAccount.startEmailSignIn` and `verifyEmailCode`
(`js/account.js:484-514`). The panel's step disagrees with the `login_codes` row after a double press, and with
itself (BothSteps). Two tabs race on the same row.

### A6. Google sign-in button

**What it is for.** Google's own button is the only thing that yields an ID token, which the worker exchanges for
a session (`js/account.js:553-612`).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> NotMounted
  NotMounted --> Probing : panel opens signed out
  Probing --> Unreachable : methods probe failed
  Probing --> NotConfigured : no Google client id
  Probing --> ScriptBlocked : script refused
  Probing --> ButtonDrawn : initialize and render
  ButtonDrawn --> ButtonDrawn : redrawn, last callback wins
  ButtonDrawn --> Exchanging : Google credential
  Exchanging --> SignedIn : 200, session replaced
  Exchanging --> Failed : 401, 403, 409, 429 or offline
  Failed --> Probing : panel reopened
  Unreachable --> Probing : Intentar de nuevo
  ScriptBlocked --> Probing : Intentar de nuevo
  note right of ButtonDrawn
    Memory only, per page, plus Google iframe.
  end note
```

**Invariants.** `initialize()` runs on every render with a fresh callback, and the last one wins
(`js/account.js:575-581`). A sign-in replaces the session without revoking the one before it
(`js/account.js:608-610`).

**Talks to, and the copy it can disagree with.** Google Identity Services and `POST /v1/auth/google`. A second
sign-in leaves the earlier D1 session live for its 90 days, a copy no browser holds any more.

### A7. Signed licence

**What it is for.** Pro is unlocked only by a token whose ECDSA signature verifies (`js/license.js:212-222`,
`js/account.js:756`). The token lives 72 hours (`workers/entitlements/wrangler.toml:38`) and is renewed through the
account (`/v1/me`) or, without an account refresher, by licence id (`/v1/license`, `js/license.js:316-355`).

```mermaid
stateDiagram-v2
  direction LR
  state "idle" as LicIdle
  state "checking" as LicChecking
  state "ok, verified claims" as LicOk
  state "invalid" as LicInvalid
  state "none" as LicNone
  [*] --> LicIdle
  LicIdle --> LicChecking : stored token at parse
  LicIdle --> LicNone : nothing stored
  LicChecking --> LicOk : signature holds
  LicChecking --> LicInvalid : bad signature or no key
  LicChecking --> LicNone : claim refused
  LicChecking --> LicChecking : claim still pending
  LicOk --> LicOk : adopt a fresh token
  LicOk --> LicInvalid : getClaims after exp, no emit
  LicOk --> LicNone : clear, or licence 404 410 403
  LicInvalid --> LicOk : adopt a fresh token
  LicNone --> LicChecking : claim after a checkout
  LicNone --> LicOk : adopt from /v1/me
  LicOk --> LicOk : another tab stores the same token, nothing told
  LicOk --> LicOk : another tab stores a new token, verified then swapped
  LicOk --> LicNone : another tab clears it, told at once
  LicNone --> LicChecking : another tab stores a token
  LicChecking --> LicNone : Salir here, the claim's answer dropped
  LicChecking --> LicChecking : a sign-out followed, no licence held, the claim's answer dropped
  note right of LicOk
    State and claims are per tab in memory.
    The token is per browser in vt_license_v1.
    Paid records are in KV ENTITLEMENTS.
    A follow never asks the worker.
    An old token is asked about at most once a minute per tab.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class LicOk stored
```

**Invariants.**
- `verified` is set only while `state` is `ok`. Broken lazily: `getClaims()` drops an expired token and sets
  `invalid` with no emit (`js/license.js:365-374`), and the adopt race restores it after a `clear()` (SM-ACC-08).
- A licence brought by an account goes when the account goes, and none comes back after a sign-out. Holds for every
  sign-out and every refusal of the session held, on every page (QA-88); since QA-91 a purchase claim still running in a
  tab that follows the sign-out is stopped, and one answered during its signature check keeps nothing
  (`js/license.js:347-365`); broken by the local 90-day expiry (SM-ACC-01) and by SM-ACC-08's trial-start race. A paid
  licence no account brought stays on a refusal, not on a sign-out (QA-95).
- Only one module revalidates a token issued to an account. Broken by load order: `license.js` can post the bare
  id before `account.js` installs its refresher (`js/license.js:319`, `:423-425`, `js/account.js:818`). See SM-ACC-06.

**Talks to, and the copy it can disagree with.** `VTBilling.getEntitlement` and every Pro gate, VTAccount (adopt, clear,
setRefresher). It follows `vt_license_v1` on the `storage` event (`js/license.js:491-503`, `:581-586`): the token it
holds is left alone, a removal drops Pro at once, and another token is verified and then swapped, with the old claims
standing for the check. A follow never asks the worker, an old token is asked about at most once a minute per tab
(`js/license.js:539-545`), and a refresh answered after storage moved on is dropped (QA-85, QA-88). A purchase claim
stops when this tab signs out or follows a move away from the session it held, and its answer is checked against that
after the licence's signature check, so a stopped claim keeps and stores nothing (`js/license.js:347-370`, QA-91). A
page back from the back-forward cache re-reads it only when the session moved. It disagrees with the account snapshot
once the token lapses in a long-open tab (SM-ACC-05).

### A8. Staff session

**What it is for.** An internal QA login, shown only with `?staff` or `#staff` on a configured deploy
(`js/auth.js:78-150`).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> SignedOut
  SignedOut --> Tester : login ok, tester role
  SignedOut --> Admin : login ok, admin role
  SignedOut --> Locked : eighth wrong password
  Locked --> SignedOut : 60 s pass, or reload
  Tester --> SignedOut : Salir, or 12 h
  Admin --> SignedOut : Salir, or 12 h
  note right of Locked
    vt_auth_session_v1 in sessionStorage, per tab.
    The lock is page memory.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Tester,Admin stored
```

**Invariants.** Per tab only. The lock (`js/auth.js:10-13`, `:95-115`) is forgotten on reload, which is cosmetic,
because the password hashes ship to every browser.

**Talks to, and the copy it can disagree with.** The header and the account panel's "Salir", which signs out of
both layers (`js/app.js:11051-11053`). No second copy.

### A9. Admin page gate

**What it is for.** `admin.html` shows the owner's tools only after `/v1/me` answers and a gift-codes probe returns
200 (`js/admin.js:962-1016`).

```mermaid
stateDiagram-v2
  [*] --> checking
  checking --> unconfigured : no worker URL
  checking --> unreachable : signed out, methods failed
  checking --> signedOut : signed out, or /v1/me 401
  checking --> unreachable : no /v1/me answer in 10 s
  checking --> notAdmin : gift-codes probe 403
  checking --> admin : gift-codes probe 200
  admin --> signedOut : Salir, or a 401 for the session held now
  notAdmin --> signedOut : Salir
  unreachable --> checking : Intentar de nuevo
  signedOut --> checking : signed in with Google
  admin --> admin : a 401 for an earlier session, says so
  admin --> checking : a sign-in or sign-out in another tab followed
  note right of unreachable
    Page memory. A /v1/me answer between 10 s and 15 s
    is ignored, because admin.js redraws only for a followed session.
  end note
```

**Invariants.** The tools are visible only to the admin signed in now. Holds across tabs: `admin.js` draws the gate
again when `account.js` follows another session (QA-85, `js/admin.js:2475-2477`), and only the newest boot draws: each
takes a number checked after each wait, so one still waiting on its `/v1/me`, its probe or the sign-in methods when the
page follows draws nothing (QA-95, `bootSeq`, `js/admin.js:1020-1056`). A 401 for a request sent with an earlier session
forgets only that one and draws nothing again; the page says "No se hizo: se envió con la sesión anterior, que ya se
cerró. Vuelve a intentarlo." (QA-88, `js/admin.js:845-858`).

**Talks to, and the copy it can disagree with.** VTAccount and the admin routes. The gate disagrees with the session
after a late `/v1/me` (SM-ACC-10).

### A10. First-payment latch

**What it is for.** `pro_paid_first` is the primary metric of the trial-length test, sent once per browser the first
time a paid period is seen (`js/account.js:43-54`, `:223-242`).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Unsent
  Unsent --> Unsent : beacon not recorded, try next answer
  Unsent --> Sent : paid entitlement, beacon recorded
  note right of Sent
    vt_pro_paid_first_v1, per browser.
    Survives sign-out by design.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Sent stored
```

**Invariants.** Once per browser, not per account, consistent with the anonymous browser id. Latched on the beacon
being recorded, not on sending it (`js/account.js:236-241`).

**Talks to, and the copy it can disagree with.** `VTAnalytics.track`. No second copy.

## Sync machines

### S1. Sync scheduler

**What it is for.** It collapses a burst of writes into one read-merge-write cycle per profile, retries a failed one
with back-off, and runs one cycle at a time in a tab (`js/sync.js:1367-1543`).

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Debouncing : synced write in this tab
  Debouncing --> Debouncing : another write restarts 8 s
  RetryWaiting --> Debouncing : synced write
  Idle --> Debouncing : load signed in, or back online
  Idle --> Immediate : sign-in seen, or shown after 60 s
  Debouncing --> Running : 8 s pass, or tab hidden
  Immediate --> Running : timer 0
  RetryWaiting --> Running : 30 s, 2 min or 10 min pass
  state Running {
    [*] --> OwnerCheck
    OwnerCheck --> Reading : owner is mine
    Reading --> Merging : GET 200
    Merging --> Writing : merged bag kept here
    Writing --> Reading : 409, at most 3 tries
  }
  Running --> SettledOk : PUT 200
  Running --> SettledFailed : the cycle stops
  SettledOk --> Idle
  SettledFailed --> RetryWaiting : offline, error or conflict
  SettledFailed --> Idle : any other reason, no retry
  note right of Running
    Memory only, per tab. A second syncNow waits
    for this cycle or shares it. Nothing orders
    cycles across tabs, only the server rev check.
  end note
```

**Invariants.**
- At most one cycle in flight per tab (`js/sync.js:1427-1444`). Across tabs only the worker's compare-and-swap on
  `rev` keeps writes apart (`workers/entitlements/src/progress.js:284-285`).
- A cycle reads and writes as the token it started with and stops when that session moves (holds:
  `js/sync.js:1372`, `:1384`).
- A cycle that reads successfully always writes, even when nothing changed (`js/sync.js:1376-1385`). See SM-SYN-10.
- `too_large`, `refused`, `signed_out` and `other_owner` arm no retry (`js/sync.js:55`, `:1475`).

**Talks to, and the copy it can disagree with.** `VTAccount.request` for `GET` and `PUT /v1/me/progress`,
`VTStorage.readSyncBag` and `writeSyncBag`, and the panel through `onChange`. Two tabs each debounce their own
writes and neither knows the other's timer.

### S2. Unsent profiles

**What it is for.** It remembers which profiles hold writes the account has not taken, so a take saved just before
a profile switch is still sent (`js/sync.js:96-152`).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Clean
  Clean --> Dirty : synced write in this tab
  Refused --> Dirty : a new write ends the refusal
  Dirty --> InFlight : a cycle reads the bag
  InFlight --> Clean : PUT accepted, no write since
  InFlight --> Dirty : written since, or the cycle failed
  InFlight --> Refused : PUT 400
  Dirty --> Clean : pullOverwrite marks it pushed
  Dirty --> Forgotten : reload or close, nothing sent
  Forgotten --> [*]
  note right of Forgotten
    Memory only, per tab. The next page starts Clean,
    and the panel says saved.
  end note
```

**Invariants.** `getStatus().pending` is true exactly when this tab's memory holds a Dirty profile
(`js/sync.js:1646-1653`). It is not durable: there is no outbox (SM-SYN-06).

**Talks to, and the copy it can disagree with.** The panel's "Tu práctica más reciente aún no está en tu cuenta".
Tab A cannot see tab B's Dirty profiles, so one tab can say saved while the other says pending for the same
profile. A reload loses the set.

### S3. Closing-write base

**What it is for.** A closing page has no time to read first, so it writes on top of the revision and copy this page
last confirmed (`js/sync.js:102-106`, `:1563-1606`).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> None
  None --> Armed : PUT accepted, or pullOverwrite
  Armed --> Armed : next accepted PUT
  Armed --> Armed : pagehide, owner not mine
  Armed --> Sent : pagehide, owner mine, under 60 KB
  Sent --> Rearmed : keepalive 200, page kept
  Rearmed --> Sent : page closes again
  Armed --> None : this tab sees a token change
  Rearmed --> None : this tab sees a token change
  None --> Rearmed : late keepalive 200 after a sign-in
  note right of Rearmed
    Memory only, per tab. The answer handler has no
    session check, so a late answer arms the next
    account close with the last account rev.
  end note
```

**Invariants.** The base holds only the revision and copy of the account signed in on this page
(`js/sync.js:102-106`). Broken by a keepalive answer that lands after a sign-out and a sign-in
(`js/sync.js:1596-1603`). See SM-SYN-03. Since PR #59 the closing write runs only when `ownerState()` is mine
(`js/sync.js:1578`).

**Talks to, and the copy it can disagree with.** `PUT /v1/me/progress` with `keepalive`. The base disagrees with
the D1 `progress` row of whichever account is signed in when the page closes, and since revisions are small
per-row counters the worker cannot tell two accounts' rev 3 apart.

### S4. Browser ownership

**What it is for.** A browser is often shared. The owner record says which account last synced this browser's
practice or, while none has, which account the first change made here while signed in was made as (`ownIfNobodys`,
`js/sync.js:1236-1258`, QA-91), so the next account is asked before it is handed that practice (`js/sync.js:18-25`,
`:444-462`).

```mermaid
stateDiagram-v2
  [*] --> NoOwner
  NoOwner --> Mine : first write accepted, or a change made signed in, once /v1/me says who
  Mine --> Mine : another account, no bag practice
  Mine --> Unknown : reload or followed sign-in
  Unknown --> Mine : /v1/me says the owner is me
  Unknown --> Other : /v1/me names someone else
  Mine --> Other : another account signs in, practice here
  Other --> Mine : Añadir la práctica de este dispositivo
  Other --> Mine : Usar solo la de mi cuenta
  note right of Mine
    vt_sync_owner_v1 is one per browser.
    Mine or Other is read per tab, against
    that tab /v1/me answer.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Mine,Other,Unknown stored
```

**Invariants.**
- Nothing of another account's is merged or sent until somebody chooses (`js/sync.js:1346-1372`, and since PR #59
  the closing write, `js/sync.js:1617`). Practice made as an account is on record as that account's from the change
  (`noteChange`, `js/sync.js:121-126`, QA-91), so no sync of another account takes it unasked. Still broken for a
  change made before `/v1/me` answered, in a session that left before it did, or offline all page long: that change is
  nobody's, and the next account's sync takes it.
- The record is read fresh on every check, but interpreted against each tab's own `accountId()`
  (`js/sync.js:291-297`), so two tabs with different sessions read one record two ways.
- An owner change with no practice in the bags is silent and leaves the last owner's recordings listed
  (`js/sync.js:450`, `:1325-1327`). See SM-SYN-04.

**Talks to, and the copy it can disagree with.** `getStatus().otherOwner` and the owner question in the panel
(`js/app.js:10843`), and Tu camino's waiting flag. `ownerKept` holds the owner in page memory when storage refuses
it (`js/sync.js:308-322`), a copy that dies on reload.

### S5. Handover record

**What it is for.** When another account signs in, the record notes from when the practice here is the newcomer's,
so a newcomer who leaves without answering keeps what they did (RES-2, `js/sync.js:31-38`, `:369-379`,
`:1809-1838`).

```mermaid
stateDiagram-v2
  direction LR
  state "Recorded, owner me since tok" as Recorded
  state "Inert, owner is now me" as Inert
  [*] --> None
  None --> Recorded : sign-in seen, owner is someone else
  Recorded --> None : any tab forgets a session
  Recorded --> None : that sign-in leaves, its part aside
  Recorded --> None : the owner signs in here again
  Recorded --> Inert : Usar solo la de mi cuenta
  Inert --> None : next sign-out or sign-in
  note right of Recorded
    vt_sync_handover_v1, per browser.
    A following tab writes none since QA-85.
    On PR 59 it wrote one with no me, which
    setAsideLeaver skips (SM-SYN-01).
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Recorded,Inert stored
```

**Invariants.**
- Read only while its `owner` is still the owner on record (`js/sync.js:1819`).
- Written by the tab that saw the sign-in, for that sign-in (`tok`, `js/sync.js:357-388`). Holds since QA-85: a tab
  that follows the sign-in neither clears it nor writes it again (`js/sync.js:2011-2030`). On PR #59 it did both, the
  second time with `me: null` (SM-SYN-01).
- A sign-in on `admin.html` is not recorded, because that page has no `sync.js` (`js/sync.js:359-364`).

**Talks to, and the copy it can disagree with.** `ownerFlags().waiting`, which keeps Tu camino from writing
(`js/sync.js:477-487`). Before QA-85 the record disagreed with the acting tab's sign-in whenever a second tab rewrote
it.

### S6. Put-aside store

**What it is for.** "Usar solo la de mi cuenta" and a leaving newcomer move practice aside on this browser, under the
account it belongs to, and it comes back when that account signs in here again (`js/sync.js:25-30`, `:485-509`,
`:1730-1838`).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Empty
  Empty --> HasEntry : owner question answered, or a leaver
  HasEntry --> HasEntry : more for the same owner, merged
  HasEntry --> Restored : that owner syncs here again
  Restored --> Empty : no entry left
  Restored --> HasEntry : entries left for others
  note right of HasEntry
    vt_sync_aside_v1 and IndexedDB asideFor,
    per browser. Never expires.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class HasEntry,Restored stored
```

**Invariants.** Nothing is cleared unless the copy put aside was stored first (`js/sync.js:1775`). Restoring is a
union merge, so two tabs restoring at once is harmless (`js/sync.js:498`). An entry never expires.

**Talks to, and the copy it can disagree with.** `VTStorage.clearProfileData` and `writeSyncBag`, and the
recordings' `asideFor` mark (`js/storage.js:770-801`). A recording can be aside while the bag entry is gone, and
`restoreAside` then never gives it back, because it returns before `giveRecordingsBack` when there is no entry
(`js/sync.js:488-489`).

### S7. Sync's view of the session

**What it is for.** Sync must tell a sign-in or sign-out from any other account change, because a sign-in triggers
the handover note and an immediate read, and a sign-out triggers setting the leaver's part aside
(`js/sync.js:1933-1952`).

```mermaid
stateDiagram-v2
  [*] --> SignedOut
  SignedOut --> Fetching : sign-in here
  SignedOut --> Fetching : followed from signed out, with changes unsent, once after the quiet period
  Fetching --> Known : first round done, account known
  Fetching --> AccountUnknown : first round done, no /v1/me
  AccountUnknown --> Known : /v1/me 200
  Known --> Known : another account followed in, memory reset, no read until a change here
  Known --> SignedOut : Salir here, or followed sign-out
  Known --> Zombie : session ended on the server
  Zombie --> Zombie : progress GET or PUT 401, silent
  Zombie --> SignedOut : a refresh gets 401, or reload
  note right of Fetching
    Memory only, per tab. A sign-in made here runs
    forgetAccount and noteHandover, a sign-out made here
    forgetAccount. A followed one resets only this tab's
    memory, forgetMemory for another token, and sends
    nothing, except one sync of what this tab holds
    unsent, after following from signed out (QA-88).
  end note
```

**Invariants.** One session per browser. Since PR #59 each tab's token follows storage (`js/account.js:1411-1427`), so
this holds again for tabs of one browser, and a followed change touches only the following tab's memory (SM-SYN-01,
fixed in QA-85). The one write a following tab starts on its own is a single sync of what it holds unsent, after the
quiet period and behind the owner question (QA-88, `js/sync.js:2011-2030`). A change made there as the last account is
on record as that account's from the moment it was made (QA-91, `ownIfNobodys`; S4 names the exception), so that sync,
and every later one (the tab shown again, a new take), asks whose it is before any of it goes. A 401 from
`/v1/me/progress` still does not end the session (`js/sync.js:1267`, `:1326`, `:1571`). See SM-SYN-08.

**Talks to, and the copy it can disagree with.** `sessionToken()` and `accountId()`, Tu camino, the panel. The
Zombie state disagrees with the D1 `sessions` row.

### S8. Panel sync line

**What it is for.** The account panel's one line about saving, picked from `getStatus()` (`js/app.js:10489-10509`,
`js/sync.js:1621-1643`). The first match wins, in the order shown.

```mermaid
stateDiagram-v2
  state pick <<choice>>
  [*] --> pick
  pick --> Hidden : sync not available
  pick --> Fetching : first read after sign-in
  pick --> Syncing : a cycle is running
  pick --> RefusedLimit : refused, profile_limit
  pick --> RefusedOther : refused, another reason
  pick --> Error : any other lastError
  pick --> Pending : unsent change in this tab
  pick --> Saved : lastSyncedAt, or rev above 0
  pick --> Never : none of the above
  note right of Error
    Derived, per tab. Promises another try,
    also for too_large, which arms no retry.
  end note
```

**Invariants.** "Saved" after a reload rests on `vt_sync_rev_v1`, counted only when the owner on file is this
account (`js/sync.js:1624-1630`), and on this tab's empty unsent list. The "Error" wording promises a retry for every
`lastError` except `refused` (`js/app.js:10495-10501`).

**Talks to, and the copy it can disagree with.** `#account-sync`, the owner question and "Sincronizar ahora". Two
tabs can show "saved" and "pending" for one profile at once (S2).

### S9. Server progress row

**What it is for.** One D1 row per account and profile, written only on top of the revision the client last read
(`workers/entitlements/src/progress.js:104-310`).

```mermaid
stateDiagram-v2
  direction LR
  state "Stored at rev n" as Stored
  [*] --> Absent
  Absent --> Stored : PUT baseRev 0, under 3 rows
  Absent --> Absent : PUT baseRev above 0, 409
  Absent --> Absent : fourth profile, 400 profile_limit
  Stored --> Stored : PUT baseRev n, rev n plus 1
  Stored --> Stored : stale baseRev, 409 stored copy
  Stored --> Absent : DELETE, no client calls it
  note right of Stored
    D1 progress, per account and profile,
    shared by every device of the account.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Stored stored
```

**Invariants.**
- Optimistic locking by `baseRev` in the body, the same contract as `If-Match`
  (`workers/entitlements/src/progress.js:284-285`).
- A missing D1 `meta` counts as a successful compare-and-swap (`workers/entitlements/src/progress.js:289`), the
  opposite reading from `changedRows` that the insert uses (`:246`). See SM-SYN-15.
- The cap counts every profile id ever stored, including ones no browser lists (`:241`). See SM-SYN-07.

**Talks to, and the copy it can disagree with.** Every device's sync, and `rate_limits` (600 writes an hour per account,
the limit at `workers/entitlements/src/api.js:77`; the table is read and written by `workers/entitlements/src/db.js`).
The row disagrees with each browser's profile list, which is never synced.

### S10. Profile list and active profile

**What it is for.** Pro allows several profiles on one browser, for example for someone else at home. Every write goes
to the active one (`js/storage.js:153-163`, `:296-337`): a profile other than the main one keeps each per-profile key as
`vt_prof_<id>_<key>` (`scopedKey`, `js/storage.js:142-146`).

```mermaid
stateDiagram-v2
  direction LR
  state "Several, activeId set" as Several
  [*] --> DefaultOnly
  DefaultOnly --> Several : Pro creates a profile
  Several --> Several : another profile, up to the slots
  Several --> Switched : picker changed in any tab
  Switched --> Several : every next write goes to it
  Several --> DefaultOnly : deleteProfile, no UI calls it
  note right of Switched
    vt_profiles_v1, per browser, never synced.
    An exercise open in another tab writes here too.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class DefaultOnly,Several,Switched stored
```

**Invariants.** A profile id exists on one browser only (`js/storage.js:327-332`), while the account keeps rows for
ids no device lists. The active id is resolved at write time (`js/storage.js:154`, `:571`). See SM-SYN-11.

**Talks to, and the copy it can disagree with.** Sync rounds and the recordings' `profileId`. The list disagrees with
the account's rows (SM-SYN-07) and, for a moment, with what another tab's exercise screen shows.

### S11. Storage with a memory fallback

**What it is for.** When the origin's quota is full or storage is blocked, a write is kept in page memory so the page
goes on working, and the page says its saves will not survive a reload (`js/storage.js:50`, `:67-115`).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Persisted
  Persisted --> MemoryOnly : write throws, quota or blocked
  MemoryOnly --> Persisted : a later write works, or remove
  MemoryOnly --> MemoryOnly : clearProfileData, copy kept
  note right of MemoryOnly
    unsaved map, per page. read prefers it.
    Other tabs never see it.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Persisted stored
```

**Invariants.** `read()` prefers the memory copy (`js/storage.js:50`). Only `remove()` clears both copies
(`js/storage.js:108-115`); `clearProfileData` clears localStorage only (`js/storage.js:416-418`). See SM-SYN-13.

**Talks to, and the copy it can disagree with.** Sync's `putAside`, `setAsideLeaver` and `bringAccountDown`. The memory
copy disagrees with localStorage after a clear.

### S12. Day ledger merge

**What it is for.** Each profile's day ledger counts seconds and takes per day, and sync merges two devices' ledgers
inside the bag (`js/practice-days.js:896-936`, `js/sync.js:1171`).

```mermaid
stateDiagram-v2
  direction LR
  state "Row, sec n ex saved basics" as Row
  state "Row after merge, max per field" as Merged
  [*] --> Row
  Row --> Row : record here, sec and n grow
  Row --> Merged : sync meets the row from the other device
  Merged --> Row : next record here
  note right of Merged
    vt_days_v1 per profile, per device, and in the
    account copy. Two devices adding to one day
    between pulls keep only the larger.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Row,Merged stored
```

**Invariants.** Merging is safe to repeat (a max), which matters because each cycle merges a bag that already holds
the server's copy (`js/practice-days.js:652-664`). It is only exact when one device adds to a given day between
pulls. See SM-SYN-12. Since QA-99 the merge is a join: the same in either order, in any grouping and when repeated,
so every device settles on one ledger. A day keeps its exercise ids in id order (up to 256 since round 2, 24 before),
the longer routine of a day wins, and the rest bank is replayed from the days practised and spent rather than taken
from one side (`js/practice-days.js:859-913`). Since round 2 each counted row records the plan it was practised on,
so a rest day is banked under that plan's cap on every device; a spent day another copy shows practised is not
charged; and every copy is read through `ledgerOf`, which drops a junk day key or spent day, so an account copy
cannot spend or grow the bank. Since round 3 an older build's rows are given the plan that gives their copy's bank
back, `read()` and the replay count the same days, so a sync leaves nothing to write, and a pulled copy is cleaned
too. Since round 4 that plan is given in every copy and on every read that finds a row with none, with no mark that
it was done (a tab or a device still on 91333a0 strips every plan at its sync), and a read works the bank out as a
merge does, on its own clock (`settle`, `js/practice-days.js:187-194`), so the device shows what merging its ledger
with itself shows. `tests/node/sync-join-laws.test.mjs` checks the laws, no lost take, no minted rest and the same
view as one device over 10,000 generated triples each, for ledgers of this build and of 91333a0's frozen
`js/practice-days.js`, with clocks set back (up to seven days since round 4), ahead and flown west; since round 4
also after each of a device's own steps, with a tab of the older build syncing between them.

**Talks to, and the copy it can disagree with.** Weekly minutes, the streak and the rest bank. The day row disagrees
with the unioned takes of that day, which keep everything (Historial shows more than the loop card).

## Issues found

Statuses are read on branch `claude/project-thread-0x2uc3` (main plus the open PR #59, whose ledger rows are in
`docs/41-FORENSIC-AUDIT-2026-11-02.md`). "Verified" comes from the independent verifier's verdicts; where it
corrected a scenario or a severity, the correction is used here.

| ID | Severity | What goes wrong | Root cause (file:line) | Status | Verified |
| --- | --- | --- | --- | --- | --- |
| SM-ACC-01 | medium | After signing out on the admin page or the guide, or after the 90-day session ends, the site says "Entrar" but Pro is still on. On a shared computer the next person keeps the last person's paid Pro. | `js/account.js:352` (licence clear is optional), `js/account.js:151-153` (expiry skips `forget()`), `admin.html:315`, `guide.html:1558` (no `license.js`), `workers/entitlements/src/index.js:551-566` | Partly fixed in the follow-up to PR #59 (red team round 2, QA-88): a sign-out on `admin.html` or `guide.html` removes `vt_license_v1`, and every tab that follows drops the licence. The 90-day expiry (`js/account.js:218-221`) is Open | Verified (tests/node/sync-cross-tab.test.mjs, tests/admin-follow.spec.js, red on the old code; mutants SY75, SY86) |
| SM-ACC-02 | medium | A tab that had missed `/v1/me` signed out the account another tab had just signed in, and deleted its trial licence. | `js/account.js:346-357`, `js/account.js:649-655` | Fixed in PR #59 (QA-76) at `js/account.js:649-655` and `:861-870` | Verified (reproduced) |
| SM-ACC-03 | medium | A tab whose session ended elsewhere stays signed in, and a valid gift code is answered "Ese código fue retirado" or "Código incorrecto o vencido". | `js/account.js:276-322` (no 401 handling), `js/account.js:684`, `:698`, `js/app.js:10367`, `:10374` | Partly fixed in PR #59 (tabs of one browser follow, `js/account.js:837-870`); a refused session held in memory alone (storage full) is forgotten (QA-88, mutant SY76); a session ended on the server is Open | Verified (reproduced) |
| SM-ACC-04 | medium | Back from the admin page after signing out there, `index.html` still showed the account and Pro. | `js/account.js:867-869` (listener added), formerly no `pageshow` handler | Fixed in PR #59 (QA-76); the reload half is fixed in QA-88 and QA-91: the admin page's own sign-out removes `vt_license_v1` (`forgetLicence`) and a purchase still waiting for its licence (`forgetWaitingPurchase`) | Verified (reproduced) |
| SM-ACC-05 | medium | A tab left open for 72 hours loses Pro features while the account panel still says "Prueba gratis hasta…" or "Se renueva el…". | `js/license.js:365-374`, `:423-425`, `js/app.js:9718`, `:10479-10480` | Open (payment finding F3, to fix before any payment rail opens) | Verified (reproduced) |
| SM-ACC-06 | medium | A trial or gift holder's first visit of the day can show Free and "Probar Pro" for up to 15 s, or for the whole visit if `/v1/me` fails. | `js/license.js:319`, `:333`, `:342-344`, `:423-425`, `index.html:1478` before `:1403` | Open | Verified (reproduced) |
| SM-ACC-07 | medium | The Pro dialog says "Ya usaste tu prueba gratis en este navegador" when the press failed for any reason, offline included. | `js/app.js:11686`, `js/account.js:684` | Open | Verified (reproduced) |
| SM-ACC-08 | low | Pressing Salir while a licence is being verified, or while a trial start is answering, leaves the page signed out but Pro, with the licence stored. | `js/account.js:330-343`, `js/license.js:257-273` | Partly fixed in QA-88: Salir while the stored licence is being checked no longer leaves Pro on (`clear()` goes through `drop()`, which moves the generation counter, so the check's late answer is dropped). Open: Salir while a trial start is answering, whose answer is still adopted and stored (`VTAccount.adopt` to `VTLicense.adopt` to `keep`, with no generation or session check) | Verified (reproduced); the check half by tests/node/license-follow.test.mjs, red on the old code; mutant SY87 |
| SM-ACC-09 | low | After starting the trial on the phone, the laptop stays Free, and its trial button says "Ya usaste tu prueba gratis". | `js/account.js:674-685`, `js/app.js:9718` | Open | Verified (reproduced) |
| SM-ACC-10 | low | The admin page says the account server did not answer when it answered in 10 to 15 s, and stays there. | `js/admin.js:980-985`, `js/account.js:41` | Open | Verified (reproduced) |
| SM-ACC-11 | low | A person who lost a phone cannot end its session from the app; only the operator can, by SQL. | `js/account.js:619-630` (option exists), `js/app.js:11053`, `js/admin.js:827`, `:2298` (no caller passes it) | Open | Verified (reproduced) |
| SM-ACC-12 | low | With email sign-in on, a double press sends two codes and the first one is refused; the sixth request in an hour says "sent" and sends nothing. | `js/app.js:11184-11219`, `workers/entitlements/src/api.js:354-359` | Open (latent: email sign-in is off) | Verified (reproduced) |
| SM-ACC-13 | low | With email sign-in on, reopening the panel during the code step shows both forms, and a second "Enviar código" retires the code in the inbox. | `js/app.js:10731`, `:11153-11171` | Open (latent: email sign-in is off) | Verified (reproduced) |
| SM-ACC-14 | medium | A purchase claim running in one tab outlived Salir pressed in another: when the webhook landed it stored the paid licence on the signed-out browser, every tab was Pro, and the next person's sign-in asked the worker to link the purchase to their account. Salir on the admin page left the purchase still waiting for its licence, and the app's next load claimed it signed out and was Pro. | `js/account.js:1390-1398` (a followed sign-out stopped no claim), `js/license.js:347-356` (the sign-out was checked before the signature check), `js/account.js:534-541` (nothing dropped where `billing.js` is not loaded) | Fixed in the follow-up to PR #59 (red team round 3, QA-91; RT3-XT-1, RT3-XT-2): a tab stops its claims when another tab's sign-out drops the purchase still waiting for its licence (`js/billing.js` `followDroppedClaim`, QA-94, which replaced QA-91's stop on every followed move away from the session, a refused one's too), a claim checks the sign-out after the signature check, and the admin page's sign-out drops a purchase still waiting for its licence (`forgetWaitingPurchase`) | Verified (reproduced); tests/node/sync-cross-tab.test.mjs, tests/node/license-follow.test.mjs, tests/checkout-link-owner.spec.js, red on the old code; mutants SY89 to SY93, SY96, SY97 |
| SM-SYN-01 | medium | Bruno signs in beside a second open tab, practises without answering whose the practice is, and signs out: his take is not kept for him and reaches Ana's account when she signs in next. | `js/sync.js:1938-1942` (followed change runs the browser-wide steps), `:1662`, `:374-379`, `:1819` | Fixed in the follow-up to PR #59 (red team round 1): a tab that follows a sign-in changes only its own memory (`js/sync.js`, the `how.followed` branch) | Verified (tests/node/sync-cross-tab.test.mjs, red on the old code; mutant SY63) |
| SM-SYN-02 | medium | Two tabs held two accounts over one shared record, and each account's practice was written into the other's. | `js/account.js:794` (read once, before PR #59), `js/sync.js:1563-1606` (closing write had no owner check), `:1330` | Fixed in PR #59 (QA-76) at `js/account.js:837-870` and `js/sync.js:1578` | Verified (reproduced) |
| SM-SYN-03 | medium | A closing write answered late, after a sign-out and a new sign-in, arms the new account's closing write with the last account's revision and copy, which can overwrite it. | `js/sync.js:1595-1603` | Open (narrowed by PR #59, `js/sync.js:1578`) | Verified (reproduced) |
| SM-SYN-04 | medium | When the owner changes silently because the bags hold no practice, the previous account's saved recordings stay listed and playable for the newcomer. | `js/sync.js:431-433`, `:450`, `:1325-1327` | Open | Verified (reproduced) |
| SM-SYN-05 | medium | "Usar solo la de mi cuenta" pressed again in a second window pulled the account copy over every profile and erased a take just saved. | `js/sync.js:1799`, `:1893-1896`, `:1695-1696` | Fixed in PR #59 (QA-76) at `js/sync.js:1854-1857` and `:1962-1964`; the in-flight pull race is Open | Verified (reproduced) |
| SM-SYN-06 | medium | A take saved in a non-active profile shortly before closing is never sent after a reload, and the panel says "Progreso guardado en tu cuenta". | `js/sync.js:99-101`, `:1527` | Open | Verified (reproduced) |
| SM-SYN-07 | medium | A profile made on a second device, or recreated after site data was cleared, is refused for good with "tu cuenta ya tiene sus 3 perfiles", and old profile copies cannot be brought back. | `workers/entitlements/src/progress.js:241`, `js/storage.js:327-332` | Open | Verified (reproduced) |
| SM-SYN-08 | medium | After a session ends on the server, the tab stays signed in and its syncs fail silently; the panel says the latest practice is not in the account yet, for ever. | `js/sync.js:1228`, `:1287`, `:1532` | Partly fixed in PR #59 (a sign-out in another tab is followed); a session ended on the server is Open | Verified (reproduced) |
| SM-SYN-09 | medium | A profile too large for the account says "Lo intentaremos de nuevo", but no retry can succeed and the account copy stays frozen. | `js/app.js:10501`, `js/sync.js:55`, `:1289-1293` | Open | Verified (reproduced) |
| SM-SYN-10 | medium | Every load, sign-in and tab shown again writes a new revision even when nothing changed, which makes another device's closing write fail with 409. | `js/sync.js:1376-1385`, `js/daily-loop.js:533`, `js/practice-days.js:482` | Open | Verified (reproduced) |
| SM-SYN-11 | low | A profile switched in another tab takes this tab's next take, day credit and recording. | `js/storage.js:154`, `:571` | Open | Verified (reproduced) |
| SM-SYN-12 | low | The same day practised on two devices without a pull in between loses the smaller device's minutes and takes from the day's count. | `js/practice-days.js:484-485` | Open | Verified (reproduced) |
| SM-SYN-13 | low | With a full quota that recovers mid-page, data the quota refused survives "Usar solo la de mi cuenta" and is pushed into the next account. | `js/storage.js:416-418` | Open | Verified (reproduced) |
| SM-SYN-14 | low | A tab left open across a deploy drops a newer build's new section from the account copy and stamps it `v: 1`. | `js/sync.js:1143-1165`, `:1151` | Open | Verified (reproduced) |
| SM-SYN-15 | low | Dead code and a compare-and-swap that would report a lost write as saved on a D1 shim without `meta`. | `workers/entitlements/src/progress.js:289`, `js/sync.js:1716`, `:1864` | Open | Verified (reproduced); the claim that the `deleted` results are unreachable was refuted |
| SM-SYN-16 | low | A take saved as Ana and left unsent when she signed out before her first sync (on the admin page, which runs no sync, within the quiet period, or offline) was nobody's, so the next account's first sync of any kind (its sign-in followed, the tab shown again, a new take) sent it into that account as its own. | `js/sync.js:1215-1220` (the owner went on record only when a sync succeeded), `:2011-2030` | Fixed in the follow-up to PR #59 (red team round 3 and its review, QA-91; RT3-XT-3, CR-XT3-1): a change made signed in puts its account on record as the owner while nobody is (`ownIfNobodys`), so every sync asks whose the practice is first. Open only for a change made before `/v1/me` answered, in a session that left before it did, or offline all page long | Verified (reproduced); tests/node/sync-cross-tab.test.mjs, tests/admin-follow.spec.js, red on the old code; mutants SY94, SY95, SY98 |

**SM-ACC-01. Leaving a session leaves its licence behind.** Sign in on `index.html` with a trial or paid Pro. Then keep
using the site past the session's fixed 90-day end. (Before QA-88 two more ways led here: pressing Salir on
`admin.html`, and letting `guide.html` be the first page to meet a revoked session. Since QA-95 a refused session leads
here on purpose for one licence, on every page: a paid licence no account brought stays, signed out, until the buyer's
next sign-in links it, because a refusal is not a sign-out (VG-88).) Reload `index.html`. The header says "Entrar" and
Pro is on: `license.js` (`qa/bundles.json:43`) verifies the stored token before `account.js` (`qa/bundles.json:57`) finds no
session and so installs no refresher (`js/account.js:1434-1445`). A trial clears at the first load 24 hours after it was
issued, because `/v1/license` answers 404 for a `grant_` id (`workers/entitlements/src/index.js:558-559`). A paid
licence is re-issued by id for as long as the subscription runs (`:561-566`), so on a shared computer the next person
keeps it; this contradicts `docs/ADMIN-GUIDE.md:780` ("shows Pro again only after they sign in"). QA-88 narrows it:
`forget()` removes `vt_license_v1` by key where `license.js` is absent (`forgetLicence`), so the admin and guide ways
out no longer leave it, and every tab that follows the sign-out drops its claims on the storage event. (QA-85's follow
is memory only: it is `license.js`'s own listener that drops the claims, not a following tab's `forget()`, and before
QA-88 a sign-out on the admin page or the guide removed nothing for it to hear.) Since QA-91 the two ways a licence came
back after a sign-out are closed too: a purchase claim running in a tab that followed it (now stopped there when the
sign-out drops the purchase record, `followDroppedClaim`, QA-94), and a purchase still waiting for its licence after
Salir on the admin page, which the app's next load claimed signed out (now dropped there, `forgetWaitingPurchase`). The
expiry branch of `readSession()` (`js/account.js:221-224`) still bypasses `forget()` and leaves it. Suggested fix
(verifier), done for `forget()` in QA-88 and still to do for the expiry branch: `account.js` removes `vt_license_v1` by
key even where `license.js` is absent; `license.js` `init()` checks that the token it verified is still stored before it
sets `verified`; and the worker refuses `/v1/license` for a licence linked to an account. Trade-off: a linked subscriber
who stays signed out then loses Pro on that browser until they sign in, which is what the admin guide already promises.

**SM-ACC-02. A stale tab's 401 deleted another tab's new session.** Before PR #59: tab B loads as Ana but misses
`/v1/me`. In tab A, Ana signs out, then Bea signs in and starts her trial. Tab B is shown, sends Ana's old token to
`/v1/me`, gets 401, and `forget()` removes `vt_account_session_v1`, `vt_account_plan_v1` and `vt_license_v1`, all of
them Bea's by then; Bea is signed out on her next reload. Fix applied in PR #59 (QA-76): `refresh()` forgets only when
storage still holds the refused token and otherwise follows the stored session (`js/account.js:942-945`, `:1544-1554`),
and every tab follows storage events (`js/account.js:1556-1566`). The two blind deletes that remained after PR #59 are
closed. The admin page passes the token each request was sent with to `VTAccount.refused` (QA-85), which forgets only
that session, and since QA-88 `refusedText` says "No se hizo: se envió con la sesión anterior, que ya se cerró. Vuelve a
intentarlo." and draws nothing again when the page holds another session by then (`js/admin.js:845-858`). A following
tab no longer runs sync's `forgetAccount` (SM-SYN-01, QA-85). `forget()` itself still removes whatever is stored
(`js/account.js:554-561`; on a refusal it leaves a paid licence no account brought, QA-95), so each caller compares
first. Trade-off of the applied fix: a tab whose 401 was for an old token becomes the new account's tab without asking,
which is the one-account-per-browser rule Firebase Auth's local persistence also follows (`js/account.js:1486-1488`).

**SM-ACC-03. A session that ended elsewhere reads as a gift-code error.** Ana is signed in on her laptop, and her
session ends on the server: an operator signs her out everywhere (`docs/ADMIN-GUIDE.md:769`), or the 90 days end
while the tab is open. On the laptop she types a valid gift code and presses Canjear. The worker answers 401 with
reason `revoked` or `expired`. `request()` has no 401 handling (`js/account.js:276-322`), `redeem()` passes the
reason up (`js/account.js:698`), and the panel maps `revoked` to "Ese código fue retirado" and `expired` to
"Código incorrecto o vencido" (`js/app.js:10367`, `:10374`). The tab stays signed in, because only `refresh()` forgets
on a 401. Before PR #59 the same followed a sign-out in another tab of the same browser; PR #59 fixes that case.
Suggested fix (verifier): in `request()`, on a 401 for a call made with the current token, run a compare-and-delete
forget and rewrite the reason to `signed_out` while keeping status 401; add `ACCOUNT_ERROR_KEYS.signed_out` with new
copy ("Tu sesión terminó. Vuelve a entrar."). Do not remap `revoked` or `expired`, which would break the real 409
gift-code messages. Trade-off: a stray 401 from a misrouted call would sign the tab out; confirming through
`refresh()` first costs one request and avoids that.

**SM-ACC-04. Back from the back-forward cache, the page showed the account that had signed out.** In one tab:
`index.html` signed in with Pro, then the admin page, then Salir there, then the browser's Back button. A page
restored from the back-forward cache keeps its memory, so before PR #59 it showed the session, the snapshot and
the licence from before the sign-out. `catchUpAccount` skipped `/v1/me` because the account was known
(`js/app.js:9718`), and the sync's 401 was silent. Fixed in PR #59 (QA-76): `pageshow` with `persisted` runs
`followStoredSession` (`js/account.js:1453-1455`), which follows storage in memory (QA-85) and re-reads the licence
(`followLicence`, `VTLicense.reload`). Since QA-88 the admin page's own sign-out removes `vt_license_v1`, so the
restored page finds none and drops Pro, and since QA-91 it drops a purchase still waiting for its licence too, so a full
reload after it starts free, and stays free when the webhook lands. Trade-off: one storage read on every restore.

**SM-ACC-05. An open tab loses Pro after 72 hours while the panel still says Pro.** Hold Pro and leave the tab open
past the token's expiry plus 300 s (`LICENSE_TTL_SECONDS = "259200"`, `workers/entitlements/wrangler.toml:38`).
`getClaims()` drops the claims and sets `invalid` without telling anyone (`js/license.js:365-374`). Nothing fetches
a new token: revalidation runs once, at load (`js/license.js:423-425`, `js/account.js:818-822`), and the hooks for a
tab shown again or a panel opened ask `/v1/me` only while the account is unknown (`js/app.js:9718`, `:10970`). The
next `VTBilling.can()` locks Pro features, the header turns Free on its next redraw, and the panel keeps reading the
unsigned snapshot (`js/app.js:10479-10480`). The verifier adds a shorter path: a token issued within 72 hours of the
period end expires at the period end, so a subscriber's Pro locks five minutes after a renewal they paid for. This
is payment finding F3, a pre-existing gap to fix before any payment rail opens. Suggested fix (verifier): after each
adopt, schedule `VTAccount.refresh()` at the earlier of issue time plus `revalidateHours` and expiry minus a margin,
clamped to between 60 s and 24 h; also refresh when the tab is shown and the stored licence needs it, throttled,
and never for a signed-in Free account with no token; emit once when `getClaims()` drops a token; and have the panel
line say "checking" while the snapshot says Pro and the licence does not. Trade-off: one `/v1/me` a day per open
tab, the same read every page load already makes.

**SM-ACC-06. `license.js` can clear a trial licence before `account.js` is ready.** A signed-in trial or gift holder
(token subject `grant_` plus 22 characters) opens `index.html` with a token at least 24 hours old. `license.js`
(`qa/bundles.json:43`) finishes its WebCrypto check while the parser still waits on one of the 14 scripts before
`account.js` (`qa/bundles.json:57`). (Found when they were separate scripts. Since main's core bundle they run in one
script with no parser wait between them, so this race is unverified until reproduced again; 2026-12-14.) `needsRefresh` calls `refresh()` with no refresher installed
(`js/license.js:319`, `:423-425`), which posts the bare id to `/v1/license` (`:333`). The worker answers 404 on the
id's shape alone (`workers/entitlements/src/index.js:558-559`), and `clear()` removes `vt_license_v1`
(`js/license.js:342-344`). The learner sees Free until `/v1/me` answers (up to 15 s), for the whole visit if it
fails, or for the rest of the page when the 404 lands after `/v1/me`'s 200. Paid holders are not affected, because
their 43-character id passes the shape check. Suggested fix (verifier): in `init()`, skip the bare refresh when the
stored record was issued to an account, that is a `grant_` id or an `accountId` claim
(`workers/entitlements/src/api.js:206`), and leave that token to `account.js`. Trade-off: an account token whose
session is gone is no longer revalidated by `license.js` and simply runs to its 72-hour expiry, which SM-ACC-01's
fix makes moot.

**SM-ACC-07. The Pro dialog blames the trial for every failure.** Signed in on an account that never trialled, open
Pro and press the trial button while offline, after the session ended elsewhere, or while the worker answers 500
(for example after D1's free daily quota is spent). `startAccountTrial()` sends the real reason to the funnel, then
always shows `pricing.toast.trialUsed` (`js/app.js:11686`): "Ya usaste tu prueba gratis en este navegador". The
learner is told they used a trial they never had, which also skews the trial-length experiment's take-up.
`VTAccount.startTrial()` sets no timeout and treats a 401 as an ordinary refusal (`js/account.js:674-685`).
Suggested fix (verifier): show `accountErrorKey(reason)`, keep the trial-used wording for `trial_used` only and
without "en este navegador" (the account trial is per account, not per browser), and on `signed_out` open the
account panel; give `startTrial()` a timeout and the same 401 handling as `refresh()`. Trade-off: one new string in
Spanish and English.

**SM-SYN-01. A tab that follows another tab's sign-in rewrites the handover with no newcomer.** Found on PR #59's code
while checking statuses for this document. (1) Ana is signed in and synced in tab B, with tab A open beside it.
(2) Bruno signs in in tab A, whose sync notes the handover `{owner: Ana, me: Bruno, since, tok}`
(`js/sync.js:374-379`, `:1941-1942`). (3) Tab B hears the storage event and follows with no account known yet
(`js/account.js:847-857`). Its sync listener sees a new token, runs `forgetAccount`, which deletes the handover
whatever it holds (`js/sync.js:1662`), then `noteHandover`, which writes it again with `me: null`
(`js/sync.js:376-378`). (4) Bruno practises without answering whose the practice is, and signs out.
`setAsideLeaver` returns at once because the record has no `me` (`js/sync.js:1819`), so nothing goes aside for him.
(5) When Ana next signs in on this browser, her first cycle finds herself the owner and sends Bruno's take to her
account. Reproduced on the branch with `tests/node/sync-env.mjs`, two tabs with storage events: Ana's account ended
as [A-1, B-laptop-1]. A tab that comes back from the back-forward cache after Bruno's sign-in gave the same result.
The control, with tab B closed and never returning, kept B-laptop-1 aside for Bruno and left Ana's account at
[A-1]. Before PR #59 the same leak needed the stale tab to run a sync cycle as Ana (`js/sync.js:1330`, the
verifier's shorter path for SM-SYN-02); now any second open tab causes it. Suggested fix, from the verifier's
SM-SYN-02 and SM-SYN-08 notes: when the change was followed from another tab, sync resets only its own memory
(`confirmed`, `lastError`, refusals, the timer, `seenToken`) and leaves the owner, handover and aside records to the
tab that acted; and, as defence in depth, `noteHandover` keeps a record whose `tok` matches the sign-in and only
fills in a missing `me`, while `forgetAccount` clears a record only when it belongs to the session that is leaving
(`handoverIsFor`, `js/sync.js:365-367`). Test: the scenario above in `tests/node/sync-cross-tab.test.mjs`, red now,
with the single-tab RES-2 case as the control that stays green. Trade-off: account.js has to tell its listeners
that a change was followed rather than made here, one more field in `getState()`.

**SM-SYN-02. Two tabs with two sessions wrote each account's practice into the other.** Before PR #59: tab A is open
and signed out; Ana signs in in tab B and syncs A-1; Bruno signs in in tab A and keeps only his account's copy. Tab B
still held Ana's session in memory (`js/account.js:59`, read once in `init()` at `:794`), so Ana's next take went
into the bag the browser now kept for Bruno, and closing tab B sent it with Ana's base to her account, because the
closing write never asked whose the practice was (`js/sync.js:1563-1606`). The verifier found a shorter path with no
closing: tab B's ordinary cycle saw the owner Ana as itself, cleared Bruno's handover (`js/sync.js:1330`) and pushed
Bruno's take to Ana's account. Fixed in PR #59 (QA-76): every tab follows the stored session
(`js/account.js:837-870`), and the closing write runs only when `ownerState()` is mine (`js/sync.js:1578`), covered
by `tests/node/sync-cross-tab.test.mjs`. The follow brings SM-SYN-01. Trade-off (QA-76 row,
`docs/41-FORENSIC-AUDIT-2026-11-02.md:328`): a take in progress in the other tab is saved under whoever is signed in
now, as the header then says.

**SM-SYN-03. A late answer to a closing write arms the next account's closing write.** Ana's laptop page goes into
the back-forward cache, and `pagehide` sends her keepalive PUT, which the worker accepts as her rev 3; its answer is
slow. The page comes back, Ana presses Salir, and Bruno signs in in the same tab, so `forgetAccount` clears the base
(`js/sync.js:1663`). Ana's answer then lands, and the handler sets the base to her rev 3 and her copy with no session
check (`js/sync.js:1596-1603`). Bruno saves a take and closes the page: the closing write goes as Bruno with
`baseRev` 3, and if his row is also at rev 3 the compare-and-swap passes
(`workers/entitlements/src/progress.js:284-285`). PR #59's owner check (`js/sync.js:1578`) stops this while Bruno has
not answered the owner question: re-run on the branch with the verifier's script, no closing write went out as
Bruno. It does not stop it when Bruno answers "Usar solo la de mi cuenta" while Ana's answer is still out: re-run on
the branch, Bruno's account ended as [A-1, A-2, B-laptop-1, B-own-1, B-own-2]. Suggested fix (verifier): take
`sessionToken()` before the keepalive request, pass it as `token`, and return from the answer handler when
`sessionMoved(token)`, as `runCycle` and `pullOverwrite` already do (`js/sync.js:1384`, `:1690`). Trade-off: none of
note; a kept page whose account changed reads afresh on its next cycle.

**SM-SYN-04. After a silent owner change, the last owner's recordings stay listed.** The verifier's corrected path:
X signs in on a fresh browser and syncs, so the owner is X. X runs a speaking drill with recording on, short enough
to earn no credit and with no hold readout, presses "Guardar grabación" and nothing else, and signs out. Y signs in.
`ownerState()` sees owner X and no practice in the bags, because `deviceHasPractice()` reads localStorage only
(`js/sync.js:431-433`, `:450`), so it answers mine and `ownerStop` writes owner Y without asking
(`js/sync.js:1325-1327`). X's clip has no `asideFor`, so Y can list, play and delete it. If Y practises later and X
comes back and answers "Usar solo la de mi cuenta", X's own clip is set aside for Y. Suggested fix (verifier): in
`ownerStop`, when the owner on file changes, set the last owner's recordings aside and leave an empty aside entry
for that owner, so `restoreAside` gives them back (it returns early with no entry, `js/sync.js:488`). Trade-off: one
IndexedDB pass on a silent change. Counting recordings in `deviceHasPractice` was rejected, because it is
synchronous and would ask Y the owner question over a single clip.

**SM-SYN-05. "Usar solo la de mi cuenta" pressed twice erased a take.** Before PR #59: Bruno has the account panel
open in two visible windows, both showing the owner question. He answers in window A and saves B-new, whose 8 s
timer is pending. Window C was never repainted, and he presses the same answer there. `setAsideOwners` returns `{}`
because the owner is already Bruno (`js/sync.js:1799`), so `bringAccountDown` pulls the account copy over every
profile (`js/sync.js:1893-1896`) and B-new is gone before window A's timer sends it. Fixed in PR #59 (QA-76):
`useAccountOnly` returns `reason: "answered"` when the question no longer stands (`js/sync.js:1854-1857`), and sync
emits when another window writes the owner or handover key (`js/sync.js:1962-1964`), which repaints the panel
(`js/app.js:11621`). Still open: `pullOverwrite` replaces the bag and marks it pushed at the current version
without looking at writes made while its GET was out (`js/sync.js:1695-1696`), so a take saved during the first
answer's pull, by an automatic save on hide or by another tab, is lost. The button also still shows
"auth.ownerMineDone" for an answer that was already given (`js/app.js:11260`). Suggested fix for the rest
(verifier): note the version and the bag before the GET, and if the bag changed, merge what was recorded since into
the pulled copy instead of replacing it. Trade-off: the pull stops being a pure replace, but it keeps only what was
recorded after the press.

**SM-SYN-06. Unsent changes in a non-active profile are forgotten on reload.** Signed in, create Luis, save take
Luis-1, switch to the main profile and close the tab within 8 s. The closing write skips Luis because this page has
no confirmed base for it (`js/sync.js:1581-1582`). On the next visit the list of unsent profiles is empty
(`js/sync.js:99-101`), a round visits only the active profile and that list (`js/sync.js:1527`), and the panel says
"Progreso guardado en tu cuenta". Luis-1 reaches the account only when Luis is active during a later round, and is
lost if site data is cleared first. The verifier found four more ways in: an offline close, practice in other
profiles while signed out, a closing write refused with 409 or over 60 KB, and `restoreAside` merging into a
non-active profile (`js/sync.js:500-501`) with nothing scheduled. Suggested fix (verifier): a durable outbox,
`vt_sync_dirty_v1` holding a stamp per profile, written in the same task as the synced write, removed only when the
accepted PUT carried that stamp, and read into `changedAt` at load; and `syncRound` re-reads its list so a profile
restored during the round goes in the same round. Trade-off: one more small localStorage write per synced write.

**SM-SYN-07. The account's profile cap counts profiles no browser can see.** A Pro learner makes Luis and Marta on the
laptop and syncs, so the account holds three rows. On the phone only the main profile appears, because
`vt_profiles_v1` is never synced and ids are made locally (`js/storage.js:327-332`). She creates Sofia there; the
sync answers 400 `profile_limit`, the panel says the account already has its 3 profiles while the phone shows two,
and every later take there is refused. After site data is cleared, a recreated Luis gets a new id and is refused for
good, while the old Luis and Marta copies stay on the account, unreadable and holding the slots
(`workers/entitlements/src/progress.js:241`). No client reads the account's list of profiles or calls DELETE
(`workers/entitlements/src/progress.js:304-310`). Suggested fix (verifier): a nullable `name` column that a PUT fills
with `COALESCE`, so older clients cannot erase it; after the first pull following a sign-in, take up the account's
profiles missing here under their own ids; and on `profile_limit`, list the account's profiles by name with "Traer
aquí" and "Borrar de la cuenta". Trade-off: a D1 migration and a new path in `storage.js`; the name stays out of the
synced document, because `mergeBag` would drop it.

**SM-SYN-08. A session ended on the server leaves the tab syncing to nowhere.** Ana is signed in on her laptop and
her session ends on the server (signed out everywhere by the operator, the 90 days end, or the account is disabled).
She saves a take. `GET /v1/me/progress` answers 401, `pullStop` turns it into `signed_out` (`js/sync.js:1228`),
the round returns without setting `lastError` (`js/sync.js:1532`), and `signed_out` is never retried
(`js/sync.js:55`). The panel says "Tu práctica más reciente aún no está en tu cuenta." beside a Salir button until a
reload, and "Sincronizar ahora" says "Algo falló". Nothing is lost: the practice stays here as Ana's. PR #59 fixes the
case where the sign-out happened in another tab of this browser, and with it the verifier's worse variant in which
the stale tab cleared Bea's handover in `ownerStop` (`js/sync.js:1330`). Suggested fix for the rest (verifier): after
a 401 on a cycle's GET or PUT, while the session has not moved, call `VTAccount.refresh()`, which forgets on a
confirmed 401. Trade-off: one more `/v1/me` after a 401, in exchange for not trusting a single 401.

**SM-SYN-09. A profile too large for the account promises a retry that cannot succeed.** A profile's bag passes
524,288 bytes (`MAX_DOC_BYTES`, `workers/entitlements/src/progress.js:28`), for example ten exercises at 50 takes
each with a paragraph of notes. The PUT gets 413 and `lastError` becomes `too_large` (`js/sync.js:1289-1293`), which
is rightly not retried (`js/sync.js:55`, `:1475`), but the panel special-cases only `refused` and says "No se pudo
guardar. Lo intentaremos de nuevo." (`js/app.js:10501`). Every later take sends the whole bag again and gets 413 again,
the account copy stays frozen, and a second device never sees the practice. Suggested fix (verifier): a panel line of
its own for `too_large` that promises no retry; bounds on what grows without limit (a `maxlength` on notes); a check
of the merged size before the PUT, sending a copy without the oldest whole takes when it is over a budget below the
limit; and a count of 413s for the owner. Trade-off: a trimmed account copy holds less history than the browser, so a
new device gets the newest takes only.

**SM-SYN-10. Every sync writes a new revision even when nothing changed.** Signed in with nothing new, every page load
(`js/sync.js:1956`), every sign-in, and every tab shown again at most once a minute (`js/app.js:9723-9725`) runs a
cycle, and a cycle always writes after it reads (`js/sync.js:1376-1385`), so `rev` goes up each time. Across two
devices the merge did not settle: each daily loop kept its own seed and a day row listed the local exercises first,
so even a same-record check would still write. Since QA-99 (2026-12-07) both settle: the loop keeps the smaller seed
(`js/daily-loop.js:540-542`) and a row keeps its ids in id order (`js/practice-days.js:589-592`); the cycle still
writes every time, so the 409 below stands. The phone's closing
write, built on its last confirmed revision, then gets 409 because the laptop was merely looked at, and the phone's
last take waits for its next visit. Each no-op write costs about seven D1 statements that `docs/43-WHEN-IT-BREAKS.md`
section 3.1 does not count. Suggested fix (verifier): skip the PUT when the merged record, ignoring the loop seed,
equals the account's raw copy and the row exists, and treat it as accepted at the revision read; and let the
account side win order and ties in the day-ledger merge, so a second merge changes nothing. Trade-off: a no-op read
no longer moves the row's `updated_at`, which the account's profile list is ordered by.

## Useless or contradictory states

- **SignedIn, dead on the server** (A1, S7 Zombie). It never leaves until a `refresh()` 401 or a reload
  (`js/account.js:649-655`), and it says signed in while the D1 `sessions` row says revoked. Not harmless: it gives
  the misleading copy of SM-ACC-03 and the silent syncs of SM-SYN-08.
- **A tab whose memory differs from the stored session** (the inventory's "Diverged"). PR #59 removes it for tabs of
  one browser (`js/account.js:1411-1427`, `:1448-1455`), except for the moment between a write and its storage event
  and for a page in the back-forward cache before `pageshow`. Harmless now: since QA-85 a tab that follows changes only
  its own memory, so the side effect it left in sync (SM-SYN-01) is gone.
- **Handover with no `me`** (S5). Gone since QA-85. A following tab wrote it and nothing completed it, because the
  only writer of `me` runs on a sign-in seen in the acting tab (SM-SYN-01). A following tab now writes no handover
  (`js/sync.js:2011-2030`), and the tab that signs in writes it with the account known: `adopt` sets the account before
  it tells sync (`js/account.js:404-421`, `js/sync.js:383-388`).
- **Handover kept while the owner is the newcomer** (S5 Inert). Never read, because reads require its owner to be the
  owner on record (`js/sync.js:1819`), and cleared at the next sign-in or sign-out. Harmless.
- **Licence `idle`** (A7). Never observable after the script runs, because the last lines move it to `checking` or
  start `init()` (`js/license.js:459-462`). Harmless.
- **Licence `invalid` set by `getClaims()`** (A7). Reached with no emit (`js/license.js:365-374`), so the header, the
  gates and the account panel can say opposite things until the next redraw. Not harmless: SM-ACC-05.
- **Signed out, Pro on** (A1 with A7). The page says "Entrar" while a verified licence unlocks Pro: after the session's
  local 90-day expiry (SM-ACC-01's remaining way out), and after SM-ACC-08's trial-start race, where `getState()` also
  reports `signedIn: false` with an account email. (Before QA-91 also after Salir in one tab while another tab's
  purchase claim waited for the webhook, and on the app's next load after Salir on the admin page with a purchase still
  waiting.) Not harmless on a shared computer.
- **Plan label held with no session** (A3 Orphaned). Contradicts the session, but the header uses it only while the
  licence verifies (`js/app.js:8646-8649`). Harmless on its own.
- **Both sign-in steps on screen** (A5 BothSteps). Contradicts itself, and the second "Enviar código" retires the code
  in the inbox. Latent while email sign-in is off (SM-ACC-13).
- **Sending and Verifying with nothing disabled** (A5). Invisible states that let a second press through
  (SM-ACC-12). Latent.
- **Sign out everywhere** (A1). Built in the client and the worker (`js/account.js:619-630`,
  `workers/entitlements/src/api.js:523-529`) and reached by no control (SM-ACC-11). Unreachable.
- **Admin tools after a sign-out elsewhere** (A9 `admin`). Gone since QA-85: the gate is drawn again when `account.js`
  follows the sign-out (`js/admin.js:2475-2477`); since QA-88 a 401 for an earlier session draws nothing over the new
  one, and since QA-95 a boot still waiting when the page follows draws nothing over the newer boot's gate (`bootSeq`).
- **Staff lock** (A8 Locked). Forgotten on reload (`js/auth.js:12-13`), and the hashes ship to every browser.
  Cosmetic, internal only.
- **`lastError` of `other_owner`** (S1). Never assigned, so the clears at `js/sync.js:1716` and `:1864` can never
  fire. Harmless dead code (SM-SYN-15).
- **The `deleted` results** (S1, S2). Not dead, as the inventory thought: `deleted()` tests whether the profile is
  still listed (`js/sync.js:144-147`), which also happens when `vt_profiles_v1` is reset under a running sync. Keep
  them.
- **Server row removed** (S9 `Stored` to `Absent` by DELETE). No client calls it (`workers/entitlements/src/progress.js:304-310`),
  so a stored row never leaves. Not harmless: it is why the profile cap never frees (SM-SYN-07).
- **Compare-and-swap with no `meta`** (S9). Counted as a success (`workers/entitlements/src/progress.js:289`), the
  opposite of `changedRows` (`:246`). Harmless on production D1, which always reports `meta.changes`; it would hide a
  lost write on a test shim.
- **Unsent profile forgotten** (S2 Forgotten). Never leaves, and contradicts the panel's "saved". Not harmless:
  SM-SYN-06.
- **Panel "Error" for `too_large`** (S8). Promises a retry while the scheduler sits in Idle. Not harmless: SM-SYN-09.
- **Put-aside entry for an account that never returns** (S6 HasEntry). Never expires, so the browser keeps a full
  copy of that account's practice and recordings for ever. Not a defect logged above, but a privacy cost on a shared
  computer worth an expiry or a visible "practice kept for another account" control.
- **Base re-armed by a late answer** (S3, from None to Rearmed). Contradicts the account signed in now. Not harmless:
  SM-SYN-03.
- **Memory copy that outlives a clear** (S11 MemoryOnly after `clearProfileData`). Contradicts localStorage. Narrow,
  but it crosses accounts: SM-SYN-13.
