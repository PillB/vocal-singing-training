# The app's state machines, subsystem by subsystem

Written on 2026-11-26 against PR #59, and brought up to date on 2026-11-30 against main `c204d42` plus the follow-up
pull request that carries the first red team's fixes. PR #59 itself was merged on 2026-11-28.

Two other documents cover the same ground from other sides:
[63-STATE-MACHINE-ATLAS.md](63-STATE-MACHINE-ATLAS.md) is the one-page atlas of state owners and the tests for each,
and [58-STATE-MACHINES-INTEGRATION-AUDIT.md](58-STATE-MACHINES-INTEGRATION-AUDIT.md) the skill-set audit of
2026-11-27. This one goes a level down: one diagram per machine, its invariants, and every defect found where two
machines, or two copies of one machine, disagree.

The app has no explicit state machine library. Its state lives in flags, timers, storage keys and database rows,
and each of those moves through states that nobody wrote down in one place. This document and the files under
[`docs/state-machines/`](state-machines/) write them down: every machine an inventory of the code found, a
diagram for each, the invariants each must keep, and every defect found where two machines, or two copies of one
machine, disagree.

| File | What it covers |
| --- | --- |
| [accounts-and-sync.md](state-machines/accounts-and-sync.md) | Sign-in, the session token, the licence refresh, progress sync, the owner question, the outbox of unsent changes |
| [billing-and-payments.md](state-machines/billing-and-payments.md) | Plans, trials and gates in the browser; subscriptions, webhooks and the ledger in the worker |
| [worker-and-admin.md](state-machines/worker-and-admin.md) | Sign-in codes, sessions, events and reports in the worker; the owner's admin page |
| [practice-and-modes.md](state-machines/practice-and-modes.md) | A take from Start to its rating card, the microphone and recorder, the exercise modes and scenes |
| [routines-and-path.md](state-machines/routines-and-path.md) | Routines, the day ledger, rest days, streaks, reminders, the weekly goals, Tu camino |
| [shell.md](state-machines/shell.md) | Views and tabs, dialogs, the leave question, page versions and experiments |
| [research.md](state-machines/research.md) | The practices these machines should follow (outbox, optimistic locking, cross-tab state, time), with sources, and what learners say |

The deployment itself (GitHub Pages, the Cloudflare Worker, D1, KV, the payment rails, who owns which account) is
mapped in [53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md](53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md). This document adds
where each kind of state lives, because most defects found were two copies of one state at different layers.

## Where state lives

```mermaid
flowchart TB
  subgraph Tab["One tab (memory, gone on reload)"]
    T1["take clock, step timer, live take, mode result"]
    T2["session object held by js/account.js"]
    T3["sync cycle: timer, running, failures"]
  end
  subgraph TabStore["One tab (sessionStorage)"]
    S1["this tab's takes for Tu camino, e2e flags"]
  end
  subgraph Browser["One browser profile (localStorage and IndexedDB, shared by its tabs)"]
    B1["vt_account_session_v1, vt_license_v1, vt_account_plan_v1"]
    B2["progress, days, loop, goals, reminders per profile"]
    B3["vt_sync_owner_v1, vt_sync_handover_v1, vt_sync_aside_v1, revisions"]
    B4["recordings in IndexedDB vt_recordings_db, never uploaded"]
  end
  subgraph Worker["Cloudflare Worker (per account, every device)"]
    W1["D1: accounts, sessions, progress rows with rev, grants, events, reports"]
    W2["KV ENTITLEMENTS: paid state, licence index, webhook dedupe"]
  end
  Tab -- "reads at load, writes on change" --> Browser
  Browser -- "storage event to the other tabs" --> Tab
  Browser -- "sync: PUT with the rev last seen" --> Worker
  Worker -- "pull, 409 with the server copy, licence" --> Browser
```

A tab holds copies of what the browser stores, and the browser holds a copy of what the worker stores for the
account. A copy goes stale whenever its source changes and nobody tells it. The defects fixed in PR #59 were all of
that kind: a tab kept the session it loaded after another tab signed someone else in (QA-76), a take's clock kept
running when the page could no longer hear (QA-77), a mode was asked again for a result it had already given
(QA-78), and a reminder kept one flag per day for several times a day (QA-80).

The first red team of PR #59 found seventeen more of the same kind, all fixed in the follow-up pull request:

- A tab that only *followed* another tab's sign-in rewrote the shared records (the handover, what is put aside) as
  if it had signed in itself, so a newcomer who left without answering sent their takes to the last owner. A tab
  that follows now changes only its own memory; the tab that signed in writes what is shared, and syncs.
- The same tab kept the licence it had verified for the last account, synced four times over with three other
  tabs, confirmed "answered" for a question answered elsewhere, and on the admin page a late 401 signed out the
  session another tab had just made. The licence now follows storage, only the signing tab syncs, and a refusal
  forgets only the session it was sent with.
