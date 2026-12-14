# The app shell, views, dialogs and page versions

This part of the app keeps track of everything the page does around an exercise: when the first paint may happen and in
which language, which of the two site designs is on, which view and address are open and what Back and Forward do,
whether a dialog, the tour, the microphone primer or the leave question holds the keyboard, which routine the session
banner names, and whether statistics and experiments may run at all. Most of it lives in the memory of one tab: the
app's `state` (`state.view`, `state.structured`, `state.pendingLeave`, `state.leavePromptOpen`, `js/app.js:10`, `:14`,
`:29`, `:59`), the router's `route` object (`js/app.js:1663-1672`), the banner's `endAsking` (`js/app.js:2448`), the
focus-trap stack (`js/focus-trap.js:42`), the tour's step list and flags (`js/tour.js:1093-1124`), the Progreso tab and
catalog folds (`js/site-layout.js:33-34`), the statistics held for an answer (`js/analytics.js:372-385`), and classes on
`<html>` and `<body>` (`js/boot-head.js:384-385`). The URL hash and `history.state` hold the view for each history entry
of the tab (`js/app.js:1774-1786`). sessionStorage holds, per tab, `vt_lang_link` (`js/boot-head.js:211`),
`vt_wb_dismiss` (`js/app.js:9977`, `:10268`) and the upgrade-moment dismissals `vt_value_prompt_<id>`
(`js/value-pulse.js:566-584`). localStorage, shared by every tab of the browser, holds `vt_lang` and `vt_lang_seen_v1`
(`js/boot-head.js:148`, `:269`), `vt_site_version_v1` (`js/site-version.js:43`), `vt_ab_v1` (`js/experiments.js:25`),
`vt_eu_consent_v1` (`js/region-gate.js:54`), `vt_analytics_v1` and `vt_analytics_optout_v1` (`js/analytics.js:35-36`),
the tour keys `vt_tour_v1`, `vt_tour_auto_v1`, `vt_ui_tour_seen_v1`, `vt_ui_tour_off_v1` and `vt_mic_primed_v1`
(`js/tour.js:29-34`), the ad throttles `vt_ads_last_home_v1` and `vt_ads_last_post_v1` (`js/ads.js:9-10`),
`vt_reminders_v1` (`js/reminders.js:14`) and the guided session `vt_session_v1`, which is one key for the whole browser,
not one per practice profile (`js/storage.js:10`, `:465-471`). No machine here writes IndexedDB, a D1 table or a KV key
itself: statistics leave through the worker's `/v1/events` once they are allowed, a problem report through
`js/reports.js` (see [worker-and-admin.md](worker-and-admin.md)), and the practice a take records reaches the D1
`progress` row only through sync ([accounts-and-sync.md](accounts-and-sync.md), S9). Checked on 2026-11-26 against
branch `claude/project-thread-0x2uc3`, which is main plus the open PR #59; every line number below is that branch's.
Every citation in this paragraph is of commit `7e09247` (2026-12-01), checked again on 2026-12-07, and so are the
citations QA-98 corrected below. The branch changed while this was checked (`js/app.js`, `js/i18n.js`, `js/account.js`,
`js/license.js`, `js/sync.js`, `js/reminders.js` and `js/practice-modes.js` moved between 04:10 and 04:25 UTC), so every
citation into those files was found again by its code after the last change, not carried over by number.

In the diagrams, blue states are written to storage (localStorage or sessionStorage) and white states are held in
memory or in the page's DOM only. A note in each diagram says whether its states are kept per tab, per browser or per
document. Most of the defects below are two copies of one state disagreeing: one tab's memory and the browser's
storage, the sign-in flag and the sync status, the address and the dialog left open over it.

