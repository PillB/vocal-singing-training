# The app's state machines, subsystem by subsystem

Written on 2026-11-26 against PR #59, and brought up to date on 2026-12-01 against main `c204d42` plus the follow-up
pull request (PR #66) that carries the first, second and third red teams' fixes, and on 2026-12-07 for the fourth red
team's fixes (QA-95 to QA-97). PR #59 itself was merged on 2026-11-28.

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
| [accounts-and-sync.md](state-machines/accounts-and-sync.md) | Sign-in, the session token, the licence refresh, progress sync, the owner question, the profiles with unsent changes (there is no outbox, SM-SYN-06) |
| [billing-and-payments.md](state-machines/billing-and-payments.md) | Plans, trials and gates in the browser; subscriptions, webhooks and the ledger in the worker |
| [worker-and-admin.md](state-machines/worker-and-admin.md) | Sign-in codes, sessions, events and reports in the worker; the owner's admin page |
| [practice-and-modes.md](state-machines/practice-and-modes.md) | A take from Start to its rating card, the microphone and recorder, the exercise modes and scenes |
| [routines-and-path.md](state-machines/routines-and-path.md) | Routines, the day ledger, rest days, streaks, reminders, the weekly goals, Tu camino, the voice-type finder |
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
  session another tab had just made. The licence now follows storage, only the signing tab syncs on the account's answer
  (a following tab sends what it holds unsent once, behind the owner question, and a change made there as the last
  account is on record as that account's, QA-91), and a refusal forgets only the session it was sent with.
- "Otra vez" after a Save ran on the saved take's step timer, so the new card read the old take's time; a Start
  still opening the microphone put an empty answer over the last take's card; and a take player could be started
  in the middle of a take, into a microphone without echo cancellation.
- A free learner with a second reminder time left from a trial was reminded at a time the dialog hid; the 09:00 the
  old form saved was told every morning; a time moved later was told again; and the way in named the times unsorted
  and twice.

The second red team, run on that follow-up pull request, found more of the same kind in the first red team's fixes, all
fixed there too:

- A sign-out on the admin page or the guide left the licence for every tab to take up again; each licence write dropped
  Pro in every other tab for a signature check, and two tabs on a clock a day ahead asked the worker about each other's
  writes without end; a late refresh wrote back a licence another tab cleared; a session kept only in memory stayed
  signed in after a 401; a following tab never sent a second profile's take; and the admin page told a new admin their
  session ended. The licence key goes with every sign-out, a follow checks only a token it does not hold and never asks
  the worker, an old licence is asked about once a minute, and a refusal for an earlier session says so (QA-88).
- A rating given while the next Start waited on the microphone saved the last take and let the Start go live in the
  saved open, so its time was credited nowhere; the same Start had reset the pitch game the rating read; and "30 s más"
  after a rating ran the step's whole length. The fix's own review then found the 30 s outliving a Start stopped on its
  way, and outliving the clock that ran them. A Start that goes live after a rating now starts a new open, the rating
  reads the game its take's Stop kept, and the 30 s end with their Start and with their clock (QA-89).
- A second reminder time typed before `timesV` existed stopped reminding and was called unchosen; one threshold for the
  day silenced an untouched time when another moved; a free learner's first save erased the paused second time; the note
  on the old 09:00 could not be answered no; and the dialog, saving at each key of a time field, let the values typed on
  the way decide which times were told, and erased the second time when the first passed through it. Told times became
  a set for the day, every save of the dialog is judged against its opening, and a paused second time is kept and said
  to be paused (QA-90).

The third red team, run on the same pull request, found more in the second red team's fixes, all fixed there too:

- A purchase claim running in one tab outlived Salir pressed in another, and stored the paid licence on the signed-out
  browser for the next person's sign-in to link; Salir on the admin page left the purchase still waiting, for the app's
  next load to claim signed out; and a take saved as an account that left before its first sync was nobody's, so the
  next account's first sync of any kind took it. A tab that follows a sign-out stops its claims and says it stopped
  waiting, a claim checks the sign-out after its signature check, the admin page's sign-out drops the waiting purchase
  by key, and a change made signed in puts its account on record as the owner (QA-91).
- A Start that goes live after a rating begins a new open (QA-89), but it had bound its recording to the old open
  before the microphone answered, so that take's recording was thrown away and the last take's shown as its own; the
  rating card, drawn only by a reset or a rating, told a live take and a run-out step "Primero pulsa Empezar"; and the
  mid-take toast gave no way to keep the recording the take would replace. The recording now follows the take to the
  open it goes live in, the card is drawn at every Start, go-live and stop, and the toast says what is true then. The
  fix's review found the step's "¡Listo!" left above a live take and a recording already in Historial told it could be
  heard on the card the take would give to its own; the first goes when the next take goes live, the second is sent to
  Historial (QA-92).
- Carried by field place, in one set that also held "not owed" marks, the told status still followed the fields:
  dropping a told first time silenced the evening one kept, a free learner's paused time made the first was told at
  once, a time switched on late and moved in a second opening never came, and another tab's save was heard as a tell. A
  redraw of "" erased a second time retyped by keyboard. Told state is now kept by minute in three sets for the day
  (told, moved from a told time, and not owed), no rule reads a field's place, and the dialog opens on the record
  (QA-93).

The fourth red team, run on the same pull request, found more in the fixes of the first three, all fixed there too:

- A session the worker refused (401) deleted a paid licence no account brought: a buyer back from a checkout bound to no
  account, whose claim landed before `/v1/me` answered, was told the payment was verified and lost Pro, with nothing
  left for the next sign-in to link. The admin page, booting again when it followed another tab's sign-in, could draw
  the last admin's tools under the new address, or "signed out" to someone signed in, when the earlier boot answered
  last. A trial started in one tab reached another tab's licence but not its account panel, which said "Plan gratis"
  under a header that said Pro and offered the used trial again. A refusal now leaves a paid licence no account brought
  for the buyer's next sign-in to link, only the newest boot of the admin page draws, and every tab of the session
  follows the remembered plan in memory, with no sync round of its own (QA-95).
- On the take: a rating that answered "Puntuar ahora" while a Start the learner pressed after it waited on the
  microphone sent the learner to Inicio and let that Start go live there, in a new open, credited as a take nobody sang;
  a language switch put the step's 1:30 back on the clock of a "30 s más" open still measured against 0:30; and the one
  instruction that keeps the card's recording lived in a toast a hold's toast replaced as the learner stopped singing to
  read it. A take started after the question now answers it as "Seguir practicando" does, and so does one started in the
  400 ms after the rating; a switch keeps the open's length on its clock; and the card says, under the recording, how to
  keep it for as long as a take that records is under way (QA-96).
- Judged at each save by that save's clock, a time set ahead of its minute was "set after it passed" once any later save
  of the same opening came after the minute (the notice box answered late, an untick and a tick, a dialog left open past
  midnight), and never reminded that day. A save in a dialog left open dropped the not-owed mark another tab wrote when
  it switched the reminder on after its time, so that tab told it at once; and a switch made in another tab was judged
  as this dialog's, at its later save. A Pro learner back after the 72-hour licence lapsed was drawn under the free plan
  while the renewal was out: the way in left out the second time until Inicio was drawn again, and the evening's two
  times were told one at a time. The dialog re-centred under the field being typed in. The notice box, ticked while the
  plan was being renewed, was unticked by the redraw when the plan came back and read back after the browser's prompt:
  allowed, it was saved off. A time is now set late only by the moment it entered the fields or the reminder was
  switched on, a switch-on is the save that finds the stored record off, the not-owed marks an open dialog has seen
  stored hold for its day, a tell while the plan settles covers either plan, Inicio follows the plan, the notice box is
  saved as the browser's answer leaves it, and the dialog is anchored to the top (QA-97).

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
step ends (QA-77). The day ledger counts a day once it holds a take or 60 seconds (`js/practice-days.js:133`). The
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
[billing-and-payments.md](state-machines/billing-and-payments.md), and one of them, an open tab that lapses after the
72-hour licence, must be fixed before any rail opens. The other named here before, a second tab that never saw the
purchase, is closed for the licence by the red teams of PR #59: a licence another tab stores is taken up at once
(SM-BIL-06).

## The regression matrix

Each row is a piece of state that more than one module reads or writes. A change to any writer can break every
reader, so each row names the tests that guard it.

| Shared state | Written by | Read by | Guarded by |
| --- | --- | --- | --- |
| Session token `vt_account_session_v1` | `js/account.js` (sign-in, sign-out, refresh, `followStoredSession`, `refused`) | `js/sync.js`, `js/license.js`, the admin page, the guide | `tests/node/sync-cross-tab.test.mjs`, `tests/admin-follow.spec.js`, `tests/sync.spec.js`, `tests/redteam-accounts-profiles.spec.js`, mutants SY55 to SY61, SY63 to SY77, SY84 to SY86, SY89, SY90 and SY96 |
| Owner and handover records `vt_sync_owner_v1`, `vt_sync_handover_v1`, `vt_sync_aside_v1` | `js/sync.js` (`useAccountOnly`, `putAside`, `restoreAside`, `ownIfNobodys`): the handover only in the tab that signed in or out; the owner by any tab's sync once the owner question is settled, a following tab's included (it syncs on a change made in it, or once after following a sign-in from signed out with changes unsent), and, while nobody is on record, by the tab where a change is made signed in, for that session's account (`ownIfNobodys`, QA-91) | the sync panel, the closing write, every window still asking | `tests/node/sync-cross-tab.test.mjs`, `tests/node/sync-pull-concurrency.test.mjs`, `tests/admin-follow.spec.js`, the `syncing` mutation set (SY94, SY95 and SY98 for the owner of a change) |
| The take's clock `state.sessionPractice` (with `askedSec`, the length "30 s más" asked the next take to run, which a stop of its Start on the way drops and a refused microphone keeps for Reintentar, and `lengthSec`, the length an open begun by it after a Save is measured against until the clock is the step's again) and the step timer | `js/app.js` (`startPractice`, `goLive`, which starts a new open when the last take was rated while the Start waited, `startNewTakeAfterSave`, the "30 s más" button, `stopPractice` through `invalidateStart`, `startTimer` and `stopTimer` through `refillStepClock`, `renderExerciseAfresh` through `keepOpenLength` (a language switch's rebuild puts the open's own length back on its clock), `pausePracticeClock`, `resumePracticeClock`) | `takeTimes` and `stepTargetSec` through `openTimerSec`, the rating card, `recordPracticeIfDue`, the leave question, the rate ladder's minutes | `tests/practice-hidden-time.spec.js`, `tests/finish-rating.spec.js`, `tests/take-summary.spec.js`, mutants LF6 to LF8, LF19, LF20, LF22, LF30, LF37, LF40, LF40b, LF40c, LF41, LF41b, LF88 |
| The mode's result | `js/practice-modes.js` through `takeModeResult` | `stopPractice` (used only for a take that went live), the card's summary, the metrics form | `tests/practice-hidden-time.spec.js` (QA-78; a Start that never went live still settles its mode once), mutants LF9, LF10, LF32, LF43, A13 |
| Take players in the rating card | the rating card | `startPractice`, which pauses them, and a guard that stops one started while a take is live or its Start waits on the microphone, with a toast chosen by what is true then (`stoppedPlayerToast`): the card's recording, under a take that records or a waiting Start that will, is said to be replaced on the card when the take ends, and the way to keep it is named: its Save while it is not in Historial yet, Historial once it is; any other player, History's included, can be heard when the take is over; a Start still opening the microphone is not called singing. The card itself says it too, where no toast replaces it: while a take that records is live, or its Start that will record waits, its recording not yet in Historial carries under it the line that the take will replace it and that its Save keeps it, which describes the Save (`paintTakeKeepNote`, drawn with the card) | `tests/practice-hidden-time.spec.js` (QA-79, QA-92, QA-96), mutants LF11, LF31, LF42, LF44, LF66, LF66b to LF66f, LF89 to LF92 |
| The take's recording and the open it belongs to (`take.open`) | `wireEngineForTake` (the open at wiring), `goLive` (the open the take goes live in, which may be new after a rating given in the microphone wait) | `onRecordingReady`, which shows the recording only while that open is current, `showPlayback`, the card's player and Save | `tests/practice-hidden-time.spec.js` ("QA-86 a rating while the next Start waits"), mutant LF57 |
| The rating card (`state.rate`, `#rate-done`, `#rate-time`, `#rate-note`) | `resetRating` (a new open), `openMetricsPanel` (the step's "¡Listo!" when the clock runs out), `completeExercise` (a rating), `setPracticeUI` (drawn at every Start, go-live and stop; at go-live `clearTakeSummary` drops the last take's numbers and its "¡Listo!"), `goLive` (the note that the last take's rating stayed saved), `canSaveRatedTake` (a refused tap) | the learner: the time through `takeTimes`, hidden while a take is live; the note through `rateNote`, which leaves a waiting Start's card the stopped take's | `tests/finish-rating.spec.js` ("30 s más after a rating", "Otra vez after the clock ran out, unrated"), `tests/practice-hidden-time.spec.js` ("QA-92 the rating card through a take", "QA-86 a rating while the next Start waits"), mutants LF58 to LF65, LF61b, LF63b, LF65b |
| The way out "Puntuar ahora" kept (`state.pendingLeave`) | `leaveExercise` ("Puntuar ahora"); cleared by `startPractice` (a take started answers the question as "Seguir practicando"), `completeExercise` (a rating takes it), `leaveUnrated`, `forceOpenExercise` | `followRatedTake`, which goes there 400 ms after the rating while the open rated is still the one on the card; `leaveUnrated` | `tests/practice-hidden-time.spec.js` ("QA-96 a take started after Puntuar ahora keeps the learner on its page"), `tests/finish-rating.spec.js` ("Puntuar ahora on the way out lands on the question"), mutants LF85, LF86, LF86b, LF87 |
| The pitch game `state.pitchGame`, and the take's own copy `state.rate.pitch` | the frames of a live take (the game, reset by each Start before it goes live); `stopPractice`, which keeps the game of a take that went live | `fillPitchGameScores` (from the kept copy only), the stage's HUD and the mode's review (from the live game) | `tests/practice-hidden-time.spec.js` ("QA-86 a rating while the next Start waits"), mutants LF38, LF39 |
| The day ledger, per profile | `js/practice-days.js` (`record`, merge, rest days; a merge replays the rest bank from the days practised and spent, each under the plan it was practised on, so every device keeps the same one, QA-99) | Inicio's loop, Historial's days and minutes, `js/value-pulse.js`, reminders, sync | `tests/usage-calendar.spec.js`, `tests/redteam-home-retention.spec.js`, `tests/node/sync-join-laws.test.mjs` (QA-99; round 3 holds an older build's ledgers to what 91333a0's frozen file, `tests/fixtures/practice-days-91333a0.js.txt`, showed), mutants LF16 to LF18, SY118 to SY163 |
| Reminder config `vt_reminders_v1` | `VTReminders.saveTimes`, `answerSecondTime` and `settleSecondTime` (the dialog, each save judged against its opening, `beginEdit`, which also keeps when each new time entered the fields, when this opening switched the reminder on, and the not-owed marks it has seen stored), `markNotified` (while the plan is still settling, the times owed on either plan); `getConfig` reads a record from before `timesV` 2 as chosen, except a second 09:00, which goes aside as `pending2` | `isDue` and the way in on Inicio, through `activeTimes`: the chosen times the plan allows, in the order of the day, each once. A time is owed when it has passed and is in none of today's three sets: `toldMins` (written only by `markNotified`), `movedMins` (times a told reminder was moved to) and `skipMins` (times set or switched on after they passed, judged at the moment it happened, never at a later save: switched on by the save that finds the stored record off; written only while the reminder is on and only for times in the fields, and held by an open dialog for the rest of its day whichever tab wrote it). Inicio's way in and card are drawn again when the plan changes while Inicio shows; the notice box is saved as the browser's answer leaves it | `tests/redteam-home-retention.spec.js` (QA-80, QA-90, QA-93, QA-97), `tests/node/reminder-edit-paths.test.mjs`, `tests/reminder-plan-settling.spec.js`, `tests/retention.spec.js`, mutants LF12 to LF15, LF33 to LF36, LF45 to LF56, LF56b to LF56k, LF67 to LF84, LF93 to LF105, LF105b to LF105f, PT16 |
| The two weekly goals | `js/daily-loop.js` (days, in the loop) and the Pro goal picker (sessions, in goals) | Inicio's goal line and Historial's goal card | `tests/usage-calendar.spec.js`, `tests/weekly-goal-units.spec.js` (each surface names its unit, QA-84) |
| Licence and plan `vt_license_v1`, `vt_account_plan_v1` | `js/license.js` (follows storage in every tab: the same token is left alone, another is verified then swapped, a removal drops at once, and a follow never asks the worker; a purchase claim stopped by a sign-out stores nothing, checked after its signature check), `js/account.js` (on a sign-out removes the key itself where `license.js` is not loaded, and stops this tab's purchase claims, which every other tab stops when it hears billing's record go, QA-94; on a session the worker refused (401) keeps a paid licence no account brought, told from the stored token's payload on every page, for the buyer's next sign-in to link (QA-95); follows `vt_account_plan_v1` another tab stores for this tab's session, in memory, and writes it only while storage holds this tab's session (QA-95)) | `VTBilling.can` and every Pro gate | `tests/node/license-follow.test.mjs`, `tests/node/sync-cross-tab.test.mjs`, `tests/checkout-link-owner.spec.js`, `tests/plan-follow.spec.js`, `tests/tier-values.spec.js`, `tests/billing.spec.js`, mutants SY67 to SY69, SY75, SY78 to SY83, SY86 to SY91, SY96, SY102 to SY106, SY110 to SY115 |
| Purchase record `vt_billing_v1` | `js/billing.js` (return, claim, `forgetPendingClaim`), `js/account.js` (by key on a page without `billing.js`, `forgetWaitingPurchase`) | `getEntitlement`, `resumePendingClaim`, the Pro dialog, the return page's toast for a stopped claim | `tests/node/sync-cross-tab.test.mjs`, `tests/checkout-link-owner.spec.js`, mutants B142, B200, SY92, SY93, SY97, SY99 |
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
- A new listener of `VTAccount.onChange` that writes something every tab shares (storage, the worker): it must skip
  `how.followed`, or a tab that only followed a sign-in writes as if it had signed in. Sync's one exception is a single
  sync of what the tab holds unsent, behind the owner question (SY77); a change made signed in puts its account on
  record as it is made, so that sync asks before it sends another account's practice (SY94, SY95, SY98). SY63, SY65 and
  SY74 turn red for sync's own listener; a new listener needs its own case in `tests/node/sync-cross-tab.test.mjs`.
- A new page that loads `account.js` without `license.js`: a sign-out removes the licence key itself, and a test reads
  the key from `license.js` so a rename cannot leave it behind (SY75, SY86); a refused session leaves a paid licence no
  account brought, read from the stored token's payload, so the page needs nothing of `license.js` to decide it (SY102
  to SY105). Or without `billing.js`: its sign-out drops a purchase still waiting for its licence by key, and a test
  reads the key from `billing.js` and compares the statuses with billing's own sign-out (SY92, SY93, SY97). A new await
  in `VTLicense.claim` after the sign-out check would let a sign-out made during it be followed by a stored licence
  (SY91). A new reason a claim can stop needs its own toast in `claimToast`, or it falls through to a promise of a check
  (SY99).
- A new await in `admin.js` `boot()`: check `seq !== bootSeq` after it, or a boot overtaken by a followed sign-in draws
  over the newer boot's gate (SY107 to SY109). A new field the account panel reads from
  `VTAccount.getState().entitlement`: `followStoredPlan` replaces the entitlement with the four fields of
  `vt_account_plan_v1`, so the field must be one of them or be stored with them.
- A new mode that reports time: it reads `ctx.practicedSec`, the practice clock that stops while the page is
  hidden, and keeps no wall clock of its own (LF20).
- A new reader of the reminder's times: it goes through `VTReminders.getConfig` and `activeTimes`, or it tells a free
  learner's stored second time (LF33) or the old form's 09:00 (LF34), or silences a second time the learner typed
  (LF45). A new writer leaves `toldMins` to `markNotified`, and keeps each time's marks by its minute (`carryMarks`),
  never by its field's place: a told time taken out moves to one time new to the reminders, the earliest in the day
  first, whatever field holds either. Otherwise dropping a told first time silences the evening time kept, a paused time
  made the first is told at once, and the same two times remind twice or three times as they sit in the fields (LF68,
  LF69, LF81 to LF83). It keeps a "not owed" mark (`skipMins`) and a moved tell (`movedMins`) apart from a tell, or a
  time set up late and then moved never reminds, or a told time moved twice is told again (LF70 to LF73). It judges "set
  after it passed" at the moment a time entered the fields, or the reminder was switched on, in this opening
  (`noteEntries`, `switchOnLate`, kept in the edit), never at a later save, or a time set ahead never reminds once a
  later save comes after its minute (LF93, LF96, LF97). The reminder is switched on by the save that finds the stored
  record off and leaves it on: a record found on was switched on before, here or in another tab, and one switched off in
  another tab is switched on anew here (LF105d); off and on in one opening keeps the moment (LF97). A time drops its
  moment when it leaves the fields, a moment on another day is not late today, and a time another tab put in the record
  is taken with that tab's mark (LF94, LF95, LF98). It keeps the not-owed marks it has seen stored for the rest of the
  opening's day (`seenSkips`), and writes not-owed marks only while the reminder is on and only for times in the fields,
  or another tab's late switch-on is undone by a save here, an untick, or a time taken out and put back, and the time is
  told at once (LF99, LF100, LF105e, LF105f). It judges each save of the dialog against its opening (`beginEdit`) and
  keeps the fields as set, or a value typed on the way decides the record (LF56b, LF56f). While the dialog is open it
  writes the second time field only when the record holds another value, or "" from a half-typed time clears its parts
  (LF67). While it is closed it writes the record, or a field left half typed opens with its parts while the record has
  no second time (LF84).
- A new reader of the plan that decides what Inicio names or tells: the plan read on load can still be settling (a
  licence being checked or renewed, an account the worker has not answered). Inicio is drawn again on
  `VTBilling.onChange` (LF101), and `markNotified` covers the times owed on either plan while `planSettling` holds, or
  the second time is told on its own a moment later (LF102, LF103). A trial ending by the clock emits no change.
- A new export that reads the plan through another export of its module: `qa/promise-scan.mjs` derives these wrappers
  (`exportsReadingPlan`), so a gate through `VTReminders.activeTimes` is caught (LF79, LF80, PT16). A wrapper across
  modules is not derived: a new one is written into `BILLING_NAMES` by hand, with a guards mutant.

## Keeping the atlas true

[`state-machines/inventory.json`](state-machines/inventory.json) is this atlas as data: one owner for each `### <ID>.`
section under `docs/state-machines/`, sorted by document and id, with the files it lives in, its storage keys (key,
area, file), the events it listens to or sends (name, kind, file), the handlers it names (name, file) and the state
ids of each diagram under its heading. `keysNotOwned` lists the `vt_*` keys of the client that no section owns (the
test switches `vt_e2e`, `vt_debug` and the other `*_e2e` flags, a dead constant, a beacon latch and the skill sets'
keys), each with its files and the reason.

`tests/node/state-machine-atlas.test.mjs` holds the inventory to the code. It turns red when a `vt_*` key in `js/` or
a root page is in neither list (a key built from a prefix and a key a regular expression matches included); when a
listed key is not in its file in the form its area names (a `d1` table in the file's SQL, a `d1Row` key, value or
column inside a string, a `memory` variable by its declaration, a `kv` key in a string or as `env.NAME`); when a
listed event, handler or file is not there; when the worker's own router, asked through `handleRequest` with an
in-memory D1, does not serve a listed route with its method; or when a heading or a diagram's states differ. It also
holds the inventory to the docs, so that an entry cannot be dropped while a doc still names it: every `### <ID>.`
heading must be an owner's; every row of a document's summary table must be an owner's, and the files and the
storage keys the row names (`vt_*` keys, D1 tables and columns, row-key prefixes, IndexedDB names) must be in that
owner's lists; and every handler and event a section names in code format, which the section's own files define or
listen to, must be listed. Last, no owner may list fewer keys, events or handlers than its floor in the test's
`FLOORS`, so dropping an entry no doc names takes an edit to the test too. Each check has a control in the same file
that plants the defect in memory, and mutants AT1 to AT17 (the `lint` set of `qa/mutate.mjs`) plant it in the
repository.

When a key, event, handler or state changes, change the inventory in the same commit:

- A storage key: its `storageKeys` entry, or its `keysNotOwned` entry with a reason. A key built from a prefix
  (`"vt_x_" + id`, `` `vt_x_${id}` ``) is listed as the prefix; a pattern that matches keys is written with `(?:a|b)`
  groups, which the test expands. A key a summary row names goes in that row's owner.
- An event: its name, file and kind (`listens`: `addEventListener` or `on<name>`; `dispatches`: `new CustomEvent`,
  `Event` or `BroadcastChannel`; `callback`: `VTAccount.onChange(` and the like; `beacon`: `track("name")`;
  `observer`; `trigger`: a workflow's `on:` key or the worker's `scheduled()`; `route`: `METHOD /path` as the client
  requests it or the worker routes it).
- A handler: its name and the file that defines it.
- A state: the diagram's `states`, every id declared with `as` or standing beside `-->` (a composite that only opens
  with `state X {` is not one). A new diagram under a heading is a new `diagrams` entry; a new section with a state
  diagram, or a new `### <ID>.` section at all, is a new owner with a row in its document's summary table.
