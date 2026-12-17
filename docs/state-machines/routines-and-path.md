# Routines, days, reminders and Tu camino

This part of the app keeps track of what a learner practised and when: the guided routine they are walking through,
which local calendar days counted as practice, the rest days that bridge a missed day, the daily loop's memory (the
routine size, the weekly goal, surprises and milestones), the practice reminder, the Tu camino logros and stages with
which of them were already shown, and the report dialog and scoring that sit beside them. Each tab holds in memory the
"¿Terminar la rutina?" question (`js/app.js:2448`), the reminder banner (`state.remindDue`, `js/app.js:67`, `:10018`),
the rest-day notice already told (`lastRest`, `js/daily-loop.js:288`), Tu camino's watcher, lingering labels and
handover memory (`js/voice-path.js:581-585`, `:1087-1094`) and the report form (`js/reports.js:455`). sessionStorage,
also per tab, holds `vt_path_takes_v1` (`js/voice-path.js:537`), `vt_report_draft_v1` (`js/reports.js:35`),
`vt_value_prompt_<id>` (`js/value-pulse.js:566-568`) and `vt_wb_dismiss` (`js/app.js:9977`, `:10268`). localStorage,
shared by every tab of the browser, holds `vt_session_v1` (one per browser, `js/storage.js:10`, `:465-471`),
`vt_reminders_v1` (one per browser, `js/reminders.js:14`), `vt_ab_v1` (experiment arms, `js/experiments.js:25`), and per
profile `vt_days_v1`, `vt_loop_v1`, `vt_achievements_v1` and `vt_goals_v1` (`js/storage.js:8-25`; a profile other than
the main one reads `vt_prof_<id>_<key>`, `js/storage.js:142-146`). IndexedDB holds the recordings Historial lists
(`js/app.js:7913`). The worker keeps, per account, the D1 `progress` row, whose synced bag carries `days`, `loop`,
`achievements` and `goals` (`js/sync.js:1139-1142`, `workers/entitlements/src/schema.js:161`), and the D1 `reports`
table (`workers/entitlements/src/schema.js:256`). No KV key is involved in this part. Checked on 2026-11-26 against
branch `claude/project-thread-0x2uc3`, which is main plus the open PR #59; every line number below is that branch's.
Every citation in this paragraph is of commit `7e09247` (2026-12-01), checked again on 2026-12-07, and so are the
citations QA-98 corrected below.

In the diagrams, blue states are written to storage (localStorage, sessionStorage or D1) and white states are held
in memory or derived on each read. A note in each diagram says whether its states are kept per tab, per browser, per
profile, per account or per device. Most defects below are two copies of one state disagreeing: the browser's copy
of the days before the first pull against the account's, the browser-wide routine against the profile-scoped
ledger, a tab's banner against the stored session, two goals that count different things.