- "Otra vez" after a Save ran on the saved take's step timer, so the new card read the old take's time; a Start
  still opening the microphone put an empty answer over the last take's card; and a take player could be started
  in the middle of a take, into a microphone without echo cancellation.
- A free learner with a second reminder time left from a trial was reminded at a time the dialog hid; the 09:00 the
  old form saved was told every morning; a time moved later was told again; and the way in named the times unsorted
  and twice.

## The flows that cross machines

### A take becomes a day, a record and a sync

```mermaid
sequenceDiagram
  participant L as Learner
  participant P as Exercise page (js/app.js)
  participant D as Day ledger (js/practice-days.js)
  participant O as Other tab
  participant S as Sync (js/sync.js)
  participant W as Worker (progress.js)
  L->>P: Empezar
  P->>P: take clock runs while visible
  L->>P: Detener, or the step's timer ends
  P->>P: the mode is asked for its result once
  P->>D: recordPracticeIfDue adds the seconds once credit is reached
  D-->>O: storage event, Inicio and Historial redraw
  P->>S: schedule, 8 s debounce
  S->>W: PUT progress with the rev last seen
  alt the row moved on
    W-->>S: 409 with the server copy
    S->>S: merge, retry, at most 3 tries
  end
  W-->>S: new rev
```

The take clock pauses while the page is hidden and the step timer does not, so the microphone still closes when the
step ends (QA-77). The day ledger counts a day once it holds a take or 60 seconds (`js/practice-days.js:127`). The
worker's write is a compare-and-swap on `rev` (`workers/entitlements/src/progress.js:280`), so two devices
practising the same evening cannot erase each other.

### A sign-in in one tab, followed by the others

```mermaid
sequenceDiagram
  participant B as Tab B
  participant LS as localStorage
  participant A as Tab A
  participant W as Worker
  B->>W: sign in (code or Google)
  W-->>B: session token
  B->>LS: write vt_account_session_v1
  LS-->>A: storage event
  A->>A: followStoredSession, names nobody yet
  A->>W: GET /v1/me
  W-->>A: the account
  A->>A: whose practice is this browser holding
  alt it belongs to another account
    A->>A: ask: use only my account's copy, or keep both
  end
```

Before PR #59 tab A kept the session it had loaded, and its closing write sent the practice the browser now held for
the new account to the old one. A page brought back from the back-forward cache hears no storage events while it is
away, so it re-reads the session on `pageshow` (`js/account.js`, `followStoredSession`).

### A purchase becomes Pro

```mermaid
sequenceDiagram
  participant L as Learner
  participant R as Payment rail
  participant W as Worker
  participant B as Browser
  L->>R: checkout
  R->>W: signed webhook, possibly late, repeated or out of order
  W->>W: dedupe by event id, refuse a stale update
  W->>W: KV entitlement and D1 ledger
  B->>W: claim the receipt, or refresh the licence
  W-->>B: signed licence, valid 72 h
  B->>B: VTBilling.can opens the Pro gates
```

Every payment rail ships closed today. The open gaps on this path are listed in
[billing-and-payments.md](state-machines/billing-and-payments.md), and two of them (an open tab lapses after the
72-hour licence, and a second tab never sees the purchase) must be fixed before any rail opens.

## The regression matrix

Each row is a piece of state that more than one module reads or writes. A change to any writer can break every
reader, so each row names the tests that guard it.

