# State-machine atlas and integration diagnosis

Evidence date: 2026-11-28 UTC. Source baseline: main
`5d740f3fa30cb5ae3210115d1fcd5ddb57687e50`, integrated PR #63 tree and
the follow-up changes described below. This is a code inventory and test map,
not proof that every reachable browser/device/backend combination was executed.
The release receipt must identify the final commit and actual deployment.

## How to read the app

The app has interacting state owners, rather than one state machine. Being
signed in, having verified access, having a paused routine, having a live
microphone and having unsynced progress are separate facts. Collapsing them
into one `ready` or `Pro` flag loses essential information. The diagrams group
related transitions; they do not enumerate their full Cartesian product.

This follows the distinction between compound and parallel states in the
[W3C state-chart specification](https://www.w3.org/TR/scxml/). A wholesale
state-library rewrite was rejected: it would replace tested ownership and
storage contracts while adding migration risk. The selected route documents
owners, validates persisted boundaries and tests observable transitions.
Trade-off: diagrams require upkeep when an owner or transition changes.

## Inventory of state owners

The states below include derived states and independent axes, not just literal
enum values. File names are relative to the repository root.

| Domain / owner | States, events and persistent authority | Collision or forbidden interpretation / regression evidence |
|---|---|---|
| Bootstrap: `js/boot-head.js`, `boot-ready.js` | parsing → modules ready → interactive; failed/missing assets; language before paint | Ready markup is not proof that handlers loaded. Asset-manifest, boot and live-release tests. |
| Region/privacy: `js/region-gate.js`, `analytics.js`, `privacy-switch.js` | pending → allowed/restricted; remote consent/opt-out, local-only analytics; service unavailable | A guessed location cannot authorize forbidden remote collection. Region/privacy suites; original no-voice-network guard retained. |
| Design/language: `js/site-version.js`, `site-layout.js`, `i18n*.js` | design A/B, ES/EN, persisted preference and runtime relabel | Relabel must preserve current exercise, clock, feedback choice and focus. Site-version/browser-language suites. |
| Navigation: `js/app.js` | home/plan/history/exercise; singing/speaking; design-specific progress subviews | Navigation can stop audio without completing a routine or spending a trial. All-flows and usage-calendar suites. |
| Toast placement: `js/app.js` `placeToast` | in the exercise row → under the row / header → moved down to the first clear band → quiet (role=status, opacity 0) when no band is clear; re-placed on resize, scroll rest, focusin, animationend and body class | One rule: never over a visible `role=alert` or a focusable control (gap 17). A focused heading is not a control. tests/helpers/toast-room.js is the shared oracle; FR17–FR19, A14/A18/A20/A28. |
| Exercise focus: `js/app.js` `focusExerciseHeading` | home control focused → exercise open → `#ex-title` (tabindex −1) focused unless a modal is open | Focus left on `<body>` after the view that held it hides is a WCAG 2.4.3 failure. FR20, first-run-focus tests. |
| Header: `js/app.js` header/help menu handlers, `css/styles.css` | full/folded help, More closed/open, selected destination, responsive reflow | Media query width and CSS zoom are distinct axes. The 200% trace found Help at x=1286 on a 1280 viewport; allow utility-row shrink instead of clipping it. LF29. |
| Tour/primer: `js/tour.js` | unseen/dismissed; active pack + bounded step; mic primer pending/accepted/cancelled | Starting a tour must not start practice or force a hidden target. Tour/focus-trap suites. |
| Skill discovery: `js/session-sets.js` | first document-session → return-session → ordinary returning; glow pending/spent | A reload, recorded day or authentication event is not another visit. Session marker prevents reload increments; local marker saturates at two. SK8 and discovery tests. |
| Set picker: `js/session-sets.js` | closed/open, goal/skill, track/filter; start/offer/close | Opening/filtering changes no practice record. Gate checked again at Start, not just when rendering the card. Skill/goal-set suites. |
| Guided cursor: `js/session.js` | absent → active ↔ paused → completed → cleared/new; order/index/step seconds | Fractional/negative/out-of-range cursor, terminal status with a live cursor and repeated terminal advancement are invalid. New SM1–3 tests. |
| Exercise/take: `js/app.js` | selected → starting → live → stopped → reflection → saved/discarded/next; generation token | Late permission and old callbacks must not revive a superseded exercise. Practice-hidden-time/learner-flow suites. |
| Foreground clock: `js/app.js` | idle/running/hidden-paused/resumed/committed | Hidden wall time cannot become practice time. Permission resolved while hidden starts neither live nor hidden credit. LF19–22 tests. |
| Mode runner: `js/practice-modes.js` | reset → calibration/listen → mode-specific phases/attempts → stop; runner index/remaining | Timer completion, a successful drill and retained vocal skill are different outcomes. Mode, DSP and scientific-claim tests. |
| Class lesson frame: `js/modes/class-kit.js` + six lesson modes | idle → live step 0 listen → 1 together → 2 on your own (measured, `cls-measured`) → 3 how was it; demo plan none/playing/done/cut (cut is sticky); stopped (Next/Replay gone, effort chips locked) | A cut demo is never "heard"; only step 2 scores; the effort answer is never scored; a click after Stop moves nothing; a mid-take language switch relabels from recorded pairs. Diagram and invariants in [docs/65 §2](65-CLASS-2-INTERMEDIATE.md); CB1–CB23 and the per-lesson rows. |
| Vocal measurement: `js/voice-features.js`, `metrics.js`, `range-adapter.js` | insufficient/abstain, voiced/unvoiced, calibrated/adapting, valid/invalid metric input | Noise, range adaptation and a heuristic score are not anatomical diagnosis or mastery. DSP fixtures and promise guards. |
| Microphone/engine: `js/practice-engine.js` | idle → requesting → running; muted/ended/interrupted/retry/stopped; stream ownership | Denied, late, busy or stale permission cannot leak a stream or credit stale analyser frames. Audio recovery and cross-browser suites. |
| Output/piano: `js/piano.js`, `audio-recovery.js` | no context/suspended/running/interrupted/closed; output unlocked/blocked; scheduled/cancelled | A running input analyser does not prove audible speaker output. Tap unlock and cancellation tests; physical routing remains a gate. |
| Bleed guard and input band: `js/noise-guard.js`, `app.js` room section, `piano.js` turns | bleed unchecked → checking → clear/bleed (reason unsure/stopped/gain/exercise/device); loop plays along only when clear, else in turns; input band unknown → full/narrow (only frames with sound under 3.4 kHz count; a hum leaves it unknown); "the piano sounds" is `soundsNow` (note by note) for the bleed check and `isSounding` (scheduled to the last note) for the lessons' stop on Next; input processed/unprocessed per mic attempt. Page-local, never persisted | A pitch the piano put in the mic is not the learner's: until a check passes, frames while the piano sounds earn nothing (the mode, the pitch picture and its game alike), and frames during the check never do. Start goes live at once; the check runs inside the take, and the loop, a hot-applied loop, a ▶ pass and the iPhone question wait for it, and only the newest of them plays after it; an option hot-applied then settles when its loop sounds, and one changed after the check applies at once with no new check; a piano Stop during the check stops the loop that waited and leaves the room unchecked ("stopped"), never judged on the cut note; the note and the question wait under the sound-paused banner, which goes when the sound is back. More MIC gain, a new device or another exercise reopens the check. A narrow band hides brightness/formants rather than reading them; processed input hides loudness scores, not pitch. [docs/75](75-MIC-HONESTY-IN-NOISE.md); NG1–34, NGU1–5 and NGU7–23. Physical phones, a meter, real Bluetooth HFP and an affected iPhone remain gates. |
| Recording: `js/recorder.js` + engine | idle/starting/recording/finalizing/ready/deleted; borrowed/owned stream/context; generation | Stop is asynchronous; a final chunk from an old recording cannot tear down a newer take. Recorder/ownership tests. |
| Playback and scene: `js/app.js`, `pitch-game.js`, `exercise-viz.js`, `scenes/*` | playback paused/playing/ended, scene mounted/live/reset, pitch target/hit/miss | Prior playback must stop before the next recording; render state is not practice credit. Audio, pitch and UI suites. |
| Skill instruction: `js/session-sets.js` | observe/try/transfer by exact saved order; feedback visible/quiet; step reset | Old persisted order cannot receive incompatible new teaching. Hiding a trace must preserve piano, Stop and the take. SK5–7, skill-teaching tests. |
| Day ledger: `js/practice-days.js` | absent day → credited day; open/done/rest/missed/future; rest bank earned/spent | Takes ≠ days; rest ≠ practice; local midnight ≠ UTC midnight. `vt_days_v1` is authoritative for practice-day/calendar views. Days/usage-calendar tests. |
| Daily loop: `js/daily-loop.js` | first/return/gap, selected minimum/essential/class, in progress/done; surprise eligible/spent | Completion metadata cannot fabricate a performed take or a mastery assessment. Loop/evidence-ledger tests. |
| Weekly plan: `js/app.js`, `storage.js` | idle + focus → active → review → next week/continue; date-based review availability | A plan state is a single cursor, not a union of independent completed rows. Sync plan conflict tests and usage-calendar flow. |
| Pitch check: `js/pitch-check-ui.js` (screen, in the exercise runtime), `pitch-check-entry.js` (Historial's line and the buttons, first load), `pitch-check.js` (record) | closed → (a tap before the runtime: the app's one wait, `whenRuntime`, button busy; a later open or another page cancels it; a failed fetch or no dialog says so → closed) → intro → starting (mic) → warm (comfort "uu" → key) → per trial: listen (stimulus) → answer (window, early end) → between → block (Continuar) …→ done; error (mic refused, no sound; Try again → intro); paused (tab hidden; the trial reruns on resume); closed from any state. `vt_pitch_checks_v1` (12 + baseline, synced as `pitchChecks`) | A check closed, failed or paused-and-closed keeps nothing: only `done` saves. No live feedback in any running state (frame-by-frame screen test). The app's own sound never counts as an answer. A check with under 60 % measured is stored with no outcome, never a number. `outcome()`/`advice()` are the only learning numbers (Historial card, pitch score card, Pro tip, any guarantee). docs/74; docs/state-machines P14; tests/pitch-check.spec.js, tests/node/pitch-check*.test.mjs, mutants PK/PU. |
| Practice notes as sung: `js/practice-modes.js` pzNote*, `pitch-game.js` `timeOutChallengeNote` | per note: waiting (no sung frame) → sung (clock from first sung frame) → locked (gate) or timed out (5 s) → measured (target-blind) → kept with the open's notes → History `pitch` on save | A learner who stops singing is never timed out. A timed-out note is not a lock (no ✓, not in "fijadas", no root credit). Notes leave with the take's Stop; a take left without Stop keeps none. History keeps notes on the 10 newest takes. tests/pitch-notes.spec.js. |
| Long-term path: `js/voice-path.js`, `value-pulse.js` | stages/check-ins/achievements derived from recorded practice and explicit flags | Ten targeted sets cannot mint ten mastered skills. Path/curriculum/achievement mutation suites. |
| Voice-type finder: `js/voice-finder.js`, `voice-type.js` | closed → intro → rest/manual/step(ready ↔ listening → done, ×5) → denied/result(labelled/manual/developing/unclear/insufficient) → plan/share/retake/close; kept results `vt_voice_type_v1` (five, sanitized) | Borrows the practice engine and must give back its handlers and stream on every exit. A hidden page pauses, never keeps listening. A result is not a diagnosis, never names a type under 16 or while changing, and a finished voice plan is no goal milestone. No type is named when the first name fits under 0.25 or a held note or the song points to another voice (`unclear`). Analytics hears `voice-plan` and three counts (`finder_open`, `finder_done`, `finder_share` with how), never the result; a voice plan's steps send nothing. docs/66 §9; VTY1–50, VF1–45. |
| History/review: `js/app.js`, `storage.js` | loading/loaded/empty/error; take automatic/rated/rerated; delayed review due/done | Rating edits retain take identity/day, rather than duplicating sessions. Async IndexedDB render must not show a different profile. History/storage tests. |
| Rating source: `js/app.js` (`data-rated-by` on the rating form's 1–5 sliders), `storage.js` (`take.ratedBy`), `pitch-visualizer.js` (`voicedMs`), `value-pulse.js` (`weakestOf`) | per slider and take: none (unrated: no thumb, "—", saved as "", not as the form's 3) → `mode` / `game` / `picture` (an estimate, only from ≥ 1 s of voice heard, never over a mode's own measure) → `self` (the learner's trusted input or a click on an unrated slider, which no estimate writes over); `tap` only on takes saved before a one-tap answer stopped writing sliders (gap 6: the tap is its own score row, `take.feel`); a count the mode measured is `mode`, one typed `self`; a new take in the same open → none on every slider; per take: `ratedBy` = { id: source } at save, absent = saved before the field | A take-1 estimate saved as take 2's, an estimate from under 1 s, a tap or an untouched 3 called the learner's rating, or an estimate written over the learner's own correction is invalid. The coach ranks only `self` (weakestSelf) and the estimators (weakestMic, each estimator its own group) apart, never ranks one against the other, leaves out `tap`, untouched and pre-field takes, names nothing before 3 ratings on 2 days or on a tie between two skills, and reads only catalogue 1–5 scales. LK21–LK34, WK1–WK10 (`tests/node/class-kit.test.mjs`, `tests/finish-rating.spec.js` "where a 1–5 rating came from"); score integrity [docs/73](73-SCORE-INTEGRITY.md), SCN and SCB mutants. |
| Storage: `js/storage.js` | valid/default/malformed; persistent/memory-only; IndexedDB opening/ready/failure | Quota refusal preserves a page-local copy and announces unsaved state. It does not imply durable or cross-tab persistence. Storage failure tests. |
| Storage durability: `js/keep-progress.js`, `storage.js` (`vt:saved`) | browser storage best-effort → asked once this visit (first save) → kept / not granted; `vt_persist_asked_v1` stamps a request for 7 days; permission `persistent-storage` denied → never asked | A request on load, on every save, or while `persisted()` is true is wrong (web.dev: ask once the user has something to keep). A granted request is not a backup: recordings still live on one device. KS1–KS7, FR1–FR6. |
| Safari backup notice: `js/keep-progress.js`, `#keep-progress` | hidden → shown (Safari on iPhone/iPad/Mac, not signed in, something saved) → steps open/closed → "Not now" (`vt_keep_notice_later_v1`, 30 days) or gone on sign-in | Safari's 7-day rule is WebKit-documented for Safari only: Chrome or Firefox on iOS, in-app browsers and the Home Screen app are not told. A Home Screen app starts with empty storage. Kept storage does not hide it: WebKit documents persistent mode against storage pressure, not the 7-day rule. Full machine: docs/state-machines/shell.md SH15. KP1–KP7, agent matrix, FR7–FR16. |
| Practice profiles: `js/practice-profiles.js`, `storage.js` | default/created/active/deleted; free/Pro capacity | Profile switch changes all scoped ledgers and cancels in-flight work. Account/profile suites. |
| Local test identity: `js/auth.js` | signed out/authenticating/local role; soft expiry/attempt lock | Static tester credentials/role are not server account or payment authority. Auth/security tests. |
| Account identity: `js/account.js` | anonymous/method-probe/email-code-or-Google/sign-in/refresh/signed-out; probe generation | Stale auth-method responses cannot replace a newer answer; unsigned display snapshot is not access authority. Account/pro-state suites. |
| Sync owner: `js/sync.js` | mine/other/unknown; handover waiting/accepted/refused; account epoch | A sign-out/sign-in changes authority even if profile ID matches. Never overwrite another owner's practice. Sync ownership tests. |
| Sync transport: `js/sync.js`, Worker `progress.js` | dirty/pulling/merging/pushing/settled/conflict/offline/rejected | Merge a take created during an awaited pull. Server update uses revision CAS; 409 triggers bounded merge/retry. SY62 and concurrency suites. |
| Entitlement: `js/license.js`, `billing.js` | free/local trial/verified subscription/verified grant; signature valid/expired/revoked; launch preview/future gate; licence in use (`vt_license_v1`) beside held licence ids (`vt_license_held_v1`, VG-110) | Signed `source:trial` uses a paid-shaped plan ID. It must still say trial. Trial end and token verification expiry are separate dates. A held id grants nothing until the worker signs a fresh token for it; an account's token is never held aside. SK2/SK9, signed-browser test, `tests/late-claim-held-licence.spec.js`. |
| Billing UI: `js/app.js`, `billing.js` | offer/trial opt-in/checkout pending/claim pending/active/error; current rail vs grant kind | No automatic opt-in, fake countdown, restarted expiry or claim that a preview is paid. Billing/account/prelaunch suites. |
| Worker authentication: `accounts.js`, `google.js`, `api.js` | code requested/used/expired, session valid/revoked/expired, Google token verified/rejected, admin authorized/refused | Google client ID or local role does not identify Worker owner or authorize server administration. Worker account tests. |
| Grants: Worker `grants.js` | trial/gift/admin grant scheduled/active/expired/revoked; gift code usable/exhausted/revoked | Longest effective access and actual charging rail can differ. Signed payload carries grant source independently. Grants/account tests. |
| Payment ingestion: Worker `stripe.js`, `creem.js`, `mercadopago.js`, `store.js`, `ledger.js` | event received/verified/deduplicated/applied; subscription pending/active/past_due/canceled/expired/reversed | Eight TODO cases, each a named residual: underpayment (QA-W-03) and the grace after a renewal that failed (QA-W-07: since VG-103 a renewal failed through its invoice alone answers 402 from the paid period's end, and how long a grace should be is the operator's), one each; the KV-only race loses the dunning fact (VG-121, two); a payment of an older invoice clears a later debt (VG-126, two); a Creem checkout with no order time, resent, counts from the resend (VG-125, two). VG-100's two webhook-order cases are closed, and so is VG-122. Round 9 of the VG-99 follow-up pins four more open gaps as 31 `todo` cases, each beside controls that pass: paused collection and a coupon on a proration line (VG-136), Creem reversals read by the transaction's id (VG-137) and a wait for money already returned (VG-138), and a proration after a refund inside its period (VG-139). Passing other tests does not clear those release gates. |
| Libro de Reclamaciones: `js/libro.js`, Worker `complaints*.js`, `js/admin-complaints.js` | page form → review → filed or kept-on-screen; Hoja open → answered once; copy sent/failed/not_configured/no_email/limited; overdue when the Lima date passes the due date; deleted 2 y + 1 d + 90 d after the later of filing and answer | A draft is never shown as filed; "emailed" only when the worker sent it; an answer is never emailed unless it can be sealed and recorded; no second answer. docs/70 §4, LR1–23, LRP1–10. |
| Checkout attempt: Worker `checkout.js` (`checkout_attempts`, issue60) | per account: none → calling (leased 30 s) → open (Creem checkout id + page) → bound; calling → retry on failure; open → calling again only when Creem says expired, or paid and bound | One payable checkout per account. Overlapping presses get 409 `checkout_pending`; another plan while one is payable gets 409 `checkout_open`; paid but unbound gets 409 `checkout_completing` and, after an hour, the `checkout_unbound` health flag. CA1–CA14, CK12, 12 CA mutants plus CK12d and CK26 (each named after the test it turns red). See "Checkout attempt" below. |
| Billing authority: Worker `payers.js` (`license_payers`, `payer_evidence`, `license_link_audit`, issue61) | per licence: no payer → payer (proof `checkout` or `payer_email`, first proof wins, `payer_email` raised to `checkout`); Pro link (`license_links`) separate: first come, moved to the payer only from a copy, never from the checkout's opener | Holding a licence is Pro, never the portal. The portal reads payer rows and the HMAC of the provider-signed buyer address, matched to a proven account address (emailed code, or Google on Gmail). BA1–BA15, CK4, 17 BA mutants (each named after the test it turns red). See "Billing authority" below. |
| Reconciliation and revenue: Worker `reconcile.js`, `reconcile-checks.js`, `revenue.js`, `revenue-report.js` | run running/ok/partial/failed; finding open unconfirmed → confirmed (23 h) → acknowledged → resolved, a re-occurrence a new finding; probe skipped/pending/ok/mismatch/stale/failing; revenue row charge/refund/chargeback, append-only | A replay on a copy never writes the ledger it checks; a finding resolves only from a list that covered its subject; a revenue row is never updated or deleted, and the report never reads browser `events`. docs/68, reconcile and revenue suites, REC1–REC20, REV1–REV8. |
| Reminders: `js/reminders.js` | disabled/enabled; permission default/granted/denied; slot due/notified; practiced/rest | Morning notification cannot consume the evening slot. No notification or paid promise when browser capability is absent. LF12–15 tests. |
| Experiments/ads: `js/experiments.js`, `ads.js` | assigned/disabled, eligible/suppressed, requested/filled/unfilled; active routine suppression | Consent, routine status and ad-fill status are independent. Experiment/ads/privacy suites. |
| Reports/support: `js/reports.js`, Worker `reports.js` | draft/editing/submitting/sent/failure; new/triaged/fixed/wontfix/duplicate status set | Failed submission preserves text; concurrent/admin state must not leak contact data. Reports/admin suites. |
| Release: Actions, `qa/build-cloudflare-site.mjs`, `tests/live-pages.spec.js` | exact source → CI → merge → Pages deploy → byte verification → live journeys; preview separate | A green old SHA, healthy API or uploaded artifact is not the deployed frontend. Exact-tree merge and live-asset gates. |

This inventory covers the current module families and their observable owners.
It is not a formal completeness proof of every boolean inside each DSP scene.
Changes to these owners must update this table and the affected transition tests.

## First use, discovery and access are independent

```mermaid
stateDiagram-v2
  state Browser {
  state Discovery {
    [*] --> FirstSession
    FirstSession --> FirstSession: reload or same-tab return
    FirstSession --> ReturnSession: a new tab session with persisted visit
    ReturnSession --> OrdinaryReturn: glow ended or cancelled
    OrdinaryReturn --> OrdinaryReturn: later visits
  }
  --
  state Access {
    [*] --> LaunchPreview
    LaunchPreview --> GatedFree: operator enables future policy
    GatedFree --> Trial: explicit opt-in or signed trial grant
    GatedFree --> VerifiedPro: valid signed paid or gift entitlement
    Trial --> GatedFree: trial or verification expires
    VerifiedPro --> GatedFree: entitlement or verification expires
  }
  }
```

Discovery never opens pricing or spends a trial. The launch preview flag is
explicitly false for `skillSetsRequirePro`; future true gates new bundle starts,
preserves existing history/routines and leaves individual exercises available.
Client-side gates are product behavior, not content confidentiality. Clearing
browser data can reset a local trial; server-backed trials require recovered
account infrastructure before activation.

## Guided routine versus actual take

```mermaid
stateDiagram-v2
  [*] --> Absent
  Absent --> Active: start valid routine
  Active --> Paused: pause
  Paused --> Active: resume
  Active --> Active: advance with index below length
  Paused --> Paused: advance with index below length
  Active --> Completed: final advance
  Paused --> Completed: final explicit advance
  Completed --> Completed: duplicate advance / skip / pause / resume
  Active --> Absent: clear
  Paused --> Absent: clear
  Completed --> Absent: clear
  Completed --> Active: start new routine
```

A routine also pauses itself when a Class 2 lesson's step 4 is answered with
pain or hoarseness (PR #67, audit ask 3). The kit says so on the window
(`vt:class-rest`, `restSignal`), and `js/app.js` `onClassRest` stops the take
and the piano, pauses the cursor (`VTSession.pause()`, so a reload stays on the
same step, paused), keeps `state.restStop` in memory and shows a rest card with
the reason and the lesson's advice. While `state.restStop` holds, every way on
is refused: the routine's next button is hidden, `advanceStructured`, Start
and the one-tap rating answer with the card (the rating with a toast: the take
that hurt is not scored). Ways out: "Terminar la rutina por hoy" (ends it, no
finishing card), "Lo marqué sin querer: seguir" or the header's Reanudar
(resume), or leaving the view (the card is cleared, the routine stays paused).
Outside a routine nothing listens, and the lesson's own advice line says to
stop. Invalid: a routine step after the tick with the cursor active, a scored
take from the step that hurt, a stop that outlives leaving (every later Start
refused), a card whose title slides under the header as the stage settles.
Evidence: `tests/class-safety.spec.js`, LK55 to LK59 and LK65 to LK72.

Cursor invariant: integer `0 <= index <= order.length`; nonempty string IDs;
`status === completed` iff `index === order.length`. Corrupt persisted sessions
are unreadable as active routines; reads preserve the raw storage for recovery.
Unknown catalog IDs still follow the existing missing-exercise fallback, and
the skill teaching layer refuses a stale catalog order. Skip records cursor
progress only; it is not scientific evidence that the learner performed a drill.
The current historical `completedIds` name still includes skips; consumers
must use performed-take/day evidence for practice credit.

```mermaid
stateDiagram-v2
  [*] --> Selected
  Selected --> Requesting: Start and output unlock on gesture
  Requesting --> Live: permission and current generation
  Requesting --> Selected: denied / timeout / superseded
  Live --> HiddenPaused: page hidden
  HiddenPaused --> Live: foreground and still current
  Live --> Interrupted: track or audio interruption
  Interrupted --> Live: explicit recovery
  Live --> Finalizing: Stop / leave / next
  HiddenPaused --> Finalizing: Stop / leave / next
  Finalizing --> Reflection: final media chunk received
  Reflection --> Selected: discard / next exercise
  Reflection --> Saved: save or rate same take ID
  Saved --> Selected: replay / next
```

This is a product-level composition of engine/recorder/app ownership, not a
literal enum. Some takes do not request a recording; that branch still stops
the engine and credits foreground time once. Physical audio output, headset
routing and actual iOS interruption cycles remain unverified by emulation.

The mode's finalizer runs once for the live take. Later navigation from
reflection must retain its result without invoking it again. LF9 now observes
the real rate-ladder callback and delegates its calculation, in addition to
checking saved duration/summary. Foreground-time freezing can hide the old
duration symptom of duplicate finalization, so duration alone is insufficient.
Likewise, malformed-cursor fixtures must keep a valid status: otherwise the
status guard masks a missing index guard (C14). Both retained mutations must
be killed on the final hosted head before release.

## One record, multiple projections

```mermaid
flowchart TD
  Take[Performed take and foreground seconds] --> Storage[Profile-scoped VTStorage]
  Storage --> Takes[Take history: stable take ID]
  Storage --> Days[VTDays: local calendar day ledger]
  Days --> Home[Home: lifetime days and Monday week]
  Days --> Calendar[History: five-week calendar and minutes]
  Days --> Path[Path: practice evidence]
  Takes --> Sessions[History: takes per week]
  Plan[Week plan: idle / active / review] --> PlanUI[Plan view]
  Storage --> Event[Same-page write notification / other-tab storage event]
  Event --> Redraw[Refresh current profile views]
  Redraw --> Home
  Redraw --> Calendar
  Redraw --> PlanUI
```

Weekly practice-day range and weekly session target have different units and
must not be equalized. One day can contain multiple takes; rest has its own
mark. The existing `tests/usage-calendar.spec.js` maintains its own expected
day/take history for November 2, 3, 4, 6, 9, 20 and 30. The strengthened flow
walks Home → Plan → History → Home after each individual guided step, checks
the same surfaces in a second tab without reload, then continues the routine
through the actual Home CTA. It also runs in the early integration job.
This changed browser flow requires hosted verification. It does **not** click
every backend admin action or simulate account migration against production.

The pending payment integration's broader anchor audit caught two old corruption
mutants still pointing at the replaced Session guard and a generic header
anchor matching twice in that branch. The fix reanchors the same wrong
behaviors on the new guards and uses the actual header rule as context. Its
read-only all-mutant anchor audit and resolver are brought forward from PR54
into the shared contracts job: missing, duplicate and chained-edit controls
exercise the same resolver used to plant defects. Stale anchors now fail early,
rather than waiting for a long browser-mutation job to reach them. No mutant
or corruption assertion was removed.

## Account ownership and revision protocol

```mermaid
sequenceDiagram
  participant User as Browser / profile
  participant Sync as Sync owner + account epoch
  participant API as Existing Worker
  participant DB as D1 progress
  User->>Sync: local take saved (dirty)
  Sync->>API: GET current account profile
  Note over User,Sync: A second take during await must survive
  API->>DB: read revision and document
  DB-->>Sync: revision r + remote document
  Sync->>Sync: recheck owner/epoch; merge current local copy
  Sync->>API: PUT merged document with base r
  API->>DB: UPDATE WHERE revision = r
  alt changed row
    DB-->>Sync: accepted revision r+1
  else another device won
    DB-->>Sync: 409 + winner document
    Sync->>Sync: bounded merge and retry
  end
  Note over Sync,DB: Unknown or other owner blocks destructive overwrite
```

The server already implements optimistic locking in `progress.js`; replacing
it with read-then-unconditional-write would reintroduce lost updates. A local
clock is not a safe substitute for the server revision or account epoch.

## Checkout attempt (issue60)

```mermaid
stateDiagram-v2
  [*] --> calling: INSERT ... ON CONFLICT(account_id) DO NOTHING wins
  calling --> open: Creem answered; recorded under the same lease
  calling --> retry: no answer / 5xx (same ref next) or 4xx (new ref)
  calling --> calling: lease lapsed (30 s); CAS takeover, same ref only for the same body
  retry --> calling: next press (CAS on state + lease)
  open --> open: same plan and currency, Creem pending: page handed back (resumed)
  open --> open: other plan or currency, Creem pending: 409 checkout_open
  open --> calling: Creem says expired: new ref
  open --> open: Creem says processing/completed, unbound: 409 checkout_completing (+ flag after 1 h)
  open --> bound: signed checkout.completed binds ref (webhook)
  bound --> calling: next press; re-checked for an open subscription after the hold
```

Every press first asks for an open subscription, takes the attempt, and asks
again while holding it, so a webhook that lands between the two is seen
(CA10). Exactly one request per account talks to Creem at a time, across tabs,
devices and isolates, because D1 serialises the INSERT on the account's
primary key. A request whose lease was taken over hands its page to nobody
(CA7). The sweep keeps an open attempt and its reference whatever their age,
since Creem has no call to expire a checkout (CK12). Storage refusing the
reservation costs Creem nothing (CA11); storage refusing the record after
Creem answered leaves the lease to lapse and the same attempt is retried.

Diagnostics: `checkout_pending` (with `retryAfter`), `checkout_open` (naming
the open plan), `checkout_completing`, the `checkout_unbound` health flag, the
`checkout_reviews` row for a late payment of a checkout the account moved on
from (CA13: linked, never hidden, kept for a refund).

## Billing authority (issue61)

```mermaid
flowchart LR
  Bearer[Licence id or checkout id held] -->|/v1/me/link, no proof| Link[license_links: Pro, first come]
  Webhook[Signed checkout.completed] --> Evidence[payer_evidence: HMAC of buyer address, first event wins]
  Webhook -->|opener's proven address = buyer's| PayerC[license_payers proof checkout]
  Webhook -->|other or unproven address| Link
  Evidence -->|account address proven and equal| PayerE[license_payers proof payer_email]
  PayerC --> Portal[POST /v1/me/billing-portal]
  PayerE --> Portal
  Link -.->|never| Portal
  PayerE -->|payer links it| Move[Pro moved to payer + audit row; never off the checkout's opener]
```

Proven address: the account signed in with a code emailed to it, or with
Google on `@gmail.com` (Google's own authority rule; a Workspace `hd` is not
kept). Exact match of the normalised address only: no dot or `+tag` folding.
A refusal (403 `payer_unverified`) makes no call to Creem; its `recovery` is
`email_code` when the buyer address is the account's own but unproved (BA14),
`creem_own` for that case where no code can be emailed (BA16), else
`creem_login`. An event naming no buyer address fails closed and raises
the `payer_evidence_missing` health flag (BA15). The browser never names a customer, an address or an account (BA10).

## Licence in use versus licences held aside (VG-110)

A browser can hold more than one paid licence: a buyer with no account buys
again while a cancelled or older licence is still running. One licence is in
use (`vt_license_v1`, the only one `getClaims()` reads); the ids of the others
are held aside (`vt_license_held_v1`, newest first, at most four).

```mermaid
stateDiagram-v2
  [*] --> None
  None --> InUse: claim lands / held id answered by the worker
  InUse --> InUse: claim of the same licence (fresh token)
  InUse --> InUseAndHeld: claim of another paid licence (the one that lasts longer is used)
  InUseAndHeld --> InUseAndHeld: re-check answered 200
  InUseAndHeld --> InUse: in-use licence ended (403/404/410), held one answered; or held id answered 403/404/410 and dropped
  InUse --> None: in-use licence ended, nothing held that the worker answers for
  InUseAndHeld --> None: sign-out or reset (clear())
  InUse --> None: sign-out or reset (clear())
```

Independent axes: which licence is in use; which ids are held; whether the
licence in use verified; whether an account session exists (held ids are
linked to the account when it answers, and an id held aside after it answered
is linked as it lands, once per page). Invalid combinations the tests reject:
an id both in use and held (a claim and the account's own token alike); an
account token held aside; a held id sent to be linked before the account has
answered; Pro granted from a
held id with no fresh signed answer; held ids surviving a sign-out; the
claimed licence stored after a sign-out that happened during its signature
check; a licence another tab stored during that check overwritten.
Ranking is by what the tokens are signed to say: a renewing licence (`active`)
before one that only runs to its date, then the later `periodEnd`. A
checkout record an older page left `superseded` is `pending` again within the
7-day claim window and left as it is after it.

## Trial end versus verification end

```mermaid
flowchart LR
  Signed[Verified signed claims] --> Kind[Signed source: trial / paid / gift]
  Signed --> Token[exp: short verification horizon]
  Signed --> Period[periodEnd: actual access period]
  Kind --> Copy[Truthful trial or Pro label]
  Period --> Copy
  Token --> Gate[Allow only before both horizons]
  Period --> Gate
  Gate --> Start[Recheck on every new skill Start]
```

Account trials use plan `pro_monthly`; that ID alone cannot establish that a
subscription was bought. The new client reads the signed source for trial
copy. `endsAt` describes the trial period, while `refreshAt` schedules the
earlier verification check. The later trial end never extends an expired token.
Unsigned remembered account text remains display-only.

## Distributed patterns: apply to the actual failure

| Pattern | Decision and trade-off |
|---|---|
| Connection pooling | No pool added. This Worker uses `env.DB` D1 bindings, KV and fetch, not a per-request PostgreSQL/MySQL TCP connection. A pool would not fix the observed UI or lost-update errors. Reassess if a network SQL driver is introduced. [D1 binding API](https://developers.cloudflare.com/d1/worker-api/d1-database/). |
| Optimistic locking | Preserve existing profile revision CAS, bounded conflicts and account epoch checks. Avoid a long-held browser lock across network awaits. Conflict diagnostics remain visible instead of silently overwriting a winner. |
| Durable intent + idempotency | `checkout_attempts` reserves the account's one attempt (primary key on the account) before the provider request, keeps an uncertain outcome under the same `request_id` and the same body, and mints a new one for another purchase or a 4xx. This trades instant plan switching (refused while a checkout is payable) for never opening a second payable checkout. Creem documents `request_id` as a tracking id, not a deduplication key, so the reservation, not the provider, is what holds the line. Checkout is not live until Creem products are configured (wrangler.toml). |
| Transactional outbox | Use when a committed database change must cause a later external message. It requires atomic intent insertion, retry/deduplication and an observable relay; it does not make an arbitrary provider side effect exactly-once. No speculative queue/DB migration added to this frontend release. [Authoritative pattern explanation](https://learn.microsoft.com/en-us/azure/architecture/databases/guide/transactional-out-box-cosmos). |
| State-chart library | Document orthogonal owners and enforce boundary invariants first. No global replacement in this release; migration of audio/storage callbacks would need its own measured regression budget. |

## Four adversarial rounds, plus integration/privacy

| Pass | Attack → defense → falsifiable retest | Status |
|---|---|---|
| 1: persisted corruption / drift | Negative, fractional or terminal-but-active cursor → validate at Session.get → SM1/SM3 and nearby valid legacy session | Local tests; full final-tree CI required. |
| 2: duplicate / race events | Completed cursor advances repeatedly; late mic permission or awaited account pull collides → terminal no-op, generation/foreground/owner checks → SM2, LF19–22, SY62 | Local transition tests; browser CI required. |
| 3: accessibility / occlusion | Enlarged layout still uses desktop media rule → shrink utility row and retain wrapping → LF29 and actual 200% pointer hit/overflow checks | Previous trace proves defect; corrected browser result pending. Narrow/landscape/keyboard/reduced-motion remain in suite. |
| 4: scientific / commercial semantics | Trial-shaped paid plan appears purchased; verification TTL appears to be trial end → signed origin plus separate horizons → SK9, expired-token control and real signed-browser trial | Local policy tests; browser CI required. Motor-transfer claims remain bounded by docs/61 research. |
| 5: integration / privacy / deployment | Green isolated PR mistaken for live release → exact-tree CI/merge/deploy/asset/live gates; selected existing Worker only | Failed df9bb413 CI stopped merge, as intended. No backend migration or payment activation. |

The four visual passes are desktop, narrow mobile, enlarged layout/keyboard,
and locale/color/motion. Automated measurements do not replace a physical
device, assistive-technology or novice-teacher session. The affected scene is
the shared header/skill picker and practice state, not a newly validated vocal
body pose. The existing 52-exercise coverage and physical-audio gates remain.

## Stack, storage and recovery

### Latest failed-run diagnosis

Exact head `df9bb413a6781423005e6a8d781b934f3ad11c04`, run
[46104870868](https://github.com/PillB/vocal-singing-training/actions/runs/46104870868):
34 successful jobs, five failures, three intentional workflow skips. Both
Safari layout shards passed, validating the prior split under the same budget.
Three failing jobs share the 200% header overflow; learner mutation refused a
red baseline, correctly preventing a misleading mutation result.

Browser shard 4 also read an empty day-goal label on a fresh profile: the
daily-loop `renderHome` intentionally hides that whole panel until there is a
practice day. The fixture now explicitly verifies first-use hiding, records a
real take/day, navigates back and verifies returning-learner units plus the
synced 14-session target. No production onboarding behavior was changed.

Safari's delayed-permission test showed the take already **live**, while its
instance-only microphone hook reported no request. The downloaded failure
snapshot and existing cross-browser helper identify the mismatch: WebKit also
dispatches through `MediaDevices.prototype`. The hold fixture now intercepts
both routes; it must still prove permission is pending before hiding, zero
hidden credit, then exactly 20 foreground seconds. No swallowed wait/retry.

Browser shard 2 found early speech in random 100 Hz fan noise, segments
`s0.66 p0.72 s2.15 p5.34 s6.47 p9.65 s10.80`. The old unseeded waveform
cannot be reconstructed. Reject a threshold change without a reproducible
signal: three fixed independent noise seeds now run the same real-engine
assertions, retaining the deterministic VAD floor/whisper/hum counterexamples.
This improves reproducibility and coverage; it does **not** establish that the
reported noisy-room false positive has been eliminated for every waveform.
[Analyser samples](https://developer.mozilla.org/en-US/docs/Web/API/AnalyserNode/getFloatTimeDomainData)
and [Playwright isolation](https://playwright.dev/docs/test-fixtures) support
the measurement/fixture distinction, not a claim of clinical sensitivity.

See [deployment ownership and recovery](53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md)
and [Cloudflare frontend procedure](55-CLOUDFLARE-FRONTEND.md) for the existing
services, last deployment receipts and rollback. Versioned docs live in this
repository; `docs/wiki/` is a wiki draft, not proof of remote wiki publication.
Local recordings live in browser IndexedDB; scoped progress lives in browser
localStorage with optional account sync to the Worker/D1. Entitlement records
use Worker KV and the D1 ledger/account schema. No voice recording upload is
introduced. Account IDs, login addresses and private recovery inventory stay in
the ignored operator files linked from the recovery document.

Production frontend: GitHub Pages. Cloudflare frontend: explicitly separate
local-only preview, accounts/payments/sync off. Original entitlements Worker
and selected-account replica are distinct deployments; a healthy replica does
not establish original data/key ownership. Reuse the existing frontend Worker
for a verified update; do not create a third service or repoint billing as a
side effect of this audit.

Remaining work is explicit: final-tree CI and hosted Playwright; live byte and
journey verification after merge; physical audio/accessibility/teacher checks;
original backend ownership/key/data recovery; eight payment TODOs; and the
separately gated BreathFlow/payment draft integrations. There is no claim here
that all interactive elements or every account/backend state were exercised.

The existing independent QA thread supplied the discovery/teaching boundary
tests used in earlier rounds. That thread subsequently stopped at its service
usage limit. The later session-state and every-step additions have primary
review, negative controls and CI gates; a fresh independent review is not
claimed. Preserve that distinction alongside physical/human checks.

## Appendix: every catalog exercise's mode owner

This source-derived snapshot was read from the real catalog/profile/registry
modules on 2026-11-28: **52 exercises, 41 registered modes, all 52 mapped**.
Every registered mode has at least one current catalog exercise; there is no
obvious unused registry entry in this snapshot. That does not prove every
internal phase is reachable. `qa/check-catalog.mjs` protects catalog IDs and
mode coverage; update this map when those owners change.

All modes share the app's take/generation/clock boundary above. Mode-specific
phase, target, VAD and repetition state lives in each fresh registry instance,
not a second account/day ledger. `weekPlan` opens the existing dashboard;
`reviewSession` is a delayed workflow and is rejected from short skill sets.

| Mode owner in `js/practice-modes.js` | Current exercises |
|---|---|
| rateLadder | `v1-diction` |
| metronomeSpeech | `v8-fluency-metaphors` |
| volumeSteady | `v2-volume` |
| volumeLadder | `v13-volume-ladder` |
| countPace | `v3-soft-palate` |
| articulationContrast | `v4-articulation-pen` |
| recordOnly | `v5-neutral-ears` |
| facePhases | `v16-facial-expression` |
| speechEnergy | `v6-connect` |
| reviewSession | `v7-record-review` |
| weekPlan | `v9-12-week` |
| pauseDetect | `v10-power-pause` |
| fillerDetect | `v11-kill-fillers` |
| keyPointPace | `v14-pace-variation` |
| gestureReps | `v15-gestures` |
| concisionGate | `v17-strategic-concision` |
| storyTimer | `v18-story-peak` |
| authorityLand | `v19-authority-close` |
| energyMatch | `v20-energy-match` |
| pitchContour | `v12-melodic-speech` |
| pitchHold | `s1-vocal-fry` |
| pitchChord | `s2-solfege-chords`, `s13-arpeggio-match` |
| pitchSong | `s3-song-stanzas` |
| pitchMatch | `s9-pitch-match` |
| sovtFlow | `s4-lip-trills`, `s6-straw` |
| humTargets | `s7-humming` |
| sirenRange | `s5-sirens` |
| breathS | `s8-breath-support` |
| shAirLadder | `s15-sh-air-ladder` |
| scaleSteps | `s16-major-scale-coord`, `s10-five-note` |
| dynamicSwell | `s11-dynamics` |
| staccatoLegato | `s14-staccato-legato` |
| onsetReps | `s12-easy-onset` |
| releaseFlow | `s17-jaw-neck-release` |
| breathCycle | `s18-costal-breath` |
| openSpace | `s19-soft-palate-surprise` |
| vowelLadder | `s20-five-vowels` |
| resonanceZone | `s21-chest-resonance`, `s22-mid-voice-hola`, `s23-mask-ya`, `s24-nana-high`, `s25-zone-tour` |
| placementAB | `s26-placement-compare` |
| trillSolfege | `s27-lip-trill-solfege` |
| voiceDrill | `v21-straw-to-speech`, `v22-voice-recovery`, `v23-clear-speech`, `v24-vocal-function`, `s28-vocal-function` |

```mermaid
stateDiagram-v2
  [*] --> Mounted
  Mounted --> Ready: new instance and exercise profile
  Ready --> Running: current app take starts
  Running --> Running: frames / phase or target transitions
  Running --> Stopped: onStop returns measured patches
  Stopped --> Running: deliberate new take with reset state
  Ready --> Mounted: next exercise replaces instance
  Stopped --> Mounted: next exercise replaces instance
  Running --> Stopped: leave / interruption / cancel
```

The app decides whether a stopped take is saved, reflected on or discarded.
A mode patch does not itself authorize paid access, create another day,
certify retention or identify microphone anatomy. Existing numerical/VAD
negative fixtures and 52-exercise catalog regression remain necessary alongside
this ownership map.