| Machine | Files | Where its state lives | What it decides |
| --- | --- | --- | --- |
| [R1. Guided routine session](#r1-guided-routine-session) | `js/session.js`, `js/app.js`, `js/daily-loop.js`, `js/session-sets.js` | `vt_session_v1` (per browser), tab memory | Which step of which routine is open, and whether it is paused or done |
| [R2. Day ledger rows](#r2-day-ledger-rows) | `js/practice-days.js`, `js/app.js`, `js/sync.js` | `vt_days_v1.days` per profile, synced | Which local days counted as practice, and what each day was |
| [R3. Rest-day bank](#r3-rest-day-bank) | `js/practice-days.js`, `js/reminders.js`, `js/daily-loop.js` | `vt_days_v1.rest` and `restJustUsed`, tab memory | Whether a missed day is bridged, and whether the learner is told |
| [R4. Daily loop memory](#r4-daily-loop-memory) | `js/daily-loop.js`, `js/sync.js` | `vt_loop_v1` per profile, synced | The routine size, the weekly day goal, surprises, milestones, the Tu camino switch |
| [R5. Home start panel](#r5-home-start-panel) | `js/daily-loop.js`, `js/app.js`, `index.html` | DOM, derived on each redraw | What home's one button offers |
| [R6. Routine completion verdict](#r6-routine-completion-verdict) | `js/daily-loop.js`, `js/session-sets.js` | none of its own (reads today's row) | Whether a finished routine counts as today's basics |
| [R7. Practice reminder](#r7-practice-reminder) | `js/reminders.js`, `js/app.js`, `index.html` | `vt_reminders_v1` (per browser), tab memory | Whether to remind now, and whether the banner stays |
| [R8. Value pulse, the sessions goal and the upgrade prompt](#r8-value-pulse-the-sessions-goal-and-the-upgrade-prompt) | `js/value-pulse.js`, `js/app.js` | derived; `vt_goals_v1`; `vt_value_prompt_<id>`; reads `vt_week_plan_v1` | Historial's numbers, the Pro sessions goal, which upgrade moment to show |
| [R9. Loop and set dialogs](#r9-loop-and-set-dialogs) | `js/daily-loop.js`, `js/session-sets.js`, `js/app.js` | DOM, tab memory | Whether a completion card, the cards collection or the sets sheet is open |
| [R10. Voice-type finder and its kept results](#r10-voice-type-finder-and-its-kept-results) | `js/voice-entry.js`, `js/voice-finder.js`, `js/voice-type.js`, `js/storage.js`, `js/app.js`, worker `voice-calibration.js` | `vt_voice_type_v1` per profile, this device only; tab memory; D1 `voice_labels` and `voice_calibration` | Which screen of the test is open, which voice types the home card and the result name, and which anchors score them |
| [P1. Tu camino earned and seen flags](#p1-tu-camino-earned-and-seen-flags) | `js/voice-path.js`, `js/storage.js`, `js/sync.js` | `vt_achievements_v1` per profile, synced as a union | Which logros and stages are earned, and which were shown |
| [P2. News on one page](#p2-news-on-one-page) | `js/voice-path.js`, `js/app.js` | tab memory and DOM | What the home button and the card call new |
| [P3. Hide switch](#p3-hide-switch) | `js/voice-path.js`, `js/daily-loop.js` | `vt_loop_v1.pathOff` per profile, synced | Whether Tu camino is shown |
| [P4. Experiment arm and exposure](#p4-experiment-arm-and-exposure) | `js/voice-path.js`, `js/experiments.js` | `vt_ab_v1` per browser | Whether this browser is served Tu camino, and whether it counted as exposed |
| [P5. Handover wait, as Tu camino sees it](#p5-handover-wait-as-tu-camino-sees-it) | `js/voice-path.js`, `js/sync.js` | tab memory, `vt_sync_handover_v1` | Whether Tu camino may write or announce anything |
| [P6. This tab's takes, for the warm-up logro](#p6-this-tabs-takes-for-the-warm-up-logro) | `js/voice-path.js`, `js/practice-days.js` | `vt_path_takes_v1` (per tab) | Whether a song came after a warm-up in this tab today |
| [P7. Jump from the home button to the card](#p7-jump-from-the-home-button-to-the-card) | `js/voice-path.js`, `js/app.js` | tab memory | Whether Historial scrolls to the card once drawn |
| [P8. Historial and the design-b progress tabs](#p8-historial-and-the-design-b-progress-tabs) | `js/app.js`, `js/site-layout.js` | tab memory, DOM; reads `vt_progress_v1`, `vt_reviews_v1` and `vt_days_v1` per profile and IndexedDB `vt_recordings_db` | Which progress view is drawn, and when |
| [P9. Report dialog](#p9-report-dialog) | `js/reports.js` | `vt_report_draft_v1` (per tab), D1 `reports` | Which step of a report is on screen, and whether the draft is kept |
| [P10. Scoring](#p10-scoring) | `js/metrics.js` | none (pure function) | A take's score from its rating |

## Routine and day machines

### R1. Guided routine session

**What it is for.** A guided routine (today's basics, the daily class, a goal set or a catalog route) is a list of
exercise ids walked one step at a time. The stored session holds the list, the current index and a status
(`js/session.js:33-56`), and every routine control reads it again from localStorage (`js/session.js:58-60`), so two
tabs walk one shared index.

```mermaid
stateDiagram-v2
  direction LR
  state "No session, key absent" as NoSession
  state "Active, step i" as Active
  state "Paused, step i" as Paused
  state "Completed, index past the end" as Completed
  state "Asking to end, tab memory" as Asking
  [*] --> NoSession
  NoSession --> Active : start a routine
  Completed --> Active : start a routine
  Paused --> Active : a new start overwrites it
  Active --> Active : Siguiente, Saltar or rated Save
  Paused --> Paused : Siguiente or Saltar, still paused
  Active --> Paused : Pausar
  Paused --> Active : Reanudar, Continuar, Start
  Active --> Completed : the last step passed
  Paused --> Completed : the last step passed
  Active --> Asking : Terminar past step 1
  Paused --> Asking : Terminar past step 1
  Asking --> Active : No or Escape, was active
  Asking --> Paused : No or Escape, was paused
  Asking --> NoSession : Si, cleared
  Active --> NoSession : Terminar on step 1
  Paused --> NoSession : Terminar on step 1
  note right of Completed
    vt_session_v1 is one per browser, read with
    the bare key, so every tab, profile and account
    sees the same session. Nothing expires it.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Active,Paused,Completed stored
```

**Invariants.**
- `status` is `completed` exactly when `index >= order.length` (holds: `js/session.js:91-94`).
- A press of Siguiente or a rated Save moves one step, not two (holds: `js/app.js:8013`, `:6811-6814` advance only
  when `currentExerciseId()` is the open exercise).
- Each learner record belongs to one profile. Broken: the session is read and written with the bare key
  (`js/storage.js:465-471`) while days, loop, progress and plan use `scopedKey` (`js/storage.js:142-146`,
  `:530-542`), and `clearProfileData` does not list it (`js/storage.js:416`). See SM-RTN-03.
- Throwing a place away asks first. Holds for Terminar (`js/app.js:2366-2375`); broken for every new start, which
  overwrites without a word (`js/session.js:54`). See SM-RTN-08.
- `completedIds` includes skipped steps (`js/session.js:86-101`), so it does not mean "practised"; nothing outside
  `js/session.js` reads it.
- Nothing expires a session: `startedAt` and `pausedAt` are written (`js/session.js:47-48`, `:66`) and never read.
  See SM-RTN-07.

**Talks to, and the copy it can disagree with.** Starts come from the loop (`js/daily-loop.js:1415-1424`), goal sets
(`js/session-sets.js:740-755`), the guided-session button and the reminder's start button (`js/app.js:8072`,
`:9626-9630`), all through `startStructured` (`js/app.js:7948-7966`). Each step credits the day ledger through
`recordPracticeIfDue` (`js/app.js:2947-2988`), and the last one hands the session to the goal set or the loop for
the verdict (`js/app.js:8020-8027`). The open session owns home's start panel (`js/daily-loop.js:1391-1394`,
`js/app.js:2220-2264`). Three copies can disagree with it. Another profile's or account's view of the browser-wide
key (SM-RTN-03). Another tab's in-memory routine screen: Terminar in tab A clears the key, and tab B's banner and
Siguiente are not reconciled (SM-RTN-09). And two tabs on the same last step: the second Siguiente finds the session
completed, does not advance it, and still calls `onRoutineComplete` (`js/app.js:8013-8027`), so the basics and the
completion count are recorded twice (`js/daily-loop.js:993-995`). After a reload a paused session toasts "Tienes una
sesión en pausa" (`js/app.js:12074-12077`).

### R2. Day ledger rows

**What it is for.** One row per local calendar day on which anything was practised, kept apart from the progress
history so a streak is not capped at 50 takes and turns over at local midnight, not UTC
(`js/practice-days.js:1-19`, `:49-53`). A day counts once it holds a take, 60 seconds or a rated save
(`js/practice-days.js:132-134`). What each day was (done, rest, missed, before, today, future) is derived on every
read and never stored (`js/practice-days.js:232-240`).

```mermaid
stateDiagram-v2
  state "No row" as NoRow
  state "Counted, a take, 60 s or saved" as Counted
  state "Counted, with basics" as Basics
  [*] --> NoRow
  NoRow --> Counted : auto record or rated Save
  NoRow --> Counted : backfill from old takes
  NoRow --> Counted : pull brings another device
  Counted --> Counted : more takes and seconds
  Counted --> Basics : routine verdict counted
  Basics --> Basics : another routine counted
  state DerivedOnRead {
    state "before the first day" as Before
    state "today, still open" as Today
    state "done" as DayDone
    state "missed" as Missed
    state "rest, in rest.used" as Rest
    state "future, dated after today" as Future
    Today --> DayDone : counted before midnight
    Today --> Missed : midnight, nothing counted
    Missed --> Rest : a later read spends rest
  }
  note right of Basics
    vt_days_v1 per profile and per browser,
    synced in the bag as days. A merge keeps the
    larger sec and n of each row and unions ex.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Counted,Basics,Rest stored
```

**Invariants.**
- A day key is the local day when the practice was recorded; a rated take keeps the day it was sung
  (`js/app.js:6727-6735`, `js/practice-days.js:313-315`).
- Rows only grow on one device. A merge takes the maximum, every exercise id up to 256 in id order (24 before QA-99
  round 2), the longer routine of the day and the plan the day was practised on, Pro if either copy says so
  (`js/practice-days.js:572-664`, QA-99). The handover split can move days out: a day the owner sang nothing on goes
  whole, and on a day both sang the owner keeps their own exercises and not the newcomer's rating
  (`js/sync.js:856-882`, `:918`, QA-99 round 2).
- `read()` is not a pure read. It backfills, earns and spends rest days, and writes a synced change
  (`js/practice-days.js:295-310`), and every home, Historial, reminder and value-pulse render calls it through
  `summary`, `span` or `countDays` (`js/practice-days.js:433`, `:495`, `:507`). Since QA-99 round 5 (F2) it does
  that once for each stored ledger and day: read again unchanged on the same day, the ledger is returned as stored
  (`lastRead`, `js/practice-days.js:285`), since the housekeeping would change nothing (a page load read a ten-year
  ledger 42 times, each a replay of every day).
- Since PR #59 (QA-77) a take's seconds exclude time with the page hidden (`js/app.js:8524-8547`), so a row no longer
  counts half an hour in another app as practice.

**Talks to, and the copy it can disagree with.** It feeds home's aside and panel, the Historial calendar, the
heatmap, the Plan week, the reminders and the goal sets' "Hecho hoy". Two tabs of one browser add up, because
`record()` reads storage again first (`js/practice-days.js:328-329`). Two devices disagree until a pull, and the merge
keeps the larger figure rather than the sum (SM-SYN-12 in [accounts-and-sync.md](accounts-and-sync.md)). Before this
page load's first pull, which is scheduled 8 seconds after load (`js/sync.js:44`, `:1956`), the browser's copy lacks
the other devices' days, and the render-time reads act on it (SM-RTN-01, SM-RTN-05). A row recorded in a time zone
ahead of the current one reads as "future" while it already counts in `practiceDays` (`js/practice-days.js:238-239`,
`:436`).

### R3. Rest-day bank

**What it is for.** A rest day is earned by practising (one per six counted days, up to 2, or 3 with Pro) and spent
on a day that was really missed, so the streak survives a bad day (`js/practice-days.js:23-28`, `:170-176`,
`:257-274`). The notice that one was spent is said once, on home or in a toast.

```mermaid
stateDiagram-v2
  state RestDays {
    state BankCount {
      state "Empty, 0" as Empty
      state "Partial, below the cap" as Partial
      state "Full, at the cap" as Full
      [*] --> Partial : first read, 1, or backfill
      [*] --> Full : backfill reaches the free cap of 2
      Partial --> Full : 6 more counted days
      Empty --> Partial : 6 more counted days
      Full --> Full : 6 more days at the cap, lost
      Partial --> Empty : a read spends the last
      Full --> Partial : a read spends some
      Full --> Empty : a read spends all
    }
    --
    state Notice {
      state "nothing to tell" as Quiet
      state "pending, restJustUsed" as Pending
      state "told, lastRest in tab memory" as Told
      [*] --> Quiet
      Quiet --> Pending : a spend
      Pending --> Told : retention chrome, ackRest
      Pending --> Quiet : a merge drops the notice
      Told --> Quiet : the next local day
    }
  }
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Empty,Partial,Full,Pending stored
```

The bank and its notice are per profile and per browser in `vt_days_v1`, synced in the bag; `lastRest` is per tab
(`js/daily-loop.js:966-971`). A spend happens in whichever tab or device reads first on the new day.

**Invariants.**
- A rest day is spent only on a day that was really missed. Broken before the first pull, when the browser's copy
  lacks a day practised on another device (SM-RTN-01). Since QA-99 round 2 the rest day comes back: a merge does not
  charge a spent day any copy shows practised (the day stays in the spent list, which only grows), and a take rated
  after midnight on a covered day gives it back on the device at once (since round 4 every record and read works
  the bank out from the days as a merge does, `settle`, `js/practice-days.js:187-194`).
- A gap is covered whole or not at all (the comment at `js/practice-days.js:250-256`). Broken across successive
  reads: each opening spends the gap so far (`js/practice-days.js:262-265`). See SM-RTN-06.
- A sync never mints a rest day (holds since QA-99 in any order: the merge works the bank out from the union of
  days practised and rest days spent, replaying the earning rule under the plan each day was practised on,
  `js/practice-days.js:859-913`; `tests/node/sync-join-laws.test.mjs` checks it against the rules written out in
  the test over 10,000 generated triples, and checks that a device's ledger merged with itself, or with an earlier
  copy of itself, shows what the device shows). Since round 2 it gives back a rest day spent on a day another copy
  shows practised, and forgives a spend two offline devices made past the bank once the next practice day has
  passed, rather than take the next rest day the learner earns. Round 3 states what that forgiving gives (F3, kept
  by choice): never a rest day no device paid for and never a bank past the cap, but it can show more rest days than
  one device singing the same days would have, up to a whole bank per device for two devices offline, and one for a
  device that recorded a later day before an earlier one (a clock set back, a flight west). Since round 4 the bank
  is no count the device keeps: every read and record works it out from the days as a merge does, on the device's
  own clock (`settle`, `js/practice-days.js:187-194`, `read`, `:295-310`), so the device shows what the next sync
  shows on the same clock, also after a take sung with the clock set back four days or more (D2: round 3 kept the
  bank of the wrong clock, one above the sync). The cost, stated in docs/41 QA-99: while the clock is set back, a
  rest day spent on a day now after tomorrow shows uncharged, as the merge on that clock shows it, until the clock
  is right; while it runs ahead, a day sung ahead earns on that clock and the rest day goes once the clock is right,
  until the day is tomorrow. Working the bank out again can take a rest day back on the device: a take rated two
  weeks late on a day before every other makes an earlier day the twelfth, which earned nothing at the cap before a
  later day spent one, so the device shows the 1 every merge shows where it showed 2 (pinned in the test). Round
  2's window, as round 4 leaves it: a day sung while the clock ran ahead earns while the clock reads it, then, once
  the clock is right, on the device and in a merge alike only once it is tomorrow (free, days 0 to 4 and day 7 sung
  ahead: 2 on the clock run ahead, 1 on the device and after a sync on day 5, 2 again in a sync on day 6, where the
  device's read spends it on day 5; pinned).
- The bank is not trimmed when Pro lapses: `normalize` keeps 3 (`js/practice-days.js:101`), and the replay only stops
  adding at the cap of each day's plan (`js/practice-days.js:871`). Since QA-99 round 2 a merge keeps them too: a
  day that counts records the plan it was practised on (`pro`, `js/practice-days.js:370-371`), and the replay banks
  its rest day under that plan's cap; a record made while Pro on a day that read free raises it to Pro (round 3,
  F9). A ledger backfilled from saved takes marks its rows free, as the device credited them. Since round 4 a
  counted row with no plan, in any copy and on every read, is given the one plan for all such rows of its copy that
  gives back the bank the copy holds, under this build's rule (`replayRest`) or the older build's: free when free
  does, Pro when the bank is 3 or when only Pro does and the device is Pro, else free (`legacyPlan`,
  `js/practice-days.js:769-781`; `stampCopy` in every `ledgerOf`, `stampLegacy` on every read that finds such a
  row). Since round 5 (F1) the device's own copy, read by `stampLegacy` (`js/practice-days.js:794-802`), is the
  proof whatever the licence reads now: where only Pro gives its bank back it reads Pro on a free device too,
  unless a day it spent a rest day on counts as practised, which is what an older merge of two devices leaves (its
  bank then another device's); a copy from outside (a merge, `VTDays.clean`) still needs a Pro device. Since
  round 6 (M2) every merge and split of this browser's own bags reads its ledger the same way first (`VTDays.own`,
  `js/practice-days.js:813-818`, through `ownBag`, `js/sync.js:1197-1199`), so a sync or a handover that comes
  before the upgraded page's first read leaves what that read would.
  No mark says it was done: a tab or a device still on 91333a0 strips every plan at its sync and writes rows with
  none, and round 3's `stamped` mark left those rows bare (QA-99 round 4, A1 to A3). So a lapsed Pro learner's
  three rest days and a free learner's two survive the first sync on either plan. The cost, stated in docs/41
  QA-99: the plan of each day is lost with the strip (a ledger sung on both plans comes back on one); a lapsed Pro
  learner whose copy holds 2 or fewer, which only Pro gives back, is read free on a free device, one rest day fewer,
  when the copy comes from outside or shows a practised day it spent a rest day on (two devices on the older build,
  or a covered day rated later); and a learner never Pro whose own copy older merges put together with no such day
  reads Pro when only Pro gives its bank back (6 of 1,600 in the round-5 probe; red team 6: 17 of 4,000 with two
  devices split by weekday and weekend, 3 of 4,000 at random, 0 of 4,000 on one device daily, one at bank 3). A
  copy with no bank to go by is read free.

**Talks to, and the copy it can disagree with.** The streak and best run (`js/practice-days.js:418-428`, `:440-454`), home's
streak and rest lines (`js/daily-loop.js:995-1002`, `:1098-1103`), Historial's ☾ marks, the classic arm's toast
(`js/app.js:9304-9321`), the value pulse's `restBank`, and Pro's `extra_freezes` (`js/practice-days.js:119-129`). The
first tab to draw the retention chrome acknowledges the notice (`js/reminders.js:264-271`), so other tabs never say
it, and a merge drops `restJustUsed` altogether (`js/practice-days.js:907-912`). Since QA-99 a merge derives the bank:
it replays the days practised and the days spent, both of which only grow, so two devices' copies reconcile to one
bank whichever device merges them. A device no longer cuts its spent list to the last 120
(`js/practice-days.js:266-272`): the replay would give a dropped day back. Round 2 adds one optional field, `pro` on
a day row, and reads every copy through `ledgerOf` (`js/practice-days.js:677-691`): a day key must be a real
`YYYY-MM-DD` date, from 1900 on since round 3 (a phone that woke up in 1970 keeps that day's practice, F7), a spent
day too and not before that copy's first practice day, and only a day from 2000 up to tomorrow earns or costs a rest
day (`restDays`, `js/practice-days.js:632-637`, which every read and the replay count with since round 3, F2, so a
sync leaves `read()` nothing to write). Since round 4 a read writes only when the days, the bank or the spent days
change, and the count an older build keeps (`earnedAt`) is written as that build counts it, six for every six
practised days of any date (`earnedFor`, `js/practice-days.js:885-887`), so a tab of each build stops after one write
each (A4: they wrote each other's count back for ever). The account's copy is cleaned the same way before any merge
or handover (`VTDays.clean`, read by `js/sync.js` `normalizeBag`) and, since round 3, when "use my saved progress"
installs it (`installPulledBag`, `js/sync.js:1751-1757`, F10). Each part of a handover carries its own rest record,
the one its own days earn (`splitDays`, `js/sync.js:981-984`, F4). Since round 5 each rest day the shared browser
spent goes with the read that spent it: a read covers a whole gap up to the day before it, so a run of spent days
ending on day e was spent on day e + 1 (`readDays`, `js/practice-days.js:970-979`); the owner's before the
handover's day, the newcomer's after it, and on that day the owner's when the owner sang it and their bank then,
their own take of the day counted, paid for all of it (`ownerSpentOn`, `js/practice-days.js:990-999`), else the
newcomer's (`split`, `js/practice-days.js:953-962`; round 4 went by the first day practised on or after it, which
gave the owner's own opening after their last take to the newcomer: F3). On a day both sang, each part's row takes
its own person's plan, from the owner's day before or the newcomer's day after (`ownPlans`, `js/sync.js:953-962`,
F4: the shared row says Pro when either was), and free where a part has no such day (round 6, M1: the shared row's
Pro may be the other person's, and the licence the split runs on, the newcomer's session or the one after it left,
proves neither; a Pro person whose part holds that day alone banks a rest day earned on it under the free cap). So
the owner's part shows what the owner alone shows; one gap two reads covered in turn (the owner's opening, then the
newcomer's first read), an owner who opened on the handover day without singing, and a plan changed on the
handover day or before that person's next day there are not told apart (stated in docs/41 QA-99).

### R4. Daily loop memory

**What it is for.** The loop's own memory per profile: the routine size the learner picked, the weekly goal in days,
the Tu camino switch, milestones and surprises already told, comebacks and finished routines
(`js/daily-loop.js:420-463`).

```mermaid
stateDiagram-v2
  state "Absent" as LoopAbsent
  state LoopStored {
    state Tier {
      state "no size picked" as TierNone
      state "min, ess or class, tierAt" as TierPicked
      [*] --> TierNone
      TierNone --> TierPicked : chip, start, or routine done
      TierPicked --> TierPicked : another size
    }
    --
    state Goal {
      state "3-5 by default, no goalAt" as GoalUnset
      state "2-3, 3-5 or 5-7, goalAt" as GoalChosen
      [*] --> GoalUnset
      GoalUnset --> GoalChosen : goal selector
      GoalChosen --> GoalChosen : goal selector
    }
    --
    state Surprise {
      state "since s, none today" as Waiting
      state "surprise drawn today" as Drawn
      [*] --> Waiting
      Waiting --> Waiting : routine done, no draw
      Waiting --> Drawn : roll, pity at 7, comeback
      Drawn --> Waiting : the next day
    }
  }
  [*] --> LoopAbsent
  LoopAbsent --> LoopStored : first readLoop writes it
  note right of LoopAbsent
    vt_loop_v1 per profile, synced in the bag as loop.
    A merge keeps the latest-dated size, goal and switch,
    unions the rest, and keeps the seed of this device.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class TierPicked,GoalChosen,Drawn stored
```

**Invariants.**
- At most one surprise a day, but per device only: the check reads this copy (`js/daily-loop.js:830-831`), and two
  devices finishing on one day each draw one; the merge keeps both cards and one surprise row, the one whose text
  sorts first, the same on every device (`js/daily-loop.js:537-546`, QA-99).
- The daily roll is the same on every device once they have synced: since QA-99 the merge keeps the smaller of the
  two seeds (`js/daily-loop.js:533-542`). Before, it kept each device's own (`A.seed`) and never settled. Two devices
  that have not synced yet still roll their own. Two copies with no seed merge to none rather than to a random one,
  and the device that reads that copy draws a seed and keeps it (`js/daily-loop.js:465-481`, QA-99 round 2). Since
  round 3 only a plain object is a stored loop: nothing stored, or an array, is replaced by a new loop written once,
  so the roll does not change from one read to the next (F6; 91333a0 also wrote on the first read).
- A milestone is told on the exact count only (`js/daily-loop.js:907-911`), so a pull that jumps past one never
  tells it.
- A choice beats a default across devices: size, goal and switch follow the later time stamp
  (`js/daily-loop.js:506-526`); a tie (the same moment, or no time on either side) goes by an order of the values,
  so every device keeps the same one (QA-99).

**Talks to, and the copy it can disagree with.** Home's panel and aside, the completion card, Tu camino (`pathOff`,
`goal`, `js/voice-path.js:191-195`, `:336-342`) and the experiments' exposures. Its goal is one of two weekly goals:
Historial's Pro card counts takes against `vt_goals_v1.weeklySessionsTarget` instead (SM-PTH-01). The merge builds a
new object from the fields it knows (`js/daily-loop.js:574-590`), so a tab still running an older build drops fields
added later (SM-PTH-08).

### R5. Home start panel

**What it is for.** In the loop's arm of `loop_home_2026_10` (`js/daily-loop.js:602-608`), the start panel has one
primary button, and its copy says where the learner's day stands (`js/daily-loop.js:1240-1248`). The state is drawn
into the DOM on every redraw and stored nowhere.

```mermaid
stateDiagram-v2
  state "Classic arm, old panel" as Classic
  state "First, no practice day yet" as First
  state "Guided, the session copy" as Guided
  state LoopPanel {
    state "go" as Go
    state "sang, practised, no basics" as Sang
    state "back, gap not covered" as Back
    state "done, basics finished" as PanelDone
    Go --> Sang : a take counts today
    Back --> Sang : a take counts today
    Go --> PanelDone : routine verdict counted
    Sang --> PanelDone : routine verdict counted
    Back --> PanelDone : routine verdict counted
    PanelDone --> Go : new day and a redraw
    Sang --> Go : new day and a redraw
    Go --> Back : new day after an uncovered gap
    Sang --> Back : new day after an uncovered gap
    PanelDone --> Back : new day after an uncovered gap
  }
  [*] --> Classic : classic arm
  [*] --> First : loop arm, no counted day
  First --> Sang : first counted day
  First --> Guided : a session is open
  LoopPanel --> Guided : a session is open
  Guided --> LoopPanel : session ends or completes
  note right of Guided
    DOM per tab, derived from vt_days_v1,
    vt_loop_v1 and vt_session_v1 on each redraw.
  end note
```

**Invariants.**
- The loop panel needs a counted day and the loop's arm (`js/daily-loop.js:1372-1387`).
- One primary button (`js/daily-loop.js:1354-1357`); a done day keeps it, quietly.
- A comeback is offered the Mínimo unless a size was picked today (`js/daily-loop.js:733-736`). Broken while a
  session from an earlier day is open, which outranks it (SM-RTN-07).

**Talks to, and the copy it can disagree with.** `VTDays.summary`, `vt_loop_v1`, `vt_session_v1` through
`guidedOpen()` (`js/daily-loop.js:1139-1145`), and the experiments. It is redrawn when home is shown
(`js/app.js:1969-1972`), when the tab is shown again (`js/app.js:9637-9645`), on another tab's storage event
(`js/app.js:9703-9709`) and after a sync pull (`js/app.js:11623`). A page left visible over midnight keeps
yesterday's state until one of those happens. Before the first pull it can say "back" or "Usamos un día de
descanso" and contradict itself 8 seconds later (SM-RTN-01).

### R6. Routine completion verdict

**What it is for.** When basics or the daily class runs to its last step, the loop decides whether it counts as
today's basics: at least half its steps must be in today's ledger row (`js/daily-loop.js:978-1022`). A goal set ends
on its own card with "Practicaste n de N pasos" and no verdict (`js/session-sets.js:1005-1016`, `:957-971`).

```mermaid
stateDiagram-v2
  direction LR
  state "Last step passed" as Finished
  state "Not counted, toast" as NotCounted
  state "Counted, first today" as CountedFirst
  state "Counted again" as CountedAgain
  state "Set card, n of N" as SetCard
  state "Plain toast" as Plain
  [*] --> Finished
  Finished --> SetCard : path set
  Finished --> NotCounted : under half in the row of today
  Finished --> CountedFirst : half in the row of today
  Finished --> CountedAgain : half, basics already today
  Finished --> Plain : catalog route or loop off
  note right of NotCounted
    No state of its own, judged per tab.
    It reads the vt_days_v1 row of today only,
    not what this session practised.
  end note
```

**Invariants.**
- The verdict is about this routine. Broken: it asks which of the routine's ids are in today's row
  (`js/daily-loop.js:984-986`), so a routine that crosses midnight, or is resumed on a later day, is judged by the
  last day alone (SM-RTN-04).
- Steps practised earlier today and skipped in the routine still count (by design, `js/daily-loop.js:985`).

**Talks to, and the copy it can disagree with.** It writes `basics` through `markBasics`
(`js/practice-days.js:397-407`), the size and completion count to `vt_loop_v1` (`js/daily-loop.js:994-1001`), draws a
surprise on the first finish (`js/daily-loop.js:1004`), and tells Tu camino of a finished set
(`js/session-sets.js:1012`). Two tabs on the same last step both run it (R1).

### R7. Practice reminder

**What it is for.** An opt-in reminder at one time (two with Pro), shown as a banner while the site is open and, when
allowed, as a browser notification (`js/reminders.js:47-66`, `:510-545`). Since PR #59 (QA-80, QA-90, QA-93, QA-97) each
time is told once: `markNotified` adds every passed time still owed to today's `toldMins` (for `lastNotifiedDay`,
`js/reminders.js:320-325`). While the plan is still settling (the licence being checked, a stored token not valid yet,
or a signed-in account the worker has not answered, `js/reminders.js:304-312`) it covers the times owed on either plan,
so one tell covers the evening's two times when Pro comes back a moment later. `isDue` is true when a passed time the
plan of the moment allows is in none of today's three sets, `toldMins`, `movedMins` and `skipMins`
(`js/reminders.js:222-256`).

```mermaid
stateDiagram-v2
  state "Off" as Off
  state StoredOn {
    state "Nothing owed now" as Owed0
    state "Due, a time passed untold" as Due
    state "Some times told, moved or not owed today: toldMins, movedMins, skipMins" as Told
    [*] --> Owed0
    Owed0 --> Due : a time passes, seen at a render
    Due --> Told : banner or notification marks it, on either plan while the plan settles
    Told --> Due : a time not in the set passes
    Told --> Told : the dialog's fields changed, judged by minute against its opening, a told time taken out moves to a new time
    Told --> Owed0 : local midnight
    Due --> Owed0 : practised today
  }
  state BannerInTab {
    state "Hidden" as BannerHidden
    state "Shown, state.remindDue" as BannerShown
    [*] --> BannerHidden
    BannerHidden --> BannerShown : due at a render
    BannerShown --> BannerHidden : practised today
    BannerShown --> BannerHidden : Cerrar or start button
    BannerShown --> BannerHidden : another day
  }
  [*] --> Off
  Off --> StoredOn : switched on
  StoredOn --> Off : switched off
  note right of Off
    vt_reminders_v1 is per browser, not per profile,
    not synced. The banner is per tab. Due is noticed
    only at a render, there is no timer.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Owed0,Due,Told stored
```

A time that becomes a reminder after it has passed today is not owed (`skipMins`): a time new to the reminders put in
after its minute, or every passed time when the reminder is switched on after it. The first reminder is the next one.
Both are judged at the moment it happened, kept in the edit: when the time first entered the fields (`noteEntries`), and
the save of this opening that found the stored reminder off and left it on (`switchOnLate`), never at a later save
(`js/reminders.js:327-382`). A time set at 5:58 p.m. for 6:00 p.m. stays owed when the notice box is ticked at 6:00:30
p.m., and off and on again in one opening is as if it had stayed on. A reminder found on was switched on before:
switched on in another tab at 5:00 p.m., the 6:00 p.m. stays owed when this dialog saves at 7:00 p.m.; switched off
there and on here after a time, it is switched on here. A time that leaves the fields and is typed again is set again
then, and a time set on another day (a dialog left open past midnight) is not set late today. A time another tab put in
the record first is taken with that tab's mark. An open dialog keeps the not-owed marks it has seen stored for the rest
of its day (`seenSkips`), whichever tab wrote them, so a reminder another tab switched on after its time is not made
owed by this dialog's save, an untick and a tick here, or the time taken out and put back. Not-owed marks are written
only while the reminder is on, and only for times in the fields. A time that reminded as the dialog opened keeps its own
marks, in whichever field it ends. Each time told today (or moved to from a told one) that the learner takes out moves
to one time new to the reminders, the earliest in the day first, whatever field holds either. That time is a moved tell
(`movedMins`), not told again that day, after any number of moves. A new time already past takes a move first, so one
tell silences one time and no more. A "not owed" mark is no tell, so a time set up late and then moved to a later time
reminds. A time told while the dialog is open stays told, and no save writes a tell, so another tab's save is never read
as one (`js/reminders.js:384-422`). Every save of the dialog is judged against the record as the dialog opened
(`js/reminders.js:424-476`, `js/app.js:10166-10189`, `:10229-10244`): a time field saves at each key, and the values typed
on the way decide nothing. The fields are kept as set, two equal ones as two. An emptied first field is not saved
(`js/reminders.js:444-447`, `js/app.js:10267-10269`). While the dialog is open, the redraw writes the second field only
when the record holds another value, so a time half typed, which reads "", keeps its parts. While it is closed the
redraw writes the record, so the dialog opens on it and a field left half typed opens empty (`js/app.js:9901-9909`).

**Invariants.**
- Each configured time is told at most once a day. Since PR #59 this holds for two times; before it, one flag for the
  day let the first time spend it (SM-RTN-02).
- Never for a day already practised (`js/reminders.js:137`). Broken before the first pull, which judges on this
  browser's copy of the days (SM-RTN-05).
- The second time is saved only when chosen. Since PR #59 the field starts empty (`index.html:1119`); since QA-90 a
  record from before `timesV` 2 keeps its second time unless it is 09:00, which goes aside as `pending2` and is asked
  about under the field, in a block whose note ends with the question and names the group of its two answers, or
  equals the first, which goes (`js/reminders.js:90-95`, `js/app.js:9883-9893`, `index.html:1124-1130`). The 09:00
  leaves the record on an answer, or when the dialog closes on fields that settle it (`js/reminders.js:361-372`,
  `js/app.js:10121-10132`). On a plan without a second time the stored one is kept through saves and said to be paused,
  unless it equals the first, and the line describes the first time field while it shows (`js/app.js:9901-9911`,
  `:10185-10200`).

**Talks to, and the copy it can disagree with.** `VTDays.summary` for "practised today" and days away
(`js/reminders.js:82-104`), the loop's Mínimo for the minutes (`js/reminders.js:150-162`), the Notification API, the
calendar file and the way in on the week card (`js/app.js:9985-10005`, which names every time since PR #59), drawn again
with the due card when the plan changes while Inicio shows (`js/app.js:12982-12986`, QA-97). The licence and the
account, read to know whether the plan is still settling (`js/reminders.js:304-312`). The stored "told" flag is shared
by the browser's tabs while the banner lives in the tab that marked it, so a tab opened later the same day shows none.
Each device keeps its own configuration and judges "practised today" on its own copy of the days. Every profile shares
one configuration, while `practicedToday` reads the active profile. The calendar file is built from the first time only
(`js/app.js:10294-10301`, `js/reminders.js:617`) and fires whether or not the learner practised.

### R8. Value pulse, the sessions goal and the upgrade prompt

**What it is for.** Historial's "Tu progreso" card and the Pro studio add up the record: sessions, minutes, streak,
rest bank, a 28-day spark, the heatmap, and "Sesiones esta semana: N · meta T" against the Pro goal
(`js/value-pulse.js:108-253`, `js/app.js:9125-9133`). It also picks one soft upgrade moment
(`js/value-pulse.js:536-564`), dismissed for the rest of the tab session (`js/value-pulse.js:566-584`).

```mermaid
stateDiagram-v2
  state ValuePulse {
    state SessionsGoal {
      state "under the target" as GoalUnder
      state "met, is-met styling" as GoalMet
      [*] --> GoalUnder : local Monday midnight
      GoalUnder --> GoalMet : takes since Monday reach T
      GoalMet --> GoalUnder : the next Monday
    }
    --
    state Prompt {
      state "no moment" as PromptNone
      state "candidate moment" as PromptCand
      state "dismissed, this tab" as PromptDismissed
      [*] --> PromptNone
      PromptNone --> PromptCand : compute, not Pro, or trial
      PromptCand --> PromptNone : condition gone
      PromptCand --> PromptDismissed : dismiss
    }
  }
  note right of ValuePulse
    Derived on each render. The target is
    vt_goals_v1 per profile, synced. The
    dismissal is sessionStorage, per tab.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class PromptDismissed stored
```

**Invariants.**
- Streak, practice days, rest bank and "today done" come from the ledger, so they agree with home
  (`js/value-pulse.js:108-253`).
- "Sessions this week" counts history entries by take day since local Monday (`js/value-pulse.js:213-223`), auto
  recorded takes included and capped at 50 takes per exercise (`js/storage.js:459`). It is not the loop's count of
  days (SM-PTH-01).
- The Plan's week is 7 days from the plan's start, while home's week is Monday to Sunday (`js/value-pulse.js:40-46`,
  `js/practice-days.js:78-84`). The plan is the profile's `vt_week_plan_v1`, which `compute` reads
  (`js/value-pulse.js:111`).

**Talks to, and the copy it can disagree with.** Home's value strip, the Pro insights and their coach line ("Foco:
2/3 sesiones esta semana", `js/value-pulse.js:331-335`), the coach export and the pricing moments. It disagrees
with the loop's weekly goal on the same week (SM-PTH-01), and it inherits the ledger's staleness before the first
pull (R2).

### R9. Loop and set dialogs

**What it is for.** Four dialogs, each alone: the loop's completion card, the cards collection, the goal-set sheet
and the set's finishing card (`js/daily-loop.js:1522-1572`, `:1576-1613`, `js/session-sets.js:903-935`,
`:957-998`).

```mermaid
stateDiagram-v2
  direction LR
  state "Closed, hidden" as DialogClosed
  state "Open, focus trapped" as DialogOpen
  [*] --> DialogClosed
  DialogClosed --> DialogOpen : card, Cartas, Rutinas or set done
  DialogOpen --> DialogClosed : close, Escape, backdrop or drag
  DialogOpen --> DialogClosed : Back, or home view left
  note right of DialogOpen
    Per tab, nothing stored.
    Not opened under vt_e2e.
  end note
```

**Invariants.** One close path per dialog, through `closeOpen` (`js/daily-loop.js:1429-1437`,
`js/session-sets.js:832-836`), which the browser's Back also uses (`js/app.js:1763`).

**Talks to, and the copy it can disagree with.** The focus trap, and the reminder dialog through the completion
card's "Recordármelo". Nothing is stored, so there is no other copy.

### R10. Voice-type finder and its kept results

**What it is for.** The home card that opens the voice-type test (`js/voice-entry.js`, drawn with the home), the
test's dialog (`js/voice-finder.js`, which ships in the exercise runtime and comes after the first load, docs/71),
and the results it keeps (`js/voice-type.js`, `js/storage.js`). The dialog's state is tab memory; the results are
`vt_voice_type_v1`, at most five, newest first, scoped to each profile as the practice keys are, on this device
only. Under a result it has just measured, the dialog may ask an adult whether a teacher placed their voice; the
answer goes, with the take's notes, to the worker, which keeps one label per browser id in D1 `voice_labels` and works
out from them the anchors every finder scores with, kept in `voice_calibration`
(`workers/entitlements/src/voice-calibration.js`). docs/66 §9 and §17 are the long form.

```mermaid
stateDiagram-v2
  state "Closed, the home card shows the last result" as FinderClosed
  state "Intro: age, lessons, changing or hoarse" as FinderIntro
  state "Rest today, no test" as FinderRest
  state "Type chosen by hand" as FinderManual
  state "Microphone refused or busy" as FinderDenied
  state "Result on screen" as FinderResult
  state FinderStep {
    state "Ready" as StepReady
    state "Listening" as StepListening
    state "Heard enough" as StepDone
    [*] --> StepReady
    StepReady --> StepListening : microphone on
    StepListening --> StepDone : enough heard, time up or Done
    StepListening --> StepReady : Repeat, or page hidden (microphone given back)
    StepDone --> StepReady : Repeat
    StepDone --> [*] : Next or Skip on the last step
  }
  state "Dialog on its way with the exercise runtime" as FinderWaiting
  [*] --> FinderClosed
  FinderClosed --> FinderWaiting : home card or #tipo-de-voz before the runtime has run
  FinderWaiting --> FinderClosed : runtime failed or of another build, another page or open asked for
  FinderWaiting --> FinderIntro : runtime has run, nothing kept
  FinderWaiting --> FinderResult : runtime has run, a result kept
  FinderClosed --> FinderIntro : home card or #tipo-de-voz, nothing kept
  FinderClosed --> FinderResult : home card with a kept result
  FinderIntro --> FinderRest : hoarse today
  FinderIntro --> FinderManual : I already know my type
  FinderIntro --> FinderStep : Start
  FinderStep --> FinderDenied : microphone refused or busy
  FinderDenied --> FinderStep : Try again
  FinderDenied --> FinderManual : choose by hand
  FinderStep --> FinderResult : after the song
  FinderManual --> FinderResult : a type picked
  FinderResult --> FinderIntro : Retake
  FinderResult --> FinderClosed : Start my plan, Close or Escape
  FinderRest --> FinderClosed : Close
```

```mermaid
stateDiagram-v2
  direction LR
  state "No result kept" as KeptNone
  state "One to five results" as KeptSome
  [*] --> KeptNone
  KeptNone --> KeptSome : labelled, manual, developing or unclear
  KeptSome --> KeptSome : another result, the sixth dropped
  KeptSome --> KeptNone : profile deleted
  note right of KeptSome
    An insufficient or rest result is never kept.
    No sync carries it: a handover that puts
    practice aside leaves it where it is.
  end note
```

```mermaid
stateDiagram-v2
  direction LR
  state "Not asked" as TeachNone
  state "Asked under the result" as TeachOpen
  state "Type or who missing, said so" as TeachMissing
  state "Thanked" as TeachThanked
  [*] --> TeachNone
  TeachNone --> TeachOpen : a take measured now, 16 or over, voice not changing, statistics leave
  TeachOpen --> TeachMissing : Send with no type or no who
  TeachOpen --> TeachThanked : Send with both (finder_label, unless the hidden field is filled)
  TeachMissing --> TeachThanked : Send with both
  TeachOpen --> TeachNone : Retake or Close
  TeachMissing --> TeachNone : Retake or Close
  TeachThanked --> TeachNone : Retake or Close
  note right of TeachThanked
    Tab memory (st.teach). A result reopened from
    storage or picked by hand never asks: nothing
    was measured now to set the type against.
  end note
```

```mermaid
stateDiagram-v2
  state "On the page" as AnchorsOnPage {
    state "Literature anchors" as AnchorsLiterature
    state "Served anchors" as AnchorsServed
    [*] --> AnchorsLiterature
    AnchorsLiterature --> AnchorsServed : first open, a 2xx answer of version 1 with every anchor within 3 semitones
  }
  state "In the worker" as CalibrationRow {
    state "Not worked out yet" as CalibrationNone
    state "Worked out" as CalibrationCurrent
    state "A label arrived or left since" as CalibrationStale
    [*] --> CalibrationNone
    CalibrationNone --> CalibrationCurrent : the next batch of statistics works it out from the labels
    CalibrationCurrent --> CalibrationStale : a batch with a label, or a forget
    CalibrationStale --> CalibrationCurrent : a batch that looks 300 s or more after the last working-out
    CalibrationCurrent --> CalibrationCurrent : a batch that looks a day or more after the last working-out
  }
```

**Invariants.** Only `keep` writes the results, and only one that names types, was chosen by hand, or found a voice
still changing or unclear, through `pushHistory`, which sanitizes every entry and keeps five. One name may be put
first only when `classify` finds two years of lessons, a register shift heard both ways and `agreesWith` the last
labelled result from another day; otherwise the names read as equals. `close` forgets the answers, so the next
person on a shared device starts with none, and every exit (Close, Escape, `onHidden`, `startPlan`) gives the
practice engine back. `deleteProfile` removes the profile's results; `clearProfileData`, which a sync handover uses
to put practice aside, does not, because no sync could put them back (VTY29). The teacher question shows only when
`canTeach` finds a result `finishWith` was handed fresh from `finish`, a measured status (labelled or unclear), an
age of 16 or over, no changing voice, and statistics that leave; `sendTeach` sends nothing while the hidden field
holds a value, and each note it sends is rounded to half a semitone. `calibrate` takes served anchors only when
every one is within three semitones of the literature's, and the hand pick keeps the literature's. In the worker,
`recordVoiceLabels` keeps a label only after a take from the same browser id in the six hours before, inside the
plausible range of the type it names, and under the address block's twenty a day; a refused label deletes that
browser's earlier one. A move of an anchor is a weighted median shrunk toward the literature, needs three labels,
and stops at three semitones (VTY51 to VTY83).

**Talks to, and the copy it can disagree with.** The home card is redrawn by `renderEntry` when home is shown, when
the language changes, and on a `storage` event for `vt_voice_type_v1` or `vt_profiles_v1`, so a result kept or a
profile switched in another tab shows here too. Its press, `openFinder`, opens the dialog through `whenRuntime`
(js/app.js): at once once the runtime has run, else when it comes, saying so after 300 ms; one open waits at a time,
an exercise's or the finder's, so the last asked for wins and another page cancels it. `startPlan` sets the exercises' octave and starts the plan as a goal
set (R1). Analytics hears `finder_open`, `finder_done` and `finder_share` with how it was shared, never the result;
`finder_label`, sent only on Send, carries the type, who gave it, whether it was said before the result, the take's
five notes and two durations. The kept results have no second copy: no sync, no worker row. The anchors do:
`loadCalibration` asks `GET /v1/voice-type/calibration` once a page, with no id or cookie, and keeps the
literature's when the worker cannot say (no worker, a worker not yet redeployed, a refused answer); the worker's
`currentCalibration` only reads one row (the literature's anchors until there is one) and holds it a minute in
memory; `refreshCalibration`, on the ingest's POST, works the anchors out again at most every five minutes once a
label has arrived. A batch that carried a label always looks; any other batch looks at most once a minute per
instance, so a quiet spell's last label is worked in by the next visitor's statistics. With the CDN's five minutes a
label can take about twelve minutes to show, and no anonymous GET writes (`tests/node/worker-routes.test.mjs`). The
page's anchors can therefore disagree with the worker's for the rest of a page's life; forget (WA6) deletes the
browser's label, and the daily sweep (WA11) deletes labels after 180 days. The counts (docs/66 §22) are the third
copy, and it holds nobody: `sendCount`, as `finish` ends, posts `{v, type, span}` to `POST /v1/voice-type/counts`
when `countOf` finds the profile's first countable test and statistics leave, before `finishWith` keeps the result;
the worker adds one to `voice_counts (month, type, span, n)`. `loadShares` asks `GET /v1/voice-type/counts` once a
page beside `loadCalibration` (both through `askWorker`); `shares` takes the answer only from 1,000 results, and
`refreshFacts` redraws a result already on screen. Neither forget nor the sweep touches the counts: no row is a
browser's.

## Tu camino and Historial machines

### P1. Tu camino earned and seen flags

**What it is for.** Tu camino shows areas counted in days with stages at 1, 5, 15, 40 and 100 days, and logros
earned by practice (`js/voice-path.js:41-76`, `:274-297`). Each logro and stage has two true flags, earned and seen,
in `vt_achievements_v1`, so sync's union of true flags keeps both (`js/voice-path.js:97-105`,
`js/sync.js:719-723`, `:1161`). The first run on a browser files everything already earned as seen
(`js/voice-path.js:438-442`).

```mermaid
stateDiagram-v2
  state PathFlags {
    state Logro {
      state "absent" as LogroAbsent
      state "earned, unseen" as LogroUnseen
      state "earned, seen" as LogroSeen
      [*] --> LogroAbsent
      LogroAbsent --> LogroUnseen : earned with news allowed
      LogroAbsent --> LogroSeen : earned while quiet
      LogroUnseen --> LogroSeen : card on screen or done card
    }
    --
    state Stage {
      state "absent" as StageAbsent
      state "earned, unseen" as StageUnseen
      state "earned, seen" as StageSeen
      state "legacy pending, false flag" as LegacyPending
      state "legacy seen" as LegacySeen
      [*] --> StageAbsent
      [*] --> LegacyPending : pre-merge builds only
      StageAbsent --> StageUnseen : exact count, not stage 1
      StageAbsent --> StageSeen : jump, stage 1, or quiet
      StageUnseen --> StageSeen : card on screen or done card
      LegacyPending --> StageUnseen : any readFlags migrates
      LegacySeen --> StageSeen : any readFlags migrates
    }
    --
    state ProfileInit {
      state "uninitialised" as Uninit
      state "initialised, g init" as Init
      [*] --> Uninit
      Uninit --> Init : first evaluate files all seen
    }
  }
  note right of PathFlags
    vt_achievements_v1 per profile and per browser,
    and the D1 progress row of the account. A pull unions
    true keys, so a seen flag from either device wins.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class LogroUnseen,LogroSeen,StageUnseen,StageSeen,LegacyPending,LegacySeen,Init stored
```

"Quiet" means the first run, the layer hidden, no practice today, or more than three logros at once
(`js/voice-path.js:431-442`). A finished goal set (`g:set:<id>`) and the warm-up evidence (`g:ev:warmfirst`) are
facts kept the same way, in every experiment arm (`js/voice-path.js:514-522`, `:672-687`).

**Invariants.**
- Monotonic: nothing earned is removed except by `clearProfileData` (`js/storage.js:411-421`) or a handover split,
  which keeps the flags with the earlier owner's part (`js/sync.js:885-913`).
- Seen implies earned: `unseen()` requires the earned key (`js/voice-path.js:475-484`) and `markSeen` receives ids
  from it.
- While a handover question waits, Tu camino writes nothing. Broken by the migration write inside every
  `readFlags()` (`js/voice-path.js:107-114`, `:133`). See SM-PTH-09.
- A stage is news only at its exact count and never at stage 1 (`js/voice-path.js:403-415`).

**Talks to, and the copy it can disagree with.** `VTStorage`, `VTSync` (status and handover), `VTDays`, `VTLoop` (goal
and switch), `VTExperiments`, `VTAnalytics`, and the coach export through `VTValuePulse.achievements`
(`js/value-pulse.js:347-349`, `js/billing.js:1096`). Every write is a whole-object read-modify-write with no version,
safe only because each one is synchronous. Across devices a logro earned unseen on one device is "Nuevo" on every
device until one of them shows it (accepted: D2, "could be wrong" 4, `docs/48-TU-CAMINO.md:135-136`). The newcomer's
part of a handover split carries no flags, so its first evaluate files everything as seen
(`js/voice-path.js:438-442`). Before PR #59 a second tab that missed a sign-in made in another tab kept filing logros
into the earlier owner's bag (§10 D, "could be wrong" 5, `docs/48-TU-CAMINO.md:554-556`). Since PR #59 that tab
follows the stored session (`js/account.js:837-870`); once its `/v1/me` names the new account, sync reports the owner
as another (`js/sync.js:467-477`) and Tu camino waits there too.

### P2. News on one page

**What it is for.** What the page calls new: the home button "Tu camino · N nuevos" with a gold dot, the card's
"Nuevo" labels, and the completion cards' lines. News counts as seen once the card is on screen, through an
IntersectionObserver, and its labels linger until the card leaves the screen (`js/voice-path.js:1087-1154`).

```mermaid
stateDiagram-v2
  state "Nothing to tell" as NoNews
  state "News waiting, gold dot" as NewsWaiting
  state "Card drawn, watcher armed" as Armed
  state "Card on screen, labels linger" as OnScreen
  state "Labels stuck, watcher replaced" as Stuck
  [*] --> NoNews
  NoNews --> NewsWaiting : evaluate files news
  NewsWaiting --> Armed : Historial draws the card
  NewsWaiting --> NoNews : completion card shows it
  Armed --> OnScreen : first intersect, markSeen
  Armed --> NoNews : no observer, seen on draw
  OnScreen --> NoNews : card leaves the screen
  OnScreen --> Stuck : Inicio redraws the hidden card
  Stuck --> Stuck : next Historial says Nuevo again
  Stuck --> NoNews : card seen leaving, or reload
  note right of Stuck
    Tab memory and DOM, per page.
    Lingering labels are keyed to the
    sign-in and the profile.
  end note
```

**Invariants.**
- What the home button calls new is findable as new on the card it opens. Broken for stages: the button and the
  done card count them, the card labels only logros and lists only the current track's areas (SM-PTH-02).
- A "Nuevo" label is shown for one visit. Broken on the Historial, Inicio, Historial round (SM-PTH-05).
- Nothing is marked seen while a handover waits (`js/voice-path.js:497-498`).

**Talks to, and the copy it can disagree with.** `VTSync` status, `renderHistory` and `renderValuePulse` in
`js/app.js`, the loop's completion card (`js/daily-loop.js:1447-1451`) and the set's (`js/session-sets.js:950-954`).
Another tab's `markSeen` reaches this one through the storage event and a redraw (`js/app.js:9703-9709`), but a page
restored from the back-forward cache keeps its stale button until the next redraw. A reload clears the lingering
labels.

### P3. Hide switch

**What it is for.** The learner can hide Tu camino. The choice is kept in the loop's synced memory with when it was
made, so the latest choice on any device wins (`js/daily-loop.js:783-787`, `:495`). Hidden, what is earned is still
filed, as seen (`js/voice-path.js:368-378`).

```mermaid
stateDiagram-v2
  state "Shown, pathOff false" as Shown
  state "Hidden, pathOff true" as PathHidden
  state "Switch withheld, handover waits" as Withheld
  [*] --> Shown
  Shown --> PathHidden : Ocultar
  PathHidden --> Shown : Mostrar, hidden weeks filed first
  Shown --> PathHidden : pull, later pathOffAt
  PathHidden --> Shown : pull, later pathOffAt
  PathHidden --> Shown : an older build drops the field
  Shown --> Withheld : a handover waits
  PathHidden --> Withheld : a handover waits
  Withheld --> Shown : wait ends, pathOff false
  Withheld --> PathHidden : wait ends, pathOff true
  note right of Withheld
    vt_loop_v1 per profile, synced in the
    D1 progress row of the account. Withheld is
    what this tab draws, not a stored value.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Shown,PathHidden stored
```

**Invariants.**
- The latest choice wins across devices (`js/daily-loop.js:522`, `:587-588`). Broken while a tab from before PR #47
  is still open somewhere (SM-PTH-08).
- Hidden, everything earned is filed as seen at that moment (`js/voice-path.js:368-378`, `:695-698`).
- Days, rest days and the loop are untouched by the switch.

**Talks to, and the copy it can disagree with.** `VTLoop`, `VTSync`, `VTAnalytics` (`path_hide`). A device in the
experiment's other arm still files quietly while the layer is hidden elsewhere (`js/voice-path.js:449-453`). A device
that has not pulled an un-hide files quietly in the meantime (accepted P48-15, `docs/GAP-REGISTRY.md:28`). What was
unseen when the learner hid the layer is still unseen when it is shown again (SM-PTH-06).

### P4. Experiment arm and exposure

**What it is for.** Tu camino runs as experiment `path_2026_12`. The control arm (and everybody while the experiment
is off) is served the layer; the `none` arm earns and shows nothing but keeps facts (`js/voice-path.js:324-334`). A
browser counts as exposed once, when the button or card would first draw for someone with a practice day
(`js/voice-path.js:1167-1169`, `:1214-1216`, `js/experiments.js:154-175`).

```mermaid
stateDiagram-v2
  state PathExperiment {
    state Arm {
      state "served, control or off" as Served
      state "none arm" as NoneArm
      [*] --> Served : variant not none
      [*] --> NoneArm : variant none
      NoneArm --> NoneArm : evaluate earns nothing
    }
    --
    state Exposure {
      state "not exposed" as NotExposed
      state "exposed, once per browser" as Exposed
      [*] --> NotExposed
      NotExposed --> Exposed : drawn with a practice day
    }
  }
  note right of PathExperiment
    vt_ab_v1 per browser, not per account,
    so one account can be in both arms.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Served,NoneArm,Exposed stored
```

**Invariants.** Both arms are exposed on the same condition (`js/voice-path.js:1167-1169`, `:1214-1216`), so a
readout compares like with like.

**Talks to, and the copy it can disagree with.** `VTExperiments` and `VTAnalytics`. The arm is per browser while the
flags are per profile and synced, so one account's bag is filled by a served browser and left alone by a `none`
one; when the layer is hidden on another device, the `none` browser files quietly (`js/voice-path.js:449-453`).

### P5. Handover wait, as Tu camino sees it

**What it is for.** When another account signs in on a browser that holds someone else's practice, sync asks whose
it is (S4 and S5 in [accounts-and-sync.md](accounts-and-sync.md)). While that question waits, everything unseen is
the earlier owner's, so Tu camino writes nothing and announces nothing (`js/voice-path.js:587-607`).

```mermaid
stateDiagram-v2
  direction LR
  state "Not waiting" as NotWaiting
  state "Waiting, nothing written" as WaitingNow
  state "Waiting, a card said De vuelta" as SaidBack
  state "Wait ended, redraw due" as WaitEnded
  [*] --> NotWaiting
  NotWaiting --> WaitingNow : another account signs in
  NotWaiting --> WaitingNow : reload with a handover record
  WaitingNow --> SaidBack : done card says its comeback
  WaitingNow --> WaitEnded : answer or sign-out
  SaidBack --> WaitEnded : answer or sign-out, fileSaid
  WaitEnded --> NotWaiting : home and card redrawn
  note right of WaitingNow
    heldBack, drawnWaiting and saidWhileWaiting
    are tab memory. Waiting itself is read from
    vt_sync_handover_v1 and the owner on record.
  end note
```

**Invariants.**
- Nothing is written or marked seen while waiting. Holds in `evaluate`, `markSeen`, `noteSet`, `noteTake` and
  `setHidden` (`js/voice-path.js:350-351`, `:454`, `:497-498`, `:514-515`, `:681`); broken by the migration write
  (SM-PTH-09).
- A redraw happens only when a wait began or ended since the last draw (`js/voice-path.js:619-630`).

**Talks to, and the copy it can disagree with.** `VTSync.getStatus` and `onChange`, and `VTAccount.onChange`
(`js/voice-path.js:706-713`). A reload loses the memory and sync's record restores the wait. `saidWhileWaiting`
holds bare logro ids with no owner, so after the wait it marks seen whatever matches in the bag that is active then,
which can be another person's (SM-PTH-07).

### P6. This tab's takes, for the warm-up logro

**What it is for.** The logro "Calentar antes de cantar" needs to know that a song was sung after a warm-up, which
only the order of one tab's takes can show. The tab keeps today's takes per practiser (the sign-in fingerprint and
the profile) in sessionStorage (`js/voice-path.js:523-578`, `:640-698`).

```mermaid
stateDiagram-v2
  state "Empty for today" as TakesEmpty
  state "Takes, no warm-up" as NoWarmUp
  state "Warm-up recorded" as WarmUp
  state "Evidence stored, warmfirst" as Evidence
  [*] --> TakesEmpty
  TakesEmpty --> NoWarmUp : a take of another area
  TakesEmpty --> WarmUp : a warm-up or breath take
  NoWarmUp --> WarmUp : a warm-up or breath take
  WarmUp --> Evidence : a new song take, no wait
  WarmUp --> WarmUp : a song take while a wait is on
  NoWarmUp --> TakesEmpty : midnight, or another practiser
  WarmUp --> TakesEmpty : midnight, or another practiser
  note right of WarmUp
    vt_path_takes_v1 per tab, last 80 entries.
    The evidence is a flag in vt_achievements_v1,
    per profile and synced.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class NoWarmUp,WarmUp,Evidence stored
```

**Invariants.** Only this tab's own takes, in recorded order, are evidence; takes belong to one sign-in and profile
(`js/voice-path.js:569-578`, `:640-642`).

**Talks to, and the copy it can disagree with.** `VTDays` (the `vt:practice-recorded` event,
`js/practice-days.js:384-391`), `VTAccount.getSessionToken` and the active profile. Two tabs never combine
(accepted), and a duplicated tab copies the list (accepted). A page restored from the back-forward cache keeps its
own memory and ignores takes other pages of the tab recorded meanwhile (`js/voice-path.js:533-536`, `:551`).

### P7. Jump from the home button to the card

**What it is for.** The home button opens Historial (or the Estadísticas tab in design "b") and brings the card into
view once Historial has drawn, so the scroll lands below the calendar (`js/voice-path.js:1156-1161`, `:1205-1208`,
`:1342-1354`).

```mermaid
stateDiagram-v2
  direction LR
  state "Idle" as JumpIdle
  state "Wanted, under 4 s" as Wanted
  state "Consumed, scrolled and focused" as Consumed
  state "Expired" as Expired
  [*] --> JumpIdle
  JumpIdle --> Wanted : home button
  Wanted --> Consumed : historyDrawn, card shown
  Wanted --> Expired : 4 s pass first
  Consumed --> JumpIdle : reset
  Expired --> Wanted : the next press
  note right of Wanted
    focusWanted, tab memory, per page.
  end note
```

**Invariants.** Scroll only after the calendar is drawn (P48-25, `docs/GAP-REGISTRY.md:37`), from `historyDrawn`
(`js/app.js:7577`).

**Talks to, and the copy it can disagree with.** `renderHistory` and `VTSiteLayout.openProgress`
(`js/app.js:9197-9207`). A slow IndexedDB read of the recordings (`js/app.js:7913`) can outlast the 4 seconds, and then
the card is drawn without the jump. Per page only.

### P8. Historial and the design-b progress tabs

**What it is for.** Historial draws the calendar, the recent list, the recordings, "Tu progreso", the Pro studio and
the Tu camino card. In design "b" the same view is split into tabs by a CSS attribute (`js/app.js:7527-7584`,
`js/site-layout.js:56-89`, `:149-158`).

```mermaid
stateDiagram-v2
  state "Home view" as HomeView
  state "Historial loading, recordings" as HistLoading
  state "Historial drawn" as HistDrawn
  state "Load error line" as HistError
  [*] --> HomeView
  HomeView --> HistLoading : Historial, route or Tu camino
  HistLoading --> HistDrawn : recordings read, or none
  HistLoading --> HistError : drawing threw
  HistDrawn --> HistDrawn : storage event or sync pull
  HistDrawn --> HomeView : Inicio redraws the hidden card
  state DesignBTabs {
    state "history" as TabHistory
    state "stats" as TabStats
    state "profiles" as TabProfiles
    TabHistory --> TabStats : tab strip or swipe
    TabStats --> TabHistory : tab strip or swipe
    TabStats --> TabProfiles : tab strip or swipe
    TabProfiles --> TabStats : tab strip or swipe
  }
  note right of HistDrawn
    state.view and site-layout state, tab memory.
    The data comes from localStorage per profile
    and IndexedDB recordings per browser.
  end note
```

**Invariants.** Every surface that names this week's goal uses one goal. Broken: the Pro sessions goal sits beside
the loop's day range and Tu camino's weeks within goal (SM-PTH-01).

**Talks to, and the copy it can disagree with.** `VTValuePulse.compute`, `VTPath.renderCard`, `VTDays.summary` and
`VTStorage`, which gives it the profile's `vt_progress_v1` and `vt_reviews_v1` (`js/app.js:7917-7918`). A design-b tab
change only sets the attribute and redraws nothing (`js/site-layout.js:56-89`). Storage events and sync pulls redraw
Historial when it is the open view (`js/app.js:9666-9678`). Going back to Inicio calls `renderValuePulse`
(`js/app.js:1969-1970`), which draws the hidden Tu camino card again (`js/app.js:9253`), the start of SM-PTH-05.

### P9. Report dialog

**What it is for.** Every page can send a report to the worker (`POST /v1/reports`) without losing what was typed:
the draft is kept per tab until the worker confirms (`js/reports.js:333-347`, `:517-533`, `:814-844`).

```mermaid
stateDiagram-v2
  state "Closed, no draft" as RepClosed
  state "Closed, draft kept" as RepDraft
  state "Form" as RepForm
  state "Sending, POST out" as RepSending
  state "Thanks, reference" as RepThanks
  state "Failure, copyable text" as RepFailure
  [*] --> RepClosed
  RepClosed --> RepForm : open
  RepDraft --> RepForm : open, draft drawn
  RepForm --> RepDraft : close with words typed
  RepForm --> RepClosed : close, nothing typed
  RepForm --> RepSending : Enviar
  RepSending --> RepDraft : Cancelar, Escape or overlay
  RepSending --> RepThanks : worker answers ok
  RepSending --> RepFailure : refused, offline, unconfigured
  RepDraft --> RepClosed : a late ok clears the draft
  RepThanks --> RepForm : another
  RepFailure --> RepForm : retry
  RepThanks --> RepClosed : close
  RepFailure --> RepDraft : close
  note right of RepDraft
    vt_report_draft_v1 in sessionStorage, per tab.
    It survives a sign-out in the same tab.
    A sent report is a row in D1 reports.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class RepDraft,RepForm stored
```

**Invariants.** A report is never lost: the draft stays until the worker confirms (holds,
`js/reports.js:837-842`). A report is sent once. Broken: nothing guards a send already out (SM-PTH-04).

**Talks to, and the copy it can disagree with.** `VTAccount.request` for `POST /v1/reports` and `GET
/v1/reports/mine`. The draft's contact field is the signed-in email at the time it was typed, and nothing clears it
when the account changes in the tab (SM-PTH-03).

### P10. Scoring

**What it is for.** A pure function from a take's rating to a score out of 10 (`js/metrics.js:38-131`). Its states
are the outcomes of each metric.

```mermaid
stateDiagram-v2
  direction LR
  state "Values in" as ValuesIn
  state "Scored" as Scored
  state "Skipped, blank count" as Skipped
  state "Not rated, scale at 0" as NotRated
  state "Result, score, max, pct" as ScoreOut
  [*] --> ValuesIn
  ValuesIn --> Scored : the metric has a value
  ValuesIn --> Skipped : a count left blank
  ValuesIn --> NotRated : a scale with no value
  Scored --> ScoreOut
  Skipped --> ScoreOut
  NotRated --> ScoreOut
  note right of NotRated
    No storage. Unreachable from the form,
    where a scale is a range input.
  end note
```

**Invariants.** A blank count is skipped, not scored as zero, and a take with nothing scored has a maximum of 0,
which the card shows as a dash (`js/metrics.js:85-114`, `:193-197`, `:127-128`).

**Talks to, and the copy it can disagree with.** `rateTake` and `relabelExercise` in `js/app.js` (`:6083`, `:3641`).
No storage, so no other copy.

## Issues found

Statuses are read on branch `claude/project-thread-0x2uc3` (main plus the open PR #59, whose ledger rows are in
`docs/41-FORENSIC-AUDIT-2026-11-02.md`). The independent verifier's verdicts cover none of these findings yet, so
every row reads "Not yet verified". Where the inventory's reproduction script was run again on this branch for this
document, the result is said in brackets: reproduced means the defect still shows on the branch, not that the
verifier has confirmed it.

| ID | Severity | What goes wrong | Root cause (file:line) | Status | Verified |
| --- | --- | --- | --- | --- | --- |
| SM-RTN-01 | medium | A learner who practises on two devices opens the second one the morning after practising on the first: the app spends a rest day on a day they practised, says so, and the sync copies the emptied bank to every device. | `js/practice-days.js:257-274`, `:295-310` (spent inside `read()`), `:659-681` (since QA-99 round 2 the merge does not charge a spent day another copy shows practised), `js/sync.js:44`, `:1898` (first pull 8 s after load) | Partly fixed by QA-99 round 2 (the bank comes back at the first pull; the notice before it stays) | Bank verified: `tests/node/sync-join-laws.test.mjs` "VTDays M1: a day the laptop covered..." (red on b947c3e, green after); the notice not yet verified |
| SM-RTN-02 | medium | A Pro learner's second reminder time was never told, and a Pro learner who set only 18:00 was reminded at a pre-filled 09:00 instead. The calendar file still carries only the first time. | On main: `js/reminders.js:122` (one flag a day) and `index.html:1109` (09:00 pre-filled). On the branch: `js/app.js:9596-9603` (calendar file) | Fixed in PR #59 (QA-80) and its follow-up: the second time is told only on a plan that allows it and once chosen in this dialog (`VTReminders.activeTimes`); the calendar file half is Open | Verified (tests/redteam-home-retention.spec.js, QA-80 cases; mutants LF12 to LF15, LF33 to LF36) |
| SM-RTN-03 | low | On a browser with two profiles, the second profile's home resumes the first one's half-done routine, and its steps and basics are credited to the second learner. | `js/storage.js:465-471` (bare key at `:466`), `js/daily-loop.js:1139-1145` | Open | Not yet verified (repro run again on the branch: reproduced) |
| SM-RTN-04 | low | A routine sung across midnight, or finished on a later day, reads "Rutina recorrida. Para que cuente…" although every step was sung, and no day gets its basics. | `js/daily-loop.js:984-986`, `js/app.js:2972` | Open | Not yet verified (repro run again on the branch: reproduced) |
| SM-RTN-05 | low | The browser notification "Unos minutos de voz te esperan" fires on opening the laptop for a day already practised on the phone. | `js/reminders.js:82-83`, `:220-229`, `js/app.js:11848`, `:9637-9645`, `js/sync.js:1956` | Open | Not yet verified (repro run again on the branch: reproduced) |
| SM-RTN-06 | low | A learner who opens the app on the days they miss loses rest days on a gap that outgrows the bank, while one who stays away keeps them; the stated rule is the opposite. | `js/practice-days.js:262-265` | Open (the policy is the owner's to choose) | Not yet verified (repro run again on the branch: reproduced) |
| SM-RTN-07 | low | A routine left open on an earlier day keeps home's one button and hides today's sizes, so a comeback is offered last week's half routine instead of the Mínimo. | `js/daily-loop.js:1139-1145`, `:1391-1394` | Open | Not yet verified |
| SM-RTN-08 | low | Starting a goal set, the reminder's Mínimo or the guided session throws away a half-done routine without asking. | `js/session.js:54`, `js/app.js:7948-7950`, `js/daily-loop.js:1382` | Open | Not yet verified |
| SM-RTN-09 | low | After Terminar in one tab, the other tab's banner still says "Ejercicio 2 de 7", its Siguiente does nothing, and Pausar says "Sesión en pausa" for a routine that is gone. | `js/app.js:9666-9678` (no banner redraw), `:8002-8003`, `:7981-7989` | Open | Not yet verified (read from the code by the inventory, not run) |
| SM-PTH-01 | medium | Inicio says "Esta semana: 2 de 3–5 días" while Historial's Pro card says "Sesiones esta semana: 4 · meta 3" with the met styling; one three-step Mínimo already meets Historial's goal. | `js/value-pulse.js:213-223`, `:251`, `js/app.js:9125-9133` (takes); `js/daily-loop.js:1047-1051`, `js/voice-path.js:191-195`, `:733-740` (days) | Open: product decision awaiting the owner, recommended one goal in days (`docs/64-STATE-MACHINES-BY-SUBSYSTEM.md`, "Decisions waiting on the owner") | Not yet verified (repro run again on the branch: reproduced) |
| SM-PTH-02 | medium | The home button says "Tu camino · 1 nuevo", the card it opens labels nothing as new (or does not list the area), and the stage is marked seen without being shown. | `js/voice-path.js:1226`, `:1278`, `:1283` (stages counted), `:1067`, `:1013-1024` (only logros labelled), `:722` (areas of one track), `:1195` | Open | Not yet verified (repro run again on the branch: reproduced) |
| SM-PTH-03 | low | On a shared computer the report dialog shows the previous person's email, and a report sent as is names them as the contact. | `js/reports.js:517-533`, `:694` | Open | Not yet verified |
| SM-PTH-04 | low | Closing the report dialog while "Enviando…" and sending again files two reports; the first answer is drawn into a closed or a new form. | `js/reports.js:814-844` (no in-flight state, await at `:833`), `:919-931`, `:948-963` | Open | Not yet verified |
| SM-PTH-05 | low | After Historial, Inicio, Historial in one page, logros seen hours ago are labelled "Nuevo" again, while the home button shows no dot. | `js/voice-path.js:1127-1128`, `:1144-1148`, `js/app.js:1969-1970`, `:9253` | Open | Not yet verified (repro run again on the branch: reproduced) |
| SM-PTH-06 | low | News left unseen when the learner hides Tu camino is announced as "Nuevo" weeks later when it is shown again. | `js/voice-path.js:350-362`, `:376-378` | Open (or record it as wanted in docs/48 §2) | Not yet verified (repro run again on the branch: reproduced) |
| SM-PTH-07 | low | After a handover wait ends, the earlier owner's own unseen "De vuelta" is marked seen because the loop's card welcomed the newcomer back. | `js/voice-path.js:585`, `:633-638`, `:1265-1268` | Open | Not yet verified (repro run again on the branch: reproduced) |
| SM-PTH-08 | low | A tab still running the build from before PR #47 strips the hide switch from the synced loop, so a third device shows the hidden Tu camino again for a while. | `js/daily-loop.js:562-591` (merge rebuilds from known fields), old build `43374b7` | Open (old tabs cannot be fixed after the fact) | Not yet verified (repro run again on the branch: reproduced) |
| SM-PTH-09 | low | The legacy-stage migration writes the flags while a handover question waits, which the design forbids; harmless today. | `js/voice-path.js:107-114`, `:133` | Open (latent) | Not yet verified (repro run again on the branch: reproduced) |
| SM-PTH-10 | low | The gap registry and docs/48 still say a pending stage is a false flag that sync drops, which stopped being true with PR #52. | `docs/GAP-REGISTRY.md:19`, `docs/48-TU-CAMINO.md:176-177` | Open | Not yet verified |

**SM-RTN-01. A rest day is spent on a day practised on the other device.** The learner is signed in on a laptop and
a phone. On Sunday 22 November they practise on the laptop, which syncs. On Monday they practise on the phone only,
which syncs. On Tuesday at 08:00 they open the laptop. Home draws at once, and its `VTDays.summary()` calls `read()`,
whose `applyRest` (`js/practice-days.js:257-274`) finds Monday missing from the laptop's copy and spends the only
rest day on it: `rest {bank: 0, used: ["2026-11-23"]}` and a `restJustUsed` notice, written as a synced change. Home
says "Usamos un día de descanso y tu racha sigue en 1" (`js/daily-loop.js:1148-1153`), or the classic arm toasts
"quedan 0", and analytics records `rest_used`. The first pull runs 8 seconds after load (`js/sync.js:44`, `:1956`)
and brings Monday, but Monday is in the laptop's spent list. Before QA-99 round 2 the merge charged every spent day
(and before QA-99 it kept the side that had "done more", which was the laptop too), so bank 0 went up to the account
and down to the phone. Since round 2 the merge charges only a spent day no copy shows practised
(`js/practice-days.js:859-875`): Monday stays in the spent list, and the bank is 1 again on every device after the
first pull, the bank of one device that did all of it. What stays open is the telling: for the 8 seconds before the
pull home says a rest day was used, analytics records `rest_used`, and the tab's `lastRest` keeps the rest line on
home for the rest of the day (`js/daily-loop.js:1149`). The inventory's script, run on b947c3e, shows the phone's
bank go from 1 to 0 with Monday both practised and in `used`; on round 2 it stays 1.
Suggested fix: derive the bank rather than store it, by replaying the merged set of practised and spent days (earn
one per six counted days up to the cap, spend on a gap only when the bank covers it whole) as a pure function at read
time, so every device computes the same bank from the same days (`docs/state-machines/research.md`, section 1). A
smaller fix: while signed in, do not commit `applyRest` until this page load's first pull has finished, and in the
merge refund any spent day the merged days show as practised. Trade-off: the derived bank changes the stored shape,
and an older build keeps merging the old counters until it reloads; the smaller fix leaves an offline device showing
a streak "held" without committing, and refunds only what a merge can see. Test to write: the script as a node
test, red now (bank 0), green when the bank stays 1, with a control where the day was missed on both devices and one
rest day is still spent.

**SM-RTN-02. The second reminder never came, and 09:00 was saved as a choice.** Before PR #59: a Pro learner opened the
reminder dialog, set 18:00 and switched it on. The second field was pre-filled with 09:00, and saving kept a filled
field, so the configuration became `["18:00", "09:00"]`. `isDue` was true once any time had passed and the day was not
marked, so the first visit after 09:00 showed the banner, marked the day, and 18:00 never came. A learner who
deliberately chose 08:00 and 20:00 got only the first. Fix applied in PR #59 (QA-80), and its told times reworked in
QA-90, QA-93 and QA-97: `markNotified` adds the times it told to today's `toldMins`, and while the plan is still
settling the times owed on either plan (`js/reminders.js:304-325`). `isDue` is true when a passed time is in none of
today's three sets: told, moved from a told time, not owed (`js/reminders.js:222-256`). A record from before the set is
read into it (its threshold, or its day mark alone), and so is a round-2 `toldMins`, so nobody is told twice on the day
it ships (`js/reminders.js:97-107`, `:116-121`). The second field is empty unless chosen (`index.html:1119`,
`js/app.js:9907-9909`), and the way in names every time (`js/app.js:9985-10005`). Run again on this branch, 08:00 and
20:00 both come due once. Trade-off of the fix: a learner told at 08:00 who has not practised is told again at 20:00,
which is what two times ask for. One half remains: the calendar file is still built from the first time only
(`js/app.js:10294-10301`, `js/reminders.js:617`); writing one event per time would close it. After Pro lapses the stored
second time is silent and not named, kept through any save of the dialog, which says it is paused, and it reminds again
with Pro (QA-87, QA-90).

**SM-PTH-01. Two weekly goals disagree on the same week.** On Monday a learner sings one Mínimo of three steps, which
records three automatic takes. Historial's "Tu progreso" says "Sesiones esta semana: 3 · meta 3" with the met styling,
because `compute` counts every history entry since local Monday (`js/value-pulse.js:213-223`) against
`vt_goals_v1.weeklySessionsTarget`, 3 by default (`js/value-pulse.js:91-95`, `:251`, `js/app.js:9125-9133`). On the
same screen Tu camino says "Semanas cumpliendo tu meta: 0 · Tu mejor semana: 1 día" (`js/voice-path.js:760`) and home
says "Esta semana: 1 de 3–5 días" (`js/i18n.js:1067`), because the loop counts distinct practice days
(`js/practice-days.js:476`) against `vt_loop_v1.goal` (`js/daily-loop.js:1047-1051`, `js/voice-path.js:191-195`,
`:733-740`). On day 3 of the month simulation, Inicio said "Esta semana: 2 de 3–5 días" while Historial said "Sesiones
esta semana: 4 · meta 3": one said the week's goal was not met, the other that it was. The Pro coach line repeats the
takes goal ("Foco: 2/3 sesiones esta semana", `js/value-pulse.js:331-335`). Free learners see the picker disabled at 3
and the same met line (`js/app.js:9112-9122`). `tests/usage-calendar.spec.js:135` pins today's two units.
Recommendation awaiting the owner: one goal, counted in days, as the loop's range. The habit unit is the day, a range
survives a bad week, and a goal in takes is met by splitting one evening into short takes
(`docs/state-machines/research.md`, "What it means for the two weekly goals"). Historial would keep takes and minutes
as facts without "meta" or the met styling, and Pro's picker would become the range picker. Trade-off: Pro loses a
separately tunable number unless the range picker is presented as the Pro goal, and `weeklySessionsTarget` is synced
data that older builds keep merging, so it should stay stored and stop being shown rather than be deleted. Test to
write: one Mínimo on day one must not read as goal met anywhere, and the two surfaces must name the same count.

**SM-PTH-02. Stage news that the card never shows.** A learner has practised an Aire exercise on four earlier days
and practises one today outside a routine, so there is no completion card. Back home, `renderHomeButton` counts
unseen logros plus unseen stages (`js/voice-path.js:1226`), so the button reads "Tu camino · 1 nuevo" with the gold
dot for stage `breath:5`. The learner taps it. The card draws "Aire · 5 días · Lo practicas · esta semana" with no
"Nuevo" label, because only logros get one (`js/voice-path.js:1067`, `:1031-1046`) and an area row has no new marker
(`js/voice-path.js:1013-1024`). The watcher marks the stage seen (`js/voice-path.js:1195`, `:1139-1143`) and the
button drops to "Tu camino · 3 logros". In a variant, a speaking area reaches its fifth day on the vocal tab and the
learner switches to the singing tab: the button says "1 nuevo", the singing card does not list the area at all
(`js/voice-path.js:722`), and the stage is still marked seen. The completion card's "Y 1 más en Historial, en Tu
camino" points at the same invisible stage (`js/voice-path.js:1278`, `:1283`). Suggested fix: give an area row a
"Nuevo" state for its unseen stage (pass the unseen stages into `cardHtml`), and mark seen only the stages of the
areas listed for the current track. Trade-off: a stage reached on the other track stays news until the learner opens
that track's card, which is honest but leaves the dot on longer. The other route, counting only logros and listed
stages on the button, is simpler and keeps stages from ever being news on the home button. Test to write: the
inventory's scenario must find a labelled row for `breath:5`, and the other track's stage must stay unseen.

**Low issues, in a line each.**
- SM-RTN-03: store the session under `scopedKey`, or stamp the profile and account into it and treat another's as
  none, leaving it parked for its owner. Trade-off: a teacher who switches profile mid-routine on purpose has to
  switch back to finish.
- SM-RTN-04: record practised steps in the session (`session.practised`) as `recordPracticeIfDue` credits them,
  judge on that list, and mark basics on the day the routine started. Trade-off: a step sung at 00:10 counts toward
  yesterday's basics, which the learner may read as the wrong day (`docs/state-machines/research.md`, section 6).
- SM-RTN-05: while signed in, hold the browser notification until this visit's first pull has settled, or a short
  timeout offline. Trade-off: an honest reminder comes a few seconds later.
- SM-RTN-06: show coverage at render without writing, and commit spends in `record()` against the whole gap when the
  learner practises again. Trade-off: until then the streak reads as "held" on a promise. The owner may instead keep
  the code and change the stated rule to a spend per missed day.
- SM-RTN-07: a basics, daily or set session not started today stops owning the panel, which offers the Mínimo with
  "Continuar la del lunes" as a secondary link. Trade-off: a learner who meant to finish yesterday's class needs one
  more tap.
- SM-RTN-08: ask the Terminar question when a session past step 1 is open, or park the old one. Trade-off: one more
  question on the way into a set.
- SM-RTN-09: on a storage event for `vt_session_v1`, redraw the banner, and when the open step is no longer the
  session's, leave guided mode with a short message; record the step's practice even when the session is gone.
  Trade-off: a tab can drop out of a routine under the learner, with a message saying why.
- SM-PTH-03: do not persist the contact when it equals the signed-in email, or store the account with the draft and
  drop the contact when it differs. Trade-off: a reporter who typed another address on purpose keeps it only in the
  second form.
- SM-PTH-04: keep one pending send per page; reopening during it shows the sending state, and a reference that lands
  in a closed dialog is shown on the next open. Trade-off: a stuck request blocks a second report until its 12 s
  timeout.
- SM-PTH-05: when `watchSeen` replaces a watcher that saw the card on screen, or the card is drawn while not rendered,
  clear the lingering labels. Trade-off: a label can vanish slightly earlier when Historial draws the card twice on
  the way in, which is what lingering was for, so the clear must key on the card not being rendered.
- SM-PTH-06: mark the unseen items seen on Ocultar or Mostrar, or record in docs/48 §2 that they are kept. Trade-off:
  marking them loses news the learner never saw.
- SM-PTH-07: store the sign-in fingerprint and profile with each id said during the wait, and act after it only for
  the same practiser and only on ids today's practice earned. Trade-off: a little more memory state.
- SM-PTH-08: make the merge keep unknown fields (`{...B, ...A}` normalised, then the known fields), and consider a
  reload prompt when the served build changes. Trade-off: unknown fields are carried forever, with no way to drop
  one but a new version.
- SM-PTH-09: migrate in memory on every read and persist only when no handover waits. Trade-off: the migration runs
  on every read until the wait ends.
- SM-PTH-10: mark P48-6 Fixed by PR #52 (earned and seen split, with the migration) and rewrite docs/48 D4 (5).

## Useless or contradictory states

- **Completed session** (R1). Never leaves except by a new start: the banner hides on `completed`
  (`js/app.js:2315-2321`), so neither Terminar nor Reanudar can reach it, and `resumeStructured`'s "already done"
  toast (`js/app.js:7972-7974`) is unreachable from the page. Harmless: home and Continuar ignore it
  (`js/daily-loop.js:1142`, `js/app.js:2269`), and the next start overwrites it.
- **Orphan session** (R1, an open session whose current step left the catalog after a deploy). Home's panel treats it
  as none (`js/daily-loop.js:1143-1144`), while the banner, drawn on every view (`js/app.js:1962`, `:2310-2354`),
  still names "Ejercicio n de N". Contradictory, rare, low harm.
- **Stale session** (R1, open since an earlier day). Not a state the code names: nothing reads `startedAt`. It never
  leaves and outranks the loop's comeback. Not harmless: SM-RTN-07.
- **`completedIds`, `startedAt` and `pausedAt`** (R1). Written (`js/session.js:47-49`, `:66`, `:90`) and read by
  nothing outside `js/session.js`; `completedIds` also lists skipped steps. Harmless dead fields, but a future reader
  would take `completedIds` for "practised".
- **One session for every profile** (R1 against R2). The session says one learner is mid-routine while the
  profile-scoped ledger belongs to another. Not harmless: SM-RTN-03.
- **Another tab's routine screen after Terminar** (R1). Its banner and buttons contradict the cleared key. Not
  harmless: SM-RTN-09.
- **Rest spent on a practised day** (R3 against R2). After SM-RTN-01's pull, a day is both practised and in
  `rest.used`, and the tab's `lastRest` keeps saying a rest day covered it (`js/daily-loop.js:1149`). Not harmless.
  Since QA-99 round 2 the bank no longer pays for it (the replay skips a spent day that counts); the line remains.
- **Rest notice dropped by a merge** (R3 Pending). `merge` returns no `restJustUsed` (`js/practice-days.js:907-912`),
  so a notice not yet told when a pull is written is lost and the spend goes unsaid; other tabs never tell it
  either. Low harm.
- **Bank above the cap** (R3). After Pro lapses a bank of 3 stays over a cap of 2 (`js/practice-days.js:101`,
  `:127-129`). Contradicts the cap shown; harmless, the learner keeps what they earned.
- **Future day** (R2). A row dated after today reads "future" while it counts in `practiceDays`
  (`js/practice-days.js:238-239`, `:436`). Rare (time zones), harmless.
- **Told flag in one tab, banner in another** (R7). The browser's flag says told while a tab opened later shows no
  banner. Harmless by design: one reminder per time.
- **Second time after a Pro lapse** (R7). Hidden field, silent, not named, kept through saves and said to be paused in
  the dialog; it reminds again with Pro (QA-90). If it has passed when Pro returns that day, it is told once that day. A
  licence still being renewed, or an account the worker has not answered yet, is no lapse: a reminder given in that
  window also marks the second time told, and Inicio is drawn again when the plan comes back, so a Pro learner back
  after the 72-hour licence ran out is told once for the evening (QA-97). If the plan then settles free, that second
  time is not told that day even if Pro returns.
- **A dialog left open while the clock passes a time** (R7). A time set before its minute stays owed through any later
  save of that opening; one set, or switched on, after it is not owed. The moment is the time's entry into the fields,
  not the save (QA-97).
- **A record from before `toldMins`, or from before its three sets** (R7). Its `lastNotifiedSlot` is read as every
  time up to it told, and a day mark with no slot as the whole day (`js/reminders.js:97-107`). A `toldMins` written
  before QA-93, which held "not owed" marks too, is read as told, so a time switched on late and moved that same day
  does not remind on the day this ships. Transitional and intended, so nobody is told twice on the day this ships.
- **A tab on the code before QA-93** (R7). It reads only `toldMins`, so a time in `movedMins` or `skipMins` looks owed
  to it, and it can tell that time once on the day this ships, until it reloads. Transitional.
- **Milestone jumped by a pull** (R4). A count that passes a milestone through a merge never tells it
  (`js/daily-loop.js:950-954`). Harmless.
- **Sessions goal met, day goal not** (R8 against R4). Not harmless: SM-PTH-01.
- **Fallback badge list** (R8). `achievements()` builds the old grid, `goal_week` included, only when `VTPath` is
  missing (`js/value-pulse.js:347-364`); the page runs `js/voice-path.js` (`qa/bundles.json:66`, the core bundle), so it is
  unreachable there. Harmless dead code.
- **Legacy stage states** (P1). Written only by the pre-merge builds 622052a and d8206e9, never on main, so the
  migration is effectively dormant in production. Harmless, except that it is the one writer that breaks the wait
  rule (SM-PTH-09).
- **Uninitialised newcomer's part** (P1). After a handover split the newcomer's bag has no flags, and its first
  evaluate files everything as seen (`js/voice-path.js:438-442`), so a logro earned during the wait is never
  announced. Harmless: the wait announces nothing anyway.
- **Stage unseen on another track** (P1, P2). Counted as news on home, never listed on this track's card, and marked
  seen when that card shows. Not harmless: SM-PTH-02.
- **Labels stuck** (P2). Never leaves on the common Historial, Inicio, Historial path. Not harmless: SM-PTH-05.
- **Switch withheld** (P3). Drawn only while a handover waits; the card says why (`js/voice-path.js:1056-1061`).
  Harmless.
- **Thanks drawn into a closed report dialog** (P9). The reference is never seen and the next open shows an empty
  form. Not harmless: SM-PTH-04.
- **Scale "not rated"** (P10). Unreachable from the form, whose scales always hold a value (`js/metrics.js:77-81`).
  Harmless dead branch.
- **Historial load error** (P8). Reached only if drawing throws; a failed recordings read is caught and drawn as none
  (`js/app.js:7913-7916`, `:7958-7960`). Harmless.