| Machine | Files | Where its state lives | What it decides |
| --- | --- | --- | --- |
| [SH1. Boot hold and first paint](#sh1-boot-hold-and-first-paint) | `js/boot-head.js`, `js/frame-guard.js`, `js/i18n-early.js`, `js/boot-ready.js` | classes on `<html>`, `body[aria-busy]`, `vt_lang_seen_v1` | When the page may be painted, and whether a framed page is shown at all |
| [SH2. Interface language](#sh2-interface-language) | `js/boot-head.js`, `js/i18n.js`, `js/app.js` | `vt_lang`, `vt_lang_link` (per tab), `?lang=`, `VTI18n.lang`, `html[lang]` | Which language the page speaks |
| [SH3. Site design and its visit clock](#sh3-site-design-and-its-visit-clock) | `js/site-version.js`, `js/experiments.js` | `vt_site_version_v1`, `?version=`, `html[data-site-version]`, tab memory | Which design (a or b) is painted, and how its use is timed |
| [SH4. Progreso tabs and catalog folds](#sh4-progreso-tabs-and-catalog-folds) | `js/site-layout.js` | tab memory, `#view-history[data-progress-tab]` | Which Progreso tab design b shows, and which catalog groups are folded |
| [SH5. Views and addresses](#sh5-views-and-addresses) | `js/app.js` | `state.view`, `route`, URL hash, `history.state` | Which view is on screen, and what Back and Forward do |
| [SH6. Exercise player, shell side](#sh6-exercise-player-shell-side) | `js/app.js`, `js/tour.js`, `js/storage.js` | tab memory, `vt_progress_v1` and `vt_days_v1` (through `js/storage.js`), `vt_mic_primed_v1` | Whether a take is starting, live, stopped or rated |
| [SH7. Leave question](#sh7-leave-question) | `js/app.js` | tab memory, `#leave-modal` | Whether leaving an exercise asks first, and where it goes after |
| [SH8. Guided session banner](#sh8-guided-session-banner) | `js/app.js`, `js/session.js`, `js/storage.js` | `vt_session_v1` per browser (through `js/storage.js`), `endAsking` | Which routine and step the banner names, and what Siguiente opens |
| [SH9. Dialog stack](#sh9-dialog-stack) | `js/focus-trap.js`, `js/app.js`, `js/tour.js`, `js/reports.js` | tab memory, `[hidden]` on each dialog, body classes | Which dialog holds the keyboard, and where focus goes when it closes |
| [SH10. Site tour, help packs and mic primer](#sh10-site-tour-help-packs-and-mic-primer) | `js/tour.js`, `js/app.js` | the five tour keys, tab memory | Whether the tour or an exercise's help is running, and whether it opens by itself |
| [SH11. Ask-first consent and the statistics queue](#sh11-ask-first-consent-and-the-statistics-queue) | `js/region-gate.js`, `js/analytics.js`, `js/privacy-switch.js` | `vt_eu_consent_v1`, `vt_analytics_optout_v1`, tab memory | Whether statistics may be kept and sent, and what happens to those held |
| [SH12. Experiment assignment and exposure](#sh12-experiment-assignment-and-exposure) | `js/experiments.js`, `js/experiments-config.js` | `vt_ab_v1`, `?ab_<key>=` | Which arm a browser is served and recorded in |
| [SH13. Ad slots](#sh13-ad-slots) | `js/ads.js`, `js/ads-config.js`, `js/app.js` | ad throttle keys, slot DOM | Whether a slot shows anything (nothing, in this build) |
| [SH14. Home and Historial banners](#sh14-home-and-historial-banners) | `js/app.js`, `js/value-pulse.js`, `js/reminders.js` | DOM, `vt_reminders_v1`, sessionStorage dismissals | Whether the upgrade moment, the due reminder or the welcome back is on screen |
| [SH15. Kept storage and the Safari backup notice](#sh15-kept-storage-and-the-safari-backup-notice) | `js/keep-progress.js`, `js/storage.js` | `vt_persist_asked_v1`, `vt_keep_notice_later_v1`, tab memory, `#keep-progress[hidden]` | Whether the browser is asked to keep the site's storage, and whether a Safari learner is told how to keep their practice |

## Loading and language

### SH1. Boot hold and first paint

**What it is for.** The page is held invisible until the app has started, so a learner never sees the unwired markup
under the hero, and a visitor who reads English is held a little longer so the Spanish markup never shows under an
English page. Two holds run side by side: `vt-boot-pending` on `<html>` with `aria-busy` on `<body>`
(`js/boot-head.js:378-385`), and `vt-i18n-pending` for an English visitor (`js/boot-head.js:460-470`). A page loaded
inside any frame hides itself and asks to be the top window (`js/boot-head.js:62-70`, `js/frame-guard.js:28-35`).

```mermaid
stateDiagram-v2
  direction LR
  state "Framed, html display none" as Framed
  state BootHold {
    state "Held, vt-boot-pending and aria-busy" as Held
    state "Ready, vt-boot-ready" as Ready
    [*] --> Held : boot-head runs
    Held --> Ready : boot-ready, or window load
    Held --> Ready : 8 s on one script, or 20 s
  }
  state EnglishHold {
    state "Spanish, no hold" as NoHold
    state "Held for English, vt-i18n-pending" as HeldEn
    state "Let go, Spanish shown" as LetGo
    state "English shown" as Translated
    [*] --> NoHold : resolve gives es
    [*] --> HeldEn : resolve gives en
    HeldEn --> Translated : i18n-early runs init
    HeldEn --> LetGo : script error, or 8 s
    HeldEn --> LetGo : i18n.js missing, init throws
    LetGo --> Translated : i18n-early runs late
  }
  state Migration {
    state "No mark" as Unseen
    state "Marked, vt_lang_seen_v1" as Seen
    [*] --> Unseen
    [*] --> Seen : marked on an earlier load
    Unseen --> Seen : first load, keeps es if practised
  }
  [*] --> Framed : inside any frame
  note right of Framed
    Per document, on html and body.
    The holds still run under a framed page.
    Only the migration mark is stored, once per browser.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Seen stored
```

**Invariants.**
- The first paint is in the language the app will show, or in Spanish; never English markup under `lang="es"`. Holds:
  the English hold is set before the first paint (`js/boot-head.js:460-470`) and is lifted only by `i18n-early`'s
  `finally` (`js/i18n-early.js:17-19`) or by `letGo`, which puts the Spanish title and `lang="es"` back
  (`js/boot-head.js:471-487`).
- The hold always ends: by `boot-ready` on `DOMContentLoaded` (`js/boot-ready.js:69-82`), by the window's `load`
  (`js/boot-head.js:447-451`), or by the stall loop, eight seconds spent waiting on one script or twenty seconds in all
  (`js/boot-head.js:452-458`).
- A framed page never shows (`js/boot-head.js:62-70`; `admin.html` uses `js/frame-guard.js:28-35`).
- The let-go is not the end of the English hold. After an eight-second let-go, `i18n-early` still runs `VTI18n.init()`
  when `i18n.js` arrives and paints English (`js/i18n-early.js:10`), so a very slow line sees Spanish and then English.
  The first-paint rule above still holds; the second paint is a layout shift, not a mixed page.

**Talks to, and the copy it can disagree with.** It shares `VTLangPref.resolve()` with SH2, which `i18n.js` calls
through `startLang()` so the hold and the app cannot pick different languages (`js/boot-head.js:279-293`,
`js/i18n.js:2514-2521`). The state is per document; a page restored from the back-forward cache keeps the released
state. When storage is refused, `boot-head.js` swaps in an in-memory Storage (`js/boot-head.js:103-115`), so every
later machine in this file silently keeps nothing across reloads while its copy may say "en este navegador".

### SH2. Interface language

**What it is for.** The page speaks Spanish or English. The language is decided once at load, in this order: the
address's `?lang=`, the stored choice `vt_lang`, the language an address named earlier in this tab
(`vt_lang_link` in sessionStorage), and the browser's languages (`js/boot-head.js:286-288`, `:211-226`). Only the
learner's own press stores a choice (`js/i18n.js:2474-2482`).

```mermaid
stateDiagram-v2
  direction LR
  state Shown {
    state "Spanish, html lang es" as Es
    state "English, html lang en" as En
    [*] --> Es : resolve gives es
    [*] --> En : resolve gives en
    Es --> En : language button or footer link
    En --> Es : language button or footer link
    Es --> En : back from cache, resolve says en
    En --> Es : back from cache, resolve says es
  }
  state Choice {
    state "No choice, browser guess" as Guess
    state "Chosen, vt_lang" as Chosen
    state "Named by an address, vt_lang_link" as Linked
    [*] --> Guess
    Guess --> Linked : opened at a lang address
    Guess --> Chosen : setLang
    Linked --> Chosen : setLang
  }
  note right of En
    Shown is per tab, in VTI18n.lang and html lang.
    vt_lang is per browser, vt_lang_link per tab.
    A switch during a take sets langChangedMidTake.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Chosen,Linked stored
```

**Invariants.**
- `applyDom` resets every `[data-i18n]` node to its default text (`js/i18n.js:2527-2570`), so every node whose text
  the app rewrites must be repainted by `VTI18n.onChange` (`js/app.js:12042-12071`: the catalog, the open exercise,
  the step-done card, Plan and Historial, the session banner, the start panel, the billing chrome, the account panel,
  the value pulse and banner, the open Pro dialog, and an open tour).
- A browser guess is never stored as a choice: `showLang` shows without storing (`js/i18n.js:2484-2490`), and the
  back-forward cache restore uses it (`js/i18n.js:2609-2613`).
- A switch during a take relabels the panel when the take stops, not under the singer: `switchExerciseLanguage`
  sets `state.langChangedMidTake` (`js/app.js:12018-12035`) and `takeModeResult` relabels the mode after its result
  (`js/app.js:5844-5849`).

**Talks to, and the copy it can disagree with.** Every renderer through `VTI18n.onChange`, and the consent bar and
privacy switch through a `MutationObserver` on `html[lang]` (`js/privacy-switch.js:194-201`). It does not listen for the
storage event, so two open tabs keep different languages until a reload or a return from the back-forward cache
(`js/i18n.js:2609-2613`). An open dialog covers the language button, so no dialog is switched while open, though the Pro
dialog would redraw if it were (`js/app.js:12070`). A language switch while the microphone prompt is up is
[practice-and-modes.md](practice-and-modes.md) SM-MOD-09.

## Page versions

### SH3. Site design and its visit clock

**What it is for.** The site has two arrangements, Clásica (a) and Enfocada (b). The design is painted before the
first frame from the address (`?version=a|b`, a preview that is never stored) or from `vt_site_version_v1`
(`js/site-version.js:125-136`). With no choice made, the default is the arm of the experiment `site_layout_2026_11`,
the control while it is off (`js/site-version.js:142-152`). Beside the design the same key keeps a visit counter used
only for statistics, and a clock times how long each design is in use (`js/site-version.js:188-212`, `:238-308`).

```mermaid
stateDiagram-v2
  state Design {
    state "Control a, nothing stored" as DefA
    state "Experiment arm, src default" as DefArm
    state "Chosen, src chosen" as Chosen
    state "Link preview, version address" as Preview
    [*] --> Preview : address names a version
    [*] --> DefA : nothing stored
    [*] --> DefArm : arm stored on an earlier load
    [*] --> Chosen : choice stored
    DefA --> DefArm : settleDefault, split on, may count
    DefA --> DefArm : forced ab link, stored anyway
    DefArm --> DefA : split off, stored arm removed
    DefArm --> DefA : statistics switched off
    DefA --> Chosen : design menu
    DefArm --> Chosen : design menu
    Preview --> Chosen : design menu
    DefA --> Chosen : another tab chose, even mid-take
    DefArm --> Chosen : another tab chose, even mid-take
    Chosen --> Chosen : another tab chose the other
  }
  state Clock {
    state "Idle, since 0" as Idle
    state "Timing a stretch" as Timing
    [*] --> Idle
    Idle --> Timing : shown, input, back from cache
    Timing --> Idle : hidden or pagehide, sends layout_time
    Timing --> Timing : 5 min chunk, or input after idle
  }
  note right of Chosen
    vt_site_version_v1 is per browser, with the visit counter.
    The preview flag and the clock are per tab, in memory.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class DefArm,Chosen stored
```

**Invariants.**
- A design never changes mid-take: the control is hidden inside an exercise for that reason (`index.html:138-140`,
  `css/site-version.css:53`). Broken: another tab's choice is followed at once, whatever this tab is doing
  (`js/site-version.js:365-375`). See SM-SHL-07.
- A forced experiment link stores nothing (`js/experiments.js:116-121`). Broken: `settleDefault` hands the forced arm
  to `rememberDefault`, which stores it as the default (`js/site-version.js:146-148`, `:162-175`). See SM-SHL-10.
- Only a browser that may keep statistics keeps the visit counter (`mayCount`, `js/site-version.js:104-109`, checked
  by `touchVisit` at `:188`), and switching statistics off drops it while keeping a chosen design
  (`forgetCounts`, `js/site-version.js:381-396`). Holds.

**Talks to, and the copy it can disagree with.** It asks SH12 for the arm (`exposeOnce`), SH11 whether it may count,
and `js/analytics.js` to send `layout_session`, `layout_switch` and `layout_time`; it tells SH4 through the
`vt:site-version` event (`js/site-version.js:177-183`). The design is shared by every tab, but only a chosen design is
followed across tabs (`js/site-version.js:365-375`). `privacy.html` and `terms.html` load this file without
`analytics.js` or `experiments.js`, so they paint the stored design and never settle a default. A newer build's unknown
version stored as chosen makes this build paint "a" and skip the experiment default (`js/site-version.js:119-122`,
`:142`).

### SH4. Progreso tabs and catalog folds

**What it is for.** Design b groups Plan and Historial under one header button, Progreso, with four tabs: Historial,
Plan, Estadísticas and Perfiles (`js/site-layout.js:31`). Plan is its own view; the other three are one view,
`#view-history`, told which part to show by `data-progress-tab` (`js/site-layout.js:56-87`). Design b also folds the
catalog's groups, the first one open (`js/site-layout.js:199-231`). Nothing in `js/app.js` is edited for this: the
file watches the views' classes and clicks the buttons design a has (`js/site-layout.js:149-158`, `:365-373`).

```mermaid
stateDiagram-v2
  direction LR
  state "Off, design a" as Off
  state Progreso {
    state "Historial tab" as HistTab
    state "Plan tab, view plan" as PlanTab
    state "Estadísticas tab" as StatsTab
    state "Perfiles tab" as ProfTab
    [*] --> HistTab : first open this page load
    HistTab --> PlanTab : tab or swipe
    PlanTab --> StatsTab : tab or swipe
    StatsTab --> ProfTab : tab or swipe
    ProfTab --> StatsTab : tab or swipe
    StatsTab --> PlanTab : tab or swipe
    PlanTab --> HistTab : tab or swipe
  }
  [*] --> Off : design a
  [*] --> Progreso : design b, in Plan or Historial
  Off --> Progreso : design b painted
  Progreso --> Off : design a painted
  note right of ProfTab
    Memory only, per tab. A reload starts on Historial
    with the first catalog group open. Historial,
    Estadísticas and Perfiles are one view.
  end note
```

**Invariants.**
- Plan is never the Historial view's `data-progress-tab` (`js/site-layout.js:62-63`, `:75`). Holds.
- Every catalog card is visible in design a: switching to a undresses the group heads and unfolds every card
  (`js/site-layout.js:234-254`). Holds.
- A swipe never starts on the header, a dialog, the tour or a control that takes a sideways drag
  (`js/site-layout.js:123-135`). Holds.

**Talks to, and the copy it can disagree with.** The header buttons `#btn-plan` and `#btn-history` of SH5, so leaving
an exercise for a tab goes through the leave question; Tu camino opens the Estadísticas tab through
`VTSiteLayout.openProgress` (`js/site-layout.js:389`). It follows another tab's design change at once through SH3, so
the header can swap Plan and Historial for Progreso under a learner mid-take (SM-SHL-07). The tab and the folds are
memory only and never disagree with storage, because none is kept.

## Views and the exercise

### SH5. Views and addresses

**What it is for.** Every view has an address, so Back, a reload and a shared link work: Practicar is the bare
address, then `#plan`, `#historial` and `#ejercicio/<id>` (`js/app.js:1499-1505`). The browser's Back runs the same
code as the buttons (`onRoute`, `js/app.js:1806-1839`), so leaving a started exercise still asks first. Leaving an
exercise for the page it was opened from steps the history back instead of adding an entry, so the phone's Back from
Practicar still leaves the site (`js/app.js:1655-1666`).

```mermaid
stateDiagram-v2
  state Pages {
    state "Practicar, bare address" as Home
    state "Historial, address historial" as History
    state "Plan, address plan" as Plan
    Home --> History : header nav, entry pushed
    History --> Plan : header nav, entry pushed
    Plan --> Home : header nav, entry pushed
  }
  state "Exercise, address ejercicio/id" as Exercise
  state "Own Back on its way, up to 1.5 s" as PendingBack
  state "Tour stop, no address" as TourStop
  [*] --> Pages : address names a page, or nothing
  [*] --> Exercise : address names a known exercise
  Pages --> Exercise : open, entry pushed with its origin
  Exercise --> Exercise : next exercise, entry replaced
  Exercise --> PendingBack : leave to its origin, history back
  PendingBack --> Pages : popstate, settleOwnBack
  Exercise --> Pages : leave elsewhere, entry replaced
  Exercise --> Pages : Back or Forward, asks when due
  Exercise --> Exercise : Back with the leave question, stays
  Pages --> TourStop : tour step, silent route
  TourStop --> Pages : tour ends, place put back
  note right of PendingBack
    state.view and route are per tab, in memory.
    history.state keeps the origin, guided flag and
    scroll per entry, across reloads and the cache.
  end note
```

**Invariants.**
- The address names the view on screen, except during the tour's stops, which are silent by design
  (`tourShow`, `js/app.js:3250-3272`, `route.silent`).
- Leaving an exercise with practice due always asks (`leaveExercise`, `js/app.js:3066-3075`). Two ways skip the
  question and call `forceOpenExercise` directly: `VTApp.openExercise`, which is `forceOpenExercise` under another
  name (`js/app.js:11940`), and the tour's exercise stop (`js/app.js:3261`). Both still record the practice first
  (`js/app.js:3149`), but neither offers the rating. See SM-SHL-08.
- Back from an exercise to its origin steps back instead of pushing (`js/app.js:1655-1666`), and a page left keeps
  its scroll in its entry (`js/app.js:1684`, `:1868-1885`).
- What is open over the page closes before the page changes (`closeOverPageForRoute`, `js/app.js:1754-1764`). Broken
  for the problem-report dialog, which the list leaves out. See SM-SHL-06.

**Talks to, and the copy it can disagree with.** The leave question (SH7), the tour (ended on `popstate` with nothing
recorded, `js/app.js:1819`), `site-layout.js` through a `MutationObserver` on `.view` (SH4), the goal sets, whose
dialogs close when Practicar loses `.active` (`js/session-sets.js:1036-1039`), and the daily loop's dialogs. The route
is per tab and `history.state` per entry; nothing is shared across tabs. The redraw a storage event triggers calls
`renderHistory` or `renderPlan` only for the view already open (`js/app.js:9721-9732`), so another tab's write never
moves this tab to another view.

### SH6. Exercise player, shell side

**What it is for.** What the page offers around a take: Empezar, the microphone primer, the live stage, Detener, the
card that ends a timed step, and the rating card. The take's own audio, recorder and clock are mapped in detail in
[practice-and-modes.md](practice-and-modes.md) (P5, P6, M1); this section keeps only the states the shell routes
between.

```mermaid
stateDiagram-v2
  state "Opened, not started" as Opened
  state "Mic primer asking" as Primer
  state "Starting, mic and piano" as Starting
  state "Live, body practice-live" as Live
  state "Mic blocked, cannot run" as Blocked
  state "Stopped, not rated" as Stopped
  state "Step done card, guided" as StepDone
  state "Time is up card, single" as Ended
  state "Rated, saved" as Rated
  [*] --> Opened : exercise opened
  Opened --> Primer : Empezar, first mic exercise
  Primer --> Starting : Permitir, same exercise open
  Primer --> Opened : No, Escape, Back
  Opened --> Starting : Empezar
  Starting --> Live : mic or sound started
  Starting --> Blocked : mic and sound refused
  Starting --> Opened : stopped before live
  Blocked --> Starting : Intentar de nuevo
  Live --> Stopped : Detener, leave, switch, pause
  Live --> StepDone : timer 0, guided step
  Live --> Ended : timer 0, single exercise
  Stopped --> Rated : rate, 15 s or more
  Ended --> Rated : rate, 15 s or more
  StepDone --> [*] : Siguiente opens the next step
  Stopped --> Starting : Empezar again
  Rated --> Starting : Empezar again, new take
  note right of Stopped
    Memory per tab. From Live, Stopped and the cards an
    automatic take goes to vt_progress_v1 and vt_days_v1
    once credit is reached, on hide, pagehide or leaving.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Rated stored
```

**Invariants.**
- One history entry per open: the automatic take is replaced by the rated one (`recordPracticeIfDue`,
  `js/app.js:2952-2994`, `replaceId` at `:2962`; `completeExercise`, `:6852-6892`).
- The day is credited each second once (`creditedSec`, `js/app.js:2976`).
- No live microphone after leaving the view: every way out stops the take (`leaveExercise`, `js/app.js:3090-3107`;
  `forceOpenExercise`, `:3155`; `advanceStructured`, `:8045`; `endStructured`, `:8074`).
- Time with the page hidden is not practice. Fixed in PR #59 (QA-77): the take's credit clock pauses on hide and
  resumes on return (`js/app.js:8564-8597`). Was SM-PRA-01.
- The mode is asked for its result once per take. Fixed in PR #59 (QA-78): `stopPractice` asks only when a take was
  live or starting (`js/app.js:5797-5825`). Was SM-MOD-01.
- An old take never plays into the new take's microphone. Fixed in PR #59 (QA-79): Empezar pauses every take player
  first (`pauseTakePlayers`, `js/app.js:5092-5126`). Was SM-MOD-02.
- A late primer answer never opens the microphone behind another page (`js/app.js:5201-5205`).

**Talks to, and the copy it can disagree with.** The leave question (SH7), the guided session (SH8), the day ledger
and the daily loop (`js/app.js:2977`, `:2992`), the post-session ad slot (`js/app.js:6237`) and the upgrade moment
(`js/app.js:6813`). The take is per tab; two tabs practising write the same `vt_progress_v1` and `vt_days_v1` keys,
which [accounts-and-sync.md](accounts-and-sync.md) covers (S10, S11).

### SH7. Leave question

**What it is for.** Leaving an exercise that holds practice worth keeping, and not yet rated, asks "Puntuar ahora",
"Salir sin puntuar" or "Seguir practicando" (`shouldPromptOnLeave`, `js/app.js:2928-2934`; `promptLeaveExercise`,
`:3000-3064`). Practice is kept either way; only the rating is at stake.

```mermaid
stateDiagram-v2
  direction LR
  state "Closed" as Closed
  state "Asking, leave-modal open" as Asking
  state "Puntuar ahora chosen, destination kept" as SaveChosen
  [*] --> Closed
  Closed --> Asking : a way out with practice due
  Asking --> Asking : a second way out, refused
  Asking --> SaveChosen : Puntuar ahora
  Asking --> Closed : Salir sin puntuar, practice kept
  Asking --> Closed : Seguir practicando, Escape, Back
  SaveChosen --> Closed : rating saved, goes there in 400 ms unless a take started meanwhile
  SaveChosen --> Closed : Empezar, as Seguir practicando
  SaveChosen --> Closed : another exercise opened
  note right of SaveChosen
    Memory only, per tab. A reload drops the question,
    and pagehide has already recorded the practice.
  end note
```

**Invariants.**
- A second way out while the question is up never tears the take down: `leaveExercise` returns `false` at once
  (`js/app.js:3071`), and Back or Forward answers it "Seguir practicando" and puts the address back
  (`js/app.js:1742-1751`, `:1811-1814`).
- "Salir sin puntuar" still records the practice (`js/app.js:3091`).
- The destination kept by "Puntuar ahora" belongs to that rating. Holds since QA-96: Empezar drops it (`startPractice`,
  `js/app.js:5395`), and one a rating took is not taken over a take started in its 400 ms (`followRatedTake`,
  `js/app.js:7146-7178`); before, a later, unrelated rating navigated away
  ([practice-and-modes.md](practice-and-modes.md) SM-PRA-06), and a Start waiting through the rating went live behind
  Inicio (RT4-TAKE-1).

**Talks to, and the copy it can disagree with.** The router (SH5), the take (SH6), and the tour, whose header button
waits for the answer before it starts (`js/tour.js:1126-1139`). Memory only, so nothing can disagree with storage.

### SH8. Guided session banner

**What it is for.** A routine (a catalog route, today's basics, the daily class or a goal set) is one stored session:
its order, its step, and whether it is active, paused or completed (`js/session.js:33-56`). The banner over every view
names the step and offers Pausar, Reanudar and Terminar; past the first step, Terminar asks first
(`js/app.js:2310-2382`). Siguiente in the exercise moves the routine one step (`advanceStructured`,
`js/app.js:8040-8068`).

```mermaid
stateDiagram-v2
  state "No routine" as None
  state "Active, Ejercicio n de N" as Active
  state "Paused, En pausa" as Paused
  state "Completed" as Completed
  state "Asking, Terminar la rutina" as EndAsking
  state "Stale, another tab changed it" as Stale
  [*] --> None : nothing stored
  [*] --> Active : stored active
  [*] --> Paused : stored paused, toast on load
  None --> Active : start a routine
  Completed --> Active : start a routine
  Active --> Active : Siguiente, Saltar or rated save
  Active --> Completed : last step done
  Active --> Paused : Pausar
  Paused --> Active : Reanudar, or Empezar on its step
  Active --> EndAsking : Terminar past step 1
  Paused --> EndAsking : Terminar past step 1
  EndAsking --> Active : Seguir or Escape
  EndAsking --> Paused : Seguir or Escape, was paused
  EndAsking --> None : Sí, terminar, practice kept
  Active --> None : Terminar on step 1
  Active --> Stale : another tab ends or restarts it
  Stale --> Stale : Siguiente does nothing
  Stale --> Active : Siguiente opens the other routine
  note right of Stale
    vt_session_v1 is one key per browser, shared by
    every tab and profile, last writer wins.
    EndAsking and Stale are this tab's memory.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Active,Paused,Completed stored
```

**Invariants.**
- The banner describes the stored session. Broken across tabs: a storage event on `vt_session_v1` redraws the value
  pulse, the catalog and the open Plan, Historial or start panel, never the banner (`js/app.js:9721-9732`,
  `:9759-9765`). See SM-SHL-02.
- Siguiente moves exactly one step: it marks complete only the step that is open (`js/app.js:8053`), and a rated save
  does it once (`js/app.js:6245-6246`). Holds in one tab.
- Starting a routine never throws away a half-done one without asking. Broken: `VTSession.start` overwrites the one
  key (`js/session.js:54`); this is [routines-and-path.md](routines-and-path.md) SM-RTN-08.

**Talks to, and the copy it can disagree with.** The take (SH6), the daily loop's and the goal sets' completion cards
(`js/app.js:8065-8066`), the ad gate, for which an active routine is practice (`js/ads.js:79-85`), and the tour, which
shows the routine's step (`js/app.js:3233-3243`). The session is one key for the whole browser
(`js/storage.js:465-471`), so it is shared by every tab and every profile ([routines-and-path.md](routines-and-path.md)
SM-RTN-03); it is not synced across devices. Each tab's banner, `state.structured` and `endAsking` are its own copy
and can disagree with the key.

## Dialogs and the tour

### SH9. Dialog stack

**What it is for.** Every modal (the leave question, reminders, account, Pro, the microphone primer, the daily loop's
and the goal sets' cards, the problem report, the tour card) traps Tab inside itself while open and gives focus back
to its opener when it closes. Traps stack, so a dialog opened over another gives the keyboard back to the one under it
(`js/focus-trap.js:222-266`).

```mermaid
stateDiagram-v2
  state "No dialog" as NoDialog
  state "One dialog, its trap on top" as One
  state "Pro over reminders, two traps" as Stacked
  state "Tour card over a dialog" as TourOver
  state "Stale trap, hidden without release" as StaleTrap
  [*] --> NoDialog
  NoDialog --> One : open, trap activates
  One --> NoDialog : close, focus back to the opener
  One --> One : account to Pro, or Pro to account
  One --> Stacked : Free learner sets a second time
  Stacked --> One : Pro closes, reminders reasserted
  One --> NoDialog : Back or Forward closes it
  One --> One : Back or Forward, report dialog stays
  One --> TourOver : exercise help within 0.8 s
  TourOver --> NoDialog : one Escape closes both
  One --> StaleTrap : dialog hidden, no release
  StaleTrap --> NoDialog : next Tab or focus pops it
  note right of StaleTrap
    Memory only, per tab. Nothing survives a reload
    except the report draft.
  end note
```

**Invariants.**
- Focus stays in the top dialog (`onKeydown` and `onFocusIn`, `js/focus-trap.js:162-198`).
- Closing gives focus back to the opener, if the dialog still had it (`restore`, `js/focus-trap.js:150-160`;
  `release`, `:253-266`).
- The account and Pro dialogs are never open together: each closes before the other opens (`js/app.js:10035-10036`,
  `:11140-11141`, `:11730-11731`). Holds.
- One Escape closes one dialog. Broken where two document-level handlers both see their dialog open: the Pro dialog's
  (`js/app.js:11895-11899`), the account dialog's (`:11196-11200`) and the tour's (`js/tour.js:588-593`). See
  SM-SHL-05.
- Redrawing a dialog keeps the keyboard where it was. Broken in the Pro dialog, which rebuilds its rail buttons and
  plan cards (`js/app.js:10235-10256`, `:10021`). See SM-SHL-09.
- A dialog whose content changes height under the field being typed in is anchored to the top, so only what is below the
  field moves, and its overlay scrolls when the card is taller than the window: the reminder dialog
  (`css/styles.css:8330-8341`, QA-97). The other dialogs are centred.
- A box whose change waits on the browser's answer (the reminder's notice box and the permission prompt for notices) is
  saved as the answer leaves it: a redraw while the prompt is up (another tab's save, the plan changing) does not
  decide, and a change the learner makes to the box meanwhile wins over the answer (`js/app.js:10279-10293`, QA-97).

**Talks to, and the copy it can disagree with.** The router closes the Pro, account, primer, reminder and daily-loop
dialogs on Back or Forward (`js/app.js:1754-1764`), and the goal sets close theirs when Practicar loses `.active`
(`js/session-sets.js:1036-1039`). Only the microphone primer sets `body.modal-open` (`js/tour.js:1452`); the Pro and
account dialogs set `pricing-open` and `account-open` (`js/app.js:10283`, `:11067`), and the other dialogs set none,
which is why the tour cannot tell that a dialog is open (SH10). Memory only.

### SH10. Site tour, help packs and mic primer

**What it is for.** The site tour walks Practicar, an exercise, Plan and Historial, with the page under it inert
(`js/tour.js:1093-1124`, `:1064-1076`). An exercise's help pack is a short tour of one layout family, opened by itself
the first time a learner who finished the site tour opens an exercise of that family (`js/tour.js:1173-1195`). The
microphone primer says what the browser is about to ask before the first microphone exercise
(`js/tour.js:1387-1457`).

```mermaid
stateDiagram-v2
  state Runtime {
    state "Idle" as Idle
    state "Site tour, step n, page inert" as SiteTour
    state "Help pack, stays on the exercise" as Pack
    state "Mic primer open, modal-open" as Primer
    [*] --> Idle
    Idle --> SiteTour : Tour button or invitation
    Idle --> SiteTour : first visit, auto arm, 600 ms
    Idle --> Pack : exercise opened, 780 ms, family unseen
    SiteTour --> SiteTour : step shows a page silently
    SiteTour --> Idle : last step, or Saltar, close, Escape
    SiteTour --> Idle : Back or Forward, nothing written
    Pack --> Idle : last step, or Saltar ayuda
    Idle --> Primer : Empezar, first mic exercise
    Primer --> Idle : Permitir, No or Escape
    Primer --> Idle : Back or Forward, nothing stored
  }
  state Record {
    state "Tour not done" as NotDone
    state "Finished, vt_tour_v1" as Finished
    state "Dismissed, vt_tour_v1" as Dismissed
    [*] --> NotDone
    NotDone --> Finished : last step
    NotDone --> Dismissed : Saltar, close, Escape, invitation no
    Dismissed --> Finished : replayed to the end
    Finished --> Dismissed : replayed, then Saltar
  }
  note right of Dismissed
    The five tour keys are per browser, read on each use.
    Runtime is per tab, in memory.
    Exercise help opens by itself only after Finished.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Finished,Dismissed stored
```

**Invariants.**
- The page under the tour is inert: the views, the header and the footer (`js/tour.js:1064-1076`), and design b's
  bars (`js/site-layout.js:349-357`). Holds.
- Help never opens over a dialog or a take (`somethingIsAsking`, `js/tour.js:1197-1204`). Broken: it checks only
  `body.modal-open`, the primer and a live take, so it opens over the Pro or account dialog. See SM-SHL-05.
- The automatic tour opens once per browser (`vt_tour_auto_v1`, `js/tour.js:1317-1333`). Holds.
- An idle `end()` does nothing, so a stray close never navigates (`js/tour.js:1227-1230`). Holds.

**Talks to, and the copy it can disagree with.** The router (`tourShow`, `js/app.js:3250-3272`; ended on Back,
`js/app.js:1819`), SH12 for the `tour_shape_2026_10` arm (`js/tour.js:1320`), design b's bars, and the upgrade moment,
which waits while `body.tour-active` (`js/app.js:9882-9890`). The record is per browser but not followed across tabs:
a tour dismissed in one tab leaves the other tab's invitation on screen until its start panel is drawn again.

## Statistics, experiments and ads

### SH11. Ask-first consent and the statistics queue

**What it is for.** Where the law asks first, nothing statistical is kept or sent until the visitor says yes. The
verdict comes from the clock and the browser's languages, confirmed by the worker's `/v1/geo`
(`js/region-gate.js:337-357`, `:472-528`, `:788-803`). While the question is open, events wait in a held list in
memory, at most 50 (`js/analytics.js:50-52`, `:372-385`); a yes writes and sends them, a no drops them
(`js/analytics.js:391-416`). The footer's privacy switch can stop the sending anywhere and forget what was sent
(`js/privacy-switch.js:122-165`).

```mermaid
stateDiagram-v2
  state "Outside ask-first, sending" as NonEu
  state "Ask-first, asking the worker, held" as Pending
  state "Ask-first, bar shown, held" as Unanswered
  state "Granted, sending" as Granted
  state "Denied, nothing kept" as Denied
  state "Opted out, nothing sent" as OptedOut
  state "GPC, automated or no endpoint" as Never
  [*] --> NonEu : clock and languages clear
  [*] --> Pending : looks European, no answer
  [*] --> Granted : yes stored, under 183 days
  [*] --> Denied : no stored, under 183 days
  [*] --> Never : browser signal or test run
  Pending --> NonEu : geo says outside, or 404 and clear clock
  Pending --> Unanswered : geo says ask, silent or unreachable
  Unanswered --> Granted : Accept, held events sent
  Unanswered --> Denied : Reject, held events dropped
  Denied --> Granted : footer Permitir estadísticas
  Granted --> OptedOut : No enviar y borrar, yes taken back
  NonEu --> OptedOut : No enviar y borrar
  OptedOut --> NonEu : Volver a permitir
  OptedOut --> Granted : Volver a permitir, ask-first
  note right of Unanswered
    vt_eu_consent_v1 is per browser, read on every call.
    The verdict, the bar and the held list are per tab.
    Another tab's answer is read but never announced.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Granted,Denied,OptedOut stored
```

**Invariants.**
- Nothing leaves before an ask-first visitor says yes (`blockedReason`, `js/region-gate.js:393-409`; `track`,
  `js/analytics.js:444-456`). Holds.
- Held events are sent once the answer is yes. Broken in a tab that did not answer: the held list is released only
  from `VTRegion.onChange` (`js/analytics.js:391-416`), and `notify()` runs only in the tab that answered
  (`setConsent`, `js/region-gate.js:530-543`). See SM-SHL-03.
- A question answered is not asked again. Broken the same way: the bar has no `storage` or `pageshow` listener, so
  it stays up in the other tab, and pressing Reject there overwrites the first tab's yes for the whole browser.

**Talks to, and the copy it can disagree with.** SH12 (`inert()` is read on every call, so an experiment's arm can
change mid-page after an answer, `js/experiments.js:34-37`), SH3 (`mayCount`), and every `track()` caller. The answer
is shared by every tab through localStorage and `consent()` re-reads it (`js/region-gate.js:376-378`), so a second
tab's sending follows the answer while its bar and held list do not. The same gate is mapped from the billing side in
[billing-and-payments.md](billing-and-payments.md), B7.

### SH12. Experiment assignment and exposure

**What it is for.** An experiment serves each browser one arm by hashing its key with a random browser id, and
records the exposure once, at the moment the arm is actually shown (`js/experiments.js:105-188`). A `?ab_<key>=<arm>`
address forces an arm for whoever opens it and stores nothing (`js/experiments.js:116-121`). One experiment's arm is
the worker's, recorded in its own slot, first one wins (`exposeServerArm`, `js/experiments.js:218-238`). All eight
experiments ship with `enabled: false` (`js/experiments-config.js:59-244`), so everything below the Disabled state is
latent today.

```mermaid
stateDiagram-v2
  state "Inert, control, no id" as Inert
  state "Disabled, control, no exposure" as Disabled
  state "Forced view, nothing stored" as Forced
  state "Assigned by hash, id stored" as Assigned
  state "Exposed, seen stored" as Exposed
  state "Server arm stored, first one wins" as Server
  [*] --> Inert : ask-first, not answered yes
  [*] --> Disabled : enabled false, every experiment today
  [*] --> Forced : ab address names a known arm
  [*] --> Assigned : enabled, may count
  Inert --> Assigned : consent granted, mid-page
  Assigned --> Exposed : exposeOnce where it is shown
  Exposed --> Assigned : opt-out drops the bag, new id
  Disabled --> Server : account names a trial arm
  note right of Exposed
    vt_ab_v1 is per browser, with the id, seen and server.
    A forced address is per tab and stores nothing here.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Assigned,Exposed,Server stored
```

**Invariants.**
- A forced link is not this browser's exposure (`js/experiments.js:154-168`). Holds here; broken one layer up, where
  the site design stores the forced arm as its default (SH3, SM-SHL-10).
- The arm served equals the arm recorded: `exposeOnce` records the arm `assignment` returns (`js/experiments.js:177-186`).
  It can drift when weights change between deploys, because `seen` keeps the old arm while the hash moves.
- An opted-out browser carries no id. Broken: `clientId()` and `exposeOnce()` check only `inert()`, not the opt-out
  (`js/experiments.js:63-82`, `:175-186`), so the next assignment of an enabled experiment mints and stores a new id.
  See SM-SHL-11.

**Talks to, and the copy it can disagree with.** `js/analytics.js` (the id rides on every event,
`js/analytics.js:430`), SH3, the tour, the daily loop's arms, and the worker's experiment presets. The bag is per
browser; a forced address is per tab.

### SH13. Ad slots

**What it is for.** Three slots (Practicar, Historial and after a rated take) could show a native card, an AdSense
unit or a preview, never during practice and never to Pro (`js/ads.js:87-93`, `:231-271`). `adsEnabled` is `false`
(`js/ads-config.js:19`), so every slot stays hidden in this build.

```mermaid
stateDiagram-v2
  direction LR
  state "Hidden, adsEnabled false" as Off
  state Gate {
    state "Suppressed, Pro or practice" as Suppressed
    state "Throttled, shown too recently" as Throttled
    state "Shown, native, AdSense or preview" as Shown
    Suppressed --> Shown : Free, nothing running
    Shown --> Throttled : same slot within its interval
    Throttled --> Shown : interval over
  }
  [*] --> Off : this build
  Off --> Gate : adsEnabled true, not shipped
  note right of Off
    The throttle times are per browser, in
    vt_ads_last_home_v1 and vt_ads_last_post_v1.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Throttled stored
```

**Invariants.** Never during practice (`slotBlocked`, `js/ads.js:252-268`) and never for Pro (`shouldShowAds`,
`js/ads.js:87-93`); inside a routine the card waits for its last step (`js/app.js:6230-6239`). All hold, and all are
untested in production while the switch is off.

**Talks to, and the copy it can disagree with.** Billing (Pro), the session (an active routine), the views
(`js/app.js:1916-1931`). Not redrawn on a language switch, so a shown card would keep the old language until the next
view change. The throttle is shared by every tab.

### SH14. Home and Historial banners

**What it is for.** Three banners come and go on their own: the upgrade moment in Historial after a save or a drawn
Historial (`showValueMoment`, `js/app.js:9928-9950`), the due reminder on Practicar once a reminder time has passed
and nothing was practised today (`renderRemindDue`, `js/app.js:9453-9472`), and the welcome back after two or more
days away in the classic arm (`renderWelcomeBack`, `js/app.js:9413-9428`).

```mermaid
stateDiagram-v2
  state ValueMoment {
    state "Hidden" as VHidden
    state "Shown in Historial, moment id" as VShown
    state "Dismissed this tab, vt_value_prompt" as VDismissed
    [*] --> VHidden
    VHidden --> VShown : rated save 600 ms, Historial 400 ms
    VShown --> VDismissed : dismiss
    VShown --> VHidden : nothing to say, put away
  }
  state ReminderDue {
    state "Not due" as RHidden
    state "Due banner on Practicar" as RShown
    [*] --> RHidden
    RHidden --> RShown : drawn after a time, not practised, or the plan changed while it shows
    RShown --> RHidden : practised today, or dismissed
  }
  state WelcomeBack {
    state "Hidden" as WHidden
    state "Shown, days away" as WShown
    state "Dismissed today, vt_wb_dismiss" as WDismissed
    [*] --> WHidden
    WHidden --> WShown : classic arm, away 2 days or more
    WShown --> WDismissed : dismiss
  }
  note right of RShown
    markNotified writes vt_reminders_v1 per browser,
    so only the first tab to draw Practicar is told.
    Both dismissals are per tab, in sessionStorage.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class VDismissed,WDismissed stored
```

**Invariants.**
- One Pro offer at a time on the value card: a shown banner hides the card's own CTA (`js/app.js:9922-9923`). Holds.
- The upgrade moment waits while a tour or an automated run is on screen (`valueMomentPaused`,
  `js/app.js:9882-9890`), and is not offered to paid Pro except the trial's end (`js/app.js:9947`). Holds.
- A due reminder stays until dismissed or until practice makes it moot (`js/app.js:10065-10070`). Holds. Each of several
  times is told once, fixed in PR #59 (QA-80, QA-90, QA-93, QA-97: today's told times by minute, kept apart from times
  moved from a told one and from times not owed, and a tell while the plan settles covering either plan,
  `js/reminders.js:222-256`, `:304-325`); that defect was [routines-and-path.md](routines-and-path.md) SM-RTN-02.

**Talks to, and the copy it can disagree with.** Billing (a change of plan redraws the due card and the way in while
Inicio shows, `js/app.js:12982-12986`), the day ledger, the Pro dialog (the banner's CTA). The reminder's "told" mark is
shared by every tab, so the first tab to draw Practicar shows the banner and the others stay quiet. The dismissals are
per tab (`js/value-pulse.js:570-584`, `js/app.js:10021`, `:10316`), so a dismissed upgrade moment can come back in a new
tab.

## Saved practice

### SH15. Kept storage and the Safari backup notice

**What it is for.** A learner's takes, days and recordings live in storage the browser may clear: by default a site's
storage is "best effort", evicted under storage pressure, and Safari deletes script-written storage after seven days of
Safari use without a visit to the site. Two machines answer that, both started by a save and never by a page load.
`js/storage.js` sends `vt:saved` once a rated take or a kept recording is stored (`noteSaved`, `js/storage.js:86-92`,
`:401`, `:596`). On the first one of a visit, `askToKeep` asks `navigator.storage.persist()`, unless the storage is kept
already, a request went out within the past seven days (`vt_persist_asked_v1`), or the permission reads denied
(`js/keep-progress.js:96-107`). The same event redraws the backup notice on home (`render` and `noticeFor`,
`js/keep-progress.js:140-166`): Safari in its own window on an iPhone, iPad or Mac, not signed in, something saved
(`hasSavedPractice`, `js/storage.js:609`), and no "Not now" within 30 days (`later`, `vt_keep_notice_later_v1`). It
offers an account (history, days and plan; recordings stay on the device) and the Home Screen or Dock steps
(`toggleSteps`). A Home Screen app gets no notice: it keeps its own storage and day count.

```mermaid
stateDiagram-v2
  state StorageRequest {
    state "Best effort, not asked this visit" as KBest
    state "Asked this visit" as KAsked
    state "Request stamped, vt_persist_asked_v1" as KStamped
    state "Kept, persisted() true" as KKept
    [*] --> KBest
    KBest --> KAsked : first vt:saved of the visit
    KAsked --> KKept : already kept, nothing asked
    KAsked --> KBest : stamped within 7 days, denied, or no StorageManager
    KAsked --> KStamped : persist() asked
    KStamped --> KKept : granted
    KStamped --> KBest : not granted, asked again after 7 days
  }
  state SafariNotice {
    state "Hidden" as NHidden
    state "Shown on home, iPhone or Mac steps" as NShown
    state "Steps open" as NSteps
    state "Not now, vt_keep_notice_later_v1" as NLater
    [*] --> NHidden
    NHidden --> NShown : Safari tab, not signed in, something saved
    NShown --> NSteps : Home Screen or Dock button
    NSteps --> NShown : the same button again
    NShown --> NHidden : signed in, VTAccount.onChange
    NShown --> NLater : Not now
    NLater --> NHidden : 30 days later
  }
  note right of NShown
    Both stamps are per browser, in localStorage.
    The visit's "asked" flag is per tab, in memory.
  end note
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class KStamped,NLater stored
```

**Invariants.**
- Nothing is asked on load: the only caller of `persist()` is the `vt:saved` handler. Holds (tests/storage-persist.spec.js
  KS1, KS2; mutant FR1).
- One request per visit, however many saves land at once, and none within seven days of the last. Holds (KS5, KS7;
  FR2, FR3, FR3b).
- Storage the browser keeps does not hide the notice. WebKit documents persistent mode against eviction under storage
  pressure ("Updates to Storage Policy", 2023) and grants it mostly to Home Screen apps; it does not say a kept Safari
  tab is spared the seven-day rule ([research.md](research.md) lists that as a hypothesis), so the notice errs towards
  telling. Holds (tests/keep-progress.spec.js KP7; FR12).
- Only the newest of several overlapping draws writes the notice's `hidden` (a counter in `render`). Holds.

**Talks to, and the copy it can disagree with.** The account (`VTAccount.onChange` redraws the notice on a sign-in or
sign-out, and its button opens the sign-in), the microphone help's browser families (`VTMicHelp.current`, which tells
Safari on an iPhone from Safari on a Mac and from other iOS browsers), and the practice store. The two stamps are
shared by every tab of the browser, but the visit's flag is not: two tabs saving their first take in the same week ask
once, because the second finds the first one's stamp.

## Issues found

Statuses are read on branch `claude/project-thread-0x2uc3` (main plus the open PR #59, whose ledger rows are in
`docs/41-FORENSIC-AUDIT-2026-11-02.md`). The independent verifier's verdicts (42 so far) hold none of this part's
findings, so every row is "Not yet verified". For four rows the inventory's own reproduction was run again against
the branch for this document and still shows the defect; that is said in the row, but it is not an independent
verdict.

| ID | Severity | What goes wrong | Root cause (file:line) | Status | Verified |
| --- | --- | --- | --- | --- | --- |
| SM-SHL-01 | medium | A signed-in learner whose practice the account refused, or is holding back, reads "Tu progreso se guarda en tu cuenta" in three places while the panel's own sync line says "No se guardó". They may clear the browser or move device and lose the practice. | `js/app.js:10681-10711` (ledes read only the signed-in flag), `:10645` (a staff session counts as signed in), `:10544-10564` (the sync line reads the status) | Open | Not yet verified |
| SM-SHL-02 | medium | With a routine open in two tabs, ending or restarting it in one leaves the other's banner on "Ejercicio 2 de 9": its Siguiente does nothing, or drops the learner into the other tab's routine, and their own routine is gone without a word. | `js/app.js:9721-9732` (the storage redraw skips the banner), `:8043` (Siguiente returns silently with no session), `js/session.js:54`, `js/storage.js:465-471` (one key, last writer wins) | Open (case (a) is also [routines-and-path.md](routines-and-path.md) SM-RTN-09, rated low there) | Not yet verified (the inventory's `session-two-tabs.mjs`, run again on the branch, still shows both cases) |
| SM-SHL-03 | medium | An ask-first visitor with two tabs open accepts statistics in one: the other keeps asking, never sends what it held (the visit that brought them is lost), and a Reject pressed there turns the first tab's yes into a no for the whole browser. | `js/region-gate.js:530-543` (`notify()` only in the answering tab, no `storage` listener), `:376-378`, `js/analytics.js:391-416` (held list released only on `onChange`) | Open | Not yet verified (the inventory's `consent-two-tabs.mjs`, run again on the branch, still shows it) |
| SM-SHL-04 | low | A browser trial started in one tab leaves another open tab's header on "Probar Pro" while that tab's Pro gates already read the trial. Before PR #59 a sign-in, a sign-out or a licence stored by another tab was not followed either. | `js/billing.js:63-70`, `:160-165` (read on each call, no listener), `js/app.js:9753` (the storage redraw ignores the billing and licence keys) | Partly fixed in PR #59 (QA-76): a sign-in or sign-out in another tab is followed (`js/account.js:844-891`), and `VTAccount.onChange` redraws the header (`js/app.js:11668-11675`). The branch now also follows a licence another tab adopts or clears (`js/license.js:407-416`, `:484-490`), added while this file was being checked and not yet in the QA-76 row; it narrows payment finding F4 ([billing-and-payments.md](billing-and-payments.md) SM-BIL-06), which stays open, pre-existing, to be fixed before any payment rail opens. Open: a browser trial (`vt_billing_trial_started_v1`), which nothing follows | Not yet verified (the sign-in half is the account finding the verifier reproduced, [accounts-and-sync.md](accounts-and-sync.md) SM-ACC-03) |
| SM-SHL-05 | low | Pressing "Probar Pro" or "Entrar" just after opening an exercise lets the exercise's help open over the dialog; the card points at controls under it, takes the keyboard, and one Escape closes both. | `js/tour.js:1197-1204` (checks only `modal-open`, the primer and a take), `js/app.js:10283`, `:11067` (those dialogs set other classes), `js/tour.js:588-593`, `js/app.js:11895-11899` (two Escape handlers) | Open | Not yet verified |
| SM-SHL-06 | low | Back or Forward with the problem-report dialog open leaves it over a different page, and the report is filed with the new page's address. | `js/app.js:1754-1764` (report dialog not closed), `js/reports.js:324-330`, `:509` (address read at send) | Open | Not yet verified |
| SM-SHL-07 | low | Choosing the other design in a second tab repaints the first tab in the middle of a take: the header swaps Plan and Historial for Progreso under the singer, and focus on a swapped button is lost. | `js/site-version.js:365-375` | Open | Not yet verified |
| SM-SHL-08 | low | On the last step of "Vocal · Básico", "Practicar" in the week panel opens the focus exercise outside the routine: the banner still says "Ejercicio 9 de 9" over an exercise with no Siguiente, and finishing it never completes the routine. | `js/app.js:11940` (`openExercise` exported as `forceOpenExercise`), `js/practice-modes.js:2369-2372` | Open | Not yet verified |
| SM-SHL-09 | low | In the Pro dialog, pressing a payment rail's button with the keyboard rebuilds the row and drops focus to the page; a plan card does the same when the billing state changes. Latent while pre-launch hides the rail row. | `js/app.js:10235-10256`, `:10021`, `:11813-11817` | Open (latent) | Not yet verified |
| SM-SHL-10 | low | With `site_layout_2026_11` on, opening a forced `?ab_site_layout_2026_11=b` link stores b as the browser's default, so the next plain load flashes b before the real arm, and the visit is counted as a default one. Latent: the experiment is off. | `js/site-version.js:146-148`, `:162-175`, `:207` (`src` stays `default`) | Open (latent) | Not yet verified (the inventory's `site-version-arms.mjs`, run again on the branch, still paints b then a) |
| SM-SHL-11 | low | After "No enviar y borrar lo enviado", the next load of an enabled experiment mints and stores a new browser id and exposure, and can move the visitor to another design. Latent: every experiment is off. | `js/experiments.js:63-82`, `:175-186`, `js/privacy-switch.js:146-155` | Open (latent) | Not yet verified (the inventory's `site-version-arms.mjs`, run again on the branch, still mints a new id) |
| SM-SHL-12 | low | Every value-pulse redraw writes a streak into `#vp-streak`, which no page has; a reader may think a streak tile exists. | `js/app.js:9051` | Open | Not yet verified |

Fixed in PR #59 and mapped in the other files, because their machines live there: hidden time credited as practice
(QA-77, [practice-and-modes.md](practice-and-modes.md) SM-PRA-01), the mode asked twice for a take's result (QA-78,
SM-MOD-01), the last take playing into the next take's microphone (QA-79, SM-MOD-02), one reminder flag per day and
the pre-filled 09:00 (QA-80, [routines-and-path.md](routines-and-path.md) SM-RTN-02), and the two-tab session defects
(QA-76, [accounts-and-sync.md](accounts-and-sync.md) SM-ACC-02, SM-SYN-02, SM-SYN-05). The payment webhook races
VG-100 to VG-103, fixed in PR #56, touch no machine in this file.

**SM-SHL-01. Signed in reads as saved, whatever sync says.** Ana is signed in on a free account, and her browser
holds two practice profiles made during a trial, or her Pro account already holds three profiles. She practises; the
push is refused (`lastError` is `"refused"`, `refusedReason` is `"profile_limit"`). She opens the account panel. Its
sync line says "No se guardó: tu cuenta ya tiene sus 3 perfiles." (`js/app.js:10551-10555`), and right above it the lede
says "Tu progreso se guarda en tu cuenta y te sigue en cualquier dispositivo." (`js/i18n.js:77`). Practicar's step 3
says "Tu progreso se guarda en tu cuenta." and Historial's lede says her practice days "se guardan en tu cuenta"
(`js/i18n.js:439`, `:877`). The same three lines show while the owner question or a handover holds her practice back
(`otherOwner`, `handoverWaiting`, `js/sync.js:1638-1639`), and for a staff login that has no account at all, because
`refreshAccountUI` counts the staff session as signed in (`js/app.js:10645`). The ledes are already redrawn on every
sync change (`js/app.js:11676`); only their input is wrong: `paintAccountLedes(signedIn)` reads nothing else
(`js/app.js:10681-10711`). Suggested fix: pick the three ledes from `VTSync.getStatus()`. Say "saved to your account"
only when sync is available and has no `lastError`, `otherOwner` or `handoverWaiting`; otherwise say the practice is
kept in this browser for now and point at the panel. Give a staff-only session the signed-out wording. Test: with a
refused status, all four surfaces must say the same thing (red on the current code), and a control with a clean
status keeps the saved wording. Trade-off: two more strings per language to keep, and a learner sees a less
reassuring line during a transient error; keeping the saved wording while `syncing`, `fetching` or `pending` (a write
merely waiting its 8 s) avoids flicker at the cost of saying "saved" a few seconds early.

**SM-SHL-02. Two tabs, one routine, one banner out of date.** Tab B is on step 2 of "Vocal · Básico" (banner
"Ejercicio 2 de 9"). In tab A the learner presses Terminar and "Sí, terminar" (or starts the goal set "warm" on
Canto). Tab B receives a storage event for `vt_session_v1` and redraws the value pulse and the catalog only
(`js/app.js:9759-9765`, `:9721-9732`). (a) Routine cleared: B's Siguiente runs `advanceStructured`, finds no session
and returns before doing anything (`js/app.js:8043`); the button does nothing and the banner still says step 2. (b)
Tab A started another routine: B's Siguiente records the practice, stops the take and opens `s4-lip-trills` as step 1
of A's set (`js/app.js:8053-8058`), while B's track tab stays Vocal; B's routine is gone and nothing said so. The
inventory's `session-two-tabs.mjs`, run on the branch with the real `session.js` and the verbatim `advanceStructured`,
shows both. Suggested fix: on a storage event for `vt_session_v1`, call `updateSessionBanner()`; if `state.structured`
is set and the stored session no longer has the open exercise as its current step, set `state.structured = false`,
call `syncRoutineNav()` and say in a toast that the routine ended or changed in another tab. In `advanceStructured`,
when the session is gone, record the practice and fall back to the single-exercise end instead of returning
silently. Test both cases, each with a mutant that drops its guard, and a control where the other tab writes an
unrelated key. Trade-off: the last writer still wins, so one tab can end the other's routine; the alternative, a copy
of the routine per tab, would let two tabs drift apart silently, which is worse. Saying so in a toast makes the open
tab agree with what a reload would show.

**SM-SHL-03. Consent answered in one tab is not heard in the other.** An ask-first visitor (time zone
Europe/Berlin, languages `de-DE`) opens Practicar in tab A and tab B before answering. Both hold `app_open`; B also
holds `tour_start` (`js/analytics.js:372-385`). They press Accept in tab A. A writes and sends its held events.
B's `blockedReason()` now reads the stored yes and returns `""` (`js/region-gate.js:376-378`), so B's new events send,
but B never hears the answer: `notify()` runs only in A (`js/region-gate.js:530-543`), and B's held list is released
only from `onChange` (`js/analytics.js:391-416`). B's `app_open` and `tour_start` are lost when B closes, and B's bar
is still on screen; pressing Reject there stores a no over A's yes for the whole browser. `app_open` is the funnel's
denominator, so multi-tab ask-first visitors are under-counted. The inventory's `consent-two-tabs.mjs`, which runs the
real `region-gate.js` and `analytics.js` in two contexts over one storage, still shows this on the branch. Suggested
fix: in `region-gate.js`, listen for `storage` on `vt_eu_consent_v1` and for `pageshow` from the back-forward cache;
set `sessionAnswer` from `storedChoice()`, hide the bar and call `notify()`, so `analytics.js` sends or drops what it
held exactly as if the answer had been given there. Test: two tabs over one storage, accept in A, and B's held events
are sent and its bar removed; a mutant without the listener is red; a control where A rejects drops B's held events.
Trade-off: B's held events go out from B with B's own timestamps, which is what B would have done had the visitor
answered there; one answer per browser is the stored design already. The fix does not stop an enabled experiment's
arm from changing mid-page after the answer (`js/experiments.js:34-37`); deferring the split to the next load would,
at the cost of one more load of control.

## Useless or contradictory states

- **Let go in Spanish, then English** (SH1). After the eight-second let-go, `i18n-early` still paints English when
  `i18n.js` arrives (`js/i18n-early.js:10`), so the page says Spanish and then English. Reachable only on a very slow
  line; harmless beyond a layout shift.
- **Storage replaced by memory** (SH1). With storage refused, `boot-head.js` swaps in an in-memory Storage
  (`js/boot-head.js:103-115`): every machine that stores (the design, the tour, the consent answer, the language, the
  practice) forgets on reload while its copy says "en este navegador". Contradictory, low harm, and not logged above.
- **Every experiment arm but the control, and design b as a default** (SH3, SH12). Unreachable while all eight
  experiments ship `enabled: false` (`js/experiments-config.js:60-244`). Harmless today; SM-SHL-10 and SM-SHL-11 wait
  in them.
- **Every ad state but Hidden** (SH13). Unreachable while `adsEnabled` is `false` (`js/ads-config.js:19`). Harmless.
- **`#vp-streak`** (SH14). Written on every value-pulse redraw for an element no page has (`js/app.js:9051`). Useless,
  harmless (SM-SHL-12).
- **A design chosen in another tab that this tab already shows** (SH3). `onStorage` returns when the versions match
  (`js/site-version.js:368`), so this tab keeps `live.src` at `default` while the store says `chosen`, and its
  `layout_session` reports a chosen design as a default one until a reload. Harmless to the learner, a small skew in
  the readout.
- **A forced arm stored as the default** (SH3). Says the opposite of `experiments.js`, which promises that a forced
  link stores nothing (`js/experiments.js:116-121`). Latent: SM-SHL-10.
- **Two tabs in two languages** (SH2). `vt_lang` is shared and no tab follows another's choice. Contradictory between
  tabs by design until a reload or a return from the cache; harmless.
- **The ask-first bar shown over a stored answer** (SH11). In a tab that did not answer, the bar asks while
  `consent()` already reads the answer (`js/region-gate.js:376-378`). Not harmless: SM-SHL-03.
- **A banner for a routine the store no longer has** (SH8 Stale). Contradicts `vt_session_v1`. Not harmless:
  SM-SHL-02.
- **Completed routine kept in storage** (SH8). A finished session stays stored with `status: "completed"` until the
  next start (`js/session.js:86-89`); the banner hides it and Reanudar says it is done (`js/app.js:8012-8015`).
  Harmless.
- **Destination kept after a new take** (SH7 SaveChosen). Gone since QA-96: Empezar drops it.
- **Own Back that never lands** (SH5 PendingBack). Cleared after 1.5 s if no `popstate` arrives
  (`js/app.js:1662-1664`). A safety net; harmless.
- **Tour closed unrecorded** (SH10). Back or Forward ends the tour with nothing written (`js/app.js:1819`,
  `js/tour.js:1557`), so the invitation stays and an automatic tour does not open again (`vt_tour_auto_v1`). Harmless
  by design.
- **Finished turned into Dismissed** (SH10). Replaying a finished tour and pressing Saltar writes `dismissed`
  (`js/tour.js:1212-1224`), which stops exercise help opening by itself (`js/tour.js:1179`). Says the opposite of the
  earlier finish; arguably intended (the learner skipped the latest time), harmless.
- **Legacy `"1"` in `vt_tour_v1`** (SH10). Still read as finished (`js/tour.js:85`). A migration value; harmless.
- **Stale focus trap** (SH9). A dialog hidden without `release()` stays in the stack until `top()` pops it
  (`js/focus-trap.js:132-142`), and `isActive()` with no argument counts it (`js/focus-trap.js:268-271`). Harmless
  today. It would matter if SM-SHL-05's fix used `isActive()` alone: test the dialog's own `[hidden]` instead.
- **Plan as the Historial view's tab** (SH4). Guarded away (`js/site-layout.js:62-63`, `:75`). Unreachable; harmless.
- **The due reminder in only one tab** (SH14). The first tab to draw Practicar marks the reminder told for the whole
  browser (`js/reminders.js:217-223`), so another tab drawn later shows nothing. Contradictory between tabs, arguably
  intended (one nudge); harmless.
- **An upgrade moment dismissed in one tab only** (SH14). Dismissals live in sessionStorage
  (`js/value-pulse.js:570-584`), not localStorage as the inventory listed, so a new tab offers the same moment again.
  Contradictory between tabs; low harm, a mild nag.
