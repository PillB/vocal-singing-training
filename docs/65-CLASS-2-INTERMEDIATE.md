# Clase 2: intermediate lessons, skill lessons and a 23-minute route

Requested by Pablo on 2026-11-30, from the transcript and analysis of his
second singing class. This note records what was built, what the microphone
may and may not claim, the routes that were compared, and every trade-off.
Code lives in `js/modes/class-kit.js` (the shared lesson frame), one file per
lesson mode in `js/modes/`, the eight catalog rows `s29` to `s36` in
`js/exercises-data.js`, four skill lessons in `js/session-sets.js` and the
Clase 2 size in `js/daily-loop.js`. Where the site, the worker and the data
live is in [53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md](53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md);
none of this work touches the worker.

## 0. Reading the pull request (review map)

PR #67 is one pull request by choice (Pablo, 2026-12-01): its commits are
already split by area, and every part carries its own tests and mutants.
About half of its added lines are tests. Read it in this order; each part
can be reviewed on its own, with the files, the tests that hold it and the
mutant rows that prove those tests can fail.

| # | Part | Source to read | Tests | Mutants |
|---|---|---|---|---|
| 1 | The lesson frame: the four steps, Stop, language switch, phone strip, effort rating | `js/modes/class-kit.js`, `css/scenes/class.css`, `js/metrics.js`, `js/value-pulse.js`, `js/practice-modes.js`, `js/practice-profiles.js` | `tests/node/class-kit.test.mjs`, `tests/class-lessons.spec.js` | `qa/mutants/class-kit.mjs` (LK, CB) |
| 2 | The catalog rows s29 to s36 and their Spanish | `js/exercises-data.js`, `js/exercises-locale-es.js`, `qa/check-catalog.mjs` | `tests/node/catalog-modes-gate.test.mjs`, `tests/fixtures/catalog-snapshot.json` | LK14, LK15 |
| 3 | The Clase 2 size, the four skill lessons, Tu camino | `js/daily-loop.js`, `js/session-sets.js`, `js/voice-path.js` | `tests/daily-loop.spec.js`, `tests/class2-journey.spec.js`, `tests/node/skill-sets.test.mjs` | the `sets` and `path` sets |
| 4 | Scale on M, M to MA (s29, s30) | `js/modes/class-scale.js`, `qa/voices/class-scale.js` | `tests/node/class-scale.test.mjs`, `tests/class-scale.spec.js` | `qa/mutants/class-scale.mjs` |
| 5 | Melody memory (s31) | `js/modes/melody-memory.js`, `qa/voices/class-melody-memory.js` | `tests/node/class-melody-memory.test.mjs`, `tests/class-melody-memory.spec.js` | `qa/mutants/melody-memory.mjs` |
| 6 | Your note in the chord (s32) | `js/modes/chord-hold.js`, `qa/voices/class-chord-hold.js` | `tests/node/class-chord-hold.test.mjs`, `tests/class-chord-hold.spec.js` | `qa/mutants/chord-hold.mjs` |
| 7 | Harmony line (s33) | `js/modes/harmony-line.js`, `qa/voices/class-harmony-line.js` | `tests/node/class-harmony-line.test.mjs`, `tests/class-harmony-line.spec.js` | `qa/mutants/harmony-line.mjs` |
| 8 | I to A on one note (s34) | `js/modes/vowel-bridge.js`, `qa/voices/class-vowel-bridge.js` | `tests/node/class-vowel-bridge.test.mjs`, `tests/class-vowel-bridge.spec.js` | `qa/mutants/vowel-bridge.mjs` |
| 9 | Twang with Ney and Hey (s35) | `js/modes/twang-compare.js`, `qa/voices/class-twang-compare.js` | `tests/node/class-twang-compare.test.mjs`, `tests/class-twang-compare.spec.js` | `qa/mutants/twang-compare.mjs` |
| 10 | Slow phones: lesson time on the wall clock | `js/modes/class-kit.js` (`frameSec`, `stepSec`, `segmentNotes`) and each lesson's counters | `tests/helpers/frame-rate.js`, the "5 frames a second" tests | LK16 to LK20, MMB11 and each lesson's rows |
| 11 | Checkout race found by this PR's CI (not class 2); `js/account.js`'s fix is #69's, already on main | `js/billing.js` (`followDroppedClaim`), `js/app.js` (`linkReturnedCheckout`) | `tests/checkout-link-owner.spec.js` (round three), `tests/checkout-link-retry.spec.js` | B129, B325 to B327 (B322 to B324 are #69's) |
| 12 | CI | `.github/workflows/quality.yml` (six browser shards, the `lessons` set and the three `lessonsui` sets, `lessonevents`), `qa/mutate.mjs` | `tests/node/mutation-matrix.test.mjs` | |
| 13 | Audit ask 1: the weakest skill, by who rated it | `js/value-pulse.js` (`weakestOf`), `js/app.js` (`ratedBy`, `clearTakeRatings`), `js/storage.js`, `js/pitch-visualizer.js` | `tests/node/class-kit.test.mjs`, `tests/finish-rating.spec.js`, `tests/redteam-history-plan.spec.js` | LK13, LK21 to LK34, WK1 to WK11 |
| 14 | Audit ask 2: the formant reader on real voices | `qa/formant-validation.mjs`, `data/formant-validation-h95.v1.json`, [72-FORMANT-VALIDATION.md](72-FORMANT-VALIDATION.md) | `tests/node/formant-validation.test.mjs` | FV1 to FV28 |
| 15 | Audit asks 3 and 4: four weeks, the rest stop, step 3 read aloud on headphones | `js/modes/class-kit.js` (`effortAdvice`, `restSignal`, the read-aloud), `js/app.js` (`onClassRest`), `js/daily-loop.js`, `js/session-sets.js`, `js/i18n.js`, `css/scenes/class.css` | `tests/class-safety.spec.js`, `tests/node/hoarseness-escalation.test.mjs`, `tests/node/class-say.test.mjs` | LK50 to LK72 |
| 16 | Audit ask 5: lesson_start and lesson_complete | `js/modes/class-kit.js` (`reportComplete`, `formRated`), `js/analytics.js`, `workers/entitlements/src/events.js` | `tests/class-lesson-events.spec.js`, `tests/node/lesson-events.test.mjs`, `tests/node/analytics-wire.test.mjs`, `workers/entitlements/test/events.test.mjs` | `qa/mutants/lesson-events.mjs` (LE) |

The record of why is this note (sections 1 to 12) and the round-by-round
root causes are in [54-RELEASE-LEDGER-2026-11-26.md](54-RELEASE-LEDGER-2026-11-26.md).

## 1. The class, module by module

| Class module | Exercise | Lesson mode | Measured in "on your own" (approx.) | The learner's own answer (never measured) |
| --- | --- | --- | --- | --- |
| Escala con M (cierre suave) | `s29-m-scale` | `classScale`, variant `m` | `scaleNotes`: notes of the 9-note scale in tune (±40 cents), best pass | `evenHum` 1–5, effort 0–10 |
| Trinos de labios | `s4-lip-trills` (existing) | existing trill modes | as before | as before |
| Escala M → MA | `s30-m-to-ma` | `classScale`, variant `ma` | `smoothOpens`: notes opened from M to MA with no pitch jump | `easyOpen` 1–5, effort |
| Pitch matching and melody memory | `s31-melody-memory` | `melodyMemory` | `phrasesRight`, `topLevel` (1–6) | `recallEase` 1–5, effort |
| Hold your note in a layered chord | `s32-chord-hold` | `chordHold` | `heldEntries`: entries held without being pulled | `ownLane` 1–5, effort |
| Harmony builder (a second line) | `s33-harmony-line` | `harmonyLine` | `harmonyNotes`: harmony notes in tune, slips onto the melody shown apart | `ownLine` 1–5, effort |
| I → A without raising volume | `s34-i-to-a` | `vowelBridge` | `cleanOpens`: openings with no pitch jump and no push | `sameSpace` 1–5, effort |
| Twang: ney/hey, neutral vs bright | `s35-twang-ney` | `twangCompare` | `brightSameLevel`: bright takes brighter than the learner's own neutral **at the same level** | `easyBright` 1–5, effort |
| Apply it to a song line | `s36-song-line-apply` | `placementAB` (existing) | `takes` | `carries` 1–5, effort |
| Comfort and effort self-rating | every lesson, step 4 | `VTClassKit` | never | effort 0–10, pain, hoarse |

All eight rows are `tier: "basic"`, two or three minutes long, and sit in the
Clase group of the catalog. The scale self-ratings are the learner's own:
a lesson never writes them and the one-tap rating answers them only when the
learner taps it.

## 2. The lesson frame: listen, together, on your own, how was it

Every lesson is the class's "Yo hago → Hacemos juntos → Tú haces →
Autoevaluación", drawn by `VTClassKit.lesson(mode, steps)`:

1. **Escucha / Listen.** The app plays the demonstration (piano and a sung
   demo voice in the learner's octave). The microphone only learns whether the
   speaker reaches it (`bleedFeed`); nothing is scored.
2. **Juntos / Together.** Guide and learner sing together. Pitch is shown
   live, never scored, because the guide is in the microphone.
3. **Tú solo / On your own.** The guide goes quiet (at most a starting note).
   This is the only scored step. Where the score depends on telling the voice
   from the reference and the speaker was heard in step 1, the lesson says
   "use headphones" instead of scoring the bleed as the learner.
4. **¿Cómo fue? / How was it?** Effort 0–10 and two boxes, pain and hoarse.

**Evidence.** Demonstration helps movement form more than outcome (Ashford
2006, meta-analysis); observation with practice and learner-controlled
demonstrations help (Wulf 2010); full concurrent feedback gave the worst
retention on a voice task (Steinhauer & Grayhack 2000), so feedback fades in
step 3. No trial has tested "I do, we do, you do" in singing; the copy never
calls it proven.

```mermaid
stateDiagram-v2
    [*] --> Idle: mount (panel rendered, pairs recorded)
    Idle --> Listen: first microphone frame (start)
    Listen --> Together: demo done / Next
    Together --> OnYourOwn: Next or the step's own "next"
    OnYourOwn --> HowWasIt: result shown / Next
    Listen --> Listen: Replay (new plan)
    Together --> Together: Replay
    OnYourOwn --> OnYourOwn: Replay (keeps what was landed)
    Listen --> Stopped: Stop
    Together --> Stopped: Stop
    OnYourOwn --> Stopped: Stop
    HowWasIt --> Stopped: Stop
    Stopped --> [*]: unmount (a new take mounts a new panel)
    state OnYourOwn {
        [*] --> Measured
        Measured: cls-measured on the panel, app readouts hidden
    }
    state "Demo plan (orthogonal)" as Plan {
        [*] --> None
        None --> Playing: play()
        Playing --> Done: end + 0.3 s
        Playing --> Cut: piano silenced early
        Cut --> Cut: any later read
        Cut --> Playing: Replay schedules a new plan
    }
```

Invariants: a step never moves on over a `Cut` plan; only `OnYourOwn`
writes a measured patch; in `Stopped` Next and Replay are hidden and a click
that reaches them does nothing; `cls-measured` holds only in a live, not
stopped `OnYourOwn`; the language follows the page in every state.

**State machine.** The lesson starts on the first engine frame, never in
`onStart` (Start may still be waiting on the microphone prompt). `Next`
works only while the lesson is live, so a click before Start does nothing
(mutant CB4). Every demo is scheduled on the audio clock and carries a
generation number: a stage change, Replay or Stop cuts the plan and the next
frame sees it as `cut`. After every `await` the mode re-checks that it is
still mounted and not stopped.

**The answer goes quiet at Stop.** Stop is the last moment the effort answer
reaches the take: `selfRatePatch` reads it and, in the same call, disables
the chips and boxes, so a tap after Stop cannot look like part of the take.
The click handlers check `disabled` themselves, because a script click on a
disabled button inside a delegated listener still fires (CB5, CB6). The next
take mounts a new panel.

**A cut stays cut.** `planState` said `cut` only until the demo's planned
end and `done` after it, so a demo the app's piano, an octave change or an
audio interruption silenced moved the lesson on as if it had been heard. The
plan now keeps `cut` once it has been seen cut, until Replay schedules a new
one (CB14; the modes' own latches CHB, HLB, MMB and VBB rows stay as a second
guard).

**Stop takes the step buttons.** The lesson stays `live` after Stop (the
review is drawn from it), so Next and Replay kept working under the review:
Next moved the pills and Replay started a demo. Every lesson asks the kit for
the effort patch at Stop, so `selfRatePatch` now calls the lesson's `stop()`,
which hides both buttons, and the click handler ignores a click that still
reaches them (CB15–CB17). Before Start the same holds: the idle panel offered
Replay, and a demo started there kept playing into the permission prompt and
under the take's own first demo once Start remounted the panel. Replay now
shows only while the lesson is live, and the handler takes no click before
Start (CB4, CB26). The rating belongs to step 4: a lesson that goes back for
another round hides it again instead of leaving it, live and tappable, over
the lanes (CB25).

**Step 3 is the learner's own.** The lesson fades its own feedback in step 3,
but the app's readouts kept running beside it: the note and cents in the
stage corner and the tuning line under the stage ("Afinación grave · sube
(−117¢)"), which through a speaker even named the piano as the learner. While
step 3 runs the kit puts `cls-measured` on the panel and the stylesheet hides
those readouts (the whole chip, by `visibility`, so nothing moves when they come back at step 4
or at Stop). The class is on the panel, not the page, so a panel unmounted in
the middle of step 3 takes it with it. Evidence: feedback given on every
attempt guides performance and harms retention (the guidance hypothesis,
Salmoni, Schmidt & Walter 1984; reduced relative frequency, Winstein &
Schmidt 1990; on a voice task, Steinhauer & Grayhack 2000). Step 2 keeps the
readouts: it is the guided step (CB18–CB21, CB24). The cue is a polite live
region, and the microphone runs without echo cancellation, so a screen
reader speaking a step-3 cue through the speaker was measured as the voice
(in twang it opened the next take). In step 3 the cue is still written but
not announced (`aria-live="off"`); it is announced again in step 4 and after
Stop (CB27). The cost, stated: a screen-reader user without headphones hears
step 3's instruction only by reading the cue.

**Language.** The app relabels a running take at Stop, not live (it would
otherwise rewrite text the learner is reading while they sing). The kit's own
lines were relabelled, but a step's `enter`, `leave`, `frame` and `replay`
write text outside `render`, so they were not: a learner who switched to
English in step 3 kept "Lo haces tú" after Stop. `inStep()` now runs those
hooks inside the kit's `recording()`, so every line a step writes has its
pair in both languages (CB10, CB11). The kit's own texts now follow a switch
during the take too: each frame the lesson checks the page's language and
relabels its panel from the recorded pairs, so the step names, the who-line,
the buttons and the rating read in the new language at once (CB22). The
effort advice is written on a tap, outside any recording, so its five pairs
are recorded at render; before, it stayed in Spanish even after Stop (CB23).
Each mode's own watcher repaints its facts. Not relabelled: text already
drawn on the canvas at Stop (the review rows), in every lesson.

**On a phone and on its side.** At 360 px the four pills wrapped to two rows
and the guide line repeated the lesson's own cue, which left the pitch lanes
about 40 px tall. Under 480 px wide or 500 px tall the pills are one row,
only the current step keeps its name (the others keep their number and a
screen-reader label), the "who sings" line and the duplicate cue are hidden,
and the effort chips sit in six columns (eleven in one row on its side). On a
740×360 phone the strip is capped at 52 % of the height and scrolls on its
own, so step 4's boxes never sit under the Stop rail (CB7–CB9). On its side
the title, the steps and the buttons share one row, the title giving way
first, and the cue goes under it: three rows left the lanes 83 px, under the
visualiser's 120 px floor, so the whole drawing was shrunk into the middle of
the box at 69 % (CB12, CB13). The lanes are about 116 px tall at 360×740 and
at least 120 px at 740×360; at 667×375 they are 114 px (5 % shrink, the
bottom rail takes two rows there), and at 568×320 every exercise shrinks.
Only the kit's own Next/Replay row takes that third column
(`.cls-row:has(> [data-cls-next])`); a lesson's other rows ("Another round")
stay full width under it. A step's result rows are capped at about two rows
and scroll inside the strip, because three rows left the lanes about 30 px
at 740×360. The strip's cap is the room down to the bottom rail, measured by
the app (`--coach-max`, `capCoachAboveRail`), not only 52 % of the height: at
568×320 the rail takes two rows and a 52 % strip ran under it, leaving the
effort boxes under Detener (CB30). The eleven effort chips take one row only
where 11 × 44 px fit (from 640 px wide); at 568 px they take two rows instead
of scrolling sideways (CB28). Only the kit's own row joins the title row
(CB29).

## 3. What the microphone may claim

A phone or laptop microphone estimates the **sound**: pitch, steadiness,
relative level, the balance of energy bands and an approximate vowel shape.
It does not measure physiology. The copy and the code follow these limits:

- Never "cordal closure", "glottal closure", "subglottal pressure", "airflow",
  "epilaryngeal narrowing", "soft palate" or "efficient" as something
  measured. The class's words appear only as instructions ("close gently on
  the M"), never as results.
- Pitch is scored absolutely (cents). Level is compared only within one take
  against the learner's own baseline, before the input gain, and is not
  judged at all when the browser still runs automatic gain
  (`levelTrusted(frame)`).
- Brightness is "energy 2–4 kHz against 0.1–1 kHz (approx.)", compared only
  at the same note, vowel and level as the learner's own neutral take.
  Louder alone brightens the spectrum (Nordenberg & Sundberg 2004: about
  1.5 dB per dB at 1.5–3 kHz against 0.5 dB at low frequencies), so the twang
  lesson never rewards louder.
- Formants are shown only as an "approx." vowel-opening trace, gated to
  f0 ≤ 300 Hz, the favourable case for a deep male voice.
- Phone measures other than F0 are device-dependent (Maryn 2017, Jannetts
  2019, Barsties v. Latoszek 2025); jitter and shimmer are never shown.

## 4. Effort self-rating

`{ type: "effort", selfReport: true, min: 0, max: 10 }` on every class row.

- Asked in step 4 as eleven 44 px buttons (0–10) and two boxes, pain and
  hoarse. The answer is carried to the rating form as a list ("Sin responder"
  first), never a slider, and the one-tap rating never fills it (CB2, CB3).
- **Never scored.** `js/metrics.js` returns it as a skipped row with the
  answer as its detail ("Tu respuesta: 7/10 · no puntúa"); value-pulse never
  names it the weakest skill (LK12, LK13).
- Advice, all design choices except the NIDCD text: pain → stop for today;
  hoarse → rest, and see an ear, nose and throat doctor if it lasts four
  weeks, sooner with pain, trouble breathing or swallowing, or a voice used
  for work (AAO-HNS guideline, Stachler et al. 2018, PMID 29494321: the
  same four weeks as the catalog, held across every file by
  `tests/node/hoarseness-escalation.test.mjs`); 7 or more → softer, back to
  the hum or the trill, or rest; 4–6 → the next pass with less force.
- Inside a routine, pain or hoarse stops it: no next exercise, a rest card
  that says why, and nothing scored for that take (section 12).
- Basis: an anchored Borg CR10 detected change after therapy in 36 patients
  (van Leer & van Mersbergen 2017); it is not validated in healthy singers, so
  the rating is a self-report, not a health measure. Perceived effort lags
  phonation threshold pressure by up to a day (Chang & Karnell 2004).

## 5. "Intermediate": routes compared

| Route | For | Against | Chosen |
| --- | --- | --- | --- |
| A new "Intermedio" tier beside Clase and Expresión | One label | The catalog's tiers are groups of the class, not levels; a learner's level differs per skill (pitch ahead, twang behind). A tier would lock or mislabel. Competitor reviews ask not to lock content (Vanido, Erol). | No |
| Levels inside each lesson | Difficulty follows the learner, one dimension at a time; nothing is locked | Needs adaptive logic per lesson | **Yes**: melody memory walks six levels by a 2-up/1-down staircase (converges near 71 %, Levitt 1971); scales move the root up after a full pass |
| Skill lessons (session sets) | Short, focused, evidence card, filters by skill | Capped at 15 minutes and 8 steps | **Yes**: four new ones (below) |
| The class's own routine as one press | Matches how the teacher assigned it; no browsing | A fourth size on the start panel | **Yes**: the Clase 2 size (section 7) |

## 6. Four skill lessons

In `js/session-sets.js` (`kind: "skill"`, Pro, in the launch preview with the
other skill lessons), evidence codes closed over docs/57's source table:

| Lesson | Focus | Steps | Evidence |
| --- | --- | --- | --- |
| Cierre suave con M / Easy closure on M | coordination | s29 120 s, s4 120 s, s30 120 s, s3 90 s | SOVT25, SOVT26, EFFORT17, NIDCD |
| Memoria de oído / Ear memory | pitch | s9 120 s, s31 180 s, s3 90 s | IMIT19, LEVITT71, MOTOR26 |
| Voces en armonía / Singing in harmony | pitch | s13 120 s, s32 180 s, s33 180 s | CHOIR99, MOTOR26 |
| Proyectar sin empujar / Carry without pushing | coordination | s34 120 s, s35 120 s, s36 180 s | TWANG10, LOUD04, EFFORT17 |

## 7. The Clase 2 size

The start panel's sizes (Mínimo, Esencial, Clase) gain a fourth on Canto:
**Clase 2**, the teacher's 23-minute routine in her order, each step on its
own timer:

`s29` 2:00 → `s4` 3:00 → `s30` 2:00 → `s31` 3:00 → `s32` 3:00 → `s33` 3:00 →
`s34` 2:00 → `s35` 2:00 → `s36` 3:00 = 23:00.

- It is a size like the others: picking it only selects, the button starts
  it, the pick is remembered, finishing it marks the day's basics with
  `len: "class2"`, and the voice path counts it as more than the minimum.
- Voz has no class 2. Its chip is hidden there; a learner who picked Clase 2
  and switches to Voz is offered the Mínimo instead of an empty panel, and the
  pick waits for Canto (CR3). The visible end of the row keeps its rounded
  corner (CR6).
- Trade-off: four segments in one row at 320 px. The names fit (the
  320/360/390 px geometry test runs every size); the row is denser than
  before.
- Trade-off: the classic start panel (the `loop_home_2026_10` "classic" arm)
  has no sizes, so it does not offer Clase 2; the lessons stay in the catalog
  and the skill lessons there.

## 8. Headphones and bleed

The reference must be audible to teach, and audible references reach the
microphone when echo cancellation is off (it is, to keep pitch honest). Every
lesson listens in step 1 while the learner is silent. If the speaker was
heard:

- Pitch lessons with no reference during step 3 (scales, melody memory,
  vowel bridge, twang) still score, ignoring frames while a starting note
  sounds.
- Lessons whose reference sounds during step 3 by design (chord hold,
  harmony line) set aside what may be the speaker, and when too much is set
  aside they say "use headphones" rather than count the entry either way.
  The first design dropped only frames that sat on a sounding tone. In the
  browser the pitch detector reads a voice plus a piano tone as a note
  between them (C3 and E3 read as D#3) or as no pitch at all, so that rule
  scored a correct singer as pulled. What the code does instead:
  - Chord hold: with the speaker heard (15 % of at least 20 step-1 frames,
    stricter than the kit's 40 %, so a modest speaker is caught), while a
    tone sounds only frames within ±60 cents of the learner's own note count.
    A learner who skips step 1 gets the same strict rule.
  - Harmony line: frames within ±25 cents of the melody and no louder than
    the speaker measured in step 1 plus 6 dB are ignored; a learner who truly
    slips onto the melody very quietly is under-counted as a slip, which the
    headphones note covers. Under automatic gain the floor is unknown, the
    rule is off and the lesson says to use headphones.
- Neither lesson has adaptive echo cancellation; both are proven with the
  app's own output wired into a synthetic microphone, not with a real phone
  speaker.

## 9. Lesson by lesson

Each lesson's pure logic sits above its browser guard and is exposed frozen
as `window.VTClassLogic.<mode>`, so the node tests run the same code the page
runs. Thresholds marked *heuristic* have no published figure behind them.

### Scales with M, and M to MA (`classScale`, s29 and s30)

- Pattern 1-3-5-6-8-6-5-3-1 of the major scale (degrees 0 2 4 5 7 5 4 2 0)
  from C3, moved by the learner's octave. "Again" after a full pass moves the
  root C3 → D3 → E3 and stops there.
- Step 1 plays the demo voice on M (s30 opens to A half-way through each
  note) over a soft piano. Step 2 is the piano alone, so the learner's hum is
  not masked; no bleed probe runs there, because it cannot tell the speaker
  from the learner. Step 3 plays only the first note and ignores the
  microphone while it sounds or rings.
- A note lands after 250 ms within ±40 cents (median of 5 frames, folded to
  the octave, so the scale an octave up counts). Stray frames drain the gate
  at half rate; a gap over 150 ms empties it.
- Feedback fades in step 3: a check without cents until the pass ends, and an
  up or down hint only after 1.5 s out of tune and within ±150 cents, drawn
  beside the dot on the lanes, never in the cue. No hint while the voice is
  nearer the note it just landed than the next one (holding Mi is not "go up"
  to Fa). The cue line stays the same for the whole pass: it is a live
  region, and a screen reader naming every note would be heard by the
  microphone.
- s29 also says, after the pass, when the top note was louder than the first
  by more than 0.4 dB a semitone plus 6 dB (about 8.8 dB over a fifth; rising
  pitch alone adds a few dB). *Heuristic.*
- s30 finds each M → A opening from the spectral tilt (the level of the
  signal's first difference, a gentle high-pass, against the level of the
  signal), then checks the pitch either side: within 35 cents is smooth. A
  louder voice brightens on its own (about 0.6 dB per dB at 3 kHz), so the
  balance must rise 4 dB plus 0.5 dB for every dB the level rose: a hum
  pushed 8–12 dB louder is not an opening. The pitch after the opening is
  read up to 0.2 s before the voice leaves the note and needs 100 ms; an
  opening later than that is "unread" ("open earlier and hold the A"),
  never a jump. A level step over 9 dB at the opening is "pushed".
  *Heuristic*: no published figure was found for this balance measure.
- Writes `scaleNotes` (s29) or `smoothOpens` (s30, 0 when openings were read
  and none was smooth, nothing when none was read: a detector miss is not the
  learner's 0) and the effort answer. Never `evenHum` or `easyOpen`. The
  facts, the summary and the patch all describe the best measured pass;
  Replay in step 3 keeps what the cut pass had landed.
- Trade-offs: a mouth that opens with no change in brightness is not credited
  in s30; a jolt big enough to land on the next semitone reads as "no
  opening" rather than "jump" (the count is the same); a modest push under
  the s29 allowance is not flagged.

### Melody memory (`melodyMemory`, s31)

- Phrases are drawn from a seeded generator on the C major scale around C3:
  no repeated notes (two equal notes on one vowel merge into one), no
  tritone, a leap of a fourth or more turns back, at most an octave. The next
  phrase is never the one just sung, even transposed. Each take draws its own
  order (a per-take salt), so a returning learner cannot learn the sequence
  instead of the phrase.
- Six levels: 1 three stepwise notes; 2 four or five notes with thirds;
  3 five or six notes with leaps up to a fifth, faster; 4 adds a 4 s silent
  wait; 5 adds a three-note figure a tritone away between hearing and singing
  (intervening tones disturb pitch memory more than silence); 6 gives no
  starting note and no note name. The contour guide shows at levels 1–3 only.
- The level walks a 2-up/1-down staircase, which settles near 71 % right
  (Levitt 1971), a little under the 75–85 % that desirable-difficulty work
  aims for; 3-up/1-down (79 %) would move too slowly in a 3-minute step. A
  phrase not heard (too little sound) is played again and moves nothing.
- Scored by intervals (±50 cents) after segmenting notes and repairing octave
  slips, so a phrase sung in another key passes; the key difference is said
  apart. Rhythm is not scored.
- At most two missed intervals are named, with what was sung. Marks are text
  and shape, not colour alone.
- Singing before the starting note has finished is "early" when, for at least
  0.25 s while it sounds, the voice is more than 0.6 semitones (folded to the
  octave) away from it: the phrase repeats and the staircase does not move,
  so a capture that lost the first notes is not scored. A voice within 0.6
  semitones of the starting note cannot be told from its echo or the
  speaker, so it is not early; a learner who sings note 1 in unison with the
  starting note and moves on before it ends loses note 1 from the capture
  and can be scored a miss (the cue says to wait for the note to end). The
  cost of the rule is one unscored repeat for a learner who came in early
  and also sang it wrong.
- Composite lines are written whole in each language, so a switch never
  leaves "2 semitones más grave". "Keep going: another phrase" sits under the
  effort question, so the rating is seen first.
- Writes `phrasesRight` and `topLevel` only once a phrase was scored, and the
  effort answer; never `recallEase`. The level is "the level reached in this
  lesson", never a memory score: no validated tonal-memory span exists.
- The next take starts one level below the last saved level, as a warm-up.

### Hold your note in the chord (`chordHold`, s32)

- Three rounds: you hold the root, then the third, then the fifth, while the
  other two voices enter one by one (step 3: your starting note 1.2 s, the
  entries at 3.2 s and 6.2 s, the end at 9.2 s). Step 1 plays a demo voice
  as "you" and the piano as the others; step 2 doubles your note softly;
  in step 3 the entering voices are no louder than a voice, so the test is
  fair, and your note is no longer doubled.
- Each entry is judged from 0.3 s after it, because re-tuning to a new voice
  takes about 200–260 ms (Grell 2009): a reflex inside that time is not a
  pull. Windows follow what the learner hears: the output's delay
  (`outputLatency` + `baseLatency`, capped at 0.3 s) is subtracted.
- A drift towards the entering voice is a pull only when it leaves the
  singer further from their own note than they began: tuning onto the note
  from 35 cents flat is a correction, not a pull.
- Through a speaker, 0.3 s or more of set-aside frames on another chord tone
  (±35 cents, the learner's octave) makes the entry "can't tell"; it is never
  judged on the rest, so a pull is never credited as held. Each step-1 listen
  measures the speaker afresh (15 % of the frames while the guide sounds), so
  headphones put on after the warning are believed at the next listen. A
  learner who skipped step 1 is asked to listen once without singing, not
  told to use headphones.
- After a pull the advice is "hear your note in your head before it enters
  and keep your volume", not "sing softer": precision drops when the
  reference is loud relative to your own voice (Ternström & Sundberg 1988).
- Pitch is a ±0.1 s running median, because the pitch heard in a vibrato is
  its mean (Shonle & Horan 1980); per-frame judging marked a ±60 cent
  vibrato as off.
- Held: within ±40 cents of your note, in any octave, for 60 % of the window
  (*heuristic*; a just third, −14 cents, passes; −55 cents does not).
  Pulled: locked within ±35 cents of the entering voice for 0.3 s, or a
  drift of 30 cents or more towards it, judged unfolded within a fifth so an
  octave or sub-harmonic reading is never a pull. Stopped after singing is a
  measured miss; never sang, or set aside as speaker, counts neither way.
- The trace dims in step 3 (feedback fades) and shows in full at the result.
- A guide cut short in step 2 holds the step: the cue and the highway's
  header say "cut short: tap Listen again", and the entry chips stay where
  the cut came. A guide that never sounded says so in both too.
- Each round's row, the note line and the round label are built whole in
  each language (`heldPair`, `rolePair`); no half carries the other's words.
- Writes `heldEntries` only when an entry was measured, and the effort answer;
  never `ownLane`. A Stop in the middle of a round drops that round.

### Harmonise the phrase (`harmonyLine`, s33)

- The guide sings the melody; the learner's line is a third below it. Step 1
  plays the melody, then the melody with the line; step 2 sings both with the
  learner; in step 3 the piano plays only the melody.
- Notes last 0.8 s, not the class's 0.6 s: a note's window opens after the
  output's delay plus 150 ms and must hold at least 250 ms (and half the
  window), and a phone with 0.2 s of output delay left too little of a 0.6 s
  note after a 200–260 ms re-tune. The phrase is slower for it.
- In tune is ±40 cents of the harmony note, not folded to the octave: the
  line sung an octave up is a sixth above the melody and is not credited. A
  slip onto the melody is told apart in any octave.
- Each note's window is [t + d + 0.15 s, t_next + d], with d the output's
  delay capped at 0.35 s, so a Bluetooth output does not shrink it; the
  phrase is judged after the last window closes.
- Pitch is a 0.2 s median (about one vibrato cycle at 4.5–7 Hz), because the
  pitch heard in a vibrato is its mean: a ±70–100 cent vibrato centred on the
  note passes. A dropout of up to 60 ms is bridged; a longer break starts the
  median again, so a note never lends its pitch across a breath.
- Verdicts: in tune; "short" (in tune at least 125 ms and more on than off,
  but found late: never called off pitch); "octave" (the line an octave
  away: not credited, with "tap + / − beside octave"); "melody" (a slip onto
  the melody, in any octave); "quiet"; off. The ↑/↓ arrow shows only beyond
  ±40 cents. A phrase with too little sound is not a result: it asks again
  and writes nothing.
- The trace dims in step 3 and is whole in step 2, at the result and in the
  review.
- The result rows, the cue's tip, Stop's summary and the review rows are
  built whole in each language and passed once: after Stop, a switch to
  English reads "notes 1 and 2", not "notas 1 y 2".
- Notes heard an octave up and others down get one row per direction, and the
  advice is to stay in the line's octave, not "+" or "−", which would move
  the other notes away.
- Writes `harmonyNotes`, the in-tune notes over every scored phrase of the
  take (replays add), and the effort answer; never `ownLine`.

### I to A on one note (`vowelBridge`, s34)

- Three notes (C3, D3, E3, moved by the learner's octave). Step 1 plays the
  demo voice opening I into A; step 2 sings it with the learner; in step 3
  each note sounds once (1.2 s) before its breath, and only a breath that
  starts after the note ends is read. The skill trained is the opening, not
  finding D3 by ear; the cost is a 15 s pass.
- The I and A ends come from the breath itself (its first and last 400 ms),
  so any voice calibrates itself. At or below 300 Hz the vowel is read from
  LPC F2: an opening needs F2 to fall at least 27 % (ln 0.32). Spanish male
  formants put /i/ at about 2190 Hz, /e/ at 1830–1930 Hz and /a/ at about
  1390 Hz (Chládková, Escudero & Boersma 2011), so I → E (and an /e/ as low
  as 1650 Hz) is not an A. Above 300 Hz the 1.6–3.2 kHz against 0.5–1.25 kHz
  balance is used instead; it cannot tell E from A, and a quieter A must fall
  further than its quietness explains (about 1 dB per dB, Nordenberg &
  Sundberg 2004), so singing the I softer is not an opening.
- Clean: within ±40 cents, a move of at most 35 cents across the opening and
  at most +6 dB (an A is a few dB louder than an I on its own). An exact
  octave flip is folded away, because the detector errs by octaves on /i/.
- A cut demo is held as cut until ▶ Listen again; an octave change in step 3
  restarts it when nothing was read, otherwise sounds the next note again in
  the new octave. While step 3 runs only the latest breath's row shows (all
  three at step 4 and after Stop).
- Writes `cleanOpens`, summed over passes (target 6 is two passes), a measured
  0 when breaths were read and none was clean, nothing when no vowel could be
  read; never `sameSpace`. With automatic gain on, the level is not compared.
- With automatic gain on, a breath read only from the balance (above 300 Hz,
  or with no F2) is "not readable (automatic volume)": neither credited nor
  a miss, because the gain can even out an I that only fades so that it
  reads like an opening. A breath read from F2 is still judged. A pass where
  no breath could be judged says "you were heard, but the opening could not
  be read" and writes nothing.
- Note names and every row are built whole in each language (`namePair`),
  so a switch after Stop turns "Do3" into "C3".

### Twang with Ney and Hey (`twangCompare`, s35)

- One note (C3 moved by the octave). Step 1 plays a neutral and a bright demo
  Ney at the same gain. Step 2 is the calibration, never scored: three
  neutral Neys, soft, normal and a bit stronger, each captured on its own
  (opens after 0.15 s of sound, closes after 0.6 s of silence), at the same
  distance from the microphone. Each gives one point (median level, median
  ring = 2–4 kHz minus 0.1–1 kHz); a line is fitted through them, with the
  learner's own slope when the takes span 3 dB, else 0.5 dB per dB.
- Step 3 alternates Ney and Hey. A take is compared only when it is on its
  note, the level is trusted (no automatic gain), the band above 3.6 kHz
  arrives (not a narrowband link), clipping stays under 25 % and the level
  sits inside the calibrated range ±2 dB. Louder than that reads "louder
  than your neutral Neys: I do not compare the brightness" and counts as a
  measured 0; softer is not compared.
- Otherwise the residual (ring minus the neutral line at the take's own
  level) of +3 dB or more is "brighter at the same level (approx.)" and
  counts; −3 dB or less is "less bright". *Heuristic*, not validated against
  expert ratings, so every verdict says approx.
- Vowel check: per-frame LPC formants (F0 ≤ 300 Hz, F1 kept only at
  ≥ 1.8·F0); a take whose F1 or F2 falls more than 26 % below the neutral's
  is "another vowel" and is not compared. A spread /i/ brightens 2–4 kHz and
  would otherwise count as twang. Rises are allowed: twang raises F1 and F2.
- From C4 up (the octave +), an /i/'s F1 (about 270–360 Hz) sits under the
  1.8·F0 line (471 Hz) and is never read, so the 26 % drop cannot see it.
  The LPC there reads a formant at or near a harmonic: an /e/'s F1 lands near
  the 2nd harmonic, over the line, an /i/'s near the 1st, under it. A take
  whose F1 readings sit under the line in at least 75 % of its frames, after
  a neutral whose F1 sat under it in at most 25 %, is another vowel; a take
  half under is still the /e/. An F2-rise rule was tried and dropped: one
  harmonic step at C4 is about 11 % of F2, and through the app's own reader
  twang's /e/ (a true +8 %) read +5 % to +22 % and the /i/ +13 % to +29 %, so no line
  separates them (LPC's pull toward the harmonics at high F0: Vallabha &
  Tuller 2002; Shadle, Nam & Whalen 2016). The node test runs the real
  `resonanceKit.formants` on a cascade-synthesised voice, two voices at three
  bandwidths; the browser test runs the synthetic singer's /i/ at C4.
- Next during a take that has enough sound judges it as Stop would. "↺
  Neutral again" and an octave change drop it uncounted: there is no neutral
  left to compare it with. In steps 2 and 3 Replay reads "▶ Hear the note" and
  always plays the starting note, also when the step takes no more takes.
- Frames held with the Space key carry no level. No cue says "nasal": twang
  is not a lowered soft palate.
- Writes `brightSameLevel` only when a take was compared, and the effort
  answer; never `easyBright`. After four compared takes the rating step
  comes up.

## 10. Tests and mutants

- Node: `tests/node/class-kit.test.mjs` (18), `catalog-modes-gate.test.mjs`
  (4), `skill-evidence-docs.test.mjs` (3), and one file per lesson mode:
  scale 28, melody memory 30, chord hold 28, harmony 29, I to A 20, twang 26.
  Each runs the mode's pure logic (`window.VTClassLogic`) on synthetic traces
  with a control that the wrong rule would pass.
- Browser: `tests/class-lessons.spec.js` (the frame, 20 tests), one per lesson
  mode (scale 12, melody memory 9, chord hold 12, harmony 10, I to A 13,
  twang 13) driven by synthetic singers in `qa/voices/class-*.js` (right, wrong,
  pushed, early, bleed through a simulated speaker),
  the "Clase 2 route" block of `tests/daily-loop.spec.js`, and
  `tests/class2-journey.spec.js`: a first visit and its Mínimo, three Clase 2
  days in one week and a comeback three weeks later, walking Inicio, Plan,
  Historial and Tu camino after every one of the 27 lesson steps and reading
  a second tab that was never reloaded. It found one wrong assumption of our
  own, not of the app: a take is kept from 30 % of its step, at most 45 s
  (`practiceCreditSec`), so a 40 s take of the trills' 3-minute step is
  correctly not counted.
- Mutants in `qa/mutants/*.mjs`, sets `lessons` (node, in the contracts job)
  and `lessonsui`, `lessonsui-2`, `lessonsui-3` (browser, in the mutation
  matrix: the kit's rows, then scale, melody memory and chord hold, then
  harmony, I to A and twang; one set outlived its 30-minute job, and
  `tests/node/mutation-matrix.test.mjs` times each from that run). Kit and
  route rows: LK1–LK20, CS1–CS2, CR1 (node); CB1–CB32, CR2–CR8, CJ1–CJ2 (browser).
  Lessons: CSC1–CSC13 and CSCB1–CSCB7 (no CSCB6); MM1–MM20 and MMB1–MMB11;
  CH1–CH15 and CHB1–CHB17; HL1–HL28 and HLB1–HLB11; VB1–VB19 and
  VBB1–VBB15; TW1–TW29 and TWB1–TWB17. Each was run and turned its test red.
- When the kit took over the cut latch, the Stop buttons and the language
  watch, the lessons' own copies became code no test could tell apart: their
  mutants survived. The copies were removed rather than the mutants. CSCB5,
  CHB5, CHB8, HLB6, HLB7, VBB8, MMB9 and TWB8 now plant the defect in the
  kit and are killed by each lesson's own test. CSCB6 (the advice pairs, now
  CB23) and chord hold's row for its private plan state (gone) were retired;
  CHB9 now names chord hold's cut cue.
- Twang's vowel rule at C4 was first written as an F2 rise and proved only on
  ideal formant numbers. Run through the app's own LPC it failed (a true +17 %
  /i/ read +13 %, twang's own +8 % read up to +22 %), so the test now drives
  `resonanceKit.formants` on synthesised audio, and TW23–TW29 plant the
  defects of the F1-line rule that replaced it.
- The landscape checks also run with DejaVu Sans as the page font (a
  `FONTCONFIG_FILE` that maps `system-ui` to it), because Linux CI draws the
  words wider than the Inter this machine has: CI found the 568x320 title
  squeezed to "T..." where Inter left "Twang ...". CB32 and TWB13 are killed
  in both fonts.
- HLB5 (harmony's facts key without the page's language) survived the full
  browser run: the kit's own relabel mends every recorded pair, so the
  language test passed either way. The rebuild is the fallback for a text no
  pair can mend; its test now turns relabel off and still sees the facts
  turn. Melody memory, chord hold and twang keep the same key and had no row
  for it: MMB10, CHB17 and TWB17 plant it, each killed by the same kind of test.

## 11. Trade-offs, stated

1. No "intermediate" label: intermediate is the levels inside the lessons,
   the skill lessons and the Clase 2 size.
2. The lessons are basic-tier exercises; the four skill lessons are Pro, in
   the launch preview like the other ten.
3. Every number is an acoustic estimate of the sound; none is a measure of
   the larynx, the breath or the palate.
4. Chord hold and harmony need headphones for a fair count when the speaker
   reaches the microphone.
5. The effort answer is asked every lesson and never scored; it can only
   advise to go softer or stop.
6. Step 3 hides the app's live tuning readouts. A learner who wants the
   cents back has step 2, which can be replayed; the cost is less help in
   the step that is measured, by design.
7. A cut demo waits for ▶ Listen again: one more tap after an interruption,
   but no step moves on over a demo the learner did not hear.
8. On a phone on its side the strip scrolls as one, capped above the Detener
   rail; nothing scrolls inside it, because a list scrolling inside a
   scroller traps the swipe on touch and cannot take the keyboard in Safari.
   The cost: at 568x320 the strip is about 90 px, so twang's level meter and
   "↺ Neutral again" need a scroll of the strip, and at 740x360 the lanes keep
   about 30 px in twang's step 3, where the meter, not the lanes, is the
   measure.
9. Real microphones, rooms, phones and voices are unverified: every
   threshold was checked with synthetic singers and a simulated speaker.
10. Twang at C4: a singer whose neutral /e/ already reads under the F1 line
    gets no vowel check there, and a take with fewer than 8 readings is not
    checked. Rejected alternative: an F2-rise line, which the LPC's harmonic
    pull at C4 makes refuse real twang and pass the /i/.
11. I to A under automatic gain: a voice above 300 Hz gets no opening credited
    (the balance cannot be trusted when the gain evens the level). In a pass
    where some breaths were judged and others not, the unjudged ones still sit
    in "x of 3", with their row saying why; higher voices see this most.
12. After Stop a language switch turns the panel's text; the highway's
    canvas (its header, chips and review rows) keeps the language it had at
    Stop until the next take. Every pair behind it is whole, so a canvas
    relabel would get it right.
13. On a phone on its side narrower than 640 px (568x320) the strip does not
    repeat the lesson's name: the steps and the buttons leave it 32 to 65 px
    depending on the font, which showed "T..." and cut the note off anyway.
    The top bar just above names the lesson, the status pill shows the note,
    and a screen reader still reads the title. From 640 px the title is back,
    and a long one still ends in "...".
14. Singing over the demo in step 1 is not told apart from the speaker. The
    lessons count singing in step 1 only while nothing plays (they cannot
    tell the learner from the speaker then), and step 1 is almost all
    playing: measured, 0.2 s of silence in melody memory's and none in
    harmony's. So "Just listen for now" does not show in practice, and a
    learner who sings along through the demo can be told the microphone
    heard the speaker (the bleed probe counts any pitch while the piano
    plays). Telling them apart needs the speaker's level at the microphone
    or a pitch off the piano's note; that is a follow-up, not in this PR.
15. Melody memory's and harmony's counts of singing under the reference
    (the wait, the start under the starting note, step 1's listen) use the
    frames' wall time (`frameSec`, at most 0.25 s a frame). Only melody
    memory's early turn has a test at 5 frames a second (MMB11); its listen
    counter and harmony's use the same helper, and no test reaches them
    (see 14). The scored counts still cap each frame at 0.05 or 0.1 s:
    harmony's step 3, melody memory's capture and note segmenting, chord
    hold's coverage, I to A's breath length and twang's take length. A
    review (RV58) measured that at 5 to 8 frames a second a correct singer
    there can read as not heard, short or a miss.

## 12. The audit round: five asks, each with the check that closes it

An outside audit asked what a world-class lab would want from these lessons
(Pablo, 2026-12-01). Five asks were built, each in its own copy, and each was
read by an independent skeptic who tried to refute it; findings were fixed
and, where serious, read again. Ask 6 (split the pull request) was declined:
one pull request with the review map above.

### Ask 1: the coach's weakest skill counts only ratings, and says whose

- Before, `weakestOf` averaged every value from 1 to 5 as a rating, so a
  count (one filler word, a harmony note count) could be named the weakest
  skill. Now only a metric the catalogue defines as a 1–5 scale counts, and
  only after 3 takes on 2 local days.
- Every saved take records who set each slider (`ratedBy`): `self` (the
  learner's hand or keys), `tap` (a one-tap answer), or the estimator
  (`mode`, `game`, `picture`). A slider left at 3 is not listed. One-tap
  answers rate the whole take, not a skill, so they never rank.
- The learner's own ratings and the microphone's estimates are ranked apart
  (`weakestSelf`, `weakestMic`) and never averaged together: self-rated and
  measured pitch accuracy agree poorly in singers (Pfordresher & Brown 2007).
  The tip names each with its source ("self-rated", "mic estimate"); a skill
  lowest on both is named once with both readings.
- A second take in the same open starts unrated: every slider back to 3,
  every count and the effort answer cleared (`clearTakeRatings`). A silent
  take 2 had been saved with take 1's estimate, and with take 1's count,
  since a mode's count only ever rises (WK6, WK11).
- The pitch game and the pitch picture estimate only from 1 s of voice
  heard (`MIN_VOICED_MS`).
- Trade-offs: a tip can name two skills (up to six lines on a 360 px phone);
  a tie between two skills names nothing; takes saved before `ratedBy` are
  ignored, so a long-time learner sees no weakest-skill tip until three new
  rated takes on two days; the game's floor of 2 makes a game-estimated skill
  a little less likely to be named than a mode-measured one.

### Ask 2: the formant reader, validated on real voices

The full method, data, tables and limits are in
[72-FORMANT-VALIDATION.md](72-FORMANT-VALIDATION.md); the tool is
`qa/formant-validation.mjs` (run by hand on the downloaded Hillenbrand et al.
1995 corpus; only aggregate numbers are committed, and a node test holds the
document to them and the summary to the reader's source and the lessons'
rules). For these lessons:

- I to A's F2 fall of ln 0.32 is kept. The E side's edge measures 0.306,
  0.303 and 0.301 by F0 band (up to 150, 150 to 250, 250 to 300 Hz); at
  250 to 300 Hz it cannot be determined (16 speakers). At 150 to 250 Hz no
  cut passes 90 % of a Spanish A, because 18 % of those pairs read F3 as F2:
  a true opening can be missed there, never a false one credited.
- The 300 Hz gate is kept. Above it the lesson reads the breath from the
  spectral balance, which does not reliably tell an E from an A; the card
  will say so on that breath (a change to `js/modes/vowel-bridge.js` that
  follows the slow-phone work on that file).
- Twang: a measurement error never moved F1 or F2 by ln 0.3 or more on its
  own (1434 of 1439 pairs). The F1 line under 1.8·F0 from C4 up is
  unverified on real voices: on synthetic women's voices at C4 the reader
  catches 15 % of /i/ takes against 73 % with true formants.
- Not done: real sung voices from 250 to 440 Hz, Spanish voices, and the
  balance measured on any corpus. American English vowels stand in for
  Spanish ones.

### Asks 3 and 4: four weeks, a routine that stops, and step 3 on headphones

- Every hoarseness escalation in the app reads four weeks, sooner with pain,
  trouble breathing or swallowing, or a working voice (section 4). Three
  places said otherwise: this kit's advice (three weeks), the daily card c17
  ("a few weeks") and the rest set's fallback ("if it persists").
- The routine stop (docs/63, "Guided routine versus actual take"): a pain or
  hoarse tick in step 4 pauses the routine on a rest card, refuses every way
  on, and scores nothing. A mis-tap costs one tap ("Lo marqué sin querer:
  seguir"), not the day's routine; a day that hurt gets no finishing card.
  A single exercise outside a routine shows only the lesson's advice line.
- Step 3 read aloud: step 3 has no live region because a screen reader
  through the speaker would be measured as the voice. A learner who wears
  headphones can switch on "🎧 Leer paso 3" (remembered per device,
  `vt_cls_say_v1`): step 3's cue then goes to its own polite, atomic region,
  at most once every max(5 s, the cue's words at 150 words a minute, the
  middle of conversational speech; Bragg et al. 2018), only when it changes.
  It stays silent in steps 1, 2 and 4, and whenever the step-1 probe heard the
  speaker in the microphone. Off, nothing changes.
- Trade-offs: the toggle is an icon on phones (its name and title carry the
  words); at 568×320 it gives way during a take (the choice is made before
  Empezar); a learner who later sings through the speaker with it on is
  caught only by the step-1 probe. On a stage under 245 px inside its padding
  (568×320) the rest card drops the line that repeats "paused" and "not
  scored", so both ways out stay above the fold; the advice stays.

### Ask 5: lesson_start and lesson_complete

- `lesson_start` is sent at Idle → Listen, the take's first microphone frame,
  never at Start (a refused prompt is no lesson begun). `lesson_complete` is
  sent once per take, when the take reached step 4 while live and the effort
  question has an answer: at the chip's tap, or when the take is saved with
  the answer given only in the rating form. The pain and hoarse boxes never
  finish a lesson.
- Only the exercise id leaves: the browser (`WIRE_ID_ONLY`) and the worker
  (`ID_ONLY_EVENTS`) both cut each event to it, and consent gating is the
  app's own (`VTAnalytics.track`).
- `lesson_complete` means "reached step 4 and answered effort", not "sang
  it well": step 4 reached by Next counts, so completion rates are a lower
  bound on self-rated finishes, not a success measure. A form-only answer
  counts only when the take is saved (15 s of practice).
- The worker's allowlist gains both names, but the deployed worker drops
  them as `unknown_event` (counted in the admin page's "dropped" row) until
  it is redeployed. Deploy order: the worker before, or with, the site. This
  pull request deploys nothing; the redeploy belongs to another thread.


## 13. Merged with the voice-type finder (#68) and the rating fix (#71)

This branch took #68's head (05a5144), which already held main, #66, #71,
#77 and #78, in the tested merge order (group 2). What the merge changed
here, each held by a test:

- **The exercise review has a row for each lesson.** #68's
  `data/exercise-evidence.v1.json` needs one row per exercise
  (`tests/node/exercise-evidence.test.mjs`). s29 to s36 are graded `trad`:
  teaching practice, with no study of the exercise itself, and each note
  says what the app reads and as what (an acoustic estimate, a spectral
  balance, a formant reader checked on spoken vowels only, docs/72). s35
  (twang) is not offered as a fit for a changing voice.
- **The voice finder's hoarseness lines say what section 4 says.** #68
  wrote "three weeks"; the guideline is four, sooner with pain, trouble
  breathing or swallowing, or a voice used for work (Stachler et al. 2018).
  `tests/node/hoarseness-escalation.test.mjs` reads every copy of the line.
- **A rating reads the rated take's game.** After #71 (QA-86) a rating made
  after Stop reads the game as Stop kept it, so the snapshot carries the
  voice it heard (`heardMs`) and `gameEstimates` takes it. The rating tests
  now feed the game while the take is live, and the "second of voice" test
  is three takes, one reading each. LK32 is anchored on the new line.
- **The lessons' Node mutants run in a job of their own.** With #68's
  `voicetype` in the contracts step, contracts plus `lessons` was estimated
  at 13.1 of its 25 minutes, over the half `tests/node/mutation-matrix`
  allows. `lessons` joins audio, guards and ops in `node-mutation`; L76
  plants the defect of a matrix that never names it.
- **QA-86's game estimate is tested where the game estimates.** #71's two
  "rated while the next Start waits" cases read the game's 5 of 5 on the
  pitch match, but this branch keeps the pitch match's own measure and the
  game never writes over it (LK31). Merged, the two rules met and the cases
  read the form's 3. They now read the game's estimate on the song stanzas,
  where the game is the microphone's estimator, with who gave it ("game");
  LF37 to LF39 are killed again. The pitch match keeps two cases of its own:
  take 1's measure (4 and 5, fed at its Stop as the test microphone sings
  nothing) is saved by a rating given while the next Start waits, and by one
  after "Puntuar ahora", rated by the mode. A control showed the game-only
  input never feeds that measure, so a kept and a wiped one both read the
  tap's 3; LK73 plants a Start that wipes the unrated take's sliders and is
  killed. Trade-off: no exercise now takes the game's run on a precision
  slider (only the pitch match has one), so that branch of
  `fillPitchGameScores` waits for an exercise that needs it.
- **LK64 survived in CI's fonts.** Where DejaVu Sans wraps Replay and Next
  onto two rows, a headphones choice moved out of the panel's corner fits
  beside Next and costs the lanes nothing, so the lanes check passed. Upright,
  the test now also asks for the corner itself; LK64 is killed in DejaVu Sans
  and in the default fonts.
- **Six Chromium shards, not five.** #66 split the long group into five;
  the lessons' audio-timed specs join that group, so the six-shard split
  stays, with #66's reasons in the same comment.

## 14. Slow phones, lesson by lesson: twang first

A phone that draws 4 to 8 frames a second (a busy or low-power one) gave the
lessons a few frames per note where they were built on about 60. Each lesson
was moved onto wall seconds, then read by two independent reviewers who
tried to break it with irregular frame timing, vibrato near the frame rate,
detector glitches and short notes. Only twang (s35) holds so far; the other
five ship in later pull requests, each once its review findings are closed.

**Twang with Ney and Hey (s35).**

- A frame counts the wall time since the one before (at most 0.25 s), so a
  take's start, end, length and quiet are timed in seconds at any rate. A
  take opens on 0.15 s and two frames; a 0.5 s cough is still no take.
- The vowel check reads 3 or more formant readings covering 0.4 s where the
  frames are sparse (fewer than 8 steady ones, or more than 60 ms apart). A
  take whose vowel was not read there, where the neutral's was, is not
  compared ("unread": hold the "e" about 2 seconds), and a neutral whose
  vowel was not read is sung again. Both fail closed. 20 fps and up are
  unchanged.
- Rule 2 (no verdict on one frame): "clipped" needs two clipped frames, and
  "off the note" needs three voiced frames. At 4–5 fps a take heard on two
  frames, one an octave glitch, is "short", not "sing C3".
- The step-3 level band keeps the last three frames while they span a
  second, so it stays shown under 4 fps.
- Stated limits (twang-compare.js, at BRIGHT_DB and the vowel check): at 4–8
  fps a take within 1–2 dB of the brightness line counts sometimes where
  60 fps says "same" (2 dB brighter: 22 % at 4 fps, 15 % at 5–6, 3 % at 20);
  from about 17 to 30 fps a vowel read on few frames is compared unchecked,
  as before at every rate; from 7 to 30 fps a 0.12 s staccato can open a
  take, also as before.
- Tests: 38 node tests (12 new), including a sweep of 4 to 16 fps against
  the 60 fps verdict for twang, plain, louder, /i/ at C3 and C4 and a sharp
  singer; 5 fps browser tests through the real engine for the neutral, a
  push, the spread "nii", the level band under 4 fps, and an unread neutral
  in both languages (with its native-rate control). Mutants TW30 to TW47 and
  TWB18 to TWB23 are killed, as are TW1 to TW29 and TWB1 to TWB17 again.
- Unresolved, in the kit: its speaker probe needs 20 frames, about 4 s of
  the demo at 5 fps. A 5 fps bleed test waits for that change.

## 15. Slow phones: harmony

**Harmonise the phrase (s33).** Two independent reviews and a third check
of the fixes; the second review held the swing rule back (one frame vetoed
a whole take, and a learner who was heard was told "I didn't hear enough"
with no way out). Both are closed here.

- A note's time on its pitch is counted in wall seconds between frames
  that heard the same thing, so at 5 frames a second a note held 0.4 s is
  0.4 s, not 0.1 s. Under 4 frames a second (more than half of the
  steps stalled) nothing is judged.
- Under 10 frames a second the median of the last 0.2 s holds a frame or
  two, and a vibrato read 5 times a second aliases into a slow drift that
  can rest in the band while its centre is outside it. A take is not
  judged when its voice is seen crossing the band's edge on at least two
  frames (never one: a glitch or an onset), and only where judging it
  could add a note in tune: a take with a note in tune, or one not sung
  off on one side. A learner sharp or flat throughout hears the arrow.
- What the learner hears: "this device reads your voice too few times a
  second to judge the phrase: close other apps or tabs and sing it again".
  A phrase it could not judge twice in a row is left uncounted and the
  lesson moves on; Stop says why when nothing was counted.
- Rule 2 on notes: a miss whose median is in the band, with under 125 ms
  heard off, is "short", not "off"; two frames heard as "other" count as
  one stretch only within 80 cents of each other.
- Stated limits, measured on three phrases, eight phases, even and ±15–30 %
  jittered clocks (harmony-line.js, at swings()):
  - a vibrato centred 45–60 cents off is in tune on at most 1 % of notes at
    5–7 frames a second (none on an even clock), but on up to 9 % when its
    rate is the frame rate's;
  - a singer 45 cents sharp or 50 flat with a real voice's scatter is
    judged on 96–100 % of takes, 93 % and more of the notes off with the
    arrow, none in tune;
  - one glitch frame or a note found 80 ms early is judged; the glitch's
    note is "short" on most takes under 10 a second, and "off" on 1 in 120
    when the glitch is the last frame before a semitone step;
  - a voice 20 cents off with 10 cents of scatter is not judged on 6–18 %
    of takes; a centred vibrato past ±40 cents on 93–100 % at 5–8 a second,
    and of ±80 cents 1–2 takes in 120 are called off at 5–6;
  - from 10 a second the swing rule is off: ±80 cents reads 0.15–0.41 of
    the notes in tune at 10–12 a second (the rest mostly "short"), ±50
    cents 0.43–0.78; from 16, 0.96 and more. About 10 a second the rule is
    on or off with each take's jitter (the browser's "10" is 9.6).
  - 20 frames a second and up: no verdict changes against the reviewed
    patch in the native-rate simulations.
- Tests: 47 node tests and 17 browser tests, among them 3 frames a second
  (the device's words, once more, then uncounted and on; Stop says why)
  and 10 frames a second with a singer 50 cents sharp and a natural
  vibrato (judged, told sharp). Mutants HL1 to HL58 and HLB15 to HLB19 are
  killed, as are L74, L75 and L86.
- Mutation sets: harmony's five new browser rows put `lessonsui-3`
  (harmony and vowel bridge) at 25.2 of its 25 estimated minutes, at the
  rates PR #83's run measured. Vowel bridge moved to a set of its own,
  `lessonsui-5`, with its own CI job; `lessonsui-3` is harmony alone.
- Not changed here, seen on the way: on a 360×740 phone the sticky
  sub-header hides the cue's first line during step 3, for every result.

## 16. Slow phones: melody memory

**Sing the phrase back (s31).** Two independent reviews and a third check
of the fixes. The second review found the reviewed patch made the lesson
worse at 7–9 frames a second with an uneven clock; that is closed here,
and every number below is measured against that patch on the same
synthetic singers (melody-memory.js, at SPARSE_GAP and sparseNotes).

- Every count runs on the frames' wall time: at 5 frames a second a frame
  stands for 0.2 s, so a phrase sung whole is heard whole (the old 0.1 s cap
  read it as too short to judge), and one frame off the starting note,
  even one that stands for 0.25 s, never makes a take "early" on its own.
- Frames too far apart to tell the phrase's notes apart, or a take a note
  short where frames that far apart may have lost a note (a stray frame, or
  a stall within a note of the singing), are not judged: the learner hears
  that the device was too slow, and the level stays.
- A take heard too little where the frames may have missed the rest is the
  device too: the seconds counted, plus each stall with a pitch on a frame
  at either end and each frame with no pitch that a note runs through (a
  dropout the segmenter bridges), reach a quarter second a note. At about 5
  frames a second a level-3 phrase sung whole, a little fast, lost one
  frame on each of two leaps and was counted 1.49 s of the 1.5 s needed,
  and the learner heard "I didn't hear enough" (CI runs 50713320991 and
  50725429533; a hand-made singer with each note's last 15 % unvoiced did
  so on 455 of 1,800 takes at 4.5–6 frames a second, now none; one stall of
  0.3–1 s in the singing, 4,322 of 15,840, now none). At 30 and 60 frames
  a second a singer with a breath between notes who sang too little still
  hears that they were not heard, as do two notes sung and a stall in them
  or in the silence after.
- Under about 13 frames a second (median gap over 75 ms) the take is
  segmented frame by frame. The kit's ±0.12 s smoothing then holds one or
  two frames, and the median of two is their mean: a note between two real
  ones. In its place, on those frames:
  - one frame with no pitch between two with one, or up to 0.45 s of them
    between two frames on one pitch, does not end a note;
  - one frame an octave off both neighbours (a detector slip) is folded
    back;
  - a note needs two frames, and two are enough: a note that ends in a
    silence is timed first frame to last, a frame short of how long it
    sounded, so at 10 a second a detached note on two frames (0.1 s) was
    dropped where at 7 a second the same two (0.14 s) counted.
- Measured against the reviewed patch (1,580 takes sung right and 6,624
  sung wrong per cell; six levels, six phrases, four frame phases):
  - ±10–20 % uneven: sung right and read as a miss at 8 a second 454 and
    416 → 0 and 1; at 7 a second ±20 % 206 → 6; at 9, 209 → 1. Sung wrong
    and passed at 8 a second 80 and 66 → 0 and 1; at 9 ±20 % 55 → 0.
  - even clock: sung right and missed at 7 a second 56 → 38, at 11 65 →
    16; sung wrong and passed at 7 a second 11 → 7, at 11 9 → 1.
  - a learner a fifth faster than the demo, detached, at 10 a second: not
    judged on 4 of 144 takes → 0, and at 9 a second 29 → 0.
  - 5–15 % of frames held up 0.15–0.7 s at 8 a second: sung right and
    missed 96 of 720 → 2.
  - 20 frames a second and up: no verdict changes.
- Stated limits (what is still wrong, even clock unless said):
  - a ±30-cent vibrato sampled 6, 7 or 11 times a second aliases into a
    step: sung right and missed on 14, 7 and 15 of 144 takes, and sung
    wrong and passed on 7 of 1,104 at 7 a second;
  - with one frame in ten unvoiced at 7 a second, 20 of 144 takes sung
    right miss: the frames lost every frame of a note;
  - a learner a fifth faster than the demo at 5 frames a second is never
    judged at level 3 (600 of 600 takes "too slow"), as before;
  - stalls long enough to swallow a note leave about half the takes
    unjudged at any frame rate, as before.
- What the learner hears at 3 frames a second: "the device was too slow to
  follow", and the level stays; a learner who stays silent hears that they
  were not heard.
- Tests: 50 node tests and 22 browser tests, among them about 8 frames a
  second with gaps of 100 and 150 ms in turn (three phrases sung right:
  none a miss, none reads a note between two). Mutants MM1 to MM45 and
  MMB1 to MMB19 are killed.

## 17. Slow phones: chord hold

**Hold your note over the chord (s32).** Two independent reviews and a
third check of the fixes. The second review found that the reviewed patch
turned a stall into "held": at 60 frames a second a 0.1 s long task cut a
wrong singer's 0.4 s lock to 0.26–0.29 s, and the entry read "held" at
every frame phase. That is closed here (chord-hold.js, header and verdict).

- Every count runs on the frames' wall time, so a busy phone drawing 5
  frames a second is timed like a desktop at 60; a frame after a gap a
  whole lock fits in (0.3 s) watches none of the window.
- Doubt is never "held". A stay on another chord tone is timed two ways:
  with its first frame capped at 1.5 typical frame gaps (the least it may
  have lasted; a pull needs this to reach 0.3 s) and with that frame's
  whole time (the most). A stay that is a lock only the second way is
  "not heard", never a pull and never "held". Through a speaker the
  set-aside run keeps its whole time, so there doubt is "can't tell you
  from the speaker", which counts neither way.
- Under 4 looks a second nothing is judged; frames under 50 ms apart are
  one look, so a page that draws in pairs (17 ms, then 280 ms apart)
  looks 3.4 times a second, not 6.7.
- What the learner hears when the device decided: "This device stalled or
  read your voice too few times a second to follow this round: close
  other apps or tabs", and the entry reads "couldn't follow you"; a
  learner who did not sing still hears "I didn't hear you".
- Measured over 400 rounds with one long task a second (wrong singer read
  "held" / right singer read "pulled": before the slow-phone work →
  reviewed patch → now):
  - 0.05–0.15 s tasks at 60 a second: a 0.4 s lock 23 → 45 → 19, a 0.35 s
    lock 63 → 82 → 46; a 0.25 s touch 24 → 3 → 2, and now "not heard" in
    32;
  - 0.1–0.25 s tasks at 60 a second: a 0.4 s lock 88 → 90 → 52;
  - frames in pairs, a 0.5 s lock: "held" at 5 of 12 phases with the
    reviewed patch, "not heard" at 12 of 12 now;
  - steady 20–144 frames a second, ±30 % jitter and single dropped frames:
    0 of 9,000 rounds differ from before.
- Stated limits (the header's slow-phone list): a stay is timed to one
  frame; a 5.5 Hz vibrato sampled 5 or 6 times a second aliases; uneven
  150/280 ms frames read a 0.4 s lock "held" at 7 of 48 phases; at exactly
  10 a second a 0.5 s lock is timed 0.29999… s and reads "held" at 3 of 12
  phases (as before); the cost of doubt above; a frame after a long task
  weighs its whole gap in the shares (4 of 600 rounds at 30 a second turn,
  2 each way).
- Tests: 42 node tests and 15 browser tests, among them 3 frames a second
  through the real engine (not measured; the cue and rows name the
  device). Mutants CH1 to CH37 and CHB1 to CHB20 are killed; CH36 and CH37
  pin the 1.5 typical gaps and the median gap.

## 18. Slow phones: I to A

**Open the vowel from I to A (s34).** Two independent reviews and a third
check of the fixes. The second review held back two things: a right singer
with a short A got a measured miss on a slow phone, and a vibrato locked to
the frame rate was claimed never to read clean. A stall probe found a third:
a stall of about a second at the I's start made right singers read "didn't
open", and an end too thin to read blamed the microphone. All three are
closed or stated here.

- A breath counts wall time between its frames, never the engine's 50 ms
  capped step: at 5 frames a second a 3 s breath is about 3 s, not 0.75 s.
  A reading window whose own seconds hold under three frames takes the
  three readings nearest it, within 1 s. Frames over 0.25 s apart on
  average, or a window that cannot be filled, leave the breath unjudged
  ("slow"), never "too short".
- A short A (0.3 to 0.7 s after the glide): when the breath ends before a
  thin run or window fills, the breath is not judged. At 20 to 60 frames a
  second it is clean, as before.
- Stalls: an onset that ends a stall longer than 0.6 s is a blind start
  (the I may lie in the gap), and a voice last heard before such a stall a
  blind end (the A may lie in it). Neither is judged. An end whose own
  frames opened where the stretched three readings did not, and an end too
  thin to fill, are the device's ("slow"), never the microphone's words.
  Over 21,504 stalled takes (4 to 60 frames a second, an I of 0.8 to
  1.5 s), none is now a measured miss; before, a stall ending just before
  the I's end read "didn't open" on 51 to 84 of 84 takes.
- What the learner hears: "this device stalled or read the microphone too
  few times a second during this breath to judge the opening". When no
  breath of a pass could be judged for that reason, the pass line and the
  summary blame the device; otherwise the count adds "(N sin juzgar)".
- Under 12.5 frames a second a pitch call that sparse frames could flip is
  not made ("unsteady"), and under 10 a voice more than 15 cents off centre
  is not credited "on the note". Each own-frame call (before, across and
  after the change) stands on its own, and needs two frames over its line.
- Stated limits, measured in the node sweeps (vowel-bridge.js, CFG):
  - a vibrato locked to the frame rate (5 Hz at 5 a second) is read at one
    phase, an offset no sampling can see: on even frames a voice up to
    15 + E cents off under a ±E cent vibrato can read on the note (45 to
    60 cents off under ±40 to 60: up to 29 of 84 takes clean; at 4.9 or
    5.1 Hz, 5 to 14), and a right singer with ±50 cents reads off the note
    on 18 of 42 (±60 to 70: 26). Uneven frames, a busy phone's, break the
    lock (none);
  - the cost of not judging, never a miss: a ±20 cent vibrato is credited
    on 0 to 4 of 42 takes at 8 to 12 frames a second, ±25 to 40 on none
    from 4 to 12 (all 42 from 14 up); a steady voice 16 to 25 cents off on
    none at 4 to 8;
  - between 13 and 18 frames a second a voice 45 cents off under ±25 cents
    reads clean on up to 14 of 84 takes (none at 20 and 60; 10 and 4 of 84
    at 24 and 30, as before);
  - a break of 0.15 to 0.28 s at the change ends the breath on some takes
    and the I alone reads "didn't open" (uneven frames at 5 to 8 a second,
    72 takes: 3, 7, 18 and 29 for 0.15, 0.2, 0.25 and 0.28 s);
  - an I of only 0.15 to 0.25 s at 4 to 8 frames a second reads "didn't
    open" on up to 14 of 28 takes where 60 a second reads clean (the lesson
    asks for an I of about a second);
  - a 0.3 s sag can fall inside one long step: on a long-tailed clock at 5
    frames a second it reads clean on 3 of 24 takes.
- Tests: 45 node tests and 20 browser tests, among them a singer 20 cents
  sharp at 5 frames a second (in tune at the engine's rate): not judged,
  the cue and the summary blame the device, and Stop writes nothing.
  Mutants VB1 to VB69 and VBB16 to VBB23 are killed.
- Mutation sets: vowel bridge runs in `lessonsui-5`, a CI job of its own
  (section 15).

## 19. Slow phones: M scales and M to MA

**Hum the scale (s29) and open each note from M to MA (s30).** Two
independent reviews and a third check of the fixes. The third review held
back two major findings: at 6.7 to 9 frames a second one frame counted
twice landed a note for a singer 60 cents flat, and s30 at the guide's own
tempo wrote a partial count for a right singer and told them to "open
sooner". It also found frames in vsync pairs misread, balance noise
opening a hum at 8 to 30 frames a second, dropout frames aging the gate's
pool at 20 to 60, and one mutant's words. Two more cases of the same kind
were found while closing them: s29 under 3 frames a second, and a first
frame that still holds the last note's A. All are closed or stated here
(class-scale.js header and CFG).

- A note lands only on two frames that are themselves within 50 cents of
  it. The gate's median of two is their mean, so one frame near the note
  counted twice: a 60 cent flat scale with one frame a note at the note
  landed 9 of 9 at 7 to 8 frames a second; now 0.2 a pass at 7 to 9 and
  0.8 at 10 (the scoop and the glitch, two real frames).
- A count the frames chose is never written as the learner's. On a slow
  phone (frames over 55 ms apart) one s30 opening heard and not read
  leaves the pass with no count, and under about 3 frames a second (the
  pass's mean frame step over 0.32 s, a stall of a second or more counted
  too; only the time a reference sounds, such as a piano key mid-pass, is
  left out) s29 writes none. Code review caught the first version leaving
  out every step of a second or more: on frames 1 to 1.5 s apart it wrote
  the 1 or 9 notes the frames happened to land. With up to 1 dB of
  frame-to-frame balance noise a right singer's pass writes 9 or nothing
  at 2 to 60 frames a second, simulated: s30 at the guide's tempo (an A of
  0.65 s) nothing at 4 to 8 a second (the reviewed patch wrote 1 to 7) and
  9 in 16 passes of 20 at 10; with 1.7 s notes 9 from 5 a second up; s29 9
  from 3.2 a second up (6 to 9 notes of 9 landed at 3, 0.3 at 2).
- What the learner sees then: "En 7 notas la A no se pudo leer: este
  dispositivo leyó el sonido muy pocas veces por segundo, y no se contó
  ninguna apertura. Cierra otras apps y prueba otra vez, o sostén más cada
  A." The pass line and the summary name the device, and the count shows
  "—", never "0/9" or the count Stop will not write. s29 has its own line.
  The same dash now shows for a hum that never opened.
- A note's start on two frames: when the M may have been one frame between
  brighter ones (the first frame's window still held the last note's A, or
  the A came on the third frame), the start is not judged. Before, the
  brighter frame set the bar, 2 to 8 openings of 9 read "not heard: start
  on mmm" for a singer who opened them all at 4 to 5 frames a second, and
  Stop wrote 1 to 7. A louder dark frame is a thump and is passed over as
  before; two frames of one M that differ by noise are an M of one frame
  only when both other frames sit 4 dB over the darker.
- A note the gate heard a frame late keeps the frames just before it that
  sit on it (within 40 cents; the scoop from the note before stays out):
  with 1.7 s notes the M was cut to one frame and read "not heard" on 0.5
  of 9 a pass at 6 to 7 frames a second and 3 at 4; now none at 4 to 12
  (at 4 to 5 an unclear start is not judged).
- Frame pacing: the opening's windows take their step from the median
  two-frame span, and a frame counts up to twice the typical step, so
  frames in vsync pairs (17 ms, then 183 ms) read as the 5 a second they
  average: s29 lands 9 of 9 at 4 to 8 a second in pairs (the reviewed
  patch 3.7 at 4), and s30 with 1.7 s notes reads 9 smooth openings where
  the reviewed patch read 0 to 3 and wrote 1 to 3.
- Two to five frames over a hum's balance open a note only when it stays
  open: with 2 dB of balance noise a hum wrote one opening in 4 to 36
  passes of 60 at 8 to 30 frames a second; now in none at 4 to 12 and 1 to
  2 of 20 at 16 to 60, as at 60.
- A dropout frame ages the gate's pool only when frames are 75 ms apart or
  more. At 60 frames a second every verdict is the one read before (13
  singers, frames up to ±20 % irregular), but for a detector dropout next
  to an opening: with dropouts (1.5 % of frames start a gap of 1 to 8
  frames) one or two openings that read "not heard" before now read in 7
  to 9 passes of 150, smooth for a right singer and as a jump for a 50 to
  80 cent jolt; a hum reads the same, and s29 lands the same notes.
- Stated limits, measured in the node sweeps (class-scale.js header):
  - the cost of not judging: with 2 dB of balance noise (four times the
    0.5 dB two frames of one M differ by in Chromium) a right singer with
    1.7 s notes writes no count in 10 to 13 passes of 20 at 5 to 12 frames
    a second, where the reviewed patch wrote 7 to 9 in all; at 4 frames a
    second about half the passes of 1.7 s notes are withheld;
  - a pushed hum (12 dB louder, no vowel change) with 2 dB of balance noise
    writes a small count (1 to 3) in 10 to 19 passes of 20 at 60 frames a
    second, as the code before did, and in 0 to 7 of 20 at 5 to 24;
  - at 20 frames a second with detector dropouts, s29 lands more notes than
    before in 10 passes of 150 and fewer in 2: the gate's pool then holds
    three frames, and the simulated singer moves on without waiting for the
    note to land, where a learner sees the note and holds it;
  - a pass in which no note lands (under about 2.5 frames a second) ends on
    Next or Stop with "no pass of yours was heard", and writes nothing;
  - the vibrato, pitch-noise, short-A and level limits in the header are
    unchanged.
- Tests: 53 node tests and 19 browser tests, among them s30 at 5 frames a
  second at the guide's tempo (the device line, "—", no smoothOpens) and
  s29 at 2.9 frames a second (the device line, "—", no scaleNotes). Node
  mutants CSC40 to CSC56 and browser mutants CSCB11 to CSCB18 cover each new
  rule; CSC2 and CSC30 follow the edited lines, CSCB9's words now say what
  it does (the openings read "too short to read").