| Shared state | Written by | Read by | Guarded by |
| --- | --- | --- | --- |
| Session token `vt_account_session_v1` | `js/account.js` (sign-in, sign-out, refresh, `followStoredSession`, `refused`) | `js/sync.js`, `js/license.js`, the admin page, the guide | `tests/node/sync-cross-tab.test.mjs`, `tests/admin-follow.spec.js`, `tests/sync.spec.js`, `tests/redteam-accounts-profiles.spec.js`, mutants SY55 to SY61 and SY63 to SY73 |
| Owner and handover records `vt_sync_owner_v1`, `vt_sync_handover_v1`, `vt_sync_aside_v1` | `js/sync.js` (`useAccountOnly`, `putAside`, `restoreAside`), only in the tab that signed in or out | the sync panel, the closing write, every window still asking | `tests/node/sync-cross-tab.test.mjs`, `tests/node/sync-pull-concurrency.test.mjs`, the `syncing` mutation set |
| The take's clock `state.sessionPractice` and the step timer | `js/app.js` (`startPractice`, `startNewTakeAfterSave`, `stopPractice`, `pausePracticeClock`, `resumePracticeClock`) | `takeTimes`, the rating card, `recordPracticeIfDue`, the leave question, the rate ladder's minutes | `tests/practice-hidden-time.spec.js`, `tests/finish-rating.spec.js`, `tests/take-summary.spec.js`, mutants LF6 to LF8, LF19, LF20, LF22, LF30 |
| The mode's result | `js/practice-modes.js` through `takeModeResult` | `stopPractice` (used only for a take that went live), the card's summary, the metrics form | `tests/practice-hidden-time.spec.js` (QA-78), mutants LF9, LF10, LF32, A13 |
| Take players in the rating card | the rating card | `startPractice`, which pauses them, and a guard that stops one started mid-take | `tests/practice-hidden-time.spec.js` (QA-79), mutants LF11, LF31 |
| The day ledger, per profile | `js/practice-days.js` (`record`, merge, rest days) | Inicio's loop, Historial's days and minutes, `js/value-pulse.js`, reminders, sync | `tests/usage-calendar.spec.js`, `tests/redteam-home-retention.spec.js`, mutants LF16 to LF18 |
| Reminder config `vt_reminders_v1` | `VTReminders.saveTimes` (the dialog), `markNotified` | `isDue` and the way in on Inicio, through `activeTimes`: the times the plan allows, in the order of the day, each once | `tests/redteam-home-retention.spec.js` (QA-80), `tests/retention.spec.js`, mutants LF12 to LF15, LF33 to LF36 |
| The two weekly goals | `js/daily-loop.js` (days, in the loop) and the Pro goal picker (sessions, in goals) | Inicio's goal line and Historial's goal card | `tests/usage-calendar.spec.js`, `tests/weekly-goal-units.spec.js` (each surface names its unit, QA-84) |
| Licence and plan `vt_license_v1`, `vt_account_plan_v1` | `js/license.js` (follows storage in every tab), `js/account.js` | `VTBilling.can` and every Pro gate | `tests/node/license-follow.test.mjs`, `tests/tier-values.spec.js`, `tests/billing.spec.js`, mutants SY67, SY68 |
| Progress row in D1 (`rev`) | `workers/entitlements/src/progress.js` | every device's sync | `tests/node/sync-*.test.mjs`, the worker tests |
| Webhook events into KV and the D1 ledger | `workers/entitlements/src/stripe.js`, `mercadopago.js`, `creem.js`, `ledger.js` | the licence, the admin page | the worker tests and the race mutants from PR #56 |

## Drift checks

These are the ways the code could drift back into the defects above, and what would catch it.

- A new localStorage key that holds the learner's record but does not match `RECORD_KEY` in
  `watchOutsideChanges` (`js/app.js`): other tabs would not redraw when it changes. Nothing catches this yet beyond
  `tests/usage-calendar.spec.js` for the keys it touches; a new key needs a line there.
- A new exercise mode whose end measures time when asked: `stopPractice` asks once per take, so a second ask cannot
  happen (QA-78), and LF9 turns red if the guard goes.
- A new surface that counts takes where the loop counts days: `tests/usage-calendar.spec.js` holds Inicio and
  Historial to the test's own count of days and takes.
- A new way to end a take while the page is hidden: the take clock pauses on `visibilitychange`, and LF6 to LF8
  turn red if the pause or the subtraction goes.
- A new writer of the session token outside `js/account.js`: the other tabs follow storage, not the writer, so they
  would still follow; `tests/node/sync-cross-tab.test.mjs` covers sign-in, sign-out and the back-forward cache.
- A new listener of `VTAccount.onChange` that writes something every tab shares (storage, the worker): it must
  skip `how.followed`, or a tab that only followed a sign-in writes as if it had signed in. SY63 and SY65 turn red
  for sync's own listener; a new listener needs its own case in `tests/node/sync-cross-tab.test.mjs`.
- A new mode that reports time: it reads `ctx.practicedSec`, the practice clock that stops while the page is
  hidden, and keeps no wall clock of its own (LF20).
- A new reader of the reminder's times: it goes through `VTReminders.activeTimes`, or it tells a free learner's
  stored second time, or the old form's 09:00 (LF33, LF34).

## Decisions waiting on the owner

- **The weekly goal.** Inicio counts days ("Esta semana: 2 de 3–5 días") and Historial's Pro card counts sessions
  ("Sesiones esta semana: 4 · meta 3"). Main settled the confusion on 2026-11-27 by naming each unit on its surface
  (QA-84). One goal counted in days is still the route the loop and the habit research support, but it would
  reinterpret targets learners have already set, so it stays the owner's call.
- **A Web Lock for sync.** Every tab follows the stored session, and since the first red team only the tab that
  signed in syncs on the account's answer. A per-origin lock or a leader tab would serialise the syncs that remain
  (a take saved in two tabs at once); it becomes worth it if two tabs' syncs are seen racing in the worker's logs.
- **The licence across tabs.** A licence another tab stores is now taken up at once (the first red team), so a
  purchase made in one tab reaches the others. An open tab still lapses after the 72-hour licence: that must be
  fixed before a payment rail opens.