- A rename is a rename in the inventory, never a drop. Raise an owner's floor in `FLOORS` when it gains entries (the
  test lists the owners above theirs); lower it only in the commit that takes the entry out of the code and the doc.
- A section that names, in code format, an event its files handle for something else must not seem to handle it: say
  "the storage event" in words, as SH2 does.

Not checked: line numbers, only names, so a citation such as `js/app.js:9051` goes stale while its name stays true; the
method of a route the client requests, which is only looked for somewhere in its file (the worker's side is asked of the
worker); memory names in a summary row; and which entry a floor protects, since it counts entries (a swap of one for
another passes). The citations in each document's opening paragraph were checked again against `7e09247` on 2026-12-07
(QA-98), and so were the citations QA-98 corrected; the others are as of the date each document gives, except those the
fourth red team's corrections (QA-95 to QA-97) brought or changed, which are of commit `91333a0` and were checked on
2026-12-07.

## Decisions waiting on the owner

- **The weekly goal.** Inicio counts days ("Esta semana: 2 de 3–5 días") and Historial's Pro card counts sessions
  ("Sesiones esta semana: 4 · meta 3"). Main settled the confusion on 2026-11-27 by naming each unit on its surface
  (QA-84). One goal counted in days is still the route the loop and the habit research support, but it would
  reinterpret targets learners have already set, so it stays the owner's call.
- **A Web Lock for sync.** Every tab follows the stored session, and since the first red team only the tab that signed
  in syncs on the account's answer (and, since QA-95, only the tab that had a plan from the worker syncs on it: a tab
  that follows it from storage runs no round, RV4-XT-1). A per-origin lock or a leader tab would serialise the syncs
  that remain (a take saved in two tabs at once); it becomes worth it if two tabs' syncs are seen racing in the worker's
  logs.
- **The licence across tabs.** A licence another tab stores is now taken up at once, by signature only and without
  asking the worker (the first and second red teams), so a purchase made in one tab reaches the others, and two tabs no
  longer answer each other's writes. An open tab still lapses after the 72-hour licence: that must be fixed before a
  payment rail opens.
